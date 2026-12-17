"use strict";

// OnDemand figures for the OnDemand tab of Finance & Taxes. Separate from DSG's finance code
// (financeReports.js / financeLedger.js are not used or changed), so the signed-off DSG
// registers stay exactly as they are.
//
//  - Invoices belong to the period of their invoice date (OD/2026-27/0001).
//  - Refunds on invoiced orders are credit notes (OCN/2026-27/0001), in the period of the
//    refund; their tax is the invoice's tax in proportion to the amount refunded.

const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const text = (v) => String(v ?? "").trim();
const IST = "Asia/Kolkata";
const istDate = (value) => (value ? new Intl.DateTimeFormat("en-CA", { timeZone: IST }).format(new Date(value)) : "");
const orderRef = (order) => `OD-${String(order._id).slice(-8).toUpperCase()}`;

/** Every taxed part of an invoice: its lines and the delivery parts. */
function taxParts(order) {
  const parts = [];
  for (const line of order.items || []) {
    const t = line.tax || {};
    parts.push({
      kind: line.kind,
      name: line.name,
      hsnSac: text(line.hsnSac) || "—",
      rate: Number(t.rate ?? line.gstRate) || 0,
      taxable: Number(t.taxable) || 0,
      cgst: Number(t.cgst) || 0,
      sgst: Number(t.sgst) || 0,
      igst: Number(t.igst) || 0,
      total: Number(t.total) || 0
    });
  }
  for (const p of order?.taxDetails?.delivery?.parts || []) {
    parts.push({
      kind: "delivery",
      name: "Delivery charges",
      hsnSac: text(p.hsnSac) || "—",
      rate: Number(p.rate) || 0,
      taxable: Number(p.taxable) || 0,
      cgst: Number(p.cgst) || 0,
      sgst: Number(p.sgst) || 0,
      igst: Number(p.igst) || 0,
      total: Number(p.total) || 0
    });
  }
  return parts;
}

function addUp(parts, scale = 1) {
  const s = (k) => round2(parts.reduce((sum, p) => sum + p[k], 0) * scale);
  const taxable = s("taxable");
  const cgst = s("cgst");
  const sgst = s("sgst");
  const igst = s("igst");
  return { taxable, cgst, sgst, igst, tax: round2(cgst + sgst + igst), total: s("total") };
}

function partyOf(order) {
  const gstin = text(order.billing?.gstin);
  return {
    customer: text(order.billing?.businessName) || text(order.billing?.name) || text(order.shipping?.name) || text(order.user?.name),
    email: text(order.billing?.email) || text(order.shipping?.email) || text(order.user?.email),
    gstin,
    b2b: Boolean(gstin),
    placeOfSupply: text(order.billing?.state) || text(order.shipping?.state) || "Not recorded",
    // Saved when the order was priced; very old test orders may not have it
    taxType: order?.taxDetails?.isLocal === true ? "CGST + SGST" : order?.taxDetails?.isLocal === false ? "IGST" : "Not recorded"
  };
}

function invoiceRow(order) {
  return {
    orderId: String(order._id),
    orderRef: orderRef(order),
    invoiceNumber: order.invoiceNumber || "",
    invoiceDate: order.invoiceIssuedAt,
    paymentStatus: order.paymentStatus,
    paymentId: order.paymentMeta?.razorpayPaymentId || "",
    ...partyOf(order),
    ...addUp(taxParts(order)),
    invoiceTotal: round2(order.total)
  };
}

/** The credit note for an order's refund: the invoice's tax in proportion to the refund. */
function creditNoteRow(order) {
  const amount = Number(order.creditNote?.amount || order.paymentMeta?.refundedAmount || 0);
  const ratio = Number(order.total) > 0 ? Math.min(1, amount / Number(order.total)) : 0;
  return {
    orderId: String(order._id),
    orderRef: orderRef(order),
    creditNoteNumber: order.creditNote?.number || "",
    creditNoteDate: order.creditNote?.issuedAt,
    invoiceNumber: order.invoiceNumber || "",
    invoiceDate: order.invoiceIssuedAt,
    reason: text(order.paymentMeta?.refundNote) || "Refund",
    ...partyOf(order),
    ...addUp(taxParts(order), ratio),
    refundAmount: round2(amount),
    full: ratio >= 0.999
  };
}

