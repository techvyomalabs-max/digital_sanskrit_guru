const mongoose = require("mongoose");

const SITE_THEMES = ["sunrise", "forest", "midnight", "skyblue", "heritage"];
const DEFAULT_PRODUCT_CATEGORIES = [
  "General",
  "Dharma",
  "Grammar",
  "Scriptures",
  "Gita",
  "Chanting",
  "Sanskrit",
  "Books"
];
const { DEFAULT_DIGITAL_FORMAT_TYPES } = require("../utils/digitalFormatTypes");

const customThemeSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      required: true,
      trim: true
    },
    name: {
      type: String,
      required: true,
      trim: true
    },
    description: {
      type: String,
      default: "",
      trim: true
    },
    palette: {
      bg: { type: String, required: true, trim: true },
      surface: { type: String, required: true, trim: true },
      text: { type: String, required: true, trim: true },
      header: { type: String, required: true, trim: true },
      accent: { type: String, required: true, trim: true },
      button: { type: String, required: true, trim: true },
      navBottom: { type: String, default: "#1c2735", trim: true },
      footerBg: { type: String, default: "", trim: true },
      footerText: { type: String, default: "", trim: true },
      sectionBg: { type: String, default: "", trim: true },
      sectionText: { type: String, default: "", trim: true }
    }
  },
  { _id: false }
);

const warehouseLocationSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      default: "",
      trim: true
    },
    address: {
      type: String,
      default: "",
      trim: true
    },
    mapUrl: {
      type: String,
      default: "",
      trim: true
    },
    latitude: {
      type: Number,
      default: null
    },
    longitude: {
      type: Number,
      default: null
    }
  },
  { _id: false }
);

const distancePricingSchema = new mongoose.Schema(
  {
    enabled: {
      type: Boolean,
      default: true
    },
    baseFee: {
      type: Number,
      default: 0,
      min: 0
    },
    perKmCharge: {
      type: Number,
      default: 0,
      min: 0
    },
    freeRadiusKm: {
      type: Number,
      default: 0,
      min: 0
    },
    maxCharge: {
      type: Number,
      default: null,
      min: 0
    }
  },
  { _id: false }
);

const internationalDeliveryCountryRateSchema = new mongoose.Schema(
  {
    country: {
      type: String,
      default: "",
      trim: true
    },
    fee: {
      type: Number,
      default: 0,
      min: 0
    }
  },
  { _id: false }
);

const pricingMarketSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true
    },
    currency: {
      type: String,
      default: "USD",
      trim: true
    },
    countries: {
      type: [String],
      default: []
    }
  },
  { _id: false }
);

const internationalPricingDefaultsSchema = new mongoose.Schema(
  {
    currency: {
      type: String,
      default: "USD",
      trim: true
    }
  },
  { _id: false }
);

const currencyConversionRatesSchema = new mongoose.Schema(
  {
    INR: { type: Number, default: 1, min: 0 },
    USD: { type: Number, default: 0.012, min: 0 },
    EUR: { type: Number, default: 0.011, min: 0 },
    GBP: { type: Number, default: 0.009, min: 0 },
    AED: { type: Number, default: 0.044, min: 0 },
    CAD: { type: Number, default: 0.016, min: 0 },
    AUD: { type: Number, default: 0.019, min: 0 }
  },
  { _id: false }
);

const internationalDeliverySchema = new mongoose.Schema(
  {
    enabled: {
      type: Boolean,
      default: false
    },
    domesticCountry: {
      type: String,
      default: "India",
      trim: true
    },
    defaultFee: {
      type: Number,
      default: 0,
      min: 0
    },
    countryRates: {
      type: [internationalDeliveryCountryRateSchema],
      default: []
    }
  },
  { _id: false }
);

