const express = require("express");
const { freshPublicRead } = require("../utils/publicCatalogueRead");
const mongoose = require("mongoose");
const Product = require("../models/Product");
const Order = require("../models/Order");
const StoreSettings = require("../models/StoreSettings");
const User = require("../models/User");
const Review = require("../models/Review");
const protect = require("../middleware/authMiddleware");
const admin = require("../middleware/adminMiddleware");
const { requireAdminPage } = require("../middleware/adminMiddleware");
const { getProductPriceDetails } = require("../utils/productPricing");
const { getAdminActorSnapshot, logAdminAction } = require("../utils/adminAudit");
const { appCache, TTL, invalidateProductCache, invalidateKeys, cacheAside, cacheStaleWhileRevalidate, setBounded } = require("../utils/cache");
const { productListQuery } = require("../utils/productListQuery");
const { normalizeMrpInput, mrpBelowPriceError } = require("../utils/productMrp");
const { honeypotMiddleware, reviewRateLimiter, bulkEnquiryLimiter } = require("../utils/spamFilter");
const { PUBLIC_PRODUCT_EXCLUDE, toPublicProduct } = require("../utils/productProjection");
const { validateExternalDelivery } = require("../utils/digitalDelivery");
const { parseBundleId } = require("../utils/edmingleClient");
const { normalizeProductTax } = require("../utils/productTax");
const { normalizeSku } = require("../utils/productSku");
const { normalizeSlug } = require("../utils/productSlug");
const { categoryKey, isComboCategory } = require("../utils/categoryKey");
const {
  normalizeOptionsInput,
  validateOptionTargets,
  pickPricingFromOptions,
  computeOptionsStock,
  summarizeOptionsForPublic
} = require("../utils/productOptions");
const { normalizeFormatNotes } = require("../utils/formatNotes");
const { resolveProductFormatTypes, findType, effectiveFormatTax } = require("../utils/productFormatTypes");
const { suggestFormatGroups, normalizeGroupApproval, isGroupable } = require("../utils/formatGrouping");

async function loadProductFormatTypes() {
  const settings = await StoreSettings.findOne().select("productFormatTypes").lean();
  return resolveProductFormatTypes(settings?.productFormatTypes || []);
}
const rateLimit = require("express-rate-limit");
const { perWorker } = require("../utils/workerCount");
const { createPresignedUpload, getMediaConfig } = require("../utils/mediaPresign");
const { MAX_REVIEW_PHOTOS, normalizeReviewPhotos, hasBoughtProduct } = require("../utils/reviewPhotos");
const {
  normalizeBundleFormatsInput,
  normalizeItemFormats,
  applyFormatsToItems,
  buildFormatChildFields,
  buildSingleFormatChildFields,
  FORMAT_OWN_CONTENT_FIELDS,
  OWN_CONTENT_PATHS,
  ownContentDiff,
  withoutOwnContent
} = require("../utils/bundleFormats");

const router = express.Router();

// 25mb JSON body — only for admin product write routes (images can be large URLs)
const largeJson = express.json({ limit: "25mb" });

const getItemProductId = (item) => {
  if (!item) return "";
  if (item.product) return String(item.product);
  if (item._id) return String(item._id);
  if (item.id) return String(item.id);
  return "";
};

const normalizeImages = (rawImages, fallbackImage = "") => {
  const list = Array.isArray(rawImages)
    ? rawImages
    : String(rawImages || "")
        .split(/\r?\n/)
        .map((image) => image.trim())
        .filter(Boolean);

  if (list.length > 0) {
    return list;
  }

  const normalizedFallback = String(fallbackImage || "").trim();
  return normalizedFallback ? [normalizedFallback] : [];
};

const normalizeAboutProduct = (rawAboutProduct = []) => {
  if (Array.isArray(rawAboutProduct)) {
    return rawAboutProduct.map((item) => String(item || "").trim()).filter(Boolean);
  }

  return String(rawAboutProduct || "")
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean);
};

const normalizeTrailerVideoUrl = (value) => String(value || "").trim();

const isBundleProduct = (product) =>
  String(product?.productType || "single") === "bundle" ||
  (Array.isArray(product?.bundleItems) && product.bundleItems.length > 0);

const isFestiveOfferProduct = (product) =>
  product?.discountType === "festive" ||
  (product?.festiveOffer === true && (!product?.discountType || product?.discountType === "festive"));

const normalizeDiscountType = (val, isFestiveOffer) => {
  const t = String(val || "").trim().toLowerCase();
  if (["festive", "new_launch", "weekly", "monthly", "combo"].includes(t)) return t;
  if (isFestiveOffer) return "festive";
  return "none";
};

const normalizeFestiveDiscountPercent = (value) => {
  const parsed = Number(value);
  if (Number.isNaN(parsed)) return 0;
  return Math.min(95, Math.max(0, Math.round(parsed)));
};

class BundleValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "BundleValidationError";
    this.status = 400;
    this.statusCode = 400;
  }
}

const normalizeBundleItems = (rawBundleItems = []) => {
  if (!Array.isArray(rawBundleItems)) {
    return [];
  }

  const seen = new Set();

  return rawBundleItems.reduce((acc, item) => {
    const customName = String(item?.name || "").trim();
    const rawProductId = String(item?.product?._id || item?.product || item?.productId || item?._id || "").trim();
    const isValidObjectId = mongoose.Types.ObjectId.isValid(rawProductId);

    // Automatically recognize custom item if explicitly selected, if item.name is present, or if no valid catalog ObjectId
    const isCustom = item?.itemType === "custom" || (Boolean(customName) && !isValidObjectId) || !rawProductId;

    if (isCustom) {
      if (!customName) return acc;

      const isDigital = item?.isDigital === true;
      const idObj = item?._id && mongoose.Types.ObjectId.isValid(String(item._id)) ? { _id: item._id } : {};

      if (!isDigital) {
        acc.push({
          ...idObj,
          itemType: "custom",
          product: null,
          name: customName,
          image: String(item?.image || "").trim(),
          description: String(item?.description || "").trim(),
          price: Math.max(0, Number(item?.price || 0)),
          isDigital: false,
          digitalType: "",
          digitalDelivery: "onsite",
          externalAccessLink: "",
          externalAccessLabel: "",
          externalAccessManual: false,
          webReaderLink: "",
          kindleLink: "",
          weight: Math.max(0, Number(item?.weight) || 0),
          length: Math.max(0, Number(item?.length) || 0),
          width: Math.max(0, Number(item?.width) || 0),
          height: Math.max(0, Number(item?.height) || 0),
          quantity: Math.max(1, Number(item?.quantity || 1)),
          formats: normalizeItemFormats(item?.formats)
        });
        return acc;
      }

      // isDigital is true
      const rawDelivery = item?.digitalDelivery;
      const rawExtLink = item?.externalAccessLink;
      const rawExtLabel = item?.externalAccessLabel;
      const rawExtManual = item?.externalAccessManual;

      const deliveryValidation = validateExternalDelivery({
        isDigital: true,
        productType: "single",
        digitalDelivery: rawDelivery,
        externalAccessLink: rawExtLink,
        externalAccessLabel: rawExtLabel,
        externalAccessManual: rawExtManual
      });

      if (!deliveryValidation.isValid) {
        throw new BundleValidationError(`Custom item "${customName}": ${deliveryValidation.error}`);
      }

      const isExternal = deliveryValidation.digitalDelivery === "external";
      const digitalType = String(item?.digitalType || "").trim().slice(0, 40);

      acc.push({
        ...idObj,
        itemType: "custom",
        product: null,
        name: customName,
        image: String(item?.image || "").trim(),
        description: String(item?.description || "").trim(),
        price: Math.max(0, Number(item?.price || 0)),
        isDigital: true,
        digitalType,
        digitalDelivery: isExternal ? "external" : "onsite",
        externalAccessLink: isExternal ? deliveryValidation.externalAccessLink : "",
        externalAccessLabel: isExternal ? deliveryValidation.externalAccessLabel : "",
        externalAccessManual: isExternal ? deliveryValidation.externalAccessManual === true : false,
        webReaderLink: isExternal ? "" : String(item?.webReaderLink || "").trim(),
        kindleLink: isExternal ? "" : String(item?.kindleLink || "").trim(),
        weight: 0,
        length: 0,
        width: 0,
        height: 0,
        quantity: Math.max(1, Number(item?.quantity || 1)),
        formats: normalizeItemFormats(item?.formats)
      });
      return acc;
    }

    if (seen.has(rawProductId)) {
      return acc;
    }

    seen.add(rawProductId);
    acc.push({
      itemType: "existing",
      product: rawProductId,
      name: customName,
      image: String(item?.image || "").trim(),
      price: Math.max(0, Number(item?.price || 0)),
      isDigital: item?.isDigital === true,
      quantity: Math.max(1, Number(item?.quantity || 1)),
      formats: normalizeItemFormats(item?.formats)
    });
    return acc;
  }, []);
};

const normalizeRelatedProducts = (rawRelatedProducts = [], currentProductId = "") => {
  if (!Array.isArray(rawRelatedProducts)) {
    return [];
  }

  const currentId = String(currentProductId || "").trim();
  const seen = new Set();

  return rawRelatedProducts.reduce((acc, item) => {
    const productId = String(item?.product || item?.productId || item?._id || item?.id || item || "").trim();
    if (!productId || productId === currentId || seen.has(productId)) {
      return acc;
    }

    seen.add(productId);
    acc.push(productId);
    return acc;
  }, []);
};

const normalizeProductPrice = (value, fallback = 0) => {
  const parsed = Number(value);
  if (Number.isNaN(parsed)) {
    return Math.max(0, Number(fallback) || 0);
  }
  return Math.max(0, parsed);
};

const hasNumericInput = (value) =>
  value !== null && value !== undefined && String(value).trim() !== "";

const normalizeNonNegativeNumber = (v, fb = 0) =>
  !hasNumericInput(v) ? fb : (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : fb);

const normalizeRelatedProductIds = async (raw, currentId = "") => {
  const ids = normalizeRelatedProducts(raw, currentId).filter((id) => mongoose.Types.ObjectId.isValid(id));
  if (!ids.length) return [];
  const found = new Set(
    (await Product.find({ _id: { $in: ids }, isDeleted: { $ne: true } }).select("_id").lean()).map((p) => String(p._id))
  );
  return ids.filter((id) => found.has(id));
};

const normalizeInternationalPrice = (value, fallback = null) => {
  if (value === null || value === undefined || String(value).trim() === "") {
    return fallback;
  }

  const parsed = Number(value);
  if (Number.isNaN(parsed)) {
    return fallback;
  }

  return Math.max(0, parsed);
};

const normalizeInternationalCountryPrices = (rawItems = []) => {
  if (!Array.isArray(rawItems)) {
    return [];
  }

  const seen = new Set();

  return rawItems.reduce((acc, item) => {
    const country = String(item?.country || "").trim();
    const price = hasNumericInput(item?.price) ? Number(item.price) : Number.NaN;
    const key = country.toLowerCase();

    if (!country || seen.has(key) || Number.isNaN(price) || price < 0) {
      return acc;
    }

    seen.add(key);
    acc.push({
      country,
      price: Math.max(0, price)
    });
    return acc;
  }, []);
};

