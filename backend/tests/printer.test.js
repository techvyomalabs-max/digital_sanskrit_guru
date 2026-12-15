"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";

const { isPrinter, signPrintToken, verifyPrintToken, browserName } = require("../utils/printerAccess");
const { printerOrder, printLimit } = require("../routes/printerRoutes");
const { isPdf } = require("../utils/printFiles");

const order = {
  _id: "6b1fb4a4cd102572015b1a10",
  createdAt: new Date("2026-12-14T09:00:00Z"),
  paidAt: new Date("2026-12-14T09:05:00Z"),
  status: "Placed",
  paymentStatus: "Paid",
  razorpayPaymentId: "pay_secret",
  invoiceNumber: "OD/2026-27/0007",
  subtotal: 598,
  gstAmount: 0,
  deliveryCharge: 40,
  total: 638,
  couponCode: "SAVE10",
  shipping: { name: "Asha", phone: "98", email: "asha@example.com", address: "1 Road", city: "Mysuru", state: "Karnataka", pincode: "570017", country: "India" },
  billing: { gstin: "29ABCDE1234F1Z5", businessName: "Asha Books" },
  items: [
    { _id: "l1", kind: "device", name: "Pendrive", price: 236, quantity: 1 },
    { _id: "l2", kind: "printable", product: "p1", name: "Bhagavad Gita: printed book (softbound)", binding: "softbind", price: 299, quantity: 2, printCount: 1, extraPrints: 0, tax: { gst: 0 } }
  ]
};

test("a Printer is a level-2 admin with the Printer role, nobody else", () => {
  assert.equal(isPrinter({ isAdmin: true, adminLevel: 2, adminRole: "Printer" }), true);
  assert.equal(isPrinter({ isAdmin: true, adminLevel: 1, adminRole: "Printer" }), false);
  assert.equal(isPrinter({ isAdmin: false, adminLevel: 2, adminRole: "Printer" }), false);
  assert.equal(isPrinter({ isAdmin: true, adminLevel: 2, adminRole: "Store Manager" }), false);
  assert.equal(isPrinter(null), false);
});

test("what a Printer gets of an order has no money, payment, invoice or email details", () => {
  const out = printerOrder(order, new Map([["p1", { storageKey: "local:x.pdf", pages: 120 }]]), new Set());
  const text = JSON.stringify(out);
  for (const word of ["price", "total", "subtotal", "gst", "deliveryCharge", "paymentStatus", "razorpay", "invoice", "coupon", "asha@example.com", "billing", "29ABCDE", "storageKey", "tax"]) {
    assert.equal(text.toLowerCase().includes(word.toLowerCase()), false, `leaks ${word}`);
  }
  assert.equal(out.code, "OD-015B1A10");
  assert.equal(out.lines.length, 1, "device lines are left out");
  assert.deepEqual(
    { name: out.lines[0].name, binding: out.lines[0].binding, copies: out.lines[0].copies, printed: out.lines[0].printed, limit: out.lines[0].limit, pages: out.lines[0].pages, hasFile: out.lines[0].hasFile },
    { name: "Bhagavad Gita", binding: "Softbound", copies: 2, printed: 1, limit: 3, pages: 120, hasFile: true }
  );
  assert.equal(out.shipping.name, "Asha");
  assert.equal("email" in out.shipping, false);
});

test("print limit: copies + 1 spare + approved reprints", () => {
  assert.equal(printLimit({ quantity: 2 }), 3);
  assert.equal(printLimit({ quantity: 1, extraPrints: 2 }), 4);
  assert.equal(printLimit({}), 2);
});

test("print links are signed, expire and can't be altered", () => {
  const token = signPrintToken({ u: "user1", k: "local:a.pdf", n: 1 });
  assert.equal(verifyPrintToken(token).u, "user1");
  const [body, sig] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url")), u: "user2" })).toString("base64url");
  assert.equal(verifyPrintToken(`${forged}.${sig}`), null);
  assert.equal(verifyPrintToken("nonsense"), null);
  const realNow = Date.now;
  Date.now = () => realNow() + 6 * 60 * 1000;
  try {
    assert.equal(verifyPrintToken(token), null, "expired after 5 minutes");
  } finally {
    Date.now = realNow;
  }
});

test("only real PDFs are accepted as print files", () => {
  assert.equal(isPdf(Buffer.from("%PDF-1.7\n...rest")), true);
  assert.equal(isPdf(Buffer.from("<html>not a pdf</html>")), false);
  assert.equal(isPdf("string"), false);
});

test("device names in login emails", () => {
  assert.equal(browserName("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"), "Chrome on Windows");
  assert.equal(browserName(""), "Unknown browser on unknown system");
});

// --- Direct-to-S3 upload of print files (same flow as product images) ---------------

