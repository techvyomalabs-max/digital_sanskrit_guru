"use strict";

// /api/printer: the OnDemand Print queue for print-shop staff (the "Printer" admin role),
// and the super admins' view of what they did.
//
// What a Printer gets never holds a price, tax, total, payment or invoice detail: every
// order is passed through printerOrder() below, which copies only the fields listed there.

const express = require("express");
const mongoose = require("mongoose");
const OnDemandOrder = require("../models/OnDemandOrder");
const OnDemandProduct = require("../models/OnDemandProduct");
const OnDemandReprintRequest = require("../models/OnDemandReprintRequest");
const PrinterActivity = require("../models/PrinterActivity");
const User = require("../models/User");
const protect = require("../middleware/authMiddleware");
const admin = require("../middleware/adminMiddleware");
const { requireAdminPage, requireSuperAdmin } = require("../middleware/adminMiddleware");
const {
  PRINTER_PAGE,
  PRINTER_ROLE,
  logPrinterEvent,
  signPrintToken,
  verifyPrintToken,
  istTime,
  browserName,
  emailSuperAdmins,
  isPrinter,
  checkPrinterDevice,
  deviceKeyHash,
  deviceCode,
  getPrinterSettings,
  savePrinterSettings,
  SWITCHES
} = require("../utils/printerAccess");
const PrinterDevice = require("../models/PrinterDevice");
const { renderPage } = require("../utils/printFiles");
const { notifyOnDemandOrder } = require("../utils/onDemandMessages");

const router = express.Router();

// A Printer must also be on one of their approved computers, on every request
// (super admins looking at the queue are not)
async function approvedDevice(req, res, next) {
  try {
    if (!isPrinter(req.adminUser)) return next();
    const gate = await checkPrinterDevice(req, req.adminUser);
    if (!gate.ok) return res.status(gate.status).json({ code: gate.code, message: gate.message });
    return next();
  } catch (err) {
    return sendError(res, err, "Could not check this computer.");
  }
}

const printerOnly = [protect, admin, requireAdminPage(PRINTER_PAGE), approvedDevice];
const superOnly = [protect, admin, requireSuperAdmin];

const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ""));
const clip = (v, max) => String(v ?? "").trim().slice(0, max);
const codeOf = (order) => `OD-${String(order._id).slice(-8).toUpperCase()}`;
const EXTRA_PRINTS = 1; // one spare print per printed-book line (a misprint, a paper jam)

const printLimit = (line) => Number(line.quantity || 1) + EXTRA_PRINTS + Number(line.extraPrints || 0);

function sendError(res, err, fallback) {
  if (err?.status) return res.status(err.status).json({ message: err.message });
  console.error(`[Printer] ${fallback}`, err?.message);
  return res.status(500).json({ message: fallback });
}

// --- What a Printer may see of an order (nothing about money) ------------------

function printerOrder(order, files, pending, limitOn = true) {
  const s = order.shipping || {};
  return {
    _id: order._id,
    code: codeOf(order),
    placedAt: order.paidAt || order.createdAt,
    status: order.status,
    printedAt: order.printedAt || null,
    printedBy: order.printedBy || "",
    shippedAt: order.shippedAt || null,
    courier: order.courier || "",
    trackingNumber: order.trackingNumber || "",
    shipping: {
      name: s.name || "",
      phone: s.phone || "",
      address: s.address || "",
      landmark: s.landmark || "",
      city: s.city || "",
      state: s.state || "",
      pincode: s.pincode || "",
      country: s.country || ""
    },
    lines: (order.items || [])
      .filter((l) => l.kind === "printable")
      .map((l) => {
        const file = files.get(String(l.product || ""));
        return {
          _id: l._id,
          name: String(l.name || "").replace(/:\s*printed book.*$/i, ""),
          binding: l.binding === "hardbind" ? "Hardbound" : "Softbound",
          copies: Number(l.quantity || 1),
          printed: Number(l.printCount || 0),
          limit: limitOn ? printLimit(l) : null, // null: no print limit
          hasFile: Boolean(file),
          pages: file?.pages || 0,
          reprintPending: pending.has(String(l._id))
        };
      })
  };
}

