const test = require("node:test");
const assert = require("node:assert/strict");
const stats = require("../utils/edmingleStats");

const EDMINGLE = {
  EDMINGLE_API_URL: "vyoma-api.edmingle.com",
  EDMINGLE_INSTITUTION_ID: "483",
  EDMINGLE_ORG_ID: "683",
  EDMINGLE_API_KEY: "test-key"
};

// Replies like the real services; SFH's feed starts with blank lines
const reply = (body, status = 200) => ({ ok: status < 400, status, text: async () => `\n\n${JSON.stringify(body)} ` });
const SFH_BODY = { code: 200, message: "Success", institution: { num_courses: 512, num_students: 137717, num_teachers: 133 } };
const ORG_BODY = {
  code: 200,
  institution: [
    { organization_id: 683, organization_name: "Vyoma", num_students: 137994, num_packages: 599, num_published_packages: 599, branch_manager_email: ["x@example.com"] },
    { organization_id: 5799, organization_name: "Demo", num_students: 54, num_packages: 126, num_published_packages: 126 }
  ]
};

test("stats: SFH's own feed is used first, with no key needed", async () => {
  stats.resetForTests();
  const urls = [];
  const result = await stats.getCommunityStats({
    env: {},
    fetchImpl: async (url) => {
      urls.push(url);
      return reply(SFH_BODY);
    }
  });
  assert.deepEqual(urls, ["https://www.sanskritfromhome.org/api/counter_hero_section.php"]);
  assert.equal(result.learners, 137717);
  assert.equal(result.courses, 512);
  assert.equal(result.source, "sanskritfromhome");
});

test("stats: falls back to Edmingle, counting only our organisation", async () => {
  stats.resetForTests();
  let seen;
  const result = await stats.getCommunityStats({
    env: EDMINGLE,
    fetchImpl: async (url, opts) => {
      if (url.includes("sanskritfromhome")) return reply({}, 403);
      seen = { url, headers: opts.headers };
      return reply(ORG_BODY);
    }
  });
  assert.equal(seen.url, "https://vyoma-api.edmingle.com/nuSource/api/v1/institution/organizations?institution_id=483");
  assert.equal(seen.headers.apikey, "test-key");
  assert.equal(seen.headers.ORGID, "683");
  assert.equal(result.learners, 137994, "only organisation 683, not all organisations added up");
  assert.equal(result.courses, 599);
  assert.equal(result.source, "edmingle");
  assert.equal(JSON.stringify(result).includes("example.com"), false, "no personal data kept");
});

test("stats: an unknown organisation id gives no numbers instead of adding up everyone", () => {
  assert.equal(stats.parseOrganizationCounts(ORG_BODY, "999"), null);
  assert.deepEqual(stats.parseOrganizationCounts(ORG_BODY, "5799"), { learners: 54, courses: 126 });
});

test("stats: nothing set up and SFH switched off → null, no request", async () => {
  stats.resetForTests();
  let called = false;
  const result = await stats.getCommunityStats({ env: { SFH_STATS_URL: "off" }, fetchImpl: async () => { called = true; } });
  assert.equal(result, null);
  assert.equal(called, false);
});

test("stats: a failure keeps the last good counts and backs off", async () => {
  stats.resetForTests();
  await stats.getCommunityStats({ env: {}, fetchImpl: async () => reply(SFH_BODY) });
  const realNow = Date.now;
  Date.now = () => realNow() + 7 * 60 * 60 * 1000;
  try {
    let calls = 0;
    const failing = async () => { calls += 1; return reply({}, 500); };
    const first = await stats.getCommunityStats({ env: {}, fetchImpl: failing });
    assert.equal(first.learners, 137717, "old counts served while refreshing");
    await new Promise((r) => setImmediate(r));
    const second = await stats.getCommunityStats({ env: {}, fetchImpl: failing });
    assert.equal(second.learners, 137717);
    assert.equal(calls, 1, "waits before trying again");
  } finally {
    Date.now = realNow;
  }
});

test("stats: unusable answers are rejected", () => {
  assert.equal(stats.parseSfhCounts({}), null);
  assert.equal(stats.parseSfhCounts({ institution: { num_courses: 0, num_students: 5 } }), null);
  assert.equal(stats.parseSfhCounts({ institution: { num_courses: "abc", num_students: 5 } }), null);
});