const S3_ENV = {
  AWS_REGION: "ap-south-1",
  AWS_ACCESS_KEY_ID: "fake-access-key-id",
  AWS_SECRET_ACCESS_KEY: "fake-secret-access-key",
  S3_BUCKET: "test-media-bucket",
  S3_PREFIX: "media/uploads",
  MEDIA_CDN_URL: "https://cdn.example.com"
};

function withS3Env(fn) {
  return async () => {
    const saved = {};
    for (const [k, v] of Object.entries(S3_ENV)) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
    try {
      await fn();
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  };
}

test("print files get a private signed S3 upload for PDFs up to 80 MB", withS3Env(async () => {
  const { createPresignedUpload, isPrintFileKey } = require("../utils/mediaPresign");
  const up = await createPresignedUpload({ kind: "print-file", contentType: "application/pdf" });
  assert.match(up.key, /^media\/uploads\/private\/print-file\/[0-9a-f-]{36}\.pdf$/);
  assert.equal(up.publicUrl, null, "no public link");
  const policy = JSON.parse(Buffer.from(up.fields.Policy, "base64").toString("utf8"));
  assert.deepEqual(policy.conditions.find((c) => Array.isArray(c) && c[0] === "content-length-range"), ["content-length-range", 1, 80 * 1024 * 1024]);
  assert.equal(isPrintFileKey(up.key), true);
  assert.equal(isPrintFileKey("media/uploads/private/return-evidence/6f1c2d7e-0000-4000-8000-000000000000.jpg"), false);
  assert.equal(isPrintFileKey("media/uploads/product/6f1c2d7e-0000-4000-8000-000000000000.pdf"), false);
  // Images keep their own rules: no PDFs, 2 MB
  await assert.rejects(() => createPresignedUpload({ kind: "product", contentType: "application/pdf" }), (e) => e.status === 400);
  await assert.rejects(() => createPresignedUpload({ kind: "print-file", contentType: "image/png" }), (e) => e.status === 400);
}));

test("the general image upload can't be used for print files", async () => {
  const { handlePresign } = require("../routes/mediaRoutes");
  let status = 0;
  const res = { status(c) { status = c; return this; }, json() { return this; } };
  await handlePresign({ body: { kind: "print-file", contentType: "application/pdf" } }, res);
  assert.equal(status, 400);
});

test("an uploaded print file is checked: not a PDF is deleted and refused, a PDF is accepted", withS3Env(async () => {
  const { S3Client } = require("@aws-sdk/client-s3");
  const { adoptUploadedPrintFile } = require("../utils/printFiles");
  const realSend = S3Client.prototype.send;
  const deleted = [];
  let body = Buffer.from("<html>not a pdf</html>");
  S3Client.prototype.send = async function (cmd) {
    const name = cmd.constructor.name;
    if (name === "HeadObjectCommand") return { ContentLength: body.length };
    if (name === "GetObjectCommand") return { Body: { transformToByteArray: async () => new Uint8Array(body) } };
    if (name === "DeleteObjectCommand") { deleted.push(cmd.input.Key); return {}; }
    throw new Error(`unexpected ${name}`);
  };
  try {
    const key = "media/uploads/private/print-file/6f1c2d7e-0000-4000-8000-000000000000.pdf";
    await assert.rejects(() => adoptUploadedPrintFile(key), (e) => e.status === 400 && /PDF/.test(e.message));
    assert.deepEqual(deleted, [key]);
    body = await tinyPdf();
    const saved = await adoptUploadedPrintFile(key);
    assert.equal(saved.storageKey, `s3:${key}`);
    assert.equal(saved.pages, 2);
  } finally {
    S3Client.prototype.send = realSend;
  }
}));

function tinyPdf() {
  const PDFDocument = require("pdfkit");
  return new Promise((resolve) => {
    const doc = new PDFDocument();
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.text("Page one");
    doc.addPage().text("Page two");
    doc.end();
  });
}

test("the pdf.js font folder ends with / and has no backslashes (Windows)", () => {
  const { fontsDir } = require("../utils/printFiles");
  const dir = fontsDir();
  assert.ok(dir.endsWith("/"));
  assert.equal(dir.includes("\\"), false);
});

test("computer codes are short, stable and come from the key's hash", () => {
  const { deviceKeyHash, deviceCode } = require("../utils/printerAccess");
  const key = "a".repeat(64);
  const code = deviceCode(deviceKeyHash(key));
  assert.match(code, /^PC-[0-9A-F]{4}$/);
  assert.equal(deviceCode(deviceKeyHash(key)), code, "same key, same code");
  assert.notEqual(deviceCode(deviceKeyHash("b".repeat(64))), code);
});

test("a print link never carries where the book file is stored", () => {
  const src = require("fs").readFileSync(require("path").join(__dirname, "../routes/printerRoutes.js"), "utf8");
  const call = src.slice(src.indexOf("signPrintToken({"), src.indexOf("signPrintToken({") + 200);
  assert.equal(/storageKey/.test(call), false);
});
