"use strict";

// OnDemand products in the Recycle Bin. A deleted product whose printed book is still to be
// printed for a paid, unshipped order is never deleted for good: the print shop needs its PDF.

const OnDemandOrder = require("../models/OnDemandOrder");

/** Product ids that paid orders not shipped yet still need for printing. */
async function productsStillToPrint() {
  const ids = await OnDemandOrder.distinct("items.product", {
    paymentStatus: "Paid",
    shippedAt: null,
    status: { $ne: "Cancelled" },
    "items.kind": "printable"
  });
  return ids.filter(Boolean).map(String);
}

/** Filter for deleted OnDemand products that can be deleted for good. */
async function purgeableOnDemandFilter() {
  const keep = await productsStillToPrint();
  return keep.length ? { isDeleted: true, _id: { $nin: keep } } : { isDeleted: true };
}

module.exports = { productsStillToPrint, purgeableOnDemandFilter };
