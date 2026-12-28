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
