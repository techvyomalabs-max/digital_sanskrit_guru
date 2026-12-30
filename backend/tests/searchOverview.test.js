const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const express = require("express");
const router = require("../routes/searchOverviewRoutes");
const { publicReferences, overviewQuery, relatedReferences } = require("../utils/searchOverview.mjs");
const { getOverviewQuery, readOverview } = require("../../src/utils/searchOverview.js");

const book = { title: "Gita", url: "https://digitalsanskritguru.com/product/gita", platform_id: "dsg" };
const course = { title: "Chanting", url: "https://sanskritfromhome.org/course-details/gita", platform_id: "sfh" };
const event = { title: "Gita festival", url: "https://vyoma.org/gita-festival/", platform_id: "vyoma" };
const products = [{ slug: "gita" }];

test("preserves submitted words, scripts, IAST and age preferences", () => {
  for (const q of ["Gītā for age 8", "bhagavad geete", "व्याकरणम्", "गीता की पुस्तक", "ಗೀತಾ ಪುಸ್ತಕ", "கீதை", "గీత"]) {
    assert.equal(getOverviewQuery(" " + q + " "), q);
  }
});

test("browser and server both skip private and invalid searches", () => {
  for (const q of [null, 7, {}, "", "x", "a".repeat(201), "payment failed", "my orders", "my digital library",
    "a@example.org", "call 91234 56789", "ಕರೆ ೯೮೭೬೫೪೩೨೧೦", "otp 1234", "पासवर्ड", "ನನ್ನ ಖಾತೆ", "ऑर्डर",
    "பணம்", "నా ఖాతా", "https://example.org", "hello\nworld"]) {
    assert.equal(overviewQuery(q), "");
    assert.equal(getOverviewQuery(q), "");
  }
});

test("citations are public, deduplicated and DSG first", () => {
  const bad = [
    "https://digitalsanskritguru.com.example.org/product/gita", "https://digitalsanskritguru.com//example.org",
    "http://vyoma.org/help", "https://vyoma.org:8000/", "https://x@vyoma.org/", "javascript:alert(1)",
    "https://vyoma.org/a?token=example", "https://vyoma.org/#secret", "https://vyoma.org/%61dmin",
    "https://vyoma.org/wp-admin/", "https://digitalsanskritguru.com/my-library",
    "https://digitalsanskritguru.com/product/%2Fother", "https://digitalsanskritguru.com/product/../about"
  ].map(url => ({ title: "Bad", url }));
  assert.deepEqual(publicReferences([...bad, null, { ...book, platform_id: "sfh" }, course, book, course]), [book, course]);
});

test("renders only text and cited links that are still in the public catalogue", () => {
  const data = { message: "**Start here**\n\n- [Read this](" + book.url + ")", sources: [book], related: [course] };
  assert.deepEqual(readOverview(data, products), {
    text: "Start here\n\n• Read this", sources: [book]
  });
  assert.equal(readOverview(data, [{ slug: "older-edition" }]), null);
  assert.equal(readOverview({ ...data, sources: [] }, products), null);
  for (const message of ["", "See " + course.url, "[External](https://example.org)", "<img src=x>", {}]) {
    assert.equal(readOverview({ ...data, message }, products), null);
  }
});

test("partner links survive absent, uncited and withdrawn answers and never become citations", () => {
  const hits = [book, course, { title: "Unsafe", url: "https://elsewhere.example/" }, course, event];
  for (const answer of [null, { message: "Uncited", sources: [] }, { message: "Stale", sources: [book] }]) {
    const result = readOverview(answer, []);
    assert.equal(result, null);
    assert.deepEqual(relatedReferences(hits, result?.sources), [course, event]);
  }
  assert.deepEqual(relatedReferences(hits, [course]), [event]);
  assert.deepEqual(relatedReferences([book, { ...course, platform_id: "vyoma" }]), []);
});

