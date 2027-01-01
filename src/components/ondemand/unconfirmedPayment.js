import axios from "axios";

// Payments Razorpay says went through, but that our server hasn't confirmed yet. Notes are kept
// for this tab, so a refresh can't hide that the customer may already have paid. Each note is
// { orderId, paymentId, userId, savedBundleId, selection (the bundle, as stored), at, released }
// released: when the customer chose to pay again (0 = not yet, so Pay stays hidden).
const KEY = "dsg_ondemand_unconfirmed";
const CHECK_TIMEOUT = 10 * 1000;
const HOUR = 60 * 60 * 1000;
// The server stops looking for a payment after 48 hours, so waiting longer can't help
const MAX_WAIT = 48 * HOUR;
// A warning next to Pay doesn't stay for ever
const WARN_FOR = 7 * 24 * HOUR;

const str = (v) => (typeof v === "string" ? v : "");

const tidy = (n) => ({
  orderId: n.orderId,
  paymentId: str(n.paymentId),
  userId: n.userId,
  savedBundleId: str(n.savedBundleId),
  selection: str(n.selection),
  at: Number(n.at) || 0,
  released: Number(n.released) || 0
});

function write(notes) {
  try {
    if (notes.length) window.sessionStorage.setItem(KEY, JSON.stringify(notes));
    else window.sessionStorage.removeItem(KEY);
  } catch {
    // Storage blocked: the page still holds its notes until it is refreshed
  }
}

// Every customer's notes. Damaged ones are dropped.
function readAll() {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return [];
    const notes = [JSON.parse(raw)]
      .flat()
      .filter((n) => n && str(n.orderId) && typeof n.userId === "string")
      .map(tidy)
      .filter((n) => !n.released || Date.now() - n.released < WARN_FOR);
    if (!notes.length) write([]);
    return notes;
  } catch {
    write([]);
    return [];
  }
}

/** This customer's unconfirmed payments, oldest first. */
export const readNotes = (userId) => readAll().filter((n) => n.userId === userId);

/** Applies `change` to this customer's notes only; other customers' notes in this tab are kept. */
export function changeNotes(userId, change) {
  const all = readAll();
  write([...all.filter((n) => n.userId !== userId), ...change(all.filter((n) => n.userId === userId))]);
}

export const waitedTooLong = (note) => Date.now() - note.at > MAX_WAIT;

export const orderCode = (orderId) => `OD-${orderId.slice(-8).toUpperCase()}`;

/** "Payment ID: pay_xxx", or the order number when there is no payment ID. */
export const paymentRef = (note) => (note.paymentId ? { label: "Payment ID", value: note.paymentId } : { label: "Order", value: orderCode(note.orderId) });

/** What to show next to Pay while earlier payments are unconfirmed, or "". */
export function earlierWarning(notes) {
  if (!notes.length) return "";
  const refs = notes.map((n) => {
    const { label, value } = paymentRef(n);
    const when = n.at ? new Date(n.at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "";
    return `${label}: ${value}${when ? ` (${when})` : ""}`;
  });
  return `We couldn't confirm ${notes.length > 1 ? `${notes.length} earlier payments` : "an earlier payment"}. If your bank or UPI app shows money was taken, contact us instead of paying again. ${refs.join("; ")}`;
}

/**
 * Looks in the customer's own order list. Returns (note) => "Paid", "Refunded", or "" when the
 * order isn't there. That list only has paid orders, so "" means not confirmed yet, never that
 * the payment failed. Throws when the list couldn't be read, or took over 10 seconds.
 */
export async function loadPaymentStatuses(token) {
  const { data } = await axios.get("/api/ondemand/my-orders", { headers: { Authorization: `Bearer ${token}` }, timeout: CHECK_TIMEOUT });
  if (!Array.isArray(data?.orders)) throw new Error("Unexpected reply");
  return (note) => data.orders.find((o) => String(o?._id) === note.orderId)?.paymentStatus || "";
}
