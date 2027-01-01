// Pure helpers for backend/scripts/wp-catchup.js: turn rows from the old WordPress /
// WooCommerce database into DSG's WP Archive orders (WpOrder) and customer accounts.
// No database access here, so it can be tested on its own.

const crypto = require("crypto");

const LEGACY_PASSWORD_HASH = "$2a$10$dummyLegacyImportedPasswordHashDoNotUseDirectly";

// WooCommerce order status -> DSG status, as in the original migrate-wp-archive.js
function mapWpStatus(wpStatus) {
  const s = String(wpStatus || "").toLowerCase();
  if (s.includes("completed")) return { status: "Delivered", paymentStatus: "Paid" };
  if (s.includes("processing")) return { status: "Pending", paymentStatus: "Paid" };
  if (s.includes("refunded")) return { status: "Cancelled", paymentStatus: "Paid", refundStatus: "Refunded" };
  if (s.includes("cancelled") || s.includes("failed")) return { status: "Cancelled", paymentStatus: "Failed" };
  return { status: "Pending", paymentStatus: "Pending" };
}

// Statuses that are not real orders (abandoned checkouts, drafts, trash)
const SKIPPED_STATUSES = new Set(["wc-checkout-draft", "auto-draft", "trash", "draft"]);
function isRealOrderStatus(wpStatus) {
  return !SKIPPED_STATUSES.has(String(wpStatus || "").toLowerCase());
}

const clean = (value) => String(value ?? "").trim();
const money = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};

