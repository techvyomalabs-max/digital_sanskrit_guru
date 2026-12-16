"use strict";

// Shared steps for OnDemand orders: loading settings, recording a payment, the invoice PDF
// and the finance export. Used by routes/onDemandRoutes.js and the Razorpay webhook.

const OnDemandSettings = require("../models/OnDemandSettings");
const OnDemandOrder = require("../models/OnDemandOrder");
const StoreSettings = require("../models/StoreSettings");
const getRazorpayClient = require("./razorpay");
const { verifyRazorpayPaymentByLookup } = require("./paymentVerification");
const { normalizeOnDemandSettings } = require("./onDemandPricing");
const { buildInvoice } = require("./invoiceData");
const { renderInvoicePdf } = require("./invoicePdfGenerator");

const text = (v) => String(v ?? "").trim();
const money = (v) => (Math.round((Number(v) || 0) * 100) / 100).toFixed(2);

async function loadOnDemandSettings() {
  const saved = await OnDemandSettings.findOne().lean();
  return { saved, settings: normalizeOnDemandSettings(saved || {}) };
}

/** Marks a waiting order paid (once). Returns true when this call recorded the payment. */
async function recordOnDemandPayment(order, payment, { by = "checkout" } = {}) {
  if (!order || order.paymentStatus === "Paid") return false;
  const now = new Date();
  const updated = await OnDemandOrder.findOneAndUpdate(
    { _id: order._id, paymentStatus: { $ne: "Paid" } },
    {
      $set: {
        paymentStatus: "Paid",
        status: order.status === "Awaiting payment" ? "Placed" : order.status,
        "paymentMeta.razorpayPaymentId": String(payment?.id || ""),
        "paymentMeta.paidAt": payment?.created_at ? new Date(payment.created_at * 1000) : now
      },
      $push: { statusHistory: { status: "Placed", at: now, by, note: "Payment received" } }
    },
    { returnDocument: "after" }
  );
  if (!updated) return false;
  // One device of the size picked leaves the stock (once per order)
  const { settings } = await loadOnDemandSettings();
  await require("./onDemandStock").takeStockForOrder(updated, settings, { by });
  // Order confirmed: email and WhatsApp, once (only the call that recorded the payment)
  await require("./onDemandMessages").notifyOnDemandOrder(updated, "Placed");
  return true;
}

/**
 * Looks the order's payment up at Razorpay (for an admin, or when the browser closed after
 * paying) and records it if it was captured for the right amount.
 */
async function refreshOnDemandPayment(order, { by = "admin" } = {}) {
  const razorpayOrderId = text(order?.paymentMeta?.razorpayOrderId);
  if (!razorpayOrderId) return { ok: false, reason: "NO_PAYMENT_STARTED" };
  if (order.paymentStatus === "Paid") return { ok: true, already: true };

  let payments;
  try {
    payments = await getRazorpayClient().orders.fetchPayments(razorpayOrderId);
  } catch {
    return { ok: false, reason: "GATEWAY_LOOKUP_FAILED" };
  }
  const list = Array.isArray(payments?.items) ? payments.items : [];
  const candidate = list.find((p) => p.status === "captured") || list.find((p) => p.status === "authorized");
  if (!candidate) return { ok: false, reason: "NOT_PAID" };

  const check = await verifyRazorpayPaymentByLookup({
    razorpayOrderId,
    razorpayPaymentId: candidate.id,
    expectedAmount: order.total,
    expectedCurrency: "INR"
  });
  if (!check.ok) return { ok: false, reason: check.reason };
  await recordOnDemandPayment(order, check.payment, { by });
  return { ok: true };
}

/** The seller printed on invoices: saved on the order, else the store's business details. */
async function sellerFor(order) {
  if (text(order?.sellerDetails?.gstin)) return null;
  const settings = await StoreSettings.findOne().select("businessDetails").lean();
  return settings?.businessDetails || null;
}

/** The invoice in DSG's invoice shape, so it prints with the same PDF code. */
function onDemandInvoice(order, { user = null, seller = null } = {}) {
  const lines = (order.items || []).map((line) => ({
    name: line.name,
    quantity: line.quantity || 1,
    price: line.price,
    hsnSac: line.hsnSac,
    tax: line.tax
  }));
  const invoice = buildInvoice(
    {
      ...order,
      items: lines,
      shipping: order.shipping,
      billing: order.billing,
      paymentMethod: "Online (Razorpay)"
    },
    { user, seller }
  );
  return { ...invoice, orderRef: `OD-${String(order._id).slice(-8).toUpperCase()}` };
}

async function onDemandInvoicePdf(order, user) {
  return renderInvoicePdf(onDemandInvoice(order, { user, seller: await sellerFor(order) }));
}

const csvCell = (value) => {
  let s = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`; // keep spreadsheets from running it
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const EXPORT_HEADERS = [
  "Invoice Number", "Invoice Date", "Order Ref", "Order Date", "Payment Status", "Payment ID", "Order Status",
  "Customer Name", "Email", "Phone", "Customer GSTIN", "Place Of Supply", "Tax Type",
  "Line", "Line Type", "HSN/SAC", "GST Rate %", "Amount INR", "Taxable INR", "CGST INR", "SGST INR", "IGST INR"
];

const istDate = (value) =>
  value ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(value)) : "";

/** One row per invoice line, plus one per delivery part: the OnDemand sales register for finance. */
function onDemandExportCsv(orders) {
  const rows = [EXPORT_HEADERS];
  for (const order of orders) {
    const isLocal = order?.taxDetails?.isLocal === true;
    const base = [
      order.invoiceNumber || "",
      istDate(order.invoiceIssuedAt),
      `OD-${String(order._id).slice(-8).toUpperCase()}`,
      istDate(order.createdAt),
      order.paymentStatus,
      order.paymentMeta?.razorpayPaymentId || "",
      order.status,
      order.billing?.name || order.shipping?.name || order.user?.name || "",
      order.billing?.email || order.user?.email || "",
      order.shipping?.phone || "",
      order.billing?.gstin || "",
      order.shipping?.state || "",
      isLocal ? "CGST + SGST" : "IGST"
    ];
    for (const line of order.items || []) {
      const t = line.tax || {};
      rows.push([...base, line.name, line.kind, line.hsnSac, t.rate ?? line.gstRate, money(t.total), money(t.taxable), money(t.cgst), money(t.sgst), money(t.igst)]);
    }
    for (const part of order?.taxDetails?.delivery?.parts || []) {
      rows.push([...base, "Delivery charges", "delivery", part.hsnSac, part.rate, money(part.total), money(part.taxable), money(part.cgst), money(part.sgst), money(part.igst)]);
    }
  }
  return `﻿${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

module.exports = {
  loadOnDemandSettings,
  recordOnDemandPayment,
  refreshOnDemandPayment,
  onDemandInvoice,
  onDemandInvoicePdf,
  onDemandExportCsv,
  EXPORT_HEADERS
};
