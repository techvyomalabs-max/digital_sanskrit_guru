"use strict";

// OnDemand daily sales and the Razorpay check for the OnDemand tab of Finance & Taxes.
// Only reads: nothing here changes a payment, an OnDemand order or anything of DSG's.
// DSG and OnDemand share one Razorpay account, so a payment counts as OnDemand only when its
// Razorpay order belongs to an OnDemand order (receipt "od_…" / notes.source "ondemand").

const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const text = (v) => String(v ?? "").trim();
const IST = "Asia/Kolkata";
const istDate = (value) => (value ? new Intl.DateTimeFormat("en-CA", { timeZone: IST }).format(new Date(value)) : "");
const orderRef = (order) => `OD-${String(order._id).slice(-8).toUpperCase()}`;
const paidAtOf = (order) => order?.paymentMeta?.paidAt || order?.createdAt || null;
const rupeesFromPaise = (paise) => round2((Number(paise) || 0) / 100);

// ── Daily sales ─────────────────────────────────────────────────────────────

/** Every day of the period (India time), "to" included. */
function daysOf(period) {
  const out = [];
  for (let t = period.start.getTime(); t < period.endExclusive.getTime(); t += 86400000) out.push(istDate(new Date(t)));
  return out;
}

/**
 * paidOrders: orders paid in the period (by paidAt; may be refunded later).
 * refundedOrders: orders with a refund dated in the period.
 * invoicedOrders: orders invoiced in the period.
 * Money is counted on the day it moved: sales on the day paid, refunds on the day refunded.
 */
function dailySales(period, { paidOrders = [], refundedOrders = [], invoicedOrders = [] }) {
  const map = new Map(daysOf(period).map((d) => [d, { date: d, orders: 0, sales: 0, devices: 0, printedBooks: 0, refunds: 0, refundCount: 0, invoices: 0, invoiced: 0 }]));
  const row = (when) => map.get(istDate(when));
  for (const o of paidOrders) {
    const r = row(paidAtOf(o));
    if (!r) continue;
    r.orders += 1;
    r.sales = round2(r.sales + (Number(o.total) || 0));
    for (const it of o.items || []) {
      if (it.kind === "device") r.devices += Number(it.quantity) || 1;
      if (it.kind === "printable") r.printedBooks += Number(it.quantity) || 1;
    }
  }
  for (const o of refundedOrders) {
    const r = row(o.paymentMeta?.refundedAt);
    if (!r) continue;
    r.refundCount += 1;
    r.refunds = round2(r.refunds + (Number(o.paymentMeta?.refundedAmount) || 0));
  }
  for (const o of invoicedOrders) {
    const r = row(o.invoiceIssuedAt);
    if (!r) continue;
    r.invoices += 1;
    r.invoiced = round2(r.invoiced + (Number(o.total) || 0));
  }
  const days = [...map.values()].map((r) => ({ ...r, net: round2(r.sales - r.refunds), average: r.orders ? round2(r.sales / r.orders) : 0 }));
  const sum = (k) => round2(days.reduce((s, r) => s + r[k], 0));
  const totals = { orders: sum("orders"), sales: sum("sales"), refunds: sum("refunds"), refundCount: sum("refundCount"), net: sum("net"), devices: sum("devices"), printedBooks: sum("printedBooks"), invoices: sum("invoices"), invoiced: sum("invoiced") };
  totals.average = totals.orders ? round2(totals.sales / totals.orders) : 0;
  const best = days.reduce((b, r) => (r.sales > (b?.sales || 0) ? r : b), null);
  return { days, totals, best: best ? { date: best.date, sales: best.sales, orders: best.orders } : null };
}

// ── Razorpay check ──────────────────────────────────────────────────────────

const PAGE = 100;
const MAX_PAGES = 30; // 3,000 payments in a period is far beyond OnDemand's volume

/** Razorpay list calls, page by page. Returns { items, truncated }. */
async function listAll(call, params) {
  const items = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const res = await call({ ...params, count: PAGE, skip: page * PAGE });
    const batch = Array.isArray(res?.items) ? res.items : [];
    items.push(...batch);
    if (batch.length < PAGE) return { items, truncated: false };
  }
  return { items, truncated: true };
}

const isOnDemandRzpOrder = (o) => text(o?.notes?.source) === "ondemand" || /^od_/.test(text(o?.receipt));

/**
 * Razorpay payments created in the period, plus the Razorpay orders that are OnDemand's
 * (orders are listed from 3 days earlier, as a payment can come a while after its order).
 */
