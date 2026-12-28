const Wishlist = require("../models/Wishlist");
const Order = require("../models/Order");
const OnDemandWishlist = require("../models/OnDemandWishlist");
const OnDemandOrder = require("../models/OnDemandOrder");
require("../models/OnDemandProduct"); // for populate
const { isOnDemandEnabled } = require("../utils/onDemandEnabled");
const StoreSettings = require("../models/StoreSettings");
const { sendWishlistReminderEmail } = require("../utils/email");

/**
 * The customer's saved OnDemand products that are still on offer and not yet bought,
 * shaped for the reminder email (with their own page link).
 */
async function onDemandReminderItems(odWishlist, userId) {
  const products = (odWishlist?.products || []).filter((p) => p && p.name && p.active !== false && p.isDeleted !== true);
  if (!products.length) return [];
  const bought = new Set();
  const orders = await OnDemandOrder.find({ user: userId, paymentStatus: "Paid", status: { $ne: "Cancelled" } }).select("items.product").lean();
  for (const order of orders) for (const line of order.items || []) if (line.product) bought.add(String(line.product));
  return products
    .filter((p) => !bought.has(String(p._id)))
    .map((p) => ({ _id: p._id, name: p.name, price: p.price, image: p.image, link: `/ondemand/${p._id}` }));
}

const OD_PRODUCT_FIELDS = "name price image active isDeleted";

/**
 * Process pending wishlist email nudges for inactive user wishlists.
 * A customer's OnDemand products go in the same email; customers who saved only
 * OnDemand products get their own reminder on the same schedule.
 */
async function processWishlistNudges() {
  try {
    const settings = (await StoreSettings.findOne()) || {};
    const nudgeConfig = settings.wishlistNudge || {};

    // 1. Check if feature is enabled (defaults to true)
    const isEnabled = nudgeConfig.enabled !== false;
    if (!isEnabled) {
      return { processedCount: 0, sentCount: 0, reason: "Wishlist nudge feature disabled in settings" };
    }

    const delayHours = Number(nudgeConfig.delayHours || 24);
    const frequencyDays = Number(nudgeConfig.frequencyDays || 7);

    const now = Date.now();
    const updatedAtCutoff = new Date(now - delayHours * 60 * 60 * 1000);
    const frequencyCutoff = new Date(now - frequencyDays * 24 * 60 * 60 * 1000);

    // 2. Query wishlists with items, inactive for > delayHours, and not emailed recently
    const candidateWishlists = await Wishlist.find({
      "productIds.0": { $exists: true },
      updatedAt: { $lte: updatedAtCutoff },
      $or: [
        { lastNudgeSentAt: null },
        { lastNudgeSentAt: { $exists: false } },
        { lastNudgeSentAt: { $lte: frequencyCutoff } }
      ]
    })
      .populate("user", "name email marketingOptOut")
      .populate("productIds", "name price image stock");

    let sentCount = 0;

    for (const wishlist of candidateWishlists) {
      const user = wishlist.user;
      if (!user || !user.email) continue;

      const products = (wishlist.productIds || []).filter((p) => p && p.name);
      if (products.length === 0) continue;

      // Claim before sending to prevent duplicate sends across cluster workers
      const claimedAt = new Date();
      const claimFilter = {
        _id: wishlist._id,
        ...(wishlist.lastNudgeSentAt
          ? { lastNudgeSentAt: wishlist.lastNudgeSentAt }
          : { $or: [{ lastNudgeSentAt: null }, { lastNudgeSentAt: { $exists: false } }] })
      };
      const claim = await Wishlist.updateOne(
        claimFilter,
        { $set: { lastNudgeSentAt: claimedAt } }
      );
      if (claim.modifiedCount !== 1) continue;

      if (user.marketingOptOut === true) continue;

      // 3. Check user's recent orders to filter out products already purchased
      const userOrders = await Order.find({
        user: user._id,
        status: { $ne: "Cancelled" }
      }).select("items").lean();

      const purchasedProductIds = new Set();
      for (const order of userOrders) {
        for (const item of order.items || []) {
          if (item.product) {
            purchasedProductIds.add(String(item.product));
          }
        }
      }

      // Keep only products user hasn't bought yet
      const unpurchasedProducts = products.filter(
        (p) => !purchasedProductIds.has(String(p._id))
      );

      // Their saved OnDemand products go in the same email (and aren't sent again on their own)
      let onDemandItems = [];
      if (unpurchasedProducts.length > 0 && isOnDemandEnabled()) {
        const odWishlist = await OnDemandWishlist.findOneAndUpdate(
          { user: user._id },
          { $set: { lastNudgeSentAt: claimedAt } },
          { timestamps: false }
        ).populate("products", OD_PRODUCT_FIELDS);
        onDemandItems = await onDemandReminderItems(odWishlist, user._id);
      }

      if (unpurchasedProducts.length > 0) {
        // Send email reminder
        await sendWishlistReminderEmail(user, [...unpurchasedProducts, ...onDemandItems]);
        sentCount++;
      }
    }

    // OnDemand-only wishlists (customers with store items were covered above)
    // (none while OnDemand is switched off)
    const odCandidates = !isOnDemandEnabled() ? [] : await OnDemandWishlist.find({
      "products.0": { $exists: true },
      updatedAt: { $lte: updatedAtCutoff },
      $or: [{ lastNudgeSentAt: null }, { lastNudgeSentAt: { $exists: false } }, { lastNudgeSentAt: { $lte: frequencyCutoff } }]
    })
      .populate("user", "name email marketingOptOut")
      .populate("products", OD_PRODUCT_FIELDS);

    for (const odWishlist of odCandidates) {
      const user = odWishlist.user;
      if (!user || !user.email) continue;
      const claimedAt = new Date();
      const claim = await OnDemandWishlist.updateOne(
        {
          _id: odWishlist._id,
          ...(odWishlist.lastNudgeSentAt
            ? { lastNudgeSentAt: odWishlist.lastNudgeSentAt }
            : { $or: [{ lastNudgeSentAt: null }, { lastNudgeSentAt: { $exists: false } }] })
        },
        { $set: { lastNudgeSentAt: claimedAt } },
        { timestamps: false }
      );
      if (claim.modifiedCount !== 1) continue;
      if (user.marketingOptOut === true) continue;
      const items = await onDemandReminderItems(odWishlist, user._id);
      if (items.length > 0) {
        await sendWishlistReminderEmail(user, items);
        sentCount++;
      }
    }

    if (sentCount > 0) {
      console.log(`[Wishlist Nudge] Sent ${sentCount} wishlist reminder email(s).`);
    }

    return { processedCount: candidateWishlists.length + odCandidates.length, sentCount };
  } catch (err) {
    console.error("[Wishlist Nudge] Scheduler error:", err.message);
    return { error: err.message };
  }
}

/**
 * Initialize hourly background interval for Wishlist Nudge Scheduler.
 */
function initWishlistScheduler() {
  // Initial check after 30 seconds on server boot
  setTimeout(() => {
    processWishlistNudges().catch(() => {});
  }, 30000);

  // Run hourly (every 60 minutes)
  const HOURLY = 60 * 60 * 1000;
  setInterval(() => {
    processWishlistNudges().catch(() => {});
  }, HOURLY);

  console.log("[Wishlist Nudge] Scheduler initialized (Hourly check).");
}

module.exports = {
  processWishlistNudges,
  initWishlistScheduler
};
