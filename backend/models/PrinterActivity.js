const mongoose = require("mongoose");

// Everything a Printer account does (and failed Printer logins), for super admins.
// Written by utils/printerAccess.js; never edited or deleted from the app.
const EVENT_TYPES = [
  "login",
  "login-failed",
  "logout",
  "print-book",
  "print-sheet",
  "mark-printed",
  "mark-shipped",
  "reprint-requested",
  "reprint-approved",
  "reprint-rejected",
  "print-file-uploaded",
  "print-file-removed",
  "device-blocked",
  "device-approved",
  "device-revoked",
  "settings-changed"
];

const printerActivitySchema = new mongoose.Schema(
  {
    type: { type: String, enum: EVENT_TYPES, required: true, index: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
    userName: { type: String, default: "" },
    userEmail: { type: String, default: "" },
    order: { type: mongoose.Schema.Types.ObjectId, ref: "OnDemandOrder", default: null, index: true },
    orderCode: { type: String, default: "" },
    product: { type: mongoose.Schema.Types.ObjectId, ref: "OnDemandProduct", default: null },
    productName: { type: String, default: "" },
    copies: { type: Number, default: 0 },
    printNo: { type: Number, default: 0 },
    printLimit: { type: Number, default: 0 },
    detail: { type: String, default: "", maxlength: 500 },
    ip: { type: String, default: "" },
    userAgent: { type: String, default: "", maxlength: 300 },
    at: { type: Date, default: Date.now, index: true }
  },
  { collection: "ondemand.printer_activity", versionKey: false }
);

printerActivitySchema.index({ at: -1 });
// Kept for 2 years, then removed automatically
printerActivitySchema.index({ at: 1 }, { expireAfterSeconds: 2 * 365 * 24 * 3600, name: "expire_after_2_years" });

module.exports = mongoose.model("PrinterActivity", printerActivitySchema);
module.exports.EVENT_TYPES = EVENT_TYPES;
