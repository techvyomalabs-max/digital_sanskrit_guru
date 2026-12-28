// OnDemand device bundles: the customer's selection is kept in the browser between the
// picker (/ondemand) and checkout (/ondemand/checkout). Prices are always worked out again
// by the server; these helpers only show an estimate.
import { refreshOnDemandCart } from "./onDemandCart";

const STORAGE_KEY = "dsg_ondemand_selection";

export const BINDING_LABELS = { softbind: "Softbound", hardbind: "Hardbound" };

export function storageGb(label) {
  const match = String(label || "").trim().toUpperCase().match(/^(\d+(?:\.\d+)?)\s*(GB|MB)$/);
  if (!match) return 0;
  const amount = Number(match[1]);
  return match[2] === "GB" ? amount : Math.round((amount / 1024) * 10000) / 10000;
}

// Sizes are kept in GB (1 GB = 1024 MB). Under 1 GB they read better in MB: "750 MB".
export function formatSize(gb) {
  const n = Number(gb) || 0;
  if (n > 0 && n < 1) return `${Math.max(1, Math.round(n * 1024))} MB`;
  return `${Math.round(n * 100) / 100} GB`;
}

export function formatRupees(value) {
  const n = Number(value) || 0;
  return `₹${n.toLocaleString("en-IN", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

// The product's size on this device, else its general size, else the device's usual size
export function courseSize(product, device) {
  const own = (Array.isArray(product?.deviceSizes) ? product.deviceSizes : []).find((d) => d?.device === device?.key);
  if (Number(own?.sizeGb) > 0) return Number(own.sizeGb);
  return Number(product?.sizeGb) > 0 ? Number(product.sizeGb) : Number(device?.courseSizeGb) || 1;
}

export function courseFitsDevice(product, deviceKey) {
  const allowed = Array.isArray(product?.allowedDevices) ? product.allowedDevices.filter(Boolean) : [];
  return !allowed.length || allowed.includes(deviceKey);
}

/** { deviceKey, typeKey, courses: [{ product, printable }] } or null. The storage size isn't chosen: see pickStorage. */
export function readSelection() {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) || "null");
    return value && typeof value === "object" && Array.isArray(value.courses) ? value : null;
  } catch {
    return null;
  }
}

export function saveSelection(selection) {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(selection));
  } catch {
    // Storage blocked: the picker still works, checkout will ask to choose again
  }
}

export function clearSelection() {
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

export const ONDEMAND_STATUS_STEPS = ["Placed", "Preparing device", "Shipped", "Delivered"];

/** When a new order should arrive: { from, to } dates from the delivery days, plus restock time. */
export function deliveryWindow(settings, { backorder = false, from = new Date() } = {}) {
  const d = settings?.delivery;
  if (!d?.minDays) return null;
  const extra = backorder ? Number(settings?.backorderDays) || 0 : 0;
  const day = 86400000;
  return { from: new Date(from.getTime() + (d.minDays + extra) * day), to: new Date(from.getTime() + (d.maxDays + extra) * day) };
}

/** "21–24 Dec", "29 Dec – 2 Jan" (India time), or "" */
export function formatWindow(win) {
  if (!win?.from || !win?.to) return "";
  const part = (d, opts) => new Date(d).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", ...opts });
  const a = new Date(win.from);
  const b = new Date(win.to);
  const sameMonth = part(a, { month: "short", year: "numeric" }) === part(b, { month: "short", year: "numeric" });
  if (part(a, { day: "numeric", month: "short" }) === part(b, { day: "numeric", month: "short" })) return part(a, { day: "numeric", month: "short" });
  return sameMonth
    ? `${part(a, { day: "numeric" })}–${part(b, { day: "numeric", month: "short" })}`
    : `${part(a, { day: "numeric", month: "short" })} – ${part(b, { day: "numeric", month: "short" })}`;
}

/** Badge style for an order status on the admin pages. */
export function statusBadgeClass(status) {
  if (status === "Delivered") return "aod-badge aod-badge-ok";
  if (status === "Cancelled") return "aod-badge aod-badge-bad";
  if (status === "Placed" || status === "Awaiting payment") return "aod-badge aod-badge-warn";
  return "aod-badge";
}

export const PRINTABLE_ONLY = "printable-only";
export const MAX_PRINT_COPIES = 10;

/** A course's printed book price: its own when set, else the OnDemand settings' price. */
export function printedPrice(settings, product, binding) {
  const own = Number(product?.printablePrices?.[binding]);
  return own > 0 ? own : Number(settings?.printable?.[binding] || 0);
}

/** Where a product's OnDemand page lives. */
// The readable link (/ondemand/<slug>) when known; an id still works and moves to it
export const onDemandProductPath = (product) => `/ondemand/${encodeURIComponent(product?.slug || product?._id || product)}`;

let catalogCache = null;

/** The OnDemand catalogue ({ settings, products }), fetched once per page load. */
export function loadOnDemandCatalog(axios, { fresh = false } = {}) {
  if (!catalogCache || fresh) {
    catalogCache = axios.get("/api/ondemand/catalog").then(({ data }) => data).catch((err) => {
      catalogCache = null;
      throw err;
    });
  }
  return catalogCache;
}

/**
 * The storage size is picked for the customer: the smallest size of the type that holds
 * everything they chose (the cheaper one when two sizes are equal). The server does the same.
 */
export function pickStorage(type, usedGb) {
  const sizes = [...(type?.storages || [])].sort((a, b) => storageGb(a.label) - storageGb(b.label) || Number(a.price || 0) - Number(b.price || 0));
  return sizes.find((s) => storageGb(s.label) >= usedGb) || null;
}

/** The biggest storage size of a device type: the most that can go on one device. */
export function largestStorage(type) {
  return (type?.storages || []).reduce((max, s) => (!max || storageGb(s.label) > storageGb(max.label) ? s : max), null);
}

/** Device and type objects for a selection, or nulls. */
export function resolveDevice(settings, { deviceKey, typeKey } = {}) {
  const device = (settings?.devices || []).find((d) => d.key === deviceKey) || null;
  const type = device?.types.find((t) => t.key === typeKey) || null;
  return { device, type };
}

/** A price estimate for a selection; the server works out the real one at checkout. */
export function estimateSelection(settings, products, selection) {
  const byId = new Map((products || []).map((p) => [p._id, p]));
  const courses = (selection?.courses || []).map((c) => ({ ...c, product: byId.get(c.product) })).filter((c) => c.product);
  if (selection?.mode === PRINTABLE_ONLY) {
    const total = courses.reduce((s, c) => s + printedPrice(settings, c.product, c.printable) * Math.max(1, Number(c.quantity) || 1), 0);
    return { courses, device: null, type: null, size: null, devicePrice: 0, coursesTotal: 0, printTotal: total, usedGb: 0, capacity: 0, total };
  }
  const { device, type } = resolveDevice(settings, selection);
  const coursesTotal = courses.reduce((s, c) => s + Number(c.product.price || 0), 0);
  const printTotal = courses.reduce((s, c) => s + (c.printable ? printedPrice(settings, c.product, c.printable) : 0), 0);
  const usedGb = Math.round(courses.reduce((s, c) => s + courseSize(c.product, device), 0) * 10000) / 10000;
  // size: the storage picked for these products. capacity: the most this type can hold.
  const size = pickStorage(type, usedGb);
  const devicePrice = Number(size?.price || 0);
  const capacity = storageGb(largestStorage(type)?.label);
  return { courses, device, type, size, devicePrice, coursesTotal, printTotal, usedGb, capacity, total: devicePrice + coursesTotal + printTotal };
}

/** How to play a course trailer link: a YouTube/Vimeo player, a video file, or just a link. */
export function trailerEmbed(url) {
  const value = String(url || "").trim();
  if (!/^https:\/\//i.test(value)) return null;
  const yt = value.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{6,})/i);
  if (yt) return { type: "iframe", src: `https://www.youtube-nocookie.com/embed/${yt[1]}`, thumb: `https://i.ytimg.com/vi/${yt[1]}/hqdefault.jpg` };
  const vimeo = value.match(/vimeo\.com\/(?:video\/)?(\d+)/i);
  if (vimeo) return { type: "iframe", src: `https://player.vimeo.com/video/${vimeo[1]}`, thumb: "" };
  if (/\.(mp4|webm|ogg)(\?.*)?$/i.test(value)) return { type: "video", src: value, thumb: "" };
  return { type: "link", src: value, thumb: "" };
}

