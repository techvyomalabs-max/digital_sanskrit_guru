"use strict";

// Book files for OnDemand printed books, and the page images the print shop prints from.
//
// The PDF itself never leaves the server: the Printer's browser only ever gets page
// images, each with the Printer's name, the order and the time drawn into it, through a
// print link that expires after a few minutes (utils/printerAccess.js signs it).
//
// Files live privately in S3 (<prefix>/private/print-file/<uuid>.pdf) when S3 is set up:
// the admin's browser uploads straight to S3 with a signed form, the same way product
// images are uploaded (utils/mediaPresign.js), and adoptUploadedPrintFile() checks it.
// Without S3 (a laptop), the PDF is sent to this server and kept on its disk
// (backend/storage/print-files, not in git).

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const MAX_PDF_BYTES = 80 * 1024 * 1024; // 80 MB
const LOCAL_DIR = path.join(__dirname, "..", "storage", "print-files");
const RENDER_SCALE = 3; // about 216 dpi: sharp enough for printed text
const CACHE_MS = 10 * 60 * 1000;

function s3Config() {
  const region = (process.env.AWS_REGION || "").trim();
  const bucket = (process.env.S3_BUCKET || "").trim();
  const prefix = (process.env.S3_PREFIX || "").trim().replace(/^\/+|\/+$/g, "");
  const ok = region && bucket && (process.env.AWS_ACCESS_KEY_ID || "").trim() && (process.env.AWS_SECRET_ACCESS_KEY || "").trim();
  return ok ? { region, bucket, prefix } : null;
}

function s3Client(cfg) {
  const { S3Client } = require("@aws-sdk/client-s3");
  return new S3Client({
    region: cfg.region,
    credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID.trim(), secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY.trim() }
  });
}

function isPdf(buffer) {
  return Buffer.isBuffer(buffer) && buffer.length > 8 && buffer.subarray(0, 5).toString("latin1") === "%PDF-";
}

// Keys are made here and only ever read back from our own database
const LOCAL_KEY = /^local:[0-9a-f-]{36}\.pdf$/;
const S3_KEY = /^s3:(?:[^\s]+\/)?private\/print-file\/[0-9a-f-]{36}\.pdf$/;

async function savePrintFile(buffer) {
  if (!isPdf(buffer)) {
    const err = new Error("Upload a PDF file.");
    err.status = 400;
    throw err;
  }
  if (buffer.length > MAX_PDF_BYTES) {
    const err = new Error("The PDF is larger than 80 MB.");
    err.status = 400;
    throw err;
  }
  const pages = await countPages(buffer);
  const uuid = crypto.randomUUID();
  const cfg = s3Config();
  if (cfg) {
    const { PutObjectCommand } = require("@aws-sdk/client-s3");
    const key = `${cfg.prefix ? `${cfg.prefix}/` : ""}private/print-file/${uuid}.pdf`;
    await s3Client(cfg).send(
      new PutObjectCommand({ Bucket: cfg.bucket, Key: key, Body: buffer, ContentType: "application/pdf", ServerSideEncryption: "AES256" })
    );
    return { storageKey: `s3:${key}`, pages, size: buffer.length };
  }
  await fs.promises.mkdir(LOCAL_DIR, { recursive: true });
  await fs.promises.writeFile(path.join(LOCAL_DIR, `${uuid}.pdf`), buffer, { mode: 0o600 });
  return { storageKey: `local:${uuid}.pdf`, pages, size: buffer.length };
}

async function loadPrintFile(storageKey) {
  const key = String(storageKey || "");
  if (LOCAL_KEY.test(key)) {
    return fs.promises.readFile(path.join(LOCAL_DIR, key.slice("local:".length)));
  }
  if (S3_KEY.test(key)) {
    const cfg = s3Config();
    if (!cfg) throw new Error("File storage is not set up.");
    const { GetObjectCommand } = require("@aws-sdk/client-s3");
    const out = await s3Client(cfg).send(new GetObjectCommand({ Bucket: cfg.bucket, Key: key.slice(3) }));
    return Buffer.from(await out.Body.transformToByteArray());
  }
  throw new Error("Unknown print file.");
}

/**
 * A PDF the admin's browser uploaded straight to S3 (key from a print-file presign):
 * checks it is a real PDF within the size limit and counts its pages. A file that fails
 * the check is deleted. Returns { storageKey, pages, size }.
 */
async function adoptUploadedPrintFile(key) {
  const cfg = s3Config();
  if (!cfg) throw new Error("File storage is not set up.");
  const { HeadObjectCommand, DeleteObjectCommand } = require("@aws-sdk/client-s3");
  const client = s3Client(cfg);
  const reject = async (message) => {
    await client.send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: key })).catch(() => {});
    const err = new Error(message);
    err.status = 400;
    throw err;
  };
  let head;
  try {
    head = await client.send(new HeadObjectCommand({ Bucket: cfg.bucket, Key: key }));
  } catch {
    const err = new Error("The upload didn't finish. Please upload the PDF again.");
    err.status = 400;
    throw err;
  }
  if (Number(head.ContentLength) > MAX_PDF_BYTES) return reject("The PDF is larger than 80 MB.");
  const buffer = await loadPrintFile(`s3:${key}`);
  if (!isPdf(buffer)) return reject("Upload a PDF file.");
  let pages;
  try {
    pages = await countPages(buffer);
  } catch (err) {
    return reject(err.message);
  }
  return { storageKey: `s3:${key}`, pages, size: buffer.length };
}