async function printFilesFor(orders) {
  const ids = new Set();
  for (const o of orders) for (const l of o.items || []) if (l.kind === "printable" && l.product) ids.add(String(l.product));
  if (!ids.size) return new Map();
  const products = await OnDemandProduct.find({ _id: { $in: [...ids] } }).select("printFile").lean();
  return new Map(
    products
      .filter((p) => p.printFile?.storageKey)
      .map((p) => [String(p._id), { storageKey: p.printFile.storageKey, pages: Number(p.printFile.pages) || 0 }])
  );
}

async function pendingReprintLines(orderIds) {
  const rows = await OnDemandReprintRequest.find({ order: { $in: orderIds }, status: "pending" }).select("line").lean();
  return new Set(rows.map((r) => String(r.line)));
}

// Paid, not cancelled, with at least one printed book
const PRINT_BASE = { paymentStatus: "Paid", status: { $nin: ["Cancelled", "Awaiting payment"] }, "items.kind": "printable" };

async function loadPrintOrder(id) {
  if (!isId(id)) return null;
  return OnDemandOrder.findOne({ _id: id, ...PRINT_BASE });
}

// --- The Printer's own API ------------------------------------------------------

// GET /api/printer/me: who is signed in (for the page header)
router.get("/me", printerOnly, async (req, res) => {
  const key = String(req.get("x-printer-device") || "").trim().toLowerCase();
  const switches = await getPrinterSettings();
  res.json({
    blockShortcuts: switches.blockShortcuts,
    printLimit: switches.printLimit,
    name: req.adminUser.name || "",
    email: req.adminUser.email || "",
    role: req.adminRole,
    // This computer's code, as super admins see it in Printer computers
    computer: /^[a-f0-9]{64}$/.test(key) ? deviceCode(deviceKeyHash(key)) : ""
  });
});

// GET /api/printer/queue?view=to-print|printed|shipped&q=OD-1234
router.get("/queue", printerOnly, async (req, res) => {
  try {
    const view = ["to-print", "printed", "shipped"].includes(req.query.view) ? req.query.view : "to-print";
    const filter = { ...PRINT_BASE };
    if (view === "to-print") Object.assign(filter, { printedAt: null, status: { $in: ["Placed", "Preparing device"] } });
    if (view === "printed") Object.assign(filter, { printedAt: { $ne: null }, status: { $in: ["Placed", "Preparing device"] } });
    if (view === "shipped") Object.assign(filter, { status: { $in: ["Shipped", "Delivered"] }, shippedAt: { $gte: new Date(Date.now() - 30 * 864e5) } });
    const q = clip(req.query.q, 20).replace(/^OD-?/i, "").toLowerCase();
    let orders = await OnDemandOrder.find(filter)
      .sort(view === "shipped" ? { shippedAt: -1 } : { paidAt: 1, createdAt: 1 })
      .limit(q ? 2000 : 200)
      .lean();
    if (q) orders = orders.filter((o) => String(o._id).slice(-8).toLowerCase().includes(q)).slice(0, 200);
    const [files, pending, switches] = await Promise.all([printFilesFor(orders), pendingReprintLines(orders.map((o) => o._id)), getPrinterSettings()]);
    return res.json({ view, orders: orders.map((o) => printerOrder(o, files, pending, switches.printLimit)) });
  } catch (err) {
    return sendError(res, err, "Could not load the print queue.");
  }
});

