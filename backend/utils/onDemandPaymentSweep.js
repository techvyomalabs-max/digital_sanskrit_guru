"use strict";

// Backup for the Razorpay webhook, for OnDemand orders only. If a customer paid and closed the
// browser and the webhook was also missed (an outage, a restart at that moment), this finds the
// payment at Razorpay and marks the order paid, exactly as the admin's "Check payment" does.
//
// Only reads OnDemand orders (ondemand.orders) that are still waiting for payment. DSG's orders,
// its payment records and its own 5-minute job (services/paymentReconciler.js) are not touched.
//
// Each waiting order is checked 10 minutes after it was started, then less and less often
// (20 min, 40 min, 1h20, 2h40, then every 6 hours) and not after 2 days, so abandoned
// checkouts don't keep calling Razorpay. Each check is claimed first, so with several server
// processes an order is only checked by one of them at a time.

const mongoose = require("mongoose");
const OnDemandOrder = require("../models/OnDemandOrder");

const MIN = 60 * 1000;
const FIRST_AFTER = 10 * MIN; // give the customer's own browser and the webhook time first
const STOP_AFTER = 48 * 60 * MIN;
const EVERY = 10 * MIN;
const BATCH = 25;

/** Wait before the next check, after `checks` checks so far. */
function gapAfter(checks) {
  if (checks <= 0) return 0;
  return Math.min(10 * MIN * 2 ** (checks - 1), 6 * 60 * MIN);
}

/** Whether a waiting order should be checked now. */
function isDue(order, now = Date.now()) {
  const started = new Date(order.createdAt).getTime();
  if (!(now - started >= FIRST_AFTER && now - started <= STOP_AFTER)) return false;
  const last = order.paymentMeta?.autoCheckedAt ? new Date(order.paymentMeta.autoCheckedAt).getTime() : 0;
  return !last || now - last >= gapAfter(Number(order.paymentMeta?.autoChecks) || 0);
}

/**
 * One pass. Returns { checked, paid, notPaid, errors }.
 * refresh: (order, opts) => { ok, reason } (utils/onDemandOrders.refreshOnDemandPayment).
 */
async function sweepOnDemandPayments({ now = Date.now(), refresh, Model = OnDemandOrder, log = console } = {}) {
  const doRefresh = refresh || require("./onDemandOrders").refreshOnDemandPayment;
  const waiting = await Model.find({
    paymentStatus: { $in: ["Pending", "Failed"] },
    status: "Awaiting payment",
    "paymentMeta.razorpayOrderId": { $gt: "" },
    createdAt: { $gte: new Date(now - STOP_AFTER), $lte: new Date(now - FIRST_AFTER) }
  })
    .sort({ createdAt: 1 })
    .limit(BATCH * 4)
    .lean();

  const out = { checked: 0, paid: 0, notPaid: 0, errors: 0 };
  for (const order of waiting.filter((o) => isDue(o, now)).slice(0, BATCH)) {
    // Claim this check, so another server process doesn't check the same order now
    const previous = order.paymentMeta?.autoCheckedAt || null;
    const claimed = await Model.findOneAndUpdate(
      { _id: order._id, paymentStatus: { $ne: "Paid" }, "paymentMeta.autoCheckedAt": previous },
      { $set: { "paymentMeta.autoCheckedAt": new Date(now) }, $inc: { "paymentMeta.autoChecks": 1 } },
      { returnDocument: "after" }
    ).lean();
    if (!claimed) continue;
    out.checked += 1;
    try {
      const result = await doRefresh(claimed, { by: "auto-check" });
      if (result?.ok && !result.already) {
        out.paid += 1;
        log.info?.(`[OnDemand] Payment found at Razorpay for a waiting order: OD-${String(order._id).slice(-8).toUpperCase()} marked paid.`);
      } else if (result?.reason === "GATEWAY_LOOKUP_FAILED") out.errors += 1;
      else out.notPaid += 1;
    } catch (error) {
      out.errors += 1;
      log.warn?.("[OnDemand] Payment check failed:", error?.message);
    }
  }
  return out;
}

let started = false;

/**
 * Starts the check every 10 minutes in this server process (once). Off when
 * ONDEMAND_PAYMENT_SWEEP=off, or when Razorpay isn't configured. Timers don't keep the
 * process alive, and a pass is skipped while the database isn't connected or the last
 * pass is still running.
 */
function startOnDemandPaymentSweep() {
  if (started) return false;
  if (String(process.env.ONDEMAND_PAYMENT_SWEEP || "").toLowerCase() === "off") return false;
  if (!process.env.RAZORPAY_KEY_ID || !(process.env.RAZORPAY_KEY_SECRET || process.env.RAZORPAY_SECRET)) return false;
  started = true;
  let running = false;
  const pass = async () => {
    if (running || mongoose.connection.readyState !== 1) return;
    running = true;
    try {
      await sweepOnDemandPayments();
    } catch (error) {
      console.warn("[OnDemand] Payment check pass failed:", error?.message);
    } finally {
      running = false;
    }
  };
  setTimeout(pass, 2 * MIN).unref();
  setInterval(pass, EVERY).unref();
  console.log("[OnDemand] Payment check scheduled (every 10 minutes, backup for the Razorpay webhook).");
  return true;
}

module.exports = { sweepOnDemandPayments, startOnDemandPaymentSweep, isDue, gapAfter };
