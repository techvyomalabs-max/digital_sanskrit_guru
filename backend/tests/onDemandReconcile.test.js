"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { dailySales, reconcile, fetchRazorpay, dailySalesCsv, reconcileCsv } = require("../utils/onDemandReconcile");
const { parsePeriod, parseFilters, filterFinanceOrders } = require("../utils/onDemandFinance");

const period = parsePeriod({ from: "2026-12-01", to: "2026-12-03" });
const at = (s) => new Date(`${s}+05:30`);
const sec = (s) => Math.floor(at(s).getTime() / 1000);

test("daily sales: sales on the day paid, refunds on the day refunded, invoices on the invoice day", () => {
  const a = { _id: "a1", total: 1000, paymentStatus: "Paid", paymentMeta: { paidAt: at("2026-12-01T23:30:00") }, items: [{ kind: "device", quantity: 1 }, { kind: "printable", quantity: 2 }, { kind: "course" }] };
  const b = { _id: "b1", total: 500, paymentStatus: "Refunded", paymentMeta: { paidAt: at("2026-12-02T09:00:00"), refundedAmount: 500, refundedAt: at("2026-12-03T10:00:00") }, items: [{ kind: "device" }] };
  const c = { _id: "c1", total: 300, paymentStatus: "Paid", createdAt: at("2026-12-02T11:00:00"), paymentMeta: {}, invoiceIssuedAt: at("2026-12-03T12:00:00"), items: [] };
  const r = dailySales(period, { paidOrders: [a, b, c], refundedOrders: [b], invoicedOrders: [c] });
  assert.deepEqual(r.days.map((d) => d.date), ["2026-12-01", "2026-12-02", "2026-12-03"]);
  assert.equal(r.days[0].sales, 1000); // 23:30 IST stays on the 1st
  assert.equal(r.days[0].devices, 1);
  assert.equal(r.days[0].printedBooks, 2);
  assert.equal(r.days[1].orders, 2); // c falls back to createdAt
  assert.equal(r.days[1].sales, 800);
  assert.equal(r.days[2].refunds, 500);
  assert.equal(r.days[2].net, -500);
  assert.equal(r.days[2].invoiced, 300);
  assert.deepEqual({ orders: r.totals.orders, sales: r.totals.sales, refunds: r.totals.refunds, net: r.totals.net }, { orders: 3, sales: 1800, refunds: 500, net: 1300 });
  assert.equal(r.totals.average, 600);
  assert.equal(r.best.date, "2026-12-01");
  const csv = dailySalesCsv(r).trim().split("\r\n");
  assert.equal(csv.length, 5);
  assert.equal(csv[4], "Total,3,1800.00,1,500.00,1300.00,600.00,2,2,1,300.00");
});

