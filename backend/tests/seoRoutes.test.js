const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { APP_ROUTES, isKnownPagePath } = require("../utils/seo");

test("every page route in App.jsx is a known page (so it never answers 404)", () => {
  const appJsx = fs.readFileSync(path.join(__dirname, "../../src/App.jsx"), "utf8");
  const routes = [...appJsx.matchAll(/path="([^"]+)"/g)].map((m) => m[1]).filter((p) => p !== "*");
  assert.ok(routes.length > 20);
  const missing = routes.filter((route) => !APP_ROUTES.includes(route));
  assert.deepEqual(missing, [], "Add these new App.jsx routes to APP_ROUTES in backend/utils/seo.js");
});

test("known pages, with ids, trailing slashes and any letter case", () => {
  for (const p of [
    "/",
    "/collection",
    "/collection/",
    "/Collection",
    "/product/srimad-bhagavadgita",
    "/admin/orders/66f1a2b3c4d5e6f7a8b9c0d1",
    "/my-library/pack/abc/2",
    "/buy/123",
    "/terms"
  ]) {
    assert.equal(isKnownPagePath(p), true, p);
  }
});

test("anything else is a missing page", () => {
  for (const p of [
    "/does-not-exist",
    "/product",
    "/product/a/b",
    "/admin/orders/1/extra",
    "/wp-admin",
    "/collection/old-category",
    "/my-library/pack/abc",
    "/%E0%A4%"
  ]) {
    assert.equal(isKnownPagePath(p), false, p);
  }
});

test("every static store route has a sitemap decision and withdrawn routes leave the XML", () => {
  const { canonicalPathFor, buildSitemapXml } = require("../utils/seo");
  const { isOnDemandEnabled } = require("../utils/onDemandEnabled");
  const source = fs.readFileSync(path.join(__dirname, "../../src/App.jsx"), "utf8");
  const routes = [...source.matchAll(/path="([^"]+)"/g)].map(m => m[1])
    .filter(p => p !== "*" && !p.includes(":") && !p.startsWith("/admin"));
  const excluded = new Set([
    "/account", "/cart", "/checkout", "/login", "/my-library", "/my-orders", "/ondemand/checkout",
    "/ondemand/courses", "/ondemand/orders", "/ondemand/review", "/redeem-gift", "/register",
    "/reset-password", "/search", "/wishlist"
  ]);
  const expected = routes.filter(p => !excluded.has(p) && (p !== "/ondemand" || isOnDemandEnabled()));
  for (const path of expected) assert.ok(canonicalPathFor(path), "Classify new route " + path);
  const urls = [...buildSitemapXml({ siteUrl: "https://example.org" }).matchAll(/<loc>([^<]+)<\/loc>/g)];
  assert.deepEqual(urls.map(m => new URL(m[1]).pathname).sort(),
    expected.filter(p => canonicalPathFor(p) === p).sort());
});
