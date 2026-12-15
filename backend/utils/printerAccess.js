"use strict";

// The Printer admin role: print-shop staff who see only the OnDemand Print queue.
// - A Printer is a level-2 admin with role "Printer" and the single page "print-queue".
// - The admin middleware keeps a Printer inside /api/printer (see middleware/adminMiddleware.js).
// - Every login (and every 3rd failed login in a row) emails all super admins.
// - Logins and everything a Printer does go into PrinterActivity.

const crypto = require("crypto");
const User = require("../models/User");
const PrinterActivity = require("../models/PrinterActivity");
const PrinterDevice = require("../models/PrinterDevice");
const PrinterSettings = require("../models/PrinterSettings");

const PRINTER_ROLE = "Printer";
const PRINTER_PAGE = "print-queue";
const PRINT_TOKEN_MS = 5 * 60 * 1000;
const FAILED_LOGIN_ALERT_EVERY = 3;

// --- Protection switches (super admins turn them on or off) ----------------------
const SWITCHES = ["deviceLock", "printLimit", "loginEmails", "blockShortcuts"];
let settingsCache = { at: 0, value: null };

/** The current switches; all on unless a super admin turned one off. Never throws. */
async function getPrinterSettings({ fresh = false } = {}) {
  if (!fresh && settingsCache.value && Date.now() - settingsCache.at < 30 * 1000) return settingsCache.value;
  let doc = null;
  try {
    doc = await PrinterSettings.findOne({ key: "printer" }).lean();
  } catch {
    doc = null;
  }
  const value = Object.fromEntries(SWITCHES.map((k) => [k, doc?.[k] !== false]));
  value.updatedBy = doc?.updatedBy || "";
  value.updatedAt = doc?.updatedAt || null;
  settingsCache = { at: Date.now(), value };
  return value;
}

async function savePrinterSettings(changes, who) {
  const set = { updatedBy: who };
  for (const k of SWITCHES) if (typeof changes?.[k] === "boolean") set[k] = changes[k];
  await PrinterSettings.updateOne({ key: "printer" }, { $set: set }, { upsert: true });
  settingsCache = { at: 0, value: null };
  return getPrinterSettings({ fresh: true });
}

function isPrinter(user) {
  return Boolean(user && user.isAdmin && Number(user.adminLevel) !== 1 && user.adminRole === PRINTER_ROLE);
}

function requestInfo(req) {
  return {
    ip: String(req?.ip || "").slice(0, 64),
    userAgent: String(req?.headers?.["user-agent"] || "").slice(0, 300)
  };
}

/** Adds one line to the Printer activity log. Never throws. */
async function logPrinterEvent(req, user, fields) {
  try {
    await PrinterActivity.create({
      ...requestInfo(req),
      user: user?._id || null,
      userName: user?.name || "",
      userEmail: user?.email || "",
      ...fields,
      at: new Date()
    });
  } catch (err) {
    console.error("[Printer] Could not write the activity log:", err?.message);
  }
}

// --- Approved devices ----------------------------------------------------------
// Each browser keeps a random device key (localStorage) and sends it when signing in and
// with every Print queue request. A Printer account works only from a device (key +
// browser) a super admin has approved. A new device is refused and the super admins are
// emailed to approve it.

const DEVICE_KEY = /^[a-f0-9]{64}$/;
const DEVICE_ALERT_EVERY_MS = 60 * 60 * 1000;

function deviceKeyHash(key) {
  return crypto.createHash("sha256").update(`printer-device:${key}`).digest("hex");
}

// A short name for a computer, e.g. "PC-3F9A", shown to super admins and to the Printer
// so the right one gets approved
const deviceCode = (keyHash) => `PC-${String(keyHash || "").slice(0, 4).toUpperCase()}`;

/**
 * Is this request from one of the Printer's approved devices?
 * Returns { ok: true, device } or { ok: false, status, code, message }.
 * `onLogin`: a new device is recorded as waiting and the super admins are emailed.
 */
