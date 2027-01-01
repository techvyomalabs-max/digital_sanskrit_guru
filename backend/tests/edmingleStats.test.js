const test = require("node:test");
const assert = require("node:assert/strict");
const stats = require("../utils/edmingleStats");

const ENV = {
  EDMINGLE_API_URL: "vyoma-api.edmingle.com",
  EDMINGLE_INSTITUTION_ID: "11",
  EDMINGLE_ORG_ID: "22",
  EDMINGLE_API_KEY: "test-key"
};

const answer = (body, ok = true, status = 200) => async () => ({ ok, status, json: async () => body });
const ORG_BODY = {
  code: 200,
  institution: [
    {
      organization_id: 22,
      num_students: 137790,
      num_tutors: 133,
      num_packages: 530,
      num_published_packages: 512,
      branch_manager_email: ["someone@example.com"],
      branch_manager_contact_number: ["9999999999"]
    },
    { organization_id: 99, num_students: 5, num_published_packages: 1 }
  ]
};

test("edmingle: not set up → null, no request made", async () => {
  stats.resetForTests();
  let called = false;
  const result = await stats.getCommunityStats({ env: {}, fetchImpl: async () => { called = true; } });
  assert.equal(result, null);
  assert.equal(called, false);
  assert.equal(stats.readConfig({ ...ENV, EDMINGLE_API_URL: "http://plain.example.com" }), null, "http is refused");
  assert.equal(stats.readConfig({ ...ENV, EDMINGLE_ORG_ID: "abc" }), null);
});

test("edmingle: builds the documented request and keeps only the two counts", async () => {
  stats.resetForTests();
  let seen;
  const result = await stats.getCommunityStats({
    env: ENV,
    fetchImpl: async (url, opts) => {
      seen = { url, headers: opts.headers };
      return answer(ORG_BODY)();
    }
  });
  assert.equal(seen.url, "https://vyoma-api.edmingle.com/nuSource/api/v1/institution/organizations?institution_id=11");
  assert.equal(seen.headers.apikey, "test-key");
  assert.equal(seen.headers.ORGID, "22");
  assert.equal(result.learners, 137790);
  assert.equal(result.courses, 512, "published courses, only our organisation");
  assert.deepEqual(Object.keys(result).sort(), ["courses", "fetchedAt", "learners"], "no personal data kept");
});

test("edmingle: accepts the URL with the API path already on it", () => {
  const config = stats.readConfig({ ...ENV, EDMINGLE_API_URL: "https://vyoma-api.edmingle.com/nuSource/api/v1/" });
  assert.equal(config.base, "https://vyoma-api.edmingle.com");
});

test("edmingle: a failure keeps the last good counts and backs off", async () => {
  stats.resetForTests();
  await stats.getCommunityStats({ env: ENV, fetchImpl: answer(ORG_BODY) });
  // Force the next call to refresh, then make Edmingle fail
  const realNow = Date.now;
  Date.now = () => realNow() + 13 * 60 * 60 * 1000;
  try {
    let calls = 0;
    const failing = async () => { calls += 1; return answer({}, false, 500)(); };
    const first = await stats.getCommunityStats({ env: ENV, fetchImpl: failing });
    assert.equal(first.learners, 137790, "old counts served while refreshing");
    await new Promise((r) => setImmediate(r));
    const second = await stats.getCommunityStats({ env: ENV, fetchImpl: failing });
    assert.equal(second.learners, 137790);
    assert.equal(calls, 1, "waits before trying again");
  } finally {
    Date.now = realNow;
  }
});

test("edmingle: unusable answers are rejected", () => {
  assert.equal(stats.parseOrganizationCounts({}, "22"), null);
  assert.equal(stats.parseOrganizationCounts({ institution: [{ organization_id: 22, num_students: 0, num_packages: 5 }] }, "22"), null);
  assert.equal(stats.parseOrganizationCounts({ institution: [{ organization_id: 22, num_students: "abc", num_packages: 5 }] }, "22"), null);
  assert.deepEqual(
    stats.parseOrganizationCounts({ institution: [{ organization_id: 7, num_students: 10, num_packages: 3 }] }, "22"),
    { learners: 10, courses: 3 },
    "falls back to what is there when the org id isn't listed"
  );
});