// What a guest was doing when we sent them to log in (heart a product, add to cart),
// finished for them once they're signed in. Kept for this tab only, for 30 minutes.
const PENDING_KEY = "dsg_ondemand_pending";
const PENDING_MAX_AGE = 30 * 60 * 1000;

export function setPendingAction(action) {
  try {
    window.sessionStorage.setItem(PENDING_KEY, JSON.stringify({ ...action, at: Date.now() }));
  } catch {
    /* storage unavailable: the customer just repeats the click */
  }
}

// Returns the waiting action of this type (and forgets it), or null.
// `matches` narrows it further, e.g. to the page the customer came back to.
export function takePendingAction(type, matches = () => true) {
  try {
    const action = JSON.parse(window.sessionStorage.getItem(PENDING_KEY) || "null");
    if (!action || action.type !== type || !matches(action)) return null;
    window.sessionStorage.removeItem(PENDING_KEY);
    return Date.now() - Number(action.at || 0) <= PENDING_MAX_AGE ? action : null;
  } catch {
    return null;
  }
}

/** Saves a selection to the customer's cart (their account). Returns the saved bundle. */
export async function saveBundleToCart(axios, token, selection) {
  const { data } = await axios.post("/api/ondemand/bundles", { selection }, { headers: { Authorization: `Bearer ${token}` } });
  refreshOnDemandCart();
  return data?.bundle;
}

