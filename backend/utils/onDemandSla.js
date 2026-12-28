"use strict";

// How long a paid OnDemand order has waited to ship, for the colours on OnDemand Orders and
// the pending orders download. Counted in whole days from payment, against OnDemand Settings:
//   ok (green) below `amberDays`, due (amber) from `amberDays`, late (red) from `redDays`.

const DAY = 86400000;
const OPEN_STATUSES = ["Placed", "Preparing device"];

const paidAtOf = (order) => order?.paymentMeta?.paidAt || order?.createdAt || null;

/** { level: "ok" | "due" | "late", days } for a paid order not shipped yet, else null. */
function slaOf(order, sla, now = new Date()) {
  if (!order || order.paymentStatus !== "Paid" || !OPEN_STATUSES.includes(order.status)) return null;
  const paidAt = paidAtOf(order);
  if (!paidAt) return null;
  const days = Math.max(0, Math.floor((now - new Date(paidAt)) / DAY));
  const level = days >= sla.redDays ? "late" : days >= sla.amberDays ? "due" : "ok";
  return { level, days };
}

/** Mongo filter for open orders at an SLA level ("late", "due", "ok") or all open ("open"). */
function slaFilter(level, sla, now = new Date()) {
  const open = { paymentStatus: "Paid", status: { $in: OPEN_STATUSES } };
  const before = (days) => new Date(now.getTime() - days * DAY);
  // By payment time; orders saved without one count from when they were placed (as slaOf does)
  const waited = (range) => ({ ...open, $or: [{ "paymentMeta.paidAt": range }, { "paymentMeta.paidAt": null, createdAt: range }] });
  if (level === "late") return waited({ $lte: before(sla.redDays) });
  if (level === "due") return waited({ $lte: before(sla.amberDays), $gt: before(sla.redDays) });
  if (level === "ok") return waited({ $gt: before(sla.amberDays) });
  if (level === "open") return open;
  return null;
}

module.exports = { slaOf, slaFilter, OPEN_STATUSES, paidAtOf };
