const mongoose = require("mongoose");

// OnDemand device bundles: which devices, types and storage sizes are offered, their prices,
// tax codes and weights, and the printed-book option. One document (see utils/onDemandPricing.js).
const storageSchema = new mongoose.Schema(
  {
    label: { type: String, required: true, trim: true }, // "32 GB"
    price: { type: Number, default: 0, min: 0 } // INR, GST included
  },
  { _id: false }
);

const typeSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, trim: true },
    label: { type: String, required: true, trim: true },
    storages: { type: [storageSchema], default: [] }
  },
  { _id: false }
);

const deviceSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, trim: true },
    label: { type: String, required: true, trim: true },
    hsnSac: { type: String, default: "8523", trim: true },
    gstRate: { type: Number, default: 18, min: 0, max: 28 },
    weightGrams: { type: Number, default: 50, min: 0 },
    courseSizeGb: { type: Number, default: 1, min: 0 }, // space one course takes, unless the course says otherwise
    active: { type: Boolean, default: true },
    types: { type: [typeSchema], default: [] }
  },
  { _id: false }
);

const onDemandSettingsSchema = new mongoose.Schema(
  {
    enabled: { type: Boolean, default: true },
    intro: { type: String, default: "", maxlength: 600 },
    // WhatsApp button on OnDemand pages; empty = the site's own WhatsApp number and message
    whatsapp: {
      phoneNumber: { type: String, default: "", maxlength: 15 },
      message: { type: String, default: "", maxlength: 300 }
    },
    devices: { type: [deviceSchema], default: undefined },
    // Device stock: email super admins at this many left; what customers see when a size is out
    stock: {
      lowAt: { type: Number, default: 5, min: 0 },
      backorderNote: { type: String, default: "Ships in 7–10 days", maxlength: 120 },
      backorderDays: { type: Number, default: 7, min: 0, max: 60 } // added to the delivery date when out of stock
    },
    // Delivery date shown to customers: this many days after payment (preparing + courier)
    delivery: {
      minDays: { type: Number, default: 5, min: 1, max: 60 },
      maxDays: { type: Number, default: 8, min: 1, max: 90 }
    },
    // Orders list colours: days since payment before an unshipped order is amber, then red
    sla: {
      amberDays: { type: Number, default: 2, min: 1, max: 60 },
      redDays: { type: Number, default: 4, min: 1, max: 90 }
    },
    printable: {
      enabled: { type: Boolean, default: true },
      softbind: { type: Number, default: 299, min: 0 },
      hardbind: { type: Number, default: 499, min: 0 },
      hsnSac: { type: String, default: "4901", trim: true },
      gstRate: { type: Number, default: 0, min: 0, max: 28 },
      weightGrams: { type: Number, default: 400, min: 0 }
    }
  },
  { timestamps: true, collection: "ondemand.settings" }
);

module.exports = mongoose.model("OnDemandSettings", onDemandSettingsSchema);
