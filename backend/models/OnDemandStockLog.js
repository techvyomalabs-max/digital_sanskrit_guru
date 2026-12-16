const mongoose = require("mongoose");

// Every change to OnDemand device stock: orders, cancellations and refunds, and admin counts.
const onDemandStockLogSchema = new mongoose.Schema(
  {
    deviceKey: { type: String, required: true },
    typeKey: { type: String, required: true },
    storage: { type: String, required: true },
    label: { type: String, default: "" }, // "High Speed Pendrive 32 GB"
    change: { type: Number, required: true }, // -1 for an order, +1 back, any for an admin count
    qtyAfter: { type: Number, default: 0 },
    reason: { type: String, enum: ["order", "cancelled", "refunded", "received", "counted", "tracking-started", "tracking-stopped"], required: true },
    orderId: { type: String, default: "" },
    orderRef: { type: String, default: "" },
    by: { type: String, default: "" },
    note: { type: String, default: "" }
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: "ondemand.stock_log" }
);

onDemandStockLogSchema.index({ createdAt: -1 });
onDemandStockLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 3 * 365 * 24 * 3600 });

module.exports = mongoose.model("OnDemandStockLog", onDemandStockLogSchema);
