import { escapeCsvCell } from "./ordersCsv.js";
import { parseCsvText } from "./productsCsv.js";
/**
 * src/utils/onDemandImport.js
 * Bulk import / export on Admin → OnDemand Products, the same way as the store's Add Products:
 *
 *  - Export writes every OnDemand product to a CSV that can be edited and uploaded back.
 *  - A row with an id UPDATES that product; only the columns in the file are changed.
 *  - A row without an id ADDS a new product.
 *  - A row whose id matches nothing, or with a problem (no name, bad price…), is reported
 *    and never saved.
 *
 * Lists (gallery images, about points, devices, sizes per device) are separated with " | ".
 * Sizes are written like "300 MB" or "2 GB" (1 GB = 1024 MB).
 * No browser APIs; the page shows the plan and sends it.
 */

export const ONDEMAND_CSV_COLUMNS = [
  "id",
  "name",
  "category",
  "teacher",
  "level",
  "genre",
  "price",
  "mrp",
  "sale price",
  "sale starts",
  "sale ends",
  "sku",
  "size",
  "size per device",
  "devices",
  "image",
  "gallery images",
  "description",
  "about points",
  "trailer url",
  "printed book",
  "softbound price",
  "hardbound price",
  "book weight (g)",
  "shown",
  "sort order"
];

const NUMERIC = new Set(["price", "mrp", "softbound price", "hardbound price", "book weight (g)", "sort order"]);
export const ONDEMAND_LEVELS = ["Beginner", "Intermediate", "Advanced", "All levels"];

// Column -> what the preview calls it
export const ONDEMAND_FIELD_LABELS = {
  name: "Name",
  category: "Category",
  teacherName: "Teacher",
  level: "Level",
  genre: "Genre",
  price: "Price",
  mrp: "M.R.P.",
  salePrice: "Sale price",
  saleStart: "Sale starts",
  saleEnd: "Sale ends",
  sku: "SKU",
  sizeGb: "Size",
  deviceSizes: "Size per device",
  allowedDevices: "Devices",
  image: "Image",
  images: "Gallery images",
  description: "Description",
  aboutPoints: "About points",
  trailerUrl: "Trailer",
  printableAvailable: "Printed book",
  softbind: "Softbound price",
  hardbind: "Hardbound price",
  printWeightGrams: "Book weight (g)",
  active: "Shown",
  sortOrder: "Sort order"
};

const SEP = " | ";
const text = (v) => String(v ?? "").replace(/\r\n?/g, "\n").trim();
const list = (v) => text(v).split(/\s*\|\s*|\n/).map((x) => x.trim()).filter(Boolean);
const isHttps = (v) => /^https:\/\/\S+$/i.test(v);
// Like the server: an https:// link, or a picture on this site ("/uploads/…")
const isImage = (v) => isHttps(v) || /^\/\S*$/.test(v);

/** GB -> "300 MB" / "2 GB" */
export function sizeText(gb) {
  const n = Number(gb) || 0;
  if (n <= 0) return "";
  return n < 1 ? `${Math.max(1, Math.round(n * 1024))} MB` : `${Math.round(n * 10000) / 10000} GB`;
}

