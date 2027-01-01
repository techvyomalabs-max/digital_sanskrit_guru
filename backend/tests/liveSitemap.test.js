const { test } = require("node:test");
const assert = require("node:assert/strict");
const { liveSitemap } = require("../utils/liveSitemap");

test("a subsequent read reflects publication, rename, withdrawal and store visibility", async (t) => {
  const previous = process.env.ONDEMAND_ENABLED;
  t.after(() => {
    if (previous === undefined) delete process.env.ONDEMAND_ENABLED;
    else process.env.ONDEMAND_ENABLED = previous;
  });
  process.env.ONDEMAND_ENABLED = "true";
  const products = [];
  let enabled = false;
  const options = {
    Product: { find(query) {
      assert.deepEqual(query, { isDeleted: { $ne: true }, hideFromListings: { $ne: true }, optionParent: null });
      return { select: () => ({ lean: async () => products }) };
    } },
    OnDemandProduct: { find(query) {
      assert.equal(query.active, true);
      return { select: () => ({ lean: async () => Array.from({ length: 1001 }, (_, i) => ({ slug: "course-" + i })) }) };
    } },
    loadSettings: async () => ({ settings: { enabled } })
  };
  const read = () => liveSitemap(options);
  assert.doesNotMatch(await read(), /\/product\/|\/ondemand|<lastmod>/);
  products.push({ slug: "part-two", updatedAt: "2026-12-31" });
  assert.match(await read(), /\/product\/part-two<\/loc>\s*<lastmod>2026-12-31/);
  products[0].slug = "new-title";
  assert.doesNotMatch(await read(), /part-two/);
  assert.match(await read(), /\/product\/new-title/);
  products.pop();
  enabled = true;
  const xml = await read();
  assert.doesNotMatch(xml, /\/product\/|\/checkout|\/login|\/terms<\/loc>/);
  assert.match(xml, /\/ondemand\/course-1000/);
  process.env.ONDEMAND_ENABLED = "false";
  assert.doesNotMatch(await read(), /\/ondemand/);
  options.Product.find = () => { throw new Error("offline"); };
  await assert.rejects(read(), /offline/);
});
