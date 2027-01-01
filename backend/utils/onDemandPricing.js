"use strict";

/**
 * OnDemand device bundles: the customer picks a device (type and storage), the courses to
 * load on it, and optionally a printed book for each course. Everything here is worked out
 * on the server from the saved settings and products; nothing the browser sends is trusted
 * except which items were chosen.
 *
 * Tax follows DSG's finance rules (utils/tax.js): prices include GST; courses loaded on a
 * device are taxed as that device (e.g. a pendrive, HSN 8523 at 18%); printed books are
 * HSN 4901 at 0%; delivery is split over the items delivered and taxed at their rates.
 * OnDemand ships within India only for now.
 */

const { lineTax, deliveryTax } = require("./tax");
const { getDeliveryPricingDetails } = require("./deliveryPricing");
const { isInternationalCountry } = require("./productPricing");

const { currentPrice } = require("./onDemandShop");
const roundMoney = (v) => Math.round((Number(v) || 0) * 100) / 100;
const text = (v) => String(v ?? "").trim();

const BINDINGS = ["softbind", "hardbind"];
const MAX_COURSES = 60;

class OnDemandError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// The devices from the OnDemand site, with DSG's tax codes. Prices start at 0 for the admin to set.
const DEFAULT_DEVICES = [
  {
    key: "audio-device",
    label: "Audio Device",
    hsnSac: "8518",
    gstRate: 18,
    weightGrams: 150,
    courseSizeGb: 2,
    types: [
      { key: "downloadable-audio", label: "Downloadable Audio", storages: ["2 GB", "4 GB", "8 GB"] },
      { key: "preloaded-audio-player", label: "Preloaded Audio Player", storages: ["8 GB", "16 GB", "32 GB"] }
    ]
  },
  {
    key: "pendrive",
    label: "Pendrive",
    hsnSac: "8523",
    gstRate: 18,
    weightGrams: 50,
    courseSizeGb: 2,
    types: [
      { key: "standard-pendrive", label: "Standard Pendrive", storages: ["8 GB", "16 GB", "32 GB"] },
      { key: "high-speed-pendrive", label: "High Speed Pendrive", storages: ["16 GB", "32 GB", "64 GB"] }
    ]
  },
  {
    key: "ebook",
    label: "E-Book",
    hsnSac: "8523",
    gstRate: 18,
    weightGrams: 50,
    courseSizeGb: 1,
    types: [
      { key: "pdf-ebook", label: "PDF E-Book", storages: ["1 GB", "2 GB", "4 GB"] },
      { key: "interactive-ebook", label: "Interactive E-Book", storages: ["2 GB", "4 GB", "8 GB"] }
    ]
  }
];

const DEFAULT_PRINTABLE = {
  enabled: true,
  softbind: 299,
  hardbind: 499,
  hsnSac: "4901",
  gstRate: 0,
  weightGrams: 400
};

function slugKey(value, fallback) {
  const key = text(value).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return key || fallback;
}

/** "32 GB" -> 32, "512 MB" -> 0.5; 0 when it can't be read. */
const roundSize = (gb) => Math.round((Number(gb) || 0) * 10000) / 10000;

// "750 MB" under 1 GB, else "2.5 GB" (1 GB = 1024 MB)
function formatSize(gb) {
  const n = Number(gb) || 0;
  if (n > 0 && n < 1) return `${Math.max(1, Math.round(n * 1024))} MB`;
  return `${Math.round(n * 100) / 100} GB`;
}

function storageGb(label) {
  const match = text(label).toUpperCase().match(/^(\d+(?:\.\d+)?)\s*(GB|MB)$/);
  if (!match) return 0;
  const amount = Number(match[1]);
  return match[2] === "GB" ? amount : roundSize(amount / 1024);
}

function storageLabel(value) {
  const match = text(value).toUpperCase().match(/^(\d+(?:\.\d+)?)\s*(GB|MB)$/);
  return match ? `${Number(match[1])} ${match[2]}` : "";
}

const nonNegative = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? roundMoney(n) : fallback;
};