const normalizeDateValue = (value) => {
  if (value === null || value === undefined || String(value).trim() === "") {
    return null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const normalizeMarketPrices = (rawItems = []) => {
  if (!Array.isArray(rawItems)) {
    return [];
  }

  const seen = new Set();

  return rawItems.reduce((acc, item) => {
    const market = String(item?.market || "").trim();
    const regularPrice = hasNumericInput(item?.regularPrice) ? Number(item.regularPrice) : Number.NaN;
    const salePrice =
      !hasNumericInput(item?.salePrice)
        ? null
        : Number(item.salePrice);
    const key = market.toLowerCase();

    if (!market || seen.has(key) || Number.isNaN(regularPrice) || regularPrice < 0) {
      return acc;
    }

    seen.add(key);
    acc.push({
      market,
      regularPrice: Math.max(0, regularPrice),
      salePrice: salePrice === null || Number.isNaN(salePrice) || salePrice < 0 ? null : Math.max(0, salePrice),
      startDate: normalizeDateValue(item?.startDate),
      endDate: normalizeDateValue(item?.endDate)
    });
    return acc;
  }, []);
};

// "Also show in" categories: trimmed, one of each, not the product's own category, at most 10
function normalizeExtraCategories(value, ownCategory = "") {
  const own = String(ownCategory || "").trim().toLowerCase();
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(value) ? value : []) {
    const label = String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
    const key = label.toLowerCase();
    if (!label || key === "general" || key === own || seen.has(key)) continue;
    seen.add(key);
    out.push(label);
    if (out.length >= 10) break;
  }
  return out;
}

/**
 * Adds optionCategories to each product with grouped formats: the categories of the
 * products linked to it as formats, which are hidden from the shop themselves.
 */
async function attachOptionCategories(products) {
  const idsByProduct = new Map();
  for (const product of products) {
    if (product?.hasOptions !== true || !Array.isArray(product.options)) continue;
    const ids = product.options.map((o) => String(o?.product?._id || o?.product || "")).filter(Boolean);
    if (ids.length > 0) idsByProduct.set(product, ids);
  }
  if (idsByProduct.size === 0) return products;
  const allIds = [...new Set([...idsByProduct.values()].flat())];
  const linked = await Product.find({ _id: { $in: allIds }, isDeleted: { $ne: true } }).select("category").lean();
  const categoryById = new Map(linked.map((d) => [String(d._id), String(d.category || "").trim()]));
  for (const [product, ids] of idsByProduct) {
    const own = categoryKey(getCategoryLabel(product));
    const extra = [
      ...new Set(ids.map((id) => categoryById.get(id)).filter((c) => c && c.toLowerCase() !== "general" && categoryKey(c) !== own))
    ];
    if (extra.length > 0) product.optionCategories = extra;
  }
  return products;
}

/**
 * Cards for products linked to another product as formats, keyed by their own category
 * (only categories other than the main product's). In that category the collection shows
 * the format itself, e.g. the bulk purchase, not the main product: its page opens the main
 * product with that format chosen.
 */
async function loadFormatCards(products) {
  const cards = new Map();
  const ownByChild = new Map();
  for (const product of products) {
    if (!Array.isArray(product?.optionCategories) || product.optionCategories.length === 0) continue;
    const own = categoryKey(getCategoryLabel(product));
    for (const o of Array.isArray(product.options) ? product.options : []) {
      const childId = String(o?.product?._id || o?.product || "");
      if (childId) ownByChild.set(childId, own);
    }
  }
  if (ownByChild.size === 0) return cards;
  const children = await Product.find({ _id: { $in: [...ownByChild.keys()] }, isDeleted: { $ne: true } })
    .select(PUBLIC_PRODUCT_EXCLUDE)
    .populate("bundleItems.product", "name slug image price internationalPrice internationalCountryPrices marketPrices category isDigital digitalType digitalDelivery externalAccessManual")
    .lean();
  for (const child of children) {
    const category = String(child.category || "").trim();
    const key = categoryKey(category);
    if (!category || category.toLowerCase() === "general" || key === ownByChild.get(String(child._id))) continue;
    if (!cards.has(key)) cards.set(key, []);
    cards.get(key).push(toPublicProduct(child));
  }
  return cards;
}

const getCategoryLabel = (product) => {
  const raw = String(product?.category || "").trim();

  if (raw && raw.toLowerCase() !== "general") {
    return raw;
  }

  const name = String(product?.name || "").toLowerCase();
  if (name.includes("gita")) return "Gita";
  if (name.includes("grammar")) return "Grammar";
  if (name.includes("vedanta")) return "Vedanta";
  if (name.includes("chant")) return "Chanting";
  return "General";
};

const getAverageRating = (product) => {
  const reviews = Array.isArray(product?.reviews) ? product.reviews : [];
  if (reviews.length === 0) return Number(product?.rating || 0);

  return reviews.reduce((sum, review) => sum + Number(review?.rating || 0), 0) / reviews.length;
};

const HOME_PRODUCT_SELECT =
  "_id name slug image images category price internationalPrice internationalCountryPrices marketPrices stock " +
  "discountType festiveOffer festiveDiscountPercent productType bundleItems rating reviews reviewsCount createdAt relatedProducts";

const HOME_BUNDLE_PRODUCT_SELECT =
  "name slug image price internationalPrice internationalCountryPrices marketPrices category stock isDigital digitalType digitalDelivery externalAccessManual";

const sortByNewest = (a, b) =>
  new Date(b?.createdAt || 0).getTime() - new Date(a?.createdAt || 0).getTime();

const getHomePricingConfig = (settings = {}) => ({
  pricingMarkets: settings?.pricingMarkets || [],
  internationalPricingDefaults: settings?.internationalPricingDefaults || {},
  currencyConversionRates: settings?.currencyConversionRates || {}
});

const buildHomePayload = (products = [], settings = {}) => {
  const pricingConfig = getHomePricingConfig(settings);
  const topRatedProducts = [...products].sort((a, b) => getAverageRating(b) - getAverageRating(a)).slice(0, 8);
  const newArrivals = [...products].sort(sortByNewest).slice(0, 4);
  const budgetPicks = [...products]
    .sort(
      (a, b) =>
        Number(getProductPriceDetails(a, null, pricingConfig).price || 0) -
        Number(getProductPriceDetails(b, null, pricingConfig).price || 0)
    )
    .slice(0, 4);
  const bundleProducts = products
    .filter((product) => isBundleProduct(product))
    .slice(0, 8);
  const festiveOfferProducts = products
    .filter((product) => isFestiveOfferProduct(product))
    .slice(0, 8);
  const catalogPreviewProducts = products.slice(0, 8);
  const showSponsorsSection = settings?.homeSectionVisibility?.sponsors !== false;

  return {
    heroBanners: Array.isArray(settings?.heroBanners) ? settings.heroBanners : [],
    showFestiveOffersSection: settings?.homeSectionVisibility?.festiveOffers !== false,
    pricingConfig,
    topRatedProducts,
    newArrivals,
    budgetPicks,
    bundleProducts,
    festiveOfferProducts,
    catalogPreviewProducts,
    showSponsorsSection,
    sponsors: showSponsorsSection && Array.isArray(settings?.sponsors) ? settings.sponsors : []
  };
};

const getProductAuditFields = (product = {}) => ({
  name: String(product?.name || "").trim(),
  price: Number(product?.price || 0),
  internationalPrice:
    product?.internationalPrice === null || product?.internationalPrice === undefined
      ? null
      : Number(product.internationalPrice),
  internationalCountryPrices: Array.isArray(product?.internationalCountryPrices) ? product.internationalCountryPrices : [],
  marketPrices: Array.isArray(product?.marketPrices) ? product.marketPrices : [],
  stock: Number(product?.stock || 0),
  category: String(product?.category || "").trim(),
  festiveOffer: product?.festiveOffer === true,
  festiveDiscountPercent: Number(product?.festiveDiscountPercent || 0),
  productType: String(product?.productType || "single").trim(),
  bundleItems: Array.isArray(product?.bundleItems) ? product.bundleItems : [],
  relatedProducts: Array.isArray(product?.relatedProducts) ? product.relatedProducts : [],
  image: String(product?.image || "").trim(),
  images: Array.isArray(product?.images) ? product.images : [],
  trailerVideoUrl: String(product?.trailerVideoUrl || "").trim(),
  isDigital: product?.isDigital === true,
  skipOwnershipRules: product?.skipOwnershipRules === true,
  hsnSac: String(product?.hsnSac || "").trim(),
  gstRate: product?.gstRate === null || product?.gstRate === undefined ? null : Number(product.gstRate),
  sku: String(product?.sku || "").trim(),
  digitalType: String(product?.digitalType || "").trim(),
  webReaderLink: String(product?.webReaderLink || "").trim(),
  kindleLink: String(product?.kindleLink || "").trim(),
  kindleAsin: String(product?.kindleAsin || "").trim(),
  digitalInstructions: String(product?.digitalInstructions || "").trim(),
  courseLink: String(product?.courseLink || "").trim(),
  digitalDelivery: String(product?.digitalDelivery || "onsite").trim(),
  externalAccessLink: String(product?.externalAccessLink || "").trim(),
  externalAccessLabel: String(product?.externalAccessLabel || "").trim(),
  externalAccessManual: product?.externalAccessManual === true
});

const summarizeProductChanges = (before = {}, after = {}) => {
  const changes = [];
  if (String(before.name || "") !== String(after.name || "")) changes.push("name");
  if (Number(before.price || 0) !== Number(after.price || 0)) changes.push("price");
  if (Number(before.internationalPrice ?? -1) !== Number(after.internationalPrice ?? -1)) changes.push("international price");
  if (JSON.stringify(before.internationalCountryPrices || []) !== JSON.stringify(after.internationalCountryPrices || [])) changes.push("country prices");
  if (JSON.stringify(before.marketPrices || []) !== JSON.stringify(after.marketPrices || [])) changes.push("market prices");
  if (Number(before.stock || 0) !== Number(after.stock || 0)) changes.push("stock");
  if (String(before.category || "") !== String(after.category || "")) changes.push("category");
  if (Boolean(before.festiveOffer) !== Boolean(after.festiveOffer)) changes.push("festive offer");
  if (Number(before.festiveDiscountPercent || 0) !== Number(after.festiveDiscountPercent || 0)) changes.push("festive discount");
  if (String(before.productType || "") !== String(after.productType || "")) changes.push("product type");
  if (JSON.stringify(before.bundleItems || []) !== JSON.stringify(after.bundleItems || [])) changes.push("bundle items");
  if (JSON.stringify(before.relatedProducts || []) !== JSON.stringify(after.relatedProducts || [])) changes.push("related products");
  if (String(before.image || "") !== String(after.image || "")) changes.push("primary image");
  if (JSON.stringify(before.images || []) !== JSON.stringify(after.images || [])) changes.push("gallery");
  if (String(before.trailerVideoUrl || "") !== String(after.trailerVideoUrl || "")) changes.push("trailer video");
  if (Boolean(before.isDigital) !== Boolean(after.isDigital)) changes.push("digital item status");
  if (Boolean(before.skipOwnershipRules) !== Boolean(after.skipOwnershipRules)) changes.push("ownership rules exemption");
  if (String(before.hsnSac || "") !== String(after.hsnSac || "")) changes.push("HSN/SAC code");
  if ((before.gstRate ?? null) !== (after.gstRate ?? null)) changes.push("GST rate");
  if (String(before.sku || "") !== String(after.sku || "")) changes.push("SKU");
  if (String(before.kindleLink || "") !== String(after.kindleLink || "")) changes.push("kindle link");
  if (String(before.webReaderLink || "") !== String(after.webReaderLink || "")) changes.push("web reader link");
  if (String(before.courseLink || "") !== String(after.courseLink || "")) changes.push("SFH course link");
  if (
    String(before.digitalDelivery || "onsite") !== String(after.digitalDelivery || "onsite") ||
    String(before.externalAccessLink || "") !== String(after.externalAccessLink || "") ||
    String(before.externalAccessLabel || "") !== String(after.externalAccessLabel || "")
  ) {
    changes.push("digital delivery");
  }
  if (Boolean(before.externalAccessManual) !== Boolean(after.externalAccessManual)) {
    changes.push("admin grants access");
  }
  return changes;
};

const OPTION_TARGET_SELECT =
  "price internationalPrice internationalCountryPrices marketPrices isDeleted hasOptions isDigital stock productType";

async function resolveOptionsPayload(body = {}, existingProduct = null) {
  const selfId = existingProduct ? String(existingProduct._id || "") : "";
  const isUpdate = Boolean(existingProduct);

  let optionParent = existingProduct ? existingProduct.optionParent ?? null : null;
  if (body.optionParent !== undefined) {
    if (body.optionParent === null || String(body.optionParent).trim() === "") {
      optionParent = null;
    } else {
      const rawParent = String(body.optionParent?._id ?? body.optionParent).trim();
      if (!mongoose.Types.ObjectId.isValid(rawParent)) {
        return { error: "Invalid option parent." };
      }
      optionParent = rawParent;
    }
  }

  const hideFromListings =
    body.hideFromListings !== undefined
      ? body.hideFromListings === true
      : existingProduct
        ? existingProduct.hideFromListings === true
        : false;

  if (isUpdate && body.hasOptions === undefined) {
    if (existingProduct.hasOptions === true) {
      const storedOpts = Array.isArray(existingProduct.options) ? existingProduct.options : [];
      const ids = storedOpts.map((o) => String(o?.product?._id ?? o?.product ?? "")).filter(Boolean);
      const targetDocs = ids.length
        ? await Product.find({ _id: { $in: ids } }).select(OPTION_TARGET_SELECT).lean()
        : [];
      const byId = new Map(targetDocs.map((d) => [String(d._id), d]));
      const orderedTargets = ids.map((id) => byId.get(id)).filter(Boolean);
      const pricing = pickPricingFromOptions(orderedTargets);
      const stock = computeOptionsStock(orderedTargets);
      return {
        error: "",
        hasOptions: true,
        options: storedOpts,
        hideFromListings,
        optionParent,
        pricing,
        stock
      };
    }
    return {
      error: "",
      hasOptions: false,
      options: [],
      hideFromListings,
      optionParent,
      pricing: null,
      stock: null
    };
  }

  const hasOptions = body.hasOptions === true;
  if (!hasOptions) {
    return {
      error: "",
      hasOptions: false,
      options: [],
      hideFromListings,
      optionParent,
      pricing: null,
      stock: null
    };
  }

  const norm = normalizeOptionsInput(body.options, selfId);
  if (norm.error) {
    return { error: norm.error };
  }

  const ids = norm.options.map((o) => o.product);
  const targetDocs = await Product.find({ _id: { $in: ids } }).select(OPTION_TARGET_SELECT).lean();
  const check = validateOptionTargets(norm.options, targetDocs);
  if (!check.ok) {
    return { error: check.error };
  }

  if (isUpdate && selfId) {
    const usedAsOption = await Product.exists({
      "options.product": selfId,
      _id: { $ne: selfId },
      hasOptions: true,
      isDeleted: { $ne: true }
    });
    if (usedAsOption) {
      return { error: "This product is used as an option of another product and cannot have options itself." };
    }
  }

  const byId = new Map(targetDocs.map((d) => [String(d._id), d]));
  const orderedTargets = ids.map((id) => byId.get(id)).filter(Boolean);
  const pricing = pickPricingFromOptions(orderedTargets);
  const stock = computeOptionsStock(orderedTargets);

  return {
    error: "",
    hasOptions: true,
    options: norm.options,
    hideFromListings,
    optionParent,
    pricing,
    stock
  };
}

// A product sold in formats shows its own reviews and those written on its formats
// (for example the reviews a book's web version had before it was grouped under the book).
function reviewScopeIds(product) {
  const ids = [String(product?._id || "")];
  if (product?.hasOptions === true && Array.isArray(product.options)) {
    for (const o of product.options) ids.push(String(o?.product?._id ?? o?.product ?? ""));
  }
  return [...new Set(ids.filter((id) => mongoose.Types.ObjectId.isValid(id)))].map((id) => new mongoose.Types.ObjectId(id));
}

async function combinedReviewStats(ids) {
  const stats = await Review.aggregate([
    { $match: { product: { $in: ids } } },
    { $group: { _id: null, avgRating: { $avg: "$rating" }, count: { $sum: 1 } } }
  ]);
  return stats[0] ? { rating: Math.round(stats[0].avgRating * 10) / 10, count: stats[0].count } : { rating: 0, count: 0 };
}

async function syncSingleOptionParent(parent) {
  const opts = Array.isArray(parent?.options) ? parent.options : [];
  const ids = opts.map((o) => String(o?.product?._id ?? o?.product ?? "")).filter(Boolean);
  const targetDocs = ids.length
    ? await Product.find({ _id: { $in: ids } }).select(OPTION_TARGET_SELECT).lean()
    : [];
  const byId = new Map(targetDocs.map((d) => [String(d._id), d]));
  const orderedTargets = ids.map((id) => byId.get(id)).filter(Boolean);
  const pricing = pickPricingFromOptions(orderedTargets);
  const stock = computeOptionsStock(orderedTargets);

  const update = pricing
    ? {
        price: pricing.price,
        internationalPrice: pricing.internationalPrice,
        internationalCountryPrices: pricing.internationalCountryPrices,
        marketPrices: pricing.marketPrices,
        stock
      }
    : { stock: 0 };

  // Rating shown on the shop card: all reviews of the product and its formats
  // (skipped without a database connection, e.g. in unit tests; a failure never blocks the price sync)
  if (mongoose.connection.readyState === 1) {
    try {
      const reviews = await combinedReviewStats(reviewScopeIds({ _id: parent._id, hasOptions: true, options: opts }));
      if (reviews.count > 0) {
        update.rating = reviews.rating;
        update.reviewsCount = reviews.count;
      }
    } catch (err) {
      console.error("Failed to combine format reviews:", err.message);
    }
  }

  await Product.updateOne({ _id: parent._id }, { $set: update });
}

async function syncOptionParents(productId) {
  try {
    if (!productId || !mongoose.Types.ObjectId.isValid(String(productId))) return;
    const parents = await Product.find({
      hasOptions: true,
      "options.product": productId,
      isDeleted: { $ne: true }
    })
      .select("_id options")
      .lean();

    if (!Array.isArray(parents) || parents.length === 0) return;

    for (const parent of parents) {
      await syncSingleOptionParent(parent);
    }

    invalidateProductCache();
  } catch (err) {
    console.error("Failed to sync option parents:", err);
  }
}

async function syncAllOptionParents() {
  try {
    const parents = await Product.find({
      hasOptions: true,
      isDeleted: { $ne: true }
    })
      .select("_id options")
      .lean();

    if (!Array.isArray(parents) || parents.length === 0) return;

    for (const parent of parents) {
      await syncSingleOptionParent(parent);
    }

    invalidateProductCache();
  } catch (err) {
    console.error("Failed to sync all option parents:", err);
  }
}

// ── Combo formats ("USB", "Web Version", …) ─────────────────────────────────
// The admin tags each combo item with the formats it belongs to. For every format the server keeps a
// hidden child combo with just those items (see utils/bundleFormats.js), and the combo itself becomes
// a product with options pointing at the children, so the existing "Choose format" page, cart,
// checkout, stock and digital access are reused unchanged.

/**
 * Check the formats sent with a save. Returns { formats, items, error }.
 * formats is undefined when the request did not send bundleFormats (formats are then left as they are).
 */
function resolveBundleFormatsForSave(rawFormats, productType, items) {
  if (rawFormats === undefined) return { formats: undefined, items, error: "" };
  if (productType === "single") {
    // A single product's formats (e.g. Print, Web Version) have no items, but each needs a price.
    const norm = normalizeBundleFormatsInput(rawFormats);
    if (norm.error) return { formats: undefined, items, error: norm.error };
    const unpriced = norm.formats.find((f) => f.price === null);
    if (unpriced) return { formats: undefined, items, error: `Format "${unpriced.label}": enter a price.` };
    const untyped = norm.formats.find((f) => !f.type);
    if (untyped) return { formats: undefined, items, error: `Format "${untyped.label}": choose Physical or Digital.` };
    return { formats: norm.formats, items, error: "" };
  }
  if (productType !== "bundle") return { formats: [], items, error: "" };
  const norm = normalizeBundleFormatsInput(rawFormats);
  if (norm.error) return { formats: undefined, items, error: norm.error };
  const plainItems = (Array.isArray(items) ? items : []).map((item) =>
    item && typeof item.toObject === "function" ? item.toObject() : item
  );
  const applied = applyFormatsToItems(norm.formats, plainItems);
  if (applied.error) return { formats: undefined, items, error: applied.error };
  return { formats: norm.formats, items: applied.items, error: "" };
}

/**
 * Create / update / hide the hidden child product of each format and point the combo at them.
 * `parent` is the saved combo document. Returns the refreshed combo (lean).
 */
async function reconcileBundleFormats(parent, formats, actor = {}) {
  const parentId = parent._id;
  const items = Array.isArray(parent.bundleItems) ? parent.bundleItems.map((i) => (i?.toObject ? i.toObject() : i)) : [];

  const linkedIds = [...new Set(items.map((i) => String(i?.product?._id || i?.product || "")).filter(Boolean))];
  const linked = linkedIds.length
    ? await Product.find({ _id: { $in: linkedIds } }).select("name image price isDigital").lean()
    : [];
  const priceById = new Map(linked.map((p) => [String(p._id), Number(p.price || 0)]));
  const digitalById = new Map(linked.map((p) => [String(p._id), p.isDigital === true]));
  const linkedById = new Map(linked.map((p) => [String(p._id), { name: p.name || "", image: p.image || "" }]));

  const existingChildren = await Product.find({ optionParent: parentId, bundleFormatKey: { $nin: ["", null] } });
  const childByKey = new Map(existingChildren.map((c) => [c.bundleFormatKey, c]));
  const parentPlain = parent.toObject ? parent.toObject() : parent;
  const stamp = { lastUpdatedByName: actor.name || "", lastUpdatedByEmail: actor.email || "", lastUpdatedAt: new Date() };

  const savedChildren = [];
  for (const format of formats) {
    // Physical formats are shipped; otherwise digital or not follows the format's own items.
    const fields = buildFormatChildFields(parentPlain, format, items, priceById, digitalById, linkedById);

    let child = childByKey.get(format.key);
    if (child) {
      child.set({ ...fields, ...stamp, deletedBy: { name: "", email: "" } });
      child = await child.save();
    } else {
      child = await Product.create({ ...fields, stock: fields.stock ?? 0, ...stamp });
    }
    savedChildren.push({ format, child });
  }

  const keep = new Set(formats.map((f) => f.key));
  for (const child of existingChildren) {
    if (!keep.has(child.bundleFormatKey) && child.isDeleted !== true) {
      child.isDeleted = true;
      child.deletedAt = new Date();
      child.deletedBy = { name: actor.name || "", email: actor.email || "" };
      await child.save();
    }
  }

  const update = {
    bundleFormats: savedChildren.map(({ format, child }) => ({
      key: format.key,
      label: format.label,
      type: format.type || "",
      price: format.price,
      weight: Number(format.weight) || 0,
      length: Number(format.length) || 0,
      width: Number(format.width) || 0,
      height: Number(format.height) || 0,
      product: child._id
    }))
  };
  if (savedChildren.length > 0) {
    const childDocs = savedChildren.map(({ child }) => child.toObject());
    update.hasOptions = true;
    update.options = savedChildren.map(({ format, child }) => ({ product: child._id, label: format.label }));
    const pricing = pickPricingFromOptions(childDocs);
    if (pricing) {
      update.price = pricing.price;
      update.internationalPrice = pricing.internationalPrice;
      update.internationalCountryPrices = pricing.internationalCountryPrices;
      update.marketPrices = pricing.marketPrices;
    }
    update.stock = computeOptionsStock(childDocs);
  } else if (Array.isArray(parentPlain.bundleFormats) && parentPlain.bundleFormats.length > 0) {
    // All formats removed: the combo is sold as one set again.
    update.hasOptions = false;
    update.options = [];
  }

  await Product.updateOne({ _id: parentId }, { $set: update });
  return Product.findById(parentId).lean();
}

/** Hide (or bring back) a combo's format products together with the combo. */
async function setFormatChildrenDeleted(parent, deleted, actor = {}) {
  const keys = (Array.isArray(parent?.bundleFormats) ? parent.bundleFormats : []).map((f) => f.key).filter(Boolean);
  if (keys.length === 0) return;
  await Product.updateMany(
    { optionParent: parent._id, bundleFormatKey: { $in: keys } },
    deleted
      ? { $set: { isDeleted: true, deletedAt: new Date(), deletedBy: { name: actor.name || "", email: actor.email || "" } } }
      : { $set: { isDeleted: false, deletedAt: null, deletedBy: { name: "", email: "" } } }
  );
}

// ── Formats of a single product ──────────────────────────────────────────────

// A single product with a Digital format may give access on another website even when the
// product as a whole is not digital (e.g. Print + Web Version): its digital formats use it.
const hasDigitalSingleFormat = (productType, formats) =>
  productType === "single" && Array.isArray(formats) && formats.some((f) => f?.type === "digital");

// A single product (e.g. a book) can be sold in formats. Each format is either new, so the server
// keeps a hidden product for it like a combo format, or an existing product linked to this listing
// (it keeps its own orders, stock and link, and is hidden from the shop while linked).

/**
 * Check the existing products sent to be linked as formats. Returns { linked, error };
 * linked is undefined when the request did not send linkedOptions (links are then left as they are).
 */
async function resolveLinkedOptions(raw, selfId = "") {
  if (raw === undefined) return { linked: undefined, error: "" };
  if (!Array.isArray(raw)) return { linked: undefined, error: "Linked products must be a list." };
  if (raw.length === 0) return { linked: [], error: "" };

  const norm = normalizeOptionsInput(raw, selfId);
  if (norm.error) return { linked: undefined, error: norm.error.replace(/^Option/, "Linked product") };
  const ids = norm.options.map((o) => String(o.product));
  const docs = await Product.find({ _id: { $in: ids } })
    .select(`${OPTION_TARGET_SELECT} name optionParent bundleFormatKey productType`)
    .lean();
  const check = validateOptionTargets(norm.options, docs);
  if (!check.ok) return { linked: undefined, error: check.error };

  const byId = new Map(docs.map((d) => [String(d._id), d]));
  for (const opt of norm.options) {
    const doc = byId.get(String(opt.product));
    if (doc.bundleFormatKey) {
      return { linked: undefined, error: `${opt.label}: that is a format of another product and can't be linked.` };
    }
    const parentId = doc.optionParent ? String(doc.optionParent) : "";
    if (parentId && parentId !== String(selfId)) {
      return { linked: undefined, error: `${opt.label}: "${doc.name}" is already a format of another product.` };
    }
  }

  const positions = raw.map((r) => Number(r?.position));
  return {
    linked: norm.options.map((o, i) => ({
      product: String(o.product),
      label: o.label,
      language: o.language || "",
      ...(Number.isFinite(positions[i]) ? { position: positions[i] } : {})
    })),
    error: ""
  };
}

/**
 * Save a single product's formats and linked products, and point the product at all of them
 * (in the admin's order) as options. formats / linked = null leaves that part as it is.
 * `parent` is the saved product. Returns the refreshed product (lean).
 */
/**
 * A type of a product (a created format) saved on its own: description, About, images and trailer
 * video that now differ from the main product's become the type's own, so saving the main product
 * no longer overwrites them. Fields listed in `resetFields` go back to the main product's.
 */
async function applyFormatOwnContent(product, resetFields) {
  const parent = await Product.findById(product.optionParent).lean();
  if (!parent) return;
  const format = (Array.isArray(parent.bundleFormats) ? parent.bundleFormats : []).find(
    (f) => f?.key === product.bundleFormatKey
  );
  if (!format) return;
  // What the main product would give this type (its own image from the type row included)
  const expected = buildSingleFormatChildFields(parent, { ...format, label: format.label || "" });
  const reset = (Array.isArray(resetFields) ? resetFields : []).filter((f) => FORMAT_OWN_CONTENT_FIELDS.includes(f));
  for (const field of reset) {
    for (const path of OWN_CONTENT_PATHS[field]) {
      product[path] = Array.isArray(expected[path]) ? [...expected[path]] : expected[path] ?? (path === "images" ? [] : "");
    }
  }
  product.ownContentFields = ownContentDiff(product.toObject ? product.toObject() : product, expected);
}

async function reconcileSingleFormats(parent, formats, linked, actor = {}) {
  const parentId = parent._id;
  const parentPlain = parent.toObject ? parent.toObject() : parent;
  const stamp = { lastUpdatedByName: actor.name || "", lastUpdatedByEmail: actor.email || "", lastUpdatedAt: new Date() };

  const existingChildren = await Product.find({ optionParent: parentId, bundleFormatKey: { $nin: ["", null] } });
  const childByKey = new Map(existingChildren.map((c) => [c.bundleFormatKey, c]));
  const childIds = new Set(existingChildren.map((c) => String(c._id)));

  const prevOptions = Array.isArray(parentPlain.options) ? parentPlain.options : [];
  const prevIndex = new Map(prevOptions.map((o, i) => [String(o?.product?._id || o?.product || ""), i]));
  // Each type's language as saved before (kept when a save doesn't send one, e.g. Group Products)
  const prevLanguage = new Map(prevOptions.map((o) => [String(o?.product?._id || o?.product || ""), String(o?.language || "")]));
  const prevLinked = prevOptions
    .map((o) => ({ product: String(o?.product?._id || o?.product || ""), label: o?.label || "", language: String(o?.language || "") }))
    .filter((o) => o.product && !childIds.has(o.product))
    .map((o) => ({ ...o, position: prevIndex.get(o.product) }));

  let generated = [];
  if (formats === null) {
    const prevFormats = Array.isArray(parentPlain.bundleFormats) ? parentPlain.bundleFormats : [];
    generated = prevFormats
      .map((format) => {
        const child = existingChildren.find((c) => String(c._id) === String(format?.product?._id || format?.product || ""));
        return child && child.isDeleted !== true ? { format: { ...format, position: prevIndex.get(String(child._id)) }, child } : null;
      })
      .filter(Boolean);
  } else {
    const types = formats.some((f) => f.typeKey) ? await loadProductFormatTypes() : [];
    for (const format of formats) {
      // Tax follows the product type unless the admin set the format's own HSN/SAC or GST
      const type = format.typeKey ? findType(types, format.typeKey) : null;
      const tax = type ? effectiveFormatTax(format, type) : null;
      const fields = buildSingleFormatChildFields(parentPlain, format, tax);
      let child = childByKey.get(format.key);
      if (child) {
        // Description, images and so on that were edited on the type itself stay its own
        child.set({ ...withoutOwnContent(fields, child.ownContentFields), ...stamp, deletedBy: { name: "", email: "" } });
        child = await child.save();
      } else {
        child = await Product.create({ ...fields, stock: fields.stock ?? 0, ...stamp });
      }
      generated.push({ format, child });
    }
    const keep = new Set(formats.map((f) => f.key));
    for (const child of existingChildren) {
      if (!keep.has(child.bundleFormatKey) && child.isDeleted !== true) {
        child.isDeleted = true;
        child.deletedAt = new Date();
        child.deletedBy = { name: actor.name || "", email: actor.email || "" };
        await child.save();
      }
    }
  }

  const linkedList = linked === null ? prevLinked : linked;
  const linkedIds = linkedList.map((l) => String(l.product));
  const linkedDocs = linkedIds.length
    ? await Product.find({ _id: { $in: linkedIds } }).select(OPTION_TARGET_SELECT).lean()
    : [];
  const linkedById = new Map(linkedDocs.map((d) => [String(d._id), d]));

  // Products no longer linked go back to the shop; linked ones are sold through this listing only.
  const removed = prevLinked.map((l) => l.product).filter((id) => !linkedIds.includes(id));
  if (removed.length > 0) {
    await Product.updateMany(
      { _id: { $in: removed }, optionParent: parentId },
      { $set: { optionParent: null, hideFromListings: false } }
    );
  }
  if (linkedIds.length > 0) {
    await Product.updateMany({ _id: { $in: linkedIds } }, { $set: { optionParent: parentId, hideFromListings: true } });
  }

  const at = (value, fallback) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
  const entries = [
    ...generated.map(({ format, child }, i) => ({
      product: child._id,
      label: format.label,
      language: format.language !== undefined ? String(format.language || "") : prevLanguage.get(String(child._id)) || "",
      position: at(format.position, i),
      doc: child.toObject ? child.toObject() : child
    })),
    ...linkedList.map((l, i) => ({
      product: l.product,
      label: l.label,
      language: l.language !== undefined ? String(l.language || "") : prevLanguage.get(String(l.product)) || "",
      position: at(l.position, 1000 + i),
      doc: linkedById.get(String(l.product))
    }))
  ].sort((a, b) => a.position - b.position);

  const update = {
    bundleFormats: generated.map(({ format, child }) => ({
      key: format.key,
      label: format.label,
      type: format.type || "",
      typeKey: String(format.typeKey || ""),
      // The admin's own tax for the format ("" / null = follow the type)
      hsnSac: format.typeKey ? String(format.hsnSac || "") : "",
      gstRate: format.typeKey && format.gstRate !== undefined ? format.gstRate : null,
      price: format.price,
      weight: Number(format.weight) || 0,
      length: Number(format.length) || 0,
      width: Number(format.width) || 0,
      height: Number(format.height) || 0,
      language: format.language !== undefined ? String(format.language || "") : prevLanguage.get(String(child._id)) || "",
      product: child._id
    }))
  };
  if (entries.length > 0) {
    const docs = entries.map((e) => e.doc).filter(Boolean);
    update.hasOptions = true;
    update.options = entries.map((e) => ({ product: e.product, label: e.label, language: e.language || "" }));
    const pricing = pickPricingFromOptions(docs);
    if (pricing) {
      update.price = pricing.price;
      update.internationalPrice = pricing.internationalPrice;
      update.internationalCountryPrices = pricing.internationalCountryPrices;
      update.marketPrices = pricing.marketPrices;
    }
    update.stock = computeOptionsStock(docs);
  } else if (parentPlain.hasOptions === true) {
    // Every format removed: the product is sold on its own again.
    update.hasOptions = false;
    update.options = [];
  }

  await Product.updateOne({ _id: parentId }, { $set: update });
  return Product.findById(parentId).lean();
}

/**
 * When a single product with linked formats goes to the Recycle Bin its linked products are
 * put back in the shop; when it is restored they are linked (and hidden) again.
 */
async function setLinkedOptionsActive(parent, active) {
  if (parent?.productType !== "single" || parent?.hasOptions !== true) return;
  const generatedIds = new Set(
    (Array.isArray(parent.bundleFormats) ? parent.bundleFormats : []).map((f) => String(f?.product?._id || f?.product || ""))
  );
  const linkedIds = (Array.isArray(parent.options) ? parent.options : [])
    .map((o) => String(o?.product?._id || o?.product || ""))
    .filter((id) => id && !generatedIds.has(id));
  if (linkedIds.length === 0) return;
  if (active) {
    await Product.updateMany(
      { _id: { $in: linkedIds }, optionParent: { $in: [null, parent._id] } },
      { $set: { optionParent: parent._id, hideFromListings: true } }
    );
  } else {
    await Product.updateMany(
      { _id: { $in: linkedIds }, optionParent: parent._id },
      { $set: { optionParent: null, hideFromListings: false } }
    );
  }
}

// Create product (ADMIN) — 25mb for image URLs
router.post("/", protect, admin, (req, res, next) => {
  const pages = Array.isArray(req.allowedPages) ? req.allowedPages : [];
  if (req.adminLevel === 1 || pages.includes("add-products") || pages.includes("products")) {
    return next();
  }
  return res.status(403).json({ message: "Access denied. Product creation permission required." });
}, largeJson, async (req, res) => {
  try {
    const b = req.body || {};
    const name = String(b.name || "").trim();
    if (!name) return res.status(400).json({ message: "Product name is required." });
    if (b.hasOptions !== true && (!hasNumericInput(b.price) || !Number.isFinite(Number(b.price)) || Number(b.price) < 0)) {
      return res.status(400).json({ message: "A valid, non-negative price is required." });
    }

    const optionsRes = await resolveOptionsPayload(b, null);
    if (optionsRes.error) {
      return res.status(400).json({ message: optionsRes.error });
    }

    const actor = await getAdminActorSnapshot(req.user);
    const images = normalizeImages(b.images, b.image);
    const rawBundleItems = normalizeBundleItems(b.bundleItems);
    const typeCandidate = String(b.productType || "single").trim().toLowerCase();
    const productType = typeCandidate === "bundle" ? "bundle" : (["single", "bulk"].includes(typeCandidate) ? typeCandidate : "single");
    let bundleItems = productType === "bundle" ? rawBundleItems : [];
    if (productType === "bundle" && bundleItems.length === 0) {
      return res.status(400).json({ message: "Select at least one product for the bundle." });
    }
    const formatsRes = resolveBundleFormatsForSave(b.bundleFormats, productType, bundleItems);
    if (formatsRes.error) {
      return res.status(400).json({ message: formatsRes.error });
    }
    bundleItems = formatsRes.items;
    const linkedRes =
      productType === "single" ? await resolveLinkedOptions(b.linkedOptions, "") : { linked: undefined, error: "" };
    if (linkedRes.error) {
      return res.status(400).json({ message: linkedRes.error });
    }

    const rawDiscountType = normalizeDiscountType(b.discountType, b.festiveOffer);
    const festiveOffer = rawDiscountType !== "none" || b.festiveOffer === true;
    const discountType = festiveOffer ? rawDiscountType : "none";
    const price = optionsRes.hasOptions && optionsRes.pricing ? optionsRes.pricing.price : normalizeProductPrice(b.price);
    const mrpRes = normalizeMrpInput(b.mrp);
    if (mrpRes.error) return res.status(400).json({ message: mrpRes.error });
    const mrp = mrpRes.value ?? null;
    const mrpError = optionsRes.hasOptions ? "" : mrpBelowPriceError(mrp, price);
    if (mrpError) return res.status(400).json({ message: mrpError });
    const internationalPrice =
      optionsRes.hasOptions && optionsRes.pricing
        ? optionsRes.pricing.internationalPrice
        : normalizeInternationalPrice(b.internationalPrice, null);
    const internationalCountryPrices =
      optionsRes.hasOptions && optionsRes.pricing
        ? optionsRes.pricing.internationalCountryPrices
        : normalizeInternationalCountryPrices(b.internationalCountryPrices);
    const marketPrices =
      optionsRes.hasOptions && optionsRes.pricing
        ? optionsRes.pricing.marketPrices
        : normalizeMarketPrices(b.marketPrices);
    const stock = optionsRes.hasOptions ? optionsRes.stock : normalizeNonNegativeNumber(b.stock, 1);
    const relatedProducts = await normalizeRelatedProductIds(b.relatedProducts);

    const opt = (k) => (b[k] !== undefined ? { [k]: String(b[k] || "").trim() } : {});

    const isDigital = b.isDigital === true;
    const deliveryValidation = validateExternalDelivery({
      digitalDelivery: b.digitalDelivery,
      externalAccessLink: b.externalAccessLink,
      externalAccessLabel: b.externalAccessLabel,
      externalAccessManual: b.externalAccessManual,
      isDigital: isDigital || hasDigitalSingleFormat(productType, formatsRes.formats),
      productType
    });
    if (!deliveryValidation.isValid) {
      return res.status(400).json({ message: deliveryValidation.error });
    }
    const productTax = normalizeProductTax({ hsnSac: b.hsnSac, gstRate: b.gstRate });
    if (productTax.error) {
      return res.status(400).json({ message: productTax.error });
    }
    const productSku = normalizeSku(b.sku);
    if (productSku.error) {
      return res.status(400).json({ message: productSku.error });
    }
    if (parseBundleId(b.edmingleBundleId) === undefined) {
      return res.status(400).json({ message: "Sanskrit From Home course ID must be a number, e.g. 12511." });
    }

    const product = await Product.create({
      sku: productSku.sku,
      hsnSac: productTax.hsnSac,
      gstRate: productTax.gstRate,
      name,
      ...(String(b.slug || "").trim() ? { slug: String(b.slug).trim() } : {}),
      price,
      mrp,
      internationalPrice,
      internationalCountryPrices,
      marketPrices,
      description: String(b.description || "").trim(),
      aboutProduct: normalizeAboutProduct(b.aboutProduct),
      trailerVideoUrl: normalizeTrailerVideoUrl(b.trailerVideoUrl),
      stock,
      category: String(b.category || "General").trim() || "General",
      extraCategories: normalizeExtraCategories(b.extraCategories, String(b.category || "General").trim() || "General"),
      weight: normalizeNonNegativeNumber(b.weight, 0),
      height: normalizeNonNegativeNumber(b.height, 0),
      width: normalizeNonNegativeNumber(b.width, 0),
      length: normalizeNonNegativeNumber(b.length, 0),
      discountType,
      festiveOffer,
      festiveDiscountPercent: festiveOffer ? normalizeFestiveDiscountPercent(b.festiveDiscountPercent) : 0,
      productType,
      bundleItems,
      relatedProducts,
      hasOptions: optionsRes.hasOptions,
      options: optionsRes.options,
      hideFromListings: optionsRes.hideFromListings,
      optionParent: optionsRes.optionParent,
      isDigital,
      skipOwnershipRules: b.skipOwnershipRules === true,
      bundlePriceManual: String(b.productType || "") === "bundle" && b.bundlePriceManual === true,
      edmingleBundleId: parseBundleId(b.edmingleBundleId) ?? null,
      digitalDelivery: deliveryValidation.digitalDelivery,
      externalAccessLink: deliveryValidation.externalAccessLink,
      externalAccessLabel: deliveryValidation.externalAccessLabel,
      externalAccessManual: deliveryValidation.externalAccessManual,
      ...opt("digitalType"),
      ...(b.formatNotes !== undefined ? { formatNotes: normalizeFormatNotes(b.formatNotes) } : {}),
      ...opt("webReaderLink"),
      ...opt("kindleLink"),
      ...opt("kindleAsin"),
      ...opt("digitalInstructions"),
      ...opt("courseLink"),
      image: images[0] || String(b.image || "").trim(),
      images,
      lastUpdatedByName: actor.name,
      lastUpdatedByEmail: actor.email,
      lastUpdatedAt: new Date()
    });

    await logAdminAction({
      req,
      action: "product-created",
      entityType: "product",
      entityId: String(product._id || ""),
      entityLabel: String(product.name || "").trim(),
      summary: `Created product ${product.name}`,
      details: {
        productType,
        category: String(product.category || "").trim(),
        festiveOffer
      }
    });

    let savedProduct = product;
    if (productType === "single") {
      const singleFormats = formatsRes.formats === undefined ? [] : formatsRes.formats;
      const singleLinked = linkedRes.linked === undefined ? [] : linkedRes.linked;
      if (singleFormats.length > 0 || singleLinked.length > 0) {
        savedProduct = await reconcileSingleFormats(product, singleFormats, singleLinked, actor);
      }
    } else if (Array.isArray(formatsRes.formats) && formatsRes.formats.length > 0) {
      savedProduct = await reconcileBundleFormats(product, formatsRes.formats, actor);
    }

    res.json(savedProduct);
    // Invalidate cache so next request gets fresh product list
    invalidateProductCache();
  } catch (error) {
    if (error?.status === 400 || error?.statusCode === 400 || error?.name === "BundleValidationError") {
      return res.status(400).json({ message: error.message });
    }
    if (error?.name === "ValidationError" && error?.errors?.slug) {
      return res.status(400).json({ message: error.errors.slug.message });
    }
    const client = ["ValidationError", "CastError"].includes(error?.name);
    res.status(client ? 400 : 500).json({ message: "Failed to create product", ...(client ? { error: error.message } : {}) });
  }
});

// Fields that decide how a digital product is delivered (checked together on update)
const DELIVERY_FIELDS = [
  "digitalDelivery",
  "externalAccessLink",
  "externalAccessLabel",
  "externalAccessManual",
  "isDigital",
  "productType",
  "bundleFormats"
];

// UPDATE product (ADMIN) — 25mb for image URLs
router.put("/:id", protect, admin, requireAdminPage("products"), largeJson, async (req, res) => {
  try {
    const actor = await getAdminActorSnapshot(req.user);
    const product = await Product.findById(req.params.id);

    if (!product) {
      return res.status(404).json({ message: "Product not found" });
    }

    const optionsRes = await resolveOptionsPayload(req.body || {}, product);
    if (optionsRes.error) {
      return res.status(400).json({ message: optionsRes.error });
    }

    const previousFields = getProductAuditFields(product.toObject ? product.toObject() : product);
    const previousPrice = Number(product.price);

    product.name = req.body.name ?? product.name;
    if (req.body.slug !== undefined && String(req.body.slug || "").trim()) {
      product.slug = String(req.body.slug).trim();
    }
    product.price = req.body.price !== undefined ? normalizeProductPrice(req.body.price, product.price) : product.price;
    const mrpRes = normalizeMrpInput(req.body.mrp);
    if (mrpRes.error) return res.status(400).json({ message: mrpRes.error });
    if (mrpRes.value !== undefined) product.mrp = mrpRes.value;
    product.internationalPrice =
      req.body.internationalPrice !== undefined
        ? normalizeInternationalPrice(req.body.internationalPrice, product.internationalPrice)
        : product.internationalPrice;
    product.internationalCountryPrices =
      req.body.internationalCountryPrices !== undefined
        ? normalizeInternationalCountryPrices(req.body.internationalCountryPrices)
        : product.internationalCountryPrices;
    product.marketPrices =
      req.body.marketPrices !== undefined
        ? normalizeMarketPrices(req.body.marketPrices)
        : product.marketPrices;
    product.description = req.body.description ?? product.description;
    product.aboutProduct = req.body.aboutProduct !== undefined
      ? normalizeAboutProduct(req.body.aboutProduct)
      : product.aboutProduct;
    product.trailerVideoUrl =
      req.body.trailerVideoUrl !== undefined
        ? normalizeTrailerVideoUrl(req.body.trailerVideoUrl)
        : product.trailerVideoUrl;
    product.stock = req.body.stock ?? product.stock;
    product.category = req.body.category ?? product.category;
    product.extraCategories =
      req.body.extraCategories !== undefined
        ? normalizeExtraCategories(req.body.extraCategories, product.category)
        : normalizeExtraCategories(product.extraCategories, product.category);
    product.weight = req.body.weight !== undefined ? Math.max(0, Number(req.body.weight)) : product.weight;
    product.height = req.body.height !== undefined ? Math.max(0, Number(req.body.height)) : product.height;
    product.width = req.body.width !== undefined ? Math.max(0, Number(req.body.width)) : product.width;
    product.length = req.body.length !== undefined ? Math.max(0, Number(req.body.length)) : product.length;
    if (req.body?.discountType !== undefined || req.body?.festiveOffer !== undefined) {
      const rawDiscountType = normalizeDiscountType(req.body?.discountType, req.body?.festiveOffer);
      product.festiveOffer = rawDiscountType !== "none" || req.body?.festiveOffer === true;
      product.discountType = product.festiveOffer ? rawDiscountType : "none";
      product.festiveDiscountPercent = product.festiveOffer
        ? normalizeFestiveDiscountPercent(req.body?.festiveDiscountPercent)
        : 0;
    }
    const rawBundleItemsUpdate = req.body.bundleItems !== undefined
      ? normalizeBundleItems(req.body.bundleItems)
      : normalizeBundleItems(product.bundleItems);
    const typeCandidateUpdate = String(req.body?.productType || product.productType || "single").trim().toLowerCase();
    product.productType = typeCandidateUpdate === "bundle" ? "bundle" : (["single", "bulk"].includes(typeCandidateUpdate) ? typeCandidateUpdate : "single");
    product.bundleItems = product.productType === "bundle" ? rawBundleItemsUpdate : [];
    product.relatedProducts =
      req.body.relatedProducts !== undefined
        ? normalizeRelatedProducts(req.body.relatedProducts, product._id)
        : product.relatedProducts;
    if (req.body.isDigital !== undefined) {
      product.isDigital = req.body.isDigital === true;
    }
    if (req.body.edmingleBundleId !== undefined) {
      const bundleId = parseBundleId(req.body.edmingleBundleId);
      if (bundleId === undefined) {
        return res.status(400).json({ message: "Sanskrit From Home course ID must be a number, e.g. 12511." });
      }
      product.edmingleBundleId = bundleId;
    }
    if (req.body.bundlePriceManual !== undefined) {
      product.bundlePriceManual = req.body.bundlePriceManual === true && product.productType === "bundle";
    }
    if (req.body.skipOwnershipRules !== undefined) {
      product.skipOwnershipRules = req.body.skipOwnershipRules === true;
    }
    if (req.body.hsnSac !== undefined || req.body.gstRate !== undefined) {
      const productTax = normalizeProductTax({
        hsnSac: req.body.hsnSac !== undefined ? req.body.hsnSac : product.hsnSac,
        gstRate: req.body.gstRate !== undefined ? req.body.gstRate : product.gstRate
      });
      if (productTax.error) {
        return res.status(400).json({ message: productTax.error });
      }
      product.hsnSac = productTax.hsnSac;
      product.gstRate = productTax.gstRate;
    }
    if (req.body.sku !== undefined) {
      const productSku = normalizeSku(req.body.sku);
      if (productSku.error) {
        return res.status(400).json({ message: productSku.error });
      }
      product.sku = productSku.sku;
    }
    if (req.body.digitalType !== undefined) {
      product.digitalType = String(req.body.digitalType || "Web Version").trim();
    }
    if (req.body.webReaderLink !== undefined) {
      product.webReaderLink = String(req.body.webReaderLink || "").trim();
    }
    if (req.body.formatNotes !== undefined) {
      product.formatNotes = normalizeFormatNotes(req.body.formatNotes);
    }
    if (req.body.kindleLink !== undefined) {
      product.kindleLink = String(req.body.kindleLink || "").trim();
    }
    if (req.body.kindleAsin !== undefined) {
      product.kindleAsin = String(req.body.kindleAsin || "").trim();
    }
    if (req.body.digitalInstructions !== undefined) {
      product.digitalInstructions = String(req.body.digitalInstructions || "").trim();
    }
    if (req.body.courseLink !== undefined) {
      product.courseLink = String(req.body.courseLink || "").trim();
    }
    const deliveryCandidate = {
      digitalDelivery: req.body.digitalDelivery !== undefined ? req.body.digitalDelivery : product.digitalDelivery,
      externalAccessLink: req.body.externalAccessLink !== undefined ? req.body.externalAccessLink : product.externalAccessLink,
      externalAccessLabel: req.body.externalAccessLabel !== undefined ? req.body.externalAccessLabel : product.externalAccessLabel,
      externalAccessManual: req.body.externalAccessManual !== undefined ? req.body.externalAccessManual : product.externalAccessManual,
      isDigital:
        product.isDigital === true ||
        hasDigitalSingleFormat(
          product.productType,
          Array.isArray(req.body.bundleFormats) ? req.body.bundleFormats : product.bundleFormats
        ),
      productType: product.productType
    };
    // Check the delivery settings only when this save changes them. A save that only changes
    // other fields (e.g. a price from Bulk Import) must not be refused because of delivery
    // settings saved earlier (e.g. external delivery with no link yet). The product form always
    // sends these fields, so saving from the form still checks them.
    const changesDelivery = DELIVERY_FIELDS.some((field) => req.body[field] !== undefined);
    if (changesDelivery) {
      const deliveryValidation = validateExternalDelivery(deliveryCandidate);
      if (!deliveryValidation.isValid) {
        return res.status(400).json({ message: deliveryValidation.error });
      }
      product.digitalDelivery = deliveryValidation.digitalDelivery;
      product.externalAccessLink = deliveryValidation.externalAccessLink;
      product.externalAccessLabel = deliveryValidation.externalAccessLabel;
      product.externalAccessManual = deliveryValidation.externalAccessManual;
    }
    if (product.productType === "bundle" && product.bundleItems.length === 0) {
      return res.status(400).json({ message: "Select at least one product for the bundle." });
    }
    const formatsRes = resolveBundleFormatsForSave(req.body.bundleFormats, product.productType, product.bundleItems);
    if (formatsRes.error) {
      return res.status(400).json({ message: formatsRes.error });
    }
    if (formatsRes.formats !== undefined) {
      product.bundleItems = formatsRes.items;
    }
    const isSingle = product.productType === "single";
    const linkedRes = isSingle
      ? await resolveLinkedOptions(req.body.linkedOptions, String(product._id))
      : { linked: undefined, error: "" };
    if (linkedRes.error) {
      return res.status(400).json({ message: linkedRes.error });
    }
    const singleFormatsSent = isSingle && (formatsRes.formats !== undefined || linkedRes.linked !== undefined);
    const singleFormats = formatsRes.formats === undefined ? null : formatsRes.formats;
    const singleLinked = linkedRes.linked === undefined ? null : linkedRes.linked;
    // Does this save leave the product with no formats and no linked products at all?
    const storedFormatCount = (product.bundleFormats || []).length;
    const storedLinkedCount = Math.max(0, (product.options || []).length - storedFormatCount);
    const clearsSingleFormats =
      singleFormatsSent &&
      product.hasOptions === true &&
      (singleFormats === null ? storedFormatCount === 0 : singleFormats.length === 0) &&
      (singleLinked === null ? storedLinkedCount === 0 : singleLinked.length === 0);
    // The form always sends an (empty) format list for a single product; that only changes formats
    // when the product has formats or the list isn't empty. A format of another product (or a
    // product linked into one) can then still be edited on its own.
    const changesSingleFormats =
      singleFormatsSent &&
      (product.hasOptions === true || (singleFormats || []).length > 0 || (singleLinked || []).length > 0);
    if (changesSingleFormats && !clearsSingleFormats && (product.optionParent || product.bundleFormatKey)) {
      return res.status(400).json({ message: "This product is a format of another product, so it can't have formats of its own." });
    }
    const nextImageValue = req.body.image ?? product.image;
    const nextImages = normalizeImages(req.body.images ?? product.images, nextImageValue);
    product.image = nextImages[0] || String(nextImageValue || "").trim();
    product.images = nextImages;
    if (product.bundleFormatKey && product.optionParent) {
      await applyFormatOwnContent(product, req.body.resetContentFields);
    }
    product.hasOptions = optionsRes.hasOptions;
    product.options = optionsRes.options;
    product.hideFromListings = optionsRes.hideFromListings;
    product.optionParent = optionsRes.optionParent;
    if (clearsSingleFormats && product.hasOptions) {
      // All formats removed: the product's own price and stock (sent with this save) apply again.
      // reconcileSingleFormats below puts the linked products back in the shop.
      product.hasOptions = false;
      product.options = [];
    } else if (optionsRes.hasOptions) {
      if (optionsRes.pricing) {
        product.price = optionsRes.pricing.price;
        product.internationalPrice = optionsRes.pricing.internationalPrice;
        product.internationalCountryPrices = optionsRes.pricing.internationalCountryPrices;
        product.marketPrices = optionsRes.pricing.marketPrices;
      }
      product.stock = optionsRes.stock;
    }
    product.lastUpdatedByName = actor.name;
    product.lastUpdatedByEmail = actor.email;
    product.lastUpdatedAt = new Date();

    const mrpError = product.hasOptions ? "" : mrpBelowPriceError(product.mrp, product.price);
    if (mrpError) return res.status(400).json({ message: mrpError });

    // Remember the links before saving, so reconcileSingleFormats can unlink what was removed
    const optionsBeforeSave = clearsSingleFormats ? optionsRes.options : null;
    let updatedProduct = await product.save();
    // A format's price is also kept in its main product's format list, and that copy is what the
    // format is rebuilt from when the main product is saved. When the price of the format itself
    // is changed here (e.g. by Bulk Import), change that copy too, so the new price stays.
    if (
      updatedProduct.bundleFormatKey &&
      updatedProduct.optionParent &&
      req.body.price !== undefined &&
      Number(updatedProduct.price) !== previousPrice
    ) {
      await Product.updateOne(
        { _id: updatedProduct.optionParent, "bundleFormats.key": updatedProduct.bundleFormatKey },
        { $set: { "bundleFormats.$.price": Number(updatedProduct.price) } }
      );
    }
    if (changesSingleFormats) {
      const parentForReconcile = optionsBeforeSave
        ? { ...updatedProduct.toObject(), options: optionsBeforeSave, hasOptions: true }
        : updatedProduct;
      updatedProduct = await reconcileSingleFormats(parentForReconcile, singleFormats, singleLinked, actor);
    } else if (singleFormatsSent) {
      // A single product without formats, saved with none: nothing to change
    } else if (formatsRes.formats !== undefined) {
      updatedProduct = await reconcileBundleFormats(updatedProduct, formatsRes.formats, actor);
    }

    const changedFields = summarizeProductChanges(
      previousFields,
      getProductAuditFields(updatedProduct.toObject ? updatedProduct.toObject() : updatedProduct)
    );

    await logAdminAction({
      req,
      action: "product-updated",
      entityType: "product",
      entityId: String(updatedProduct._id || ""),
      entityLabel: String(updatedProduct.name || "").trim(),
      summary:
        changedFields.length > 0
          ? `Updated product ${updatedProduct.name}: ${changedFields.slice(0, 4).join(", ")}`
          : `Updated product ${updatedProduct.name}`,
      details: {
        changedFields
      }
    });

    res.json(updatedProduct);
    await syncOptionParents(updatedProduct._id);
    // Invalidate cache after any product update
    invalidateProductCache();
  } catch (error) {
    if (error?.status === 400 || error?.statusCode === 400 || error?.name === "BundleValidationError") {
      return res.status(400).json({ message: error.message });
    }
    if (error?.name === "ValidationError" && error?.errors?.slug) {
      return res.status(400).json({ message: error.errors.slug.message });
    }
    res.status(500).json({ message: "Failed to update product", error: error.message });
  }
});

// Get home page data — cached in-memory only to prevent client configuration lag
router.get("/home", async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    const data = await cacheStaleWhileRevalidate("home:payload", TTL.PRODUCTS_HOME, async () => {
      const [products, settings] = await Promise.all([
        Product.find({ isDeleted: { $ne: true }, hideFromListings: { $ne: true } })
          .select(PUBLIC_PRODUCT_EXCLUDE)
          .populate("bundleItems.product", HOME_BUNDLE_PRODUCT_SELECT)
          .lean(),
        StoreSettings.findOne().lean()
      ]);
      const publicProducts = (Array.isArray(products) ? products : []).map(toPublicProduct);
      return buildHomePayload(publicProducts, settings || {});
    });

    return res.json(data);
  } catch (error) {
    res.status(500).json({ message: "Failed to load home products", error: error.message });
  }
});

