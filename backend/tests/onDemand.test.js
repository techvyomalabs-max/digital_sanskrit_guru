const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const {
  priceOnDemandBundle,
  normalizeOnDemandSettings,
  storageGb,
  OnDemandError,
  formatSize
} = require("../utils/onDemandPricing");
const { onDemandInvoice, onDemandExportCsv, EXPORT_HEADERS } = require("../utils/onDemandOrders");
const { formatOnDemandInvoiceNumber, isOnDemandInvoiceDue } = require("../models/OnDemandOrder");

const settings = {
  devices: [
    {
      key: "pendrive",
      label: "Pendrive",
      hsnSac: "8523",
      gstRate: 18,
      weightGrams: 50,
      courseSizeGb: 2,
      types: [{ key: "high-speed-pendrive", label: "High Speed Pendrive", storages: [{ label: "8 GB", price: 236 }, { label: "32 GB", price: 472 }] }]
    }
  ],
  printable: { softbind: 299, hardbind: 499 }
};
const storeSettings = { businessDetails: { state: "Karnataka" }, deliveryCharge: 40 };
const gita = { _id: "64a000000000000000000001", name: "Gita", price: 590, printableAvailable: true };
const sandhi = { _id: "64a000000000000000000002", name: "Sandhi", price: 118, allowedDevices: ["audio-device"] };
const big = { _id: "64a000000000000000000003", name: "Big course", price: 100, sizeGb: 7 };
const products = [gita, sandhi, big];
const karnataka = { name: "A", phone: "9876543210", address: "1 Road", city: "Mysuru", state: "Karnataka", pincode: "570017", country: "India" };

const select = (courses, extra = {}) => ({ deviceKey: "pendrive", typeKey: "high-speed-pendrive", storage: "8 GB", courses, ...extra });