async function checkPrinterDevice(req, user, { onLogin = false } = {}) {
  const raw = String(req.get?.("x-printer-device") || req.body?.printerDeviceKey || "").trim().toLowerCase();
  const { ip, userAgent } = requestInfo(req);
  const deviceName = browserName(userAgent);
  const refuse = (code, message) => ({ ok: false, status: 403, code, message });
  // Switched off by a super admin: any computer may be used
  if (!(await getPrinterSettings()).deviceLock) return { ok: true, device: null };
  if (!DEVICE_KEY.test(raw)) {
    return refuse("PRINTER_DEVICE_MISSING", "This browser can't be used for the Print queue. Refresh the page and sign in again.");
  }
  const keyHash = deviceKeyHash(raw);
  let device = await PrinterDevice.findOne({ user: user._id, keyHash });

  if (device?.status === "approved") {
    // The same key from a different browser means the key was copied: refuse it
    if (device.device && device.device !== deviceName) {
      if (onLogin) await logPrinterEvent(req, user, { type: "device-blocked", detail: `${deviceCode(keyHash)} approved for ${device.device}, used from ${deviceName}` });
      return refuse("PRINTER_DEVICE_MISMATCH", "This computer isn't approved for the Print queue. Ask a super admin to approve it.");
    }
    if (onLogin || !device.lastSeenAt || Date.now() - device.lastSeenAt.getTime() > 10 * 60 * 1000) {
      device.lastSeenAt = new Date();
      device.lastIp = ip;
      await device.save();
    }
    return { ok: true, device };
  }
  if (!onLogin) {
    return refuse("PRINTER_DEVICE_NOT_APPROVED", "This computer isn't approved for the Print queue. Ask a super admin to approve it.");
  }
  if (device?.status === "revoked") {
    await logPrinterEvent(req, user, { type: "device-blocked", detail: `Removed computer ${deviceCode(keyHash)}: ${deviceName}` });
    return refuse("PRINTER_DEVICE_REVOKED", "This computer was removed from the Print queue. Ask a super admin if it should be allowed again.");
  }
  if (!device) {
    try {
      device = await PrinterDevice.create({ user: user._id, keyHash, status: "pending", device: deviceName, firstIp: ip, lastIp: ip });
    } catch {
      device = await PrinterDevice.findOne({ user: user._id, keyHash });
    }
  }
  device.lastSeenAt = new Date();
  device.lastIp = ip;
  const alert = !device.lastAlertAt || Date.now() - device.lastAlertAt.getTime() > DEVICE_ALERT_EVERY_MS;
  if (alert) device.lastAlertAt = new Date();
  await device.save();
  await logPrinterEvent(req, user, { type: "device-blocked", detail: `New computer ${deviceCode(keyHash)} waiting for approval: ${deviceName}` });
  if (alert) {
    const approved = await PrinterDevice.countDocuments({ user: user._id, status: "approved" });
    emailSuperAdmins(
      `Approve a computer for ${user.name || user.email}?`,
      [
        ["Printer", `${user.name || ""} (${user.email})`],
        ["Computer", `${deviceCode(keyHash)} · ${deviceName}`],
        ["Already approved", approved ? `${approved} computer${approved === 1 ? "" : "s"}. Only approve this if it's a new one.` : "none"],
        ["IP address", ip || "unknown"],
        ["Time", istTime()]
      ],
      "A Printer account tried to sign in from a computer that isn't approved yet, so the sign-in was refused. If this is the print shop's computer, approve it under Printer computers on the Printer activity page. The Printer sees the computer's code (e.g. PC-3F9A) on their screen, so you can check it's the right one."
    ).catch((err) => console.error("[Printer] Device email failed:", err?.message));
  }
  return refuse(
    "PRINTER_DEVICE_PENDING",
    `This computer (${deviceCode(keyHash)}) isn't approved for the Print queue yet. A super admin has been asked to approve it; tell them the code ${deviceCode(keyHash)} and try again after they do.`
  );
}

// --- Short-lived print links -------------------------------------------------
// A print link names the Printer, the order line and the copy being printed; it is signed
// with the server's secret and expires after 5 minutes, so it can't be reused or shared.

function secret() {
  return crypto.createHash("sha256").update(`print-link:${process.env.JWT_SECRET || ""}`).digest();
}

function signPrintToken(payload) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + PRINT_TOKEN_MS })).toString("base64url");
  const sig = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

function verifyPrintToken(token) {
  const [body, sig] = String(token || "").split(".");
  if (!body || !sig) return null;
  const expected = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    return Number(payload.exp) > Date.now() ? payload : null;
  } catch {
    return null;
  }
}

// --- Login emails ------------------------------------------------------------

function istTime(date = new Date()) {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true
  }).format(date) + " IST";
}

