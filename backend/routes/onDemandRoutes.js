const express = require("express");
const mongoose = require("mongoose");
const OnDemandProduct = require("../models/OnDemandProduct");
const OnDemandSettings = require("../models/OnDemandSettings");
const OnDemandOrder = require("../models/OnDemandOrder");
const OnDemandSavedBundle = require("../models/OnDemandSavedBundle");
const OnDemandWishlist = require("../models/OnDemandWishlist");
const { notifyOnDemandOrder } = require("../utils/onDemandMessages");
const { stockMap, inStock, returnStockForOrder, stockRows, adjustStock } = require("../utils/onDemandStock");
const OnDemandStockLog = require("../models/OnDemandStockLog");
const { slaOf, slaFilter, OPEN_STATUSES } = require("../utils/onDemandSla");
const { pendingOrdersCsv } = require("../utils/onDemandPending");
const { computeOnDemandAnalytics } = require("../utils/onDemandAnalytics");
const { computeOnDemandFinance, onDemandFinanceCsv, parsePeriod, parseFilters, filterFinanceOrders, pageOf, searchRows, INVOICE_SEARCH, CREDIT_NOTE_SEARCH, REPORTS: FINANCE_REPORTS } = require("../utils/onDemandFinance");
const { dailySales, dailySalesCsv, reconcile, reconcileCsv, fetchRazorpay, cachedCheck, keepCheck } = require("../utils/onDemandReconcile");
const { parseReportRange } = require("../utils/signupReport");
const { savePrintFile, adoptUploadedPrintFile } = require("../utils/printFiles");
const { createPresignedUpload, getMediaConfig, isPrintFileKey, putPublicObject } = require("../utils/mediaPresign");
const { listSfhCourses, searchSfhCourses, findSfhCourse, copyCourseImage } = require("../utils/sfhCourses");
const { logPrinterEvent } = require("../utils/printerAccess");
const StoreSettings = require("../models/StoreSettings");
const User = require("../models/User");
const protect = require("../middleware/authMiddleware");
const admin = require("../middleware/adminMiddleware");
const { requireAdminPage } = require("../middleware/adminMiddleware");
const { paymentRateLimiter, mediaRateLimiter } = require("../utils/spamFilter");
const { logAdminAction } = require("../utils/adminAudit");
const getRazorpayClient = require("../utils/razorpay");
const { toMinorUnits } = require("../utils/currency");
const { verifyRazorpayPaymentForOrder } = require("../utils/paymentVerification");
const { forShop, reviewSummary, uniqueOnDemandSlug, fillMissingSlugs } = require("../utils/onDemandShop");
const { OnDemandError, priceOnDemandBundle, normalizeOnDemandSettings, deliveryWindow, BINDINGS, PRINTABLE_ONLY } = require("../utils/onDemandPricing");
const {
  loadOnDemandSettings,
  recordOnDemandPayment,
  refreshOnDemandPayment,
  onDemandInvoicePdf,
  onDemandExportCsv
} = require("../utils/onDemandOrders");
// Backup for the Razorpay webhook: marks waiting OnDemand orders paid if Razorpay has the payment.
// Started here, with OnDemand's routes, so no DSG file is involved.
require("../utils/onDemandPaymentSweep").startOnDemandPaymentSweep();

// OnDemand device bundles inside DSG: their own products, settings and orders
// (models/OnDemand*.js). Nothing here reads or writes DSG's products or orders.
const router = express.Router();
const adminOnly = [protect, admin, requireAdminPage("ondemand")];

const text = (v) => String(v ?? "").trim();
const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ""));
const clip = (v, max) => text(v).slice(0, max);

function sendError(res, error, fallback) {
  if (error instanceof OnDemandError) return res.status(error.status).json({ message: error.message });
  console.error(`[OnDemand] ${fallback}:`, error?.message || error);
  return res.status(500).json({ message: fallback });
}

const PUBLIC_PRODUCT_FIELDS = "name slug description image images category price mrp salePrice saleStart saleEnd rating reviewsCount teacherName level genre aboutPoints trailerUrl sizeGb deviceSizes allowedDevices printableAvailable printablePrices sortOrder";
// Older products get a readable link the first time the shop is opened after this update
let slugsChecked = false;

/** What the shop shows of the settings (no tax codes or weights). */
// stock: Map from stockMap(). Customers only see whether a size is in stock, not the count.
function publicSettings(settings, stock = new Map()) {
  return {
    enabled: settings.enabled,
    intro: settings.intro,
    whatsapp: { phoneNumber: settings.whatsapp?.phoneNumber || "", message: settings.whatsapp?.message || "" },
    backorderNote: settings.stock?.backorderNote || "",
    delivery: settings.delivery,
    backorderDays: settings.stock?.backorderDays || 0,
    devices: settings.devices
      .filter((d) => d.active)
      .map((d) => ({
        key: d.key,
        label: d.label,
        courseSizeGb: d.courseSizeGb,
        types: d.types.map((t) => ({
          key: t.key,
          label: t.label,
          storages: t.storages.map((s) => ({ ...s, inStock: inStock(stock, d.key, t.key, s.label) }))
        }))
      })),
    printable: {
      enabled: settings.printable.enabled,
      softbind: settings.printable.softbind,
      hardbind: settings.printable.hardbind
    }
  };
}

function cleanAddress(raw = {}) {
  return {
    name: clip(raw.name, 120),
    phone: clip(raw.phone, 20),
    email: clip(raw.email, 160).toLowerCase(),
    address: clip(raw.address, 400),
    landmark: clip(raw.landmark, 160),
    city: clip(raw.city, 80),
    state: clip(raw.state, 80),
    pincode: clip(raw.pincode, 12),
    country: clip(raw.country, 60) || "India"
  };
}

function cleanSelection(body = {}) {
  const selection = body.selection || {};
  return {
    mode: text(selection.mode) === PRINTABLE_ONLY ? PRINTABLE_ONLY : "device",
    deviceKey: clip(selection.deviceKey, 60),
    typeKey: clip(selection.typeKey, 60),
    storage: clip(selection.storage, 12),
    courses: (Array.isArray(selection.courses) ? selection.courses : []).slice(0, 61).map((c) => ({
      product: clip(c?.product, 24),
      printable: BINDINGS.includes(text(c?.printable)) ? text(c.printable) : "",
      quantity: Math.floor(Number(c?.quantity) || 1)
    }))
  };
}

async function priceRequest(body, { withShipping }) {
  const selection = cleanSelection(body);
  const ids = selection.courses.map((c) => c.product).filter(isId);
  const [{ saved }, storeSettings, products] = await Promise.all([
    loadOnDemandSettings(),
    StoreSettings.findOne().lean(),
    OnDemandProduct.find({ _id: { $in: ids }, isDeleted: { $ne: true } }).lean()
  ]);
  const shipping = withShipping ? cleanAddress(body.shipping) : body.shipping ? cleanAddress(body.shipping) : null;
  if (withShipping) {
    const missing = ["name", "phone", "address", "city", "state", "pincode"].filter((k) => !shipping[k]);
    if (missing.length) throw new OnDemandError(400, "Please fill in the full delivery address.");
    if (!/^\d{6}$/.test(shipping.pincode)) throw new OnDemandError(400, "Please enter a valid 6-digit PIN code.");
  }
  const priced = priceOnDemandBundle({ settings: saved || {}, storeSettings: storeSettings || {}, products, selection, shipping });
  // Out of stock still sells: the customer is told it ships later
  if (priced.device?.key) {
    const available = inStock(await stockMap(), priced.device.key, priced.device.typeKey, priced.device.storage);
    priced.device.backorder = !available;
    priced.backorderNote = available ? "" : normalizeOnDemandSettings(saved || {}).stock.backorderNote;
  }
  const eta = deliveryWindow(normalizeOnDemandSettings(saved || {}), { backorder: Boolean(priced.device?.backorder) });
  priced.expectedDelivery = eta ? { from: eta.from, to: eta.to } : null;
  return { priced, storeSettings: storeSettings || {}, shipping };
}

// ── Shop ─────────────────────────────────────────────────────────────────────