const statusAt = (order, status) => (order.statusHistory || []).filter((h) => h.status === status).map((h) => h.at).pop() || null;

/**
 * The steps of an OnDemand order, with their dates, for My Orders:
 * Ordered → Paid → Books printed (if any) → Device prepared (if a device) → Shipped → Delivered.
 */
export function orderTimeline(order) {
  const lines = Array.isArray(order?.items) ? order.items : [];
  const books = lines.filter((l) => l.kind === "printable");
  const STAGES = ["Preparing device", "Shipped", "Delivered"];
  const reached = (s) => STAGES.indexOf(order.status) >= STAGES.indexOf(s);
  const steps = [
    { label: "Ordered", done: true, at: order.createdAt },
    { label: "Paid", done: ["Paid", "Refunded"].includes(order.paymentStatus), at: order.paymentMeta?.paidAt }
  ];
  if (books.length) {
    steps.push({ label: books.length > 1 ? "Books printed" : "Book printed", done: Boolean(order.printedAt) || reached("Shipped"), at: order.printedAt });
  }
  if (order.mode !== PRINTABLE_ONLY) {
    steps.push({ label: "Device prepared", done: reached("Preparing device"), at: statusAt(order, "Preparing device") });
  }
  steps.push({ label: "Shipped", done: Boolean(order.shippedAt) || reached("Shipped"), at: order.shippedAt, note: order.courier || "" });
  const eta = formatWindow(order.expectedDelivery);
  steps.push({ label: "Delivered", done: order.status === "Delivered", at: order.deliveredAt, note: order.status !== "Delivered" && eta ? `Expected ${eta}` : "" });
  return steps;
}