function browserName(ua) {
  const s = String(ua || "");
  const browser = /Edg\//.test(s) ? "Edge" : /OPR\//.test(s) ? "Opera" : /Chrome\//.test(s) ? "Chrome" : /Firefox\//.test(s) ? "Firefox" : /Safari\//.test(s) ? "Safari" : "Unknown browser";
  const os = /Windows/.test(s) ? "Windows" : /Android/.test(s) ? "Android" : /iPhone|iPad/.test(s) ? "iOS" : /Mac OS X/.test(s) ? "macOS" : /Linux/.test(s) ? "Linux" : "unknown system";
  return `${browser} on ${os}`;
}

async function superAdminEmails() {
  const admins = await User.find({ isAdmin: true, adminLevel: 1, isDeleted: { $ne: true }, isBlocked: { $ne: true } })
    .select("email")
    .lean();
  return [...new Set(admins.map((a) => String(a.email || "").trim().toLowerCase()).filter(Boolean))];
}

async function emailSuperAdmins(subject, rows, intro) {
  const { sendEmail, htmlWrapper, escapeHtml } = require("./email");
  const { siteLink } = require("./siteLinks");
  const to = await superAdminEmails();
  if (!to.length) return;
  const table = rows
    .map(([k, v]) => `<tr><td style="padding:6px 12px 6px 0;color:#64748b;white-space:nowrap">${escapeHtml(k)}</td><td style="padding:6px 0">${escapeHtml(v)}</td></tr>`)
    .join("");
  const body = `<h2>${escapeHtml(subject)}</h2><p>${escapeHtml(intro)}</p><table>${table}</table>
    <a class="cta" href="${siteLink("/admin/printer-activity")}">Open Printer activity</a>`;
  const html = htmlWrapper(escapeHtml(subject), body);
  const send = (address) => sendEmail({ to: address, subject, html, type: "printer-alert" });
  await Promise.allSettled(to.map(send));
}

/** After a Printer signs in: log it and email every super admin. Never throws. */
async function onPrinterLogin(req, user) {
  await logPrinterEvent(req, user, { type: "login" });
  try {
    if (!(await getPrinterSettings()).loginEmails) return;
    const { ip, userAgent } = requestInfo(req);
    await emailSuperAdmins(
      `Printer login: ${user.name || user.email}`,
      [
        ["Printer", `${user.name || ""} (${user.email})`],
        ["Time", istTime()],
        ["IP address", ip || "unknown"],
        ["Device", browserName(userAgent)]
      ],
      "A Printer account just signed in to the OnDemand Print queue."
    );
  } catch (err) {
    console.error("[Printer] Login email failed:", err?.message);
  }
}

/** A wrong password for a Printer account: log it; email on every 3rd in a row. Never throws. */
async function onPrinterLoginFailed(req, user) {
  await logPrinterEvent(req, user, { type: "login-failed" });
  try {
    const lastLogin = await PrinterActivity.findOne({ user: user._id, type: "login" }).sort({ at: -1 }).select("at").lean();
    const failures = await PrinterActivity.countDocuments({
      user: user._id,
      type: "login-failed",
      ...(lastLogin ? { at: { $gt: lastLogin.at } } : {})
    });
    if (failures > 0 && failures % FAILED_LOGIN_ALERT_EVERY === 0 && (await getPrinterSettings()).loginEmails) {
      const { ip, userAgent } = requestInfo(req);
      await emailSuperAdmins(
        `Failed Printer logins: ${user.name || user.email}`,
        [
          ["Printer", `${user.name || ""} (${user.email})`],
          ["Wrong passwords in a row", String(failures)],
          ["Last try", istTime()],
          ["IP address", ip || "unknown"],
          ["Device", browserName(userAgent)]
        ],
        "Someone entered the wrong password for a Printer account several times in a row."
      );
    }
  } catch (err) {
    console.error("[Printer] Failed-login email failed:", err?.message);
  }
}

module.exports = {
  PRINTER_ROLE,
  PRINTER_PAGE,
  isPrinter,
  logPrinterEvent,
  signPrintToken,
  verifyPrintToken,
  onPrinterLogin,
  onPrinterLoginFailed,
  istTime,
  browserName,
  emailSuperAdmins,
  checkPrinterDevice,
  deviceKeyHash,
  deviceCode,
  getPrinterSettings,
  savePrinterSettings,
  SWITCHES
};
