const test = require("node:test");
const assert = require("node:assert/strict");
const {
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
  insertOnly,
  LEGACY_PASSWORD_HASH
} = require("../utils/wpCatchup");

test("wp catch-up: statuses map as in the original archive migration; drafts are skipped", () => {
  assert.deepEqual(mapWpStatus("wc-completed"), { status: "Delivered", paymentStatus: "Paid" });
  assert.deepEqual(mapWpStatus("wc-processing"), { status: "Pending", paymentStatus: "Paid" });
  assert.deepEqual(mapWpStatus("wc-refunded"), { status: "Cancelled", paymentStatus: "Paid", refundStatus: "Refunded" });
  assert.deepEqual(mapWpStatus("wc-failed"), { status: "Cancelled", paymentStatus: "Failed" });
  assert.equal(isRealOrderStatus("wc-checkout-draft"), false);
  assert.equal(isRealOrderStatus("trash"), false);
  assert.equal(isRealOrderStatus("wc-completed"), true);
});

test("wp catch-up: MySQL GMT dates are read as UTC; empty dates are null", () => {
  assert.equal(toDate("2026-09-01 10:20:30").toISOString(), "2026-09-01T10:20:30.000Z");
  assert.equal(toDate("0000-00-00 00:00:00"), null);
  assert.equal(toDate(""), null);
});

const usersByEmail = new Map([["asha@example.com", "user-1"]]);
const products = {
  byWpId: new Map([[501, { _id: "p501", name: "Gita – Paperback", image: "g.png", isDigital: false }]]),
  byTitle: new Map([["saptaha web version", { _id: "p9", name: "Saptaha Web Version", image: "s.png", isDigital: true }]])
};
const wpTitles = new Map([[501, "Bhagavad Gita Book"], [777, "Saptaha Web Version"], [888, "Old Retired Product"]]);

test("wp catch-up: a classic (wp_posts) order becomes the same archive document", () => {
  const order = orderFromPostMeta(
    { ID: 9100, post_status: "wc-completed", post_date_gmt: "2026-09-02 05:00:00" },
    {
      _billing_email: " Asha@Example.com ",
      _billing_first_name: "Asha",
      _billing_last_name: "Rao",
      _billing_address_1: "1 MG Road",
      _billing_city: "Bengaluru",
      _billing_postcode: "560001",
      _billing_country: "IN",
      _billing_phone: "9999999999",
      _order_total: "590",
      _order_tax: "0",
      _order_shipping: "50",
      _cart_discount: "10",
      _payment_method_title: "Razorpay",
      _transaction_id: "pay_123"
    }
  );
  const doc = buildWpOrderDoc({ ...order, couponCode: "diwali10" }, [
    { product_id: 501, product_qty: 2, product_gross_revenue: "400" },
    { product_id: 777, product_qty: 1, product_gross_revenue: "150" },
    { product_id: 888, product_qty: 1, product_gross_revenue: "0" }
  ], { products, wpTitles, usersByEmail });

  assert.equal(doc.wpOrderId, 9100);
  assert.equal(doc.user, "user-1");
  assert.equal(doc.billingEmail, "asha@example.com");
  assert.equal(doc.status, "Delivered");
  assert.equal(doc.paymentStatus, "Paid");
  assert.equal(doc.total, 590);
  assert.equal(doc.subtotal, 550);
  assert.equal(doc.couponCode, "DIWALI10");
  assert.equal(doc.wpCreatedAt.toISOString(), "2026-09-02T05:00:00.000Z");
  // matched by WordPress id first, then by title; unknown products keep their WordPress name
  assert.deepEqual(doc.items.map((i) => [i.product, i.name, i.price, i.quantity]), [
    ["p501", "Gita – Paperback", 200, 2],
    ["p9", "Saptaha Web Version", 150, 1],
    [null, "Old Retired Product", 0, 1]
  ]);
  assert.equal(doc.shipping.address, "1 MG Road");
  assert.equal(doc.shipping.name, "Asha Rao");
});

test("wp catch-up: an HPOS (wp_wc_orders) order reads its addresses and totals", () => {
  const order = orderFromHpos(
    { id: 9200, status: "wc-processing", currency: "USD", total_amount: "25.5", tax_amount: "0", billing_email: "", date_created_gmt: "2026-12-30 18:00:00", payment_method_title: "PayPal" },
    [
      { address_type: "billing", first_name: "John", last_name: "Doe", email: "John@Example.com", country: "US", city: "Austin" },
      { address_type: "shipping", first_name: "Jane", last_name: "Doe", country: "US", city: "Dallas", address_1: "5 Elm" }
    ],
    { shipping_total_amount: "5", discount_total_amount: "0" }
  );
  const doc = buildWpOrderDoc(order, [], { products, wpTitles, usersByEmail });
  assert.equal(doc.billingEmail, "john@example.com");
  assert.equal(doc.user, null);
  assert.equal(doc.status, "Pending");
  assert.equal(doc.paymentStatus, "Paid");
  assert.equal(doc.deliveryCharge, 5);
  assert.equal(doc.currencyDisplay.currency, "USD");
  assert.equal(doc.shipping.city, "Dallas");
  assert.equal(doc.shipping.name, "Jane Doe");
  assert.equal(doc.items.length, 1);
  assert.equal(doc.items[0].name, "WooCommerce Order #9200");
});