const heroBannerSchema = new mongoose.Schema(
  {
    image: {
      type: String,
      default: "",
      trim: true
    },
    mobileImage: {
      type: String,
      default: "",
      trim: true
    },
    productId: {
      type: String,
      default: "",
      trim: true
    },
    title: {
      type: String,
      default: "",
      trim: true
    },
    subtitle: {
      type: String,
      default: "",
      trim: true
    },
    badgeText: {
      type: String,
      default: "",
      trim: true
    },
    buttonText: {
      type: String,
      default: "",
      trim: true
    },
    secondaryButtonText: {
      type: String,
      default: "",
      trim: true
    },
    secondaryButtonLink: {
      type: String,
      default: "",
      trim: true
    },
    textPosition: {
      type: String,
      default: "middle-left",
      trim: true
    },
    textAlign: {
      type: String,
      default: "left",
      trim: true
    },
    textStyle: {
      type: String,
      default: "modern",
      trim: true
    },
    overlayType: {
      type: String,
      default: "feathered",
      trim: true
    }
  },
  { _id: false }
);

const sponsorSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true
    },
    description: {
      type: String,
      default: "",
      trim: true
    },
    logoUrl: {
      type: String,
      default: "",
      trim: true
    },
    websiteUrl: {
      type: String,
      default: "",
      trim: true
    }
  }
);

const DEFAULT_SPONSORS = [
  {
    name: "Sanskrit Academy",
    description: "Preserving Ancient Wisdom",
    logoUrl: "",
    websiteUrl: "https://sanskritacademy.org"
  },
  {
    name: "Vyoma Linguistic Labs",
    description: "Language Tech Research",
    logoUrl: "",
    websiteUrl: "https://vyomalabs.in"
  },
  {
    name: "Veda Foundation",
    description: "Vedic Heritage Safeguarding",
    logoUrl: "",
    websiteUrl: "https://vedafoundation.org"
  },
  {
    name: "Indic Heritage Trust",
    description: "Cultural Legacy Preservation",
    logoUrl: "",
    websiteUrl: "https://indicheritage.org"
  },
  {
    name: "Devavani Press",
    description: "Scholarly Publishing Partner",
    logoUrl: "",
    websiteUrl: "https://devavanipress.com"
  }
];

const whatsappSettingsSchema = new mongoose.Schema(
  {
    mode: {
      type: String,
      enum: ["disabled", "free", "api"],
      default: "free"
    },
    phoneNumber: {
      type: String,
      default: "919999999999",
      trim: true
    },
    welcomeMessage: {
      type: String,
      default: "Hello! I am interested in learning more about your products on Digital Sanskrit Guru.",
      trim: true
    },
    metaPhoneNumberId: {
      type: String,
      default: "",
      trim: true
    },
    metaAccessToken: {
      type: String,
      default: "",
      trim: true
    },
    metaWabaId: {
      type: String,
      default: "",
      trim: true
    },
    autoSendOrderConfirmation: {
      type: Boolean,
      default: true
    },
    enableOtpVerification: {
      type: Boolean,
      default: true
    }
  },
  { _id: false }
);

const businessDetailsSchema = new mongoose.Schema(
  {
    legalName: {
      type: String,
      default: "",
      trim: true
    },
    gstin: {
      type: String,
      default: "",
      trim: true
    },
    address: {
      type: String,
      default: "",
      trim: true
    },
    state: {
      type: String,
      default: "",
      trim: true
    },
    stateCode: {
      type: String,
      default: "",
      trim: true
    },
    email: {
      type: String,
      default: "",
      trim: true
    }
  },
  { _id: false }
);