// Full product list for Admin panel (ADMIN only)
router.get("/admin/all", protect, admin, requireAdminPage("products"), async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    const products = await Product.find({ isDeleted: { $ne: true } })
      .populate("bundleItems.product", "name slug image price internationalPrice internationalCountryPrices marketPrices category stock isDigital digitalType digitalDelivery externalAccessManual skipOwnershipRules")
      .populate("relatedProducts", "name slug image price internationalPrice internationalCountryPrices marketPrices category stock")
      .lean();
    return res.json(products);
  } catch (error) {
    res.status(500).json({ message: "Failed to load admin products", error: error.message });
  }
});

// ── Admin: units sold per product (paid, not cancelled orders), all time and last 30 days ──
router.get("/admin/format-sales", protect, admin, requireAdminPage("products"), async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const rows = await Order.aggregate([
      { $match: { paymentStatus: "Paid", status: { $ne: "Cancelled" } } },
      { $project: { createdAt: 1, items: { product: 1, quantity: 1 } } },
      { $unwind: "$items" },
      {
        $group: {
          _id: "$items.product",
          all: { $sum: { $ifNull: ["$items.quantity", 1] } },
          last30: { $sum: { $cond: [{ $gte: ["$createdAt", since] }, { $ifNull: ["$items.quantity", 1] }, 0] } }
        }
      }
    ]);
    const sales = {};
    for (const row of rows) {
      if (row._id) sales[String(row._id)] = { all: row.all, last30: row.last30 };
    }
    res.json({ sales });
  } catch {
    res.status(500).json({ message: "Failed to load sales." });
  }
});

