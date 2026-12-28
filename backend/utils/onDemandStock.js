"use strict";

// OnDemand device stock. Counted per device type and storage size, because every order uses
// one real pendrive or player of the size picked for it.
//  - Paid order: one taken (once per order). Cancelled or refunded: one back (once).
//  - Out of stock: orders still go through; customers are told it ships later.
//  - Super admins get an email when a size drops to the low-stock level.

const OnDemandStock = require("../models/OnDemandStock");
const OnDemandStockLog = require("../models/OnDemandStockLog");
const OnDemandOrder = require("../models/OnDemandOrder");
const User = require("../models/User");

const text = (v) => String(v ?? "").trim();
const keyOf = (deviceKey, typeKey, storage) => `${deviceKey}|${typeKey}|${storage}`;
const orderRef = (order) => `OD-${String(order._id).slice(-8).toUpperCase()}`;

/** Map "device|type|storage" -> qty, for tracked sizes only. */
async function stockMap() {
  const rows = await OnDemandStock.find().select("deviceKey typeKey storage qty").lean();
  return new Map(rows.map((r) => [keyOf(r.deviceKey, r.typeKey, r.storage), r.qty]));
}

/** True unless the size is tracked and none are left. */
function inStock(map, deviceKey, typeKey, storage) {
  const qty = map.get(keyOf(deviceKey, typeKey, storage));
  return qty === undefined || qty > 0;
}

function sizeLabel(settings, deviceKey, typeKey, storage) {
  const device = (settings?.devices || []).find((d) => d.key === deviceKey);
  const type = device?.types.find((t) => t.key === typeKey);
  return `${type?.label || typeKey} ${storage}`.trim();
}

async function superAdminEmails() {
  const admins = await User.find({ isAdmin: true, adminLevel: 1, isDeleted: { $ne: true }, isBlocked: { $ne: true } }).select("email").lean();
  return [...new Set(admins.map((a) => text(a.email).toLowerCase()).filter(Boolean))];
}

async function emailLowStock(label, qty, lowAt) {
  try {
    const { sendEmail, htmlWrapper, escapeHtml } = require("./email");
    const { siteLink } = require("./siteLinks");
    const to = await superAdminEmails();
    if (!to.length) return;
    const subject = qty <= 0 ? `OnDemand out of stock: ${label}` : `OnDemand low stock: ${label} (${qty} left)`;
    const intro = qty <= 0
      ? `${label} has run out. Orders still go through and customers are told it ships later. ${qty < 0 ? `${-qty} order(s) are waiting for stock.` : ""}`
      : `Only ${qty} ${label} left (low-stock level ${lowAt}).`;
    const body = `<h2>${escapeHtml(subject)}</h2><p>${escapeHtml(intro)}</p>
      <a class="cta" href="${siteLink("/admin/ondemand/settings")}">Update stock</a>`;
    const html = htmlWrapper(escapeHtml(subject), body);
    await Promise.allSettled(to.map((address) => sendEmail({ to: address, subject, html, type: "low-stock-admin" })));
  } catch (err) {
    console.error("[OnDemand] Low stock email failed:", err?.message);
  }
}

/** Adds `change` to a tracked size. Returns the new qty, or null when the size isn't tracked. */
async function move({ deviceKey, typeKey, storage }, change, entry) {
  const row = await OnDemandStock.findOneAndUpdate(
    { deviceKey, typeKey, storage },
    { $inc: { qty: change }, $set: { updatedBy: entry.by || "" } },
    { returnDocument: "after" }
  ).lean();
  if (!row) return null;
  await OnDemandStockLog.create({ deviceKey, typeKey, storage, change, qtyAfter: row.qty, ...entry });
  return row.qty;
}

/** A paid order takes its device from stock, once. Never throws. */
async function takeStockForOrder(order, settings, { by = "system" } = {}) {
  try {
    const d = order?.device;
    if (!d?.key || !d.typeKey || !d.storage) return;
    const claimed = await OnDemandOrder.findOneAndUpdate({ _id: order._id, stockTaken: { $ne: true } }, { $set: { stockTaken: true } }).lean();
    if (!claimed) return;
    const where = { deviceKey: d.key, typeKey: d.typeKey, storage: d.storage };
    const label = sizeLabel(settings, d.key, d.typeKey, d.storage);
    const qty = await move(where, -1, { reason: "order", label, orderId: String(order._id), orderRef: orderRef(order), by });
    if (qty === null) return;
    if (qty < 0) await OnDemandOrder.updateOne({ _id: order._id }, { $set: { "device.backorder": true } });
    const lowAt = Number(settings?.stock?.lowAt) || 0;
    // Email when it reaches the low level and when it runs out (not on every order after)
    if (qty === lowAt || qty === 0) await emailLowStock(label, qty, lowAt);
  } catch (err) {
    console.error("[OnDemand] Stock update failed:", err?.message);
  }
}

