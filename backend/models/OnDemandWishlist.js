const mongoose = require("mongoose");

// A customer's OnDemand wishlist: one document per customer, kept apart from the
// store's wishlist (which holds store products).
const onDemandWishlistSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    products: [{ type: mongoose.Schema.Types.ObjectId, ref: "OnDemandProduct" }],
    // Last wishlist reminder email (services/wishlistScheduler.js)
    lastNudgeSentAt: { type: Date, default: null }
  },
  { timestamps: true, collection: "ondemand.wishlists" }
);

module.exports = mongoose.model("OnDemandWishlist", onDemandWishlistSchema);