// ── Admin: suggest existing products to group under one main product (nothing changes) ──
router.get("/admin/format-groups/preview", protect, admin, requireAdminPage("products"), async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    const [products, types] = await Promise.all([
      Product.find({ isDeleted: { $ne: true }, productType: { $in: ["single", "bulk"] }, hasOptions: { $ne: true }, optionParent: null, bundleFormatKey: { $in: ["", null] } })
        .select("_id name slug price stock isDigital digitalType productType hasOptions optionParent bundleFormatKey isDeleted category")
        .lean(),
      loadProductFormatTypes()
    ]);
    res.json({ groups: suggestFormatGroups(products, types), types });
  } catch {
    res.status(500).json({ message: "Failed to build the grouping preview." });
  }
});

// ── Admin: group approved products under one new main product ─────────────────────
// The products are linked as formats (like "Link existing product"): they keep their own
// orders, stock, reviews, links and My Library access, and are hidden from the shop while
// linked. Moving the main product to the Recycle Bin puts them back in the shop.
router.post("/admin/format-groups/apply", protect, admin, requireAdminPage("products"), async (req, res) => {
  try {
    const approval = normalizeGroupApproval(req.body);
    if (approval.error) return res.status(400).json({ message: approval.error });

    const ids = approval.members.map((m) => m.product);
    const docs = await Product.find({ _id: { $in: ids } }).lean();
    const byId = new Map(docs.map((d) => [String(d._id), d]));
    for (const m of approval.members) {
      const doc = byId.get(m.product);
      if (!doc) return res.status(400).json({ message: "A product in the group was not found." });
      if (!isGroupable(doc)) {
        return res.status(409).json({ message: `"${doc.name}" is already part of another product or can't be grouped. Refresh the preview.` });
      }
    }

    const ordered = approval.members.map((m) => byId.get(m.product));
    // The main product's details come from the printed edition when there is one
    const source = ordered.find((d) => d.isDigital !== true) || ordered[0];
    const actor = await getAdminActorSnapshot(req.user);
    const parent = await Product.create({
      name: approval.name,
      productType: "single",
      price: Math.min(...ordered.map((d) => Math.max(0, Number(d.price) || 0))),
      stock: 0,
      category: source.category || "General",
      description: source.description || "",
      aboutProduct: Array.isArray(source.aboutProduct) ? source.aboutProduct : [],
      image: source.image || "",
      images: Array.isArray(source.images) ? source.images : source.image ? [source.image] : [],
      trailerVideoUrl: source.trailerVideoUrl || "",
      isDigital: ordered.every((d) => d.isDigital === true),
      lastUpdatedByName: actor.name,
      lastUpdatedByEmail: actor.email,
      lastUpdatedAt: new Date()
    });

    const linked = approval.members.map((m, position) => ({ product: m.product, label: m.label, position }));
    await reconcileSingleFormats(parent, [], linked, actor);
    for (const m of approval.members) {
      if (m.typeKey) await Product.updateOne({ _id: m.product }, { $set: { formatTypeKey: m.typeKey } });
    }
    const saved = await Product.findById(parent._id).select("_id options").lean();
    await syncSingleOptionParent({ _id: parent._id, options: saved?.options || [] });

    await logAdminAction({
      req,
      action: "product-formats-grouped",
      entityType: "product",
      entityId: String(parent._id),
      entityLabel: approval.name,
      summary: `Grouped ${approval.members.length} products under ${approval.name}`,
      details: { members: approval.members }
    });

    invalidateProductCache();
    res.json({ message: `Grouped ${approval.members.length} products under "${approval.name}".`, product: await Product.findById(parent._id).lean() });
  } catch (error) {
    res.status(500).json({ message: "Failed to group the products.", error: error.message });
  }
});

