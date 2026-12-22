"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { computeOnDemandAnalytics } = require("../utils/onDemandAnalytics");

const start = new Date("2026-12-01T00:00:00+05:30");
const end = new Date("2026-12-07T23:59:59+05:30");
const device = (storage, gb, used) => ({ key: "pendrive", typeKey: "hs", typeLabel: "High Speed Pendrive", storage, storageGb: gb, usedGb: used });
const order = (over = {}) => ({
  createdAt: new Date("2026-12-03T10:00:00+05:30"),
  paymentStatus: "Paid",
  paymentMeta: { paidAt: new Date("2026-12-03T10:00:00+05:30") },
  total: 1640,
  deliveryCharge: 40,
  shipping: { state: "Karnataka" },
  device: device("32 GB", 32, 8),
  items: [
    { kind: "device", name: "High Speed Pendrive 32 GB", price: 300, quantity: 1 },
    { kind: "course", product: "gita", name: "Gita (on High Speed Pendrive 32 GB)", price: 1000, quantity: 1 },
    { kind: "printable", product: "gita", name: "Gita book", price: 300, quantity: 1, printCount: 0 }
  ],
  ...over
});

test("OnDemand totals: net after refunds, average, products loaded and books", () => {
  const refunded = order({ paymentStatus: "Refunded", paymentMeta: { paidAt: new Date(), refundedAmount: 640 } });
  const a = computeOnDemandAnalytics({ orders: [order(), refunded], previousOrders: [order()], startDate: start, endDate: end });
  assert.equal(a.summary.orders, 2);
  assert.equal(a.summary.grossInr, 3280);
  assert.equal(a.summary.refundedInr, 640);
  assert.equal(a.summary.netInr, 2640);
  assert.equal(a.summary.averageOrderInr, 1320);
  assert.equal(a.summary.productsLoaded, 2);
  assert.equal(a.summary.printedBooks, 2);
  assert.equal(a.changes.orders, 100);
  assert.equal(a.trend.length, 7);
  assert.equal(a.trend.find((b) => b.key === "2026-12-03").orders, 2);
});

test("money split, top products, devices, fill and bought together", () => {
  const two = order({
    device: device("8 GB", 8, 6),
    items: [
      { kind: "device", name: "High Speed Pendrive 8 GB", price: 200, quantity: 1 },
      { kind: "course", product: "gita", name: "Gita", price: 1000, quantity: 1 },
      { kind: "course", product: "vishnu", name: "Vishnu", price: 400, quantity: 1 }
    ]
  });
  const a = computeOnDemandAnalytics({ orders: [order(), two], startDate: start, endDate: end });
  assert.deepEqual(a.split.map((s) => [s.name, s.revenueInr]), [["Products", 2400], ["Devices", 500], ["Printed books", 300], ["Delivery", 80]]);
  assert.equal(a.topProducts[0].name, "Gita");
  assert.equal(a.topProducts[0].units, 2);
  assert.deepEqual(a.devices.map((d) => [d.name, d.units]), [["High Speed Pendrive 32 GB", 1], ["High Speed Pendrive 8 GB", 1]]);
  assert.equal(a.averageFill, 50); // 8/32 and 6/8 -> 25% and 75%
  assert.equal(a.boughtTogether[0].name, "Gita + Vishnu");
});

test("operations: not shipped, waiting for stock, books to print, old orders, unpaid checkouts", () => {
  const old = order({ paymentMeta: { paidAt: new Date(Date.now() - 5 * 86400000) }, device: { ...device("32 GB", 32, 8), backorder: true } });
  const fresh = order({ paymentMeta: { paidAt: new Date() }, items: [{ kind: "printable", name: "Book", price: 300, quantity: 2, printCount: 1 }] });
  const shipped = order({ shippedAt: new Date("2026-12-05T10:00:00+05:30") });
  const a = computeOnDemandAnalytics({ orders: [shipped], open: [old, fresh], unpaid: [{ total: 900 }, { total: 100 }], startDate: start, endDate: end });
  assert.deepEqual(a.operations, { notShipped: 2, waitingForStock: 1, olderThan3Days: 1, booksToPrint: 2, averageDaysToShip: 2 });
  assert.deepEqual(a.unpaid, { orders: 2, valueInr: 1000 });
});

test("an empty period has zeros and nothing to compare", () => {
  const a = computeOnDemandAnalytics({ startDate: start, endDate: end });
  assert.equal(a.summary.orders, 0);
  assert.equal(a.changes.netInr, null);
  assert.equal(a.averageFill, null);
  assert.equal(a.operations.averageDaysToShip, null);
});
