"use strict";

// Emails and WhatsApp messages for OnDemand orders: confirmed on payment, then shipped
// (with the OnDemand invoice), delivered and cancelled. They use the store's email design
// (colours and logo from the order confirmation settings), its SMTP server and its approved
// WhatsApp templates with the same on/off switch. A failed message never fails the order.

const StoreSettings = require("../models/StoreSettings");
const User = require("../models/User");
const { sendEmail, htmlWrapper, escapeHtml, getCourierTrackingUrl } = require("./email");
const { sendWhatsAppOnDemandUpdate } = require("./whatsapp");
const { siteLink } = require("./siteLinks");

const SITE_NAME = "Digital Sanskrit Guru";
// "Books printed" and "Refunded" aren't order statuses: they're sent when that happens
const NOTIFY_STATUSES = ["Placed", "Preparing device", "Books printed", "Shipped", "Delivered", "Cancelled", "Refunded"];

const money = (v) => `₹${(Math.round((Number(v) || 0) * 100) / 100).toFixed(2)}`;
const codeOf = (order) => `OD-${String(order?._id || "").slice(-8).toUpperCase()}`;

async function emailLook() {
  try {
    const settings = await StoreSettings.findOne().select("orderConfirmationEmail").lean();
    return settings?.orderConfirmationEmail || {};
  } catch {
    return {};
  }
}

function recipient(order, user) {
  return String(user?.email || order?.shipping?.email || "").trim().toLowerCase();
}

function itemsTable(order) {
  const rows = (order.items || [])
    .map((line) => {
      const qty = Number(line.quantity || 1);
      const extra = line.kind === "printable" && line.binding ? ` <span style="color:#777">(${escapeHtml(line.binding)})</span>` : "";
      return `<tr><td>${escapeHtml(line.name)}${extra}</td><td style="text-align:center">${qty}</td><td style="text-align:right">${money(Number(line.price || 0) * qty)}</td></tr>`;
    })
    .join("");
  const device = order.mode !== "printable-only" && order.device?.label
    ? `<p><strong>Device:</strong> ${escapeHtml(order.device.label)}${order.device.storage ? `, ${escapeHtml(order.device.storage)}` : ""}</p>`
    : "";
  return `${device}
    <table>
      <thead><tr><th>Item</th><th style="text-align:center">Qty</th><th style="text-align:right">Price</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <table>
      <tr><td>Subtotal</td><td style="text-align:right">${money(order.subtotal)}</td></tr>
      <tr><td>GST</td><td style="text-align:right">${money(order.gstAmount)}</td></tr>
      <tr><td>Delivery</td><td style="text-align:right">${money(order.deliveryCharge)}</td></tr>
      <tr><td><strong>Total</strong></td><td style="text-align:right"><strong>${money(order.total)}</strong></td></tr>
    </table>`;
}

const longDate = (d) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });

function addressLine(order) {
  const s = order.shipping || {};
  return escapeHtml([s.name, s.address, s.city, s.state, s.pincode].filter(Boolean).join(", "));
}