function normalizeStorages(input) {
  const list = Array.isArray(input) ? input : [];
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const label = storageLabel(typeof raw === "string" ? raw : raw?.label);
    if (!label || seen.has(label)) continue;
    seen.add(label);
    out.push({ label, gb: storageGb(label), price: nonNegative(typeof raw === "string" ? 0 : raw?.price) });
  }
  return out;
}

function normalizeDevices(input) {
  const list = Array.isArray(input) && input.length ? input : DEFAULT_DEVICES;
  const seen = new Set();
  const devices = [];
  list.forEach((d, i) => {
    const key = slugKey(d?.key || d?.label, `device-${i + 1}`);
    if (seen.has(key)) return;
    seen.add(key);
    const typeKeys = new Set();
    const types = (Array.isArray(d?.types) ? d.types : [])
      .map((t, j) => {
        const typeKey = slugKey(t?.key || t?.label, `${key}-type-${j + 1}`);
        if (typeKeys.has(typeKey)) return null;
        typeKeys.add(typeKey);
        const storages = normalizeStorages(t?.storages);
        if (!storages.length) return null;
        return { key: typeKey, label: text(t?.label) || `Type ${j + 1}`, storages };
      })
      .filter(Boolean);
    if (!types.length) return;
    const rate = Number(d?.gstRate);
    devices.push({
      key,
      label: text(d?.label) || `Device ${i + 1}`,
      hsnSac: text(d?.hsnSac).replace(/\s+/g, "") || "8523",
      gstRate: Number.isFinite(rate) && rate >= 0 && rate <= 28 ? rate : 18,
      weightGrams: nonNegative(d?.weightGrams, 50),
      courseSizeGb: Number(d?.courseSizeGb) > 0 ? roundMoney(d.courseSizeGb) : 1,
      active: d?.active !== false,
      types
    });
  });
  return devices;
}

/** Settings as checkout uses them, with defaults for anything missing. */
const wholeDays = (v, fallback, min, max) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

/**
 * When it should arrive, counted from `from` (payment): { from, to } dates, or null.
 * Out of stock adds the restock days.
 */
function deliveryWindow(settings, { backorder = false, from = new Date() } = {}) {
  const d = settings?.delivery;
  if (!d) return null;
  const extra = backorder ? Number(settings?.stock?.backorderDays) || 0 : 0;
  const day = 86400000;
  return { from: new Date(from.getTime() + (d.minDays + extra) * day), to: new Date(from.getTime() + (d.maxDays + extra) * day) };
}

function normalizeOnDemandSettings(raw = {}) {
  const printable = raw?.printable || {};
  const rate = Number(printable.gstRate);
  return {
    enabled: raw?.enabled !== false,
    intro: text(raw?.intro).slice(0, 600),
    whatsapp: {
      // Digits only, with the country code (e.g. 919480865623); anything else is dropped
      phoneNumber: (() => {
        const digits = text(raw?.whatsapp?.phoneNumber).replace(/\D/g, "");
        return digits.length >= 10 && digits.length <= 15 ? digits : "";
      })(),
      message: text(raw?.whatsapp?.message).slice(0, 300)
    },
    devices: normalizeDevices(raw?.devices),
    stock: {
      lowAt: Number.isInteger(Number(raw?.stock?.lowAt)) && Number(raw.stock.lowAt) >= 0 ? Math.min(Number(raw.stock.lowAt), 1000) : 5,
      backorderNote: text(raw?.stock?.backorderNote).slice(0, 120) || "Ships in 7–10 days",
      backorderDays: wholeDays(raw?.stock?.backorderDays, 7, 0, 60)
    },
    delivery: (() => {
      const minDays = wholeDays(raw?.delivery?.minDays, 5, 1, 60);
      return { minDays, maxDays: Math.max(minDays, wholeDays(raw?.delivery?.maxDays, 8, 1, 90)) };
    })(),
    sla: (() => {
      const amberDays = wholeDays(raw?.sla?.amberDays, 2, 1, 60);
      return { amberDays, redDays: Math.max(amberDays + 1, wholeDays(raw?.sla?.redDays, 4, 1, 90)) };
    })(),
    printable: {
      enabled: printable.enabled !== false,
      softbind: nonNegative(printable.softbind, DEFAULT_PRINTABLE.softbind),
      hardbind: nonNegative(printable.hardbind, DEFAULT_PRINTABLE.hardbind),
      hsnSac: text(printable.hsnSac).replace(/\s+/g, "") || DEFAULT_PRINTABLE.hsnSac,
      gstRate: Number.isFinite(rate) && rate >= 0 && rate <= 28 ? rate : DEFAULT_PRINTABLE.gstRate,
      weightGrams: nonNegative(printable.weightGrams, DEFAULT_PRINTABLE.weightGrams)
    }
  };
}