const storeSettingsSchema = new mongoose.Schema(
  {
    businessDetails: {
      type: businessDetailsSchema,
      default: () => ({})
    },
    whatsappSettings: {
      type: whatsappSettingsSchema,
      default: () => ({
        mode: "free",
        phoneNumber: "919999999999",
        welcomeMessage: "Hello! I am interested in learning more about your products on Digital Sanskrit Guru.",
        metaPhoneNumberId: "",
        metaAccessToken: "",
        metaWabaId: "",
        autoSendOrderConfirmation: true,
        enableOtpVerification: true
      })
    },
    enableCurrentLocation: {
      type: Boolean,
      default: true
    },
    // Screen tips (first-visit guided tours). Off: no tips start by themselves anywhere;
    // "Show me around this page" in the footer still works.
    pageToursEnabled: {
      type: Boolean,
      default: true
    },
    // Footer > Downloads > Product & Publication Catalogue. url "" = the file that ships with
    // the site (public/downloads); enabled false hides the link.
    catalogue: {
      enabled: { type: Boolean, default: true },
      url: { type: String, default: "", trim: true },
      fileName: { type: String, default: "", trim: true },
      updatedAt: { type: Date, default: null }
    },
    gstPercent: {
      type: Number,
      default: 18,
      min: 0,
      max: 50
    },
    deliveryCharge: {
      type: Number,
      default: 0,
      min: 0
    },
    warehouseLocation: {
      type: warehouseLocationSchema,
      default: () => ({})
    },
    distancePricing: {
      type: distancePricingSchema,
      default: () => ({})
    },
    internationalDelivery: {
      type: internationalDeliverySchema,
      default: () => ({})
    },
    pricingMarkets: {
      type: [pricingMarketSchema],
      default: []
    },
    internationalPricingDefaults: {
      type: internationalPricingDefaultsSchema,
      default: () => ({})
    },
    currencyConversionRates: {
      type: currencyConversionRatesSchema,
      default: () => ({})
    },
    // Where the live rates came from and when (written by services/fxRateSync.js)
    currencyRatesMeta: {
      source: { type: String, default: "" },
      updatedAt: { type: Date, default: null },
      lastCheckedAt: { type: Date, default: null },
      sourceUpdatedAt: { type: Date, default: null },
      lastError: { type: String, default: "" },
      // The live rates last applied, per currency (checked against on the next update)
      lastLiveRates: { type: mongoose.Schema.Types.Mixed, default: () => ({}) }
    },
    siteTheme: {
      type: String,
      default: "sunrise"
    },
    // What is behind the site: the theme's plain colour, or a sky picture with see-through sections
    siteBackground: {
      type: String,
      enum: ["plain", "sky"],
      default: "plain"
    },
    // An uploaded picture to use instead of the built-in sky (empty: the built-in sky)
    siteBackgroundImage: {
      type: String,
      default: ""
    },
    // Show the Sky background in the admin console too (off: admin pages stay plain)
    siteBackgroundAdmin: {
      type: Boolean,
      default: false
    },
    // How solid sections are over the sky, in percent (50: see-through, 100: solid)
    siteBackgroundOpacity: {
      type: Number,
      min: 50,
      max: 100,
      default: 82
    },
    customThemes: {
      type: [customThemeSchema],
      default: []
    },
    productCategories: {
      type: [String],
      default: DEFAULT_PRODUCT_CATEGORIES
    },
    digitalFormatTypes: {
      type: [String],
      default: () => [...DEFAULT_DIGITAL_FORMAT_TYPES]
    },
    // Types a product can come in (Paper, Pendrive, Web Version...): see utils/productFormatTypes.js.
    // Empty = the built-in defaults.
    productFormatTypes: {
      type: [
        new mongoose.Schema(
          {
            key: { type: String, trim: true },
            label: { type: String, trim: true },
            kind: { type: String, enum: ["physical", "digital", "kindle"] },
            hsnSac: { type: String, default: "" },
            gstRate: { type: Number, default: null },
            note: { type: String, default: "" }
          },
          { _id: false }
        )
      ],
      default: []
    },
    heroBannerImage: {
      type: String,
      default: "",
      trim: true
    },
    heroBannerProductId: {
      type: String,
      default: "",
      trim: true
    },
    heroBanners: {
      type: [heroBannerSchema],
      default: []
    },
    homeSectionVisibility: {
      festiveOffers: {
        type: Boolean,
        default: true
      },
      sponsors: {
        type: Boolean,
        default: true
      }
    },
    collectionFilterVisibility: {
      festiveOffers: {
        type: Boolean,
        default: true
      }
    },
    // ── Festive Animation ──────────────────────────────────────────────────
    festiveAnimation: {
      enabled: {
        type: Boolean,
        default: false
      },
      // "diwali" | "holi" | "christmas" | "newyear" | "confetti" OR a custom animation ID
      type: {
        type: String,
        default: "diwali"
      },
      intensity: {
        type: String,
        enum: ["subtle", "medium", "heavy"],
        default: "subtle"
      },
      // Admin-defined custom particle colors (max 8). Empty = use preset palette.
      customColors: {
        type: [String],
        default: []
      },
      // Admin-added Lottie animations from external sources
      customAnimations: {
        type: [
          {
            id:         { type: String, required: true },
            name:       { type: String, required: true, trim: true },
            sourceUrl:  { type: String, required: true, trim: true },
            sourceType: { type: String, enum: ["lottie"], default: "lottie" }
          }
        ],
        default: []
      }
    },
    // ── Festive Banner (announcement bar above navbar) ─────────────────────
    festiveBanner: {
      enabled: {
        type: Boolean,
        default: false
      },
      text: {
        type: String,
        default: "🎉 Festive Sale is Live! Shop Now",
        trim: true
      },
      bgFrom: {
        type: String,
        default: "#FF6B00",
        trim: true
      },
      bgTo: {
        type: String,
        default: "#FFD700",
        trim: true
      },
      textColor: {
        type: String,
        default: "#ffffff",
        trim: true
      },
      linkUrl: {
        type: String,
        default: "",
        trim: true
      },
      linkText: {
        type: String,
        default: "Shop Now",
        trim: true
      }
    },
    orderConfirmationEmail: {
      subjectTemplate: {
        type: String,
        default: "Order Confirmed — {{SITE_NAME}}",
        trim: true
      },
      bodyTemplate: {
        type: String,
        default: `<h2>Thank you for your order! 🎉</h2>
<p>Hi <strong>{{USER_NAME}}</strong>,</p>
<p>Your order has been placed successfully. We'll notify you when it ships.</p>
<p><strong>Order ID:</strong> {{ORDER_ID}}</p>
<h3>Order Details:</h3>
{{ITEMS_TABLE}}
{{SUMMARY_TABLE}}
<p><strong>Shipping to:</strong><br/>
{{SHIPPING_INFO}}
</p>`,
        trim: true
      },
      headerBgColor: {
        type: String,
        default: "#1a1a2e",
        trim: true
      },
      accentColor: {
        type: String,
        default: "#e94560",
        trim: true
      },
      headerText: {
        type: String,
        default: "Digital Sanskrit Guru",
        trim: true
      },
      headerSubtext: {
        type: String,
        default: "Spreading the wisdom of Sanskrit",
        trim: true
      },
      logoUrl: {
        type: String,
        default: "",
        trim: true
      }
    },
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
    // ── Marketing / Notification settings ───────────────────────────────────
    lowStockThreshold: {
      type: Number,
      default: 5,
      min: 0
    },
    notificationEmail: {
      type: String,
      default: "",
      trim: true
    },
    emailEnabled: {
      type: Boolean,
      default: false
    },
    pushEnabled: {
      type: Boolean,
      default: true
    },
    turnstileEnabled: {
      type: Boolean,
      default: true
    },
    sponsors: {
      type: [sponsorSchema],
      default: DEFAULT_SPONSORS
    },
    storeIcons: {
      home: { type: String, default: "🏠", trim: true },
      categories: { type: String, default: "📚", trim: true },
      wishlist: { type: String, default: "❤️", trim: true },
      cart: { type: String, default: "🛒", trim: true },
      profile: { type: String, default: "👤", trim: true },
      search: { type: String, default: "🔍", trim: true }
    }
  },
  { timestamps: true }
);

storeSettingsSchema.statics.SITE_THEMES = SITE_THEMES;
storeSettingsSchema.statics.DEFAULT_PRODUCT_CATEGORIES = DEFAULT_PRODUCT_CATEGORIES;
storeSettingsSchema.statics.DEFAULT_DIGITAL_FORMAT_TYPES = DEFAULT_DIGITAL_FORMAT_TYPES;

module.exports = mongoose.model("StoreSettings", storeSettingsSchema);
