const express = require("express");
const StoreSettings = require("../models/StoreSettings");
const protect = require("../middleware/authMiddleware");
const admin = require("../middleware/adminMiddleware");
const { requireAdminPage } = require("../middleware/adminMiddleware");
const { DEFAULT_CURRENCY_EXCHANGE_RATES, normalizeCurrencyRates } = require("../utils/currency");
const { getAdminActorSnapshot, logAdminAction } = require("../utils/adminAudit");
const { cacheAside, invalidateProductCache, TTL } = require("../utils/cache");
const { normalizeCountryName } = require("../utils/deliveryPricing");
const { validateBusinessDetails, normalizeGstin } = require("../utils/gstin");
const { categoryKey } = require("../utils/categoryKey");
const { detectVisitorCountry } = require("../utils/visitorCountry");
const {
  normalizeDigitalFormatTypes,
  canSaveProductSettings,
  DEFAULT_DIGITAL_FORMAT_TYPES,
  PRODUCT_SETTINGS_KEYS
} = require("../utils/digitalFormatTypes");
const {
  normalizeProductFormatTypes,
  resolveProductFormatTypes,
  publicProductFormatTypes
} = require("../utils/productFormatTypes");

const router = express.Router();
const DEFAULT_THEME = "sunrise";
const HEX_COLOR_REGEX = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const LEGACY_DEFAULT_PRODUCT_CATEGORIES = [
  "Audio Device",
  "Book - Paperback",
  "Combo",
  "Course Products",
  "E-Book - Kindle",
  "Festival Offer",
  "Flipbook",
  "Learning path",
  "USB Stick",
  "Web Version",
  "General"
];
const SUPPORTED_PRICING_CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "CAD", "AUD"];
const DEFAULT_INTERNATIONAL_CURRENCY = "USD";

function sanitizeThemeId(value, fallback = "custom-theme") {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || fallback;
}

function normalizeCustomThemes(input) {
  if (!Array.isArray(input)) return [];

  const usedIds = new Set();

  return input.reduce((acc, item, index) => {
    const name = String(item?.name || "").trim();
    if (!name) {
      return acc;
    }

    const palette = {
      bg: String(item?.palette?.bg || "").trim(),
      surface: String(item?.palette?.surface || "").trim(),
      text: String(item?.palette?.text || "").trim(),
      header: String(item?.palette?.header || "").trim(),
      accent: String(item?.palette?.accent || "").trim(),
      button: String(item?.palette?.button || "").trim(),
      navBottom: String(item?.palette?.navBottom || "").trim() || "#1c2735",
      footerBg: String(item?.palette?.footerBg || "").trim(),
      footerText: String(item?.palette?.footerText || "").trim(),
      sectionBg: String(item?.palette?.sectionBg || "").trim(),
      sectionText: String(item?.palette?.sectionText || "").trim()
    };

    const coreColors = [palette.bg, palette.surface, palette.text, palette.header, palette.accent, palette.button];
    const coreValid = coreColors.every((color) => HEX_COLOR_REGEX.test(color));

    const optionalColors = [
      palette.navBottom,
      palette.footerBg,
      palette.footerText,
      palette.sectionBg,
      palette.sectionText
    ].filter(Boolean);
    const optionalValid = optionalColors.every((color) => HEX_COLOR_REGEX.test(color));

    if (!coreValid || !optionalValid) {
      return acc;
    }

    let id = sanitizeThemeId(item?.id || name, `custom-theme-${index + 1}`);
    while (usedIds.has(id)) {
      id = `${id}-${index + 1}`;
    }
    usedIds.add(id);

    acc.push({
      id,
      name,
      description: String(item?.description || "").trim(),
      palette
    });

    return acc;
  }, []);
}

function normalizeProductCategories(input) {
  const values = Array.isArray(input) ? input : StoreSettings.DEFAULT_PRODUCT_CATEGORIES;
  const seen = new Set();

  const normalized = values.reduce((acc, item) => {
    const value = String(item || "").trim();
    // "Book - Paperback" and "Book-Paperback" are the same category
    const key = categoryKey(value);

    if (!value || seen.has(key)) {
      return acc;
    }

    seen.add(key);
    acc.push(value);
    return acc;
  }, []);

  if (!seen.has("general")) {
    normalized.push("General");
  }

  const isLegacyDefault =
    normalized.length === LEGACY_DEFAULT_PRODUCT_CATEGORIES.length &&
    normalized.every((item, index) => item.toLowerCase() === LEGACY_DEFAULT_PRODUCT_CATEGORIES[index].toLowerCase());

  if (isLegacyDefault) {
    return [...StoreSettings.DEFAULT_PRODUCT_CATEGORIES];
  }

  return normalized;
}

