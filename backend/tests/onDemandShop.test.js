const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { saleActive, currentPrice, forShop, reviewSummary } = require("../utils/onDemandShop");
const { priceOnDemandBundle } = require("../utils/onDemandPricing");
const { buildSitemapXml } = require("../utils/seo");

const day = 24 * 60 * 60 * 1000;
const now = new Date("2027-01-15T10:00:00+05:30");

describe("OnDemand sale price", () => {
  test("applies only below the price and within its dates", () => {
    assert.equal(saleActive({ price: 500, salePrice: 399 }, now), true);
    assert.equal(saleActive({ price: 500, salePrice: 0 }, now), false);
    assert.equal(saleActive({ price: 500, salePrice: 500 }, now), false, "not lower: no sale");
    assert.equal(saleActive({ price: 500, salePrice: 399, saleStart: new Date(now.getTime() + day) }, now), false, "not started");
    assert.equal(saleActive({ price: 500, salePrice: 399, saleEnd: new Date(now.getTime() - day) }, now), false, "ended");
    assert.equal(currentPrice({ price: 500, salePrice: 399, saleEnd: new Date(now.getTime() + day) }, now), 399);
    assert.equal(currentPrice({ price: 500, salePrice: 399, saleEnd: new Date(now.getTime() - day) }, now), 500);
  });

  test("the shop shows the sale price with the regular price struck through", () => {
    const shown = forShop({ _id: "a", price: 500, mrp: 0, salePrice: 399, saleStart: null, saleEnd: null }, now);
    assert.equal(shown.price, 399);
    assert.equal(shown.mrp, 500);
    assert.equal(shown.regularPrice, 500);
    assert.equal(shown.onSale, true);
    assert.equal("salePrice" in shown, false, "sale details stay on the server");
    const plain = forShop({ _id: "b", price: 500, mrp: 600, salePrice: 0, saleEnd: null }, now);
    assert.deepEqual([plain.price, plain.mrp, plain.onSale], [500, 600, undefined]);
  });

  test("checkout charges the sale price for the course", () => {
    const settings = {
      devices: [{ key: "pendrive", label: "Pendrive", hsnSac: "8523", gstRate: 18, weightGrams: 50, courseSizeGb: 1, types: [{ key: "std", label: "Standard", storages: [{ label: "8 GB", price: 0 }] }] }],
      printable: { softbind: 299, hardbind: 499 }
    };
    const course = { _id: "64a000000000000000000009", name: "Gita", price: 590, salePrice: 472, saleEnd: new Date(Date.now() + day) };
    const r = priceOnDemandBundle({ settings, storeSettings: {}, products: [course], selection: { deviceKey: "pendrive", typeKey: "std", courses: [{ product: course._id }] } });
    assert.equal(r.lines.find((l) => l.kind === "course").price, 472);
  });
});

describe("OnDemand reviews", () => {
  test("average to one decimal and count", () => {
    assert.deepEqual(reviewSummary([]), { rating: 0, reviewsCount: 0 });
    assert.deepEqual(reviewSummary([{ rating: 5 }, { rating: 4 }, { rating: 4 }]), { rating: 4.3, reviewsCount: 3 });
  });
});

describe("OnDemand sitemap", () => {
  test("lists shown OnDemand products by their readable link", () => {
    const xml = buildSitemapXml({ siteUrl: "https://example.com", onDemandProducts: [{ slug: "bhagavad-gita-audio" }, { slug: "" }] });
    assert.ok(xml.includes("<loc>https://example.com/ondemand/bhagavad-gita-audio</loc>"));
    assert.equal((xml.match(/\/ondemand\//g) || []).length, 1);
  });
});