// The old file stays where it is (the log keeps who replaced it); nothing is deleted here.

// ---------------------------------------------------------------------------
// Rendering

let pdfjsPromise = null;
function pdfjs() {
  if (!pdfjsPromise) pdfjsPromise = import("pdfjs-dist/legacy/build/pdf.mjs");
  return pdfjsPromise;
}

// pdf.js wants this folder with forward slashes and a trailing "/", also on Windows
// ("F:/…/standard_fonts/"); Node reads such paths fine on every system.
function fontsDir() {
  const dir = path.join(path.dirname(require.resolve("pdfjs-dist/package.json")), "standard_fonts");
  return `${dir.split(path.sep).join("/")}/`;
}

// Returns the open document; close it with closePdf(doc)
async function openPdf(buffer) {
  const lib = await pdfjs();
  const task = lib.getDocument({
    data: new Uint8Array(buffer),
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    standardFontDataUrl: fontsDir(),
    verbosity: 0
  });
  const doc = await task.promise;
  openTasks.set(doc, task);
  return doc;
}

const openTasks = new WeakMap();
function closePdf(doc) {
  const task = openTasks.get(doc);
  return task ? task.destroy().catch(() => {}) : Promise.resolve();
}

async function countPages(buffer) {
  try {
    const doc = await openPdf(buffer);
    const n = doc.numPages;
    await closePdf(doc);
    return n;
  } catch (cause) {
    console.error("[PrintFiles] PDF could not be read:", cause?.message);
    const err = new Error("This PDF could not be read. Export it again and retry.");
    err.status = 400;
    throw err;
  }
}

// One open book at a time per server process, kept for 10 minutes: a print job asks for its
// pages one after another, and re-reading the PDF for each page would be slow.
const cache = new Map(); // storageKey -> { doc, until }

async function cachedDoc(storageKey) {
  const now = Date.now();
  for (const [key, entry] of cache) {
    if (entry.until < now) {
      cache.delete(key);
      closePdf(entry.doc);
    }
  }
  const hit = cache.get(storageKey);
  if (hit) {
    hit.until = now + CACHE_MS;
    return hit.doc;
  }
  const doc = await openPdf(await loadPrintFile(storageKey));
  if (cache.size >= 2) {
    const [oldKey, old] = cache.entries().next().value;
    cache.delete(oldKey);
    closePdf(old.doc);
  }
  cache.set(storageKey, { doc, until: now + CACHE_MS });
  return doc;
}

function drawWatermark(ctx, width, height, lines) {
  const [main, small] = lines;
  ctx.save();
  // Faint diagonal mark across the page
  ctx.globalAlpha = 0.1;
  ctx.fillStyle = "#000000";
  ctx.font = `bold ${Math.round(width / 26)}px sans-serif`;
  ctx.textAlign = "center";
  ctx.translate(width / 2, height / 2);
  ctx.rotate(-Math.PI / 6);
  ctx.fillText(main, 0, 0);
  ctx.restore();
  // Small line at the foot of every page
  ctx.save();
  ctx.globalAlpha = 0.55;
  ctx.fillStyle = "#000000";
  ctx.font = `${Math.round(width / 95)}px sans-serif`;
  ctx.textAlign = "center";
  ctx.fillText(small, width / 2, height - Math.round(height / 90));
  ctx.restore();
}

/**
 * Page `pageNo` (1-based) of the book as a JPEG, with the watermark drawn into it.
 * `watermark` = { name, orderCode, when, copy } (all plain text).
 */
async function renderPage(storageKey, pageNo, watermark) {
  const { createCanvas } = require("@napi-rs/canvas");
  const doc = await cachedDoc(storageKey);
  if (!Number.isInteger(pageNo) || pageNo < 1 || pageNo > doc.numPages) {
    const err = new Error("No such page.");
    err.status = 404;
    throw err;
  }
  const page = await doc.getPage(pageNo);
  const viewport = page.getViewport({ scale: RENDER_SCALE });
  const width = Math.round(viewport.width);
  const height = Math.round(viewport.height);
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  await page.render({ canvasContext: ctx, viewport, canvas }).promise;
  page.cleanup();
  const w = watermark || {};
  drawWatermark(ctx, width, height, [
    `${w.name || "Printer"} · ${w.orderCode || ""}`,
    `Printed by ${w.name || "Printer"} · ${w.orderCode || ""} · copy ${w.copy || 1} · ${w.when || ""} · page ${pageNo} of ${doc.numPages}`
  ]);
  return canvas.encode("jpeg", 88);
}

module.exports = { fontsDir, adoptUploadedPrintFile, savePrintFile, loadPrintFile, renderPage, isPdf, MAX_PDF_BYTES };
