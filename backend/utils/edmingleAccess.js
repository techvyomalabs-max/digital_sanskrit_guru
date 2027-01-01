/**
 * Automatic access on Sanskrit From Home (Edmingle) for paid DSG orders.
 *
 * For each order line still waiting for "Grant access" whose product (or, for a combo,
 * each manual component) has a Sanskrit From Home course id:
 *   1. find the learner on Edmingle by email, or create them (random password, never kept:
 *      they sign in with email OTP / "Forgot password"),
 *   2. enrol them in each course they aren't already in,
 *   3. mark the line's access as given, exactly like the admin button (same emails,
 *      order completion and invoice), with a note on how to sign in.
 * Lines without a course id, or where Edmingle fails, stay "Access Pending" for the team,
 * and the reason is written to the admin activity log.
 *
 * Off unless EDMINGLE_AUTO_ACCESS=on (and the EDMINGLE_* connection settings are set), and
 * off while Razorpay uses test keys unless EDMINGLE_ALLOW_TEST_PAYMENTS=on.
 */
const Order = require("../models/Order");
const Product = require("../models/Product");
const User = require("../models/User");
const { isAccessPending, isItemRefunded } = require("./accessFulfilment");
const { readConfig, createEdmingleClient } = require("./edmingleClient");
const { grantOrderAccess } = require("./orderAccessGrant");
const { logAdminAction } = require("./adminAudit");

const SFH_URL = "https://www.sanskritfromhome.org";
const ACCESS_NOTE =
  `Your access is ready on Sanskrit From Home (${SFH_URL}). Sign in with this email address. ` +
  "If you have not set a password there yet, use the email OTP option or \"Forgot password\" on the sign-in page.";
const SYSTEM_ACTOR = Object.freeze({ id: null, name: "Automatic (Sanskrit From Home)", email: "" });

const isOn = (value) => ["on", "true", "1", "yes"].includes(String(value || "").trim().toLowerCase());

// With Razorpay test keys anyone can "pay" with a test card, so real Sanskrit From Home
// enrolments would be free. Stays off then, unless EDMINGLE_ALLOW_TEST_PAYMENTS=on is set
// on purpose (staging, with a test course only).
function usesTestPayments(env = process.env) {
  return /^rzp_test_/i.test(String(env.RAZORPAY_KEY_ID || "").trim());
}

function isAutoAccessEnabled(env = process.env) {
  if (!isOn(env.EDMINGLE_AUTO_ACCESS) || !readConfig(env)) return false;
  if (usesTestPayments(env) && !isOn(env.EDMINGLE_ALLOW_TEST_PAYMENTS)) return false;
  return true;
}

const idOf = (value) => String(value?._id || value || "");

/**
 * Which Sanskrit From Home courses a pending line needs, from the products' course ids.
 * Returns { bundleIds } or { missing: true } when any part has no course id.
 */
function coursesForLine(item, productsById) {
  const manualParts = (Array.isArray(item?.bundleItems) ? item.bundleItems : []).filter((c) => c?.accessManual === true);
  const product = productsById.get(idOf(item?.product));
  const selfManual = product?.externalAccessManual === true && product?.digitalDelivery === "external";
  const bundleIds = [];

  if (manualParts.length === 0 || selfManual) {
    const id = Number(product?.edmingleBundleId);
    if (!Number.isInteger(id) || id <= 0) return { missing: true };
    bundleIds.push(id);
  }
  for (const part of manualParts) {
    const id = Number(productsById.get(idOf(part.product))?.edmingleBundleId);
    if (!Number.isInteger(id) || id <= 0) return { missing: true };
    bundleIds.push(id);
  }
  return { bundleIds: [...new Set(bundleIds)] };
}

// Who gets the access: a redeemed gift's recipient, otherwise the buyer
function learnerForLine(item, buyer) {
  const recipient = item?.giftRecipient;
  if (recipient?.email) {
    return { email: String(recipient.email).trim(), name: recipient.name || "", externalUuid: idOf(recipient.user) || "" };
  }
  return buyer;
}

async function loadBuyer(order) {
  const userId = idOf(order.user);
  let user = null;
  if (userId) user = await User.findById(userId).select("name email").lean();
  const email = String(user?.email || order.billing?.email || order.shipping?.email || "").trim();
  if (!email) return null;
  return {
    email,
    name: user?.name || order.billing?.name || order.shipping?.name || "",
    externalUuid: userId
  };
}