function buildEmail(order, user, status) {
  const name = escapeHtml(user?.name || order?.shipping?.name || "Customer");
  const code = codeOf(order);
  const ordersLink = siteLink("/my-orders?tab=ondemand");
  const button = `<a class="cta" href="${ordersLink}">View my orders</a>`;

  if (status === "Placed") {
    const what = order.mode === "printable-only"
      ? "We'll print your books and send them to you."
      : "We'll load your products on the device and send it to you.";
    return {
      subject: `OnDemand order confirmed — ${code}`,
      body: `<h2>Thank you for your order, ${name}!</h2>
        <p>We've received your payment for OnDemand order <strong>${code}</strong>. ${what}
        We'll email you again when it's dispatched, with the tracking number and the invoice.</p>
        ${itemsTable(order)}
        <p><strong>Delivering to:</strong> ${addressLine(order)}</p>
        ${button}`
    };
  }
  if (status === "Shipped") {
    const courier = order.courier || "";
    const trackUrl = order.trackingUrl || (courier && order.trackingNumber ? getCourierTrackingUrl(courier, order.trackingNumber) : "");
    const tracking = order.trackingNumber
      ? `<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:16px;margin:16px 0">
          ${courier ? `<p style="margin:0 0 6px"><strong>Courier:</strong> ${escapeHtml(courier)}</p>` : ""}
          <p style="margin:0 0 ${trackUrl ? "12px" : "0"}"><strong>Tracking number:</strong> <code>${escapeHtml(order.trackingNumber)}</code></p>
          ${trackUrl ? `<a href="${escapeHtml(trackUrl)}" style="display:inline-block;padding:8px 16px;background:#1e293b;color:#fff;text-decoration:none;border-radius:6px;font-size:13px">Track your order</a>` : ""}
        </div>`
      : "";
    return {
      subject: `Your OnDemand order ${code} has shipped`,
      body: `<h2>Your order is on its way, ${name}!</h2>
        <p>OnDemand order <strong>${code}</strong> has been dispatched.${order.invoiceNumber ? " Your tax invoice is attached." : ""}</p>
        ${tracking}
        ${button}`
    };
  }
  if (status === "Preparing device") {
    return {
      subject: `We're preparing your OnDemand order ${code}`,
      body: `<h2>Your device is being prepared, ${name}</h2>
        <p>We're loading your products onto the device for OnDemand order <strong>${code}</strong>.
        We'll email you with the tracking number as soon as it's dispatched.</p>
        ${order.expectedDelivery?.to ? `<p>It should reach you by <strong>${escapeHtml(longDate(order.expectedDelivery.to))}</strong>.</p>` : ""}
        ${button}`
    };
  }
  if (status === "Books printed") {
    const more = order.mode === "printable-only" ? "We'll pack and dispatch them next." : "We'll dispatch them with your device.";
    return {
      subject: `Your books for OnDemand order ${code} are printed`,
      body: `<h2>Your books are printed, ${name}</h2>
        <p>The printed books for OnDemand order <strong>${code}</strong> are ready. ${more}
        We'll email you with the tracking number once it's on its way.</p>
        ${button}`
    };
  }
  if (status === "Refunded") {
    const amount = Number(order.paymentMeta?.refundedAmount || 0);
    const cn = order.creditNote?.number ? ` Credit note <strong>${escapeHtml(order.creditNote.number)}</strong> has been issued against invoice ${escapeHtml(order.invoiceNumber || "")}.` : "";
    return {
      subject: `Refund for your OnDemand order ${code}`,
      body: `<h2>Your refund is on its way</h2>
        <p>Hi ${name}, we've refunded <strong>₹${amount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
        for OnDemand order <strong>${code}</strong> to the way you paid. Banks usually take 5–7 working days to show it.${cn}</p>
        ${button}`
    };
  }
  if (status === "Delivered") {
    return {
      subject: `Your OnDemand order ${code} was delivered`,
      body: `<h2>Delivered!</h2><p>Hi ${name}, OnDemand order <strong>${code}</strong> has been delivered. We hope you enjoy learning with it.</p>${button}`
    };
  }
  const refund = order.paymentStatus === "Paid" || order.paymentStatus === "Refunded"
    ? " If you paid for it, the refund goes back to the way you paid."
    : "";
  return {
    subject: `Your OnDemand order ${code} was cancelled`,
    body: `<h2>Order cancelled</h2><p>Hi ${name}, OnDemand order <strong>${code}</strong> has been cancelled.${refund} If you have questions, just reply to this email.</p>${button}`
  };
}

async function sendOnDemandEmail(order, user, status) {
  const to = recipient(order, user);
  if (!to) return { skipped: true, reason: "No email address" };
  const look = await emailLook();
  const { subject, body } = buildEmail(order, user, status);
  const attachments = [];
  if (status === "Shipped" && order.invoiceNumber) {
    try {
      const { onDemandInvoicePdf } = require("./onDemandOrders");
      attachments.push({
        filename: `Invoice-${String(order.invoiceNumber).replace(/[^A-Za-z0-9-]+/g, "-")}.pdf`,
        content: await onDemandInvoicePdf(order, user),
        contentType: "application/pdf"
      });
    } catch (err) {
      console.error(`[OnDemand] Invoice PDF for the shipped email failed (${codeOf(order)}):`, err?.message);
    }
  }
  const html = htmlWrapper(
    escapeHtml(subject),
    body,
    look.headerBgColor,
    look.accentColor,
    look.headerText || SITE_NAME,
    look.headerSubtext,
    look.logoUrl
  );
  return sendEmail({
    to,
    subject,
    html,
    type: status === "Placed" ? "order-confirm" : "status-update",
    orderId: String(order._id),
    attachments
  });
}

/**
 * Sends the email and WhatsApp message for an OnDemand order that just reached `status`.
 * Never throws: messaging problems are logged and the order carries on.
 */
async function notifyOnDemandOrder(order, status) {
  if (!order || !NOTIFY_STATUSES.includes(status)) return;
  try {
    const plain = typeof order.toObject === "function" ? order.toObject() : order;
    let user = plain.user && typeof plain.user === "object" && plain.user.email !== undefined ? plain.user : null;
    if (!user && plain.user) user = await User.findById(plain.user).select("name email phone").lean();
    const results = await Promise.allSettled([
      sendOnDemandEmail(plain, user, status),
      sendWhatsAppOnDemandUpdate(plain, user, status)
    ]);
    for (const r of results) {
      if (r.status === "rejected") console.error(`[OnDemand] ${status} message failed (${codeOf(plain)}):`, r.reason?.message || r.reason);
    }
  } catch (err) {
    console.error(`[OnDemand] ${status} messages failed (${codeOf(order)}):`, err?.message);
  }
}

module.exports = { notifyOnDemandOrder, buildOnDemandEmail: buildEmail };
