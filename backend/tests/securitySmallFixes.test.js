const { describe, it, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const User = require("../models/User");
const Order = require("../models/Order");
const Product = require("../models/Product");
const PhoneOtp = require("../models/PhoneOtp");
const WebhookEvent = require("../models/WebhookEvent");
const authRoutes = require("../routes/authRoutes");
const orderRoutes = require("../routes/orderRoutes");
const { adminCanSeeOrders, resolveAuthorizedDigitalItem } = orderRoutes;
const { signedBodyKey, paymentWebhookHandler } = require("../routes/paymentWebhook");

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-for-security-fixes";

function lastHandler(router, path, method) {
  const layer = router.stack.find((l) => l.route?.path === path && l.route.methods[method]);
  const stack = layer.route.stack;
  return stack[stack.length - 1].handle;
}

function fakeRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
}

const leanQuery = (value) => ({ select: () => ({ lean: async () => value }), lean: async () => value });

afterEach(() => mock.restoreAll());

// ── Finding 6: admins need the Orders page ───────────────────────────────────
describe("adminCanSeeOrders", () => {
  it("allows Super Admins and staff with the Orders page", () => {
    assert.equal(adminCanSeeOrders({ isAdmin: true, adminLevel: 1, allowedPages: [] }), true);
    assert.equal(adminCanSeeOrders({ isAdmin: true, adminLevel: 2, allowedPages: ["dashboard", "orders"] }), true);
  });

  it("refuses staff without the Orders page, and non-admins", () => {
    assert.equal(adminCanSeeOrders({ isAdmin: true, adminLevel: 2, allowedPages: ["theme"] }), false);
    assert.equal(adminCanSeeOrders({ isAdmin: true, adminLevel: 2 }), false);
    assert.equal(adminCanSeeOrders({ isAdmin: false, adminLevel: 1, allowedPages: ["orders"] }), false);
    assert.equal(adminCanSeeOrders(null), false);
  });
});

describe("GET /api/orders/:id/tracking", () => {
  const handler = lastHandler(orderRoutes, "/:id/tracking", "get");

  it("refuses a Theme-only admin looking at someone else's order", async () => {
    mock.method(Order, "findById", async () => ({ _id: "o1", user: new mongoose.Types.ObjectId() }));
    mock.method(User, "findById", () => leanQuery({ isAdmin: true, adminLevel: 2, allowedPages: ["theme"] }));
    const res = fakeRes();
    await handler({ params: { id: "o1" }, user: String(new mongoose.Types.ObjectId()) }, res);
    assert.equal(res.statusCode, 403);
  });

  it("refuses a customer looking at someone else's order (and no longer crashes on a missing user)", async () => {
    mock.method(Order, "findById", async () => ({ _id: "o1", user: new mongoose.Types.ObjectId() }));
    mock.method(User, "findById", () => leanQuery(null));
    const res = fakeRes();
    await handler({ params: { id: "o1" }, user: String(new mongoose.Types.ObjectId()) }, res);
    assert.equal(res.statusCode, 403);
  });
});

describe("digital streaming access", () => {
  const owner = new mongoose.Types.ObjectId();
  const productId = new mongoose.Types.ObjectId();
  const orderId = String(new mongoose.Types.ObjectId());
  const order = {
    _id: orderId,
    user: owner,
    paymentStatus: "Paid",
    status: "Completed",
    items: [{ _id: new mongoose.Types.ObjectId(), product: productId }]
  };

  function stubOrderAndProduct(viewer) {
    mock.method(Order, "findById", () => leanQuery(order));
    mock.method(User, "findById", () => leanQuery(viewer));
    mock.method(Product, "findById", () => leanQuery({ webReaderLink: "https://reader.example/book" }));
  }

  it("refuses a Theme-only admin who didn't buy it", async () => {
    stubOrderAndProduct({ isAdmin: true, adminLevel: 2, allowedPages: ["theme"] });
    await assert.rejects(
      resolveAuthorizedDigitalItem(String(new mongoose.Types.ObjectId()), orderId, String(productId)),
      (err) => err.status === 403
    );
  });

  it("still lets an admin with the Orders page open it", async () => {
    stubOrderAndProduct({ isAdmin: true, adminLevel: 2, allowedPages: ["orders"] });
    const { link } = await resolveAuthorizedDigitalItem(String(new mongoose.Types.ObjectId()), orderId, String(productId));
    assert.equal(link, "https://reader.example/book");
  });
});

// ── Finding 8: login doesn't reveal account status without the password ─────
describe("POST /api/auth/login", () => {
  const handler = lastHandler(authRoutes, "/login", "post");
  const passwordHash = bcrypt.hashSync("Correct-Pass-1", 4);

  async function login(user, password) {
    mock.method(User, "findOne", async () => user);
    mock.method(User, "updateOne", () => Promise.resolve());
    const res = fakeRes();
    await handler({ body: { email: "someone@example.com", password } }, res);
    return res;
  }

  it("gives the same answer for an unknown email and a wrong password", async () => {
    const unknown = await login(null, "Anything-1");
    const wrong = await login({ _id: "u1", password: passwordHash }, "Wrong-Pass-1");
    assert.equal(unknown.statusCode, 401);
    assert.deepEqual(unknown.body, wrong.body);
    assert.equal(unknown.body.message, "Invalid email or password.");
  });

  it("doesn't reveal a blocked or deleted account to someone without the password", async () => {
    const blocked = await login({ _id: "u1", password: passwordHash, isBlocked: true }, "Wrong-Pass-1");
    const deleted = await login({ _id: "u1", password: passwordHash, isDeleted: true }, "Wrong-Pass-1");
    assert.equal(blocked.body.message, "Invalid email or password.");
    assert.equal(deleted.body.message, "Invalid email or password.");
  });

  it("tells the real owner why they can't sign in", async () => {
    const blocked = await login({ _id: "u1", password: passwordHash, isBlocked: true }, "Correct-Pass-1");
    assert.equal(blocked.statusCode, 401);
    assert.match(blocked.body.message, /blocked/);
  });

  it("signs in with the right password", async () => {
    const ok = await login({ _id: "u1", name: "A", email: "someone@example.com", password: passwordHash }, "Correct-Pass-1");
    assert.equal(ok.statusCode, 200);
    assert.ok(ok.body.token);
  });
});

