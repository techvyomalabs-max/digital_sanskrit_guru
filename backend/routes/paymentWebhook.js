const crypto = require("crypto");
const WebhookEvent = require("../models/WebhookEvent");
const PaymentIntent = require("../models/PaymentIntent");
const { recordFailedPayment: recordFailedPaymentOnIntent } = require("../utils/failedPayments");
const Order = require("../models/Order");
const { recordWebhookRefund } = require("../utils/refunds");
const OnDemandOrder = require("../models/OnDemandOrder");
const { recordOnDemandPayment } = require("../utils/onDemandOrders");

/**
 * Pure helper to verify Razorpay webhook HMAC-SHA256 signature
 */
function verifyWebhookSignature(rawBody, signature, secret) {
  if (!rawBody || !signature || !secret) {
    return false;
  }
  const sig = String(signature).trim();
  if (!/^[0-9a-f]+$/i.test(sig)) {
    return false;
  }
  const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), "utf8");
  const expectedHex = crypto.createHmac("sha256", secret).update(bodyBuf).digest("hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");
  const providedBuf = Buffer.from(sig, "hex");

  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Identifies a webhook by the event type and the id of the refund, payment or order it is about,
 * all taken from the signed body. "" when the body names none of them.
 */
function signedBodyKey(body) {
  const event = String(body?.event || "").trim();
  const payload = body?.payload || {};
  const entityId = String(
    payload.refund?.entity?.id || payload.payment?.entity?.id || payload.order?.entity?.id || ""
  ).trim();
  return event && entityId ? `body:${event}:${entityId}` : "";
}

/**
 * A failed payment try (Razorpay payment.failed): kept on the checkout's payment intent so the
 * finance "Payment attempts" report and the admin order page show why payments failed.
 * Doesn't change its status. See utils/failedPayments.js.
 */
function recordFailedPayment(payment) {
  return recordFailedPaymentOnIntent(payment, { PaymentIntent });
}

/**
 * Express handler for POST /api/payment/webhook
 */
async function paymentWebhookHandler(req, res) {
  try {
    const signature = req.headers["x-razorpay-signature"];
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;

    if (!webhookSecret || !verifyWebhookSignature(req.body, signature, webhookSecret)) {
      console.warn("[Webhook] Invalid signature or RAZORPAY_WEBHOOK_SECRET unset");
      return res.status(400).json({ error: "Invalid signature" });
    }

    const eventId = String(req.headers["x-razorpay-event-id"] || "").trim();
    if (eventId) {
      const existing = await WebhookEvent.findOne({ eventId }).lean();
      if (existing) {
        return res.status(200).json({ ok: true, duplicate: true });
      }
    }

    let body;
    try {
      const rawStr = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : String(req.body);
      body = JSON.parse(rawStr);
    } catch (parseErr) {
      console.warn("[Webhook] Failed to parse JSON body:", parseErr.message);
      return res.status(200).json({ ok: true, ignored: "invalid_json" });
    }

    // The event id header isn't covered by the signature, so someone holding a signed body could
    // resend it under a new id. Also record the event by what's inside the signed body.
    const bodyKey = signedBodyKey(body);
    const recordIds = [eventId, bodyKey].filter(Boolean);
    const createdRecordIds = [];
    for (const recordId of recordIds) {
      try {
        await WebhookEvent.create({
          eventId: recordId,
          event: body?.event || "",
          receivedAt: new Date()
        });
        createdRecordIds.push(recordId);
      } catch (evtErr) {
        if (evtErr?.code === 11000) {
          return res.status(200).json({ ok: true, duplicate: true });
        }
        console.warn("[Webhook] Error saving WebhookEvent:", evtErr.message);
      }
    }

    try {
      // OnDemand device bundles keep their own orders: record the payment there and stop, so
      // it never shows up as an unmatched DSG payment
      if (body?.event === "payment.captured" || body?.event === "payment.failed") {
        const payment = body?.payload?.payment?.entity;
        const onDemandOrder = payment?.order_id
          ? await OnDemandOrder.findOne({ "paymentMeta.razorpayOrderId": payment.order_id }).lean()
          : null;
        if (onDemandOrder) {
          if (body.event === "payment.captured" && Number(payment.amount) === Math.round(Number(onDemandOrder.total) * 100)) {
            await recordOnDemandPayment(onDemandOrder, payment, { by: "webhook" });
          }
          return res.status(200).json({ ok: true, onDemand: true });
        }
      }

      if (body?.event === "payment.captured") {
        const payment = body?.payload?.payment?.entity;
        if (payment && payment.order_id) {
          const orderIdFromRzp = payment.order_id;
          const paymentIdFromRzp = payment.id;
          const now = new Date();

          let intent = await PaymentIntent.findOne({ razorpayOrderId: orderIdFromRzp });
          if (intent) {
            if (intent.status === "created") {
              intent.status = "captured";
              intent.razorpayPaymentId = paymentIdFromRzp;
              intent.capturedAt = now;
              await intent.save();
            }
          } else {
            intent = await PaymentIntent.create({
              razorpayOrderId: orderIdFromRzp,
              razorpayPaymentId: paymentIdFromRzp,
              amountMinor: Number(payment.amount) || 0,
              currency: payment.currency || "INR",
              mode: "checkout",
              status: "captured",
              capturedAt: now
            });
          }

          const orderExists = await Order.exists({
            $or: [
              { "paymentMeta.razorpayPaymentId": paymentIdFromRzp },
              // A "Failed" order from an earlier attempt on this checkout doesn't count
              { "paymentMeta.razorpayOrderId": orderIdFromRzp, paymentStatus: "Paid" }
            ]
          });

          if (orderExists && intent.status !== "linked") {
            intent.status = "linked";
            await intent.save();
          }
        }
      }

      if (body?.event === "payment.failed") {
        const payment = body?.payload?.payment?.entity;
        if (payment && payment.order_id) {
          await recordFailedPayment(payment);
        }
      }

      // A refund finished at Razorpay (including ones made from the Razorpay dashboard):
      // record it on the order so it gets a GST credit note. Already-recorded refunds are skipped.
      if (body?.event === "refund.processed") {
        const refund = body?.payload?.refund?.entity;
        const result = await recordWebhookRefund(refund);
        if (result.action === "review") {
          console.warn(`[Webhook] Refund ${refund?.id} on payment ${refund?.payment_id} needs admin review: ${result.reason}`);
        } else if (result.action === "recorded") {
          console.log(`[Webhook] Recorded refund ${refund?.id} on order ${result.orderId} (credit note ${result.creditNoteNumber || "pending"})`);
        }
        return res.status(200).json({ ok: true, refund: result.action, reason: result.reason || undefined });
      }

      return res.status(200).json({ ok: true });
    } catch (bizErr) {
      console.error("[Webhook] Unexpected business logic error:", bizErr?.message || bizErr);
      // Forget this event so Razorpay's retry is processed
      for (const recordId of createdRecordIds) {
        try {
          await WebhookEvent.deleteOne({ eventId: recordId });
        } catch (delErr) {
          console.error("[Webhook] Failed to delete WebhookEvent after failure:", delErr?.message || delErr);
        }
      }
      return res.status(500).json({ error: "Webhook processing error" });
    }
  } catch (error) {
    console.error("[Webhook] Unexpected handler error:", error?.message || error);
    return res.status(500).json({ error: "Unexpected server error" });
  }
}

module.exports = {
  recordFailedPayment,
  signedBodyKey,
  verifyWebhookSignature,
  paymentWebhookHandler
};