// GET /api/ondemand/catalog - devices, prices and the courses that can go on them
router.get("/catalog", async (req, res) => {
  try {
    const { settings } = await loadOnDemandSettings();
    const stock = settings.enabled ? await stockMap() : new Map();
    if (settings.enabled && !slugsChecked) {
      slugsChecked = true;
      await fillMissingSlugs(OnDemandProduct).catch(() => { slugsChecked = false; });
    }
    const now = new Date();
    const products = settings.enabled
      ? (await OnDemandProduct.find({ isDeleted: { $ne: true }, active: true })
        .select(PUBLIC_PRODUCT_FIELDS)
        .sort({ sortOrder: 1, name: 1 })
        .limit(500)
        .lean()).map((p) => forShop(p, now))
      : [];
    res.setHeader("Cache-Control", "no-store");
    return res.json({ settings: publicSettings(settings, stock), products });
  } catch (error) {
    return sendError(res, error, "Could not load the OnDemand catalogue.");
  }
});

// Ratings and reviews. Anyone can read them; customers who bought the product can write one
// (one each; writing again replaces it).
const productKey = (key) => (isId(key) ? { _id: key } : { slug: clip(key, 100).toLowerCase() });
const publicReview = (r) => ({ name: r.name || "Customer", rating: r.rating, comment: r.comment || "", createdAt: r.createdAt });
const boughtIt = (userId, productId) =>
  OnDemandOrder.exists({ user: userId, paymentStatus: { $in: ["Paid", "Refunded"] }, "items.product": productId });

// GET /api/ondemand/products/:key/reviews - newest first
router.get("/products/:key/reviews", async (req, res) => {
  try {
    const product = await OnDemandProduct.findOne({ ...productKey(req.params.key), isDeleted: { $ne: true }, active: true }).select("reviews rating reviewsCount").lean();
    if (!product) return res.status(404).json({ message: "Product not found." });
    const reviews = [...(product.reviews || [])].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 100).map(publicReview);
    return res.json({ rating: product.rating || 0, reviewsCount: product.reviewsCount || 0, reviews });
  } catch (error) {
    return sendError(res, error, "Could not load the reviews.");
  }
});

// GET /api/ondemand/products/:key/my-review - can this customer review it, and their review
router.get("/products/:key/my-review", protect, async (req, res) => {
  try {
    const product = await OnDemandProduct.findOne({ ...productKey(req.params.key), isDeleted: { $ne: true } }).select("_id reviews").lean();
    if (!product) return res.status(404).json({ message: "Product not found." });
    const mine = (product.reviews || []).find((r) => String(r.user) === String(req.user));
    const canReview = Boolean(mine) || Boolean(await boughtIt(req.user, product._id));
    return res.json({ canReview, review: mine ? publicReview(mine) : null });
  } catch (error) {
    return sendError(res, error, "Could not load your review.");
  }
});

// POST /api/ondemand/products/:key/reviews { rating 1-5, comment }
router.post("/products/:key/reviews", protect, async (req, res) => {
  try {
    const rating = Math.round(Number(req.body?.rating));
    if (!(rating >= 1 && rating <= 5)) return res.status(400).json({ message: "Choose 1 to 5 stars." });
    const comment = clip(req.body?.comment, 1000);
    const product = await OnDemandProduct.findOne({ ...productKey(req.params.key), isDeleted: { $ne: true }, active: true });
    if (!product) return res.status(404).json({ message: "Product not found." });
    const already = product.reviews.find((r) => String(r.user) === String(req.user));
    if (!already && !(await boughtIt(req.user, product._id))) {
      return res.status(403).json({ message: "You can review this once you've bought it." });
    }
    const user = await User.findById(req.user).select("name").lean();
    const name = clip(String(user?.name || "").split(/\s+/)[0] || "Customer", 80);
    product.reviews = [
      ...product.reviews.filter((r) => String(r.user) !== String(req.user)),
      { user: req.user, name, rating, comment, createdAt: new Date() }
    ];
    Object.assign(product, reviewSummary(product.reviews));
    await product.save();
    return res.json({ rating: product.rating, reviewsCount: product.reviewsCount, review: publicReview(product.reviews[product.reviews.length - 1]) });
  } catch (error) {
    return sendError(res, error, "Could not save your review.");
  }
});

// POST /api/ondemand/quote - the price of a bundle, with delivery when an address is given
router.post("/quote", protect, async (req, res) => {
  try {
    const { priced } = await priceRequest(req.body, { withShipping: false });
    return res.json(priced);
  } catch (error) {
    return sendError(res, error, "Could not work out the price.");
  }
});

// POST /api/ondemand/checkout - saves the order (awaiting payment) and opens a Razorpay order
router.post("/checkout", protect, paymentRateLimiter, async (req, res) => {
  try {
    const { priced, storeSettings, shipping } = await priceRequest(req.body, { withShipping: true });
    const user = await User.findById(req.user).select("name email").lean();
    const billingRaw = req.body?.billing || {};
    const gstin = clip(billingRaw.gstin, 15).toUpperCase();
    if (gstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) {
      return res.status(400).json({ message: "Please check the GSTIN." });
    }
    const business = storeSettings.businessDetails || {};

    const order = await OnDemandOrder.create({
      user: req.user,
      mode: priced.mode,
      device: priced.device || undefined,
      items: priced.lines,
      shipping: { ...shipping, email: shipping.email || user?.email || "" },
      billing: gstin
        ? { ...cleanAddress(billingRaw.sameAsShipping === false ? billingRaw : shipping), gstin, businessName: clip(billingRaw.businessName, 160) }
        : {},
      subtotal: priced.subtotal,
      deliveryCharge: priced.deliveryCharge,
      gstAmount: priced.gstAmount,
      total: priced.total,
      taxDetails: priced.taxDetails,
      expectedDelivery: priced.expectedDelivery || undefined,
      statusHistory: [{ status: "Awaiting payment", by: "customer" }],
      sellerDetails: {
        legalName: text(business.legalName),
        gstin: text(business.gstin),
        address: text(business.address),
        state: text(business.state),
        stateCode: text(business.stateCode),
        email: text(business.email)
      }
    });

    const minor = toMinorUnits(priced.total, "INR");
    if (!Number.isInteger(minor) || minor < 100) {
      await OnDemandOrder.deleteOne({ _id: order._id });
      return res.status(400).json({ message: "The order total is too small to pay online." });
    }

    let rzpOrder;
    try {
      rzpOrder = await getRazorpayClient().orders.create({
        amount: minor,
        currency: "INR",
        receipt: `od_${String(order._id).slice(-12)}`,
        payment_capture: 1,
        notes: { source: "ondemand", onDemandOrderId: String(order._id) }
      });
    } catch (gatewayError) {
      // Nothing was charged: drop the unpaid order so it doesn't linger
      await OnDemandOrder.deleteOne({ _id: order._id });
      console.error("[OnDemand] Razorpay order failed:", gatewayError?.error?.description || gatewayError?.statusCode || gatewayError?.message);
      return res.status(502).json({ message: "Payment could not be started. Please try again." });
    }
    await OnDemandOrder.updateOne({ _id: order._id }, { $set: { "paymentMeta.razorpayOrderId": rzpOrder.id } });

    return res.status(201).json({
      orderId: order._id,
      razorpayOrderId: rzpOrder.id,
      amount: rzpOrder.amount,
      currency: rzpOrder.currency,
      total: priced.total,
      customer: { name: shipping.name, email: shipping.email || user?.email || "", phone: shipping.phone }
    });
  } catch (error) {
    return sendError(res, error, "Could not start the checkout.");
  }
});

// POST /api/ondemand/checkout/confirm - checks the payment with Razorpay and confirms the order
router.post("/checkout/confirm", protect, paymentRateLimiter, async (req, res) => {
  try {
    const orderId = text(req.body?.orderId);
    if (!isId(orderId)) return res.status(400).json({ message: "Invalid order." });
    const order = await OnDemandOrder.findOne({ _id: orderId, user: req.user }).lean();
    if (!order) return res.status(404).json({ message: "Order not found." });
    if (order.paymentStatus === "Paid") return res.json({ ok: true, orderId: order._id });

    const razorpayOrderId = text(req.body?.razorpayOrderId);
    if (!razorpayOrderId || razorpayOrderId !== order.paymentMeta?.razorpayOrderId) {
      return res.status(400).json({ message: "This payment doesn't belong to this order." });
    }

    const check = await verifyRazorpayPaymentForOrder({
      razorpayOrderId,
      razorpayPaymentId: text(req.body?.razorpayPaymentId),
      razorpaySignature: text(req.body?.razorpaySignature),
      expectedAmount: order.total,
      expectedCurrency: "INR"
    });
    if (!check.ok) {
      console.warn("[OnDemand] Payment check failed", { orderId, reason: check.reason });
      return res.status(400).json({ message: "We couldn't confirm the payment. If money was taken, it will be matched to your order shortly." });
    }
    await recordOnDemandPayment(order, check.payment, { by: "customer" });
    return res.json({ ok: true, orderId: order._id });
  } catch (error) {
    return sendError(res, error, "Could not confirm the payment.");
  }
});

