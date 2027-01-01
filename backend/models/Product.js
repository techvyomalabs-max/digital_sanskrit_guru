


const mongoose = require("mongoose");
const { assignProductSlug } = require("../utils/productSlug");

const reviewSchema = new mongoose.Schema({
  user: String,
  rating: Number,
  comment: String
});

const internationalCountryPriceSchema = new mongoose.Schema(
  {
    country: {
      type: String,
      required: true,
      trim: true
    },
    price: {
      type: Number,
      required: true,
      min: 0
    }
  },
  { _id: false }
);

const marketPriceSchema = new mongoose.Schema(
  {
    market: {
      type: String,
      required: true,
      trim: true
    },
    regularPrice: {
      type: Number,
      required: true,
      min: 0
    },
    salePrice: {
      type: Number,
      default: null,
      min: 0
    },
    startDate: {
      type: Date,
      default: null
    },
    endDate: {
      type: Date,
      default: null
    }
  },
  { _id: false }
);

const bundleItemSchema = new mongoose.Schema(
  {
    product: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      default: null,
      required: false
    },
    itemType: {
      type: String,
      enum: ["existing", "custom"],
      default: "existing"
    },
    quantity: {
      type: Number,
      default: 1,
      min: 1
    },
    name: {
      type: String,
      default: ""
    },
    image: {
      type: String,
      default: ""
    },
    description: {
      type: String,
      default: ""
    },
    price: {
      type: Number,
      default: 0
    },
    isDigital: {
      type: Boolean,
      default: false
    },
    webReaderLink: {
      type: String,
      default: ""
    },
    kindleLink: {
      type: String,
      default: ""
    },
    digitalType: {
      type: String,
      default: ""
    },
    digitalDelivery: {
      type: String,
      enum: ["onsite", "external"],
      default: "onsite"
    },
    externalAccessLink: {
      type: String,
      default: ""
    },
    externalAccessLabel: {
      type: String,
      default: ""
    },
    externalAccessManual: {
      type: Boolean,
      default: false
    },
    // Sanskrit From Home (Edmingle) course id for this web version / flip book. When set,
    // buyers are enrolled there automatically after paying (if EDMINGLE_AUTO_ACCESS is on);
    // otherwise access stays manual
    edmingleBundleId: {
      type: Number,
      default: null,
      min: 1
    },
    weight: {
      type: Number,
      default: 0,
      min: 0
    },
    length: {
      type: Number,
      default: 0,
      min: 0
    },
    width: {
      type: Number,
      default: 0,
      min: 0
    },
    height: {
      type: Number,
      default: 0,
      min: 0
    },
    // Keys of the bundle formats (see bundleFormats on the product) this item belongs to.
    formats: {
      type: [String],
      default: []
    }
  },
  { _id: true }
);

// A format of a combo (e.g. "USB", "Web Version"). Customers pick one; the server keeps one hidden
// product per format (product) holding only the items ticked for it, so cart/checkout/stock work as usual.
const bundleFormatSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      trim: true
    },
    label: {
      type: String,
      required: true,
      trim: true,
      maxlength: 40
    },
    // "physical" = shipped (e.g. USB), "digital" = online access; "" = follow the items (older saves).
    type: {
      type: String,
      enum: ["", "physical", "digital"],
      default: ""
    },
    // Package size of a shipped format (grams / cm), used for delivery charges. 0 for digital formats.
    weight: { type: Number, default: 0, min: 0 },
    length: { type: Number, default: 0, min: 0 },
    width: { type: Number, default: 0, min: 0 },
    height: { type: Number, default: 0, min: 0 },
    // Single products: the product type it is (see utils/productFormatTypes.js), and the admin's own
    // HSN/SAC and GST for it ("" / null = follow the type). The format's product holds the values used.
    typeKey: { type: String, default: "" },
    hsnSac: { type: String, default: "" },
    gstRate: { type: Number, default: null },
    // Manual price; null = the total of the format's items.
    price: {
      type: Number,
      default: null,
      min: 0
    },
    product: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      default: null
    },
    // Single products: the format's language (e.g. "Kannada"); "" = none
    language: { type: String, trim: true, maxlength: 30, default: "" }
  },
  { _id: false }
);

const productSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true
    },

    // Link name used in the product URL: /product/<slug>. Filled in automatically from the name.
    slug: {
      type: String,
      trim: true
    },
    // Earlier link names, so old shared links keep opening this product.
    slugHistory: {
      type: [String],
      default: undefined
    },
    // ID of the product on the old WordPress site.
    wpProductId: {
      type: Number
    },

    price: {
      type: Number,
      required: true,
      min: 0
    },

    // M.R.P. (e.g. the price printed on the cover), in rupees. Optional and display-only:
    // shown crossed out next to the price, never used for totals, GST or invoices.
    mrp: {
      type: Number,
      default: null,
      min: 0
    },

    internationalPrice: {
      type: Number,
      default: null,
      min: 0
    },

    internationalCountryPrices: {
      type: [internationalCountryPriceSchema],
      default: []
    },

    marketPrices: {
      type: [marketPriceSchema],
      default: []
    },

    description: String,

    aboutProduct: {
      type: [String],
      default: []
    },

    image: String,

    images: {
      type: [String],
      default: []
    },

    trailerVideoUrl: {
      type: String,
      default: ""
    },

    category: {
      type: String,
      default: "General"
    },

    // More shop categories the product is also listed in (e.g. "Combo"). Listing only:
    // tax, invoices and reports keep using `category`.
    extraCategories: {
      type: [String],
      default: []
    },

    discountType: {
      type: String,
      enum: ["none", "festive", "new_launch", "weekly", "monthly", "combo"],
      default: "none"
    },

    festiveOffer: {
      type: Boolean,
      default: false
    },

    festiveDiscountPercent: {
      type: Number,
      default: 0,
      min: 0,
      max: 95
    },

    productType: {
      type: String,
      enum: ["single", "bundle", "bulk"],
      default: "single"
    },

    isDigital: {
      type: Boolean,
      default: false
    },

    skipOwnershipRules: {
      type: Boolean,
      default: false
    },
    // Combos: true when the admin set the combo's price themselves instead of the total of
    // its items' prices. The price itself is in `price` either way.
    bundlePriceManual: {
      type: Boolean,
      default: false
    },
    // The product's SKU code (e.g. "VL-LAG-B-003"); each type of a product can have its own. Optional.
    sku: {
      type: String,
      default: "",
      trim: true
    },
    // Tax for this product, set by the admin. Blank = automatic (printed books 0%, else the store rate).
    hsnSac: {
      type: String,
      default: ""
    },
    gstRate: {
      type: Number,
      default: null
    },

    digitalType: {
      type: String,
      default: "Web Version"
    },

    // One-line description per format, shown under "Choose format" (optional; see utils/formatNotes.js)
    formatNotes: {
      type: [
        new mongoose.Schema(
          {
            label: { type: String, trim: true, maxlength: 40 },
            note: { type: String, trim: true, maxlength: 140 }
          },
          { _id: false }
        )
      ],
      default: []
    },

    webReaderLink: {
      type: String,
      default: ""
    },

    kindleLink: {
      type: String,
      default: ""
    },

    kindleAsin: {
      type: String,
      default: ""
    },

    digitalInstructions: {
      type: String,
      default: ""
    },

    courseLink: {
      type: String,
      default: ""
    },

    digitalDelivery: {
      type: String,
      enum: ["onsite", "external"],
      default: "onsite"
    },

    externalAccessLink: {
      type: String,
      default: ""
    },

    externalAccessLabel: {
      type: String,
      default: ""
    },

    externalAccessManual: {
      type: Boolean,
      default: false
    },


    bundleItems: {
      type: [bundleItemSchema],
      default: []
    },

    relatedProducts: {
      type: [
        {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Product"
        }
      ],
      default: []
    },

    stock: {
      type: Number,
      default: 1,
      min: 0
    },

    rating: {
      type: Number,
      default: 0,
      min: 0,
      max: 5
    },

    reviewsCount: {
      type: Number,
      default: 0,
      min: 0
    },

    reviews: [reviewSchema],

    lastUpdatedByName: {
      type: String,
      default: ""
    },
    lastUpdatedByEmail: {
      type: String,
      default: ""
    },
    lastUpdatedAt: {
      type: Date,
      default: null
    },
    weight: {
      type: Number,
      default: 0,
      min: 0
    },
    height: {
      type: Number,
      default: 0,
      min: 0
    },
    width: {
      type: Number,
      default: 0,
      min: 0
    },
    length: {
      type: Number,
      default: 0,
      min: 0
    },
    isDeleted: {
      type: Boolean,
      default: false
    },
    deletedAt: {
      type: Date,
      default: null
    },
    deletedBy: {
      name: { type: String, default: "" },
      email: { type: String, default: "" }
    },
    views: {
      type: Number,
      default: 0,
      min: 0
    },
    hasOptions: {
      type: Boolean,
      default: false
    },
    options: {
      type: [
        new mongoose.Schema(
          {
            product: {
              type: mongoose.Schema.Types.ObjectId,
              ref: "Product"
            },
            label: {
              type: String,
              trim: true,
              maxlength: 40
            },
            // The type's language (e.g. "Kannada"); "" = none. Shown as "Choose language".
            language: {
              type: String,
              trim: true,
              maxlength: 30,
              default: ""
            }
          },
          { _id: false }
        )
      ],
      default: []
    },
    hideFromListings: {
      type: Boolean,
      default: false
    },
    optionParent: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      default: null
    },
    bundleFormats: {
      type: [bundleFormatSchema],
      default: []
    },
    // Set on the hidden products the server creates for a combo's formats (the format's key).
    bundleFormatKey: {
      type: String,
      default: ""
    },
    // A type of another product that has its own description / About / images / trailer video:
    // those fields are no longer copied from the main product when it is saved
    ownContentFields: {
      type: [String],
      default: []
    },
    // On a single product's format: which product type it is (Paper, Web Version...)
    formatTypeKey: {
      type: String,
      default: ""
    }
  },
  { timestamps: true }
);

