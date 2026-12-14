const mongoose = require("mongoose");

// A Printer asking to print a book again after reaching its print limit
const reprintSchema = new mongoose.Schema(
  {
    order: { type: mongoose.Schema.Types.ObjectId, ref: "OnDemandOrder", required: true, index: true },
    orderCode: { type: String, default: "" },
    line: { type: mongoose.Schema.Types.ObjectId, required: true },
    productName: { type: String, default: "" },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    requestedByName: { type: String, default: "" },
    reason: { type: String, required: true, maxlength: 300 },
    status: { type: String, enum: ["pending", "approved", "rejected"], default: "pending", index: true },
    decidedBy: { type: String, default: "" },
    decidedAt: { type: Date, default: null }
  },
  { timestamps: true, collection: "ondemand.reprints" }
);

module.exports = mongoose.model("OnDemandReprintRequest", reprintSchema);