const MAX_WISHLIST = 100;

// The customer's OnDemand wishlist, with the products still on offer
async function wishlistProducts(userId) {
  const doc = await OnDemandWishlist.findOne({ user: userId }).lean();
  const ids = (doc?.products || []).map(String);
  if (!ids.length) return [];
  const found = await OnDemandProduct.find({ _id: { $in: ids }, active: true, isDeleted: { $ne: true } }).select(PUBLIC_PRODUCT_FIELDS).lean();
  const now = new Date();
  const byId = new Map(found.map((p) => [String(p._id), forShop(p, now)]));
  return ids.map((id) => byId.get(id)).filter(Boolean);
}

// GET /api/ondemand/wishlist
router.get("/wishlist", protect, async (req, res) => {
  try {
    return res.json({ products: await wishlistProducts(req.user) });
  } catch (error) {
    return sendError(res, error, "Could not load your wishlist.");
  }
});

// POST /api/ondemand/wishlist/:id - add a product
router.post("/wishlist/:id", protect, async (req, res) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: "Invalid product." });
    const exists = await OnDemandProduct.exists({ _id: req.params.id, active: true, isDeleted: { $ne: true } });
    if (!exists) return res.status(404).json({ message: "Product not found." });
    const doc = await OnDemandWishlist.findOne({ user: req.user }).lean();
    if ((doc?.products || []).length >= MAX_WISHLIST && !(doc.products || []).some((p) => String(p) === req.params.id)) {
      return res.status(400).json({ message: `Your OnDemand wishlist can hold up to ${MAX_WISHLIST} products.` });
    }
    await OnDemandWishlist.updateOne({ user: req.user }, { $addToSet: { products: req.params.id } }, { upsert: true });
    return res.json({ products: await wishlistProducts(req.user) });
  } catch (error) {
    return sendError(res, error, "Could not add it to your wishlist.");
  }
});

// DELETE /api/ondemand/wishlist/:id - remove a product
router.delete("/wishlist/:id", protect, async (req, res) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: "Invalid product." });
    await OnDemandWishlist.updateOne({ user: req.user }, { $pull: { products: req.params.id } });
    return res.json({ products: await wishlistProducts(req.user) });
  } catch (error) {
    return sendError(res, error, "Could not remove it from your wishlist.");
  }
});

const MAX_SAVED_BUNDLES = 10;

// A saved bundle with its price now (or why it can't be bought any more)
async function describeSaved(saved, { settings, products }) {
  const selection = { ...saved.selection, courses: (saved.selection?.courses || []).map((c) => ({ ...c })) };
  try {
    const priced = priceOnDemandBundle({ settings, products, selection });
    return { _id: saved._id, createdAt: saved.createdAt, selection, quote: priced, problem: "" };
  } catch (error) {
    return { _id: saved._id, createdAt: saved.createdAt, selection, quote: null, problem: error.message || "This bundle can't be bought as it is." };
  }
}

// GET /api/ondemand/bundles - the customer's saved bundles, priced now
router.get("/bundles", protect, async (req, res) => {
  try {
    const saved = await OnDemandSavedBundle.find({ user: req.user }).sort({ createdAt: -1 }).limit(MAX_SAVED_BUNDLES).lean();
    if (!saved.length) return res.json({ bundles: [] });
    const ids = [...new Set(saved.flatMap((b) => (b.selection?.courses || []).map((c) => c.product)).filter(isId))];
    const [{ saved: settings }, products] = await Promise.all([
      loadOnDemandSettings(),
      OnDemandProduct.find({ _id: { $in: ids }, isDeleted: { $ne: true } }).lean()
    ]);
    const bundles = await Promise.all(saved.map((b) => describeSaved(b, { settings: settings || {}, products })));
    return res.json({ bundles });
  } catch (error) {
    return sendError(res, error, "Could not load your saved bundles.");
  }
});

// POST /api/ondemand/bundles - save a bundle to the cart (checked by pricing it)
router.post("/bundles", protect, async (req, res) => {
  try {
    const count = await OnDemandSavedBundle.countDocuments({ user: req.user });
    if (count >= MAX_SAVED_BUNDLES) {
      return res.status(400).json({ message: `You can keep up to ${MAX_SAVED_BUNDLES} OnDemand items in your cart.` });
    }
    const { priced } = await priceRequest(req.body, { withShipping: false });
    const selection = cleanSelection(req.body);
    const bundle = await OnDemandSavedBundle.create({
      user: req.user,
      selection: { ...selection, sourceProduct: clip(req.body?.selection?.sourceProduct, 24) }
    });
    return res.status(201).json({ bundle: { _id: bundle._id, selection: bundle.selection, quote: priced, problem: "" } });
  } catch (error) {
    return sendError(res, error, "Could not save the bundle.");
  }
});

// DELETE /api/ondemand/bundles/:id
router.delete("/bundles/:id", protect, async (req, res) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: "Invalid bundle." });
    await OnDemandSavedBundle.deleteOne({ _id: req.params.id, user: req.user });
    return res.json({ ok: true });
  } catch (error) {
    return sendError(res, error, "Could not remove the bundle.");
  }
});

// GET /api/ondemand/my-orders - the customer's paid OnDemand orders, newest first
router.get("/my-orders", protect, async (req, res) => {
  try {
    const orders = await OnDemandOrder.find({ user: req.user, paymentStatus: { $in: ["Paid", "Refunded"] } })
      .select("-sellerDetails -adminNote -taxDetails -printedBy")
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    return res.json({ orders });
  } catch (error) {
    return sendError(res, error, "Could not load your orders.");
  }
});