// GET /api/printer/orders/:id: one order, for the order sheet (logged as printed when ?print=1)
router.get("/orders/:id", printerOnly, async (req, res) => {
  try {
    const order = await loadPrintOrder(req.params.id);
    if (!order) return res.status(404).json({ message: "Order not found." });
    const [files, pending, switches] = await Promise.all([printFilesFor([order]), pendingReprintLines([order._id]), getPrinterSettings()]);
    if (req.query.print === "1") {
      await logPrinterEvent(req, req.adminUser, { type: "print-sheet", order: order._id, orderCode: codeOf(order) });
    }
    return res.json({ order: printerOrder(order.toObject(), files, pending, switches.printLimit), printedAt: istTime(), printerName: req.adminUser.name || "" });
  } catch (err) {
    return sendError(res, err, "Could not load the order.");
  }
});

// POST /api/printer/orders/:id/lines/:lineId/print: start printing one copy of a book.
// Counts the copy (refused at the limit) and returns a 5-minute link to its pages.
router.post("/orders/:id/lines/:lineId/print", printerOnly, async (req, res) => {
  try {
    const order = await loadPrintOrder(req.params.id);
    if (!order) return res.status(404).json({ message: "Order not found." });
    if (["Shipped", "Delivered"].includes(order.status)) return res.status(400).json({ message: "This order has already shipped." });
    const line = isId(req.params.lineId) ? order.items.id(req.params.lineId) : null;
    if (!line || line.kind !== "printable") return res.status(404).json({ message: "Book not found in this order." });
    const files = await printFilesFor([order]);
    const file = files.get(String(line.product || ""));
    if (!file) return res.status(409).json({ message: "The print file for this book hasn't been uploaded yet. Ask an admin to add it." });

    const limitOn = (await getPrinterSettings()).printLimit;
    const limit = printLimit(line);
    const done = Number(line.printCount || 0);
    if (limitOn && done >= limit) {
      return res.status(409).json({ code: "PRINT_LIMIT", message: `This book has been printed ${limit} times, the most allowed. Request a reprint if you need another copy.` });
    }
    // Count the copy only if nobody counted one in the meantime (two clicks at once can't
    // both pass): the update matches only while the count is still what we read.
    const index = order.items.indexOf(line);
    const counted = await OnDemandOrder.updateOne(
      { _id: order._id, [`items.${index}._id`]: line._id, [`items.${index}.printCount`]: line.printCount ?? 0 },
      { $inc: { [`items.${index}.printCount`]: 1 } }
    );
    if (counted.modifiedCount !== 1) {
      return res.status(409).json({ message: "This book was just printed from another screen. Refresh and try again." });
    }
    const printNo = done + 1;
    const name = String(line.name || "").replace(/:\s*printed book.*$/i, "");
    await logPrinterEvent(req, req.adminUser, {
      type: "print-book",
      order: order._id,
      orderCode: codeOf(order),
      product: line.product,
      productName: name,
      copies: Number(line.quantity || 1),
      printNo,
      printLimit: limitOn ? limit : 0
    });
    // The link names the product, never where its file is stored (the link is readable)
    const token = signPrintToken({ u: String(req.user), p: String(line.product), c: codeOf(order), n: printNo });
    return res.json({ token, pages: file.pages, printNo, limit: limitOn ? limit : null, book: name, binding: line.binding === "hardbind" ? "Hardbound" : "Softbound", orderCode: codeOf(order) });
  } catch (err) {
    return sendError(res, err, "Could not start printing.");
  }
});

// GET /api/printer/pages/:token/:page: one page image of a book being printed
router.get("/pages/:token/:page", printerOnly, async (req, res) => {
  try {
    const t = verifyPrintToken(req.params.token);
    if (!t || t.u !== String(req.user)) return res.status(403).json({ message: "This print link has expired. Press Print again." });
    const product = isId(t.p) ? await OnDemandProduct.findById(t.p).select("printFile.storageKey").lean() : null;
    if (!product?.printFile?.storageKey) return res.status(404).json({ message: "The print file is no longer there. Ask an admin." });
    const image = await renderPage(product.printFile.storageKey, Number(req.params.page));
    res.set({
      "Content-Type": "image/jpeg",
      "Cache-Control": "no-store, private, max-age=0",
      Pragma: "no-cache",
      "Content-Disposition": "inline",
      "X-Content-Type-Options": "nosniff"
    });
    return res.send(image);
  } catch (err) {
    return sendError(res, err, "Could not load the page.");
  }
});

