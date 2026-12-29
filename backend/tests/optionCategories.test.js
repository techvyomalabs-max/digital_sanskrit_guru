const { describe, it, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Product = require("../models/Product");
const { attachOptionCategories } = require("../routes/productRoutes");

const id = () => new mongoose.Types.ObjectId();
const findReturning = (docs) => () => ({ select: () => ({ lean: async () => docs }) });

describe("categories of grouped formats", () => {
  afterEach(() => mock.restoreAll());

  it("adds the linked formats' other categories", async () => {
    const ebook = id(), audio = id(), sameCat = id(), general = id();
    mock.method(Product, "find", findReturning([
      { _id: ebook, category: "eBooks" },
      { _id: audio, category: "Audio" },
      { _id: sameCat, category: "books" },
      { _id: general, category: "General" }
    ]));
    const parent = {
      name: "Gita Book", category: "Books", hasOptions: true,
      options: [{ product: ebook }, { product: audio }, { product: sameCat }, { product: { _id: general } }]
    };
    const plain = { name: "Other", category: "Books" };
    await attachOptionCategories([parent, plain]);
    assert.deepEqual(parent.optionCategories, ["eBooks", "Audio"]);
    assert.equal(plain.optionCategories, undefined);
  });

  it("skips the lookup when nothing is grouped", async () => {
    const find = mock.method(Product, "find", findReturning([]));
    await attachOptionCategories([{ category: "Books" }, { category: "Audio", hasOptions: false, options: [{ product: id() }] }]);
    assert.equal(find.mock.callCount(), 0);
  });
});

describe("format cards for other categories", () => {
  afterEach(() => mock.restoreAll());

  it("returns each linked format under its own category, not the main product's", async () => {
    const { loadFormatCards } = require("../routes/productRoutes");
    const bulk = id(), paperback = id(), gone = id();
    const parent = {
      _id: id(), name: "Gita", category: "Book-Paperback", hasOptions: true, optionCategories: ["Bulk Products"],
      options: [{ product: paperback }, { product: bulk }, { product: gone }]
    };
    mock.method(Product, "find", () => ({
      select: () => ({ populate: () => ({ lean: async () => [
        { _id: bulk, name: "Gita - Bulk Purchase", category: "Bulk Products", optionParent: parent._id },
        { _id: paperback, name: "Gita - Paperback", category: "Book-Paperback", optionParent: parent._id }
      ] }) })
    }));
    const cards = await loadFormatCards([parent, { _id: id(), name: "Other", category: "Audio" }]);
    assert.equal(cards.size, 1);
    const [card] = [...cards.values()][0];
    assert.equal(card.name, "Gita - Bulk Purchase");
    assert.equal(card.category, "Bulk Products");
  });

  it("does nothing when no product has formats in other categories", async () => {
    const { loadFormatCards } = require("../routes/productRoutes");
    const find = mock.method(Product, "find", () => { throw new Error("should not query"); });
    const cards = await loadFormatCards([{ category: "Books", hasOptions: true, options: [{ product: id() }] }]);
    assert.equal(cards.size, 0);
    assert.equal(find.mock.callCount(), 0);
  });
});

describe("full product list with format cards (search page)", () => {
  const http = require("node:http");
  const express = require("express");
  const { appCache } = require("../utils/cache");
  afterEach(() => {
    mock.restoreAll();
    appCache.flushAll();
  });

  async function get(path) {
    const app = express();
    app.use("/api/products", require("../routes/productRoutes"));
    const server = app.listen(0);
    try {
      return await new Promise((resolve, reject) => {
        http.get({ port: server.address().port, path }, (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => resolve(JSON.parse(Buffer.concat(chunks).toString())));
        }).on("error", reject);
      });
    } finally {
      server.close();
    }
  }

  it("adds each linked format from another category as its own card, only when asked", async () => {
    appCache.flushAll();
    const parentId = id(), bulkId = id(), paperbackId = id();
    const parent = { _id: parentId, name: "Gita", category: "Book-Paperback", hasOptions: true, options: [{ product: paperbackId }, { product: bulkId }] };
    const other = { _id: id(), name: "Other", category: "Audio" };
    const bulk = { _id: bulkId, name: "Gita - Bulk Purchase", category: "Bulk Products", optionParent: parentId, hideFromListings: true };
    const paperback = { _id: paperbackId, name: "Gita - Paperback", category: "Book-Paperback", optionParent: parentId, hideFromListings: true };
    const lean = (docs) => ({ lean: async () => docs });
    mock.method(Product, "find", (filter) => {
      const ids = filter?._id?.$in;
      if (ids) {
        const picked = [bulk, paperback].filter((d) => ids.map(String).includes(String(d._id)));
        // attachOptionCategories: .select().lean(); loadFormatCards: .select().populate().lean()
        return { select: () => ({ ...lean(picked), populate: () => lean(picked) }) };
      }
      return { select: () => ({ populate: () => ({ populate: () => lean([parent, other]) }) }) };
    });

    const plain = await get("/api/products");
    assert.deepEqual(plain.map((p) => p.name), ["Gita", "Other"]);

    const withFormats = await get("/api/products?withFormats=1");
    assert.deepEqual(withFormats.map((p) => p.name), ["Gita", "Other", "Gita - Bulk Purchase"]);
    const card = withFormats[2];
    assert.equal(card.isFormatCard, true);
    assert.equal(card.formatParentId, String(parentId));
    assert.equal(card.category, "Bulk Products");
  });
});
