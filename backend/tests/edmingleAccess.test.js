const { describe, it, mock, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Order = require("../models/Order");
const Product = require("../models/Product");
const User = require("../models/User");
const AdminAuditLog = require("../models/AdminAuditLog");
const { createEdmingleClient, readConfig, parseBundleId } = require("../utils/edmingleClient");
const { autoGrantEdmingleAccess, coursesForLine, learnerForLine, isAutoAccessEnabled } = require("../utils/edmingleAccess");

const ENV = {
  EDMINGLE_API_URL: "https://vyoma-api.edmingle.com",
  EDMINGLE_INSTITUTION_ID: "11",
  EDMINGLE_ORG_ID: "22",
  EDMINGLE_API_KEY: "test-key",
  EDMINGLE_AUTO_ACCESS: "on"
};

const oid = () => new mongoose.Types.ObjectId();

// A fake Edmingle: students by email, enrolments by user id
function fakeEdmingle({ students = {}, enrolled = {}, failEnrol = false } = {}) {
  const calls = [];
  let nextId = 5000;
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const path = u.pathname.replace("/nuSource/api/v1", "");
    const json = init.body ? JSON.parse(init.body.get("JSONString")) : null;
    calls.push({ method: init.method, path, query: Object.fromEntries(u.searchParams), json, headers: init.headers });
    const reply = (body, status = 200) => ({ ok: status < 400, status, text: async () => `\n\n${JSON.stringify(body)}` });

    if (init.method === "GET" && path === "/organization/students") {
      const email = u.searchParams.get("search");
      const s = students[email.toLowerCase()];
      return reply({ students: s ? [{ user_id: String(s), email }] : [] });
    }
    if (init.method === "POST" && path === "/organization/students") {
      const email = json.emails[0].email.toLowerCase();
      students[email] = nextId++;
      return reply({ code: 200, message: "Students Added Successfuly", user_ids: [students[email]] });
    }
    if (init.method === "GET" && path === "/institution/user/bookings") {
      const list = enrolled[u.searchParams.get("user_id")] || [];
      return reply({ code: 200, bookings: list.map((id) => ({ package_id: id })) });
    }
    if (init.method === "POST" && path === "/admission/walkin/short") {
      if (failEnrol) return reply({ code: 400, message: "Course not found" }, 400);
      const key = String(json.user_id);
      enrolled[key] = [...(enrolled[key] || []), json.bundle_id];
      return reply({ code: 200, message: "Bundle Joined", bundle: { enrollment_id: 77 } });
    }
    return reply({ code: 404, message: "unknown" }, 404);
  };
  return { fetchImpl, calls, students, enrolled };
}

describe("Edmingle client", () => {
  it("reads settings and refuses incomplete ones", () => {
    assert.equal(readConfig({}), null);
    assert.equal(readConfig({ ...ENV, EDMINGLE_API_KEY: "" }), null);
    assert.equal(readConfig(ENV).base, "https://vyoma-api.edmingle.com");
  });

  it("creates a learner with a random password it never returns, then enrols", async () => {
    const fake = fakeEdmingle();
    const client = createEdmingleClient(readConfig(ENV), { fetchImpl: fake.fetchImpl });
    const s = await client.findOrCreateStudent({ name: "Asha", email: "Asha@Example.com", externalUuid: "u1" });
    assert.equal(s.created, true);
    const create = fake.calls.find((c) => c.method === "POST" && c.path === "/organization/students");
    assert.equal(create.json.emails[0].organization_id, 22);
    assert.equal(create.json.emails[0].external_uuid, "u1");
    assert.ok(create.json.emails[0].password.length >= 24, "random password sent to Edmingle");
    assert.equal(JSON.stringify(s).includes(create.json.emails[0].password), false, "password not returned");
    assert.equal(create.headers.apikey, "test-key");
    assert.equal(create.headers.ORGID, "22");

    await client.enrolStudent({ userId: s.userId, bundleId: 12511 });
    const enrol = fake.calls.find((c) => c.path === "/admission/walkin/short");
    assert.deepEqual(enrol.json, { bundle_id: 12511, user_id: s.userId, organization_id: 22 });
  });

  it("finds an existing learner by exact email instead of creating one", async () => {
    const fake = fakeEdmingle({ students: { "ravi@example.com": 42 } });
    const client = createEdmingleClient(readConfig(ENV), { fetchImpl: fake.fetchImpl });
    const s = await client.findOrCreateStudent({ name: "Ravi", email: "ravi@example.com" });
    assert.deepEqual([s.userId, s.created], [42, false]);
    assert.equal(fake.calls.some((c) => c.method === "POST"), false);
  });

  it("turns Edmingle error answers into errors with their message", async () => {
    const fake = fakeEdmingle({ failEnrol: true });
    const client = createEdmingleClient(readConfig(ENV), { fetchImpl: fake.fetchImpl });
    await assert.rejects(() => client.enrolStudent({ userId: 1, bundleId: 2 }), /Course not found/);
  });

  it("parses course ids typed in Add Products", () => {
    assert.equal(parseBundleId(""), null);
    assert.equal(parseBundleId(null), null);
    assert.equal(parseBundleId("12511"), 12511);
    assert.equal(parseBundleId("12.5"), undefined);
    assert.equal(parseBundleId("abc"), undefined);
    assert.equal(parseBundleId("-3"), undefined);
  });
});