/** GST by HSN/SAC and rate: invoices less credit notes. */
function gstSummary(invoiceOrders, creditOrders) {
  const map = new Map();
  const add = (order, sign, scale) => {
    for (const p of taxParts(order)) {
      const key = `${p.hsnSac}|${p.rate}`;
      const row = map.get(key) || { hsnSac: p.hsnSac, rate: p.rate, taxable: 0, cgst: 0, sgst: 0, igst: 0, total: 0 };
      for (const k of ["taxable", "cgst", "sgst", "igst", "total"]) row[k] = round2(row[k] + sign * p[k] * scale);
      map.set(key, row);
    }
  };
  invoiceOrders.forEach((o) => add(o, 1, 1));
  creditOrders.forEach((o) => {
    const amount = Number(o.creditNote?.amount || 0);
    add(o, -1, Number(o.total) > 0 ? Math.min(1, amount / Number(o.total)) : 0);
  });
  return [...map.values()]
    .map((r) => ({ ...r, tax: round2(r.cgst + r.sgst + r.igst) }))
    .sort((a, b) => a.hsnSac.localeCompare(b.hsnSac) || a.rate - b.rate);
}

/**
 * invoiceOrders: orders invoiced in the period. creditOrders: orders whose credit note is
 * dated in the period (their invoice may be from an earlier period).
 */
function computeOnDemandFinance({ invoiceOrders = [], creditOrders = [] }) {
  const invoices = invoiceOrders.map(invoiceRow).sort((a, b) => new Date(a.invoiceDate) - new Date(b.invoiceDate));
  const creditNotes = creditOrders.map(creditNoteRow).sort((a, b) => new Date(a.creditNoteDate) - new Date(b.creditNoteDate));
  const sum = (rows, k) => round2(rows.reduce((s, r) => s + (Number(r[k]) || 0), 0));
  const inv = { count: invoices.length, taxable: sum(invoices, "taxable"), cgst: sum(invoices, "cgst"), sgst: sum(invoices, "sgst"), igst: sum(invoices, "igst"), tax: sum(invoices, "tax"), total: sum(invoices, "invoiceTotal") };
  const cn = { count: creditNotes.length, taxable: sum(creditNotes, "taxable"), cgst: sum(creditNotes, "cgst"), sgst: sum(creditNotes, "sgst"), igst: sum(creditNotes, "igst"), tax: sum(creditNotes, "tax"), total: sum(creditNotes, "refundAmount") };
  const b2b = invoices.filter((r) => r.b2b);
  return {
    summary: {
      invoices: inv,
      creditNotes: cn,
      net: {
        taxable: round2(inv.taxable - cn.taxable),
        cgst: round2(inv.cgst - cn.cgst),
        sgst: round2(inv.sgst - cn.sgst),
        igst: round2(inv.igst - cn.igst),
        tax: round2(inv.tax - cn.tax),
        total: round2(inv.total - cn.total)
      },
      b2b: { count: b2b.length, taxable: sum(b2b, "taxable"), tax: sum(b2b, "tax") },
      b2c: { count: invoices.length - b2b.length, taxable: round2(inv.taxable - sum(b2b, "taxable")), tax: round2(inv.tax - sum(b2b, "tax")) }
    },
    invoices,
    creditNotes,
    gst: gstSummary(invoiceOrders, creditOrders)
  };
}

// ── CSV downloads ───────────────────────────────────────────────────────────