// POST /api/printer/orders/:id/printed: every book of the order is printed
router.post("/orders/:id/printed", printerOnly, async (req, res) => {
  try {
    const order = await loadPrintOrder(req.params.id);
    if (!order) return res.status(404).json({ message: "Order not found." });
    const lines = order.items.filter((l) => l.kind === "printable");
    const short = lines.find((l) => Number(l.printCount || 0) < Number(l.quantity || 1));
    if (short) return res.status(400).json({ message: `Print every copy first: "${String(short.name).replace(/:\s*printed book.*$/i, "")}" has ${short.printCount || 0} of ${short.quantity}.` });
    if (!order.printedAt) {
      order.printedAt = new Date();
      order.printedBy = req.adminUser.name || req.adminUser.email || "";
      order.statusHistory.push({ status: order.status, at: order.printedAt, by: "printer", note: `Books printed by ${order.printedBy}` });
      await order.save();
      await logPrinterEvent(req, req.adminUser, { type: "mark-printed", order: order._id, orderCode: codeOf(order) });
      // Tell the customer their books are printed (once)
      const fresh = await OnDemandOrder.findById(order._id).populate("user", "name email phone").lean();
      await notifyOnDemandOrder(fresh, "Books printed");
    }
    return res.json({ ok: true });
  } catch (err) {
    return sendError(res, err, "Could not mark it printed.");
  }
});

// POST /api/printer/orders/:id/shipped { courier, trackingNumber }
router.post("/orders/:id/shipped", printerOnly, async (req, res) => {
  try {
    const order = await loadPrintOrder(req.params.id);
    if (!order) return res.status(404).json({ message: "Order not found." });
    if (["Shipped", "Delivered"].includes(order.status)) return res.status(400).json({ message: "This order has already shipped." });
    if (!order.printedAt) return res.status(400).json({ message: "Mark the order printed before shipping it." });
    // An order with a device as well is shipped by the store team, not the print shop
    if (order.items.some((l) => l.kind === "device")) {
      return res.status(400).json({ message: "This order also has a device; the store team ships it. Hand the books to them." });
    }
    const courier = clip(req.body?.courier, 80);
    const trackingNumber = clip(req.body?.trackingNumber, 80);
    if (!courier || !trackingNumber) return res.status(400).json({ message: "Enter the courier and the tracking number." });
    const now = new Date();
    order.courier = courier;
    order.trackingNumber = trackingNumber;
    order.status = "Shipped";
    if (!order.shippedAt) order.shippedAt = now;
    order.statusHistory.push({ status: "Shipped", at: now, by: "printer", note: `Shipped by ${req.adminUser.name || req.adminUser.email}` });
    await order.save(); // the invoice is issued here (see models/OnDemandOrder.js)
    await logPrinterEvent(req, req.adminUser, { type: "mark-shipped", order: order._id, orderCode: codeOf(order), detail: `${courier} ${trackingNumber}` });
    const fresh = await OnDemandOrder.findById(order._id).populate("user", "name email phone").lean();
    await notifyOnDemandOrder(fresh, "Shipped");
    return res.json({ ok: true });
  } catch (err) {
    return sendError(res, err, "Could not mark it shipped.");
  }
});

