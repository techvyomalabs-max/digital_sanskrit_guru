"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { slaOf, slaFilter } = require("../utils/onDemandSla");
const { pendingOrdersCsv } = require("../utils/onDemandPending");
const { buildOnDemandEmail } = require("../utils/onDemandMessages");

const sla = { amberDays: 2, redDays: 4 };
const now = new Date("2026-12-17T10:00:00+05:30");
const daysAgo = (n) => new Date(now.getTime() - n * 86400000 - 3600000);
const order = (over = {}) => ({ _id: "6b1fb4a4cd102572015b1a10", paymentStatus: "Paid", status: "Placed", paymentMeta: { paidAt: daysAgo(0) }, items: [], total: 500, ...over });

test("SLA: green under the amber days, amber from them, red from the red days", () => {
  assert.deepEqual(slaOf(order(), sla, now), { level: "ok", days: 0 });
  assert.deepEqual(slaOf(order({ paymentMeta: { paidAt: daysAgo(2) } }), sla, now), { level: "due", days: 2 });
  assert.deepEqual(slaOf(order({ status: "Preparing device", paymentMeta: { paidAt: daysAgo(5) } }), sla, now), { level: "late", days: 5 });
});

test("SLA only applies to paid orders not shipped yet", () => {
  assert.equal(slaOf(order({ status: "Shipped", paymentMeta: { paidAt: daysAgo(9) } }), sla, now), null);
  assert.equal(slaOf(order({ paymentStatus: "Awaiting payment" }), sla, now), null);
  assert.equal(slaOf(order({ paymentStatus: "Refunded", paymentMeta: { paidAt: daysAgo(9) } }), sla, now), null);
});

test("SLA filters: late, due, on time and every open order", () => {
  const late = slaFilter("late", sla, now);
  assert.deepEqual(late.status, { $in: ["Placed", "Preparing device"] });
  assert.equal(late.$or[0]["paymentMeta.paidAt"].$lte.getTime(), now.getTime() - 4 * 86400000);
  // An order saved without a payment time counts from when it was placed
  assert.equal(late.$or[1]["paymentMeta.paidAt"], null);
  assert.equal(late.$or[1].createdAt.$lte.getTime(), now.getTime() - 4 * 86400000);
  const due = slaFilter("due", sla, now);
  assert.equal(due.$or[0]["paymentMeta.paidAt"].$lte.getTime(), now.getTime() - 2 * 86400000);
  assert.equal(due.$or[0]["paymentMeta.paidAt"].$gt.getTime(), now.getTime() - 4 * 86400000);
  assert.equal(slaFilter("open", sla, now).$or, undefined);
  assert.equal(slaFilter("nonsense", sla, now), null);
});

test("pending CSV: one row per order with days waiting, SLA, books and stock", () => {
  const csv = pendingOrdersCsv([
    order({
      paymentMeta: { paidAt: daysAgo(5) },
      mode: "device",
      device: { typeLabel: "High Speed Pendrive", storage: "32 GB", backorder: true },
      shipping: { name: "Asha", phone: "9876543210", city: "Mysuru", state: "Karnataka", pincode: "570017" },
      items: [{ kind: "course" }, { kind: "course" }, { kind: "printable", quantity: 2 }],
      expectedDelivery: { from: new Date("2026-12-20T10:00:00+05:30"), to: new Date("2026-12-23T10:00:00+05:30") }
    })
  ], sla, now).trim().split("\r\n");
  assert.equal(csv.length, 2);
  assert.match(csv[0], /Order Ref,Paid On,Days Waiting,SLA/);
  assert.equal(csv[1], "OD-015B1A10,2026-12-12,5,Late,Placed,Asha,9876543210,,Mysuru,Karnataka,570017,High Speed Pendrive 32 GB,2,2,No,Yes,2026-12-20 to 2026-12-23,500.00");
});

test("customer messages for preparing, books printed and refunds", () => {
  const o = { _id: "6b1fb4a4cd102572015b1a10", mode: "device", invoiceNumber: "OD/2026-27/0006", creditNote: { number: "OCN/2026-27/0001" }, paymentMeta: { refundedAmount: 669 }, expectedDelivery: { to: new Date("2026-12-24T10:00:00+05:30") } };
  const prep = buildOnDemandEmail(o, { name: "Asha" }, "Preparing device");
  assert.match(prep.subject, /preparing your OnDemand order OD-015B1A10/);
  assert.match(prep.body, /24 December 2026/);
  assert.match(buildOnDemandEmail(o, { name: "Asha" }, "Books printed").body, /dispatch them with your device/);
  const refund = buildOnDemandEmail(o, { name: "Asha" }, "Refunded");
  assert.match(refund.body, /₹669\.00/);
  assert.match(refund.body, /OCN\/2026-27\/0001/);
});