// ── Admin: revert a grouping — unlink the existing products grouped under a main product ──
// The linked products go back to the shop on their own. The main product and the types created
// inside it (e.g. "+ Paper") are kept; only a main product left with nothing in it (one made by
// "Group products") goes to the Recycle Bin. Nothing the admin created is deleted.
router.post("/admin/format-groups/:id/revert", protect, admin, requireAdminPage("products"), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ""))) {
      return res.status(404).json({ message: "Product not found" });
    }
    const parent = await Product.findById(req.params.id);
    if (!parent || parent.isDeleted === true) return res.status(404).json({ message: "Product not found" });
    if (parent.productType !== "single" || parent.hasOptions !== true) {
      return res.status(400).json({ message: "This product has no grouped products." });
    }

    const createdIds = new Set(
      (Array.isArray(parent.bundleFormats) ? parent.bundleFormats : []).map((f) => String(f?.product || "")).filter(Boolean)
    );
    const options = Array.isArray(parent.options) ? parent.options : [];
    const linkedIds = options.map((o) => String(o?.product || "")).filter((id) => id && !createdIds.has(id));
    if (linkedIds.length === 0) {
      return res.status(400).json({ message: "This product has no grouped products to revert." });
    }

    const actor = await getAdminActorSnapshot(req.user);
    await Product.updateMany(
      { _id: { $in: linkedIds }, optionParent: parent._id },
      { $set: { optionParent: null, hideFromListings: false } }
    );

    const remaining = options.filter((o) => createdIds.has(String(o?.product || "")));
    parent.options = remaining;
    let movedToBin = false;
    if (remaining.length === 0) {
      // Only an empty main product is removed: nothing is left to sell under it
      parent.hasOptions = false;
      parent.isDeleted = true;
      parent.deletedAt = new Date();
      parent.deletedBy = { name: actor.name, email: actor.email };
      movedToBin = true;
    }
    parent.lastUpdatedByName = actor.name;
    parent.lastUpdatedByEmail = actor.email;
    parent.lastUpdatedAt = new Date();
    await parent.save();
    if (!movedToBin) await syncSingleOptionParent({ _id: parent._id, options: remaining });

    await logAdminAction({
      req,
      action: "product-formats-ungrouped",
      entityType: "product",
      entityId: String(parent._id),
      entityLabel: String(parent.name || ""),
      summary: `Reverted grouping of ${parent.name}: ${linkedIds.length} product${linkedIds.length === 1 ? "" : "s"} unlinked`,
      details: { unlinked: linkedIds, keptTypes: remaining.length, movedToRecycleBin: movedToBin }
    });

    invalidateProductCache();
    res.json({
      message: movedToBin
        ? `Reverted "${parent.name}". Its ${linkedIds.length} product${linkedIds.length === 1 ? " is" : "s are"} back in the shop, and the empty main product is in the Recycle Bin.`
        : `Reverted "${parent.name}". Its ${linkedIds.length} grouped product${linkedIds.length === 1 ? " is" : "s are"} back in the shop; the types created inside it stay.`,
      unlinked: linkedIds.length,
      keptTypes: remaining.length,
      movedToRecycleBin: movedToBin
    });
  } catch (error) {
    res.status(500).json({ message: "Could not revert the grouping.", error: error.message });
  }
});