test("wp catch-up: paid and completed dates are WordPress's own; the order date is only a fallback", () => {
  const row = { ID: 1, post_status: "wc-completed", post_date_gmt: "2026-09-02 05:00:00" };
  const paid = Date.UTC(2026, 8, 2, 5, 3) / 1000;
  const completed = Date.UTC(2026, 8, 5, 9, 0) / 1000;
  const doc = buildWpOrderDoc(orderFromPostMeta(row, { _date_paid: String(paid), _date_completed: String(completed) }));
  assert.equal(doc.wpPaidAt.toISOString(), "2026-09-02T05:03:00.000Z");
  assert.equal(doc.wpDeliveredAt.toISOString(), "2026-09-05T09:00:00.000Z");
  assert.equal(doc.wpCreatedAt.toISOString(), "2026-09-02T05:00:00.000Z");

  const noDates = buildWpOrderDoc(orderFromPostMeta(row, { _date_completed: "" }));
  assert.equal(noDates.wpDeliveredAt.toISOString(), "2026-09-02T05:00:00.000Z");
  // a cancelled order is never "delivered", even with a completed date left on it
  const cancelled = buildWpOrderDoc(orderFromPostMeta({ ...row, post_status: "wc-cancelled" }, { _date_completed: String(completed) }));
  assert.equal(cancelled.wpDeliveredAt, null);

  const hpos = buildWpOrderDoc(orderFromHpos({ id: 2, status: "wc-completed", date_created_gmt: "2026-09-02 05:00:00" }, [], { date_completed_gmt: "2026-09-06 01:00:00" }));
  assert.equal(hpos.wpDeliveredAt.toISOString(), "2026-09-06T01:00:00.000Z");
  assert.equal(fromUnix("0"), null);
});

test("wp catch-up: calendarShift compares Indian days, months and financial years", () => {
  // 1 April 2:00 AM in India, stored 5½ hours early as 31 March 8:30 PM
  assert.deepEqual(calendarShift("2026-03-31T15:00:00Z", "2026-03-31T20:30:00Z"), { day: true, month: true, financialYear: true });
  // 1 January 2:00 AM: a new month, but the same financial year
  assert.deepEqual(calendarShift("2025-12-31T15:00:00Z", "2025-12-31T20:30:00Z"), { day: true, month: true, financialYear: false });
  // an afternoon order stays on its day
  assert.deepEqual(calendarShift("2026-08-10T04:30:00Z", "2026-08-10T10:00:00Z"), { day: false, month: false, financialYear: false });
});

test("wp catch-up: a customer's _id carries the day they registered on WordPress", () => {
  const when = new Date("2026-10-01T08:00:00Z");
  const id = idForJoinDate(when);
  assert.match(id, /^[0-9a-f]{24}$/);
  assert.equal(parseInt(id.slice(0, 8), 16) * 1000, when.getTime());
  assert.notEqual(id, idForJoinDate(when));
  assert.equal(idForJoinDate(null), null);
  const c = buildCustomerDoc({ user_email: "a@example.com", user_registered: "2026-10-01 08:00:00" });
  assert.equal(parseInt(c._id.slice(0, 8), 16) * 1000, when.getTime());
  assert.equal("_id" in buildCustomerDoc({ user_email: "a@example.com", user_registered: "0000-00-00 00:00:00" }), false);
});

test("wp catch-up: customers get the legacy login; writes only ever insert", () => {
  const c = buildCustomerDoc(
    { user_email: " New@Example.com ", display_name: "newbie", user_registered: "2026-10-01 08:00:00" },
    { first_name: "Neha", billing_phone: "98" }
  );
  assert.equal(c.email, "new@example.com");
  assert.equal(c.name, "Neha");
  assert.equal(c.password, LEGACY_PASSWORD_HASH);
  assert.equal(c.role, "customer");
  assert.equal(buildCustomerDoc({ user_email: "not-an-email" }), null);

  const op = insertOnly({ wpOrderId: 1 }, { wpOrderId: 1, total: 5 });
  assert.deepEqual(Object.keys(op.updateOne.update), ["$setOnInsert"]);
  assert.equal(op.updateOne.upsert, true);
});