// ── Indexes (Tier-1 performance) ──────────────────────────────────────────────
// These turn full-collection scans into fast O(log n) index lookups.

// 0. Soft-delete filter index
productSchema.index({ isDeleted: 1 });

// 1. Category listing + sort by creation date (main collection page)
productSchema.index({ category: 1, createdAt: -1 });

// 2. Featured sort: stock desc + rating desc (default sort on collection page)
productSchema.index({ stock: -1, rating: -1 });

// 3. Low-stock admin alert queries
productSchema.index({ stock: 1 });

// 4. Festive offer filtering
productSchema.index({ festiveOffer: 1, createdAt: -1 });

// 5. Full-text search on name and description
productSchema.index({ name: "text", description: "text" }, { weights: { name: 10, description: 3 } });

// 6. Rating sort
productSchema.index({ rating: -1 });

// 7. Popularity / total views sort
productSchema.index({ views: -1 });

// 8. Product links: /product/<slug>, plus old link names
productSchema.index({ slug: 1 }, { unique: true, partialFilterExpression: { slug: { $type: "string" } } });
productSchema.index({ slugHistory: 1 });
productSchema.index({ wpProductId: 1 }, { sparse: true });

productSchema.post("init", function rememberSlug() {
  this.$locals.savedSlug = this.slug || "";
});

// Gives every product a unique link name. A link name chosen by an admin is checked;
// the previous one is kept in slugHistory so shared links still work.
productSchema.pre("validate", async function assignSlug() {
  await assignProductSlug(this, this.constructor);
});

module.exports = mongoose.model("Product", productSchema);