// GET /api/ondemand/my-orders/:id/invoice - the tax invoice PDF, once issued
router.get("/my-orders/:id/invoice", protect, async (req, res) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: "Invalid order." });
    const order = await OnDemandOrder.findOne({ _id: req.params.id, user: req.user }).lean();
    if (!order) return res.status(404).json({ message: "Order not found." });
    if (!order.invoiceNumber) return res.status(409).json({ message: "The invoice is issued when your order is dispatched." });
    const user = await User.findById(order.user).select("name email").lean();
    const pdf = await onDemandInvoicePdf(order, user);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="Invoice-${order.invoiceNumber.replace(/\//g, "-")}.pdf"`);
    return res.send(pdf);
  } catch (error) {
    return sendError(res, error, "Could not make the invoice.");
  }
});

// ── Admin: settings ──────────────────────────────────────────────────────────

router.get("/admin/settings", adminOnly, async (req, res) => {
  try {
    const { settings } = await loadOnDemandSettings();
    return res.json({ settings });
  } catch (error) {
    return sendError(res, error, "Could not load the OnDemand settings.");
  }
});

router.put("/admin/settings", adminOnly, async (req, res) => {
  try {
    const settings = normalizeOnDemandSettings(req.body?.settings || {});
    if (!settings.devices.length) return res.status(400).json({ message: "Add at least one device with a type and a storage size." });
    const saved = await OnDemandSettings.findOneAndUpdate({}, { $set: settings }, { upsert: true, returnDocument: "after", runValidators: true }).lean();
    await logAdminAction({ req, action: "ondemand.settings.update", entityType: "ondemand_settings", entityId: String(saved._id), entityLabel: "OnDemand settings", summary: "OnDemand devices and prices updated" });
    return res.json({ settings: normalizeOnDemandSettings(saved) });
  } catch (error) {
    return sendError(res, error, "Could not save the OnDemand settings.");
  }
});

// ── Admin: analytics (the OnDemand tab of Sales Analytics) ──────────────────

// GET /api/ondemand/admin/analytics?from=YYYY-MM-DD&to=YYYY-MM-DD (India dates)
router.get("/admin/analytics", adminOnly, async (req, res) => {
  try {
    const range = parseReportRange(req.query.from, req.query.to);
    if (range.error) return res.status(400).json({ message: range.error });
    const { startDate, endDate } = range;
    const lengthMs = endDate.getTime() - startDate.getTime();
    const previousStart = new Date(startDate.getTime() - lengthMs - 1);
    const previousEnd = new Date(startDate.getTime() - 1);
    const select = "createdAt total deliveryCharge paymentStatus paymentMeta.paidAt paymentMeta.refundedAmount shippedAt status device shipping.state items.kind items.product items.name items.price items.quantity items.printCount";
    const paid = { paymentStatus: { $in: ["Paid", "Refunded"] } };
    const [orders, previousOrders, unpaid, open] = await Promise.all([
      OnDemandOrder.find({ ...paid, createdAt: { $gte: startDate, $lte: endDate } }).select(select).lean(),
      OnDemandOrder.find({ ...paid, createdAt: { $gte: previousStart, $lte: previousEnd } }).select(select).lean(),
      OnDemandOrder.find({ paymentStatus: { $nin: ["Paid", "Refunded"] }, status: "Awaiting payment", createdAt: { $gte: startDate, $lte: endDate } }).select("total").lean(),
      OnDemandOrder.find({ paymentStatus: "Paid", status: { $in: ["Placed", "Preparing device"] } }).select(select).lean()
    ]);
    return res.json({ success: true, ...computeOnDemandAnalytics({ orders, previousOrders, unpaid, open, startDate, endDate }) });
  } catch (error) {
    return sendError(res, error, "Could not work out the OnDemand figures.");
  }
});

// ── Admin: finance (the OnDemand tab of Finance & Taxes) ────────────────────

const FINANCE_FIELDS = "invoiceNumber invoiceIssuedAt creditNote createdAt total paymentStatus paymentMeta billing shipping taxDetails items.kind items.name items.hsnSac items.gstRate items.tax user";

async function financeOrders(period) {
  const [invoiceOrders, creditOrders] = await Promise.all([
    OnDemandOrder.find({ invoiceNumber: { $exists: true, $ne: null }, invoiceIssuedAt: { $gte: period.start, $lt: period.endExclusive } })
      .select(FINANCE_FIELDS).populate("user", "name email").lean(),
    OnDemandOrder.find({ "creditNote.number": { $exists: true, $ne: null }, "creditNote.issuedAt": { $gte: period.start, $lt: period.endExclusive } })
      .select(FINANCE_FIELDS).populate("user", "name email").lean()
  ]);
  return { invoiceOrders, creditOrders };
}

// GET /api/ondemand/admin/finance?from=YYYY-MM-DD&to=YYYY-MM-DD - invoices, credit notes and GST.
// Totals and the GST summary cover the whole (filtered) period; the invoice and credit note
// lists come a page at a time: &page=&q= for invoices, &cnPage= for credit notes.
router.get("/admin/finance", adminOnly, async (req, res) => {
  try {
    const period = parsePeriod(req.query);
    if (period.error) return res.status(400).json({ message: period.error });
    const filters = parseFilters(req.query);
    const [allOrders, storeSettings] = await Promise.all([financeOrders(period), StoreSettings.findOne().select("businessDetails").lean()]);
    const { states, ...orders } = filterFinanceOrders(allOrders, filters);
    // Paid orders not invoiced yet: invoices are issued when an order ships
    const notInvoiced = await OnDemandOrder.countDocuments({ paymentStatus: "Paid", invoiceNumber: null, "paymentMeta.paidAt": { $gte: period.start, $lt: period.endExclusive } });
    const { summary, gst, invoices, creditNotes } = computeOnDemandFinance(orders);
    const q = String(req.query.q || "").trim().slice(0, 100);
    res.setHeader("Cache-Control", "no-store");
    return res.json({
      success: true,
      period: { from: period.from, to: period.to },
      businessState: storeSettings?.businessDetails?.state || "",
      notInvoiced,
      filters,
      states,
      summary,
      gst,
      q,
      invoices: { ...pageOf(searchRows(invoices, q, INVOICE_SEARCH), req.query.page), all: invoices.length },
      creditNotes: pageOf(creditNotes, req.query.cnPage)
    });
  } catch (error) {
    return sendError(res, error, "Could not work out the OnDemand finance figures.");
  }
});

// GET /api/ondemand/admin/finance/export?report=sales|lines|gst|credit-notes&from=&to=
router.get("/admin/finance/export", adminOnly, async (req, res) => {
  try {
    const period = parsePeriod(req.query);
    if (period.error) return res.status(400).json({ message: period.error });
    const report = Object.prototype.hasOwnProperty.call(FINANCE_REPORTS, req.query.report) ? req.query.report : "sales";
    const filters = parseFilters(req.query);
    const { states: _states, ...orders } = filterFinanceOrders(await financeOrders(period), filters);
    const csv = onDemandFinanceCsv(report, orders);
    const filterNote = Object.entries(filters).map(([k, v]) => `${k}=${v}`).join(", ");
    await logAdminAction({ req, action: "ondemand.finance.export", entityType: "ondemand_finance", entityId: report, entityLabel: FINANCE_REPORTS[report], summary: `OnDemand ${report} report ${period.from} to ${period.to}${filterNote ? ` (${filterNote})` : ""}` });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="OnDemand_${report}_${period.from}_to_${period.to}.csv"`);
    return res.send(csv);
  } catch (error) {
    return sendError(res, error, "Could not download the report.");
  }
});

// GET /api/ondemand/admin/finance/daily?from=&to=[&format=csv] - sales, refunds and invoices per day
router.get("/admin/finance/daily", adminOnly, async (req, res) => {
  try {
    const period = parsePeriod(req.query);
    if (period.error) return res.status(400).json({ message: period.error });
    const range = { $gte: period.start, $lt: period.endExclusive };
    const fields = "total createdAt paymentStatus paymentMeta invoiceIssuedAt items.kind items.quantity";
    const [paidOrders, refundedOrders, invoicedOrders] = await Promise.all([
      OnDemandOrder.find({ paymentStatus: { $in: ["Paid", "Refunded"] }, $or: [{ "paymentMeta.paidAt": range }, { "paymentMeta.paidAt": null, createdAt: range }] }).select(fields).lean(),
      OnDemandOrder.find({ "paymentMeta.refundedAmount": { $gt: 0 }, "paymentMeta.refundedAt": range }).select(fields).lean(),
      OnDemandOrder.find({ invoiceNumber: { $exists: true, $ne: null }, invoiceIssuedAt: range }).select(fields).lean()
    ]);
    const result = dailySales(period, { paidOrders, refundedOrders, invoicedOrders });
    if (req.query.format === "csv") {
      await logAdminAction({ req, action: "ondemand.finance.export", entityType: "ondemand_finance", entityId: "daily", entityLabel: "OnDemand daily sales", summary: `OnDemand daily sales ${period.from} to ${period.to}` });
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="OnDemand_daily_sales_${period.from}_to_${period.to}.csv"`);
      return res.send(dailySalesCsv(result));
    }
    res.setHeader("Cache-Control", "no-store");
    return res.json({ success: true, period: { from: period.from, to: period.to }, ...result });
  } catch (error) {
    return sendError(res, error, "Could not work out the OnDemand daily sales.");
  }
});

// GET /api/ondemand/admin/finance/reconcile?from=&to=[&show=issues|all&page=][&refresh=1][&format=csv]
// OnDemand orders against Razorpay. Only reads from Razorpay; DSG's payments on the same account
// are skipped. Totals cover the whole check; the rows come a page at a time. A check is kept for
// 15 minutes so paging doesn't call Razorpay again; refresh=1 checks again.
router.get("/admin/finance/reconcile", adminOnly, async (req, res) => {
  try {
    const period = parsePeriod(req.query);
    if (period.error) return res.status(400).json({ message: period.error });
    if (period.endExclusive - period.start > 93 * 86400000) return res.status(400).json({ message: "Check at most three months at a time against Razorpay." });
    const cacheKey = `${req.user?._id}|${period.from}|${period.to}`;
    let check = req.query.refresh === "1" ? null : cachedCheck(cacheKey);
    if (!check) {
      let fetched;
      try {
        fetched = await fetchRazorpay(getRazorpayClient(), period);
      } catch (gatewayError) {
        console.error("[OnDemand] Razorpay check failed:", gatewayError?.error?.description || gatewayError?.statusCode || gatewayError?.message);
        return res.status(502).json({ message: "Couldn't reach Razorpay. Try again in a minute." });
      }
      const range = { $gte: period.start, $lt: period.endExclusive };
      const rzpOrderIds = [...new Set(fetched.payments.map((p) => p.order_id).filter(Boolean))];
      const paymentIds = fetched.payments.map((p) => p.id).filter(Boolean);
      const orders = await OnDemandOrder.find({
        $or: [
          { "paymentMeta.razorpayOrderId": { $in: rzpOrderIds } },
          { "paymentMeta.razorpayPaymentId": { $in: paymentIds } },
          { paymentStatus: { $in: ["Paid", "Refunded"] }, "paymentMeta.paidAt": range }
        ]
      }).select("total createdAt paymentStatus paymentMeta invoiceNumber shipping.name user").populate("user", "name").lean();
      check = { result: reconcile({ payments: fetched.payments, orders, onDemandRzpOrderIds: fetched.onDemandRzpOrderIds, period }), truncated: fetched.truncated, checkedAt: new Date().toISOString() };
      keepCheck(cacheKey, check);
    }
    const { result } = check;
    if (req.query.format === "csv") {
      await logAdminAction({ req, action: "ondemand.finance.export", entityType: "ondemand_finance", entityId: "reconcile", entityLabel: "OnDemand Razorpay check", summary: `OnDemand Razorpay check ${period.from} to ${period.to}` });
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="OnDemand_razorpay_check_${period.from}_to_${period.to}.csv"`);
      return res.send(reconcileCsv(result));
    }
    res.setHeader("Cache-Control", "no-store");
    const show = req.query.show === "all" ? "all" : "issues";
    const issueRows = result.rows.filter((r) => r.issues.length);
    return res.json({
      success: true,
      period: { from: period.from, to: period.to },
      truncated: check.truncated,
      checkedAt: check.checkedAt,
      totals: result.totals,
      counts: { issues: issueRows.length, all: result.rows.length },
      show,
      ...pageOf(show === "all" ? result.rows : issueRows, req.query.page)
    });
  } catch (error) {
    return sendError(res, error, "Could not check OnDemand payments against Razorpay.");
  }
});