// ── Finding 7: profile phone update ──────────────────────────────────────────
describe("PUT /api/auth/profile phone number", () => {
  const route = authRoutes.stack.find((l) => l.route?.path === "/profile" && (l.route.methods.put || l.route.methods.patch));
  const handler = route.route.stack[route.route.stack.length - 1].handle;

  function stubUser(user) {
    mock.method(User, "findById", async () => user);
  }

  it("refuses a number already on another account", async () => {
    stubUser({ _id: new mongoose.Types.ObjectId(), phone: "", save: async () => {} });
    mock.method(User, "exists", async () => ({ _id: "someone-else" }));
    const res = fakeRes();
    await handler({ user: "u1", body: { phone: "9876543210" } }, res);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /already linked/);
  });

  it("uses up the WhatsApp verification token, so it can't be reused", async () => {
    let saved = 0;
    stubUser({ _id: new mongoose.Types.ObjectId(), phone: "", save: async () => { saved += 1; } });
    mock.method(User, "exists", async () => null);
    const StoreSettings = require("../models/StoreSettings");
    mock.method(StoreSettings, "findOne", () => ({
      lean: async () => ({ whatsappSettings: { mode: "api", enableOtpVerification: true } }),
      select: () => ({ lean: async () => ({ whatsappSettings: { mode: "api", enableOtpVerification: true } }) })
    }));
    mock.method(PhoneOtp, "findOne", async () => ({ _id: "otp1" }));
    let consumed = 0;
    mock.method(PhoneOtp, "findOneAndDelete", async () => {
      consumed += 1;
      return consumed === 1 ? { _id: "otp1" } : null;
    });

    const first = fakeRes();
    await handler({ user: "u1", body: { phone: "9876543210", phoneVerificationToken: "tok" } }, first);
    assert.equal(first.statusCode, 200, JSON.stringify(first.body));
    assert.equal(saved, 1);

    stubUser({ _id: new mongoose.Types.ObjectId(), phone: "", save: async () => { saved += 1; } });
    const second = fakeRes();
    await handler({ user: "u2", body: { phone: "9876543210", phoneVerificationToken: "tok" } }, second);
    assert.equal(second.statusCode, 400);
    assert.equal(saved, 1);
  });
});

// ── Finding 9: webhook replay under a new event id ───────────────────────────
describe("webhook de-duplication by the signed body", () => {
  it("names the event by its type and the refund, payment or order id", () => {
    assert.equal(
      signedBodyKey({ event: "refund.processed", payload: { refund: { entity: { id: "rfnd_1" } }, payment: { entity: { id: "pay_1" } } } }),
      "body:refund.processed:rfnd_1"
    );
    assert.equal(signedBodyKey({ event: "payment.captured", payload: { payment: { entity: { id: "pay_1" } } } }), "body:payment.captured:pay_1");
    assert.equal(signedBodyKey({ event: "order.paid", payload: { order: { entity: { id: "order_1" } } } }), "body:order.paid:order_1");
    assert.equal(signedBodyKey({ event: "payment.captured", payload: {} }), "");
    assert.equal(signedBodyKey(null), "");
  });

  it("treats a captured body resent with a new event id as a duplicate", async () => {
    const secret = "test_webhook_secret";
    const previous = process.env.RAZORPAY_WEBHOOK_SECRET;
    process.env.RAZORPAY_WEBHOOK_SECRET = secret;
    try {
      const body = { event: "payment.failed", payload: { payment: { entity: { id: "pay_1", order_id: "order_1" } } } };
      const raw = Buffer.from(JSON.stringify(body));
      const signature = crypto.createHmac("sha256", secret).update(raw).digest("hex");

      const seen = new Set(["evt_FIRST", "body:payment.failed:pay_1"]);
      mock.method(WebhookEvent, "findOne", ({ eventId }) => ({ lean: async () => (seen.has(eventId) ? { eventId } : null) }));
      mock.method(WebhookEvent, "create", async ({ eventId }) => {
        if (seen.has(eventId)) throw Object.assign(new Error("dup"), { code: 11000 });
        seen.add(eventId);
        return {};
      });

      const res = fakeRes();
      await paymentWebhookHandler({ body: raw, headers: { "x-razorpay-signature": signature, "x-razorpay-event-id": "evt_NEW" } }, res);
      assert.equal(res.statusCode, 200);
      assert.deepEqual(res.body, { ok: true, duplicate: true });
    } finally {
      process.env.RAZORPAY_WEBHOOK_SECRET = previous;
    }
  });
});