// Get products with pagination — cached in-memory only to prevent client configuration lag
router.get("/", async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    const fresh = freshPublicRead(req, res);
    const readList = fresh ? (_key, _ttl, load) => load() : cacheStaleWhileRevalidate;
    const hasPaginationQuery =
      req.query.page !== undefined ||
      req.query.limit !== undefined ||
      req.query.sort !== undefined ||
      req.query.category !== undefined;

    if (!hasPaginationQuery) {
      // Full product list for public — sanitized
      const includeHidden = req.query.includeHidden === "1";
      // Refreshed every TTL.PRODUCTS_LIST seconds in the background, and cleared
      // by invalidateProductCache() on any product write
      const publicList = await readList(
        `products:all:${includeHidden ? "withHidden" : "listed"}`,
        TTL.PRODUCTS_LIST,
        async () => {
          const listFilter = includeHidden
            ? { isDeleted: { $ne: true } }
            : { isDeleted: { $ne: true }, hideFromListings: { $ne: true } };
          const products = await Product.find(listFilter)
            .select(PUBLIC_PRODUCT_EXCLUDE)
            .populate("bundleItems.product", "name slug image price internationalPrice internationalCountryPrices marketPrices category stock isDigital digitalType digitalDelivery externalAccessManual")
            .populate("relatedProducts", "name slug image price internationalPrice internationalCountryPrices marketPrices category stock")
            .lean();
          return products.map(toPublicProduct);
        }
      );
      // ?withFormats=1 (the search page): also the products linked to another product as
      // formats, as their own cards, like the collection page shows them in their category.
      // Each card has isFormatCard and formatParentId (the main product it opens).
      if (req.query.withFormats === "1" && !includeHidden) {
        const formatCardList = await readList("products:all:format-cards", TTL.PRODUCTS_LIST, async () => {
          const parents = publicList.filter((p) => p?.hasOptions === true).map((p) => ({ ...p }));
          await attachOptionCategories(parents);
          const cards = await loadFormatCards(parents);
          return [...cards.values()].flat().map((card) => ({
            ...card,
            isFormatCard: true,
            formatParentId: String(card.optionParent?._id || card.optionParent || "")
          }));
        });
        return res.json([...publicList, ...formatCardList]);
      }
      return res.json(publicList);
    }

    // The cache key is built only from the values this route uses, after cleaning them,
    // so extra or junk query parameters can't create endless cache entries
    const { page, limit, sortOption, selectedCategory, country, cacheKey } = productListQuery(req.query);
    const cached = !fresh && cacheKey ? appCache.get(cacheKey) : undefined;
    if (cached) return res.json(cached);

    // The slow part of this route is loading every product, so that load is shared by
    // all page/sort/category combinations and refreshed in the background
    const baseProducts = await readList("products:base:paged", TTL.PRODUCTS_LIST, async () => {
      const products = await Product.find({ isDeleted: { $ne: true }, hideFromListings: { $ne: true } })
        .select(PUBLIC_PRODUCT_EXCLUDE)
        .populate("bundleItems.product", "name slug image price internationalPrice internationalCountryPrices marketPrices category isDigital digitalType digitalDelivery externalAccessManual")
        .populate("relatedProducts", "name slug image price internationalPrice internationalCountryPrices marketPrices category stock")
        .lean();
      await attachOptionCategories(products);
      return products.map(toPublicProduct);
    });
    const formatCards = await readList("products:format-cards", TTL.PRODUCTS_LIST, () => loadFormatCards(baseProducts));
    const settings = await StoreSettings.findOne().lean();
    const pricingConfig = {
      pricingMarkets: settings?.pricingMarkets || [],
      internationalPricingDefaults: settings?.internationalPricingDefaults || {},
      currencyConversionRates: settings?.currencyConversionRates || {}
    };
    const festiveOffersFilterEnabled = settings?.collectionFilterVisibility?.festiveOffers !== false;

    const configuredCategories = Array.isArray(settings?.productCategories) ? settings.productCategories : [];
    const configuredCategoryMap = new Map();
    for (const category of configuredCategories) {
      const trimmed = String(category || "").trim();
      const key = categoryKey(trimmed);
      if (trimmed && !configuredCategoryMap.has(key)) {
        configuredCategoryMap.set(key, trimmed);
      }
    }
    // One filter per category key, labelled with the admin's configured spelling,
    // or else the spelling most products use
    const labelCountsByKey = new Map();
    for (const product of baseProducts) {
      // Categories of grouped formats count too, so a category doesn't vanish once its
      // products are grouped under a product from another category
      const labels = [
        getCategoryLabel(product),
        ...(Array.isArray(product.optionCategories) ? product.optionCategories : []),
        ...(Array.isArray(product.extraCategories) ? product.extraCategories : [])
      ];
      for (const label of labels) {
        const key = categoryKey(label);
        if (!labelCountsByKey.has(key)) labelCountsByKey.set(key, new Map());
        const counts = labelCountsByKey.get(key);
        counts.set(label, (counts.get(label) || 0) + 1);
      }
    }
    const regularCategories = [...labelCountsByKey.entries()].map(([key, counts]) =>
      configuredCategoryMap.get(key) || [...counts.entries()].sort((x, y) => y[1] - x[1])[0][0]
    );
    // A store category such as "Combo" already holds the bundle products, so the
    // automatic "Bundle" filter is folded into it instead of listing them twice
    const comboCategory = regularCategories.find((category) => isComboCategory(category)) || "";
    const showBundleFilter = !comboCategory && baseProducts.some((product) => isBundleProduct(product));
    const categories = [
      "All",
      ...(festiveOffersFilterEnabled && baseProducts.some((product) => isFestiveOfferProduct(product)) ? ["Festive Offer"] : []),
      ...(showBundleFilter ? ["Bundle"] : []),
      ...regularCategories.filter((category) => category !== "Festive Offer" && category !== "Bundle")
    ];

    // A product also shows in the categories an admin ticked under "Also show in"
    const inExtraCategory = (product, category) =>
      Boolean(category) &&
      Array.isArray(product?.extraCategories) &&
      product.extraCategories.some((extra) => categoryKey(extra) === categoryKey(category));
    const matchesCategory = (product, category) => {
      if (category === "All") return true;
      if (category === "Festive Offer") return festiveOffersFilterEnabled && isFestiveOfferProduct(product);
      const isCombo = Boolean(comboCategory) && categoryKey(category) === categoryKey(comboCategory);
      // Old "?category=Bundle" links keep working and show the combo category
      if (category === "Bundle" || isCombo) {
        return (
          isBundleProduct(product) ||
          (Boolean(comboCategory) && categoryKey(getCategoryLabel(product)) === categoryKey(comboCategory)) ||
          inExtraCategory(product, comboCategory)
        );
      }
      return categoryKey(getCategoryLabel(product)) === categoryKey(category) || inExtraCategory(product, category);
    };
    // Grouped formats from another category show as their own cards in that category
    const formatCardsFor = (category) =>
      category === "All" || category === "Festive Offer" || category === "Bundle" ? [] : formatCards.get(categoryKey(category)) || [];

    const categoryCounts = { All: baseProducts.length };
    categories.forEach((category) => {
      if (category === "All") return;
      categoryCounts[category] =
        baseProducts.filter((product) => matchesCategory(product, category)).length + formatCardsFor(category).length;
    });

    const filteredProducts = [
      ...baseProducts.filter((product) => matchesCategory(product, selectedCategory)),
      ...formatCardsFor(selectedCategory)
    ];

    filteredProducts.sort((a, b) => {
      if (sortOption === "priceLow") {
        return (
          getProductPriceDetails(a, country, pricingConfig).price -
          getProductPriceDetails(b, country, pricingConfig).price
        );
      }

      if (sortOption === "priceHigh") {
        return (
          getProductPriceDetails(b, country, pricingConfig).price -
          getProductPriceDetails(a, country, pricingConfig).price
        );
      }

      if (sortOption === "rating") {
        return getAverageRating(b) - getAverageRating(a);
      }

      if (sortOption === "latest") {
        return new Date(b?.createdAt || 0).getTime() - new Date(a?.createdAt || 0).getTime();
      }

      if (sortOption === "name") {
        return String(a?.name || "").localeCompare(String(b?.name || ""));
      }

      const stockDelta = Number(b?.stock || 0) - Number(a?.stock || 0);
      if (stockDelta !== 0) return stockDelta;
      return getAverageRating(b) - getAverageRating(a);
    });

    const total = filteredProducts.length;
    const startIndex = (page - 1) * limit;
    const items = filteredProducts.slice(startIndex, startIndex + limit);

    const payload = {
      items,
      page,
      limit,
      total,
      totalBase: baseProducts.length,
      hasMore: startIndex + items.length < total,
      categories,
      categoryCounts
    };

    // Cache paginated result for 60 seconds. Unknown categories aren't cached at all.
    if (!fresh && cacheKey && (selectedCategory === "All" || categories.includes(selectedCategory))) {
      setBounded(cacheKey, payload, TTL.PRODUCTS_LIST, { prefix: "products:list:", maxKeys: 1000 });
    }

    return res.json(payload);
  } catch (error) {
    res.status(500).json({ message: "Failed to load products", error: error.message });
  }
});