// ── Admin: device stock ──────────────────────────────────────────────────────

// GET /api/ondemand/admin/stock - every device size with its stock, and the recent history
router.get("/admin/stock", adminOnly, async (req, res) => {
  try {
    const { settings } = await loadOnDemandSettings();
    const [rows, log] = await Promise.all([stockRows(settings), OnDemandStockLog.find().sort({ createdAt: -1 }).limit(100).lean()]);
    return res.json({ rows, log, lowAt: settings.stock.lowAt });
  } catch (error) {
    return sendError(res, error, "Could not load the stock.");
  }
});

// POST /api/ondemand/admin/stock - { deviceKey, typeKey, storage, set | add | track: false, note }
router.post("/admin/stock", adminOnly, async (req, res) => {
  try {
    const { settings } = await loadOnDemandSettings();
    const body = req.body || {};
    const who = (await User.findById(req.user).select("email").lean())?.email || "admin";
    const row = await adjustStock(settings, {
      deviceKey: text(body.deviceKey),
      typeKey: text(body.typeKey),
      storage: text(body.storage),
      set: body.set,
      add: body.add,
      track: body.track,
      note: body.note
    }, who);
    await logAdminAction({ req, action: "ondemand.stock.update", entityType: "ondemand_stock", entityId: `${row.deviceKey}/${row.typeKey}/${row.storage}`, entityLabel: `${row.typeKey} ${row.storage}`, summary: body.track === false ? "Stopped tracking stock" : body.set !== undefined ? `Stock counted: ${body.set}` : `Stock received: ${body.add}` });
    const rows = await stockRows(settings);
    return res.json({ rows });
  } catch (error) {
    if (error?.status === 400) return res.status(400).json({ message: error.message });
    return sendError(res, error, "Could not update the stock.");
  }
});

// ── Admin: products ──────────────────────────────────────────────────────────

const LEVELS = ["", "Beginner", "Intermediate", "Advanced", "All levels"];
const isImageLink = (v) => /^https:\/\//i.test(v) || v.startsWith("/");
const money2 = (v) => Math.round(v * 100) / 100;
const nonNegative = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? money2(n) : 0;
};
const lines = (v, max, each) =>
  (Array.isArray(v) ? v : String(v || "").split(/\r?\n/))
    .map((x) => clip(x, each))
    .filter(Boolean)
    .slice(0, max);

