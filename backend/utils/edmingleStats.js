/**
 * Learner and course counts from Edmingle (the platform behind Sanskrit From Home),
 * shown on the Home and About Us pages.
 *
 * Uses Edmingle's "organization details" API:
 *   GET {EDMINGLE_API_URL}/nuSource/api/v1/institution/organizations?institution_id=…
 *   headers: apikey, ORGID
 *
 * Settings (backend .env only — the key must never reach the browser):
 *   EDMINGLE_API_URL          e.g. https://<your-institute>-api.edmingle.com
 *   EDMINGLE_INSTITUTION_ID
 *   EDMINGLE_ORG_ID
 *   EDMINGLE_API_KEY
 *
 * That response also lists branch managers' names, emails and phone numbers: only the
 * two counts are kept. The last good counts are kept in memory and refreshed every
 * 12 hours; after a failed call it waits 10 minutes before trying again. When nothing
 * is available the caller gets null and the pages show their built-in numbers.
 */

const REFRESH_MS = 12 * 60 * 60 * 1000;
const RETRY_AFTER_FAILURE_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 8000;
const MAX_REASONABLE_COUNT = 100000000;

let lastGood = null; // { learners, courses, fetchedAt }
let nextAttemptAt = 0;
let inFlight = null;

function readConfig(env = process.env) {
  const rawUrl = String(env.EDMINGLE_API_URL || "").trim().replace(/\/+$/, "");
  const institutionId = String(env.EDMINGLE_INSTITUTION_ID || "").trim();
  const orgId = String(env.EDMINGLE_ORG_ID || "").trim();
  const apiKey = String(env.EDMINGLE_API_KEY || "").trim();
  if (!rawUrl || !institutionId || !orgId || !apiKey) return null;
  if (!/^\d+$/.test(institutionId) || !/^\d+$/.test(orgId)) return null;

  let base = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
  let parsed;
  try {
    parsed = new URL(base);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  // Accept the host on its own or with the API path already on it
  base = `${parsed.origin}${parsed.pathname.replace(/\/+$/, "").replace(/\/nuSource\/api\/v1$/i, "")}`;
  return { base, institutionId, orgId, apiKey };
}

const toCount = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 && n < MAX_REASONABLE_COUNT ? Math.round(n) : null;
};

// Picks the counts out of the API response; anything else in it is ignored.
function parseOrganizationCounts(body, orgId) {
  const list = Array.isArray(body?.institution) ? body.institution : [];
  if (list.length === 0) return null;

  const wanted = list.filter((org) => String(org?.organization_id) === String(orgId));
  const orgs = wanted.length > 0 ? wanted : list;

  let learners = 0;
  let courses = 0;
  for (const org of orgs) {
    const orgLearners = toCount(org?.num_students);
    const orgCourses = toCount(org?.num_published_packages) ?? toCount(org?.num_packages);
    if (orgLearners) learners += orgLearners;
    if (orgCourses) courses += orgCourses;
  }
  if (!learners || !courses) return null;
  return { learners, courses };
}

async function fetchFromEdmingle(config, fetchImpl = globalThis.fetch) {
  const url = `${config.base}/nuSource/api/v1/institution/organizations?institution_id=${encodeURIComponent(config.institutionId)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, {
      headers: { apikey: config.apiKey, ORGID: config.orgId, Accept: "application/json" },
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`Edmingle answered ${res.status}`);
    const counts = parseOrganizationCounts(await res.json(), config.orgId);
    if (!counts) throw new Error("Edmingle answer had no usable counts");
    return counts;
  } finally {
    clearTimeout(timer);
  }
}

function refresh(config, fetchImpl) {
  if (inFlight) return inFlight;
  inFlight = fetchFromEdmingle(config, fetchImpl)
    .then((counts) => {
      lastGood = { ...counts, fetchedAt: new Date().toISOString() };
      nextAttemptAt = Date.now() + REFRESH_MS;
      return lastGood;
    })
    .catch((err) => {
      nextAttemptAt = Date.now() + RETRY_AFTER_FAILURE_MS;
      // Never log the key or the response: only what went wrong
      console.warn(`[Edmingle] Could not refresh community stats: ${err?.name === "AbortError" ? "timed out" : err?.message || err}`);
      return lastGood;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/**
 * The latest counts, or null when Edmingle isn't set up or hasn't answered yet.
 * Only the very first call waits for Edmingle; later refreshes happen in the background.
 */
async function getCommunityStats({ env = process.env, fetchImpl } = {}) {
  const config = readConfig(env);
  if (!config) return null;
  if (Date.now() >= nextAttemptAt) {
    const pending = refresh(config, fetchImpl);
    if (!lastGood) return pending;
  }
  return lastGood;
}

function resetForTests() {
  lastGood = null;
  nextAttemptAt = 0;
  inFlight = null;
}

module.exports = { getCommunityStats, parseOrganizationCounts, readConfig, resetForTests };
