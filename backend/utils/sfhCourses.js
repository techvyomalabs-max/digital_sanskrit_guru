/**
 * Sanskrit From Home course details (from Edmingle's public course list) for filling in
 * OnDemand products. Public data, no key:
 *   GET {EDMINGLE_API_URL}/nuSource/api/v1/institute/{EDMINGLE_INSTITUTION_ID}/courses
 *       ?get_tutors=1&get_tags=1&page=N&per_page=100
 * Defaults to Vyoma's portal (https://vyoma-api.edmingle.com, institution 483). Only our
 * organisation's courses are kept (EDMINGLE_ORG_ID, default 683). The list is kept in
 * memory for an hour.
 */

const DEFAULT_API = "https://vyoma-api.edmingle.com";
const DEFAULT_INSTITUTION = "483";
const DEFAULT_ORG = "683";
const CACHE_MS = 60 * 60 * 1000;
const PER_PAGE = 100;
const MAX_PAGES = 20;
const REQUEST_TIMEOUT_MS = 15000;

let cache = null; // { at, courses }
let inFlight = null;

function sourceFor(env = process.env) {
  let base = String(env.EDMINGLE_API_URL || DEFAULT_API).trim().replace(/\/+$/, "").replace(/\/nuSource\/api\/v1$/i, "");
  if (!/^https?:\/\//i.test(base)) base = `https://${base}`;
  try {
    const url = new URL(base);
    if (url.protocol !== "https:") base = DEFAULT_API;
    else base = url.origin;
  } catch {
    base = DEFAULT_API;
  }
  const institution = /^\d+$/.test(String(env.EDMINGLE_INSTITUTION_ID || "").trim()) ? String(env.EDMINGLE_INSTITUTION_ID).trim() : DEFAULT_INSTITUTION;
  const org = /^\d+$/.test(String(env.EDMINGLE_ORG_ID || "").trim()) ? String(env.EDMINGLE_ORG_ID).trim() : DEFAULT_ORG;
  return { base, institution, org };
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…" };

// Rich text from SFH → plain text with line breaks (OnDemand shows plain text)
function htmlToText(html) {
  return String(html || "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<\/(p|div|h[1-6]|li|ul|ol|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m)
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function tagValues(bundle, label) {
  const tag = (Array.isArray(bundle?.tags) ? bundle.tags : []).find((t) => String(t?.label || "").trim().toLowerCase() === label.toLowerCase());
  return (Array.isArray(tag?.value) ? tag.value : []).map((v) => htmlToText(v)).filter(Boolean);
}

// SFH levels (Basic, Intermediate, …) → the OnDemand form's choices
function mapLevel(value) {
  const v = String(value || "").toLowerCase();
  if (!v) return "";
  if (/(basic|beginner|foundation|introduct|elementary)/.test(v)) return "Beginner";
  if (/intermediate/.test(v)) return "Intermediate";
  if (/advanced/.test(v)) return "Advanced";
  if (/all/.test(v)) return "All levels";
  return "";
}

function aboutPointsFor(bundle) {
  const points = [];
  const lectures = tagValues(bundle, "Number of Lectures")[0];
  if (lectures) points.push(/^\d+$/.test(lectures) ? `${lectures} lectures` : lectures);
  const duration = tagValues(bundle, "Duration")[0];
  // A bare number has no unit, so only use the duration when it says what it counts
  if (duration && !/^\d+$/.test(duration) && duration !== lectures) points.push(`Duration: ${duration}`);
  const languages = tagValues(bundle, "Language");
  if (languages.length) points.push(`Taught in ${languages.join(", ")}`);
  return points.slice(0, 6).map((p) => p.slice(0, 200));
}

function toCourse(bundle) {
  const bundleId = Number(bundle?.bundle_id);
  if (!Number.isInteger(bundleId) || bundleId <= 0) return null;
  const tidy = (v) => String(v || "").replace(/\s+/g, " ").trim();
  const tutors = Array.isArray(bundle.tutors) ? bundle.tutors.map((t) => tidy(t?.tutor_name)).filter(Boolean) : [];
  const altId = Number(bundle.institution_bundle_id);
  return {
    bundleId,
    // The same course also has an "institution bundle id"; either may be the one you have
    altId: Number.isInteger(altId) && altId > 0 ? altId : null,
    name: htmlToText(bundle.bundle_name).slice(0, 200),
    description: htmlToText(bundle.bundle_description).slice(0, 4000),
    imageUrl: /^https:\/\//i.test(String(bundle.img_url || "")) ? String(bundle.img_url) : "",
    teacherName: (tutors.join(", ") || tidy(bundle.mb_tutor_name)).slice(0, 120),
    level: mapLevel(tagValues(bundle, "Level")[0]),
    sfhLevel: tagValues(bundle, "Level")[0] || "",
    genre: (tagValues(bundle, "Subject")[0] || "").slice(0, 60),
    status: tagValues(bundle, "Status")[0] || "",
    aboutPoints: aboutPointsFor(bundle),
    slug: String(bundle.pretty_name || "").trim()
  };
}

async function fetchPage({ base, institution }, page, fetchImpl) {
  const url = `${base}/nuSource/api/v1/institute/${institution}/courses?get_tutors=1&get_tags=1&get_student_count=0&order_by=ASC&page=${page}&per_page=${PER_PAGE}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { headers: { Accept: "application/json" }, signal: controller.signal, redirect: "error" });
    if (!res.ok) throw new Error(`Sanskrit From Home answered ${res.status}`);
    return JSON.parse(String(await res.text()).trim());
  } catch (err) {
    throw new Error(err?.name === "AbortError" ? "Sanskrit From Home did not answer in time" : err?.message || "Could not reach Sanskrit From Home");
  } finally {
    clearTimeout(timer);
  }
}

async function loadAll(env, fetchImpl) {
  const source = sourceFor(env);
  const byId = new Map();
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const body = await fetchPage(source, page, fetchImpl);
    const departments = Array.isArray(body?.institute_courses) ? body.institute_courses : [];
    for (const dept of departments) {
      if (String(dept?.department_id) !== source.org) continue;
      for (const bundle of Array.isArray(dept.course_bundles) ? dept.course_bundles : []) {
        const course = toCourse(bundle);
        if (course && course.name) byId.set(course.bundleId, course);
      }
    }
    if (!body?.page_context?.has_more_page) break;
  }
  return [...byId.values()];
}

async function listSfhCourses({ env = process.env, fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
  if (cache && now - cache.at < CACHE_MS) return cache.courses;
  if (!inFlight) {
    inFlight = loadAll(env, fetchImpl)
      .then((courses) => {
        cache = { at: Date.now(), courses };
        return courses;
      })
      .finally(() => {
        inFlight = null;
      });
  }
  return inFlight;
}

// Finds a course by either of its ids, or by its SFH web address / short name
function findSfhCourse(courses, idOrLink) {
  const raw = String(idOrLink || "").trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) {
    const id = Number(raw);
    return courses.find((c) => c.bundleId === id) || courses.find((c) => c.altId === id) || null;
  }
  const slug = raw.replace(/[?#].*$/, "").replace(/\/+$/, "").split("/").pop().toLowerCase();
  return slug ? courses.find((c) => c.slug && c.slug.toLowerCase() === slug) || null : null;
}

// Search: an id or web address finds that course; otherwise every word must appear in
// the name, teacher or genre
function searchSfhCourses(courses, query, limit = 20) {
  const exact = findSfhCourse(courses, query);
  if (exact) return [exact].map(({ bundleId, altId, name, teacherName, status, imageUrl }) => ({ bundleId, altId, name, teacherName, status, imageUrl }));
  const words = String(query || "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  const hits = words.length
    ? courses.filter((c) => {
        const text = `${c.name} ${c.teacherName} ${c.genre}`.toLowerCase();
        return words.every((w) => text.includes(w));
      })
    : courses;
  return hits.slice(0, limit).map(({ bundleId, altId, name, teacherName, status, imageUrl }) => ({ bundleId, altId, name, teacherName, status, imageUrl }));
}

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

// SFH's storage labels pictures "binary/octet-stream", so the type is read from the file
function sniffImageType(buf) {
  if (!buf || buf.length < 12) return "";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return "";
}
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

// Only pictures on Edmingle's own storage are copied (the link comes from the course list,
// never from the browser)
function isEdmingleImageUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && (/\.cloudfront\.net$/i.test(u.hostname) || /(^|\.)edmingle\.com$/i.test(u.hostname));
  } catch {
    return false;
  }
}

/**
 * Copies a course picture into DSG's media storage (SFH's links expire after about a
 * year). Returns the new link, or throws with a reason.
 */
async function copyCourseImage(imageUrl, { fetchImpl = globalThis.fetch, store } = {}) {
  if (!isEdmingleImageUrl(imageUrl)) throw new Error("The course picture isn't on Sanskrit From Home's storage");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let res;
  try {
    res = await fetchImpl(imageUrl, { signal: controller.signal, redirect: "error" });
  } catch (err) {
    throw new Error(err?.name === "AbortError" ? "The course picture took too long to download" : "Could not download the course picture");
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new Error(`Could not download the course picture (${res.status})`);
  const declared = Number(res.headers?.get?.("content-length") || 0);
  if (declared > MAX_IMAGE_BYTES) throw new Error("The course picture is larger than 5 MB");
  const body = Buffer.from(await res.arrayBuffer());
  if (body.length === 0 || body.length > MAX_IMAGE_BYTES) throw new Error("The course picture is empty or larger than 5 MB");
  const contentType = sniffImageType(body);
  if (!IMAGE_TYPES.has(contentType)) throw new Error("The course picture isn't a JPG, PNG or WebP image");
  return store({ kind: "product", contentType, body });
}

function resetForTests() {
  cache = null;
  inFlight = null;
}

module.exports = { listSfhCourses, searchSfhCourses, findSfhCourse, copyCourseImage, isEdmingleImageUrl, toCourse, htmlToText, mapLevel, resetForTests };