/** A cancelled or refunded order puts its device back, once. Never throws. */
async function returnStockForOrder(order, settings, reason, { by = "admin" } = {}) {
  try {
    const d = order?.device;
    if (!d?.key) return;
    const claimed = await OnDemandOrder.findOneAndUpdate(
      { _id: order._id, stockTaken: true, stockReturned: { $ne: true } },
      { $set: { stockReturned: true } }
    ).lean();
    if (!claimed) return;
    // A device already shipped doesn't come back on its own: only put it back if it never left
    if (claimed.shippedAt) return;
    await move({ deviceKey: d.key, typeKey: d.typeKey, storage: d.storage }, 1, {
      reason,
      label: sizeLabel(settings, d.key, d.typeKey, d.storage),
      orderId: String(order._id),
      orderRef: orderRef(order),
      by
    });
  } catch (err) {
    console.error("[OnDemand] Stock return failed:", err?.message);
  }
}

// Paid orders holding a device that hasn't shipped yet: still on the shelf, but not for sale
const HELD = { stockTaken: true, stockReturned: { $ne: true }, shippedAt: null };

async function heldMap() {
  const rows = await OnDemandOrder.aggregate([
    { $match: HELD },
    { $group: { _id: { d: "$device.key", t: "$device.typeKey", s: "$device.storage" }, n: { $sum: 1 } } }
  ]);
  return new Map(rows.map((r) => [keyOf(r._id.d, r._id.t, r._id.s), r.n]));
}

/** Every size in the settings with its stock (or untracked), for the admin page. */
async function stockRows(settings) {
  const [map, held] = await Promise.all([stockMap(), heldMap()]);
  const rows = [];
  for (const d of settings?.devices || []) {
    for (const t of d.types || []) {
      for (const s of t.storages || []) {
        const qty = map.get(keyOf(d.key, t.key, s.label));
        const held_ = held.get(keyOf(d.key, t.key, s.label)) || 0;
        rows.push({
          deviceKey: d.key, deviceLabel: d.label, typeKey: t.key, typeLabel: t.label, storage: s.label,
          tracked: qty !== undefined,
          qty: qty ?? null, // free to sell; below 0 = orders waiting
          held: held_, // set aside for paid orders not shipped yet
          shelf: qty === undefined ? null : Math.max(0, qty + held_) // what should be on the shelf
        });
      }
    }
  }
  return rows;
}

/**
 * An admin change: { set } counts what is on the shelf, { add } records devices received,
 * { track: false } stops tracking. Returns the new row.
 */
async function adjustStock(settings, { deviceKey, typeKey, storage, set, add, track, note }, by) {
  const exists = (settings?.devices || []).some((d) => d.key === deviceKey && d.types.some((t) => t.key === typeKey && t.storages.some((s) => s.label === storage)));
  if (!exists) throw Object.assign(new Error("That device size isn't in the settings."), { status: 400 });
  const where = { deviceKey, typeKey, storage };
  const label = sizeLabel(settings, deviceKey, typeKey, storage);
  const entry = { label, by, note: text(note).slice(0, 200) };

  if (track === false) {
    const row = await OnDemandStock.findOneAndDelete(where).lean();
    if (row) await OnDemandStockLog.create({ ...where, ...entry, change: 0, qtyAfter: row.qty, reason: "tracking-stopped" });
    return { ...where, tracked: false, qty: null };
  }
  if (set !== undefined) {
    // { set } is what is on the shelf. Devices there for paid orders not shipped yet aren't for sale
    const n = Number(set);
    if (!Number.isInteger(n) || n < 0 || n > 100000) throw Object.assign(new Error("Enter a whole number of devices, 0 or more."), { status: 400 });
    const before = await OnDemandStock.findOne(where).lean();
    const held = await OnDemandOrder.countDocuments({ ...HELD, "device.key": deviceKey, "device.typeKey": typeKey, "device.storage": storage });
    const qty = n - held;
    await OnDemandStock.updateOne(where, { $set: { qty, updatedBy: by } }, { upsert: true });
    await OnDemandStockLog.create({ ...where, ...entry, change: before ? qty - before.qty : qty, qtyAfter: qty, reason: before ? "counted" : "tracking-started" });
    return { ...where, tracked: true, qty };
  }
  const n = Number(add);
  if (!Number.isInteger(n) || n === 0 || Math.abs(n) > 100000) throw Object.assign(new Error("Enter how many devices arrived."), { status: 400 });
  const qty = await move(where, n, { ...entry, reason: "received" });
  if (qty === null) throw Object.assign(new Error("Set a count first to start tracking this size."), { status: 400 });
  return { ...where, tracked: true, qty };
}

module.exports = { stockMap, inStock, keyOf, takeStockForOrder, returnStockForOrder, stockRows, adjustStock };