function cleanProduct(body = {}) {
  const price = Number(body.price);
  const errors = [];
  const name = clip(body.name, 200);
  if (!name) errors.push("Enter the product name.");
  if (!Number.isFinite(price) || price < 0) errors.push("Enter a price of 0 or more.");
  const image = clip(body.image, 600);
  if (image && !isImageLink(image)) errors.push("The image must be an https:// link.");
  const images = lines(body.images, 8, 600);
  if (images.some((i) => !isImageLink(i))) errors.push("Gallery images must be https:// links.");
  const trailerUrl = clip(body.trailerUrl, 600);
  if (trailerUrl && !/^https:\/\//i.test(trailerUrl)) errors.push("The trailer must be an https:// link.");
  const mrp = nonNegative(body.mrp);
  const sale = cleanSale(body, price, errors);
  if (mrp && Number.isFinite(price) && mrp <= price) errors.push("The M.R.P. must be more than the price, or left empty.");
  const level = LEVELS.includes(text(body.level)) ? text(body.level) : "";
  const sizeGb = Number(body.sizeGb);
  return {
    errors,
    value: {
      name,
      description: clip(body.description, 4000),
      image,
      images: images.filter((i) => i !== image),
      category: clip(body.category, 80),
      price: money2(Number.isFinite(price) ? price : 0),
      mrp,
      teacherName: clip(body.teacherName, 120),
      level,
      genre: clip(body.genre, 60),
      aboutPoints: lines(body.aboutPoints, 12, 300),
      trailerUrl,
      sku: clip(body.sku, 40),
      salePrice: sale.price,
      saleStart: sale.start,
      saleEnd: sale.end,
      // Stored in GB; sizes entered in MB arrive as fractions (1 GB = 1024 MB), kept to ~0.1 MB
      sizeGb: Number.isFinite(sizeGb) && sizeGb > 0 ? Math.max(0.0001, Math.round(sizeGb * 10000) / 10000) : 0,
      allowedDevices: (Array.isArray(body.allowedDevices) ? body.allowedDevices : []).map((k) => clip(k, 60)).filter(Boolean).slice(0, 20),
      // One size per device where it differs; empty ones fall back to the size above
      deviceSizes: (Array.isArray(body.deviceSizes) ? body.deviceSizes : [])
        .map((d) => ({ device: clip(d?.device, 60), sizeGb: Number(d?.sizeGb) }))
        .filter((d, i, all) => d.device && Number.isFinite(d.sizeGb) && d.sizeGb > 0 && all.findIndex((x) => x.device === d.device) === i)
        .map((d) => ({ device: d.device, sizeGb: Math.max(0.0001, Math.round(d.sizeGb * 10000) / 10000) }))
        .slice(0, 20),
      printableAvailable: body.printableAvailable === true,
      printablePrices: {
        softbind: nonNegative(body.printablePrices?.softbind),
        hardbind: nonNegative(body.printablePrices?.hardbind)
      },
      printWeightGrams: Math.min(20000, Math.round(nonNegative(body.printWeightGrams))),
      active: body.active !== false,
      sortOrder: Number.isFinite(Number(body.sortOrder)) ? Math.trunc(Number(body.sortOrder)) : 0
    }
  };
}

// A sale: a price below the regular one, with optional start and end dates
function cleanSale(body, price, errors) {
  const salePrice = nonNegative(body.salePrice);
  // A date alone (YYYY-MM-DD) is an India day: the sale starts at its start, ends at its end
  const date = (v, endOfDay) => {
    if (!v) return null;
    const raw = String(v).trim();
    const d = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T${endOfDay ? "23:59:59.999" : "00:00:00"}+05:30`) : new Date(raw);
    return Number.isNaN(d.getTime()) ? undefined : d;
  };
  const start = date(body.saleStart, false);
  const end = date(body.saleEnd, true);
  if (start === undefined || end === undefined) errors.push("Check the sale dates.");
  if (salePrice > 0 && Number.isFinite(price) && salePrice >= price) errors.push("The sale price must be less than the price.");
  if (start && end && end <= start) errors.push("The sale must end after it starts.");
  return { price: salePrice, start: start || null, end: end || null };
}

// ── Fill an OnDemand product from a Sanskrit From Home course ──────────────────
// Search by course id, SFH web address or name (our organisation's courses only)
router.get("/admin/sfh-courses", adminOnly, async (req, res) => {
  try {
    const courses = await listSfhCourses();
    res.setHeader("Cache-Control", "no-store");
    return res.json({ courses: searchSfhCourses(courses, String(req.query?.q || "").slice(0, 200), 20) });
  } catch (err) {
    return res.status(502).json({ message: err?.message || "Could not load Sanskrit From Home courses." });
  }
});

// The form values for one course; its picture is copied into DSG's media storage
router.post("/admin/sfh-courses/:courseId/fill", adminOnly, async (req, res) => {
  try {
    const course = findSfhCourse(await listSfhCourses(), String(req.params.courseId || "").slice(0, 300));
    if (!course) return res.status(404).json({ message: "No Sanskrit From Home course with that ID." });

    let image = "";
    let imageNote = "";
    if (course.imageUrl) {
      try {
        image = await copyCourseImage(course.imageUrl, { store: putPublicObject });
      } catch (err) {
        imageNote = err?.message || "The picture could not be copied";
      }
    }
    return res.json({
      bundleId: course.bundleId,
      name: course.name,
      description: course.description,
      teacherName: course.teacherName,
      level: course.level,
      sfhLevel: course.sfhLevel,
      genre: course.genre,
      aboutPoints: course.aboutPoints,
      status: course.status,
      image,
      imageNote
    });
  } catch (err) {
    return res.status(502).json({ message: err?.message || "Could not load the Sanskrit From Home course." });
  }
});

router.get("/admin/products", adminOnly, async (req, res) => {
  try {
    const products = await OnDemandProduct.find({ isDeleted: { $ne: true } }).sort({ sortOrder: 1, name: 1 }).limit(1000).lean();
    return res.json({ products });
  } catch (error) {
    return sendError(res, error, "Could not load the OnDemand products.");
  }
});

router.post("/admin/products", adminOnly, async (req, res) => {
  try {
    const { errors, value } = cleanProduct(req.body);
    if (errors.length) return res.status(400).json({ message: errors[0], errors });
    const product = await OnDemandProduct.create({ ...value, slug: await uniqueOnDemandSlug(OnDemandProduct, value.name) });
    await logAdminAction({ req, action: "ondemand.product.create", entityType: "ondemand_product", entityId: String(product._id), entityLabel: product.name, summary: "OnDemand product added" });
    return res.status(201).json({ product });
  } catch (error) {
    return sendError(res, error, "Could not add the product.");
  }
});

router.put("/admin/products/:id", adminOnly, async (req, res) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: "Invalid product." });
    const { errors, value } = cleanProduct(req.body);
    if (errors.length) return res.status(400).json({ message: errors[0], errors });
    let product = await OnDemandProduct.findOneAndUpdate({ _id: req.params.id, isDeleted: { $ne: true } }, { $set: value }, { returnDocument: "after" }).lean();
    if (!product) return res.status(404).json({ message: "Product not found." });
    // The link name stays as it is when renamed, so shared links keep working
    if (!product.slug) {
      product = await OnDemandProduct.findByIdAndUpdate(product._id, { $set: { slug: await uniqueOnDemandSlug(OnDemandProduct, product.name, product._id) } }, { returnDocument: "after" }).lean();
    }
    await logAdminAction({ req, action: "ondemand.product.update", entityType: "ondemand_product", entityId: String(product._id), entityLabel: product.name, summary: "OnDemand product updated" });
    return res.json({ product });
  } catch (error) {
    return sendError(res, error, "Could not save the product.");
  }
});

// Book PDFs the print shop prints from. Stored privately; customers never get them.
// With S3 set up, the browser uploads straight to S3, like product images:
//   1. POST .../print-file/presign  -> a signed upload form (or { mode: "server" } without S3)
//   2. the browser posts the PDF to S3
//   3. POST .../print-file/confirm { key, fileName } -> checked and saved on the product
// Without S3 (a laptop): POST .../print-file with the PDF as the body.

async function attachPrintFile(req, product, saved, fileName) {
  const actor = await User.findById(req.user).select("name email").lean();
  const replaced = Boolean(product.printFile?.storageKey);
  product.printFile = {
    storageKey: saved.storageKey,
    fileName: clip(fileName || "book.pdf", 200),
    size: saved.size,
    pages: saved.pages,
    uploadedAt: new Date(),
    uploadedBy: actor?.name || actor?.email || ""
  };
  await product.save();
  await logPrinterEvent(req, actor ? { _id: req.user, ...actor } : null, {
    type: "print-file-uploaded",
    product: product._id,
    productName: product.name,
    detail: `${replaced ? "Replaced" : "Added"}: ${product.printFile.fileName}, ${saved.pages} pages`
  });
  await logAdminAction({
    req,
    actorName: actor?.name,
    actorEmail: actor?.email,
    action: "ondemand-print-file-uploaded",
    entityType: "ondemand-product",
    entityId: String(product._id),
    entityLabel: product.name,
    summary: `${replaced ? "Replaced" : "Added"} the print file of ${product.name} (${saved.pages} pages)`
  });
  const f = product.printFile;
  return { fileName: f.fileName, size: f.size, pages: f.pages, uploadedAt: f.uploadedAt, uploadedBy: f.uploadedBy };
}

async function productForPrintFile(req, res) {
  if (!isId(req.params.id)) {
    res.status(400).json({ message: "Invalid product." });
    return null;
  }
  const product = await OnDemandProduct.findOne({ _id: req.params.id, isDeleted: { $ne: true } });
  if (!product) res.status(404).json({ message: "Product not found." });
  return product;
}

// POST /api/ondemand/admin/products/:id/print-file/presign
router.post("/admin/products/:id/print-file/presign", adminOnly, mediaRateLimiter, async (req, res) => {
  try {
    const product = await productForPrintFile(req, res);
    if (!product) return undefined;
    if (!getMediaConfig().configured) return res.json({ mode: "server" });
    const upload = await createPresignedUpload({ kind: "print-file", contentType: "application/pdf" });
    return res.json({ mode: "s3", url: upload.url, fields: upload.fields, key: upload.key });
  } catch (error) {
    return sendError(res, error, "Could not prepare the upload.");
  }
});

// POST /api/ondemand/admin/products/:id/print-file/confirm { key, fileName }
router.post("/admin/products/:id/print-file/confirm", adminOnly, async (req, res) => {
  try {
    const product = await productForPrintFile(req, res);
    if (!product) return undefined;
    const key = String(req.body?.key || "");
    if (!isPrintFileKey(key)) return res.status(400).json({ message: "Unknown upload. Please upload the PDF again." });
    const saved = await adoptUploadedPrintFile(key);
    const printFile = await attachPrintFile(req, product, saved, req.body?.fileName);
    return res.json({ printFile });
  } catch (error) {
    if (error?.status === 400) return res.status(400).json({ message: error.message });
    return sendError(res, error, "Could not save the print file.");
  }
});

// POST /api/ondemand/admin/products/:id/print-file (body = the PDF): only without S3
router.post(
  "/admin/products/:id/print-file",
  adminOnly,
  (req, res, next) => {
    // With S3 the PDF goes straight to S3, never through this server
    if (getMediaConfig().configured) return res.status(409).json({ message: "Upload the PDF with the direct upload (refresh the page and try again)." });
    return next();
  },
  express.raw({ type: "application/pdf", limit: "80mb" }),
  async (req, res) => {
    try {
      const product = await productForPrintFile(req, res);
      if (!product) return undefined;
      const saved = await savePrintFile(req.body);
      const fileName = req.get("x-file-name") ? decodeURIComponent(req.get("x-file-name")) : "book.pdf";
      const printFile = await attachPrintFile(req, product, saved, fileName);
      return res.json({ printFile });
    } catch (error) {
      if (error?.type === "entity.too.large") return res.status(413).json({ message: "The PDF is larger than 80 MB." });
      if (error?.status === 400) return res.status(400).json({ message: error.message });
      return sendError(res, error, "Could not upload the print file.");
    }
  }
);

// DELETE /api/ondemand/admin/products/:id/print-file
router.delete("/admin/products/:id/print-file", adminOnly, async (req, res) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: "Invalid product." });
    const product = await OnDemandProduct.findOne({ _id: req.params.id, isDeleted: { $ne: true } });
    if (!product) return res.status(404).json({ message: "Product not found." });
    const name = product.printFile?.fileName || "";
    product.printFile = { storageKey: "", fileName: "", size: 0, pages: 0, uploadedAt: null, uploadedBy: "" };
    await product.save();
    const actor = await User.findById(req.user).select("name email").lean();
    await logPrinterEvent(req, actor ? { _id: req.user, ...actor } : null, {
      type: "print-file-removed",
      product: product._id,
      productName: product.name,
      detail: name
    });
    return res.json({ ok: true });
  } catch (error) {
    return sendError(res, error, "Could not remove the print file.");
  }
});

router.delete("/admin/products/:id", adminOnly, async (req, res) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: "Invalid product." });
    const who = await User.findById(req.user).select("name email").lean();
    const product = await OnDemandProduct.findOneAndUpdate(
      { _id: req.params.id, isDeleted: { $ne: true } },
      { $set: { isDeleted: true, deletedAt: new Date(), active: false, deletedBy: { name: who?.name || "", email: who?.email || "" } } },
      { returnDocument: "after" }
    ).lean();
    if (!product) return res.status(404).json({ message: "Product not found." });
    await logAdminAction({ req, action: "ondemand.product.delete", entityType: "ondemand_product", entityId: String(product._id), entityLabel: product.name, summary: "OnDemand product moved to the Recycle Bin" });
    return res.json({ ok: true });
  } catch (error) {
    return sendError(res, error, "Could not remove the product.");
  }
});

// PATCH /api/ondemand/admin/products/:id/active { active } - show or hide from the list
router.patch("/admin/products/:id/active", adminOnly, async (req, res) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: "Invalid product." });
    if (typeof req.body?.active !== "boolean") return res.status(400).json({ message: "Say whether to show or hide it." });
    const product = await OnDemandProduct.findOneAndUpdate(
      { _id: req.params.id, isDeleted: { $ne: true } },
      { $set: { active: req.body.active } },
      { returnDocument: "after" }
    ).lean();
    if (!product) return res.status(404).json({ message: "Product not found." });
    await logAdminAction({ req, action: "ondemand.product.update", entityType: "ondemand_product", entityId: String(product._id), entityLabel: product.name, summary: product.active ? "OnDemand product shown" : "OnDemand product hidden" });
    return res.json({ product });
  } catch (error) {
    return sendError(res, error, "Could not change the product.");
  }
});

// POST /api/ondemand/admin/products/:id/restore - back from the Recycle Bin, hidden until shown
router.post("/admin/products/:id/restore", adminOnly, async (req, res) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: "Invalid product." });
    const product = await OnDemandProduct.findOneAndUpdate(
      { _id: req.params.id, isDeleted: true },
      { $set: { isDeleted: false, deletedAt: null, deletedBy: { name: "", email: "" }, active: false } },
      { returnDocument: "after" }
    ).lean();
    if (!product) return res.status(404).json({ message: "Product not found in the Recycle Bin." });
    await logAdminAction({ req, action: "ondemand.product.restore", entityType: "ondemand_product", entityId: String(product._id), entityLabel: product.name, summary: "OnDemand product restored (hidden)" });
    return res.json({ product });
  } catch (error) {
    return sendError(res, error, "Could not restore the product.");
  }
});

// DELETE /api/ondemand/admin/products/:id/purge - deleted for good (only from the Recycle Bin)
router.delete("/admin/products/:id/purge", adminOnly, async (req, res) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: "Invalid product." });
    const { productsStillToPrint } = require("../utils/onDemandTrash");
    if ((await productsStillToPrint()).includes(req.params.id)) {
      return res.status(400).json({ message: "Paid orders still need this book printed. Delete it for good after they ship." });
    }
    const product = await OnDemandProduct.findOneAndDelete({ _id: req.params.id, isDeleted: true }).lean();
    if (!product) return res.status(404).json({ message: "Product not found in the Recycle Bin." });
    await logAdminAction({ req, action: "ondemand.product.purge", entityType: "ondemand_product", entityId: String(product._id), entityLabel: product.name, summary: "OnDemand product deleted for good" });
    return res.json({ ok: true });
  } catch (error) {
    return sendError(res, error, "Could not delete the product.");
  }
});

// ── Admin: orders ────────────────────────────────────────────────────────────

const STATUSES = OnDemandOrder.ORDER_STATUSES;
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function orderFilter(query = {}) {
  const filter = {};
  const status = text(query.status);
  if (STATUSES.includes(status)) filter.status = status;
  const payment = text(query.payment);
  if (OnDemandOrder.PAYMENT_STATUSES.includes(payment)) filter.paymentStatus = payment;
  else if (payment !== "all") filter.paymentStatus = { $in: ["Paid", "Refunded"] };
  const q = clip(query.q, 60);
  if (q) {
    const rx = new RegExp(escapeRegex(q.replace(/^#|^od-/i, "")), "i");
    filter.$or = [{ invoiceNumber: rx }, { "shipping.name": rx }, { "shipping.phone": rx }, { "shipping.email": rx }, { trackingNumber: rx }];
    if (/^[0-9a-f]{6,24}$/i.test(q.replace(/^#|^od-/i, ""))) {
      filter.$or.push({ $expr: { $regexMatch: { input: { $toString: "$_id" }, regex: `${escapeRegex(q.replace(/^#|^od-/i, "").toLowerCase())}$` } } });
    }
  }
  const from = query.from ? new Date(`${query.from}T00:00:00+05:30`) : null;
  const to = query.to ? new Date(`${query.to}T23:59:59.999+05:30`) : null;
  if ((from && !Number.isNaN(from.getTime())) || (to && !Number.isNaN(to.getTime()))) {
    filter.createdAt = {};
    if (from && !Number.isNaN(from.getTime())) filter.createdAt.$gte = from;
    if (to && !Number.isNaN(to.getTime())) filter.createdAt.$lte = to;
  }
  return filter;
}

router.get("/admin/orders", adminOnly, async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 25));
    const { settings } = await loadOnDemandSettings();
    const now = new Date();
    const filter = orderFilter(req.query);
    // ?sla=late|due|ok|open: paid orders not shipped yet, by how long they have waited
    const slaLevel = text(req.query.sla);
    const bySla = slaFilter(slaLevel, settings.sla, now);
    if (bySla) {
      const status = filter.status;
      const { $or: slaOr, ...slaRest } = bySla;
      Object.assign(filter, slaRest);
      if (status && OPEN_STATUSES.includes(status)) filter.status = status;
      // Keep a search ($or) and the waiting time ($or) both
      if (slaOr) {
        if (filter.$or) {
          filter.$and = [{ $or: filter.$or }, { $or: slaOr }];
          delete filter.$or;
        } else {
          filter.$or = slaOr;
        }
      }
    }
    // Oldest first when looking at what's waiting
    const sort = bySla ? { "paymentMeta.paidAt": 1, createdAt: 1 } : { createdAt: -1 };
    const [orders, total, grouped, late, due] = await Promise.all([
      OnDemandOrder.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).populate("user", "name email").select("-taxDetails -sellerDetails").lean(),
      OnDemandOrder.countDocuments(filter),
      OnDemandOrder.aggregate([{ $match: { paymentStatus: { $in: ["Paid", "Refunded"] } } }, { $group: { _id: "$status", count: { $sum: 1 } } }]),
      OnDemandOrder.countDocuments(slaFilter("late", settings.sla, now)),
      OnDemandOrder.countDocuments(slaFilter("due", settings.sla, now))
    ]);
    const counts = Object.fromEntries(STATUSES.map((s) => [s, 0]));
    for (const row of grouped) counts[row._id] = row.count;
    return res.json({
      orders: orders.map((o) => ({ ...o, sla: slaOf(o, settings.sla, now) })),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      counts,
      slaCounts: { late, due },
      sla: settings.sla
    });
  } catch (error) {
    return sendError(res, error, "Could not load OnDemand orders.");
  }
});

