const { test, mock } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");

// The shop listing with "Also show in" categories: the product shows in its own category and
// in each extra one, the filter list and counts include them, and nothing else changes.
test("extra categories: listed in each ticked category, counted, own category unchanged", async (t) => {
  const Product = require("../models/Product");
  const StoreSettings = require("../models/StoreSettings");
  const { appCache } = require("../utils/cache");
  appCache.flushAll();

  const docs = [
    { _id: "507f1f77bcf86cd799439011", name: "Saptaha Stotra Sangraha", price: 199, category: "Web Version", extraCategories: ["Combo"], stock: 5 },
    { _id: "507f1f77bcf86cd799439012", name: "Gita Combo", price: 999, category: "Combo", productType: "bundle", bundleItems: [{ product: null }], stock: 5 },
    { _id: "507f1f77bcf86cd799439013", name: "Dhaturupa", price: 199, category: "Web Version", stock: 5 }
  ];
  const chain = (result) => {
    const c = { select: () => c, populate: () => c, sort: () => c, limit: () => c, lean: async () => result };
    return c;
  };
  t.mock.method(Product, "find", () => chain(docs.map((d) => ({ ...d }))));
  t.mock.method(StoreSettings, "findOne", () => chain(null));

  const app = express();
  app.use("/api/products", require("../routes/productRoutes"));
  const server = app.listen(0);
  t.after(() => server.close());
  const get = (path) =>
    new Promise((resolve, reject) => {
      http.get({ port: server.address().port, path }, (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve(JSON.parse(Buffer.concat(chunks).toString())));
      }).on("error", reject);
    });

  const combo = await get("/api/products?page=1&limit=20&category=Combo");
  const comboNames = (combo.items || combo.products || []).map((p) => p.name).sort();
  assert.deepEqual(comboNames, ["Gita Combo", "Saptaha Stotra Sangraha"]);
  assert.equal(combo.categoryCounts.Combo, 2);
  assert.equal(combo.categoryCounts["Web Version"], 2);

  const web = await get("/api/products?page=1&limit=20&category=Web%20Version");
  assert.deepEqual((web.items || web.products || []).map((p) => p.name).sort(), ["Dhaturupa", "Saptaha Stotra Sangraha"]);
  // Its own category is still Web Version (tax and invoices read this)
  assert.equal((web.items || web.products).find((p) => p.name.startsWith("Saptaha")).category, "Web Version");
  appCache.flushAll();
});