function findSelection(settings, { deviceKey, typeKey }) {
  const device = settings.devices.find((d) => d.key === text(deviceKey) && d.active);
  if (!device) throw new OnDemandError(400, "Please choose a device.");
  const type = device.types.find((t) => t.key === text(typeKey));
  if (!type) throw new OnDemandError(400, "Please choose the device type.");
  return { device, type };
}

/**
 * The storage size is not chosen by the customer: it is the smallest size of the type
 * that holds everything they picked (the cheaper one when two sizes are equal).
 * Null when even the biggest size is too small.
 */
function pickStorage(type, usedGb) {
  const sizes = [...(type?.storages || [])].sort((a, b) => a.gb - b.gb || a.price - b.price);
  return sizes.find((s) => s.gb >= usedGb) || null;
}

function largestStorage(type) {
  return (type?.storages || []).reduce((max, s) => (!max || s.gb > max.gb ? s : max), null);
}

/** A course can go on a device when it allows that device (no list means every device). */
function courseFitsDevice(product, deviceKey) {
  const allowed = Array.isArray(product?.allowedDevices) ? product.allowedDevices.filter(Boolean) : [];
  return !allowed.length || allowed.includes(deviceKey);
}

// The product's size on this device, else its general size, else the device's usual size
function courseSizeGb(product, device) {
  const own = (Array.isArray(product?.deviceSizes) ? product.deviceSizes : []).find((d) => d?.device === device?.key);
  if (Number(own?.sizeGb) > 0) return Number(own.sizeGb);
  return Number(product?.sizeGb) > 0 ? Number(product.sizeGb) : device.courseSizeGb;
}

/**
 * Prices a bundle. `products` are the OnDemand products the customer chose (from the
 * database); `selection` is { deviceKey, typeKey, storage, courses: [{ product, printable }] }.
 * Returns the invoice lines, delivery and totals, ready to save on the order.
 */
