/**
 * Marks order lines' access as given and tells the customer — shared by the admin
 * "Grant access" button and the automatic Sanskrit From Home (Edmingle) enrolment, so
 * both complete the order, issue the invoice and send the same emails/push/WhatsApp.
 *
 * Callers do their own checks first (paid, not cancelled/refunded, which lines).
 */
const Order = require("../models/Order");
const User = require("../models/User");
const { applyAccessGrant, shouldCompleteAfterGrant, sanitizeAccessNote } = require("./accessFulfilment");
const { isInvoiceDue } = require("./invoiceTiming");
const { giftRecipientsForLines } = require("./giftAccess");
const { sendPushToUser, accessGrantedPayload } = require("./webPush");
const { sendAccessGrantedEmail } = require("./email");
const { sendWhatsAppDigitalAccess } = require("./whatsapp");

async function notifySafely(fn) {
  try {
    await fn();
  } catch (err) {
    console.error("[Notification] Non-blocking error:", err.message);
  }
}

/**
 * @returns {Promise<{ error?: string, conflict?: boolean, updated?: object, grantedIndexes?: number[],
 *   grantedItems?: object[], invoiceIssuedNow?: boolean, notify?: Function }>}
 *   `notify()` sends the customer messages; call it after replying (it never throws).
 */
async function grantOrderAccess(order, { itemIndexes, actor = {}, note, credentials = null, now = new Date() } = {}) {
  const grantResult = applyAccessGrant(order.items, {
    itemIndexes,
    adminId: actor.id || actor._id || null,
    note,
    now
  });

  if (grantResult.error) {
    return { error: grantResult.error, conflict: grantResult.error.toLowerCase().includes("already granted") };
  }

  const updateFilter = { _id: order._id };
  const updateSet = {
    lastUpdatedByName: actor.name || "",
    lastUpdatedByEmail: actor.email || "",
    lastUpdatedAt: new Date()
  };

  grantResult.grantedIndexes.forEach((idx) => {
    updateFilter[`items.${idx}.accessGrantedAt`] = null;
    updateFilter[`items.${idx}.returnRequest.status`] = { $ne: "Refunded" };

    const grantedItem = grantResult.items[idx];
    updateSet[`items.${idx}.accessGrantedAt`] = grantedItem.accessGrantedAt;
    updateSet[`items.${idx}.accessGrantedBy`] = grantedItem.accessGrantedBy;
    updateSet[`items.${idx}.accessNote`] = grantedItem.accessNote;
  });

  if (shouldCompleteAfterGrant(grantResult.items)) {
    updateSet.status = "Completed";
    updateSet.orderStatus = "Completed";
  }

  const updated = await Order.findOneAndUpdate(updateFilter, { $set: updateSet }, { returnDocument: "after" });

  if (!updated) {
    return { error: "Access was already granted.", conflict: true };
  }

  // A digital-only order is invoiced once all its access is given; the direct update above
  // skips the save hook that issues it, so save once more when it is now due
  let invoiceIssuedNow = false;
  if (!updated.invoiceNumber && isInvoiceDue(updated)) {
    await updated.save();
    invoiceIssuedNow = Boolean(updated.invoiceNumber);
  }

  const grantedIndexes = grantResult.grantedIndexes;
  const grantedItems = grantedIndexes.map((idx) => updated.items[idx]);
  const cleanNote = sanitizeAccessNote(note);

  const notify = () =>
    notifySafely(async () => {
      // Redeemed gifts: the recipient is told, not the buyer
      const giftGroups = giftRecipientsForLines(updated.items, grantedIndexes);
      const giftIndexes = new Set(giftGroups.flatMap((group) => group.indexes));
      for (const { recipient, indexes } of giftGroups) {
        if (recipient.user) await sendPushToUser(recipient.user, accessGrantedPayload(updated));
        if (recipient.email) {
          await sendAccessGrantedEmail(
            updated,
            { name: recipient.name, email: recipient.email },
            indexes.map((idx) => updated.items[idx]),
            cleanNote,
            credentials
          );
        }
      }
      const buyerItems = grantedItems.filter((_, i) => !giftIndexes.has(grantedIndexes[i]));
      if (buyerItems.length === 0) return;

      const userId = updated.user?._id || updated.user;
      let buyerUser = null;
      if (userId) {
        buyerUser = await User.findById(userId).select("name email").lean();
        await sendPushToUser(userId, accessGrantedPayload(updated));
      }
      if (!buyerUser && (updated.billing?.email || updated.shipping?.email)) {
        buyerUser = {
          name: updated.billing?.name || updated.shipping?.name || "Customer",
          email: updated.billing?.email || updated.shipping?.email
        };
      }
      // Digital-only order now fully accessible: its invoice was issued with this grant
      if (invoiceIssuedNow) await sendWhatsAppDigitalAccess(updated, buyerUser);
      if (buyerUser) {
        await sendAccessGrantedEmail(updated, buyerUser, buyerItems, cleanNote, credentials);
      }
    });

  return { updated, grantedIndexes, grantedItems, invoiceIssuedNow, notify };
}

module.exports = { grantOrderAccess };