describe("Which courses a line needs", () => {
  const webId = oid();
  const flipId = oid();
  const comboId = oid();
  const products = new Map([
    [String(webId), { _id: webId, edmingleBundleId: 101, externalAccessManual: true, digitalDelivery: "external" }],
    [String(flipId), { _id: flipId, edmingleBundleId: null, externalAccessManual: true, digitalDelivery: "external" }],
    [String(comboId), { _id: comboId, externalAccessManual: false, digitalDelivery: "onsite" }]
  ]);

  it("single product with a course id", () => {
    assert.deepEqual(coursesForLine({ product: webId, accessManual: true }, products), { bundleIds: [101] });
  });
  it("single product without a course id stays manual", () => {
    assert.deepEqual(coursesForLine({ product: flipId, accessManual: true }, products), { missing: true });
  });
  it("combo: every manual part needs a course id", () => {
    const line = (parts) => ({ product: comboId, accessManual: true, bundleItems: parts });
    assert.deepEqual(coursesForLine(line([{ product: webId, accessManual: true }, { product: oid(), accessManual: false }]), products), { bundleIds: [101] });
    assert.deepEqual(coursesForLine(line([{ product: webId, accessManual: true }, { product: flipId, accessManual: true }]), products), { missing: true });
  });
  it("gift recipients get the access, not the buyer", () => {
    const buyer = { email: "buyer@x.test", name: "B" };
    assert.equal(learnerForLine({ giftRecipient: { email: "friend@x.test", name: "F" } }, buyer).email, "friend@x.test");
    assert.equal(learnerForLine({}, buyer).email, "buyer@x.test");
  });
});

