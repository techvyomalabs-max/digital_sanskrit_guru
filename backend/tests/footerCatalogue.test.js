const test = require("node:test");
const assert = require("node:assert/strict");

const CDN = "https://d185zuld18le4r.cloudfront.net";

test("footer catalogue: defaults to the built-in file, shown", () => {
  const { normalizeCatalogue } = require("../routes/settingsRoutes");
  assert.deepEqual(normalizeCatalogue(undefined), { enabled: true, url: "", fileName: "", updatedAt: null });
  assert.equal(normalizeCatalogue({ enabled: false }).enabled, false);
});

test("footer catalogue: only a PDF on this site's media CDN can be set", () => {
  process.env.MEDIA_CDN_URL = CDN;
  const { readCatalogueInput } = require("../routes/settingsRoutes");
  const ok = readCatalogueInput({ url: `${CDN}/dsg/production/catalogue/abc.pdf`, fileName: "Brochure Dec.pdf" }, {});
  assert.equal(ok.error, undefined);
  assert.equal(ok.catalogue.url, `${CDN}/dsg/production/catalogue/abc.pdf`);
  assert.equal(ok.catalogue.fileName, "Brochure Dec.pdf");
  assert.ok(ok.catalogue.updatedAt);

  for (const bad of [
    "https://evil.example.com/catalogue.pdf",
    `http://d185zuld18le4r.cloudfront.net/x.pdf`,
    `${CDN}/dsg/production/catalogue/abc.exe`,
    `${CDN}.evil.com/x.pdf`,
    "javascript:alert(1)"
  ]) {
    assert.match(readCatalogueInput({ url: bad }, {}).error || "", /Upload the catalogue PDF/, bad);
  }
  assert.ok(readCatalogueInput("nope", {}).error);
});

test("footer catalogue: hiding keeps the file; clearing the link goes back to the built-in file", () => {
  process.env.MEDIA_CDN_URL = CDN;
  const { readCatalogueInput } = require("../routes/settingsRoutes");
  const current = { enabled: true, url: `${CDN}/c/a.pdf`, fileName: "a.pdf", updatedAt: "2026-12-31T00:00:00.000Z" };
  const hidden = readCatalogueInput({ enabled: false }, current).catalogue;
  assert.equal(hidden.enabled, false);
  assert.equal(hidden.url, current.url);
  assert.equal(hidden.updatedAt, current.updatedAt);
  const reset = readCatalogueInput({ url: "" }, current).catalogue;
  assert.equal(reset.url, "");
  assert.equal(reset.fileName, "");
});

test("footer catalogue: the upload kind takes PDFs up to 30 MB, public", () => {
  const media = require("../utils/mediaPresign");
  const key = media.buildObjectKey({ prefix: "dsg/production", kind: "catalogue", contentType: "application/pdf" });
  assert.match(key, /^dsg\/production\/catalogue\/[0-9a-f-]+\.pdf$/);
  assert.throws(() => media.buildObjectKey({ prefix: "x", kind: "catalogue", contentType: "image/png" }), /Invalid content type/);
});