const REPORTS = {
  sales: "OnDemand sales register (one row per invoice)",
  lines: "OnDemand invoice lines (one row per line and delivery part)",
  gst: "OnDemand GST summary by HSN/SAC and rate",
  "credit-notes": "OnDemand credit notes (refunds)"
};

const csvCell = (value) => {
  let s = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`; // keep spreadsheets from running it
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const money = (v) => round2(v).toFixed(2);
const toCsv = (rows) => `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;

function onDemandFinanceCsv(report, { invoiceOrders = [], creditOrders = [] }) {
  const { invoices, creditNotes, gst } = computeOnDemandFinance({ invoiceOrders, creditOrders });
  if (report === "lines") {
    const rows = [["Invoice Number", "Invoice Date", "Order Ref", "Customer", "GSTIN", "Place Of Supply", "Tax Type", "Line", "Line Type", "HSN/SAC", "GST Rate %", "Taxable INR", "CGST INR", "SGST INR", "IGST INR", "Total INR"]];
    for (const order of [...invoiceOrders].sort((a, b) => new Date(a.invoiceIssuedAt) - new Date(b.invoiceIssuedAt))) {
      const party = partyOf(order);
      for (const p of taxParts(order)) {
        rows.push([order.invoiceNumber, istDate(order.invoiceIssuedAt), orderRef(order), party.customer, party.gstin, party.placeOfSupply, party.taxType, p.name, p.kind, p.hsnSac, p.rate, money(p.taxable), money(p.cgst), money(p.sgst), money(p.igst), money(p.total)]);
      }
    }
    return toCsv(rows);
  }
  if (report === "gst") {
    const rows = [["HSN/SAC", "GST Rate %", "Taxable INR", "CGST INR", "SGST INR", "IGST INR", "Total Tax INR", "Total INR"]];
    gst.forEach((r) => rows.push([r.hsnSac, r.rate, money(r.taxable), money(r.cgst), money(r.sgst), money(r.igst), money(r.tax), money(r.total)]));
    return toCsv(rows);
  }
  if (report === "credit-notes") {
    const rows = [["Credit Note Number", "Credit Note Date", "Against Invoice", "Invoice Date", "Order Ref", "Customer", "GSTIN", "Place Of Supply", "Tax Type", "Full Or Part", "Refund INR", "Taxable INR", "CGST INR", "SGST INR", "IGST INR", "Reason"]];
    creditNotes.forEach((r) => rows.push([r.creditNoteNumber, istDate(r.creditNoteDate), r.invoiceNumber, istDate(r.invoiceDate), r.orderRef, r.customer, r.gstin, r.placeOfSupply, r.taxType, r.full ? "Full" : "Part", money(r.refundAmount), money(r.taxable), money(r.cgst), money(r.sgst), money(r.igst), r.reason]));
    return toCsv(rows);
  }
  const rows = [["Invoice Number", "Invoice Date", "Order Ref", "Payment Status", "Payment ID", "Customer", "Email", "GSTIN", "B2B/B2C", "Place Of Supply", "Tax Type", "Taxable INR", "CGST INR", "SGST INR", "IGST INR", "Total Tax INR", "Invoice Total INR"]];
  invoices.forEach((r) => rows.push([r.invoiceNumber, istDate(r.invoiceDate), r.orderRef, r.paymentStatus, r.paymentId, r.customer, r.email, r.gstin, r.b2b ? "B2B" : "B2C", r.placeOfSupply, r.taxType, money(r.taxable), money(r.cgst), money(r.sgst), money(r.igst), money(r.tax), money(r.invoiceTotal)]));
  return toCsv(rows);
}

// ── Filters (customer type, supply, state, refunds) ───────────────────────────

const FILTER_VALUES = { type: ["b2b", "b2c"], supply: ["intra", "inter"], refund: ["none", "refunded"] };

/** Reads ?type=b2b|b2c&supply=intra|inter&state=…&refund=none|refunded; unknown values are ignored. */
function parseFilters(query = {}) {
  const out = {};
  for (const [k, allowed] of Object.entries(FILTER_VALUES)) if (allowed.includes(text(query[k]))) out[k] = text(query[k]);
  const state = text(query.state).slice(0, 80);
  if (state) out.state = state;
  return out;
}

function matchesFilters(order, f = {}) {
  const party = partyOf(order);
  if (f.type && (f.type === "b2b") !== party.b2b) return false;
  if (f.supply === "intra" && party.taxType !== "CGST + SGST") return false;
  if (f.supply === "inter" && party.taxType !== "IGST") return false;
  if (f.state && party.placeOfSupply.toLowerCase() !== f.state.toLowerCase()) return false;
  const refunded = Number(order.paymentMeta?.refundedAmount) > 0 || order.paymentStatus === "Refunded";
  if (f.refund === "refunded" && !refunded) return false;
  if (f.refund === "none" && refunded) return false;
  return true;
}

/** Keeps the invoices and credit notes that match; states lists every place of supply before filtering. */
function filterFinanceOrders({ invoiceOrders = [], creditOrders = [] }, filters = {}) {
  const byName = new Map(); // one entry per state, however its case was typed
  for (const o of [...invoiceOrders, ...creditOrders]) {
    const st = partyOf(o).placeOfSupply;
    if (!byName.has(st.toLowerCase())) byName.set(st.toLowerCase(), st);
  }
  const states = [...byName.values()].sort((a, b) => a.localeCompare(b));
  return {
    invoiceOrders: invoiceOrders.filter((o) => matchesFilters(o, filters)),
    creditOrders: creditOrders.filter((o) => matchesFilters(o, filters)),
    states
  };
}

// ── Paging (lists are sent a page at a time; totals are always over everything) ─

const PAGE_SIZE = 50;

/** One page of rows. page is 1-based and kept within range. */
function pageOf(rows = [], page = 1, size = PAGE_SIZE) {
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(Math.max(1, Number.parseInt(page, 10) || 1), pages);
  return { rows: rows.slice((current - 1) * size, current * size), total, page: current, pages, size };
}

/** Rows whose given fields contain the search text (case ignored). */
function searchRows(rows = [], q = "", keys = []) {
  const needle = text(q).toLowerCase().slice(0, 100);
  if (!needle) return rows;
  return rows.filter((r) => keys.some((k) => String(r[k] ?? "").toLowerCase().includes(needle)));
}

const INVOICE_SEARCH = ["invoiceNumber", "orderRef", "customer", "email", "gstin", "placeOfSupply", "paymentId"];
const CREDIT_NOTE_SEARCH = ["creditNoteNumber", "invoiceNumber", "orderRef", "customer", "gstin", "placeOfSupply", "reason"];

/** ?from=YYYY-MM-DD&to=YYYY-MM-DD in India time ("to" included); default this month. */
function parsePeriod(query = {}) {
  let from = text(query.from);
  let to = text(query.to);
  if (!from || !to) {
    const today = istDate(new Date());
    const [y, m] = today.split("-").map(Number);
    from = from || `${today.slice(0, 7)}-01`;
    to = to || `${today.slice(0, 7)}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return { error: "Dates must be in YYYY-MM-DD format." };
  const start = new Date(`${from}T00:00:00+05:30`);
  const endExclusive = new Date(new Date(`${to}T00:00:00+05:30`).getTime() + 86400000);
  if (Number.isNaN(start.getTime()) || Number.isNaN(endExclusive.getTime()) || start >= endExclusive) return { error: "Choose a start date on or before the end date." };
  if (endExclusive - start > 400 * 86400000) return { error: "Choose a period of at most a year." };
  return { from, to, start, endExclusive };
}

module.exports = { computeOnDemandFinance, onDemandFinanceCsv, parsePeriod, parseFilters, filterFinanceOrders, pageOf, searchRows, INVOICE_SEARCH, CREDIT_NOTE_SEARCH, PAGE_SIZE, REPORTS, taxParts };
