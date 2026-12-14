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