function priceOnDemandBundle({ settings: rawSettings, storeSettings = {}, products = [], selection = {}, shipping = null }) {
  const settings = normalizeOnDemandSettings(rawSettings);
  if (!settings.enabled) throw new OnDemandError(403, "OnDemand bundles are not available right now.");
  if (text(selection?.mode) === PRINTABLE_ONLY) {
    return pricePrintableOnly({ settings, storeSettings, products, selection, shipping });
  }

  const { device, type } = findSelection(settings, selection);
  const byId = new Map(products.map((p) => [String(p._id), p]));

  const requested = (Array.isArray(selection.courses) ? selection.courses : []).slice(0, MAX_COURSES + 1);
  if (!requested.length) throw new OnDemandError(400, "Please choose at least one product.");
  if (requested.length > MAX_COURSES) throw new OnDemandError(400, `You can choose up to ${MAX_COURSES} products.`);

  const seen = new Set();
  const courses = [];
  for (const entry of requested) {
    const id = text(entry?.product);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const product = byId.get(id);
    if (!product || product.active === false || product.isDeleted) {
      throw new OnDemandError(400, "One of the chosen products is no longer available. Please review your selection.");
    }
    if (!courseFitsDevice(product, device.key)) {
      throw new OnDemandError(400, `"${product.name}" can't be loaded on a ${device.label}.`);
    }
    const binding = BINDINGS.includes(text(entry?.printable)) ? text(entry.printable) : "";
    if (binding && (!settings.printable.enabled || product.printableAvailable !== true)) {
      throw new OnDemandError(400, `A printed book isn't available for "${product.name}".`);
    }
    courses.push({ product, binding });
  }
  if (!courses.length) throw new OnDemandError(400, "Please choose at least one product.");

  const usedGb = roundSize(courses.reduce((sum, c) => sum + courseSizeGb(c.product, device), 0));
  const storage = pickStorage(type, usedGb);
  if (!storage) {
    const biggest = largestStorage(type);
    throw new OnDemandError(400, `These products need ${formatSize(usedGb)}, but the biggest ${type.label} holds ${formatSize(biggest?.gb || 0)}. Please remove some products.`);
  }

  const { country, isLocal } = deliveryPlace(storeSettings, shipping);

  const deviceName = `${type.label} ${storage.label}`;
  const lines = [];
  const addLine = (line) => {
    const price = roundMoney(line.price);
    lines.push({ ...line, price, quantity: 1, tax: lineTax({ gross: price, rate: line.gstRate, isLocal }) });
  };

  addLine({ kind: "device", name: `${deviceName} (${device.label})`, price: storage.price, hsnSac: device.hsnSac, gstRate: device.gstRate, weightGrams: device.weightGrams });
  for (const { product, binding } of courses) {
    // Content loaded on the device is taxed as the device
    addLine({ kind: "course", product: product._id, name: `${product.name} (on ${deviceName})`, image: product.image || "", price: currentPrice(product), hsnSac: device.hsnSac, gstRate: device.gstRate, weightGrams: 0 });
    if (binding) {
      addLine({ kind: "printable", product: product._id, binding, name: `${product.name}: printed book (${binding === "hardbind" ? "hardbound" : "softbound"})`, price: printedPrice(settings, product, binding), hsnSac: settings.printable.hsnSac, gstRate: settings.printable.gstRate, weightGrams: printedWeight(settings, product) });
    }
  }

  const device_ = {
    key: device.key,
    label: device.label,
    typeKey: type.key,
    typeLabel: type.label,
    storage: storage.label,
    storageGb: storage.gb,
    usedGb,
    price: storage.price
  };
  return finishQuote({ lines, device: device_, storeSettings, shipping, country, isLocal });
}

/** One printed copy's weight in grams: the course's own when set, else the OnDemand settings'. */
function printedWeight(settings, product) {
  const own = Number(product?.printWeightGrams);
  return Number.isFinite(own) && own > 0 ? own : Number(settings?.printable?.weightGrams) || 0;
}

const PRINTABLE_ONLY = "printable-only";

/** A course's printed book price: its own when set, else the OnDemand settings' price. */
function printedPrice(settings, product, binding) {
  const own = Number(product?.printablePrices?.[binding]);
  return Number.isFinite(own) && own > 0 ? own : Number(settings.printable[binding]) || 0;
}
const MAX_PRINT_COPIES = 10;

function deliveryPlace(storeSettings, shipping) {
  const country = text(shipping?.country) || "India";
  if (shipping && isInternationalCountry(country)) {
    throw new OnDemandError(400, "OnDemand orders are delivered within India only for now.");
  }
  const warehouseState = text(storeSettings?.businessDetails?.state || storeSettings?.warehouseLocation?.state || "Karnataka").toLowerCase();
  const isLocal = Boolean(shipping) && text(shipping.state).toLowerCase() === warehouseState;
  return { country, isLocal };
}

/**
 * "Printable book only": printed copies of a course's book, no device. `selection` is
 * { mode: "printable-only", courses: [{ product, printable: "softbind" | "hardbind", quantity }] }.
 */
