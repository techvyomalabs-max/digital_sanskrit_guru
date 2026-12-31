const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeOptionsInput, summarizeOptionsForPublic } = require("../utils/productOptions");
const { normalizeBundleFormatsInput, buildSingleFormatChildFields } = require("../utils/bundleFormats");

const A = "507f1f77bcf86cd799439011";
const B = "507f1f77bcf86cd799439012";

test("languages: linked types keep a cleaned language; none stays out", () => {
  const { options, error } = normalizeOptionsInput([
    { product: A, label: "Paperback", language: "  Kannada " },
    { product: B, label: "Paperback" }
  ]);
  assert.equal(error, "");
  assert.deepEqual(options, [
    { product: A, label: "Paperback", language: "Kannada" },
    { product: B, label: "Paperback" }
  ]);
});

test("languages: the same format name is allowed once per language", () => {
  const ok = normalizeBundleFormatsInput([
    { label: "Paperback", language: "Kannada", type: "physical", price: 250 },
    { label: "Paperback", language: "Tamil", type: "physical", price: 260 }
  ]);
  assert.equal(ok.error, "");
  assert.deepEqual(ok.formats.map((f) => [f.language, f.label]), [["Kannada", "Paperback"], ["Tamil", "Paperback"]]);
  assert.notEqual(ok.formats[0].key, ok.formats[1].key);

  const dup = normalizeBundleFormatsInput([
    { label: "Paperback", language: "Kannada", type: "physical", price: 250 },
    { label: "paperback", language: "kannada", type: "physical", price: 250 }
  ]);
  assert.match(dup.error, /already listed/);
  // Without languages the old rule holds
  const old = normalizeBundleFormatsInput([
    { label: "Paperback", type: "physical", price: 1 },
    { label: "Paperback", type: "physical", price: 1 }
  ]);
  assert.match(old.error, /already listed/);
  // Not sent -> not in the result (older saves unchanged)
  assert.equal("language" in normalizeBundleFormatsInput([{ label: "USB", type: "physical", price: 1 }]).formats[0], false);
});

test("languages: a created type's name says its language; public options carry it", () => {
  const fields = buildSingleFormatChildFields(
    { _id: A, name: "Bhagavad Gita" },
    { key: "kannada-paperback", label: "Paperback", language: "Kannada", type: "physical", price: 250 }
  );
  assert.equal(fields.name, "Bhagavad Gita – Kannada · Paperback");
  assert.equal(
    buildSingleFormatChildFields({ _id: A, name: "Bhagavad Gita" }, { key: "paperback", label: "Paperback", type: "physical", price: 250 }).name,
    "Bhagavad Gita – Paperback"
  );

  const pub = summarizeOptionsForPublic(
    { options: [{ product: A, label: "Paperback", language: "Kannada" }, { product: B, label: "Audio Device", language: "" }] },
    new Map([[A, { _id: A, name: "x" }], [B, { _id: B, name: "y" }]])
  );
  assert.equal(pub[0].language, "Kannada");
  assert.equal("language" in pub[1], false);
});

test("languages: the product page helpers", async () => {
  const { optionLanguages, optionDisplayLabel, optionsForLanguage, optionIdForLanguage } = await import("../../src/utils/productOptions.js");
  const opt = (id, label, language, extra = {}) => ({ label, language, product: { _id: id, price: 1, stock: 5, ...extra } });
  const list = [
    opt("k1", "Paperback", "Kannada"),
    opt("k2", "Web Version", "Kannada", { isDigital: true }),
    opt("t1", "Paperback", "Tamil"),
    opt("e2", "Web Version", "English", { isDigital: true }),
    opt("a1", "Audio Device", "")
  ];
  assert.deepEqual(optionLanguages(list), ["Kannada", "Tamil", "English"]);
  assert.equal(optionDisplayLabel(list[0]), "Kannada · Paperback");
  assert.equal(optionDisplayLabel(list[4]), "Audio Device");
  assert.deepEqual(optionsForLanguage(list, "Tamil").map((o) => o.product._id), ["t1", "a1"]);
  // Same format name in the new language when there is one, else the first in that language
  assert.equal(optionIdForLanguage(list, "Tamil", "Paperback"), "t1");
  assert.equal(optionIdForLanguage(list, "English", "Paperback"), "e2");
  assert.equal(optionIdForLanguage(list, "Kannada", "Web Version"), "k2");
  assert.equal(optionIdForLanguage(list, "Hindi", "Paperback"), "");
});