// Quick DB diagnostic for products (Admin only)
router.get("/debug/summary", protect, admin, requireAdminPage("products"), async (req, res) => {
  try {
    const count = await Product.countDocuments();
    const sample = await Product.findOne().select("_id name category").lean();
    res.json({ count, sample: sample || null });
  } catch (error) {
    res.status(500).json({ message: "Failed to load product summary", error: error.message });
  }
});
// GET /api/products/cleanup-imported-data (Admin only)
router.get("/cleanup-imported-data", protect, admin, requireAdminPage("products"), async (req, res) => {
  try {
    const products = await Product.find({});
    let updatedCount = 0;

    for (const p of products) {
      let modified = false;

      // 1. Replace old IP/domain URLs with live domain
      if (p.image && /https?:\/\/(?:3\.108\.166\.236|localhost|vyomalabs\.in)/i.test(p.image)) {
        p.image = p.image.replace(/https?:\/\/[^\/]+/gi, "https://digitalsanskritguru.com");
        modified = true;
      }

      if (Array.isArray(p.images)) {
        const fixedImgs = p.images.map((img) =>
          img ? String(img).replace(/https?:\/\/[^\/]+/gi, "https://digitalsanskritguru.com") : ""
        ).filter(Boolean);

        if (JSON.stringify(fixedImgs) !== JSON.stringify(p.images)) {
          p.images = fixedImgs;
          modified = true;
        }
      }

      // 2. Strip WordPress/Divi shortcodes [et_pb_...]
      if (p.description && p.description.includes("[")) {
        let cleaned = String(p.description);
        cleaned = cleaned.replace(/\[\/?et_pb_[^\]]*\]/gi, "");
        cleaned = cleaned.replace(/\[\/?vc_[^\]]*\]/gi, "");
        cleaned = cleaned.replace(/\[\/?elementor[^\]]*\]/gi, "");
        cleaned = cleaned.replace(/\[\/?[a-z0-9_-]+(?:\s+[^\]]+)?\]/gi, "");
        cleaned = cleaned.replace(/&nbsp;/gi, " ");
        cleaned = cleaned.replace(/&amp;/gi, "&");
        cleaned = cleaned.replace(/&lt;/gi, "<");
        cleaned = cleaned.replace(/&gt;/gi, ">");
        cleaned = cleaned.replace(/\r\n/g, "\n");
        cleaned = cleaned.replace(/\n\s*\n+/g, "\n\n").trim();

        p.description = cleaned || p.name;
        modified = true;
      }

      if (modified) {
        await p.save();
        updatedCount++;
      }
    }

    // Invalidate product caches
    invalidateProductCache();

    res.json({ success: true, updatedCount, totalChecked: products.length });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get recommended products — cached 3 minutes
router.get("/recommend/:productId", async (req, res) => {
  try {
    const { productId } = req.params;
    // Only real product ids get a cache entry, so made-up ids can't fill the cache
    if (!mongoose.isValidObjectId(productId)) return res.json([]);
    const cacheKey = `recommend:${productId}`;
    const cached = appCache.get(cacheKey);
    if (cached) return res.json(cached);

    const currentProduct = await Product.findById(productId).select("category");
    if (!currentProduct) return res.json([]);
    const category = currentProduct ? currentProduct.category : null;

    const orders = await Order.find({
      $or: [
        { "items.product": productId },
        { "items._id": productId },
        { "items.id": productId }
      ]
    }).select("items");

    const counts = {};

    // Count co-occurrence per order (unique product IDs per order),
    // so orders with many items are handled correctly without double-counting duplicates.
    orders.forEach((order) => {
      const uniqueIds = new Set(
        (order.items || [])
          .map((item) => getItemProductId(item))
          .filter(Boolean)
      );

      if (!uniqueIds.has(productId)) return;
      uniqueIds.forEach((id) => {
        if (id === productId) return;
        counts[id] = (counts[id] || 0) + 1;
      });
    });

    // Every product bought together with this one, most often first
    const sortedIds = Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .map((entry) => entry[0]);

    let products = [];
    if (sortedIds.length > 0) {
      products = await Product.find({
        _id: { $in: sortedIds },
        isDeleted: { $ne: true },
        hideFromListings: { $ne: true }
      });
    }

    const rank = new Map(sortedIds.map((id, index) => [id, index]));
    products.sort((a, b) => (rank.get(String(a._id)) ?? 999) - (rank.get(String(b._id)) ?? 999));

    // Then every other product in the same category, newest first
    if (category) {
      const existingIds = products.map((p) => String(p._id));
      existingIds.push(productId);

      const sameCategory = await Product.find({
        category: category,
        _id: { $nin: existingIds },
        isDeleted: { $ne: true },
        hideFromListings: { $ne: true }
      }).sort({ createdAt: -1 });

      products = [...products, ...sameCategory];
    }

    const ranked = products.map((product) => ({
      ...toPublicProduct(product),
      boughtTogetherCount: counts[String(product._id)] || 0
    }));

    // Cache for 3 minutes — recommendations change slowly
    appCache.set(cacheKey, ranked, TTL.RECOMMENDATIONS);
    res.json(ranked);
  } catch {
    res.status(500).json({ message: "Failed to load recommendations" });
  }
});

// Customers upload review photos straight to storage; a handful per hour is plenty
const reviewPhotoLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: perWorker(30),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `review-photo:${String(req.user || "")}`,
  message: { message: "Too many photo uploads. Please try again later." }
});

const findProductForReview = (id) =>
  mongoose.Types.ObjectId.isValid(id) ? Product.findById(id).select("_id options").lean() : null;

// GET /api/products/:id/reviews/photo-eligibility — can this user add photos to a review here?
// (Only buyers: a paid order with this product or one of its formats, alone or in a combo.)
router.get("/:id/reviews/photo-eligibility", protect, async (req, res) => {
  try {
    const product = await findProductForReview(req.params.id);
    if (!product) return res.status(404).json({ message: "Product not found" });
    const verifiedBuyer = await hasBoughtProduct({ userId: req.user, product, Product, Order });
    res.json({
      verifiedBuyer,
      canAddPhotos: verifiedBuyer && getMediaConfig().configured,
      maxPhotos: MAX_REVIEW_PHOTOS
    });
  } catch (error) {
    res.status(500).json({ message: "Could not check photo uploads." });
  }
});

// POST /api/products/:id/reviews/photos/presign — an upload slot for one review photo
router.post("/:id/reviews/photos/presign", protect, reviewPhotoLimiter, async (req, res) => {
  try {
    const product = await findProductForReview(req.params.id);
    if (!product) return res.status(404).json({ message: "Product not found" });
    if (!(await hasBoughtProduct({ userId: req.user, product, Product, Order }))) {
      return res.status(403).json({ message: "Only customers who bought this product can add photos." });
    }
    const upload = await createPresignedUpload({ kind: "review-photo", contentType: String(req.body?.contentType || "") });
    return res.json(upload);
  } catch (err) {
    const status = Number(err?.status) || 500;
    return res.status(status).json({ message: status === 500 ? "Could not prepare the photo upload." : err.message });
  }
});

// Get product reviews with pagination (skip and limit)
router.get("/:id/reviews", async (req, res) => {
  try {
    const skip = Math.max(0, parseInt(req.query.skip) || 0);
    const limit = Math.max(1, parseInt(req.query.limit) || 10);

    // Try fetching from the new standalone Reviews collection first (with its formats' reviews)
    const scopeProduct = mongoose.Types.ObjectId.isValid(String(req.params.id))
      ? await Product.findById(req.params.id).select("_id hasOptions options").lean()
      : null;
    const scopeIds = scopeProduct ? reviewScopeIds(scopeProduct) : [];
    const reviews = await Review.find({ product: scopeIds.length ? { $in: scopeIds } : req.params.id })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    if (reviews.length > 0) {
      const formattedReviews = reviews.map((r) => ({
        ...r,
        userId: r.user ? String(r.user) : null,
        user: r.userName
      }));
      return res.json(formattedReviews);
    }

    // Fallback to embedded array if standalone collection is empty (e.g. unmigrated)
    const product = await Product.findById(req.params.id)
      .select({ reviews: { $slice: [skip, limit] } })
      .lean();

    if (!product) {
      return res.status(404).json({ message: "Product not found" });
    }

    res.json(product.reviews || []);
  } catch (error) {
    res.status(500).json({ message: "Failed to load reviews", error: error.message });
  }
});

// Get one product by id — cached in-memory only to prevent client configuration lag
router.get("/:id", async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    const cacheKey = `product:${req.params.id}`;
    const fresh = freshPublicRead(req, res);
    const cached = !fresh && appCache.get(cacheKey);
    if (cached) return res.json(cached);

    const targetId = req.params.id;
    let product = null;

    if (mongoose.Types.ObjectId.isValid(targetId)) {
      product = await Product.findById(targetId)
        .select(PUBLIC_PRODUCT_EXCLUDE)
        .populate("bundleItems.product", "name slug image price internationalPrice internationalCountryPrices marketPrices category stock isDigital digitalType digitalDelivery externalAccessManual")
        .populate("relatedProducts", "name slug image price internationalPrice internationalCountryPrices marketPrices category stock")
        .populate("optionParent", "_id slug")
        .lean();
    }

    if (!product) {
      const numId = Number(targetId);
      if (!isNaN(numId)) {
        product = await Product.findOne({ wpProductId: numId, isDeleted: { $ne: true } })
          .select(PUBLIC_PRODUCT_EXCLUDE)
          .populate("bundleItems.product", "name slug image price internationalPrice internationalCountryPrices marketPrices category stock isDigital digitalType digitalDelivery externalAccessManual")
          .populate("relatedProducts", "name slug image price internationalPrice internationalCountryPrices marketPrices category stock")
          .populate("optionParent", "_id slug")
          .lean();
      }
    }

    if (!product) {
      const slug = normalizeSlug(targetId);
      if (slug) {
        product = await Product.findOne({ $or: [{ slug }, { slugHistory: slug }], isDeleted: { $ne: true } })
          .select(PUBLIC_PRODUCT_EXCLUDE)
          .populate("bundleItems.product", "name slug image price internationalPrice internationalCountryPrices marketPrices category stock isDigital digitalType digitalDelivery externalAccessManual")
          .populate("relatedProducts", "name slug image price internationalPrice internationalCountryPrices marketPrices category stock")
          .populate("optionParent", "_id slug")
          .lean();
      }
    }

    if (!product || product.isDeleted === true) {
      return res.status(404).json({ message: "Product not found" });
    }

    // Try loading reviews from the new standalone collection (with its formats' reviews)
    const reviewIds = reviewScopeIds(product);
    const reviewsCount = await Review.countDocuments({ product: { $in: reviewIds } });
    const latestReviews = await Review.find({ product: { $in: reviewIds } })
      .sort({ createdAt: -1 })
      .limit(5)
      .lean();

    if (latestReviews.length > 0) {
      product.reviews = latestReviews.map((r) => ({
        ...r,
        userId: r.user ? String(r.user) : null,
        user: r.userName
      }));
      product.reviewsCount = reviewsCount;
      if (reviewIds.length > 1) product.rating = (await combinedReviewStats(reviewIds)).rating;
    } else {
      // Fallback: use old embedded reviews array if standalone is empty
      const embeddedReviews = Array.isArray(product.reviews) ? product.reviews : [];
      product.reviews = embeddedReviews.slice(0, 5);
      product.reviewsCount = product.reviewsCount !== undefined ? product.reviewsCount : embeddedReviews.length;
    }

    const publicProduct = toPublicProduct(product);
    if (product.hasOptions === true && Array.isArray(product.options) && product.options.length > 0) {
      const optionIds = product.options
        .map((o) => String(o?.product?._id ?? o?.product ?? ""))
        .filter((id) => mongoose.Types.ObjectId.isValid(id));
      const optionDocs = optionIds.length
        ? await Product.find({ _id: { $in: optionIds }, isDeleted: { $ne: true } })
            .select(PUBLIC_PRODUCT_EXCLUDE)
            .populate("bundleItems.product", "name slug image price internationalPrice internationalCountryPrices marketPrices category stock isDigital digitalType digitalDelivery externalAccessManual")
            .lean()
        : [];
      const byId = new Map(optionDocs.map((d) => [String(d._id), d]));
      publicProduct.publicOptions = summarizeOptionsForPublic(product, byId);
    }
    if (!fresh) appCache.set(cacheKey, publicProduct, TTL.PRODUCT_SINGLE);
    res.json(publicProduct);
  } catch {
    res.status(404).json({ message: "Product not found" });
  }
});

