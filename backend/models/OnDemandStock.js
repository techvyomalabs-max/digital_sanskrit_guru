const mongoose = require("mongoose");

// Devices on hand, per device type and storage size (e.g. High Speed Pendrive 32 GB).
// A size with no document here isn't tracked. qty below 0 = orders waiting for stock.
const onDemandStockSchema = new mongoose.Schema(
  {
    deviceKey: { type: String, required: true, trim: true },
    typeKey: { type: String, required: true, trim: true },
    storage: { type: String, required: true, trim: true }, // "32 GB"
    qty: { type: Number, default: 0 },
    updatedBy: { type: String, default: "" }
  },
  { timestamps: true, collection: "ondemand.stock" }
);

onDemandStockSchema.index({ deviceKey: 1, typeKey: 1, storage: 1 }, { unique: true });

module.exports = mongoose.model("OnDemandStock", onDemandStockSchema);