// GET /api/ondemand/admin/orders/pending/export - paid orders not shipped yet, oldest first (CSV)
router.get("/admin/orders/pending/export", adminOnly, async (req, res) => {
  try {
    const { settings } = await loadOnDemandSettings();
    const now = new Date();
    const orders = await OnDemandOrder.find(slaFilter("open", settings.sla, now)).sort({ "paymentMeta.paidAt": 1 }).limit(5000).populate("user", "name email phone").lean();
    await logAdminAction({ req, action: "ondemand.orders.export", entityType: "ondemand_order", entityId: "pending", entityLabel: "Pending OnDemand orders", summary: `Downloaded ${orders.length} pending OnDemand orders` });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="ondemand-pending-${new Date().toISOString().slice(0, 10)}.csv"`);
    return res.send(pendingOrdersCsv(orders, settings.sla, now));
  } catch (error) {
    return sendError(res, error, "Could not download the pending orders.");
  }
});

// GET /api/ondemand/admin/orders/export - finance register (CSV), one row per invoice line
router.get("/admin/orders/export", adminOnly, async (req, res) => {
  try {
    const filter = orderFilter({ ...req.query, payment: req.query.payment || "" });
    const orders = await OnDemandOrder.find(filter).sort({ createdAt: 1 }).limit(20000).populate("user", "name email").lean();
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="ondemand-sales-${new Date().toISOString().slice(0, 10)}.csv"`);
    return res.send(onDemandExportCsv(orders));
  } catch (error) {
    return sendError(res, error, "Could not export OnDemand orders.");
  }
});

