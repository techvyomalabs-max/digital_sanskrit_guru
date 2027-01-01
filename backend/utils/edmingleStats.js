/**
 * Learner and course counts for the Home and About Us pages, matching what Sanskrit
 * From Home shows on its own home page.
 *
 * 1. Sanskrit From Home's public counter feed (what sanskritfromhome.org displays):
 *      GET https://www.sanskritfromhome.org/api/counter_hero_section.php
 *      → { institution: { num_courses, num_students, … } }
 *    No key. SFH_STATS_URL can point elsewhere, or be "off" to skip it.
 * 2. If that fails: Edmingle's "organization details" API for our organisation only
 *    (raw totals: it also counts courses not yet released on SFH, so it runs a bit higher).
 *      GET {EDMINGLE_API_URL}/nuSource/api/v1/institution/organizations?institution_id=…
 *      headers: apikey, ORGID — settings in backend .env only (EDMINGLE_API_URL,
 *      EDMINGLE_INSTITUTION_ID, EDMINGLE_ORG_ID, EDMINGLE_API_KEY).
 *    That response also lists branch managers' contact details: only two counts are kept.
 *
 * The last good counts are kept in memory and refreshed every 6 hours; after a failure it
 * waits 10 minutes before trying again. With nothing available the caller gets null and
 * the pages show their built-in numbers.
 */
// Edmingle connection settings (same rules as utils/edmingleClient.js on the auto-access work)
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

const SFH_STATS_URL = "https://www.sanskritfromhome.org/api/counter_hero_section.php";
const REFRESH_MS = 6 * 60 * 60 * 1000;
const RETRY_AFTER_FAILURE_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 8000;
const MAX_REASONABLE_COUNT = 100000000;

let lastGood = null; // { learners, courses, fetchedAt, source }
let nextAttemptAt = 0;
let inFlight = null;

const toCount = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 && n < MAX_REASONABLE_COUNT ? Math.round(n) : null;
};

function sfhStatsUrl(env = process.env) {
  const raw = String(env.SFH_STATS_URL || "").trim();
  if (raw.toLowerCase() === "off") return null;
  if (!raw) return SFH_STATS_URL;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

// SFH's feed: only the two counts are read
function parseSfhCounts(body) {
  const learners = toCount(body?.institution?.num_students);
  const courses = toCount(body?.institution?.num_courses);
  return learners && courses ? { learners, courses } : null;
}

// Edmingle's organisation list: only our organisation, only the two counts
function parseOrganizationCounts(body, orgId) {
  const list = Array.isArray(body?.institution) ? body.institution : [];
  const org = list.find((o) => String(o?.organization_id) === String(orgId));
  if (!org) return null;
  const learners = toCount(org.num_students);
  const courses = toCount(org.num_published_packages) ?? toCount(org.num_packages);
  return learners && courses ? { learners, courses } : null;
}

async function getJson(url, headers, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { headers: { Accept: "application/json", ...headers }, signal: controller.signal, redirect: "error" });
    if (!res.ok) throw new Error(`answered ${res.status}`);
    // SFH's feed starts with blank lines before the JSON
    return JSON.parse(String(await res.text()).trim());
  } catch (err) {
    throw new Error(err?.name === "AbortError" ? "timed out" : err?.message || String(err));
  } finally {
    clearTimeout(timer);
  }
}

async function fetchCounts(env, fetchImpl = globalThis.fetch) {
  const problems = [];

  const sfhUrl = sfhStatsUrl(env);
  if (sfhUrl) {
    try {
      const counts = parseSfhCounts(await getJson(sfhUrl, { "User-Agent": "DigitalSanskritGuru/1.0" }, fetchImpl));
      if (counts) return { ...counts, source: "sanskritfromhome" };
      problems.push("Sanskrit From Home feed had no usable counts");
    } catch (err) {
      problems.push(`Sanskrit From Home feed ${err.message}`);
    }
  }

  const config = readConfig(env);
  if (config) {
    try {
      const url = `${config.base}/nuSource/api/v1/institution/organizations?institution_id=${encodeURIComponent(config.institutionId)}`;
      const counts = parseOrganizationCounts(await getJson(url, { apikey: config.apiKey, ORGID: config.orgId }, fetchImpl), config.orgId);
      if (counts) return { ...counts, source: "edmingle" };
      problems.push("Edmingle answer had no counts for our organisation");
    } catch (err) {
      problems.push(`Edmingle ${err.message}`);
    }
  }

  throw new Error(problems.join("; ") || "no source set up");
}

function refresh(env, fetchImpl) {
  if (inFlight) return inFlight;
  inFlight = fetchCounts(env, fetchImpl)
    .then((counts) => {
      lastGood = { ...counts, fetchedAt: new Date().toISOString() };
      nextAttemptAt = Date.now() + REFRESH_MS;
      return lastGood;
    })
    .catch((err) => {
      nextAttemptAt = Date.now() + RETRY_AFTER_FAILURE_MS;
      // Never log keys or whole responses: only what went wrong
      console.warn(`[Edmingle] Could not refresh community stats: ${err?.message || err}`);
      return lastGood;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/**
 * The latest counts, or null when no source has answered yet.
 * Only the very first call waits; later refreshes happen in the background.
 */
async function getCommunityStats({ env = process.env, fetchImpl } = {}) {
  if (!sfhStatsUrl(env) && !readConfig(env)) return null;
  if (Date.now() >= nextAttemptAt) {
    const pending = refresh(env, fetchImpl);
    if (!lastGood) return pending;
  }
  return lastGood;
}

function resetForTests() {
  lastGood = null;
  nextAttemptAt = 0;
  inFlight = null;
}

module.exports = { getCommunityStats, parseOrganizationCounts, parseSfhCounts, readConfig, resetForTests };
