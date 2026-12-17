"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { sweepOnDemandPayments, isDue, gapAfter } = require("../utils/onDemandPaymentSweep");

const MIN = 60000;
const now = Date.UTC(2026, 11, 17, 8, 0, 0);
const ago = (m) => new Date(now - m * MIN);

/** A stand-in for the OnDemandOrder model, with the two calls the sweep makes. */
function fakeModel(docs) {
  const filters = [];
  return {
    docs,
    filters,
    find(filter) {
      filters.push(filter);
      const rows = docs.filter((d) => filter.paymentStatus.$in.includes(d.paymentStatus) && d.status === filter.status && d.paymentMeta.razorpayOrderId > "" && d.createdAt >= filter.createdAt.$gte && d.createdAt <= filter.createdAt.$lte);
      const chain = { sort: () => chain, limit: () => chain, lean: async () => rows.map((r) => structuredClone(r)) };
      return chain;
    },
    findOneAndUpdate(filter, update) {
      const d = docs.find((x) => x._id === filter._id);
      const same = (a, b) => (a ? new Date(a).getTime() : null) === (b ? new Date(b).getTime() : null);
      const ok = d && d.paymentStatus !== "Paid" && same(d.paymentMeta.autoCheckedAt, filter["paymentMeta.autoCheckedAt"]);
      if (ok) {
        d.paymentMeta.autoCheckedAt = update.$set["paymentMeta.autoCheckedAt"];
        d.paymentMeta.autoChecks = (d.paymentMeta.autoChecks || 0) + 1;
      }
      return { lean: async () => (ok ? structuredClone(d) : null) };
    }
  };
}

const order = (id, over = {}) => ({ _id: id, paymentStatus: "Pending", status: "Awaiting payment", createdAt: ago(15), ...over, paymentMeta: { razorpayOrderId: `order_${id}`, ...(over.paymentMeta || {}) } });
const quiet = { info() {}, warn() {} };

test("checks get further apart and stop after 2 days", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 9].map((n) => gapAfter(n) / MIN), [0, 10, 20, 40, 80, 160, 320, 360]);
  assert.equal(isDue(order("a", { createdAt: ago(5) }), now), false); // too new: the browser and webhook go first
  assert.equal(isDue(order("a"), now), true);
  assert.equal(isDue(order("a", { createdAt: ago(49 * 60) }), now), false); // too old
  assert.equal(isDue(order("a", { createdAt: ago(120), paymentMeta: { autoCheckedAt: ago(15), autoChecks: 2 } }), now), false); // next at 20 min
  assert.equal(isDue(order("a", { createdAt: ago(120), paymentMeta: { autoCheckedAt: ago(25), autoChecks: 2 } }), now), true);
});

test("marks a paid order paid, leaves the rest, and only looks at waiting OnDemand orders", async () => {
  const docs = [
    order("paid"),
    order("unpaid"),
    order("new", { createdAt: ago(3) }),
    order("old", { createdAt: ago(3 * 24 * 60) }),
    order("noRzp", { paymentMeta: { razorpayOrderId: "" } }),
    order("done", { paymentStatus: "Paid", status: "Placed" }),
    order("cancelled", { status: "Cancelled" })
  ];
  const Model = fakeModel(docs);
  const asked = [];
  const refresh = async (o, opts) => {
    asked.push([o._id, opts.by, o.paymentMeta.autoChecks]);
    return o._id === "paid" ? { ok: true } : { ok: false, reason: "NOT_PAID" };
  };
  const r = await sweepOnDemandPayments({ now, refresh, Model, log: quiet });
  assert.deepEqual(r, { checked: 2, paid: 1, notPaid: 1, errors: 0 });
  assert.deepEqual(asked, [["paid", "auto-check", 1], ["unpaid", "auto-check", 1]]);
  assert.deepEqual(Model.filters[0].paymentStatus, { $in: ["Pending", "Failed"] });

  // Ten minutes later the unpaid one isn't due yet (next check after 10 minutes)
  const again = await sweepOnDemandPayments({ now: now + 5 * MIN, refresh, Model, log: quiet });
  assert.equal(again.checked, 0);
  const later = await sweepOnDemandPayments({ now: now + 11 * MIN, refresh, Model, log: quiet });
  // "unpaid" is due again, "new" has now waited 10 minutes, and "paid" is still Pending in this stand-in (the real one is Paid by then)
  assert.equal(later.checked, 3);
});

test("an order another server process just claimed is skipped; Razorpay errors are counted", async () => {
  const docs = [order("a"), order("b")];
  const Model = fakeModel(docs);
  const realUpdate = Model.findOneAndUpdate.bind(Model);
  // Another process checks "a" between our read and our claim
  Model.findOneAndUpdate = (filter, update) => {
    if (filter._id === "a") docs[0].paymentMeta.autoCheckedAt = new Date(now - 1000);
    return realUpdate(filter, update);
  };
  const asked = [];
  const r = await sweepOnDemandPayments({ now, refresh: async (o) => (asked.push(o._id), { ok: false, reason: "GATEWAY_LOOKUP_FAILED" }), Model, log: quiet });
  assert.deepEqual(asked, ["b"]);
  assert.deepEqual(r, { checked: 1, paid: 0, notPaid: 0, errors: 1 });
});