router.get("/admin/orders/:id", adminOnly, async (req, res) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: "Invalid order." });
    const order = await OnDemandOrder.findById(req.params.id).populate("user", "name email phone").lean();
    if (!order) return res.status(404).json({ message: "Order not found." });
    return res.json({ order, statuses: STATUSES });
  } catch (error) {
    return sendError(res, error, "Could not load the order.");
  }
});

router.patch("/admin/orders/:id", adminOnly, async (req, res) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: "Invalid order." });
    const order = await OnDemandOrder.findById(req.params.id);
    if (!order) return res.status(404).json({ message: "Order not found." });

    const body = req.body || {};
    const changes = [];
    let newStatus = "";
    if (body.status !== undefined && body.status !== order.status) {
      const status = text(body.status);
      if (!STATUSES.includes(status) || status === "Awaiting payment") return res.status(400).json({ message: "Choose a valid status." });
      if (order.paymentStatus !== "Paid" && status !== "Cancelled") return res.status(400).json({ message: "This order hasn't been paid yet." });
      if ((status === "Shipped" || status === "Delivered") && !text(body.trackingNumber ?? order.trackingNumber)) {
        return res.status(400).json({ message: "Add the tracking number before marking it shipped." });
      }
      order.status = status;
      const now = new Date();
      if (status === "Shipped" && !order.shippedAt) order.shippedAt = now;
      if (status === "Delivered") {
        if (!order.shippedAt) order.shippedAt = now;
        order.deliveredAt = now;
      }
      if (status === "Cancelled") order.cancelledAt = now;
      order.statusHistory.push({ status, at: now, by: "admin", note: clip(body.statusNote, 200) });
      changes.push(`status ${status}`);
      newStatus = status;
    }
    for (const [field, max] of [["courier", 80], ["trackingNumber", 80], ["trackingUrl", 500], ["adminNote", 1000]]) {
      if (body[field] !== undefined && clip(body[field], max) !== order[field]) {
        if (field === "trackingUrl" && clip(body[field], max) && !/^https?:\/\//i.test(clip(body[field], max))) {
          return res.status(400).json({ message: "The tracking link must start with http:// or https://." });
        }
        order[field] = clip(body[field], max);
        changes.push(field);
      }
    }
    if (body.markRefunded === true && order.paymentStatus === "Paid") {
      const amount = Number(body.refundedAmount);
      if (!Number.isFinite(amount) || amount <= 0 || amount > order.total) return res.status(400).json({ message: "Enter the amount refunded in Razorpay." });
      order.paymentStatus = "Refunded";
      order.paymentMeta.refundedAmount = Math.round(amount * 100) / 100;
      order.paymentMeta.refundNote = clip(body.refundNote, 300);
      order.paymentMeta.refundedAt = new Date();
      changes.push(`refund ₹${order.paymentMeta.refundedAmount}`);
    }
    if (!changes.length) return res.json({ order: order.toObject() });

    await order.save();
    // A refund on an invoiced order gets a credit note (OCN/…) for GST
    if (changes.some((c) => c.startsWith("refund"))) {
      await OnDemandOrder.assignOnDemandCreditNote(order._id, order.paymentMeta.refundedAmount, order.paymentMeta.refundedAt || new Date());
    }
    // A cancelled or refunded order puts its device back in stock (once, and only if not shipped)
    if (newStatus === "Cancelled" || changes.some((c) => c.startsWith("refund"))) {
      const { settings: od } = await loadOnDemandSettings();
      const who = (await User.findById(req.user).select("email").lean())?.email || "admin";
      await returnStockForOrder(order.toObject(), od, newStatus === "Cancelled" ? "cancelled" : "refunded", { by: who });
    }
    await logAdminAction({ req, action: "ondemand.order.update", entityType: "ondemand_order", entityId: String(order._id), entityLabel: `OD-${String(order._id).slice(-8).toUpperCase()}`, summary: `OnDemand order: ${changes.join(", ")}` });
    const fresh = await OnDemandOrder.findById(order._id).populate("user", "name email phone").lean();
    // Tell the customer: preparing, shipped (with the invoice), delivered or cancelled
    // (not for an order that was never paid, or a move back to "Placed")
    if (["Preparing device", "Shipped", "Delivered", "Cancelled"].includes(newStatus) && ["Paid", "Refunded"].includes(fresh.paymentStatus)) {
      await notifyOnDemandOrder(fresh, newStatus);
    }
    // And when a refund is recorded (with the credit note number when there is one)
    if (changes.some((c) => c.startsWith("refund")) && fresh.paymentStatus === "Refunded") {
      await notifyOnDemandOrder(fresh, "Refunded");
    }
    return res.json({ order: fresh });
  } catch (error) {
    return sendError(res, error, "Could not update the order.");
  }
});

// POST /api/ondemand/admin/orders/:id/check-payment - looks the payment up at Razorpay
router.post("/admin/orders/:id/check-payment", adminOnly, async (req, res) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: "Invalid order." });
    const order = await OnDemandOrder.findById(req.params.id).lean();
    if (!order) return res.status(404).json({ message: "Order not found." });
    const result = await refreshOnDemandPayment(order, { by: "admin" });
    const messages = {
      NO_PAYMENT_STARTED: "The customer never reached the payment step.",
      NOT_PAID: "Razorpay has no completed payment for this order.",
      GATEWAY_LOOKUP_FAILED: "Couldn't reach Razorpay. Try again in a minute.",
      AMOUNT_MISMATCH: "Razorpay shows a different amount, so it wasn't matched. Check it in the Razorpay dashboard."
    };
    if (!result.ok) return res.status(409).json({ message: messages[result.reason] || `Not matched (${result.reason}).` });
    const fresh = await OnDemandOrder.findById(order._id).populate("user", "name email phone").lean();
    return res.json({ order: fresh, message: result.already ? "Already paid." : "Payment found and recorded." });
  } catch (error) {
    return sendError(res, error, "Could not check the payment.");
  }
});

router.get("/admin/orders/:id/invoice", adminOnly, async (req, res) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: "Invalid order." });
    const order = await OnDemandOrder.findById(req.params.id).lean();
    if (!order) return res.status(404).json({ message: "Order not found." });
    if (!order.invoiceNumber) return res.status(409).json({ message: "The invoice is issued when the order is marked shipped." });
    const user = await User.findById(order.user).select("name email").lean();
    const pdf = await onDemandInvoicePdf(order, user);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="Invoice-${order.invoiceNumber.replace(/\//g, "-")}.pdf"`);
    return res.send(pdf);
  } catch (error) {
    return sendError(res, error, "Could not make the invoice.");
  }
});

module.exports = router;