// Add product review (logged-in user)
router.post("/:id/reviews", protect, reviewRateLimiter, async (req, res) => {
  try {
    const product = await Product.findById(req.params.id);
    if (!product) {
      return res.status(404).json({ message: "Product not found" });
    }

    // Restrict user to 1 review per product
    const existingReview = await Review.findOne({
      product: req.params.id,
      user: req.user
    });

    if (existingReview) {
      return res.status(400).json({
        message: "You have already submitted a review for this product."
      });
    }

    const rating = Number(req.body.rating);
    const comment = (req.body.comment || "").trim();

    if (!rating || rating < 1 || rating > 5) {
      return res.status(400).json({ message: "Rating must be between 1 and 5" });
    }

    if (!comment) {
      return res.status(400).json({ message: "Please write a review comment" });
    }

    const wordCount = comment.split(/\s+/).filter(Boolean).length;
    if (wordCount > 800) {
      return res.status(400).json({
        message: `Review comment exceeds the limit of 800 words (currently ${wordCount} words).`
      });
    }

    const photoCheck = normalizeReviewPhotos(req.body.photos);
    if (photoCheck.error) {
      return res.status(400).json({ message: photoCheck.error });
    }
    const verifiedPurchase = await hasBoughtProduct({ userId: req.user, product, Product, Order });
    if (photoCheck.photos.length > 0 && !verifiedPurchase) {
      return res.status(403).json({ message: "Only customers who bought this product can add photos." });
    }

    const user = await User.findById(req.user).select("name");
    const userName = user?.name || "User";

    // 1. Create review document in standalone collection
    await Review.create({
      product: req.params.id,
      user: req.user,
      userName: userName,
      rating,
      comment,
      photos: photoCheck.photos,
      verifiedPurchase
    });

    // 2. Recalculate average rating & reviews count using MongoDB aggregation
    const stats = await Review.aggregate([
      { $match: { product: { $in: reviewScopeIds(product) } } },
      {
        $group: {
          _id: "$product",
          avgRating: { $avg: "$rating" },
          count: { $sum: 1 }
        }
      }
    ]);

    const avgRating = stats[0] ? Math.round(stats[0].avgRating * 10) / 10 : 0;
    const reviewsCount = stats[0] ? stats[0].count : 0;

    // 3. Keep embedded array updated alongside cached stats for safety/dual-write
    if (Array.isArray(product.reviews)) {
      product.reviews.push({
        user: userName,
        rating,
        comment,
        createdAt: new Date(),
        updatedAt: new Date()
      });
      // Cap the embedded reviews array to the latest 5 reviews to prevent product document bloat
      if (product.reviews.length > 5) {
        product.reviews = product.reviews.slice(-5);
      }
    }
    product.rating = avgRating;
    product.reviewsCount = reviewsCount;

    await product.save();

    // A review written on a format also counts for the product it is sold under
    if (product.optionParent) await syncOptionParents(product._id);

    // 4. Retrieve latest 5 reviews to send back as expected shape
    const latestReviews = await Review.find({ product: { $in: reviewScopeIds(product) } })
      .sort({ createdAt: -1 })
      .limit(5)
      .lean();

    const returnedProduct = toPublicProduct(product.toObject());
    returnedProduct.reviews = latestReviews.map((r) => ({
      ...r,
      user: r.userName
    }));
    returnedProduct.reviewsCount = reviewsCount;

    // The page is cached under its link name (and old names), and a format's review also shows on
    // its parent, so clearing only "product:<id>" left the old page for up to 2 minutes. Clear them all.
    invalidateProductCache();
    res.status(201).json(returnedProduct);
  } catch (error) {
    res.status(500).json({ message: "Failed to submit review", error: error.message });
  }
});

// DELETE product (ADMIN) — Soft delete
router.delete("/:id", protect, admin, requireAdminPage("products"), async (req, res) => {
  try {
    const actor = await getAdminActorSnapshot(req.user);
    const product = await Product.findById(req.params.id);

    if (!product) {
      return res.status(404).json({ message: "Product not found" });
    }

    const productName = String(product.name || "").trim();
    product.isDeleted = true;
    product.deletedAt = new Date();
    product.deletedBy = { name: actor.name, email: actor.email };
    await product.save();

    await logAdminAction({
      req,
      action: "product-soft-deleted",
      entityType: "product",
      entityId: String(product._id || ""),
      entityLabel: productName,
      summary: `Soft-deleted product ${productName}`,
      details: {
        category: String(product.category || "").trim()
      }
    });

    res.json({ message: "Product moved to Recycle Bin" });
    try {
      await setFormatChildrenDeleted(product, true, actor);
      await setLinkedOptionsActive(product, false);
    } catch (err) {
      console.error("Failed to hide combo formats:", err);
    }
    await syncOptionParents(product._id);
    invalidateProductCache();
  } catch (error) {
    res.status(500).json({ message: "Failed to delete product", error: error.message });
  }
});

/**
 * Show or hide a product in the shop (ADMIN). Hidden products are left out of the shop list,
 * home page, search, recommendations and the sitemap, and search engines are asked not to
 * index them; their page still opens for anyone with the link (e.g. for a private sale).
 * Formats and linked products are shown or hidden through their main listing instead.
 */
async function setProductVisibility(productId, hidden, actor = {}) {
  if (!mongoose.Types.ObjectId.isValid(String(productId || ""))) {
    return { status: 404, message: "Product not found" };
  }
  if (typeof hidden !== "boolean") {
    return { status: 400, message: "Send hidden: true or false." };
  }
  const product = await Product.findById(productId);
  if (!product || product.isDeleted === true) {
    return { status: 404, message: "Product not found" };
  }
  if (product.bundleFormatKey || product.optionParent) {
    return {
      status: 400,
      message: "This product is a format of another product, so it is shown or hidden with that product."
    };
  }
  product.hideFromListings = hidden;
  product.lastUpdatedByName = actor.name || "";
  product.lastUpdatedByEmail = actor.email || "";
  product.lastUpdatedAt = new Date();
  await product.save();
  return { status: 200, product };
}

router.patch("/:id/visibility", protect, admin, requireAdminPage("products"), async (req, res) => {
  try {
    const actor = await getAdminActorSnapshot(req.user);
    const result = await setProductVisibility(req.params.id, req.body?.hidden, actor);
    if (result.status !== 200) return res.status(result.status).json({ message: result.message });

    const productName = String(result.product.name || "").trim();
    await logAdminAction({
      req,
      action: "product-updated",
      entityType: "product",
      entityId: String(result.product._id || ""),
      entityLabel: productName,
      summary: `${result.product.hideFromListings ? "Hid" : "Showed"} product ${productName} in the shop`,
      details: { changedFields: ["visibility"] }
    });
    invalidateProductCache();
    res.json({ _id: result.product._id, hideFromListings: result.product.hideFromListings });
  } catch (error) {
    res.status(500).json({ message: "Failed to change visibility", error: error.message });
  }
});

// RESTORE product (ADMIN)
router.post("/:id/restore", protect, admin, requireAdminPage("products"), async (req, res) => {
  try {
    const product = await Product.findById(req.params.id);

    if (!product) {
      return res.status(404).json({ message: "Product not found" });
    }

    const productName = String(product.name || "").trim();
    product.isDeleted = false;
    product.deletedAt = null;
    product.deletedBy = { name: "", email: "" };
    await product.save();

    await logAdminAction({
      req,
      action: "product-restored",
      entityType: "product",
      entityId: String(product._id || ""),
      entityLabel: productName,
      summary: `Restored product ${productName}`
    });

    res.json({ message: "Product restored successfully", product });
    try {
      await setFormatChildrenDeleted(product, false);
      await setLinkedOptionsActive(product, true);
    } catch (err) {
      console.error("Failed to restore combo formats:", err);
    }
    await syncOptionParents(product._id);
    invalidateProductCache();
  } catch (error) {
    res.status(500).json({ message: "Failed to restore product", error: error.message });
  }
});

// PURGE product (ADMIN) — Permanent deletion
router.delete("/:id/purge", protect, admin, requireAdminPage("products"), async (req, res) => {
  try {
    const product = await Product.findById(req.params.id);

    if (!product) {
      return res.status(404).json({ message: "Product not found" });
    }

    const productName = String(product.name || "").trim();
    await product.deleteOne();

    await logAdminAction({
      req,
      action: "product-permanently-deleted",
      entityType: "product",
      entityId: String(product._id || ""),
      entityLabel: productName,
      summary: `Permanently deleted product ${productName}`,
      details: {
        category: String(product.category || "").trim()
      }
    });

    res.json({ message: "Product permanently deleted" });
    invalidateProductCache();
  } catch (error) {
    res.status(500).json({ message: "Failed to purge product", error: error.message });
  }
});

const { sendBulkEnquiryEmail } = require("../utils/email");

const validateBulkPhoneNumber = (rawPhone) => {
  const trimmed = String(rawPhone || "").trim();
  if (!trimmed) return { isValid: true, cleanPhone: "" };

  const cleaned = trimmed.replace(/[\s\-()]/g, "");
  const digitsOnly = cleaned.replace(/\D/g, "");

  if (cleaned.startsWith("+")) {
    if (cleaned.startsWith("+91")) {
      const indianDigits = cleaned.slice(3).replace(/\D/g, "");
      if (!/^[6-9]\d{9}$/.test(indianDigits)) {
        return {
          isValid: false,
          message: "Please enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9."
        };
      }
      return { isValid: true, cleanPhone: `+91 ${indianDigits}` };
    }

    if (!/^\+[1-9]\d{6,14}$/.test(cleaned)) {
      return {
        isValid: false,
        message: "Please enter a valid international phone number with country code (e.g. +1 2025550143)."
      };
    }
    return { isValid: true, cleanPhone: cleaned };
  }

  if (digitsOnly.length === 10) {
    if (!/^[6-9]\d{9}$/.test(digitsOnly)) {
      return {
        isValid: false,
        message: "Please enter a valid 10-digit mobile number starting with 6, 7, 8, or 9."
      };
    }
    return { isValid: true, cleanPhone: `+91 ${digitsOnly}` };
  }

  if (digitsOnly.length >= 7 && digitsOnly.length <= 15) {
    return { isValid: true, cleanPhone: digitsOnly };
  }

  return {
    isValid: false,
    message: "Please enter a valid phone number (10 digits for India or include country code for international)."
  };
};

// POST /api/products/:id/bulk-enquiry (PUBLIC)
router.post("/:id/bulk-enquiry", bulkEnquiryLimiter, honeypotMiddleware, async (req, res) => {
  try {
    const product = await Product.findById(req.params.id);
    if (!product) {
      return res.status(404).json({ message: "Product not found" });
    }

    const { name, email, phone, isPhoneVerified, quantity, institution, message } = req.body;
    if (!name || !email || !quantity || !phone) {
      return res.status(400).json({ message: "Name, email, mobile phone number, and quantity are required." });
    }

    const phoneValidation = validateBulkPhoneNumber(phone);
    if (!phoneValidation.isValid) {
      return res.status(400).json({ message: phoneValidation.message });
    }

    const formattedPhone = isPhoneVerified ? `${phone} (Verified via WhatsApp)` : phone;

    await sendBulkEnquiryEmail({
      name,
      email,
      phone: formattedPhone,
      quantity: Number(quantity),
      productName: product.name,
      institution,
      message
    });

    res.json({ message: "Bulk enquiry submitted successfully. Our team will contact you soon." });
  } catch (error) {
    res.status(500).json({ message: "Failed to submit enquiry", error: error.message });
  }
});

// POST /api/products/:id/view (PUBLIC - Anonymous Aggregate View Counter)
router.post("/:id/view", async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: "Invalid product ID" });
    }

    const updated = await Product.findByIdAndUpdate(
      req.params.id,
      { $inc: { views: 1 } },
      { returnDocument: 'after', select: "views" }
    );

    if (!updated) {
      return res.status(404).json({ message: "Product not found" });
    }

    res.json({ success: true, views: updated.views });
  } catch (error) {
    res.status(500).json({ message: "Failed to log view", error: error.message });
  }
});

router.normalizeBundleItems = normalizeBundleItems;
router.syncAllOptionParents = syncAllOptionParents;
router.resolveBundleFormatsForSave = resolveBundleFormatsForSave;
router.reconcileBundleFormats = reconcileBundleFormats;
router.setFormatChildrenDeleted = setFormatChildrenDeleted;
router.resolveLinkedOptions = resolveLinkedOptions;
router.reconcileSingleFormats = reconcileSingleFormats;
router.setLinkedOptionsActive = setLinkedOptionsActive;
router.setProductVisibility = setProductVisibility;
router.attachOptionCategories = attachOptionCategories;
router.loadFormatCards = loadFormatCards;

module.exports = router;
