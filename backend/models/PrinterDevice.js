const mongoose = require("mongoose");

// A browser on a computer that a Printer account may use. Printer accounts work only from
// devices a super admin has approved (see utils/printerAccess.js). Only a hash of the
// browser's device key is kept.
const printerDeviceSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    keyHash: { type: String, required: true },
    status: { type: String, enum: ["pending", "approved", "revoked"], default: "pending", index: true },
    device: { type: String, default: "" }, // "Edge on Windows"
    firstIp: { type: String, default: "" },
    lastIp: { type: String, default: "" },
    lastSeenAt: { type: Date, default: null },
    lastAlertAt: { type: Date, default: null },
    decidedBy: { type: String, default: "" },
    decidedAt: { type: Date, default: null }
  },
  { timestamps: true, collection: "ondemand.printer_devices" }
);

printerDeviceSchema.index({ user: 1, keyHash: 1 }, { unique: true });

module.exports = mongoose.model("PrinterDevice", printerDeviceSchema);
