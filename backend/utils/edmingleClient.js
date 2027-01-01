/**
 * Small client for the Edmingle API (the platform behind Sanskrit From Home), built
 * from Edmingle's Postman documentation. Used to give DSG buyers their web version /
 * flip book access on sanskritfromhome.org automatically.
 *
 * Settings (backend .env only): EDMINGLE_API_URL, EDMINGLE_INSTITUTION_ID,
 * EDMINGLE_ORG_ID, EDMINGLE_API_KEY. Requests carry the `apikey` and `ORGID` headers;
 * POST bodies are form data with one `JSONString` field, as the docs show.
 * Nothing here logs the key, passwords or whole responses.
 */
const crypto = require("crypto");

const REQUEST_TIMEOUT_MS = 15000;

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

class EdmingleError extends Error {
  constructor(message, { status = 0, code = "" } = {}) {
    super(message);
    this.name = "EdmingleError";
    this.status = status;
    this.code = code;
  }
}

function createEdmingleClient(config, { fetchImpl = globalThis.fetch } = {}) {
  if (!config) throw new EdmingleError("Edmingle is not set up", { code: "not_configured" });

  async function call(method, path, { query, json } = {}) {
    const url = new URL(`${config.base}/nuSource/api/v1${path}`);
    Object.entries(query || {}).forEach(([k, v]) => url.searchParams.set(k, String(v)));

    const init = { method, headers: { apikey: config.apiKey, ORGID: config.orgId, Accept: "application/json" } };
    if (json !== undefined) {
      const form = new FormData();
      form.append("JSONString", JSON.stringify(json));
      init.body = form;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    init.signal = controller.signal;

    let res;
    try {
      res = await fetchImpl(url.toString(), init);
    } catch (err) {
      throw new EdmingleError(err?.name === "AbortError" ? "Edmingle did not answer in time" : "Could not reach Edmingle", { code: "network" });
    } finally {
      clearTimeout(timer);
    }

    let body = null;
    try {
      // Some Edmingle answers start with blank lines before the JSON
      body = JSON.parse(String(await res.text()).trim() || "null");
    } catch {
      body = null;
    }
    const bodyCode = Number(body?.code);
    if (!res.ok || (Number.isFinite(bodyCode) && bodyCode !== 200)) {
      const message = typeof body?.message === "string" && body.message.trim() ? body.message.trim().slice(0, 200) : `Edmingle answered ${res.status}`;
      throw new EdmingleError(message, { status: res.status || bodyCode });
    }
    if (!body || typeof body !== "object") throw new EdmingleError("Edmingle sent an unreadable answer", { status: res.status });
    return body;
  }

  const sameEmail = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

  // Learner on this organisation with exactly this email, or null
  async function findStudentByEmail(email) {
    const body = await call("GET", "/organization/students", {
      query: { organization_id: config.orgId, search: String(email).trim(), is_archived: 0, page: 1, per_page: 20 }
    });
    const list = Array.isArray(body.students) ? body.students : [];
    const match = list.find((s) => sameEmail(s?.email, email));
    const userId = Number(match?.user_id);
    return Number.isFinite(userId) && userId > 0 ? { userId, email: match.email } : null;
  }

  /**
   * Creates the learner. Edmingle asks for a password, so a long random one is sent and
   * then forgotten: it is never stored, logged or emailed. The learner signs in with email
   * OTP or "Forgot password" on sanskritfromhome.org.
   */
  async function createStudent({ name, email, externalUuid }) {
    const body = await call("POST", "/organization/students", {
      json: {
        emails: [
          {
            email: String(email).trim(),
            name: String(name || "").trim().slice(0, 100) || String(email).split("@")[0],
            organization_id: Number(config.orgId),
            password: crypto.randomBytes(24).toString("base64url"),
            ...(externalUuid ? { external_uuid: String(externalUuid) } : {})
          }
        ]
      }
    });
    const userId = Number(Array.isArray(body.user_ids) ? body.user_ids[0] : NaN);
    return Number.isFinite(userId) && userId > 0 ? { userId, created: true } : null;
  }

  async function findOrCreateStudent({ name, email, externalUuid }) {
    const existing = await findStudentByEmail(email);
    if (existing) return { ...existing, created: false };
    const created = await createStudent({ name, email, externalUuid });
    if (created) return created;
    // Created by someone else a moment ago, or Edmingle didn't return the id: look again
    const again = await findStudentByEmail(email);
    if (again) return { ...again, created: false };
    throw new EdmingleError("Could not find or create the learner on Sanskrit From Home", { code: "no_student" });
  }

  // Course (bundle) ids the learner is already enrolled in
  async function enrolledBundleIds(userId) {
    const body = await call("GET", "/institution/user/bookings", { query: { user_id: userId } });
    const bookings = Array.isArray(body.bookings) ? body.bookings : [];
    return new Set(bookings.map((b) => Number(b?.package_id ?? b?.bundle_id)).filter((n) => Number.isFinite(n) && n > 0));
  }

  async function enrolStudent({ userId, bundleId }) {
    const body = await call("POST", "/admission/walkin/short", {
      json: { bundle_id: Number(bundleId), user_id: Number(userId), organization_id: Number(config.orgId) }
    });
    return { enrollmentId: body?.bundle?.enrollment_id || null };
  }

  return { findStudentByEmail, createStudent, findOrCreateStudent, enrolledBundleIds, enrolStudent };
}

// Course id typed in Add Products: a positive whole number, or null to clear it.
// Returns undefined when the input isn't a valid id (the caller rejects it).
function parseBundleId(value) {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const n = Number(String(value).trim());
  return Number.isInteger(n) && n > 0 && n < 1e12 ? n : undefined;
}

module.exports = { readConfig, createEdmingleClient, EdmingleError, parseBundleId };