test("proxy uses the title-aware overview API and returns partner links independently", async t => {
  const app = express();
  app.use(express.json());
  app.use("/api/search", router);
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const localFetch = global.fetch;
  const search = (query, path = "overview") => localFetch("http://127.0.0.1:" + server.address().port + "/api/search/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer visitor", Cookie: "uid=abc" },
    body: JSON.stringify({ query, platform_id: "all", history: ["private"], session_id: "visitor" })
  });
  for (const key of ["VYOMA_SEARCH_OVERVIEW_TOKEN", "VYOMA_RELATED_SEARCH_TOKEN"]) {
    const token = process.env[key];
    delete process.env[key];
    t.after(() => {
      if (token === undefined) delete process.env[key];
      else process.env[key] = token;
    });
  }
  const calls = [];
  const answer = { status: "ready", overview: "ಗೀತಾ", sources: [book], cards: [event], feedback_receipt: "private" };
  let reply = answer;
  let related = [course, book, course, event];
  t.mock.method(global, "fetch", async (url, options) => {
    calls.push({ url, ...options });
    const value = await (url.endsWith("/search/overview") ? reply : related);
    if (value instanceof Error) throw value;
    return value instanceof Response ? value : Response.json(value);
  });

  const query = "ಭಗವದ್ಗೀತೆ ಕಲಿಯುವುದು ಹೇಗೆ?";
  assert.equal((await search(query)).status, 204);
  assert.equal((await search(query, "related")).status, 204);
  process.env.VYOMA_RELATED_SEARCH_TOKEN = "catalogue";
  assert.equal((await search(query)).status, 204);
  assert.equal((await search("my orders", "related")).status, 204);
  assert.equal(calls.length, 0);
  const links = await search(query, "related");
  assert.equal(links.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await links.json(), { related: [course, event] });
  assert.equal(calls.length, 1);
  process.env.VYOMA_SEARCH_OVERVIEW_TOKEN = "fixture";
  assert.equal((await search("my payment")).status, 204);
  assert.equal(calls.length, 1);

  const ok = await search(query);
  assert.equal(ok.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await ok.json(), { message: "ಗೀತಾ", sources: [book] });
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.match(call.url, /^https:\/\/cross-platform-chatbot\.ai\.vyoma\.org\/v1\/search(?:\/overview)?$/);
    assert.equal(call.redirect, "error");
    assert.deepEqual(call.headers, {
      "Content-Type": "application/json", Authorization: call.url.endsWith("/overview") ? "Bearer fixture" : "Bearer catalogue"
    });
    assert.deepEqual(JSON.parse(call.body), call.url.endsWith("/overview")
      ? { platform_id: "dsg", query }
      : { platform_id: "dsg", query, mode: "related" });
  }

  delete process.env.VYOMA_RELATED_SEARCH_TOKEN;
  const copiedTitle = "Bhagavad Gita - Flipbook - Digital Sanskrit Guru";
  reply = { status: "none", overview: "", sources: [] };
  const before = calls.length;
  assert.equal((await search(copiedTitle)).status, 204);
  assert.equal(calls.length, before + 1);
  assert.ok(calls.at(-1).url.endsWith("/search/overview"));
  assert.deepEqual(JSON.parse(calls.at(-1).body), { platform_id: "dsg", query: copiedTitle });
  const waiting = Promise.withResolvers();
  reply = waiting.promise;
  const pending = search(query);
  assert.deepEqual(await (await search(query, "related")).json(), { related: [course, event] });
  waiting.resolve(answer);
  assert.equal((await pending).status, 200);

  related = new Error("catalogue unavailable");
  assert.equal((await search(query, "related")).status, 204);
  assert.deepEqual(await (await search(query)).json(), { message: "ಗೀತಾ", sources: [book] });
  related = [];
  assert.equal((await search(query, "related")).status, 204);
  related = [course];
  for (reply of [new Response("", { status: 429 }), new Error("timeout"), new Response("not JSON"),
    { ...answer, sources: [] }, { ...answer, status: "unavailable" }]) {
    const response = await search(query);
    assert.equal(response.status, 204);
    assert.equal(await response.text(), "");
    assert.deepEqual(await (await search(query, "related")).json(), { related: [course] });
  }
});