describe("OnDemand pricing", () => {
  test("reads storage sizes", () => {
    assert.equal(storageGb("32 GB"), 32);
    assert.equal(storageGb("512 MB"), 0.5);
    assert.equal(storageGb("lots"), 0);
  });

  test("falls back to the OnDemand site's devices, with DSG's tax codes and zero prices", () => {
    const s = normalizeOnDemandSettings({});
    assert.deepEqual(s.devices.map((d) => [d.key, d.hsnSac, d.gstRate]), [["audio-device", "8518", 18], ["pendrive", "8523", 18], ["ebook", "8523", 18]]);
    assert.ok(s.devices.every((d) => d.types.every((t) => t.storages.every((st) => st.price === 0))));
    assert.equal(s.printable.hsnSac, "4901");
    assert.equal(s.printable.gstRate, 0);
  });

  test("prices device + courses as the device, printed books at 0%, prices include GST", () => {
    const r = priceOnDemandBundle({ settings, storeSettings, products, selection: select([{ product: gita._id, printable: "softbind" }]) });
    assert.deepEqual(r.lines.map((l) => [l.kind, l.price, l.hsnSac, l.gstRate]), [
      ["device", 236, "8523", 18],
      ["course", 590, "8523", 18],
      ["printable", 299, "4901", 0]
    ]);
    assert.equal(r.subtotal, 1125);
    assert.equal(r.lines[0].tax.taxable, 200);
    assert.equal(r.lines[1].tax.taxable, 500);
    assert.equal(r.lines[2].tax.tax, 0);
    assert.equal(r.deliveryCharge, 0, "no address yet, no delivery");
    assert.equal(r.total, 1125);
    assert.equal(r.device.usedGb, 2);
  });

  test("a device price is added to the storage size picked, on one device line", () => {
    const priced = structuredClone(settings);
    priced.devices[0].types[0].price = 2000;
    const r = priceOnDemandBundle({ settings: priced, storeSettings, products, selection: select([{ product: gita._id }]) });
    assert.equal(r.lines[0].kind, "device");
    assert.equal(r.lines[0].price, 2236);
    assert.equal(r.device.price, 2236);
    assert.equal(r.device.basePrice, 2000);
    assert.equal(r.device.storagePrice, 236);
    assert.equal(r.total, 2826);
    // A bigger bundle moves to the next size: only the storage part changes
    const big2 = priceOnDemandBundle({ settings: priced, storeSettings, products, selection: select([{ product: gita._id }, { product: big._id }]) });
    assert.equal(big2.lines[0].price, 2472);
  });

  test("no device price set: the device line is the storage price, as before", () => {
    const s = normalizeOnDemandSettings({ devices: settings.devices });
    assert.equal(s.devices[0].types[0].price, 0);
  });

  test("with an address: delivery by weight, split over the items and taxed at their rates; intra-state", () => {
    const r = priceOnDemandBundle({ settings, storeSettings, products, selection: select([{ product: gita._id, printable: "hardbind" }]), shipping: karnataka });
    assert.equal(r.taxDetails.isLocal, true);
    assert.ok(r.deliveryCharge > 0);
    const d = r.taxDetails.delivery;
    assert.equal(Math.round((d.taxable + d.tax) * 100) / 100, d.gross);
    assert.equal(r.total, Math.round((r.subtotal + r.deliveryCharge) * 100) / 100);
    const tax = r.lines.reduce((s, l) => s + l.tax.tax, 0) + d.tax;
    assert.equal(r.gstAmount, Math.round(tax * 100) / 100);
    assert.ok(r.lines[1].tax.cgst > 0 && r.lines[1].tax.igst === 0);
  });

  test("another state is IGST", () => {
    const r = priceOnDemandBundle({ settings, storeSettings, products, selection: select([{ product: gita._id }]), shipping: { ...karnataka, state: "Maharashtra" } });
    assert.equal(r.taxDetails.isLocal, false);
    assert.ok(r.lines[1].tax.igst > 0 && r.lines[1].tax.cgst === 0);
  });

  const refuses = (fn, pattern) => assert.throws(fn, (e) => e instanceof OnDemandError && pattern.test(e.message));

  test("refuses courses that don't fit, aren't allowed, or a printed book that isn't offered", () => {
    const huge = { ...big, _id: "64a00000000000000000000b", sizeGb: 31 };
    refuses(() => priceOnDemandBundle({ settings, storeSettings, products: [...products, huge], selection: select([{ product: huge._id }, { product: gita._id }]) }), /need 33 GB, but the biggest High Speed Pendrive holds 32 GB/);
    refuses(() => priceOnDemandBundle({ settings, storeSettings, products, selection: select([{ product: sandhi._id }]) }), /can't be loaded on a Pendrive/);
    refuses(() => priceOnDemandBundle({ settings, storeSettings, products, selection: select([{ product: big._id, printable: "softbind" }]) }), /printed book isn't available/);
  });

  test("refuses a missing course, an unknown device or storage, nothing chosen, and addresses abroad", () => {
    refuses(() => priceOnDemandBundle({ settings, storeSettings, products, selection: select([{ product: "64a0000000000000000000ff" }]) }), /no longer available/);
    refuses(() => priceOnDemandBundle({ settings, storeSettings, products, selection: select([{ product: gita._id }], { deviceKey: "floppy" }) }), /choose a device/);
    refuses(() => priceOnDemandBundle({ settings, storeSettings, products, selection: select([]) }), /at least one product/);
    refuses(() => priceOnDemandBundle({ settings, storeSettings, products, selection: select([{ product: gita._id }]), shipping: { ...karnataka, country: "Singapore" } }), /within India only/);
  });

  test("picks the smallest storage size that holds the products, whatever the browser sends", () => {
    const small = priceOnDemandBundle({ settings, storeSettings, products, selection: select([{ product: gita._id }], { storage: "32 GB" }) });
    assert.equal(small.device.storage, "8 GB");
    assert.equal(small.device.price, 236);
    const bigger = priceOnDemandBundle({ settings, storeSettings, products, selection: select([{ product: big._id }, { product: gita._id }], { storage: "8 GB" }) });
    assert.equal(bigger.device.storage, "32 GB");
    assert.equal(bigger.device.usedGb, 9);
    assert.equal(bigger.lines[0].price, 472);
  });

  test("ignores a price sent by the browser and counts each course once", () => {
    const r = priceOnDemandBundle({ settings, storeSettings, products, selection: select([{ product: gita._id, price: 1 }, { product: gita._id }]) });
    assert.equal(r.lines.filter((l) => l.kind === "course").length, 1);
    assert.equal(r.lines[1].price, 590);
  });

  test("switched off: no bundles", () => {
    refuses(() => priceOnDemandBundle({ settings: { ...settings, enabled: false }, storeSettings, products, selection: select([{ product: gita._id }]) }), /not available/);
  });
});

describe("OnDemand orders", () => {
  test("their own invoice series, in the financial year of the order", () => {
    assert.equal(formatOnDemandInvoiceNumber(new Date("2026-12-01T10:00:00Z"), 7), "OD/2026-27/0007");
    assert.equal(formatOnDemandInvoiceNumber(new Date("2027-03-31T20:00:00Z"), 1), "OD/2027-28/0001", "1 April in India");
  });

  test("an invoice is due once a paid order is shipped", () => {
    assert.equal(isOnDemandInvoiceDue({ paymentStatus: "Paid", status: "Placed" }), false);
    assert.equal(isOnDemandInvoiceDue({ paymentStatus: "Paid", status: "Shipped" }), true);
    assert.equal(isOnDemandInvoiceDue({ paymentStatus: "Pending", status: "Shipped" }), false);
  });

  const priced = priceOnDemandBundle({ settings, storeSettings, products, selection: select([{ product: gita._id, printable: "softbind" }]), shipping: karnataka });
  const order = {
    _id: "65b0000000000000000000aa",
    createdAt: new Date("2026-12-01T06:00:00Z"),
    invoiceNumber: "OD/2026-27/0001",
    invoiceIssuedAt: new Date("2026-12-01T06:00:00Z"),
    paymentStatus: "Paid",
    status: "Shipped",
    paymentMeta: { razorpayPaymentId: "pay_1" },
    items: priced.lines,
    shipping: karnataka,
    billing: {},
    subtotal: priced.subtotal,
    deliveryCharge: priced.deliveryCharge,
    total: priced.total,
    taxDetails: priced.taxDetails,
    sellerDetails: { legalName: "Vyoma", gstin: "29AAECV2657F1Z4", state: "Karnataka" }
  };

  test("the invoice uses DSG's invoice layout and adds up to what was paid", () => {
    const inv = onDemandInvoice(order);
    assert.equal(inv.invoiceNumber, "OD/2026-27/0001");
    assert.equal(inv.orderRef, "OD-000000AA");
    assert.equal(inv.lines.length, 3);
    assert.deepEqual(inv.lines.map((l) => l.hsnSac), ["8523", "8523", "4901"]);
    assert.equal(inv.totals.grandTotal, priced.total);
    assert.equal(inv.isLocal, true);
  });

  test("the finance export has a row per line and per delivery part", () => {
    const csv = onDemandExportCsv([order]);
    const rows = csv.trim().split("\r\n");
    assert.equal(rows[0].replace("﻿", ""), EXPORT_HEADERS.join(","));
    assert.equal(rows.length, 1 + 3 + priced.taxDetails.delivery.parts.length);
    assert.match(rows[1], /^OD\/2026-27\/0001,2026-12-01,OD-000000AA/);
  });
});

describe("OnDemand printable book only", () => {
  const printOnly = (courses) => ({ mode: "printable-only", courses });

  test("prices printed copies with no device, 0% GST under 4901", () => {
    const q = priceOnDemandBundle({ settings, storeSettings, products, selection: printOnly([{ product: gita._id, printable: "hardbind", quantity: 2 }]), shipping: karnataka });
    assert.equal(q.mode, "printable-only");
    assert.equal(q.device, null);
    assert.equal(q.lines.length, 1);
    const [line] = q.lines;
    assert.equal(line.kind, "printable");
    assert.equal(line.quantity, 2);
    assert.equal(line.price, 499);
    assert.equal(line.tax.total, 998);
    assert.equal(line.hsnSac, "4901");
    assert.equal(line.tax.tax, 0);
    assert.equal(q.subtotal, 998);
  });

  test("needs a binding, a book that has a print edition, and 1-10 copies", () => {
    const run = (c) => () => priceOnDemandBundle({ settings, storeSettings, products, selection: printOnly([c]) });
    assert.throws(run({ product: gita._id, printable: "" }), OnDemandError);
    assert.throws(run({ product: sandhi._id, printable: "softbind" }), /printed book isn't available/);
    assert.throws(run({ product: gita._id, printable: "softbind", quantity: 11 }), /1 to 10 copies/);
  });

  test("the device mode is unchanged and says so", () => {
    const q = priceOnDemandBundle({ settings, storeSettings, products, selection: select([{ product: gita._id }]) });
    assert.equal(q.mode, "device");
    assert.equal(q.device.key, "pendrive");
  });
});

describe("OnDemand printed book price per course", () => {
  const ownPrice = { ...gita, printablePrices: { softbind: 350, hardbind: 0 } };
  const list = [ownPrice, sandhi, big];

  test("uses the course's own price when set, else the settings' price", () => {
    const soft = priceOnDemandBundle({ settings, storeSettings, products: list, selection: select([{ product: gita._id, printable: "softbind" }]) });
    assert.equal(soft.lines.find((l) => l.kind === "printable").price, 350);
    const hard = priceOnDemandBundle({ settings, storeSettings, products: list, selection: select([{ product: gita._id, printable: "hardbind" }]) });
    assert.equal(hard.lines.find((l) => l.kind === "printable").price, 499);
  });

  test("printed book only uses it too", () => {
    const q = priceOnDemandBundle({ settings, storeSettings, products: list, selection: { mode: "printable-only", courses: [{ product: gita._id, printable: "softbind", quantity: 3 }] } });
    assert.equal(q.lines[0].price, 350);
    assert.equal(q.lines[0].tax.total, 1050);
  });
});

describe("OnDemand order emails", () => {
  const { buildOnDemandEmail } = require("../utils/onDemandMessages");
  const order = {
    _id: "64b0000000000000000000ab",
    mode: "device",
    device: { label: "Pendrive", storage: "8 GB" },
    items: [
      { kind: "device", name: "Pendrive", price: 236, quantity: 1 },
      { kind: "printable", name: "Gita <printed>", binding: "softbind", price: 299, quantity: 2 }
    ],
    shipping: { name: "Asha", address: "1 Road", city: "Mysuru", state: "Karnataka", pincode: "570017" },
    subtotal: 834, gstAmount: 36, deliveryCharge: 40, total: 874,
    paymentStatus: "Paid",
    courier: "Delhivery", trackingNumber: "TRK123", invoiceNumber: "OD/2026-27/0001"
  };

  test("confirmation lists the device, items and total with the OD order code, escaped", () => {
    const { subject, body } = buildOnDemandEmail(order, { name: "Asha" }, "Placed");
    assert.match(subject, /OD-000000AB/);
    assert.match(body, /Pendrive, 8 GB/);
    assert.match(body, /Gita &lt;printed&gt;/);
    assert.doesNotMatch(body, /<printed>/);
    assert.match(body, /₹598\.00/, "price × copies");
    assert.match(body, /₹874\.00/);
    assert.match(body, /my-orders\?tab=ondemand/);
  });

  test("shipped has the courier, tracking number and mentions the invoice; delivered and cancelled have their own text", () => {
    const shipped = buildOnDemandEmail(order, null, "Shipped");
    assert.match(shipped.subject, /has shipped/);
    assert.match(shipped.body, /TRK123/);
    assert.match(shipped.body, /Delhivery/);
    assert.match(shipped.body, /invoice is attached/);
    assert.match(buildOnDemandEmail(order, null, "Delivered").subject, /was delivered/);
    const cancelled = buildOnDemandEmail(order, null, "Cancelled");
    assert.match(cancelled.subject, /was cancelled/);
    assert.match(cancelled.body, /refund/);
  });
});

describe("OnDemand sizes in MB", () => {
  const small = { _id: "64a000000000000000000009", name: "Short course", price: 50, sizeGb: 500 / 1024 };

  test("sizes under 1 GB read in MB", () => {
    assert.equal(formatSize(500 / 1024), "500 MB");
    assert.equal(formatSize(0.0001), "1 MB");
    assert.equal(formatSize(2), "2 GB");
    assert.equal(formatSize(2.5), "2.5 GB");
    assert.equal(storageGb("512 MB"), 0.5);
  });

  test("a 500 MB product counts as 500 MB on the device", () => {
    const r = priceOnDemandBundle({ settings, storeSettings, products: [...products, small], selection: select([{ product: small._id }, { product: big._id }]) });
    assert.equal(Math.round(r.device.usedGb * 1024), 7 * 1024 + 500);
  });

  test("too much for the device: the message uses MB under 1 GB", () => {
    const tiny = { ...settings, devices: [{ ...settings.devices[0], types: [{ ...settings.devices[0].types[0], storages: [{ label: "512 MB", price: 100 }] }] }] };
    const two = { ...small, _id: "64a00000000000000000000a" };
    assert.throws(
      () => priceOnDemandBundle({ settings: tiny, storeSettings, products: [small, two], selection: select([{ product: small._id }, { product: two._id }], { storage: "512 MB" }) }),
      /need 1000 MB, but the biggest High Speed Pendrive holds 512 MB/
    );
  });
});

describe("OnDemand size per device", () => {
  const audioDevice = {
    key: "audio-device",
    label: "Audio Device",
    hsnSac: "8518",
    gstRate: 18,
    weightGrams: 150,
    courseSizeGb: 2,
    types: [{ key: "player", label: "Player", storages: [{ label: "1 GB", price: 500 }] }]
  };
  const both = { ...settings, devices: [...settings.devices, audioDevice] };
  const lecture = { _id: "64a00000000000000000000b", name: "Lecture series", price: 100, sizeGb: 4, deviceSizes: [{ device: "audio-device", sizeGb: 300 / 1024 }] };

  test("the audio size is used on the audio device, the general size elsewhere", () => {
    const audio = priceOnDemandBundle({ settings: both, storeSettings, products: [lecture], selection: { deviceKey: "audio-device", typeKey: "player", storage: "1 GB", courses: [{ product: lecture._id }] } });
    assert.equal(Math.round(audio.device.usedGb * 1024), 300);
    const pen = priceOnDemandBundle({ settings: both, storeSettings, products: [lecture], selection: select([{ product: lecture._id }]) });
    assert.equal(pen.device.usedGb, 4);
  });
});

test("device stock: untracked sizes are always in stock; tracked ones need at least one", () => {
  const { inStock, keyOf } = require("../utils/onDemandStock");
  const map = new Map([[keyOf("pendrive", "high-speed", "32 GB"), 0], [keyOf("pendrive", "high-speed", "64 GB"), 3], [keyOf("pendrive", "high-speed", "16 GB"), -2]]);
  assert.equal(inStock(map, "pendrive", "high-speed", "8 GB"), true);
  assert.equal(inStock(map, "pendrive", "high-speed", "64 GB"), true);
  assert.equal(inStock(map, "pendrive", "high-speed", "32 GB"), false);
  assert.equal(inStock(map, "pendrive", "high-speed", "16 GB"), false);
});

test("stock settings default to a low level of 5 and a ships-later message", () => {
  const { normalizeOnDemandSettings } = require("../utils/onDemandPricing");
  assert.deepEqual(normalizeOnDemandSettings({}).stock, { lowAt: 5, backorderNote: "Ships in 7–10 days", backorderDays: 7 });
  assert.deepEqual(normalizeOnDemandSettings({ stock: { lowAt: 2, backorderNote: "  Ships in 2 weeks ", backorderDays: 14 } }).stock, { lowAt: 2, backorderNote: "Ships in 2 weeks", backorderDays: 14 });
  assert.equal(normalizeOnDemandSettings({ stock: { lowAt: -3 } }).stock.lowAt, 5);
});

test("delivery date: the set days after ordering, plus restock days when out of stock", () => {
  const { normalizeOnDemandSettings, deliveryWindow } = require("../utils/onDemandPricing");
  const s = normalizeOnDemandSettings({ delivery: { minDays: 4, maxDays: 6 }, stock: { backorderDays: 10 } });
  const from = new Date("2026-12-16T06:00:00Z");
  const day = 86400000;
  assert.deepEqual(deliveryWindow(s, { from }), { from: new Date(from.getTime() + 4 * day), to: new Date(from.getTime() + 6 * day) });
  assert.deepEqual(deliveryWindow(s, { from, backorder: true }), { from: new Date(from.getTime() + 14 * day), to: new Date(from.getTime() + 16 * day) });
  assert.deepEqual(normalizeOnDemandSettings({}).delivery, { minDays: 5, maxDays: 8 });
  // Latest is never before earliest; nonsense falls back to the defaults
  assert.deepEqual(normalizeOnDemandSettings({ delivery: { minDays: 9, maxDays: 3 } }).delivery, { minDays: 9, maxDays: 9 });
  assert.deepEqual(normalizeOnDemandSettings({ delivery: { minDays: -1, maxDays: "x" } }).delivery, { minDays: 5, maxDays: 8 });
});