async function fetchRazorpay(client, period) {
  const from = Math.floor(period.start.getTime() / 1000);
  const to = Math.floor(period.endExclusive.getTime() / 1000) - 1;
  const [payments, orders] = await Promise.all([
    listAll((p) => client.payments.all(p), { from, to }),
    listAll((p) => client.orders.all(p), { from: from - 3 * 86400, to })
  ]);
  return {
    payments: payments.items,
    onDemandRzpOrderIds: orders.items.filter(isOnDemandRzpOrder).map((o) => o.id),
    truncated: payments.truncated || orders.truncated
  };
}

const ISSUE_TEXT = {
  "paid-not-recorded": "Paid at Razorpay, but the order isn't marked paid. Open the order and use Check payment.",
  "no-order": "Paid at Razorpay for an OnDemand checkout that has no order here. Refund it in Razorpay, or contact the customer.",
  "amount-mismatch": "Razorpay took a different amount from the order total.",
  "refund-not-recorded": "Refunded in Razorpay, but the refund isn't recorded on the order.",
  "refund-mismatch": "The refund recorded on the order differs from what Razorpay refunded.",
  "refund-not-at-razorpay": "A refund is recorded on the order, but Razorpay shows no refund. Make the refund in Razorpay.",
  "not-at-razorpay": "Marked paid here, but no captured payment was found at Razorpay for this period."
};

/**
 * payments: Razorpay payment entities (paise). orders: OnDemand orders whose Razorpay order
 * or payment id appears in the payments, plus those marked paid in the period.
 * onDemandRzpOrderIds: Razorpay order ids that are OnDemand's even if their order was deleted.
 */
function reconcile({ payments = [], orders = [], onDemandRzpOrderIds = [], period }) {
  const byRzpOrder = new Map();
  const byPayment = new Map();
  for (const o of orders) {
    if (o.paymentMeta?.razorpayOrderId) byRzpOrder.set(o.paymentMeta.razorpayOrderId, o);
    if (o.paymentMeta?.razorpayPaymentId) byPayment.set(o.paymentMeta.razorpayPaymentId, o);
  }
  const odRzp = new Set(onDemandRzpOrderIds);
  const rows = [];
  const seenOrders = new Set();
  const totals = { payments: 0, gross: 0, fees: 0, feeTax: 0, refunded: 0, net: 0, matched: 0, issues: 0, otherPayments: 0 };

  for (const p of payments) {
    if (!["captured", "refunded"].includes(p.status)) continue;
    const order = byPayment.get(p.id) || byRzpOrder.get(p.order_id) || null;
    const onDemand = Boolean(order) || odRzp.has(p.order_id) || text(p.notes?.source) === "ondemand";
    if (!onDemand) {
      totals.otherPayments += 1; // DSG's, or anything else on the shared account: left alone
      continue;
    }
    const amount = rupeesFromPaise(p.amount);
    const refunded = rupeesFromPaise(p.amount_refunded);
    const fee = rupeesFromPaise(p.fee);
    const feeTax = rupeesFromPaise(p.tax);
    totals.payments += 1;
    totals.gross = round2(totals.gross + amount);
    totals.fees = round2(totals.fees + fee);
    totals.feeTax = round2(totals.feeTax + feeTax);
    totals.refunded = round2(totals.refunded + refunded);

    const issues = [];
    if (!order) issues.push("no-order");
    else {
      seenOrders.add(String(order._id));
      if (!["Paid", "Refunded"].includes(order.paymentStatus)) issues.push("paid-not-recorded");
      if (Math.abs(amount - round2(order.total)) > 0.01) issues.push("amount-mismatch");
      const recorded = round2(order.paymentMeta?.refundedAmount);
      if (refunded > 0 && !recorded) issues.push("refund-not-recorded");
      else if (refunded === 0 && recorded > 0) issues.push("refund-not-at-razorpay");
      else if (Math.abs(refunded - recorded) > 0.01) issues.push("refund-mismatch");
    }
    if (issues.length) totals.issues += 1;
    else totals.matched += 1;
    rows.push({
      paymentId: p.id,
      razorpayOrderId: p.order_id || "",
      paidAt: p.created_at ? new Date(p.created_at * 1000).toISOString() : null,
      method: text(p.method),
      razorpayStatus: p.status,
      amount,
      refunded,
      fee,
      feeTax,
      net: round2(amount - fee),
      orderId: order ? String(order._id) : "",
      orderRef: order ? orderRef(order) : "",
      customer: order ? text(order.shipping?.name) || text(order.user?.name) : text(p.email) || text(p.contact),
      orderTotal: order ? round2(order.total) : null,
      orderPaymentStatus: order ? order.paymentStatus : "",
      recordedRefund: order ? round2(order.paymentMeta?.refundedAmount) : 0,
      invoiceNumber: order?.invoiceNumber || "",
      issues,
      issueText: issues.map((k) => ISSUE_TEXT[k])
    });
  }

  // Orders marked paid in the period that Razorpay didn't list
  for (const o of orders) {
    if (seenOrders.has(String(o._id)) || !["Paid", "Refunded"].includes(o.paymentStatus)) continue;
    const paidAt = paidAtOf(o);
    if (!paidAt || new Date(paidAt) < period.start || new Date(paidAt) >= period.endExclusive) continue;
    totals.issues += 1;
    rows.push({
      paymentId: o.paymentMeta?.razorpayPaymentId || "",
      razorpayOrderId: o.paymentMeta?.razorpayOrderId || "",
      paidAt: new Date(paidAt).toISOString(),
      method: "",
      razorpayStatus: "not found",
      amount: 0,
      refunded: 0,
      fee: 0,
      feeTax: 0,
      net: 0,
      orderId: String(o._id),
      orderRef: orderRef(o),
      customer: text(o.shipping?.name) || text(o.user?.name),
      orderTotal: round2(o.total),
      orderPaymentStatus: o.paymentStatus,
      recordedRefund: round2(o.paymentMeta?.refundedAmount),
      invoiceNumber: o.invoiceNumber || "",
      issues: ["not-at-razorpay"],
      issueText: [ISSUE_TEXT["not-at-razorpay"]]
    });
  }

  totals.net = round2(totals.gross - totals.fees - totals.refunded);
  rows.sort((a, b) => (b.issues.length > 0) - (a.issues.length > 0) || new Date(a.paidAt) - new Date(b.paidAt));
  return { totals, rows };
}

