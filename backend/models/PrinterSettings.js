const mongoose = require("mongoose");

// Switches for the Printer (print shop) protections, set by super admins on the Printer
// activity page. One document; everything is on until a super admin switches it off.
const printerSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, default: "printer", unique: true },
    deviceLock: { type: Boolean, default: true }, // Printer accounts only from approved computers
    printLimit: { type: Boolean, default: true }, // copies + 1 per book, more needs a reprint approval
    loginEmails: { type: Boolean, default: true }, // email super admins on Printer logins
    blockShortcuts: { type: Boolean, default: true }, // block Ctrl+S / Ctrl+P / copy / right-click on the Print queue
    updatedBy: { type: String, default: "" }
  },
  { timestamps: true, collection: "ondemand.printer_settings" }
);

module.exports = mongoose.model("PrinterSettings", printerSettingsSchema);