describe("Automatic access for a paid order", () => {
  afterEach(() => mock.restoreAll());

  function setup({ order, products, fake }) {
    const saved = { update: null, audit: [] };
    mock.method(Order, "findById", async () => order);
    mock.method(Product, "find", () => ({ select: () => ({ lean: async () => products }) }));
    mock.method(User, "findById", () => ({ select: () => ({ lean: async () => ({ name: "Asha", email: "asha@x.test" }) }) }));
    mock.method(Order, "findOneAndUpdate", async (filter, update) => {
      saved.update = { filter, update };
      const items = order.items.map((it, i) =>
        update.$set[`items.${i}.accessGrantedAt`] ? { ...it, accessGrantedAt: update.$set[`items.${i}.accessGrantedAt`], accessNote: update.$set[`items.${i}.accessNote`] } : it
      );
      return { ...order, ...update.$set, items, invoiceNumber: "INV-1", save: async () => {} };
    });
    mock.method(AdminAuditLog, "create", async (entry) => {
      saved.audit.push(entry);
      return entry;
    });
    return saved;
  }

  const baseOrder = (items) => ({ _id: oid(), user: oid(), paymentStatus: "Paid", status: "Pending", refundStatus: "Not Requested", items });

  it("stays off with Razorpay test keys unless test payments are allowed on purpose", () => {
    assert.equal(isAutoAccessEnabled({ ...ENV, RAZORPAY_KEY_ID: "rzp_test_abc" }), false);
    assert.equal(isAutoAccessEnabled({ ...ENV, RAZORPAY_KEY_ID: "rzp_test_abc", EDMINGLE_ALLOW_TEST_PAYMENTS: "on" }), true);
    assert.equal(isAutoAccessEnabled({ ...ENV, RAZORPAY_KEY_ID: "rzp_live_abc" }), true);
  });

  it("is off without EDMINGLE_AUTO_ACCESS=on", async () => {
    assert.equal(isAutoAccessEnabled({ ...ENV, EDMINGLE_AUTO_ACCESS: "" }), false);
    const result = await autoGrantEdmingleAccess(oid(), { env: { ...ENV, EDMINGLE_AUTO_ACCESS: "" } });
    assert.equal(result.enabled, false);
  });

  it("enrols the buyer and gives access on lines with a course id; others stay pending", async () => {
    const webId = oid();
    const flipId = oid();
    const order = baseOrder([
      { product: webId, name: "Gita web version", accessManual: true, accessGrantedAt: null, returnRequest: { status: "Not Requested" } },
      { product: flipId, name: "Flip book", accessManual: true, accessGrantedAt: null, returnRequest: { status: "Not Requested" } }
    ]);
    const fake = fakeEdmingle();
    const saved = setup({
      order,
      products: [
        { _id: webId, edmingleBundleId: 101, externalAccessManual: true, digitalDelivery: "external" },
        { _id: flipId, edmingleBundleId: null, externalAccessManual: true, digitalDelivery: "external" }
      ],
      fake
    });

    const result = await autoGrantEdmingleAccess(order._id, { env: ENV, fetchImpl: fake.fetchImpl });
    assert.deepEqual(result.granted, [0]);
    assert.deepEqual(result.skipped, [1]);
    assert.ok(saved.update.update.$set["items.0.accessGrantedAt"]);
    assert.equal(saved.update.update.$set["items.1.accessGrantedAt"], undefined);
    assert.match(saved.update.update.$set["items.0.accessNote"], /sanskritfromhome\.org/);
    assert.deepEqual(fake.enrolled[String(fake.students["asha@x.test"])], [101]);
    assert.equal(saved.audit[0].action, "order-auto-access-granted");
  });

  it("doesn't enrol twice when the learner already has the course", async () => {
    const webId = oid();
    const order = baseOrder([{ product: webId, name: "Web", accessManual: true, accessGrantedAt: null, returnRequest: { status: "Not Requested" } }]);
    const fake = fakeEdmingle({ students: { "asha@x.test": 9 }, enrolled: { 9: [101] } });
    setup({ order, products: [{ _id: webId, edmingleBundleId: 101, externalAccessManual: true, digitalDelivery: "external" }], fake });
    const result = await autoGrantEdmingleAccess(order._id, { env: ENV, fetchImpl: fake.fetchImpl });
    assert.deepEqual(result.granted, [0]);
    assert.equal(fake.calls.some((c) => c.path === "/admission/walkin/short"), false);
  });

  it("an Edmingle failure leaves the line pending and logs the reason", async () => {
    const webId = oid();
    const order = baseOrder([{ product: webId, name: "Web", accessManual: true, accessGrantedAt: null, returnRequest: { status: "Not Requested" } }]);
    const fake = fakeEdmingle({ failEnrol: true });
    const saved = setup({ order, products: [{ _id: webId, edmingleBundleId: 101, externalAccessManual: true, digitalDelivery: "external" }], fake });
    const result = await autoGrantEdmingleAccess(order._id, { env: ENV, fetchImpl: fake.fetchImpl });
    assert.deepEqual(result.granted, []);
    assert.equal(result.failed[0].reason, "Course not found");
    assert.equal(saved.update, null, "order not changed");
    assert.equal(saved.audit[0].action, "order-auto-access-failed");
  });

  it("does nothing for unpaid, cancelled or refunded orders", async () => {
    for (const patch of [{ paymentStatus: "Pending" }, { status: "Cancelled" }, { refundStatus: "Refunded" }]) {
      const order = { ...baseOrder([{ product: oid(), accessManual: true, accessGrantedAt: null }]), ...patch };
      const fake = fakeEdmingle();
      setup({ order, products: [], fake });
      const result = await autoGrantEdmingleAccess(order._id, { env: ENV, fetchImpl: fake.fetchImpl });
      assert.deepEqual(result.granted, []);
      assert.equal(fake.calls.length, 0);
      mock.restoreAll();
    }
  });
});