function toDate(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const text = String(value).trim();
  if (!text || text.startsWith("0000-00-00")) return null;
  // MySQL DATETIME in GMT: "2026-09-01 10:20:30"
  const date = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(text) ? text : `${text.replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

// WooCommerce order meta keeps the paid and completed times as Unix seconds
function fromUnix(value) {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : null;
}

// What moving an order from one time to another changes on an Indian calendar
// (the financial year runs from April to March)
function calendarShift(from, to) {
  const parts = (value) => {
    const [year, month, day] = new Date(new Date(value).getTime() + 330 * 60000).toISOString().slice(0, 10).split("-").map(Number);
    return { day: `${year}-${month}-${day}`, month: `${year}-${month}`, financialYear: month >= 4 ? year : year - 1 };
  };
  const a = parts(from);
  const b = parts(to);
  return { day: a.day !== b.day, month: a.month !== b.month, financialYear: a.financialYear !== b.financialYear };
}

// DSG reads a customer's join date from the time inside their _id, so an old customer
// gets an _id made from the day they registered on WordPress. The rest is random.
function idForJoinDate(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime()) || date.getTime() <= 0) return null;
  const seconds = Math.floor(date.getTime() / 1000).toString(16).padStart(8, "0");
  return seconds + crypto.randomBytes(8).toString("hex");
}

/**
 * One order, read from either WooCommerce storage, in a common shape:
 * { id, status, dateGmt, email, billing:{...}, shipping:{...}, total, tax, shippingTotal,
 *   discount, currency, paymentMethod, transactionId, couponCode, paidAt, completedAt }
 * billing/shipping: { firstName, lastName, address1, address2, city, state, postcode, country, phone, email }
 */
function orderFromPostMeta(post, meta = {}) {
  const m = meta || {};
  const part = (prefix) => ({
    firstName: clean(m[`_${prefix}_first_name`]),
    lastName: clean(m[`_${prefix}_last_name`]),
    address1: clean(m[`_${prefix}_address_1`]),
    address2: clean(m[`_${prefix}_address_2`]),
    city: clean(m[`_${prefix}_city`]),
    state: clean(m[`_${prefix}_state`]),
    postcode: clean(m[`_${prefix}_postcode`]),
    country: clean(m[`_${prefix}_country`]),
    phone: clean(m[`_${prefix}_phone`]),
    email: clean(m[`_${prefix}_email`])
  });
  return {
    id: Number(post.ID),
    status: clean(post.post_status),
    dateGmt: toDate(post.post_date_gmt) || toDate(post.post_date),
    email: clean(m._billing_email).toLowerCase(),
    billing: part("billing"),
    shipping: part("shipping"),
    total: money(m._order_total),
    tax: money(m._order_tax),
    shippingTotal: money(m._order_shipping),
    discount: money(m._cart_discount),
    currency: clean(m._order_currency) || "INR",
    paymentMethod: clean(m._payment_method_title) || clean(m._payment_method),
    transactionId: clean(m._transaction_id),
    couponCode: "",
    paidAt: fromUnix(m._date_paid),
    completedAt: fromUnix(m._date_completed)
  };
}

// HPOS: wp_wc_orders row + its two wp_wc_order_addresses rows + wp_wc_order_operational_data row
function orderFromHpos(row, addresses = [], operational = {}) {
  const pick = (type) => {
    const a = (addresses || []).find((x) => clean(x.address_type).toLowerCase() === type) || {};
    return {
      firstName: clean(a.first_name),
      lastName: clean(a.last_name),
      address1: clean(a.address_1),
      address2: clean(a.address_2),
      city: clean(a.city),
      state: clean(a.state),
      postcode: clean(a.postcode),
      country: clean(a.country),
      phone: clean(a.phone),
      email: clean(a.email)
    };
  };
  const billing = pick("billing");
  const op = operational || {};
  return {
    id: Number(row.id),
    status: clean(row.status),
    dateGmt: toDate(row.date_created_gmt),
    email: (clean(row.billing_email) || billing.email).toLowerCase(),
    billing,
    shipping: pick("shipping"),
    total: money(row.total_amount),
    tax: money(row.tax_amount),
    shippingTotal: money(op.shipping_total_amount),
    discount: money(op.discount_total_amount),
    currency: clean(row.currency) || "INR",
    paymentMethod: clean(row.payment_method_title) || clean(row.payment_method),
    transactionId: clean(row.transaction_id),
    couponCode: "",
    paidAt: toDate(op.date_paid_gmt),
    completedAt: toDate(op.date_completed_gmt)
  };
}

/**
 * The WpOrder document for one order (same fields the original archive migration wrote).
 * products: { byWpId: Map<number, product>, byTitle: Map<lowercase title, product> }
 * wpTitles: Map<wp product id, title>; usersByEmail: Map<email, userId>
 */
function buildWpOrderDoc(order, lineItems = [], { products, wpTitles, usersByEmail } = {}) {
  const { status, paymentStatus, refundStatus } = mapWpStatus(order.status);
  const b = order.billing || {};
  const sh = order.shipping || {};
  const email = order.email || clean(b.email).toLowerCase();
  const billingName = `${b.firstName || ""} ${b.lastName || ""}`.trim() || "Customer";
  const billingAddress = [b.address1, b.address2].filter(Boolean).join(", ");
  const shippingName = `${sh.firstName || b.firstName || ""} ${sh.lastName || b.lastName || ""}`.trim() || billingName;
  const shippingAddress = [sh.address1 || b.address1, sh.address2 || b.address2].filter(Boolean).join(", ");

  const items = (lineItems || []).map((li) => {
    const wpId = Number(li.product_id);
    const title = (wpTitles && wpTitles.get(wpId)) || "";
    const match =
      (products?.byWpId && products.byWpId.get(wpId)) ||
      (title && products?.byTitle && products.byTitle.get(title.toLowerCase().trim())) ||
      null;
    const qty = Number(li.product_qty) || 1;
    const lineTotal = money(li.product_gross_revenue || li.product_net_revenue || 0);
    return {
      product: match ? match._id : null,
      wpProductId: Number.isFinite(wpId) ? wpId : null,
      name: match ? match.name : title || `WooCommerce Product #${li.product_id}`,
      price: qty > 0 ? money(lineTotal / qty) : lineTotal,
      quantity: qty,
      image: match ? match.image || "" : "",
      isDigital: match ? Boolean(match.isDigital) : false
    };
  });
  if (items.length === 0) {
    items.push({
      product: null,
      wpProductId: null,
      name: `WooCommerce Order #${order.id}`,
      price: order.total,
      quantity: 1,
      image: "",
      isDigital: false
    });
  }

  const orderDate = order.dateGmt || null;
  const country = clean(sh.country || b.country) || "IN";
  return {
    wpOrderId: order.id,
    user: (usersByEmail && email && usersByEmail.get(email)) || null,
    billingEmail: email,
    billingName,
    billingPhone: clean(b.phone),
    items,
    subtotal: Math.max(0, money(order.total - order.tax - order.shippingTotal + order.discount)),
    total: order.total,
    gstAmount: order.tax,
    deliveryCharge: order.shippingTotal,
    discount: order.discount,
    couponCode: clean(order.couponCode).toUpperCase(),
    status,
    paymentStatus,
    paymentMethod: order.paymentMethod || "Razorpay",
    refundStatus: refundStatus || "Not Applicable",
    transactionId: order.transactionId,
    billing: {
      name: billingName,
      phone: clean(b.phone),
      email,
      address: billingAddress,
      city: clean(b.city),
      state: clean(b.state),
      pincode: clean(b.postcode),
      country: clean(b.country) || "IN"
    },
    shipping: {
      name: shippingName,
      phone: clean(sh.phone || b.phone),
      email,
      address: shippingAddress || billingAddress,
      city: clean(sh.city || b.city),
      state: clean(sh.state || b.state),
      pincode: clean(sh.postcode || b.postcode),
      country
    },
    currencyDisplay: { currency: (order.currency || "INR").toUpperCase(), amount: order.total, detectedCountry: country },
    wpCreatedAt: orderDate,
    wpPaidAt: paymentStatus === "Paid" ? order.paidAt || orderDate : null,
    wpDeliveredAt: status === "Delivered" ? order.completedAt || orderDate : null
  };
}

// A customer account for a WordPress user, created only if no DSG account has that email.
function buildCustomerDoc(userRow, meta = {}) {
  const email = clean(userRow.user_email).toLowerCase();
  if (!email || !email.includes("@")) return null;
  const first = clean(meta.first_name);
  const last = clean(meta.last_name);
  const name = (first || last ? `${first} ${last}`.trim() : clean(userRow.display_name) || clean(userRow.user_login)) || "Sanskrit Learner";
  const registered = toDate(userRow.user_registered);
  const id = idForJoinDate(registered);
  return {
    ...(id ? { _id: id } : {}),
    name,
    email,
    password: LEGACY_PASSWORD_HASH,
    role: "customer",
    phone: clean(meta.billing_phone),
    createdAt: registered || new Date()
  };
}

// Only ever insert: an order or customer already in DSG is left exactly as it is
const insertOnly = (filter, doc) => ({ updateOne: { filter, update: { $setOnInsert: doc }, upsert: true } });

module.exports = {
  LEGACY_PASSWORD_HASH,
  mapWpStatus,
  isRealOrderStatus,
  toDate,
  fromUnix,
  idForJoinDate,
  calendarShift,
  orderFromPostMeta,
  orderFromHpos,
  buildWpOrderDoc,
  buildCustomerDoc,
  insertOnly
};