// POST /api/printer/orders/:id/lines/:lineId/reprint { reason }: ask for one more print
router.post("/orders/:id/lines/:lineId/reprint", printerOnly, async (req, res) => {
  try {
    const reason = clip(req.body?.reason, 300);
    if (reason.length < 3) return res.status(400).json({ message: "Say why another print is needed." });
    const order = await loadPrintOrder(req.params.id);
    if (!order) return res.status(404).json({ message: "Order not found." });
    const line = isId(req.params.lineId) ? order.items.id(req.params.lineId) : null;
    if (!line || line.kind !== "printable") return res.status(404).json({ message: "Book not found in this order." });
    if (!(await getPrinterSettings()).printLimit || Number(line.printCount || 0) < printLimit(line)) {
      return res.status(400).json({ message: "You can still print this book; no request needed." });
    }
    const exists = await OnDemandReprintRequest.exists({ order: order._id, line: line._id, status: "pending" });
    if (exists) return res.status(409).json({ message: "A reprint request for this book is already waiting." });
    const name = String(line.name || "").replace(/:\s*printed book.*$/i, "");
    await OnDemandReprintRequest.create({
      order: order._id,
      orderCode: codeOf(order),
      line: line._id,
      productName: name,
      requestedBy: req.user,
      requestedByName: req.adminUser.name || req.adminUser.email || "",
      reason
    });
    await logPrinterEvent(req, req.adminUser, { type: "reprint-requested", order: order._id, orderCode: codeOf(order), product: line.product, productName: name, detail: reason });
    emailSuperAdmins(
      `Reprint request: ${codeOf(order)}`,
      [
        ["Printer", `${req.adminUser.name || ""} (${req.adminUser.email})`],
        ["Order", codeOf(order)],
        ["Book", name],
        ["Reason", reason],
        ["Time", istTime()]
      ],
      "A Printer has reached the print limit for a book and asks to print it again. Approve or reject it on the Printer activity page."
    ).catch((err) => console.error("[Printer] Reprint email failed:", err?.message));
    return res.status(201).json({ ok: true });
  } catch (err) {
    return sendError(res, err, "Could not send the request.");
  }
});

// POST /api/printer/logout: the Printer signed out (for the log)
router.post("/logout", printerOnly, async (req, res) => {
  await logPrinterEvent(req, req.adminUser, { type: "logout" });
  res.json({ ok: true });
});

// --- Super admins ------------------------------------------------------------------

// GET /api/printer/admin/printers: Printer accounts (for the filter)
router.get("/admin/printers", superOnly, async (req, res) => {
  try {
    const printers = await User.find({ isAdmin: true, adminRole: PRINTER_ROLE }).select("name email isBlocked").sort({ name: 1 }).lean();
    return res.json({ printers });
  } catch (err) {
    return sendError(res, err, "Could not load the Printer accounts.");
  }
});

function activityFilter(query) {
  const filter = {};
  if (query.type && PrinterActivity.EVENT_TYPES.includes(query.type)) filter.type = query.type;
  if (isId(query.user)) filter.user = query.user;
  const code = clip(query.order, 20).toUpperCase();
  if (code) filter.orderCode = code.startsWith("OD-") ? code : `OD-${code}`;
  const from = query.from ? new Date(`${query.from}T00:00:00+05:30`) : null;
  const to = query.to ? new Date(`${query.to}T23:59:59.999+05:30`) : null;
  if ((from && !Number.isNaN(from.getTime())) || (to && !Number.isNaN(to.getTime()))) {
    filter.at = {};
    if (from && !Number.isNaN(from.getTime())) filter.at.$gte = from;
    if (to && !Number.isNaN(to.getTime())) filter.at.$lte = to;
  }
  return filter;
}

const EVENT_LABELS = {
  login: "Logged in",
  "login-failed": "Wrong password",
  logout: "Logged out",
  "print-book": "Printed book",
  "print-sheet": "Printed order sheet",
  "mark-printed": "Marked printed",
  "mark-shipped": "Marked shipped",
  "reprint-requested": "Asked for reprint",
  "reprint-approved": "Reprint approved",
  "reprint-rejected": "Reprint rejected",
  "print-file-uploaded": "Print file uploaded",
  "print-file-removed": "Print file removed",
  "device-blocked": "Blocked: computer not approved",
  "device-approved": "Computer approved",
  "device-revoked": "Computer removed",
  "settings-changed": "Protection settings changed"
};