// ── Keeping a check for a few minutes ───────────────────────────────────────
// Paging through a check's results mustn't call Razorpay again for every page, so each
// admin's latest checks are kept in memory for 15 minutes ("Check again" always refreshes).
// With several server processes a page may land on one without it; that one just checks again.

const CACHE_MS = 15 * 60 * 1000;
const CACHE_MAX = 30;
const checks = new Map();

function cachedCheck(key, now = Date.now()) {
  const hit = checks.get(key);
  if (!hit) return null;
  if (now - hit.at > CACHE_MS) {
    checks.delete(key);
    return null;
  }
  return hit.value;
}

function keepCheck(key, value, now = Date.now()) {
  checks.delete(key);
  checks.set(key, { at: now, value });
  while (checks.size > CACHE_MAX) checks.delete(checks.keys().next().value);
}

// ── CSV ─────────────────────────────────────────────────────────────────────

const csvCell = (value) => {
  let s = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const money = (v) => round2(v).toFixed(2);
const toCsv = (rows) => `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;

function dailySalesCsv(result) {
  const rows = [["Date", "Orders Paid", "Sales INR", "Refunds", "Refunds INR", "Net INR", "Average Order INR", "Devices", "Printed Books", "Invoices Issued", "Invoiced INR"]];
  result.days.forEach((d) => rows.push([d.date, d.orders, money(d.sales), d.refundCount, money(d.refunds), money(d.net), money(d.average), d.devices, d.printedBooks, d.invoices, money(d.invoiced)]));
  const t = result.totals;
  rows.push(["Total", t.orders, money(t.sales), t.refundCount, money(t.refunds), money(t.net), money(t.average), t.devices, t.printedBooks, t.invoices, money(t.invoiced)]);
  return toCsv(rows);
}

function reconcileCsv(result) {
  const rows = [["Result", "Payment ID", "Razorpay Order ID", "Paid At (IST)", "Method", "Razorpay Status", "Amount INR", "Refunded At Razorpay INR", "Razorpay Fee INR", "GST On Fee INR", "Order Ref", "Customer", "Order Total INR", "Order Payment Status", "Refund Recorded INR", "Invoice Number", "What To Check"]];
  for (const r of result.rows) {
    rows.push([
      r.issues.length ? "Check" : "Matched",
      r.paymentId,
      r.razorpayOrderId,
      r.paidAt ? new Intl.DateTimeFormat("en-IN", { timeZone: IST, dateStyle: "medium", timeStyle: "short" }).format(new Date(r.paidAt)) : "",
      r.method,
      r.razorpayStatus,
      money(r.amount),
      money(r.refunded),
      money(r.fee),
      money(r.feeTax),
      r.orderRef,
      r.customer,
      r.orderTotal == null ? "" : money(r.orderTotal),
      r.orderPaymentStatus,
      money(r.recordedRefund),
      r.invoiceNumber,
      r.issueText.join(" ")
    ]);
  }
  return toCsv(rows);
}

module.exports = { dailySales, reconcile, fetchRazorpay, isOnDemandRzpOrder, dailySalesCsv, reconcileCsv, cachedCheck, keepCheck, ISSUE_TEXT };
