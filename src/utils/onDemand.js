// OnDemand device bundles: the customer's selection is kept in the browser between the
// picker (/ondemand) and checkout (/ondemand/checkout). Prices are always worked out again
// by the server; these helpers only show an estimate.

const STORAGE_KEY = "dsg_ondemand_selection";

export const BINDING_LABELS = { softbind: "Softbound", hardbind: "Hardbound" };

export function storageGb(label) {
  const match = String(label || "").trim().toUpperCase().match(/^(\d+(?:\.\d+)?)\s*(GB|MB)$/);
  if (!match) return 0;
  const amount = Number(match[1]);
  return match[2] === "GB" ? amount : Math.round((amount / 1024) * 100) / 100;
}

export function formatRupees(value) {
  const n = Number(value) || 0;
  return `₹${n.toLocaleString("en-IN", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

export function courseSize(product, device) {
  return Number(product?.sizeGb) > 0 ? Number(product.sizeGb) : Number(device?.courseSizeGb) || 1;
}

export function courseFitsDevice(product, deviceKey) {
  const allowed = Array.isArray(product?.allowedDevices) ? product.allowedDevices.filter(Boolean) : [];
  return !allowed.length || allowed.includes(deviceKey);
}

/** { deviceKey, typeKey, storage, courses: [{ product, printable }] } or null. */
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

/** Badge style for an order status on the admin pages. */
export function statusBadgeClass(status) {
  if (status === "Delivered") return "aod-badge aod-badge-ok";
  if (status === "Cancelled") return "aod-badge aod-badge-bad";
  if (status === "Placed" || status === "Awaiting payment") return "aod-badge aod-badge-warn";
  return "aod-badge";
}