const csvCell = (v) => {
  const s = String(v ?? "");
  // A leading = + - @ would run as a formula in Excel
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

// GET /api/printer/admin/activity?type&user&order&from&to&page (&format=csv)
router.get("/admin/activity", superOnly, async (req, res) => {
  try {
    const filter = activityFilter(req.query);
    if (req.query.format === "csv") {
      const rows = await PrinterActivity.find(filter).sort({ at: -1 }).limit(20000).lean();
      const head = ["Time (IST)", "Event", "Name", "Email", "Order", "Book", "Print", "Detail", "IP", "Device"];
      const lines = rows.map((r) =>
        [
          istTime(r.at),
          EVENT_LABELS[r.type] || r.type,
          r.userName,
          r.userEmail,
          r.orderCode,
          r.productName,
          r.printNo ? `${r.printNo} of ${r.printLimit}` : "",
          r.detail,
          r.ip,
          browserName(r.userAgent)
        ].map(csvCell).join(",")
      );
      res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="printer-activity.csv"' });
      return res.send([head.join(","), ...lines].join("\n"));
    }
    const page = Math.max(1, Math.min(500, Number(req.query.page) || 1));
    const limit = 50;
    const [rows, total] = await Promise.all([
      PrinterActivity.find(filter).sort({ at: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      PrinterActivity.countDocuments(filter)
    ]);
    return res.json({
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      total,
      rows: rows.map((r) => ({ ...r, label: EVENT_LABELS[r.type] || r.type, device: browserName(r.userAgent), time: istTime(r.at) }))
    });
  } catch (err) {
    return sendError(res, err, "Could not load the activity log.");
  }
});

// GET /api/printer/admin/reprints?status=pending
router.get("/admin/reprints", superOnly, async (req, res) => {
  try {
    const status = ["pending", "approved", "rejected"].includes(req.query.status) ? req.query.status : "pending";
    const rows = await OnDemandReprintRequest.find({ status }).sort({ createdAt: -1 }).limit(200).lean();
    return res.json({ requests: rows });
  } catch (err) {
    return sendError(res, err, "Could not load reprint requests.");
  }
});

// POST /api/printer/admin/reprints/:id { decision: "approve" | "reject" }
router.post("/admin/reprints/:id", superOnly, async (req, res) => {
  try {
    const decision = req.body?.decision === "approve" ? "approved" : req.body?.decision === "reject" ? "rejected" : "";
    if (!decision || !isId(req.params.id)) return res.status(400).json({ message: "Choose approve or reject." });
    const who = req.adminUser.name || req.adminUser.email || "Super admin";
    const request = await OnDemandReprintRequest.findOneAndUpdate(
      { _id: req.params.id, status: "pending" },
      { $set: { status: decision, decidedBy: who, decidedAt: new Date() } },
      { returnDocument: "after" }
    ).lean();
    if (!request) return res.status(404).json({ message: "This request was already decided." });
    if (decision === "approved") {
      const order = await OnDemandOrder.findById(request.order).select("items._id").lean();
      const index = (order?.items || []).findIndex((l) => String(l._id) === String(request.line));
      if (index >= 0) {
        await OnDemandOrder.updateOne(
          { _id: request.order, [`items.${index}._id`]: request.line },
          { $inc: { [`items.${index}.extraPrints`]: 1 } }
        );
      }
    }
    const requester = await User.findById(request.requestedBy).select("name email").lean();
    await logPrinterEvent(req, requester || { _id: request.requestedBy, name: request.requestedByName }, {
      type: decision === "approved" ? "reprint-approved" : "reprint-rejected",
      order: request.order,
      orderCode: request.orderCode,
      productName: request.productName,
      detail: `${decision === "approved" ? "Approved" : "Rejected"} by ${who}`
    });
    return res.json({ ok: true, status: decision });
  } catch (err) {
    return sendError(res, err, "Could not save the decision.");
  }
});

// GET /api/printer/admin/devices: computers Printer accounts use or asked to use
router.get("/admin/devices", superOnly, async (req, res) => {
  try {
    const rows = await PrinterDevice.find({}).sort({ status: 1, updatedAt: -1 }).limit(300).populate("user", "name email").lean();
    const order = { pending: 0, approved: 1, revoked: 2 };
    rows.sort((a, b) => (order[a.status] ?? 3) - (order[b.status] ?? 3));
    const approvedBy = new Map();
    for (const d of rows) if (d.status === "approved") approvedBy.set(String(d.user?._id), (approvedBy.get(String(d.user?._id)) || 0) + 1);
    return res.json({
      devices: rows.map((d) => ({
        _id: d._id,
        code: deviceCode(d.keyHash),
        // Other computers this Printer already has approved
        otherApproved: (approvedBy.get(String(d.user?._id)) || 0) - (d.status === "approved" ? 1 : 0),
        status: d.status,
        device: d.device,
        printerName: d.user?.name || "",
        printerEmail: d.user?.email || "",
        firstIp: d.firstIp,
        lastIp: d.lastIp,
        requestedAt: d.createdAt,
        lastSeenAt: d.lastSeenAt,
        lastSeen: d.lastSeenAt ? istTime(d.lastSeenAt) : "",
        decidedBy: d.decidedBy,
        decidedAt: d.decidedAt
      }))
    });
  } catch (err) {
    return sendError(res, err, "Could not load the computers.");
  }
});

// POST /api/printer/admin/devices/:id { decision: "approve" | "remove" }
router.post("/admin/devices/:id", superOnly, async (req, res) => {
  try {
    const decision = req.body?.decision === "approve" ? "approved" : req.body?.decision === "remove" ? "revoked" : "";
    if (!decision || !isId(req.params.id)) return res.status(400).json({ message: "Choose approve or remove." });
    const who = req.adminUser.name || req.adminUser.email || "Super admin";
    const device = await PrinterDevice.findByIdAndUpdate(
      req.params.id,
      { $set: { status: decision, decidedBy: who, decidedAt: new Date() } },
      { returnDocument: "after" }
    ).lean();
    if (!device) return res.status(404).json({ message: "Computer not found." });
    const printer = await User.findById(device.user).select("name email").lean();
    await logPrinterEvent(req, printer || { _id: device.user }, {
      type: decision === "approved" ? "device-approved" : "device-revoked",
      detail: `${deviceCode(device.keyHash)} · ${device.device} · ${decision === "approved" ? "approved" : "removed"} by ${who}`
    });
    return res.json({ ok: true, status: decision });
  } catch (err) {
    return sendError(res, err, "Could not save the decision.");
  }
});

// GET /api/printer/admin/settings: the protection switches
router.get("/admin/settings", superOnly, async (req, res) => {
  try {
    return res.json({ settings: await getPrinterSettings({ fresh: true }) });
  } catch (err) {
    return sendError(res, err, "Could not load the settings.");
  }
});

const SWITCH_LABELS = {
  deviceLock: "Approved computers only",
  printLimit: "Print limit",
  loginEmails: "Login emails",
  blockShortcuts: "Block save/copy keys"
};

// PUT /api/printer/admin/settings { deviceLock?, printLimit?, loginEmails?, blockShortcuts? }
router.put("/admin/settings", superOnly, async (req, res) => {
  try {
    const before = await getPrinterSettings({ fresh: true });
    const who = req.adminUser.name || req.adminUser.email || "Super admin";
    const after = await savePrinterSettings(req.body || {}, who);
    const changed = SWITCHES.filter((k) => before[k] !== after[k]).map((k) => `${SWITCH_LABELS[k]} ${after[k] ? "on" : "off"}`);
    if (changed.length) {
      await logPrinterEvent(req, req.adminUser, { type: "settings-changed", detail: `${changed.join(", ")} (by ${who})` });
    }
    return res.json({ settings: after });
  } catch (err) {
    return sendError(res, err, "Could not save the settings.");
  }
});

module.exports = router;
module.exports.printerOrder = printerOrder;
module.exports.printLimit = printLimit;