function pricePrintableOnly({ settings, storeSettings, products, selection, shipping }) {
  if (!settings.printable.enabled) throw new OnDemandError(400, "Printed books aren't available right now.");
  const byId = new Map(products.map((p) => [String(p._id), p]));
  const requested = (Array.isArray(selection.courses) ? selection.courses : []).slice(0, MAX_COURSES + 1);
  if (!requested.length) throw new OnDemandError(400, "Please choose a book.");
  if (requested.length > MAX_COURSES) throw new OnDemandError(400, `You can choose up to ${MAX_COURSES} books.`);

  const { country, isLocal } = deliveryPlace(storeSettings, shipping);
  const lines = [];
  const seen = new Set();
  for (const entry of requested) {
    const id = text(entry?.product);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const product = byId.get(id);
    if (!product || product.active === false || product.isDeleted) {
      throw new OnDemandError(400, "One of the chosen books is no longer available. Please review your selection.");
    }
    if (product.printableAvailable !== true) {
      throw new OnDemandError(400, `A printed book isn't available for "${product.name}".`);
    }
    const binding = BINDINGS.includes(text(entry?.printable)) ? text(entry.printable) : "";
    if (!binding) throw new OnDemandError(400, "Please choose softbound or hardbound.");
    const quantity = Math.floor(Number(entry?.quantity) || 1);
    if (quantity < 1 || quantity > MAX_PRINT_COPIES) {
      throw new OnDemandError(400, `You can order 1 to ${MAX_PRINT_COPIES} copies.`);
    }
    const price = roundMoney(printedPrice(settings, product, binding));
    lines.push({
      kind: "printable",
      product: product._id,
      binding,
      name: `${product.name}: printed book (${binding === "hardbind" ? "hardbound" : "softbound"})`,
      image: product.image || "",
      price,
      quantity,
      hsnSac: settings.printable.hsnSac,
      gstRate: settings.printable.gstRate,
      weightGrams: printedWeight(settings, product) * quantity,
      tax: lineTax({ gross: price * quantity, rate: settings.printable.gstRate, isLocal })
    });
  }
  if (!lines.length) throw new OnDemandError(400, "Please choose a book.");
  return finishQuote({ lines, device: null, storeSettings, shipping, country, isLocal });
}

/** Delivery, GST and totals for priced lines (each line's tax already worked out). */
function finishQuote({ lines, device, storeSettings, shipping, country, isLocal }) {
  // Delivery by weight, like DSG: the device plus any printed books
  const parcel = lines.filter((l) => l.weightGrams > 0).map((l) => ({ weight: l.weightGrams, quantity: 1, isDigital: false }));
  const deliveryCharge = shipping
    ? roundMoney(getDeliveryPricingDetails(storeSettings, { ...shipping, country }, parcel).deliveryCharge)
    : 0;
  const delivery = deliveryTax({
    amount: deliveryCharge,
    units: lines.map((l) => ({ hsnSac: l.hsnSac, rate: l.gstRate, isDigital: false, total: l.tax.total })),
    isLocal
  });

  const sum = (pick) => roundMoney(lines.reduce((s, l) => s + pick(l), 0));
  const subtotal = sum((l) => l.tax.total);
  const itemsTax = sum((l) => l.tax.tax);
  const total = roundMoney(subtotal + delivery.gross);

  return {
    mode: device ? "device" : PRINTABLE_ONLY,
    device,
    lines: lines.map(({ weightGrams, ...rest }) => rest),
    subtotal,
    deliveryCharge: delivery.gross,
    gstAmount: roundMoney(itemsTax + delivery.tax),
    total,
    taxDetails: { isLocal, isInternational: false, delivery }
  };
}

module.exports = {
  OnDemandError,
  DEFAULT_DEVICES,
  DEFAULT_PRINTABLE,
  BINDINGS,
  MAX_COURSES,
  MAX_PRINT_COPIES,
  PRINTABLE_ONLY,
  printedPrice,
  storageGb,
  pickStorage,
  largestStorage,
  deliveryWindow,
  formatSize,
  storageLabel,
  normalizeOnDemandSettings,
  courseFitsDevice,
  courseSizeGb,
  priceOnDemandBundle
};