test("Razorpay check: DSG payments skipped, every kind of mismatch found", () => {
  const base = (id, over = {}) => ({ id: `pay_${id}`, order_id: `order_${id}`, status: "captured", amount: 100000, amount_refunded: 0, fee: 2360, tax: 360, created_at: sec("2026-12-02T10:00:00"), method: "upi", ...over });
  const payments = [
    base("ok"),
    base("dsg"), // DSG's payment on the shared account
    base("notpaid"),
    base("diff", { amount: 90000 }),
    base("rfnd", { status: "refunded", amount_refunded: 100000 }),
    base("gone"), // OnDemand Razorpay order whose order was deleted
    base("failed", { status: "failed" })
  ];
  const ord = (id, over = {}) => ({ _id: `64b0000000000000000000${id}`, total: 1000, paymentStatus: "Paid", shipping: { name: "Asha" }, paymentMeta: { razorpayOrderId: `order_${id}`, razorpayPaymentId: `pay_${id}`, paidAt: at("2026-12-02T10:00:00") }, ...over });
  const orders = [
    ord("ok"),
    ord("notpaid", { paymentStatus: "Pending", paymentMeta: { razorpayOrderId: "order_notpaid" } }),
    ord("diff"),
    ord("rfnd"),
    ord("lost", { paymentMeta: { razorpayOrderId: "order_lost", razorpayPaymentId: "pay_lost", paidAt: at("2026-12-01T10:00:00") } })
  ];
  const r = reconcile({ payments, orders, onDemandRzpOrderIds: ["order_gone"], period });
  const issuesOf = (id) => r.rows.find((x) => x.paymentId === `pay_${id}`).issues;
  assert.equal(r.rows.some((x) => x.paymentId === "pay_dsg"), false);
  assert.equal(r.totals.otherPayments, 1);
  assert.deepEqual(issuesOf("ok"), []);
  assert.deepEqual(issuesOf("notpaid"), ["paid-not-recorded"]);
  assert.deepEqual(issuesOf("diff"), ["amount-mismatch"]);
  assert.deepEqual(issuesOf("rfnd"), ["refund-not-recorded"]);
  assert.deepEqual(issuesOf("gone"), ["no-order"]);
  assert.deepEqual(issuesOf("lost"), ["not-at-razorpay"]);
  assert.equal(r.totals.payments, 5);
  assert.equal(r.totals.matched, 1);
  assert.equal(r.totals.issues, 5);
  assert.equal(r.totals.gross, 4900);
  assert.equal(r.totals.fees, 118);
  assert.equal(r.totals.net, 4900 - 118 - 1000);
  assert.equal(r.rows.at(-1).paymentId, "pay_ok"); // problems first
  const csv = reconcileCsv(r);
  assert.match(csv, /^\uFEFFResult,Payment ID/);
  assert.match(csv, /Check,pay_gone,order_gone,.*Refund it in Razorpay/);
});

test("Razorpay check: refunds recorded here but not at Razorpay, and differing refunds", () => {
  const p = (id, refunded) => ({ id: `pay_${id}`, order_id: `order_${id}`, status: "captured", amount: 50000, amount_refunded: refunded, created_at: sec("2026-12-02T10:00:00") });
  const o = (id, recorded) => ({ _id: `64b00000000000000000000${id}`, total: 500, paymentStatus: "Refunded", paymentMeta: { razorpayOrderId: `order_${id}`, razorpayPaymentId: `pay_${id}`, refundedAmount: recorded, paidAt: at("2026-12-02T10:00:00") } });
  const r = reconcile({ payments: [p("a", 0), p("b", 20000), p("c", 50000)], orders: [o("a", 500), o("b", 300), o("c", 500)], period });
  assert.deepEqual(r.rows.map((x) => [x.paymentId, x.issues.join()]).sort(), [["pay_a", "refund-not-at-razorpay"], ["pay_b", "refund-mismatch"], ["pay_c", ""]]);
});

test("Razorpay check reads page by page and only OnDemand's Razorpay orders count", async () => {
  const calls = [];
  const many = Array.from({ length: 100 }, (_, i) => ({ id: `pay_${i}` }));
  const client = {
    payments: { all: async (q) => { calls.push(["payments", q.skip, q.count, q.from]); return { items: q.skip === 0 ? many : [{ id: "pay_last" }] }; } },
    orders: { all: async (q) => { calls.push(["orders", q.skip, q.count, q.from]); return { items: [{ id: "order_1", receipt: "od_abc" }, { id: "order_2", receipt: "rcpt_dsg" }, { id: "order_3", notes: { source: "ondemand" } }] }; } }
  };
  const r = await fetchRazorpay(client, period);
  assert.equal(r.payments.length, 101);
  assert.deepEqual(r.onDemandRzpOrderIds, ["order_1", "order_3"]);
  assert.equal(r.truncated, false);
  const from = Math.floor(period.start.getTime() / 1000);
  assert.deepEqual(calls.filter((c) => c[0] === "payments").map((c) => c[1]), [0, 100]);
  assert.equal(calls.find((c) => c[0] === "orders")[3], from - 3 * 86400);
});