function normalizeCoordinate(value) {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function normalizeWarehouseLocation(input) {
  return {
    name: String(input?.name || "").trim(),
    address: String(input?.address || "").trim(),
    mapUrl: String(input?.mapUrl || "").trim(),
    latitude: normalizeCoordinate(input?.latitude),
    longitude: normalizeCoordinate(input?.longitude)
  };
}

function normalizeDistancePricing(input, fallbackDeliveryCharge = 0) {
  const rawMax = normalizeCoordinate(input?.maxCharge);
  return {
    enabled: input?.enabled !== false,
    baseFee: Math.max(0, Number(input?.baseFee ?? fallbackDeliveryCharge ?? 0)),
    perKmCharge: Math.max(0, Number(input?.perKmCharge || 0)),
    freeRadiusKm: Math.max(0, Number(input?.freeRadiusKm || 0)),
    maxCharge: rawMax === null ? null : Math.max(0, rawMax)
  };
}

function normalizeCurrencyCode(value, fallback = DEFAULT_INTERNATIONAL_CURRENCY) {
  const normalized = String(value || "").trim().toUpperCase();
  if (SUPPORTED_PRICING_CURRENCIES.includes(normalized)) {
    return normalized;
  }
  return fallback;
}

function normalizePricingMarkets(input) {
  const values = Array.isArray(input) ? input : [];
  const seenMarkets = new Set();

  return values.reduce((acc, item) => {
    const name = String(item?.name || "").trim();
    const key = name.toLowerCase();
    if (!name || seenMarkets.has(key)) {
      return acc;
    }

    seenMarkets.add(key);
    const seenCountries = new Set();
    const countries = (Array.isArray(item?.countries) ? item.countries : []).reduce((countryAcc, countryValue) => {
      const country = String(countryValue || "").trim();
      const countryKey = country.toLowerCase();
      if (!country || seenCountries.has(countryKey)) {
        return countryAcc;
      }

      seenCountries.add(countryKey);
      countryAcc.push(country);
      return countryAcc;
    }, []);

    acc.push({
      name,
      currency: normalizeCurrencyCode(item?.currency, DEFAULT_INTERNATIONAL_CURRENCY),
      countries
    });
    return acc;
  }, []);
}

function normalizeInternationalPricingDefaults(input) {
  return {
    currency: normalizeCurrencyCode(input?.currency, DEFAULT_INTERNATIONAL_CURRENCY)
  };
}

function normalizeCurrencyConversionRates(input) {
  return normalizeCurrencyRates(input || DEFAULT_CURRENCY_EXCHANGE_RATES);
}

function normalizeInternationalDelivery(input, fallbackDeliveryCharge = 0) {
  const rawRates = Array.isArray(input?.countryRates) ? input.countryRates : [];
  const seen = new Set();

  const countryRates = rawRates.reduce((acc, item) => {
    const country = String(item?.country || "").trim();
    const key = normalizeCountryName(country);
    if (!country || seen.has(key)) {
      return acc;
    }

    seen.add(key);
    acc.push({
      country,
      fee: Math.max(0, Number(item?.fee ?? 0))
    });
    return acc;
  }, []);

  return {
    enabled: input?.enabled === true,
    domesticCountry: String(input?.domesticCountry || "India").trim() || "India",
    defaultFee: Math.max(0, Number(input?.defaultFee ?? fallbackDeliveryCharge ?? 0)),
    countryRates
  };
}

function normalizeHeroBanners(input, legacyImage = "", legacyProductId = "") {
  const values = Array.isArray(input) ? input : [];
  const normalized = values
    .map((item) => ({
      image: String(item?.image || "").trim(),
      mobileImage: String(item?.mobileImage || "").trim(),
      productId: String(item?.productId || "").trim(),
      title: String(item?.title || "").trim(),
      subtitle: String(item?.subtitle || "").trim(),
      badgeText: String(item?.badgeText || "").trim(),
      buttonText: String(item?.buttonText || "").trim(),
      secondaryButtonText: String(item?.secondaryButtonText || "").trim(),
      secondaryButtonLink: String(item?.secondaryButtonLink || "").trim(),
      textPosition: String(item?.textPosition || "middle-left").trim(),
      textAlign: String(item?.textAlign || "left").trim(),
      textStyle: String(item?.textStyle || "modern").trim(),
      overlayType: String(item?.overlayType || "feathered").trim()
    }))
    .filter((item) => item.image || item.title);

  if (normalized.length > 0) {
    return normalized.slice(0, 10);
  }

  const fallbackImage = String(legacyImage || "").trim();
  const fallbackProductId = String(legacyProductId || "").trim();
  return fallbackImage ? [{
    image: fallbackImage,
    mobileImage: "",
    productId: fallbackProductId,
    title: "",
    subtitle: "",
    badgeText: "",
    buttonText: "",
    secondaryButtonText: "",
    secondaryButtonLink: "",
    textPosition: "middle-left",
    textAlign: "left",
    textStyle: "modern",
    overlayType: "feathered"
  }] : [];
}

function normalizeSponsors(input) {
  if (!Array.isArray(input)) return [];
  return input
    .map((item) => ({
      _id: item?._id ? String(item._id).trim() : undefined,
      name: String(item?.name || "").trim(),
      description: String(item?.description || "").trim(),
      logoUrl: String(item?.logoUrl || "").trim(),
      websiteUrl: String(item?.websiteUrl || "").trim()
    }))
    .filter((item) => item.name);
}

function normalizeBusinessDetails(input) {
  return {
    legalName: String(input?.legalName || "").trim(),
    gstin: normalizeGstin(input?.gstin),
    address: String(input?.address || "").trim(),
    state: String(input?.state || "").trim(),
    stateCode: String(input?.stateCode || "").trim(),
    email: String(input?.email || "").trim()
  };
}

function normalizeSettings(settings) {
  const heroBanners = normalizeHeroBanners(
    settings?.heroBanners || [],
    settings?.heroBannerImage || "",
    settings?.heroBannerProductId || ""
  );

  const VALID_ANIM_INTENSITIES = ["subtle", "medium", "heavy"];
  const rawAnimIntensity = String(settings?.festiveAnimation?.intensity || "subtle");

  let digitalFormatTypes;
  try {
    digitalFormatTypes = normalizeDigitalFormatTypes(settings?.digitalFormatTypes || [], { autoAddBuiltIns: true });
  } catch {
    digitalFormatTypes = [...DEFAULT_DIGITAL_FORMAT_TYPES];
  }

  return {
    businessDetails: normalizeBusinessDetails(settings?.businessDetails || {}),
    enableCurrentLocation: settings?.enableCurrentLocation !== false,
    pageToursEnabled: settings?.pageToursEnabled !== false,
    catalogue: normalizeCatalogue(settings?.catalogue),
    gstPercent: Number(settings?.gstPercent || 0),
    deliveryCharge: Number(settings?.deliveryCharge || 0),
    warehouseLocation: normalizeWarehouseLocation(settings?.warehouseLocation || {}),
    distancePricing: normalizeDistancePricing(settings?.distancePricing || {}, settings?.deliveryCharge || 0),
    internationalDelivery: normalizeInternationalDelivery(settings?.internationalDelivery || {}, settings?.deliveryCharge || 0),
    pricingMarkets: normalizePricingMarkets(settings?.pricingMarkets || []),
    internationalPricingDefaults: normalizeInternationalPricingDefaults(settings?.internationalPricingDefaults || {}),
    currencyConversionRates: normalizeCurrencyConversionRates(settings?.currencyConversionRates || {}),
    // Live rate status (see services/fxRateSync.js); shown next to the rates in admin
    currencyRatesMeta: {
      source: String(settings?.currencyRatesMeta?.source || ""),
      updatedAt: settings?.currencyRatesMeta?.updatedAt || null,
      lastCheckedAt: settings?.currencyRatesMeta?.lastCheckedAt || null,
      lastError: String(settings?.currencyRatesMeta?.lastError || "")
    },
    siteTheme: String(settings?.siteTheme || DEFAULT_THEME),
    siteBackground: settings?.siteBackground === "sky" ? "sky" : "plain",
    siteBackgroundImage: normalizeSiteBackgroundImage(settings?.siteBackgroundImage),
    siteBackgroundAdmin: settings?.siteBackgroundAdmin === true,
    siteBackgroundOpacity: normalizeSiteBackgroundOpacity(settings?.siteBackgroundOpacity),
    customThemes: normalizeCustomThemes(settings?.customThemes || []),
    productCategories: normalizeProductCategories(settings?.productCategories || []),
    digitalFormatTypes,
    productFormatTypes: resolveProductFormatTypes(
      (settings?.productFormatTypes || []).map((t) => (t?.toObject ? t.toObject() : t))
    ),
    heroBannerImage: heroBanners[0]?.image || "",
    heroBannerProductId: heroBanners[0]?.productId || "",
    heroBanners,
    homeSectionVisibility: {
      festiveOffers: settings?.homeSectionVisibility?.festiveOffers !== false,
      sponsors: settings?.homeSectionVisibility?.sponsors !== false
    },
    collectionFilterVisibility: {
      festiveOffers: settings?.collectionFilterVisibility?.festiveOffers !== false
    },
    festiveAnimation: {
      enabled:   Boolean(settings?.festiveAnimation?.enabled),
      type:      String(settings?.festiveAnimation?.type || "diwali"),
      intensity: VALID_ANIM_INTENSITIES.includes(rawAnimIntensity) ? rawAnimIntensity : "subtle",
      customColors: Array.isArray(settings?.festiveAnimation?.customColors)
        ? settings.festiveAnimation.customColors
            .map(c => String(c || "").trim())
            .filter(c => /^#[0-9A-Fa-f]{6}$/.test(c))
            .slice(0, 8)
        : [],
      customAnimations: Array.isArray(settings?.festiveAnimation?.customAnimations)
        ? settings.festiveAnimation.customAnimations
            .filter(a => a?.id && a?.name && a?.sourceUrl)
            .map(a => ({
              id:         String(a.id).trim(),
              name:       String(a.name).trim(),
              sourceUrl:  String(a.sourceUrl).trim(),
              sourceType: String(a.sourceType || "lottie")
            }))
            .slice(0, 20)
        : []
    },
    festiveBanner: {
      enabled:   Boolean(settings?.festiveBanner?.enabled),
      text:      String(settings?.festiveBanner?.text      || "🎉 Festive Sale is Live!").trim(),
      bgFrom:    String(settings?.festiveBanner?.bgFrom    || "#FF6B00").trim(),
      bgTo:      String(settings?.festiveBanner?.bgTo      || "#FFD700").trim(),
      textColor: String(settings?.festiveBanner?.textColor || "#ffffff").trim(),
      linkUrl:   String(settings?.festiveBanner?.linkUrl   || "").trim(),
      linkText:  String(settings?.festiveBanner?.linkText  || "Shop Now").trim()
    },
    orderConfirmationEmail: {
      subjectTemplate: String(settings?.orderConfirmationEmail?.subjectTemplate || "Order Confirmed — {{SITE_NAME}}").trim(),
      bodyTemplate: String(settings?.orderConfirmationEmail?.bodyTemplate || `<h2>Thank you for your order! 🎉</h2>
<p>Hi <strong>{{USER_NAME}}</strong>,</p>
<p>Your order has been placed successfully. We'll notify you when it ships.</p>
<p><strong>Order ID:</strong> {{ORDER_ID}}</p>
<h3>Order Details:</h3>
{{ITEMS_TABLE}}
{{SUMMARY_TABLE}}
<p><strong>Shipping to:</strong><br/>
{{SHIPPING_INFO}}
</p>`).trim(),
      headerBgColor: String(settings?.orderConfirmationEmail?.headerBgColor || "#1a1a2e").trim(),
      accentColor: String(settings?.orderConfirmationEmail?.accentColor || "#e94560").trim(),
      headerText: String(settings?.orderConfirmationEmail?.headerText || "Digital Sanskrit Guru").trim(),
      headerSubtext: String(settings?.orderConfirmationEmail?.headerSubtext || "Spreading the wisdom of Sanskrit").trim(),
      logoUrl: String(settings?.orderConfirmationEmail?.logoUrl || "").trim()
    },
    lastUpdatedByName: String(settings?.lastUpdatedByName || "").trim(),
    lastUpdatedByEmail: String(settings?.lastUpdatedByEmail || "").trim().toLowerCase(),
    lastUpdatedAt: settings?.lastUpdatedAt || null,
    whatsappSettings: {
      mode: ["disabled", "free", "api"].includes(settings?.whatsappSettings?.mode)
        ? settings.whatsappSettings.mode
        : "free",
      phoneNumber: String(settings?.whatsappSettings?.phoneNumber || "919999999999").trim(),
      welcomeMessage: String(
        settings?.whatsappSettings?.welcomeMessage ||
        "Hello! I am interested in learning more about your products on Digital Sanskrit Guru."
      ).trim(),
      metaPhoneNumberId: String(settings?.whatsappSettings?.metaPhoneNumberId || "").trim(),
      metaAccessToken: String(settings?.whatsappSettings?.metaAccessToken || "").trim(),
      metaWabaId: String(settings?.whatsappSettings?.metaWabaId || "").trim(),
      autoSendOrderConfirmation: settings?.whatsappSettings?.autoSendOrderConfirmation !== false,
      enableOtpVerification: settings?.whatsappSettings?.enableOtpVerification !== false
    },
    turnstileEnabled: settings?.turnstileEnabled !== false,
    sponsors: normalizeSponsors(settings?.sponsors || []),
    storeIcons: {
      home: String(settings?.storeIcons?.home || "🏠").trim(),
      categories: String(settings?.storeIcons?.categories || "📚").trim(),
      wishlist: String(settings?.storeIcons?.wishlist || "❤️").trim(),
      cart: String(settings?.storeIcons?.cart || "🛒").trim(),
      profile: String(settings?.storeIcons?.profile || "👤").trim(),
      search: String(settings?.storeIcons?.search || "🔍").trim()
    }
  };
}

function sanitizeSettingsForResponse(normalized, adminLevel) {
  if (!normalized) return normalized;
  if (normalized.whatsappSettings) {
    const wa = normalized.whatsappSettings;
    const token = String(wa.metaAccessToken || "").trim();
    const phoneNumberId = String(wa.metaPhoneNumberId || "").trim();

    delete wa.metaAccessToken;
    wa.metaAccessTokenSet = Boolean(token);
    wa.metaAccessTokenLast4 = token ? token.slice(-4) : "";

    if (adminLevel !== 1) {
      delete wa.metaPhoneNumberId;
      delete wa.metaWabaId;
      wa.apiConfigured = Boolean(token && phoneNumberId);
    }
  }
  return normalized;
}

// The footer catalogue: only an https PDF link on this site's media CDN (or "" for the file that
// ships with the site) is accepted, so the setting can't point visitors anywhere else.
function normalizeCatalogue(value) {
  const c = value && typeof value === "object" ? value : {};
  return {
    enabled: c.enabled !== false,
    url: typeof c.url === "string" ? c.url.trim() : "",
    fileName: typeof c.fileName === "string" ? c.fileName.trim().slice(0, 120) : "",
    updatedAt: c.updatedAt ? new Date(c.updatedAt).toISOString() : null
  };
}

function isAllowedCatalogueUrl(url) {
  if (!url) return true;
  const cdn = String(process.env.MEDIA_CDN_URL || "").trim().replace(/\/+$/, "");
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" || !/\.pdf$/i.test(parsed.pathname)) return false;
  return Boolean(cdn) && url.startsWith(`${cdn}/`);
}

function readCatalogueInput(input, current) {
  const now = normalizeCatalogue(current);
  if (!input || typeof input !== "object") return { error: "Invalid catalogue settings." };
  const next = { ...now };
  if (typeof input.enabled === "boolean") next.enabled = input.enabled;
  if (input.url !== undefined) {
    const url = String(input.url || "").trim();
    if (!isAllowedCatalogueUrl(url)) return { error: "Upload the catalogue PDF here; other links can't be used." };
    if (url !== now.url) {
      next.url = url;
      next.fileName = url ? String(input.fileName || "").trim().slice(0, 120) : "";
      next.updatedAt = new Date().toISOString();
    }
  }
  return { catalogue: next };
}

function buildPublicSettingsPayload(settings) {
  const normalized = normalizeSettings(settings);
  return {
    sellerDetails: {
      legalName: normalized.businessDetails.legalName,
      gstin: normalized.businessDetails.gstin,
      address: normalized.businessDetails.address,
      state: normalized.businessDetails.state,
      stateCode: normalized.businessDetails.stateCode
    },
    enableCurrentLocation: normalized.enableCurrentLocation,
    pageToursEnabled: normalized.pageToursEnabled,
    catalogue: { enabled: normalized.catalogue.enabled, url: normalized.catalogue.url },
    gstPercent: normalized.gstPercent,
    deliveryCharge: normalized.deliveryCharge,
    warehouseLocation: normalized.warehouseLocation,
    warehouseName: normalized.warehouseLocation?.name || "",
    warehouseAddress: normalized.warehouseLocation?.address || "",
    distancePricing: normalized.distancePricing,
    internationalDelivery: normalized.internationalDelivery,
    pricingMarkets: normalized.pricingMarkets,
    internationalPricingDefaults: normalized.internationalPricingDefaults,
    currencyConversionRates: normalized.currencyConversionRates,
    siteTheme: normalized.siteTheme,
    siteBackground: normalized.siteBackground,
    siteBackgroundImage: normalized.siteBackgroundImage,
    siteBackgroundAdmin: normalized.siteBackgroundAdmin,
    siteBackgroundOpacity: normalized.siteBackgroundOpacity,
    customThemes: normalized.customThemes,
    festiveAnimation: normalized.festiveAnimation,
    festiveBanner:    normalized.festiveBanner,
    turnstileEnabled: normalized.turnstileEnabled,
    whatsappSettings: {
      mode: normalized.whatsappSettings.mode,
      phoneNumber: normalized.whatsappSettings.phoneNumber,
      welcomeMessage: normalized.whatsappSettings.welcomeMessage,
      autoSendOrderConfirmation: normalized.whatsappSettings.autoSendOrderConfirmation,
      enableOtpVerification: normalized.whatsappSettings.mode === "api" && normalized.whatsappSettings.enableOtpVerification !== false
    },
    sponsors:         normalized.sponsors,
    storeIcons:       normalized.storeIcons,
    productFormatTypes: publicProductFormatTypes(normalized.productFormatTypes)
  };
}

function summarizeSettingsChanges(previousSettings = {}, nextSettings = {}) {
  const changes = [];

  if (JSON.stringify(previousSettings?.businessDetails || {}) !== JSON.stringify(nextSettings?.businessDetails || {})) {
    changes.push("Business / GST details");
  }
  if (Boolean(previousSettings?.enableCurrentLocation) !== Boolean(nextSettings?.enableCurrentLocation)) changes.push("current location visibility");
  if ((previousSettings?.pageToursEnabled !== false) !== (nextSettings?.pageToursEnabled !== false)) changes.push("screen tips");
  if (JSON.stringify(normalizeCatalogue(previousSettings?.catalogue)) !== JSON.stringify(normalizeCatalogue(nextSettings?.catalogue))) {
    changes.push("footer catalogue");
  }
  if (Number(previousSettings?.gstPercent || 0) !== Number(nextSettings?.gstPercent || 0)) changes.push("GST");
  if (Number(previousSettings?.deliveryCharge || 0) !== Number(nextSettings?.deliveryCharge || 0)) changes.push("delivery charge");
  if (JSON.stringify(previousSettings?.warehouseLocation || {}) !== JSON.stringify(nextSettings?.warehouseLocation || {})) changes.push("warehouse location");
  if (JSON.stringify(previousSettings?.distancePricing || {}) !== JSON.stringify(nextSettings?.distancePricing || {})) changes.push("distance pricing");
  if (JSON.stringify(previousSettings?.internationalDelivery || {}) !== JSON.stringify(nextSettings?.internationalDelivery || {})) changes.push("international delivery");
  if (JSON.stringify(previousSettings?.pricingMarkets || []) !== JSON.stringify(nextSettings?.pricingMarkets || [])) changes.push("pricing markets");
  if (JSON.stringify(previousSettings?.internationalPricingDefaults || {}) !== JSON.stringify(nextSettings?.internationalPricingDefaults || {})) changes.push("fallback currency");
  if (JSON.stringify(previousSettings?.currencyConversionRates || {}) !== JSON.stringify(nextSettings?.currencyConversionRates || {})) changes.push("conversion rates");
  if (String(previousSettings?.siteTheme || "") !== String(nextSettings?.siteTheme || "")) changes.push("site theme");
  if (String(previousSettings?.siteBackground || "plain") !== String(nextSettings?.siteBackground || "plain")) changes.push("site background");
  if (String(previousSettings?.siteBackgroundImage || "") !== String(nextSettings?.siteBackgroundImage || "")) changes.push("site background picture");
  if (Boolean(previousSettings?.siteBackgroundAdmin) !== Boolean(nextSettings?.siteBackgroundAdmin)) changes.push("admin background");
  if (Number(previousSettings?.siteBackgroundOpacity ?? 82) !== Number(nextSettings?.siteBackgroundOpacity ?? 82)) changes.push("section see-through");
  if (JSON.stringify(previousSettings?.customThemes || []) !== JSON.stringify(nextSettings?.customThemes || [])) changes.push("custom themes");
  if (JSON.stringify(previousSettings?.productCategories || []) !== JSON.stringify(nextSettings?.productCategories || [])) changes.push("product categories");
  if (JSON.stringify(previousSettings?.digitalFormatTypes || []) !== JSON.stringify(nextSettings?.digitalFormatTypes || [])) changes.push("digital format types");
  if (JSON.stringify(previousSettings?.productFormatTypes || []) !== JSON.stringify(nextSettings?.productFormatTypes || [])) changes.push("product types");
  if (JSON.stringify(previousSettings?.heroBanners || []) !== JSON.stringify(nextSettings?.heroBanners || [])) changes.push("hero banners");
  if (JSON.stringify(previousSettings?.homeSectionVisibility || {}) !== JSON.stringify(nextSettings?.homeSectionVisibility || {})) changes.push("home sections");
  if (JSON.stringify(previousSettings?.collectionFilterVisibility || {}) !== JSON.stringify(nextSettings?.collectionFilterVisibility || {})) changes.push("collection filters");
  if (JSON.stringify(previousSettings?.sponsors || []) !== JSON.stringify(nextSettings?.sponsors || [])) changes.push("sponsors");
  if (JSON.stringify(previousSettings?.storeIcons || {}) !== JSON.stringify(nextSettings?.storeIcons || {})) changes.push("store icons");
  if (Boolean(previousSettings?.turnstileEnabled) !== Boolean(nextSettings?.turnstileEnabled)) changes.push("turnstile bot protection");

  return changes;
}

async function getOrCreateSettings() {
  let settings = await StoreSettings.findOne();
  if (!settings) {
    settings = await StoreSettings.create({});
  }
  return settings;
}

// A site background picture: a web address only (uploads go to S3), never inline image data,
// which would make every page's settings download large
// Sections over the sky: 50-100 % solid (default 82)
function normalizeSiteBackgroundOpacity(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 82;
  return Math.min(100, Math.max(50, n));
}

function normalizeSiteBackgroundImage(value) {
  const url = String(value || "").trim();
  if (!url || url.length > 2048) return "";
  return /^https?:\/\/[^\s"'()<>]+$/i.test(url) ? url : "";
}

const THEME_KEYS = new Set([
  "siteTheme",
  "siteBackground",
  "siteBackgroundImage",
  "siteBackgroundAdmin",
  "siteBackgroundOpacity",
  "customThemes",
  "heroBanners",
  "heroBannerImage",
  "heroBannerProductId",
  "festiveAnimation",
  "festiveBanner",
  "storeIcons",
  "homeSectionVisibility",
  "collectionFilterVisibility",
  "sponsors",
  "pageToursEnabled",
  "catalogue"
]);

const PRICING_KEYS = new Set([
  "businessDetails",
  "gstPercent",
  "deliveryCharge",
  "distancePricing",
  "internationalDelivery",
  "pricingMarkets",
  "internationalPricingDefaults",
  "currencyConversionRates"
]);

// Full settings (requires admin authentication with settings, theme, or products permission)
router.get("/", protect, admin, (req, res, next) => {
  const pages = Array.isArray(req.allowedPages) ? req.allowedPages : [];
  if (req.adminLevel === 1 || pages.includes("settings") || pages.includes("theme") || pages.includes("products") || pages.includes("add-products")) {
    return next();
  }
  return res.status(403).json({ message: "Access denied. Settings permission required." });
}, async (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  const settings = await getOrCreateSettings();
  const normalized = normalizeSettings(settings);
  res.json(sanitizeSettingsForResponse(normalized, req.adminLevel));
});

// Public: checkout/pricing settings (no browser cache to prevent configuration lag)
router.get("/public", async (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  const settings = await cacheAside("settings:public", TTL.SETTINGS_PUBLIC, getOrCreateSettings);
  res.json(buildPublicSettingsPayload(settings));
});

// Public: Detect user country from CDN/Edge headers silently (no browser popup needed)
router.get(["/detect-country", "/detect_country"], (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.json({ country: detectVisitorCountry(req) });
});

router.put("/", protect, admin, (req, res, next) => {
  const bodyKeys = Object.keys(req.body || {});
  const hasPricingKey = bodyKeys.some(k => PRICING_KEYS.has(k));
  if (hasPricingKey && req.adminLevel !== 1) {
    return res.status(403).json({ message: "Only super admins can change tax, delivery, and currency settings." });
  }

  const pages = Array.isArray(req.allowedPages) ? req.allowedPages : [];
  if (req.adminLevel === 1 || pages.includes("settings")) {
    return next();
  }
  if (bodyKeys.length > 0 && bodyKeys.every(k => THEME_KEYS.has(k)) && pages.includes("theme")) {
    return next();
  }
  if (canSaveProductSettings(bodyKeys, pages)) {
    return next();
  }
  return res.status(403).json({ message: "Access denied. Insufficient permissions to update settings." });
}, async (req, res) => {
  const actor = await getAdminActorSnapshot(req.user);
  const hasEnableCurrentLocation = req.body?.enableCurrentLocation !== undefined;
  const rawGst = Number(req.body?.gstPercent);
  const rawDelivery = Number(req.body?.deliveryCharge);
  const rawTheme = String(req.body?.siteTheme || "").trim().toLowerCase();
  const hasSiteTheme = Boolean(String(req.body?.siteTheme || "").trim());
  const hasCustomThemes = Array.isArray(req.body?.customThemes);
  const hasProductCategories = Array.isArray(req.body?.productCategories);
  const hasDigitalFormatTypes = Array.isArray(req.body?.digitalFormatTypes);
  const hasWarehouseLocation = Boolean(req.body?.warehouseLocation && typeof req.body.warehouseLocation === "object");
  const hasDistancePricing = Boolean(req.body?.distancePricing && typeof req.body.distancePricing === "object");
  const hasInternationalDelivery = Boolean(
    req.body?.internationalDelivery && typeof req.body.internationalDelivery === "object"
  );
  const hasPricingMarkets = Array.isArray(req.body?.pricingMarkets);
  const hasInternationalPricingDefaults = Boolean(
    req.body?.internationalPricingDefaults && typeof req.body.internationalPricingDefaults === "object"
  );
  const hasCurrencyConversionRates = Boolean(
    req.body?.currencyConversionRates && typeof req.body.currencyConversionRates === "object"
  );
  const hasHeroBannerImage = typeof req.body?.heroBannerImage === "string";
  const hasHeroBannerProductId = typeof req.body?.heroBannerProductId === "string";
  const hasHeroBanners = Array.isArray(req.body?.heroBanners);
  const hasHomeSectionVisibility = Boolean(
    req.body?.homeSectionVisibility && typeof req.body.homeSectionVisibility === "object"
  );
  const hasCollectionFilterVisibility = Boolean(
    req.body?.collectionFilterVisibility && typeof req.body.collectionFilterVisibility === "object"
  );
  const hasFestiveAnimation = Boolean(
    req.body?.festiveAnimation && typeof req.body.festiveAnimation === "object"
  );
  const hasOrderConfirmationEmail = Boolean(
    req.body?.orderConfirmationEmail && typeof req.body.orderConfirmationEmail === "object"
  );

  const gstPercent = Number.isNaN(rawGst) ? 0 : Math.min(50, Math.max(0, rawGst));
  const deliveryCharge = Number.isNaN(rawDelivery) ? 0 : Math.max(0, rawDelivery);

  const settings = await getOrCreateSettings();
  const previousSettings = normalizeSettings(settings.toObject ? settings.toObject() : settings);

  const hasBusinessDetails = Boolean(req.body?.businessDetails && typeof req.body.businessDetails === "object");
  if (hasBusinessDetails) {
    const valResult = validateBusinessDetails(req.body.businessDetails, settings.businessDetails || {});
    if (!valResult.ok) {
      return res.status(400).json({ message: valResult.message });
    }
    settings.businessDetails = valResult.data;
  }

  const nextDeliveryCharge = Number.isNaN(rawDelivery) ? Number(settings.deliveryCharge || 0) : deliveryCharge;
  const warehouseLocation = hasWarehouseLocation
    ? normalizeWarehouseLocation(req.body?.warehouseLocation)
    : normalizeWarehouseLocation(settings.warehouseLocation || {});
  const distancePricing = hasDistancePricing
    ? normalizeDistancePricing(req.body?.distancePricing, nextDeliveryCharge)
    : normalizeDistancePricing(settings.distancePricing || {}, nextDeliveryCharge);
  const internationalDelivery = hasInternationalDelivery
    ? normalizeInternationalDelivery(req.body?.internationalDelivery, nextDeliveryCharge)
    : normalizeInternationalDelivery(settings.internationalDelivery || {}, nextDeliveryCharge);
  const pricingMarkets = hasPricingMarkets
    ? normalizePricingMarkets(req.body?.pricingMarkets)
    : normalizePricingMarkets(settings.pricingMarkets || []);
  const internationalPricingDefaults = hasInternationalPricingDefaults
    ? normalizeInternationalPricingDefaults(req.body?.internationalPricingDefaults)
    : normalizeInternationalPricingDefaults(settings.internationalPricingDefaults || {});
  const currencyConversionRates = hasCurrencyConversionRates
    ? normalizeCurrencyConversionRates(req.body?.currencyConversionRates)
    : normalizeCurrencyConversionRates(settings.currencyConversionRates || {});
  const customThemes = hasCustomThemes
    ? normalizeCustomThemes(req.body?.customThemes)
    : normalizeCustomThemes(settings.customThemes || []);
  const productCategories = hasProductCategories
    ? normalizeProductCategories(req.body?.productCategories)
    : normalizeProductCategories(settings.productCategories || []);
  let digitalFormatTypes;
  if (hasDigitalFormatTypes) {
    try {
      digitalFormatTypes = normalizeDigitalFormatTypes(req.body?.digitalFormatTypes);
    } catch (err) {
      return res.status(400).json({ message: err.message });
    }
  } else {
    try {
      digitalFormatTypes = normalizeDigitalFormatTypes(settings.digitalFormatTypes || [], { autoAddBuiltIns: true });
    } catch {
      digitalFormatTypes = [...DEFAULT_DIGITAL_FORMAT_TYPES];
    }
  }
  const hasProductFormatTypes = Array.isArray(req.body?.productFormatTypes);
  let productFormatTypes = null;
  if (hasProductFormatTypes) {
    const typesRes = normalizeProductFormatTypes(req.body.productFormatTypes);
    if (typesRes.error) return res.status(400).json({ message: typesRes.error });
    productFormatTypes = typesRes.types;
  }
  const hasSponsors = Array.isArray(req.body?.sponsors);
  const sponsors = hasSponsors
    ? normalizeSponsors(req.body?.sponsors)
    : normalizeSponsors(settings.sponsors || []);

  const hasWhatsappSettings = Boolean(req.body?.whatsappSettings && typeof req.body.whatsappSettings === "object");
  if (hasWhatsappSettings) {
    const storedWa = settings.whatsappSettings || {};
    const storedMode = ["disabled", "free", "api"].includes(storedWa.mode) ? storedWa.mode : "free";
    const storedPhoneNumberId = String(storedWa.metaPhoneNumberId || "").trim();
    const storedAccessToken = String(storedWa.metaAccessToken || "").trim();
    const storedWabaId = String(storedWa.metaWabaId || "").trim();

    if (req.adminLevel !== 1) {
      const incoming = req.body.whatsappSettings;
      const isModeChanged = incoming.mode !== undefined && incoming.mode !== storedMode;
      const isPhoneIdChanged = incoming.metaPhoneNumberId !== undefined &&
        String(incoming.metaPhoneNumberId).trim() !== storedPhoneNumberId;
      const isWabaIdChanged = incoming.metaWabaId !== undefined &&
        String(incoming.metaWabaId).trim() !== storedWabaId;
      const incomingToken = incoming.metaAccessToken !== undefined ? String(incoming.metaAccessToken).trim() : undefined;
      const isTokenChanged = incoming.clearAccessToken === true || (
        incomingToken !== undefined &&
        incomingToken !== "" &&
        incomingToken !== "••••••••" &&
        incomingToken !== storedAccessToken
      );

      if (isModeChanged || isPhoneIdChanged || isWabaIdChanged || isTokenChanged) {
        return res.status(403).json({ message: "Only super admins can change WhatsApp API settings." });
      }

      settings.whatsappSettings = {
        mode: storedMode,
        phoneNumber: String(incoming.phoneNumber || storedWa.phoneNumber || "919999999999").trim(),
        welcomeMessage: String(
          incoming.welcomeMessage !== undefined
            ? incoming.welcomeMessage
            : (storedWa.welcomeMessage || "Hello! I am interested in learning more about your products on Digital Sanskrit Guru.")
        ).trim(),
        metaPhoneNumberId: storedPhoneNumberId,
        metaAccessToken: storedAccessToken,
        metaWabaId: storedWabaId,
        autoSendOrderConfirmation: incoming.autoSendOrderConfirmation !== undefined
          ? incoming.autoSendOrderConfirmation !== false
          : storedWa.autoSendOrderConfirmation !== false,
        enableOtpVerification: incoming.enableOtpVerification !== undefined
          ? incoming.enableOtpVerification !== false
          : storedWa.enableOtpVerification !== false
      };
      settings.markModified("whatsappSettings");
    } else {
      let finalToken = storedAccessToken;
      if (req.body.whatsappSettings.clearAccessToken === true) {
        finalToken = "";
      } else if (
        req.body.whatsappSettings.metaAccessToken !== undefined &&
        req.body.whatsappSettings.metaAccessToken !== null
      ) {
        const incomingToken = String(req.body.whatsappSettings.metaAccessToken).trim();
        if (incomingToken && incomingToken !== "••••••••") {
          finalToken = incomingToken;
        }
      }

      settings.whatsappSettings = {
        mode: ["disabled", "free", "api"].includes(req.body.whatsappSettings.mode)
          ? req.body.whatsappSettings.mode
          : storedMode,
        phoneNumber: String(req.body.whatsappSettings.phoneNumber || storedWa.phoneNumber || "919999999999").trim(),
        welcomeMessage: String(
          req.body.whatsappSettings.welcomeMessage !== undefined
            ? req.body.whatsappSettings.welcomeMessage
            : (storedWa.welcomeMessage || "Hello! I am interested in learning more about your products on Digital Sanskrit Guru.")
        ).trim(),
        metaPhoneNumberId: req.body.whatsappSettings.metaPhoneNumberId !== undefined
          ? String(req.body.whatsappSettings.metaPhoneNumberId).trim()
          : storedPhoneNumberId,
        metaAccessToken: finalToken,
        metaWabaId: req.body.whatsappSettings.metaWabaId !== undefined
          ? String(req.body.whatsappSettings.metaWabaId).trim()
          : storedWabaId,
        autoSendOrderConfirmation: req.body.whatsappSettings.autoSendOrderConfirmation !== false,
        enableOtpVerification: req.body.whatsappSettings.enableOtpVerification !== false
      };
      settings.markModified("whatsappSettings");
    }
  }

  const hasStoreIcons = Boolean(req.body?.storeIcons && typeof req.body.storeIcons === "object");
  if (hasStoreIcons) {
    settings.storeIcons = {
      home: String(req.body.storeIcons.home || "🏠").trim(),
      categories: String(req.body.storeIcons.categories || "📚").trim(),
      wishlist: String(req.body.storeIcons.wishlist || "❤️").trim(),
      cart: String(req.body.storeIcons.cart || "🛒").trim(),
      profile: String(req.body.storeIcons.profile || "👤").trim(),
      search: String(req.body.storeIcons.search || "🔍").trim()
    };
    settings.markModified("storeIcons");
  }
  const allowedThemeIds = new Set([
    ...StoreSettings.SITE_THEMES,
    ...customThemes.map((theme) => theme.id)
  ]);

  if (hasEnableCurrentLocation) {
    settings.enableCurrentLocation = Boolean(req.body.enableCurrentLocation);
  }
  if (typeof req.body?.pageToursEnabled === "boolean") {
    settings.pageToursEnabled = req.body.pageToursEnabled;
  }
  if (req.body?.catalogue !== undefined) {
    const result = readCatalogueInput(req.body.catalogue, settings.catalogue);
    if (result.error) return res.status(400).json({ message: result.error });
    settings.catalogue = result.catalogue;
  }

  settings.gstPercent = Number.isNaN(rawGst) ? settings.gstPercent : gstPercent;
  settings.deliveryCharge = Number.isNaN(rawDelivery) ? settings.deliveryCharge : deliveryCharge;
  settings.warehouseLocation = warehouseLocation;
  settings.distancePricing = distancePricing;
  settings.internationalDelivery = internationalDelivery;
  settings.pricingMarkets = pricingMarkets;
  settings.internationalPricingDefaults = internationalPricingDefaults;
  settings.currencyConversionRates = currencyConversionRates;
  settings.customThemes = customThemes;
  settings.productCategories = productCategories;
  settings.digitalFormatTypes = digitalFormatTypes;
  if (productFormatTypes) settings.productFormatTypes = productFormatTypes;
  settings.sponsors = sponsors;
  const nextHeroBanners = hasHeroBanners
    ? normalizeHeroBanners(req.body?.heroBanners || [])
    : normalizeHeroBanners(
        settings.heroBanners || [],
        hasHeroBannerImage ? String(req.body?.heroBannerImage || "").trim() : settings.heroBannerImage || "",
        hasHeroBannerProductId ? String(req.body?.heroBannerProductId || "").trim() : settings.heroBannerProductId || ""
      );
  settings.heroBanners = nextHeroBanners;
  settings.heroBannerImage = nextHeroBanners[0]?.image || "";
  settings.heroBannerProductId = nextHeroBanners[0]?.productId || "";
  // Each switch keeps its saved value unless this request sends it, so the Dashboard
  // (festive offers) and Marketing → Sponsors (sponsors) can save without resetting each other.
  const homeSectionSwitch = (key) =>
    hasHomeSectionVisibility && typeof req.body.homeSectionVisibility[key] === "boolean"
      ? req.body.homeSectionVisibility[key]
      : settings?.homeSectionVisibility?.[key] !== false;
  settings.homeSectionVisibility = {
    festiveOffers: homeSectionSwitch("festiveOffers"),
    sponsors: homeSectionSwitch("sponsors")
  };
  settings.collectionFilterVisibility = {
    festiveOffers: hasCollectionFilterVisibility
      ? req.body?.collectionFilterVisibility?.festiveOffers !== false
      : settings?.collectionFilterVisibility?.festiveOffers !== false
  };
  // ── Festive animation ────────────────────────────────────────────────────
  if (hasFestiveAnimation) {
    const PRESET_TYPES  = ["diwali", "holi", "christmas", "newyear", "confetti"];
    const VALID_INTENSITIES = ["subtle", "medium", "heavy"];
    const inType      = String(req.body.festiveAnimation?.type      || "").trim();
    const inIntensity = String(req.body.festiveAnimation?.intensity || "");
    const inColors    = Array.isArray(req.body.festiveAnimation?.customColors)
      ? req.body.festiveAnimation.customColors
          .map(c => String(c || "").trim())
          .filter(c => /^#[0-9A-Fa-f]{6}$/.test(c))
          .slice(0, 8)
      : (settings.festiveAnimation?.customColors || []);
    // customAnimations: accept add/remove/reorder via full array replacement
    const inCustomAnimations = Array.isArray(req.body.festiveAnimation?.customAnimations)
      ? req.body.festiveAnimation.customAnimations
          .filter(a => a?.id && a?.name && a?.sourceUrl)
          .map(a => ({
            id:         String(a.id).trim(),
            name:       String(a.name).trim(),
            sourceUrl:  String(a.sourceUrl).trim(),
            sourceType: "lottie"
          }))
          .slice(0, 20)
      : (settings.festiveAnimation?.customAnimations || []);
    // Type must be a preset OR exist in current customAnimations
    const allKnownTypes = [...PRESET_TYPES, ...inCustomAnimations.map(a => a.id)];
    settings.festiveAnimation = {
      enabled:          Boolean(req.body.festiveAnimation?.enabled),
      type:             inType && allKnownTypes.includes(inType) ? inType : (settings.festiveAnimation?.type || "diwali"),
      intensity:        VALID_INTENSITIES.includes(inIntensity) ? inIntensity : (settings.festiveAnimation?.intensity || "subtle"),
      customColors:     inColors,
      customAnimations: inCustomAnimations
    };
  }
  // ── Festive banner ──────────────────────────────────────────────────
  if (req.body?.festiveBanner && typeof req.body.festiveBanner === "object") {
    settings.festiveBanner = {
      enabled:   Boolean(req.body.festiveBanner?.enabled),
      text:      String(req.body.festiveBanner?.text      || "🎉 Festive Sale is Live!").trim(),
      bgFrom:    String(req.body.festiveBanner?.bgFrom    || "#FF6B00").trim(),
      bgTo:      String(req.body.festiveBanner?.bgTo      || "#FFD700").trim(),
      textColor: String(req.body.festiveBanner?.textColor || "#ffffff").trim(),
      linkUrl:   String(req.body.festiveBanner?.linkUrl   || "").trim(),
      linkText:  String(req.body.festiveBanner?.linkText  || "Shop Now").trim()
    };
  }
  if (hasOrderConfirmationEmail) {
    settings.orderConfirmationEmail = {
      subjectTemplate: String(req.body.orderConfirmationEmail.subjectTemplate || "Order Confirmed — {{SITE_NAME}}").trim(),
      bodyTemplate: String(req.body.orderConfirmationEmail.bodyTemplate || `<h2>Thank you for your order! 🎉</h2>
<p>Hi <strong>{{USER_NAME}}</strong>,</p>
<p>Your order has been placed successfully. We'll notify you when it ships.</p>
<p><strong>Order ID:</strong> {{ORDER_ID}}</p>
<h3>Order Details:</h3>
{{ITEMS_TABLE}}
{{SUMMARY_TABLE}}
<p><strong>Shipping to:</strong><br/>
{{SHIPPING_INFO}}
</p>`).trim(),
      headerBgColor: String(req.body.orderConfirmationEmail.headerBgColor || "#1a1a2e").trim(),
      accentColor: String(req.body.orderConfirmationEmail.accentColor || "#e94560").trim(),
      headerText: String(req.body.orderConfirmationEmail.headerText || "Digital Sanskrit Guru").trim(),
      headerSubtext: String(req.body.orderConfirmationEmail.headerSubtext || "Spreading the wisdom of Sanskrit").trim(),
      logoUrl: String(req.body.orderConfirmationEmail.logoUrl || "").trim()
    };
  }
  if (req.body?.turnstileEnabled !== undefined) {
    settings.turnstileEnabled = Boolean(req.body.turnstileEnabled);
  }
  settings.siteTheme = hasSiteTheme && allowedThemeIds.has(rawTheme)
    ? rawTheme
    : allowedThemeIds.has(settings.siteTheme)
      ? settings.siteTheme
      : DEFAULT_THEME;
  if (req.body?.siteBackground !== undefined) {
    settings.siteBackground = req.body.siteBackground === "sky" ? "sky" : "plain";
  }
  if (req.body?.siteBackgroundOpacity !== undefined) {
    settings.siteBackgroundOpacity = normalizeSiteBackgroundOpacity(req.body.siteBackgroundOpacity);
  }
  if (req.body?.siteBackgroundAdmin !== undefined) {
    settings.siteBackgroundAdmin = req.body.siteBackgroundAdmin === true;
  }
  if (req.body?.siteBackgroundImage !== undefined) {
    const raw = String(req.body.siteBackgroundImage || "").trim();
    const url = normalizeSiteBackgroundImage(raw);
    if (raw && !url) {
      return res.status(400).json({ message: "The background picture must be a web address (https://...). Upload it again." });
    }
    settings.siteBackgroundImage = url;
  }
  settings.lastUpdatedByName = actor.name;
  settings.lastUpdatedByEmail = actor.email;
  settings.lastUpdatedAt = new Date();
  await settings.save();
  const normalizedSettings = normalizeSettings(settings);
  const changedSections = summarizeSettingsChanges(previousSettings, normalizedSettings);

  await logAdminAction({
    req,
    action: "settings-updated",
    entityType: "store-settings",
    entityId: String(settings._id || ""),
    entityLabel: "Store Settings",
    summary:
      changedSections.length > 0
        ? `Updated store settings: ${changedSections.slice(0, 4).join(", ")}`
        : "Updated store settings",
    details: {
      changedSections
    }
  });

  if (productFormatTypes && changedSections.includes("product types")) {
    try {
      const { syncFormatTypeTax } = require("../services/formatTypeSync");
      await syncFormatTypeTax(normalizedSettings.productFormatTypes);
    } catch (err) {
      console.error("[Settings] Product type tax sync failed:", err.message);
    }
  }

  res.json(sanitizeSettingsForResponse(normalizedSettings, req.adminLevel));
  // Settings change may affect pricing/home data — flush all relevant caches
  invalidateProductCache();
});

router.normalizeSettings = normalizeSettings;

module.exports = router;
module.exports.normalizeCatalogue = normalizeCatalogue;
module.exports.readCatalogueInput = readCatalogueInput;
