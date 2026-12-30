const test = require("node:test");
const assert = require("node:assert/strict");

test("editions: finds the same title's other editions, one each, never itself", async () => {
  const { otherEditions, editionOf } = await import("../../src/utils/editions.js");
  const me = { _id: "1", name: "Dhaturupa Parichaya (Dhāturūpa-paricayaḥ )", isDigital: true, productType: "single" };
  const catalog = [
    me,
    { _id: "2", name: "Dhaturupa Parichaya (Dhāturūpa-paricayaḥ ) -(Kindle Edition) eBook", isDigital: true },
    { _id: "3", name: "Dhaturupa Parichaya (Dhāturūpaparicayaḥ) – Digital Flipbook", isDigital: true },
    { _id: "4", name: "Dhaturupa Parichaya (Dhāturūpa-paricayaḥ) – Paperback" },
    { _id: "5", name: "Dhaturupa Parichaya (Dhāturūpa-paricayaḥ) – Paperback" },
    { _id: "6", name: "Dhaturupa Parichaya (Dhāturūpa-paricayaḥ) – Volume 2 – Paperback" },
    { _id: "7", name: "Dhaturupa Parichaya – Web Version", isDigital: true, hideFromListings: true },
    { _id: "8", name: "Amarakosha – Paperback" }
  ];
  assert.equal(editionOf(me).key, "web-version");
  const found = otherEditions(me, catalog).map((e) => [e.product._id, e.label]);
  assert.deepEqual(found, [["2", "Kindle"], ["3", "Flipbook"], ["4", "Paperback"]], "volume 2 is another book; hidden ones skipped");
});

test("editions: nothing for very short or unrelated titles", async () => {
  const { otherEditions } = await import("../../src/utils/editions.js");
  assert.deepEqual(otherEditions({ _id: "1", name: "Gita" }, [{ _id: "2", name: "Gita – Kindle" }]), []);
  assert.deepEqual(otherEditions(null, []), []);
});

test("editionLabelOf: the category names the format when the name doesn't", async () => {
  const { editionLabelOf, editionOf } = await import("../../src/utils/editions.js");
  const usb = { _id: "1", name: "Learn Basic Sanskrit (Step by Step Approach)", category: "USB Stick", isDigital: false };
  assert.equal(editionLabelOf(usb), "Pendrive");
  // Matching is unchanged: editionOf still treats it the same way as before
  assert.equal(editionOf(usb).key, "paper");
  // A format word in the name still wins over the category
  assert.equal(editionLabelOf({ name: "Gita – Kindle Edition", category: "USB Stick" }), "Kindle");
  assert.equal(editionLabelOf({ name: "Gita", category: "Book - Paperback", isDigital: false }), "Paperback");
  assert.equal(editionLabelOf({ name: "Gita", category: "Web Version", isDigital: true }), "Web Version");
  // A physical category with no known format word is shown as it is
  assert.equal(editionLabelOf({ name: "Gita", category: "Audio CD", isDigital: false }), "Audio CD");
  // Category as an object, and no category at all, behave as before
  assert.equal(editionLabelOf({ name: "Gita", category: { name: "USB Stick" } }), "Pendrive");
  assert.equal(editionLabelOf({ name: "Gita", isDigital: false }), "Paperback");
  assert.equal(editionLabelOf({ name: "Gita", isDigital: true }), "Web Version");
});
