"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { computeOnDemandFinance, onDemandFinanceCsv, parsePeriod } = require("../utils/onDemandFinance");
const { formatOnDemandCreditNoteNumber } = require("../models/OnDemandOrder");

const tax = (total, rate, local) => {
  const taxable = Math.round((total / (1 + rate / 100)) * 100) / 100;
  const t = Math.round((total - taxable) * 100) / 100;
  return local ? { rate, taxable, cgst: t / 2, sgst: t / 2, igst: 0, tax: t, total } : { rate, taxable, cgst: 0, sgst: 0, igst: t, tax: t, total };
};
const order = (over = {}) => {
  const local = over.local !== false;
  return {
    _id: over._id || "6b1fb4a4cd102572015b1a10",
    invoiceNumber: "OD/2026-27/0001",
    invoiceIssuedAt: new Date("2026-12-05T10:00:00+05:30"),
    total: 1338,
    paymentStatus: "Paid",
    billing: over.gstin ? { gstin: over.gstin, businessName: "Asha Books", state: "Karnataka" } : {},
    shipping: { name: "Asha", state: local ? "Karnataka" : "Kerala" },
    taxDetails: { isLocal: local, delivery: { parts: [{ hsnSac: "8523", rate: 18, ...tax(118, 18, local) }] } },
    items: [
      { kind: "device", name: "Pendrive 32 GB", hsnSac: "8523", tax: tax(472, 18, local) },
      { kind: "printable", name: "Gita book", hsnSac: "4901", tax: { rate: 0, taxable: 748, cgst: 0, sgst: 0, igst: 0, tax: 0, total: 748 } }
    ],
    ...over
  };
};

test("credit note numbers fit GST's 16 characters and restart each financial year", () => {
  assert.equal(formatOnDemandCreditNoteNumber(new Date("2026-12-16T10:00:00+05:30"), 7), "OCN/2026-27/0007");
  assert.equal(formatOnDemandCreditNoteNumber(new Date("2027-04-01T10:00:00+05:30"), 1), "OCN/2027-28/0001");
  assert.ok("OCN/2026-27/0007".length <= 16);
});

test("invoices: taxable, CGST/SGST within the state, IGST outside, B2B with a GSTIN", () => {
  const f = computeOnDemandFinance({ invoiceOrders: [order(), order({ _id: "6b1fb4a4cd102572015b1a11", invoiceNumber: "OD/2026-27/0002", local: false, gstin: "29ABCDE1234F1Z5" })] });
  assert.equal(f.invoices.length, 2);
  assert.equal(f.invoices[0].taxType, "CGST + SGST");
  assert.equal(f.invoices[1].taxType, "IGST");
  assert.equal(f.summary.invoices.taxable, 2 * (400 + 748 + 100));
  assert.equal(f.summary.invoices.tax, 2 * (72 + 18));
  assert.equal(f.summary.invoices.cgst, 45);
  assert.equal(f.summary.invoices.igst, 90);
  assert.equal(f.summary.b2b.count, 1);
  assert.equal(f.summary.b2c.count, 1);
  assert.deepEqual(f.gst.map((g) => [g.hsnSac, g.rate, g.taxable]), [["4901", 0, 1496], ["8523", 18, 1000]]);
});

test("a part refund is a credit note with the invoice's tax in proportion, netted in the GST summary", () => {
  const refunded = order({ paymentStatus: "Refunded", creditNote: { number: "OCN/2026-27/0001", issuedAt: new Date("2026-12-10T10:00:00+05:30"), amount: 669 }, paymentMeta: { refundNote: "Damaged" } });
  const f = computeOnDemandFinance({ invoiceOrders: [refunded], creditOrders: [refunded] });
  const cn = f.creditNotes[0];
  assert.equal(cn.creditNoteNumber, "OCN/2026-27/0001");
  assert.equal(cn.full, false);
  assert.equal(cn.taxable, 624);
  assert.equal(cn.tax, 45);
  assert.equal(f.summary.net.taxable, 624);
  assert.equal(f.summary.net.total, 669);
  assert.equal(f.gst.find((g) => g.hsnSac === "8523").taxable, 250);
});

test("CSV reports have headers and one row per invoice, line, rate or credit note", () => {
  const input = { invoiceOrders: [order()], creditOrders: [] };
  const sales = onDemandFinanceCsv("sales", input).trim().split("\r\n");
  assert.equal(sales.length, 2);
  assert.match(sales[0], /^Invoice Number,Invoice Date/);
  assert.ok(onDemandFinanceCsv("sales", input).startsWith("\uFEFF")); // Excel reads it as UTF-8
  assert.match(sales[1], /OD\/2026-27\/0001,2026-12-05/);
  assert.equal(onDemandFinanceCsv("lines", input).trim().split("\r\n").length, 4);
  assert.equal(onDemandFinanceCsv("gst", input).trim().split("\r\n").length, 3);
  assert.equal(onDemandFinanceCsv("credit-notes", input).trim().split("\r\n").length, 1);
});

test("periods are India dates with the end day included", () => {
  const p = parsePeriod({ from: "2026-12-01", to: "2026-12-31" });
  assert.equal(p.start.toISOString(), "2026-11-30T18:30:00.000Z");
  assert.equal(p.endExclusive.toISOString(), "2026-12-31T18:30:00.000Z");
  assert.ok(parsePeriod({ from: "2026-12-31", to: "2026-12-01" }).error);
  assert.ok(parsePeriod({ from: "bad", to: "2026-12-01" }).error);
  assert.ok(parsePeriod({}).from);
});
