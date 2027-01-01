import axios from "axios";

// A payment Razorpay says went through, but that our server hasn't confirmed yet. The note is
// kept for this tab, so checkout can't offer to charge the customer again after a refresh.
// { orderId, paymentId, userId, savedBundleId, selection (the bundle, as stored), at }
const KEY = "dsg_ondemand_unconfirmed";
const CHECK_TIMEOUT = 10 * 1000;
// The server stops looking for a payment after 48 hours, so waiting longer can't help
const MAX_WAIT = 48 * 60 * 60 * 1000;

const str = (v) => (typeof v === "string" ? v : "");

function removeStored() {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Storage blocked: there is nothing saved to remove
  }
}

function readStored() {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    const note = JSON.parse(raw);
    if (note && str(note.orderId) && typeof note.userId === "string") return note;
  } catch {
    // Blocked or damaged: handled below, as if there were no note
  }
  removeStored();
  return null;
}

/** This customer's unconfirmed payment, or null. Another customer's note is left for them. */
export function readUnconfirmed(userId) {
  const note = readStored();
  if (!note || note.userId !== userId) return null;
  return {
    orderId: note.orderId,
    paymentId: str(note.paymentId),
    userId,
    savedBundleId: str(note.savedBundleId),
    selection: str(note.selection),
    at: Number(note.at) || 0
  };
}

export function saveUnconfirmed(note) {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(note));
  } catch {
    // Storage blocked: the page still holds the note until it is refreshed
  }
}

/** Forgets the note for this order only, so a slow reply can't remove a newer one. */
export function clearUnconfirmed(orderId) {
  if (readStored()?.orderId === orderId) removeStored();
}

export const waitedTooLong = (note) => Date.now() - note.at > MAX_WAIT;

/** "Payment ID: pay_xxx", or the order number when there is no payment ID. */
export const paymentRef = (note) => (note.paymentId ? { label: "Payment ID", value: note.paymentId } : { label: "Order", value: `OD-${note.orderId.slice(-8).toUpperCase()}` });

/**
 * The order in the customer's own list: "Paid", "Refunded", or "" when it isn't there. That list
 * only has paid orders, so "" means not confirmed yet, never that the payment failed.
 * Throws when the list couldn't be read, or took over 10 seconds.
 */
export async function findPaymentStatus(token, orderId) {
  const { data } = await axios.get("/api/ondemand/my-orders", { headers: { Authorization: `Bearer ${token}` }, timeout: CHECK_TIMEOUT });
  if (!Array.isArray(data?.orders)) throw new Error("Unexpected reply");
  return data.orders.find((o) => String(o?._id) === orderId)?.paymentStatus || "";
}
