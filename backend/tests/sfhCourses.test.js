const test = require("node:test");
const assert = require("node:assert/strict");
const sfh = require("../utils/sfhCourses");
const BUNDLES = require("./fixtures/sfhCourses.json");

const reply = (body, status = 200) => ({ ok: status < 400, status, text: async () => `\n\n${JSON.stringify(body)}` });
const page = (bundles, more = false, dept = 683) => ({
  code: 200,
  institute_courses: [{ department_id: dept, department_name: "Vyoma", course_bundles: bundles }],
  page_context: { has_more_page: more, page: 1, per_page: 100, total_rows: bundles.length }
});

test("sfh courses: maps a real course to OnDemand fields", () => {
  const c = sfh.toCourse(BUNDLES[0]);
  assert.equal(c.bundleId, 27605);
  assert.equal(c.altId, 49473);
  assert.equal(c.name, "Beginner's Gateway to Sanskrit – Curious to Confident in 21 Days - Batch 2");
  assert.match(c.description, /^Learning Sanskrit becomes easier/);
  assert.equal(c.description.includes("<"), false, "no HTML left");
  assert.equal(c.teacherName, "Smt. Sowmya Nagaraj");
  assert.equal(c.level, "Beginner", "Basic → Beginner");
  assert.equal(c.genre, "Language Practice");
  assert.deepEqual(c.aboutPoints, ["21 lectures", "Taught in English"], "a bare duration number has no unit, so it's left out");
  assert.equal(c.status, "Upcoming");

  const g = sfh.toCourse(BUNDLES[1]);
  assert.equal(g.teacherName, "Sri Nagendra Karthik", "double spaces tidied");
  assert.equal(g.level, "Advanced", "Shastra - Advanced → Advanced");
  assert.match(g.description, /Gangavataranam & Devi Ganga’s descent\./, "entities decoded");
});

test("sfh courses: loads every page, keeps only our organisation, finds by either id or link", async () => {
  sfh.resetForTests();
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    if (url.includes("page=1&")) return reply({ ...page([BUNDLES[0]], true), institute_courses: [...page([BUNDLES[0]]).institute_courses, ...page([{ ...BUNDLES[1], bundle_id: 1 }], false, 5799).institute_courses] });
    return reply(page([BUNDLES[1]], false));
  };
  const courses = await sfh.listSfhCourses({ env: {}, fetchImpl });
  assert.equal(urls.length, 2);
  assert.match(urls[0], /^https:\/\/vyoma-api\.edmingle\.com\/nuSource\/api\/v1\/institute\/483\/courses\?/);
  assert.deepEqual(courses.map((c) => c.bundleId).sort(), [27597, 27605], "other organisations' courses left out");

  assert.equal(sfh.findSfhCourse(courses, "27605").bundleId, 27605);
  assert.equal(sfh.findSfhCourse(courses, "49473").bundleId, 27605, "institution bundle id works too");
  assert.equal(sfh.findSfhCourse(courses, "https://www.sanskritfromhome.org/course/gangavataranam?x=1").bundleId, 27597);
  assert.equal(sfh.findSfhCourse(courses, "999"), null);

  assert.deepEqual(sfh.searchSfhCourses(courses, "ganga").map((c) => c.bundleId), [27597]);
  assert.deepEqual(sfh.searchSfhCourses(courses, "49473").map((c) => c.bundleId), [27605]);

  // cached: no more requests within the hour
  await sfh.listSfhCourses({ env: {}, fetchImpl });
  assert.equal(urls.length, 2);
});

test("sfh courses: copies only Edmingle pictures, checks type and size", async () => {
  const stored = [];
  const store = async ({ kind, contentType, body }) => {
    stored.push({ kind, contentType, size: body.length });
    return "https://cdn.example/dsg/product/x.jpg";
  };
  const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1];
  const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d];
  const HTML = [...Buffer.from("<html><body>")];
  // SFH's storage really sends "binary/octet-stream" for its pictures
  const img = (bytes, { type = "binary/octet-stream", size, status = 200 } = {}) => async () => ({
    ok: status < 400,
    status,
    headers: { get: (h) => (h === "content-type" ? type : h === "content-length" ? String(size ?? bytes.length) : null) },
    arrayBuffer: async () => new Uint8Array(bytes).buffer
  });

  const url = BUNDLES[0].img_url;
  assert.equal(await sfh.copyCourseImage(url, { fetchImpl: img(JPEG), store }), "https://cdn.example/dsg/product/x.jpg");
  assert.deepEqual(stored[0], { kind: "product", contentType: "image/jpeg", size: 12 });
  await sfh.copyCourseImage(url, { fetchImpl: img(PNG), store });
  assert.equal(stored[1].contentType, "image/png", "type read from the file, not the label");

  await assert.rejects(() => sfh.copyCourseImage("https://evil.example.com/a.jpg", { fetchImpl: img(JPEG), store }), /isn't on Sanskrit From Home/);
  await assert.rejects(() => sfh.copyCourseImage(url, { fetchImpl: img(HTML, { type: "image/jpeg" }), store }), /isn't a JPG, PNG or WebP/, "a wrong label doesn't let other files through");
  await assert.rejects(() => sfh.copyCourseImage(url, { fetchImpl: img(PNG, { size: 6 * 1024 * 1024 }), store }), /larger than 5 MB/);
  await assert.rejects(() => sfh.copyCourseImage(url, { fetchImpl: img(PNG, { status: 403 }), store }), /403/);
});

test("sfh courses: level mapping", () => {
  assert.equal(sfh.mapLevel("Shastra - Basic"), "Beginner");
  assert.equal(sfh.mapLevel("Intermediate"), "Intermediate");
  assert.equal(sfh.mapLevel(""), "");
  assert.equal(sfh.mapLevel("Something else"), "");
});