/** "300 MB" / "2 GB" / "2" (GB) -> GB, or null when it can't be read. "" -> 0. */
export function readSize(value) {
  const v = text(value).toUpperCase().replace(/\s+/g, " ");
  if (!v) return 0;
  const m = v.match(/^(\d+(?:\.\d+)?)\s*(GB|MB)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  return Math.round((m[2] === "MB" ? n / 1024 : n) * 10000) / 10000;
}

const yes = (v) => /^(yes|y|true|1)$/i.test(text(v));
const isYesNo = (v) => /^(yes|y|true|1|no|n|false|0)$/i.test(text(v));

// A stored sale date as the India date it falls on (YYYY-MM-DD), or "" when there is none
const indiaDate = (v) => {
  if (!v) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return String(v);
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
};

/** A saved product as the API's create/update body. */
export function productToPayload(p = {}) {
  return {
    name: text(p.name),
    category: text(p.category),
    teacherName: text(p.teacherName),
    level: text(p.level),
    genre: text(p.genre),
    price: Number(p.price) || 0,
    mrp: Number(p.mrp) || 0,
    salePrice: Number(p.salePrice) || 0,
    saleStart: indiaDate(p.saleStart),
    saleEnd: indiaDate(p.saleEnd),
    sku: text(p.sku),
    sizeGb: Number(p.sizeGb) || 0,
    sortOrder: Number(p.sortOrder) || 0,
    image: text(p.image),
    images: Array.isArray(p.images) ? p.images.filter(Boolean) : [],
    description: String(p.description || ""),
    aboutPoints: Array.isArray(p.aboutPoints) ? p.aboutPoints.filter(Boolean) : [],
    trailerUrl: text(p.trailerUrl),
    allowedDevices: Array.isArray(p.allowedDevices) ? p.allowedDevices.filter(Boolean) : [],
    deviceSizes: (Array.isArray(p.deviceSizes) ? p.deviceSizes : []).filter((d) => d?.device && Number(d.sizeGb) > 0).map((d) => ({ device: d.device, sizeGb: Number(d.sizeGb) })),
    printableAvailable: p.printableAvailable === true,
    printablePrices: { softbind: Number(p.printablePrices?.softbind) || 0, hardbind: Number(p.printablePrices?.hardbind) || 0 },
    printWeightGrams: Math.round(Number(p.printWeightGrams) || 0),
    active: p.active !== false
  };
}

function productToRow(p) {
  const v = productToPayload(p);
  return {
    id: String(p._id || ""),
    name: v.name,
    category: v.category,
    teacher: v.teacherName,
    level: v.level,
    genre: v.genre,
    price: v.price,
    mrp: v.mrp || "",
    "sale price": v.salePrice || "",
    "sale starts": v.saleStart,
    "sale ends": v.saleEnd,
    sku: v.sku,
    size: sizeText(v.sizeGb),
    "size per device": v.deviceSizes.map((d) => `${d.device}=${sizeText(d.sizeGb)}`).join(SEP),
    devices: v.allowedDevices.join(SEP),
    image: v.image,
    "gallery images": v.images.join(SEP),
    description: v.description,
    "about points": v.aboutPoints.join(SEP),
    "trailer url": v.trailerUrl,
    "printed book": v.printableAvailable ? "yes" : "no",
    "softbound price": v.printablePrices.softbind || "",
    "hardbound price": v.printablePrices.hardbind || "",
    "book weight (g)": v.printWeightGrams || "",
    shown: v.active ? "yes" : "no",
    "sort order": v.sortOrder
  };
}

NUMERIC.add("sale price");
const csvLine = (row) => ONDEMAND_CSV_COLUMNS.map((h) => escapeCsvCell(row[h] ?? "", NUMERIC.has(h))).join(",");

/** CSV text for every product, in the admin's order. Opens in Excel with Sanskrit intact. */
export function buildOnDemandCsv(products = []) {
  const lines = [csvLine(Object.fromEntries(ONDEMAND_CSV_COLUMNS.map((h) => [h, h])))];
  products.forEach((p) => lines.push(csvLine(productToRow(p))));
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/** A template with the headers and one example row (no id, so it would be added). */
export function buildOnDemandTemplate(devices = []) {
  const keys = devices.map((d) => d.key);
  const example = {
    name: "Bhagavad Gita - Complete Chanting",
    category: "Chanting",
    teacher: "Dr. Ramesh Bhat",
    level: "Beginner",
    genre: "Stotra",
    price: 1499,
    mrp: 1999,
    size: "300 MB",
    "size per device": keys[0] ? `${keys[0]}=300 MB` : "",
    devices: keys.slice(0, 2).join(SEP),
    image: "https://example.com/gita.jpg",
    "gallery images": "",
    description: "All 18 chapters with audio.",
    "about points": "All 18 chapters with audio | Text in Devanagari and transliteration",
    "trailer url": "",
    "printed book": "yes",
    "softbound price": 349,
    "hardbound price": 499,
    "book weight (g)": 350,
    shown: "no",
    "sort order": 0
  };
  return `\uFEFF${[csvLine(Object.fromEntries(ONDEMAND_CSV_COLUMNS.map((h) => [h, h]))), csvLine(example)].join("\r\n")}\r\n`;
}

/** Reads the uploaded CSV. { rows, columns } or { error }. */
export function readOnDemandFile(fileName, content) {
  if (!/\.csv$/i.test(String(fileName || ""))) return { error: "Choose a .csv file (in Excel: Save As → CSV UTF-8)." };
  const rows = parseCsvText(content);
  if (!rows.length) return { rows: [], columns: [] };
  const columns = Object.keys(rows[0]);
  if (!columns.includes("name") && !columns.includes("id")) return { error: 'The first row must be the column names, with at least "name" (download the template to see them).' };
  return { rows, columns, garbled: String(content).includes("�") };
}

// Reads one row's cells onto a body. Only columns in the file are touched.
function applyRow(row, has, base, devices) {
  const deviceKeys = devices.map((d) => d.key);
  // A device can be written as its key (pendrive) or its name (Pendrive)
  const toKey = (v) => devices.find((d) => d.key === v || String(d.label || "").toLowerCase() === v.toLowerCase())?.key || v;
  const body = structuredClone(base);
  const problems = [];
  const put = (col, fn) => has.has(col) && fn(row[col] ?? "");

  put("name", (v) => { body.name = text(v); });
  put("category", (v) => { body.category = text(v); });
  put("teacher", (v) => { body.teacherName = text(v); });
  put("level", (v) => {
    const level = ONDEMAND_LEVELS.find((l) => l.toLowerCase() === text(v).toLowerCase());
    if (text(v) && !level) problems.push(`level must be one of ${ONDEMAND_LEVELS.join(", ")}`);
    body.level = level || "";
  });
  put("genre", (v) => { body.genre = text(v).slice(0, 60); });
  put("price", (v) => {
    const n = Number(text(v).replace(/[₹,\s]/g, ""));
    if (!text(v) || !Number.isFinite(n) || n < 0) problems.push("price must be a number, 0 or more");
    else body.price = n;
  });
  put("mrp", (v) => {
    const n = Number(text(v).replace(/[₹,\s]/g, "") || 0);
    if (!Number.isFinite(n) || n < 0) problems.push("M.R.P. must be a number");
    else body.mrp = n;
  });
  put("sale price", (v) => {
    const n = Number(text(v).replace(/[₹,\s]/g, "") || 0);
    if (!Number.isFinite(n) || n < 0) problems.push("sale price must be a number");
    else body.salePrice = n;
  });
  const dateCol = (col, key) => put(col, (v) => {
    const d = text(v);
    if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) problems.push(`${col} must be a date like 2027-01-31`);
    else body[key] = d;
  });
  dateCol("sale starts", "saleStart");
  dateCol("sale ends", "saleEnd");
  put("sku", (v) => { body.sku = text(v).slice(0, 40); });
  put("size", (v) => {
    const gb = readSize(v);
    if (gb === null) problems.push(`size "${text(v)}" can't be read (write it like 300 MB or 2 GB)`);
    else body.sizeGb = gb;
  });
  put("size per device", (v) => {
    const out = [];
    for (const part of list(v)) {
      const [name, size] = part.split("=").map((x) => x.trim());
      const device = toKey(name || "");
      const gb = readSize(size);
      if (!deviceKeys.includes(device)) problems.push(`unknown device "${device}" in size per device (use ${deviceKeys.join(", ")})`);
      else if (!gb) problems.push(`size for ${device} can't be read`);
      else out.push({ device, sizeGb: gb });
    }
    body.deviceSizes = out;
  });
  put("devices", (v) => {
    const keys = list(v).map(toKey);
    const unknown = keys.filter((k) => !deviceKeys.includes(k));
    if (unknown.length) problems.push(`unknown device "${unknown[0]}" (use ${deviceKeys.join(", ")}, or leave empty for every device)`);
    body.allowedDevices = keys.filter((k) => deviceKeys.includes(k));
  });
  put("image", (v) => {
    if (text(v) && !isImage(text(v))) problems.push("image must be an https:// link");
    body.image = text(v);
  });
  put("gallery images", (v) => {
    const urls = list(v);
    if (urls.some((u) => !isImage(u))) problems.push("gallery images must be https:// links");
    body.images = urls.slice(0, 8);
  });
  put("description", (v) => { body.description = String(v ?? "").trim(); });
  put("about points", (v) => { body.aboutPoints = list(v).slice(0, 12); });
  put("trailer url", (v) => {
    if (text(v) && !isHttps(text(v))) problems.push("trailer url must be an https:// link");
    body.trailerUrl = text(v);
  });
  put("printed book", (v) => {
    if (text(v) && !isYesNo(v)) problems.push('printed book must be "yes" or "no"');
    body.printableAvailable = yes(v);
  });
  put("softbound price", (v) => { body.printablePrices.softbind = Number(text(v).replace(/[₹,\s]/g, "")) || 0; });
  put("hardbound price", (v) => { body.printablePrices.hardbind = Number(text(v).replace(/[₹,\s]/g, "")) || 0; });
  put("book weight (g)", (v) => {
    const g = Number(text(v).replace(/[g,\s]/gi, ""));
    if (text(v) && !(g >= 0)) problems.push("book weight (g) must be a number of grams");
    body.printWeightGrams = Math.round(g >= 0 ? g : 0);
  });
  put("shown", (v) => {
    if (text(v) && !isYesNo(v)) problems.push('shown must be "yes" or "no"');
    else if (text(v)) body.active = yes(v);
  });
  put("sort order", (v) => { body.sortOrder = Math.trunc(Number(text(v)) || 0); });

  if (!body.name) problems.push("name is empty");
  if (body.mrp && body.mrp <= body.price) problems.push("M.R.P. must be more than the price, or left empty");
  if (body.salePrice && body.salePrice >= body.price) problems.push("sale price must be less than the price, or left empty");
  return { body, problems };
}

const show = (field, body) => {
  const v = field === "softbind" || field === "hardbind" ? body.printablePrices[field] : body[field];
  if (field === "sizeGb") return sizeText(v) || "default";
  if (field === "deviceSizes") return v.map((d) => `${d.device}=${sizeText(d.sizeGb)}`).join(SEP);
  if (Array.isArray(v)) return v.join(SEP);
  if (typeof v === "boolean") return v ? "yes" : "no";
  return v;
};

function changesBetween(before, after) {
  return Object.keys(ONDEMAND_FIELD_LABELS)
    .map((field) => ({ field, label: ONDEMAND_FIELD_LABELS[field], from: show(field, before), to: show(field, after) }))
    .filter((c) => JSON.stringify(c.from) !== JSON.stringify(c.to));
}

/** What the rows would change against the saved products. Nothing is saved here. */
export function planOnDemandImport(rows = [], columns = [], current = [], devices = []) {
  const has = new Set(columns);
  const byId = new Map(current.map((p) => [String(p._id), p]));
  const byName = new Map(current.map((p) => [text(p.name).toLowerCase(), p]));
  const plan = { updates: [], creates: [], notFound: [], problems: [], unchanged: 0 };
  const seenIds = new Set();
  const blank = productToPayload({ active: false });

  rows.forEach((row, i) => {
    const rowNo = i + 2; // row 1 is the headers
    const id = text(row.id);
    const label = text(row.name) || (id ? `id ${id}` : "(no name)");
    if (id) {
      const saved = byId.get(id);
      if (!saved) {
        plan.notFound.push({ rowNo, name: label });
        return;
      }
      if (seenIds.has(id)) {
        plan.problems.push({ rowNo, name: label, message: "this id is on an earlier row too; only the first is used" });
        return;
      }
      seenIds.add(id);
      const before = productToPayload(saved);
      const { body, problems } = applyRow(row, has, before, devices);
      if (problems.length) {
        plan.problems.push({ rowNo, name: label, message: problems.join("; ") });
        return;
      }
      const changes = changesBetween(before, body);
      if (!changes.length) plan.unchanged += 1;
      else plan.updates.push({ productId: id, name: saved.name, rowNo, changes, payload: body });
      return;
    }
    // New products start hidden unless the file says "shown: yes", so they can be checked first
    const { body, problems } = applyRow(row, has, blank, devices);
    if (!has.has("price") || text(row.price) === "") problems.push("price is empty");
    if (problems.length) {
      plan.problems.push({ rowNo, name: label, message: [...new Set(problems)].join("; ") });
      return;
    }
    const twin = byName.get(body.name.toLowerCase());
    plan.creates.push({ rowNo, payload: body, sameNameAs: twin ? twin.name : "" });
  });
  return plan;
}
