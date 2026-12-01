const { describe, it, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const mongoose = require("mongoose");

// Razorpay is replaced before the payment routes load, so nothing reaches the real gateway
const razorpayPath = path.join(__dirname, "../utils/razorpay.js");
let createdRazorpayOrders = 0;
require(razorpayPath);
require.cache[razorpayPath].exports = () => ({
  orders: {
    create: async (o) => {
      createdRazorpayOrders += 1;
      return { id: "order_TEST", amount: o.amount, currency: o.currency };
    }
  }
});

const Product = require("../models/Product");
const StoreSettings = require("../models/StoreSettings");
const PaymentIntent = require("../models/PaymentIntent");
const paymentRoutes = require("../routes/paymentRoutes");
const { checkIndianPriceRegion, buildPricingCheck, countryName, isDigitalOnly } = require("../utils/pricingRegion");

const digitalItem = { name: "E-book", isDigital: true };
const physicalItem = { name: "Paperback", isDigital: false };
const indiaDigital = { isInternational: false, normalizedItems: [digitalItem] };

afterEach(() => mock.restoreAll());

describe("checkIndianPriceRegion (before payment)", () => {
  it("refuses an Indian-priced digital order from outside India, naming the country", () => {
    const result = checkIndianPriceRegion(indiaDigital, "US");
    assert.equal(result.ok, false);
    assert.equal(result.status, 409);
    assert.equal(result.code, "INDIA_PRICE_OUTSIDE_INDIA");
    assert.equal(result.ipCountry, "US");
    assert.match(result.message, /United States/);
    assert.match(result.message, /VPN/);
  });

  it("allows it from India, or when the IP country can't be told", () => {
    assert.equal(checkIndianPriceRegion(indiaDigital, "IN").ok, true);
    assert.equal(checkIndianPriceRegion(indiaDigital, "").ok, true);
    assert.equal(checkIndianPriceRegion(indiaDigital, undefined).ok, true);
  });

  it("leaves orders priced for another country alone, wherever the buyer is", () => {
    assert.equal(checkIndianPriceRegion({ isInternational: true, normalizedItems: [digitalItem] }, "IN").ok, true);
    assert.equal(checkIndianPriceRegion({ isInternational: true, normalizedItems: [digitalItem] }, "US").ok, true);
  });

  it("leaves orders with a physical item alone (they ship to the address given)", () => {
    assert.equal(checkIndianPriceRegion({ isInternational: false, normalizedItems: [physicalItem] }, "US").ok, true);
    assert.equal(checkIndianPriceRegion({ isInternational: false, normalizedItems: [digitalItem, physicalItem] }, "US").ok, true);
  });
});

describe("buildPricingCheck (after payment)", () => {
  it("flags an Indian-priced digital order paid with a card issued abroad", () => {
    const check = buildPricingCheck({ totals: indiaDigital, ipCountry: "in", payment: { international: true } });
    assert.deepEqual(check, {
      ipCountry: "IN",
      paidWithInternationalCard: true,
      flagged: true,
      reason: "Indian price for a digital order, paid with a card issued outside India."
    });
  });

  it("doesn't flag an Indian card, a foreign-priced order, or a physical order", () => {
    assert.equal(buildPricingCheck({ totals: indiaDigital, ipCountry: "IN", payment: { international: false } }).flagged, false);
    assert.equal(
      buildPricingCheck({ totals: { isInternational: true, normalizedItems: [digitalItem] }, ipCountry: "US", payment: { international: true } }).flagged,
      false
    );
    assert.equal(
      buildPricingCheck({ totals: { isInternational: false, normalizedItems: [physicalItem] }, ipCountry: "US", payment: { international: true } }).flagged,
      false
    );
  });

  it("records 'unknown' when there was no payment or Razorpay didn't say", () => {
    assert.equal(buildPricingCheck({ totals: indiaDigital, ipCountry: "", payment: null }).paidWithInternationalCard, null);
    assert.equal(buildPricingCheck({ totals: indiaDigital, ipCountry: "", payment: {} }).paidWithInternationalCard, null);
  });
});

describe("helpers", () => {
  it("names countries from their codes", () => {
    assert.equal(countryName("US"), "United States");
    assert.equal(countryName("de"), "Germany");
    assert.equal(countryName(""), "");
  });

  it("treats an empty order as not digital-only", () => {
    assert.equal(isDigitalOnly([]), false);
    assert.equal(isDigitalOnly([digitalItem]), true);
  });
});

describe("POST /api/payment/create-order", () => {
  const layer = paymentRoutes.stack.find((l) => l.route?.path === "/create-order" && l.route.methods.post);
  const handler = layer.route.stack[layer.route.stack.length - 1].handle;
  const ebookId = new mongoose.Types.ObjectId();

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

  function stubStore() {
    const ebook = { _id: ebookId, name: "Sanskrit E-book", price: 199, internationalPrice: 15, isDigital: true, digitalType: "webreader", stock: 0 };
    mock.method(Product, "find", () => ({
      populate: () => ({ lean: async () => [ebook] }),
      select: () => ({ lean: async () => [ebook] }),
      lean: async () => [ebook]
    }));
    mock.method(StoreSettings, "findOne", () => ({ lean: async () => ({}) }));
    mock.method(PaymentIntent, "create", async () => ({}));
  }

  const indiaOrder = {
    items: [{ product: String(ebookId), quantity: 1 }],
    shipping: { country: "India" }
  };

  it("refuses India pricing for a digital order from a US connection, before Razorpay is called", async () => {
    stubStore();
    createdRazorpayOrders = 0;
    const res = fakeRes();
    await handler({ body: indiaOrder, ip: "8.8.8.8", headers: {} }, res);
    assert.equal(res.statusCode, 409, JSON.stringify(res.body));
    assert.equal(res.body.code, "INDIA_PRICE_OUTSIDE_INDIA");
    assert.equal(createdRazorpayOrders, 0);
  });

  it("ignores a country header the visitor set themselves", async () => {
    stubStore();
    const res = fakeRes();
    await handler({ body: indiaOrder, ip: "8.8.8.8", headers: { "cf-ipcountry": "IN", "x-country": "IN" } }, res);
    assert.equal(res.statusCode, 409);
  });

  it("goes ahead from an Indian connection", async () => {
    stubStore();
    createdRazorpayOrders = 0;
    const res = fakeRes();
    await handler({ body: indiaOrder, ip: "49.36.0.1", headers: {} }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(createdRazorpayOrders, 1);
  });

  it("goes ahead when the US buyer chooses their own country", async () => {
    stubStore();
    createdRazorpayOrders = 0;
    const res = fakeRes();
    await handler({ body: { ...indiaOrder, shipping: { country: "United States" } }, ip: "8.8.8.8", headers: {} }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(createdRazorpayOrders, 1);
  });
});
