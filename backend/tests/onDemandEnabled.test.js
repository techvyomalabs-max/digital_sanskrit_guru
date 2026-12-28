const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { isOnDemandEnabled, isOnDemandPagePath } = require("../utils/onDemandEnabled");
const { isKnownPagePath, buildSitemapXml } = require("../utils/seo");

const original = process.env.ONDEMAND_ENABLED;
const restore = () => {
  if (original === undefined) delete process.env.ONDEMAND_ENABLED;
  else process.env.ONDEMAND_ENABLED = original;
};

describe("OnDemand on/off switch", () => {
  afterEach(restore);

  it("is on unless set to false", () => {
    delete process.env.ONDEMAND_ENABLED;
    assert.equal(isOnDemandEnabled(), true);
    process.env.ONDEMAND_ENABLED = "true";
    assert.equal(isOnDemandEnabled(), true);
    process.env.ONDEMAND_ENABLED = " FALSE ";
    assert.equal(isOnDemandEnabled(), false);
  });

  it("knows which pages are OnDemand's", () => {
    for (const p of ["/ondemand", "/ondemand/", "/ondemand/courses", "/ondemand/some-slug", "/admin/ondemand/orders", "/admin/print-queue", "/admin/printer-activity"]) {
      assert.equal(isOnDemandPagePath(p), true, p);
    }
    for (const p of ["/", "/ondemandx", "/product/ondemand", "/admin/orders", "/admin/print-queue-x"]) {
      assert.equal(isOnDemandPagePath(p), false, p);
    }
  });

  it("makes OnDemand pages missing pages when off", () => {
    process.env.ONDEMAND_ENABLED = "false";
    assert.equal(isKnownPagePath("/ondemand"), false);
    assert.equal(isKnownPagePath("/ondemand/some-slug"), false);
    assert.equal(isKnownPagePath("/admin/print-queue"), false);
    assert.equal(isKnownPagePath("/collection"), true);
    delete process.env.ONDEMAND_ENABLED;
    assert.equal(isKnownPagePath("/ondemand"), true);
  });

  it("leaves OnDemand out of the sitemap when off", () => {
    const onDemandProducts = [{ slug: "gita-course" }];
    process.env.ONDEMAND_ENABLED = "false";
    const off = buildSitemapXml({ products: [{ slug: "book" }], onDemandProducts });
    assert.ok(!off.includes("/ondemand"));
    assert.ok(off.includes("/product/book"));
    delete process.env.ONDEMAND_ENABLED;
    const on = buildSitemapXml({ products: [], onDemandProducts });
    assert.ok(on.includes("/ondemand/gita-course"));
    assert.ok(on.includes("/ondemand</loc>"));
  });
});
