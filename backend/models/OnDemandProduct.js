const mongoose = require("mongoose");

// Courses offered in OnDemand device bundles. Kept apart from DSG's own products (Product),
// so the OnDemand catalogue can't change anything in the main store.
const onDemandProductSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, default: "", maxlength: 4000 },
    image: { type: String, default: "", trim: true },
    category: { type: String, default: "", trim: true, maxlength: 80 },
    price: { type: Number, required: true, min: 0 }, // INR, GST included
    mrp: { type: Number, default: 0, min: 0 }, // optional crossed-out price; 0: none
    images: { type: [String], default: [] }, // more pictures after `image`
    teacherName: { type: String, default: "", trim: true, maxlength: 120 },
    level: { type: String, default: "", trim: true, maxlength: 40 },
    genre: { type: String, default: "", trim: true, maxlength: 60 }, // e.g. Stotra, Vyakarana, Kavya (a filter on the shop)
    aboutPoints: { type: [String], default: [] }, // "About this course" bullets
    trailerUrl: { type: String, default: "", trim: true },
    // Printed book price for this course; 0: the OnDemand settings' price
    printablePrices: {
      softbind: { type: Number, default: 0, min: 0 },
      hardbind: { type: Number, default: 0, min: 0 }
    },
    // Weight of one printed copy, for the delivery charge; 0: the OnDemand settings' weight
    printWeightGrams: { type: Number, default: 0, min: 0 },
    sizeGb: { type: Number, default: 0, min: 0 }, // 0: use the device's usual size per course
    // Size on a particular device when it differs (e.g. audio is much smaller than video)
    deviceSizes: {
      type: [{ _id: false, device: { type: String, trim: true }, sizeGb: { type: Number, min: 0 } }],
      default: []
    },
    allowedDevices: { type: [String], default: [] }, // device keys; empty: every device
    printableAvailable: { type: Boolean, default: false },
    // The book file the print shop prints from (private; see utils/printFiles.js).
    // Never sent to customers.
    printFile: {
      storageKey: { type: String, default: "" },
      fileName: { type: String, default: "", maxlength: 200 },
      size: { type: Number, default: 0 },
      pages: { type: Number, default: 0 },
      uploadedAt: { type: Date, default: null },
      uploadedBy: { type: String, default: "" }
    },
    // Readable link: /ondemand/<slug>; set once from the name so shared links keep working
    slug: { type: String, trim: true, maxlength: 100 },
    sku: { type: String, default: "", trim: true, maxlength: 40 }, // the product code, for the printer and finance
    // A sale price while the offer runs; 0: no sale. Empty dates: from now / no end
    salePrice: { type: Number, default: 0, min: 0 },
    saleStart: { type: Date, default: null },
    saleEnd: { type: Date, default: null },
    // Buyers' ratings (one per customer); rating and reviewsCount are kept for the shop
    reviews: {
      type: [{
        _id: false,
        user: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        name: { type: String, default: "", trim: true, maxlength: 80 },
        rating: { type: Number, min: 1, max: 5 },
        comment: { type: String, default: "", trim: true, maxlength: 1000 },
        createdAt: { type: Date, default: Date.now }
      }],
      default: []
    },
    rating: { type: Number, default: 0 },
    reviewsCount: { type: Number, default: 0 },
    active: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
    isDeleted: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null },
    deletedBy: { name: { type: String, default: "" }, email: { type: String, default: "" } }
  },
  { timestamps: true, collection: "ondemand.products" }
);

onDemandProductSchema.index({ isDeleted: 1, active: 1, sortOrder: 1, name: 1 });
onDemandProductSchema.index({ slug: 1 }, { unique: true, partialFilterExpression: { slug: { $type: "string" } } });

module.exports = mongoose.model("OnDemandProduct", onDemandProductSchema);