const alreadyEnrolledError = (err) => /already/i.test(String(err?.message || ""));

/**
 * @returns {Promise<{ enabled: boolean, granted: number[], failed: {index:number, reason:string}[],
 *   skipped: number[], order: object|null }>}
 */
async function autoGrantEdmingleAccess(orderId, { env = process.env, fetchImpl, now = new Date() } = {}) {
  const result = { enabled: false, granted: [], failed: [], skipped: [], order: null };
  if (!isAutoAccessEnabled(env)) return result;
  result.enabled = true;

  const order = await Order.findById(orderId);
  result.order = order;
  if (!order) return result;
  if (String(order.paymentStatus || "") !== "Paid") return result;
  if (String(order.status || "") === "Cancelled" || String(order.refundStatus || "") === "Refunded") return result;

  const items = Array.isArray(order.items) ? order.items : [];
  const pending = items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => isAccessPending(item) && !isItemRefunded(item));
  if (pending.length === 0) return result;

  const productIds = new Set();
  pending.forEach(({ item }) => {
    productIds.add(idOf(item.product));
    (item.bundleItems || []).forEach((part) => part?.accessManual && productIds.add(idOf(part.product)));
  });
  const products = await Product.find({ _id: { $in: [...productIds].filter((id) => /^[a-f0-9]{24}$/i.test(id)) } })
    .select("edmingleBundleId externalAccessManual digitalDelivery")
    .lean();
  const productsById = new Map(products.map((p) => [String(p._id), p]));

  const buyer = await loadBuyer(order);
  const client = createEdmingleClient(readConfig(env), { fetchImpl });
  const students = new Map(); // email -> { userId, enrolled:Set }

  for (const { item, index } of pending) {
    const courses = coursesForLine(item, productsById);
    if (courses.missing) {
      result.skipped.push(index);
      continue;
    }
    const learner = learnerForLine(item, buyer);
    if (!learner?.email) {
      result.failed.push({ index, reason: "No email address to enrol" });
      continue;
    }
    try {
      const key = learner.email.toLowerCase();
      if (!students.has(key)) {
        const student = await client.findOrCreateStudent(learner);
        let enrolled = new Set();
        try {
          enrolled = await client.enrolledBundleIds(student.userId);
        } catch {
          // Can't read their courses: enrol anyway, "already enrolled" answers count as done
        }
        students.set(key, { ...student, enrolled });
      }
      const student = students.get(key);
      for (const bundleId of courses.bundleIds) {
        if (student.enrolled.has(bundleId)) continue;
        try {
          await client.enrolStudent({ userId: student.userId, bundleId });
        } catch (err) {
          if (!alreadyEnrolledError(err)) throw err;
        }
        student.enrolled.add(bundleId);
      }
      result.granted.push(index);
    } catch (err) {
      result.failed.push({ index, reason: String(err?.message || "Edmingle error").slice(0, 200) });
    }
  }

  if (result.granted.length > 0) {
    const grant = await grantOrderAccess(order, { itemIndexes: result.granted, actor: SYSTEM_ACTOR, note: ACCESS_NOTE, now });
    if (grant.error) {
      // Someone granted it by hand meanwhile: nothing more to do for those lines
      result.granted = [];
    } else {
      result.order = grant.updated;
      grant.notify();
    }
  }

  if (result.granted.length > 0 || result.failed.length > 0) {
    const label = String(result.order?.invoiceNumber || order._id);
    await logAdminAction({
      actorName: SYSTEM_ACTOR.name,
      action: result.failed.length > 0 ? "order-auto-access-failed" : "order-auto-access-granted",
      entityType: "order",
      entityId: String(order._id),
      entityLabel: label,
      summary:
        result.failed.length > 0
          ? `Sanskrit From Home access could not be given for ${result.failed.length} item(s); grant it by hand`
          : `Sanskrit From Home access given automatically for ${result.granted.length} item(s)`,
      details: {
        granted: result.granted.map((i) => items[i]?.name || "Item"),
        failed: result.failed.map((f) => ({ item: items[f.index]?.name || "Item", reason: f.reason }))
      }
    });
  }

  return result;
}

module.exports = { autoGrantEdmingleAccess, isAutoAccessEnabled, usesTestPayments, coursesForLine, learnerForLine, ACCESS_NOTE };
