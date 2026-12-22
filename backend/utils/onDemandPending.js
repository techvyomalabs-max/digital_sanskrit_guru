"use strict";

// CSV of OnDemand orders paid but not shipped yet, oldest first, for the Sales team.

const { slaOf, paidAtOf } = require("./onDemandSla");

const IST = { timeZone: "Asia/Kolkata" };
const day = (d) => (d ? new Intl.DateTimeFormat("en-CA", IST).format(new Date(d)) : "");
const text = (v) => String(v ?? "").trim();
const cell = (value) => {
  let s = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`; // keep spreadsheets from running it
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const LEVEL = { ok: "On time", due: "Due soon", late: "Late" };

function pendingOrdersCsv(orders = [], sla, now = new Date()) {
  const rows = [[
    "Order Ref", "Paid On", "Days Waiting", "SLA", "Status", "Customer", "Phone", "Email", "City", "State", "PIN",
    "Device", "Products", "Printed Books", "Books Printed", "Waiting For Stock", "Expected Delivery", "Total INR"
  ]];
  for (const o of orders) {
    const s = slaOf(o, sla, now);
    const lines = Array.isArray(o.items) ? o.items : [];
    const books = lines.filter((l) => l.kind === "printable").reduce((n, l) => n + Math.max(1, Number(l.quantity || 1)), 0);
    const eta = o.expectedDelivery?.from ? `${day(o.expectedDelivery.from)} to ${day(o.expectedDelivery.to)}` : "";
    rows.push([
      `OD-${String(o._id).slice(-8).toUpperCase()}`,
      day(paidAtOf(o)),
      s ? s.days : "",
      s ? LEVEL[s.level] : "",
      o.status,
      text(o.shipping?.name) || text(o.user?.name),
      text(o.shipping?.phone) || text(o.user?.phone),
      text(o.shipping?.email) || text(o.user?.email),
      text(o.shipping?.city),
      text(o.shipping?.state),
      text(o.shipping?.pincode),
      o.mode === "printable-only" ? "Printed books only" : `${text(o.device?.typeLabel)} ${text(o.device?.storage)}`.trim(),
      lines.filter((l) => l.kind === "course").length,
      books,
      books ? (o.printedAt ? "Yes" : "No") : "",
      o.device?.backorder ? "Yes" : "",
      eta,
      Number(o.total || 0).toFixed(2)
    ]);
  }
  return `\uFEFF${rows.map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;
}

module.exports = { pendingOrdersCsv };
