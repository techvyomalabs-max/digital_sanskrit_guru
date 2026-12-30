const test = require("node:test");
const assert = require("node:assert/strict");

test("formatWarnings: a digital bundle isn't flagged for a missing access link", async () => {
  const { formatWarnings } = await import("../../src/utils/formatWarnings.js");
  const bundle = { price: 1514, isDigital: true, productType: "bundle", bundleItems: [{ product: "a" }, { product: "b" }] };
  assert.deepEqual(formatWarnings(bundle), []);
  // Spotted by its items too, when productType isn't set
  assert.deepEqual(formatWarnings({ price: 1514, isDigital: true, bundleItems: [{ product: "a" }] }), []);
  // A plain web version with no link is still flagged
  assert.deepEqual(formatWarnings({ price: 296, isDigital: true }), ["No access link"]);
  assert.deepEqual(formatWarnings({ price: 296, isDigital: true, digitalDelivery: "external" }), ["No access link"]);
  // A physical bundle still gets its stock and weight checks
  assert.deepEqual(formatWarnings({ price: 2701, isDigital: false, productType: "bundle", bundleItems: [{}], stock: 0 }), ["Out of stock", "No package weight"]);
});
