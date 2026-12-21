const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const express = require("express");
const router = require("../routes/searchOverviewRoutes");
const { publicReferences, overviewQuery } = require("../utils/searchOverview.mjs");
const { getOverviewQuery, readOverview } = require("../../src/utils/searchOverview.js");

const book = { title: "Gita", url: "https://digitalsanskritguru.com/product/gita", platform_id: "dsg" };
const course = { title: "Chanting", url: "https://sanskritfromhome.org/course-details/gita", platform_id: "sfh" };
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
    text: "Start here\n\n• Read this", sources: [book], related: [course]
  });
  assert.equal(readOverview(data, [{ slug: "older-edition" }]), null);
  assert.equal(readOverview({ ...data, sources: [] }, products), null);
  for (const message of ["", "See " + course.url, "[External](https://example.org)", "<img src=x>", {}]) {
    assert.equal(readOverview({ ...data, message }, products), null);
  }
});

test("proxy sends only the search, isolates related hits and fails quietly", async t => {
  const app = express();
  app.use(express.json());
  app.use("/api/search/overview", router);
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const localFetch = global.fetch;
  const search = query => localFetch("http://127.0.0.1:" + server.address().port + "/api/search/overview", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer visitor", Cookie: "uid=abc" },
    body: JSON.stringify({ query, platform_id: "all", history: ["private"], session_id: "visitor" })
  });
  const token = process.env.VYOMA_SEARCH_OVERVIEW_TOKEN;
  t.after(() => {
    if (token === undefined) delete process.env.VYOMA_SEARCH_OVERVIEW_TOKEN;
    else process.env.VYOMA_SEARCH_OVERVIEW_TOKEN = token;
  });
  const calls = [];
  const answer = { status: "ready", message: "ಗೀತಾ", cards: [{ ...book, details: ["extra"] }], feedback_receipt: "private" };
  let reply = answer;
  let related = [course, book, course];
  t.mock.method(global, "fetch", async (url, options) => {
    calls.push({ url, ...options });
    const value = url.endsWith("/chat") ? reply : related;
    if (value instanceof Error) throw value;
    return value instanceof Response ? value : Response.json(value);
  });

  delete process.env.VYOMA_SEARCH_OVERVIEW_TOKEN;
  const query = "ಗೀತಾ ಪುಸ್ತಕ";
  assert.equal((await search(query)).status, 204);
  process.env.VYOMA_SEARCH_OVERVIEW_TOKEN = "fixture";
  assert.equal((await search("my payment")).status, 204);
  assert.equal(calls.length, 0);

  const ok = await search(query);
  assert.equal(ok.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await ok.json(), { message: "ಗೀತಾ", sources: [book], related: [course] });
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.match(call.url, /^https:\/\/cross-platform-chatbot\.ai\.vyoma\.org\/v1\/(chat|search)$/);
    assert.equal(call.redirect, "error");
    assert.deepEqual(call.headers, { "Content-Type": "application/json", Authorization: "Bearer fixture" });
    assert.deepEqual(JSON.parse(call.body), call.url.endsWith("/chat")
      ? { platform_id: "dsg", message: query }
      : { platform_id: "dsg", query, mode: "search" });
  }

  related = new Error("catalogue unavailable");
  assert.deepEqual(await (await search(query)).json(), { message: "ಗೀತಾ", sources: [book], related: [] });
  related = [course];
  for (reply of [new Response("", { status: 429 }), new Error("timeout"), new Response("not JSON"),
    { ...answer, cards: [] }, { ...answer, status: "unavailable" }]) {
    const response = await search(query);
    assert.equal(response.status, 204);
    assert.equal(await response.text(), "");
  }
});