test("finance filters: customer type, supply, state and refunds", () => {
  assert.deepEqual(parseFilters({ type: "b2b", supply: "x", state: " Kerala ", refund: "refunded" }), { type: "b2b", state: "Kerala", refund: "refunded" });
  const inv = (id, over) => ({ _id: id, total: 100, paymentStatus: "Paid", paymentMeta: {}, billing: {}, shipping: {}, taxDetails: { isLocal: true }, ...over });
  const a = inv("a", { billing: { gstin: "29ABCDE1234F1Z5", state: "Karnataka" } });
  const b = inv("b", { shipping: { state: "Kerala" }, taxDetails: { isLocal: false } });
  const c = inv("c", { shipping: { state: "kerala" }, taxDetails: { isLocal: false }, paymentStatus: "Refunded", paymentMeta: { refundedAmount: 100 } });
  const run = (q) => filterFinanceOrders({ invoiceOrders: [a, b, c], creditOrders: [c] }, parseFilters(q));
  assert.deepEqual(run({}).states, ["Karnataka", "Kerala"]);
  assert.deepEqual(run({ type: "b2b" }).invoiceOrders.map((o) => o._id), ["a"]);
  assert.deepEqual(run({ type: "b2c", supply: "inter" }).invoiceOrders.map((o) => o._id), ["b", "c"]);
  assert.deepEqual(run({ state: "Kerala" }).invoiceOrders.map((o) => o._id), ["b", "c"]);
  assert.deepEqual(run({ refund: "none" }).invoiceOrders.map((o) => o._id), ["a", "b"]);
  const refunded = run({ refund: "refunded" });
  assert.deepEqual([refunded.invoiceOrders.length, refunded.creditOrders.length], [1, 1]);
});

test("lists come a page at a time, and search narrows them first", () => {
  const { pageOf, searchRows, INVOICE_SEARCH } = require("../utils/onDemandFinance");
  const rows = Array.from({ length: 120 }, (_, i) => ({ invoiceNumber: `OD/2026-27/${String(i + 1).padStart(4, "0")}`, customer: i % 2 ? "Asha" : "Ravi" }));
  assert.deepEqual({ ...pageOf(rows, 1), rows: pageOf(rows, 1).rows.length }, { rows: 50, total: 120, page: 1, pages: 3, size: 50 });
  assert.equal(pageOf(rows, 3).rows.length, 20);
  assert.equal(pageOf(rows, 99).page, 3); // past the end: last page
  assert.equal(pageOf(rows, "x").page, 1);
  assert.deepEqual(pageOf([], 2), { rows: [], total: 0, page: 1, pages: 1, size: 50 });
  const ravi = searchRows(rows, " RAVI ", INVOICE_SEARCH);
  assert.equal(ravi.length, 60);
  assert.equal(pageOf(ravi, 2).rows[0].invoiceNumber, "OD/2026-27/0101");
  assert.equal(searchRows(rows, "", INVOICE_SEARCH).length, 120);
});

test("a Razorpay check is kept for 15 minutes for paging, and the oldest go first", () => {
  const { cachedCheck, keepCheck } = require("../utils/onDemandReconcile");
  const t0 = 1_000_000;
  keepCheck("u1|2026-12-01|2026-12-31", { n: 1 }, t0);
  assert.deepEqual(cachedCheck("u1|2026-12-01|2026-12-31", t0 + 14 * 60000), { n: 1 });
  assert.equal(cachedCheck("u1|2026-12-01|2026-12-31", t0 + 16 * 60000), null);
  for (let i = 0; i < 35; i += 1) keepCheck(`k${i}`, { i }, t0);
  assert.equal(cachedCheck("k0", t0), null);
  assert.deepEqual(cachedCheck("k34", t0), { i: 34 });
});
