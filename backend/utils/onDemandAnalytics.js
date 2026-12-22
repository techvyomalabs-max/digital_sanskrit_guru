"use strict";

// OnDemand figures for the OnDemand tab of Sales Analytics. Separate from the store's
// figures (utils/salesAnalytics.js is only read from, never changed), so store numbers,
// the Dashboard and Finance stay exactly as they are.

const { istDay, buildBuckets } = require("./salesAnalytics");

const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const text = (v) => String(v ?? "").trim();
// Order lines read "Gita (on Standard Pendrive 16 GB)": the product is the part before
const productName = (line) => text(line?.name).replace(/\s*\(on [^)]*\)\s*$/, "") || "Product";
const lines = (order) => (Array.isArray(order?.items) ? order.items : []);
const lineValue = (line) => Number(line?.price || 0) * Math.max(1, Number(line?.quantity || 1));
const refundOf = (order) => (order?.paymentStatus === "Refunded" ? Math.min(Number(order?.paymentMeta?.refundedAmount || 0), Number(order?.total || 0)) : 0);

function change(current, previous) {
  if (!previous) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function summarize(orders) {
  let gross = 0;
  let refunded = 0;
  let refundedOrders = 0;
  let products = 0;
  let books = 0;
  for (const order of orders) {
    gross += Number(order.total || 0);
    const r = refundOf(order);
    refunded += r;
    if (r > 0) refundedOrders += 1;
    for (const line of lines(order)) {
      if (line.kind === "course") products += 1;
      if (line.kind === "printable") books += Math.max(1, Number(line.quantity || 1));
    }
  }
  const net = gross - refunded;
  return {
    orders: orders.length,
    grossInr: round2(gross),
    refundedInr: round2(refunded),
    netInr: round2(net),
    refundedOrders,
    averageOrderInr: orders.length ? round2(net / orders.length) : 0,
    productsLoaded: products,
    printedBooks: books
  };
}

const ranked = (map, limit, by = "revenueInr") =>
  [...map.values()].sort((a, b) => b[by] - a[by] || b.units - a.units).slice(0, limit);

function bump(map, key, name, units, revenueInr) {
  const row = map.get(key) || { name, units: 0, revenueInr: 0, orders: 0 };
  row.units += units;
  row.revenueInr = round2(row.revenueInr + revenueInr);
  row.orders += 1;
  map.set(key, row);
  return row;
}

/**
 * orders / previousOrders: paid or refunded OnDemand orders created in the period and the
 * equally long period before it. unpaid: orders left at "Awaiting payment" in the period.
 * open: every paid order not shipped yet (for the operations figures, whatever the period).
 */
function computeOnDemandAnalytics({ orders = [], previousOrders = [], unpaid = [], open = [], startDate, endDate }) {
  const summary = summarize(orders);
  const previous = summarize(previousOrders);
  const { unit, buckets } = buildBuckets(startDate, endDate);
  const byKey = new Map(buckets.map((b) => [b.key, { ...b, netInr: 0, orders: 0 }]));

  const split = { devices: 0, products: 0, books: 0, delivery: 0 };
  const products = new Map();
  const devices = new Map();
  const states = new Map();
  const pairs = new Map();
  let fillSum = 0;
  let fillCount = 0;
  let shipDays = 0;
  let shipped = 0;

  for (const order of orders) {
    const net = Number(order.total || 0) - refundOf(order);
    const day = istDay(order.createdAt);
    const bucket = byKey.get(unit === "day" ? day : day.slice(0, 7));
    if (bucket) {
      bucket.netInr = round2(bucket.netInr + net);
      bucket.orders += 1;
    }
    split.delivery += Number(order.deliveryCharge || 0);

    const names = [];
    for (const line of lines(order)) {
      const value = lineValue(line);
      if (line.kind === "device") split.devices += value;
      else if (line.kind === "printable") split.books += value;
      else split.products += value;
      if (line.kind === "course") {
        const key = text(line.product) || `name:${text(line.name).toLowerCase()}`;
        bump(products, key, productName(line), 1, value);
        names.push({ key, name: productName(line) });
      }
    }
    // Products bought together (each pair once per order)
    const unique = [...new Map(names.map((n) => [n.key, n])).values()].sort((a, b) => a.key.localeCompare(b.key));
    for (let i = 0; i < unique.length; i += 1) {
      for (let j = i + 1; j < unique.length; j += 1) {
        const key = `${unique[i].key}+${unique[j].key}`;
        const row = pairs.get(key) || { name: `${unique[i].name} + ${unique[j].name}`, units: 0, revenueInr: 0, orders: 0 };
        row.orders += 1;
        row.units += 1;
        pairs.set(key, row);
      }
    }

    const d = order.device;
    if (d?.storage) {
      const deviceLine = lines(order).find((l) => l.kind === "device");
      bump(devices, `${d.key}|${d.typeKey}|${d.storage}`, `${d.typeLabel || d.label || "Device"} ${d.storage}`, 1, deviceLine ? lineValue(deviceLine) : 0);
      if (Number(d.storageGb) > 0) {
        fillSum += Math.min(1, Number(d.usedGb || 0) / Number(d.storageGb));
        fillCount += 1;
      }
    }
    const state = text(order.shipping?.state) || "Not recorded";
    bump(states, state, state, 0, net);

    const paidAt = order.paymentMeta?.paidAt || order.createdAt;
    if (order.shippedAt && paidAt) {
      shipDays += (new Date(order.shippedAt) - new Date(paidAt)) / 86400000;
      shipped += 1;
    }
  }

  const splitTotal = split.devices + split.products + split.books + split.delivery;
  const share = (v) => (splitTotal ? Math.round((v / splitTotal) * 100) : 0);
  const now = Date.now();
  const booksToPrint = open.reduce(
    (sum, o) => sum + lines(o).filter((l) => l.kind === "printable").reduce((s, l) => s + Math.max(0, Math.max(1, Number(l.quantity || 1)) - Number(l.printCount || 0)), 0),
    0
  );

  return {
    range: { from: istDay(startDate), to: istDay(endDate), unit },
    summary,
    previous,
    changes: {
      netInr: change(summary.netInr, previous.netInr),
      orders: change(summary.orders, previous.orders),
      averageOrderInr: change(summary.averageOrderInr, previous.averageOrderInr),
      productsLoaded: change(summary.productsLoaded, previous.productsLoaded)
    },
    trend: [...byKey.values()],
    split: [
      { name: "Products", revenueInr: round2(split.products), share: share(split.products) },
      { name: "Devices", revenueInr: round2(split.devices), share: share(split.devices) },
      { name: "Printed books", revenueInr: round2(split.books), share: share(split.books) },
      { name: "Delivery", revenueInr: round2(split.delivery), share: share(split.delivery) }
    ].filter((r) => r.revenueInr > 0),
    topProducts: ranked(products, 10),
    boughtTogether: ranked(pairs, 5, "orders"),
    devices: ranked(devices, 10, "units"),
    averageFill: fillCount ? Math.round((fillSum / fillCount) * 100) : null,
    states: ranked(states, 10),
    unpaid: { orders: unpaid.length, valueInr: round2(unpaid.reduce((s, o) => s + Number(o.total || 0), 0)) },
    operations: {
      notShipped: open.length,
      waitingForStock: open.filter((o) => o.device?.backorder).length,
      olderThan3Days: open.filter((o) => now - new Date(o.paymentMeta?.paidAt || o.createdAt).getTime() > 3 * 86400000).length,
      booksToPrint,
      averageDaysToShip: shipped ? Math.round((shipDays / shipped) * 10) / 10 : null
    }
  };
}

module.exports = { computeOnDemandAnalytics };
