const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const rateLimit = require("express-rate-limit");
const crypto = require("crypto");
const axios = require("axios");
const { perWorker } = require("../utils/workerCount");
const User = require("../models/User");
const PhoneOtp = require("../models/PhoneOtp");
const StoreSettings = require("../models/StoreSettings");
const AdminAuditLog = require("../models/AdminAuditLog");
const protect = require("../middleware/authMiddleware");
const admin = require("../middleware/adminMiddleware");
const { requireAdminPage, requireSuperAdmin } = require("../middleware/adminMiddleware");
const { logAdminAction } = require("../utils/adminAudit");
const { sendEmail } = require("../utils/email");
const { sendPasswordResetEmail } = require("../utils/passwordReset");
const { claimWithGoogle } = require("../utils/emailOwnership");
const { sendVerificationCode, checkCode, resendWaitSeconds, wasSent } = require("../utils/emailVerification");
const SignupEmailCode = require("../models/SignupEmailCode");
const { sendWhatsAppOtp } = require("../utils/whatsapp");
const { honeypotMiddleware, turnstileMiddleware } = require("../utils/spamFilter");
const { parseReportRange, idRangeForDates, summarizeSignupRows } = require("../utils/signupReport");
const { sanitizeAttribution } = require("../utils/attribution");
const { LOG_FILE: SECURITY_LOG_FILE, readTail, pageLogs } = require("../utils/securityLog");
const { ACTIVE_WINDOWS_MS, computeUserOverview, userListSort } = require("../utils/userInsights");
const Order = require("../models/Order");

const { PRINTER_ROLE, PRINTER_PAGE, isPrinter, onPrinterLogin, onPrinterLoginFailed, checkPrinterDevice } = require("../utils/printerAccess");
const router = express.Router();

const isWhatsAppOtpRequired = async () => {
  const ws = (await StoreSettings.findOne().select("whatsappSettings").lean())?.whatsappSettings;
  return !!ws && ws.mode === "api" && ws.enableOtpVerification !== false;
};

const consumePhoneVerification = (phone, token) =>
  typeof token === "string" && token
    ? PhoneOtp.findOneAndDelete({ phone, verificationToken: token, verified: true, expiresAt: { $gt: new Date() } })
    : Promise.resolve(null);

const isPhoneTakenByAnotherUser = async (phone, excludeId = null) =>
  Boolean(await User.exists({ phone, isDeleted: { $ne: true }, ...(excludeId ? { _id: { $ne: excludeId } } : {}) }));

// ── Rate limiters ─────────────────────────────────────────────────────────────
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: perWorker(20),        // max 20 login attempts per window per IP
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many attempts. Please try again in 15 minutes." }
});

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: perWorker(10),        // max 10 registrations per IP per hour
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many accounts created. Please try again later." }
});

const passwordResetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: perWorker(5),         // max 5 password reset attempts per IP per hour
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many password reset attempts. Please try again in an hour." }
});

const otpLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: perWorker(6),    // max 6 OTP requests per minute per IP
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many OTP attempts. Please wait a minute before trying again." }
});

// ── Helpers ───────────────────────────────────────────────────────────────────
const getTokenExpiry = (rememberMe) => (rememberMe ? "30d" : "12h");

// A real hash of a random value, used so a login for an unknown email costs the same as a wrong password
const LOGIN_TIMING_HASH = bcrypt.hashSync(require("crypto").randomBytes(16).toString("hex"), 12);

const isValidEmail = (value) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value || "").trim().toLowerCase());

const validatePhoneNumber = (rawPhone, country = "India") => {
  const trimmed = String(rawPhone || "").trim();
  if (!trimmed) {
    return { isValid: false, message: "Phone number is required.", cleanPhone: "" };
  }

  const cleaned = trimmed.replace(/[\s\-()]/g, "");
  const digitsOnly = cleaned.replace(/\D/g, "");

  if (cleaned.startsWith("+")) {
    if (cleaned.startsWith("+91")) {
      const indianDigits = cleaned.slice(3).replace(/\D/g, "");
      if (!/^[6-9]\d{9}$/.test(indianDigits)) {
        return {
          isValid: false,
          message: "Please enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.",
          cleanPhone: indianDigits
        };
      }
      return { isValid: true, message: "", cleanPhone: indianDigits };
    }

    if (!/^\+[1-9]\d{6,14}$/.test(cleaned)) {
      return {
        isValid: false,
        message: "Please enter a valid international phone number with country code (e.g. +1 2025550143).",
        cleanPhone: cleaned
      };
    }
    return { isValid: true, message: "", cleanPhone: cleaned };
  }

  if (digitsOnly.length === 10) {
    if (!/^[6-9]\d{9}$/.test(digitsOnly)) {
      return {
        isValid: false,
        message: "Please enter a valid 10-digit mobile number starting with 6, 7, 8, or 9 (e.g. 9876543210).",
        cleanPhone: digitsOnly
      };
    }
    return { isValid: true, message: "", cleanPhone: digitsOnly };
  }

  if (digitsOnly.length === 12 && digitsOnly.startsWith("91")) {
    const indianDigits = digitsOnly.slice(2);
    if (!/^[6-9]\d{9}$/.test(indianDigits)) {
      return {
        isValid: false,
        message: "Please enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.",
        cleanPhone: indianDigits
      };
    }
    return { isValid: true, message: "", cleanPhone: indianDigits };
  }

  if (digitsOnly.length === 11 && digitsOnly.startsWith("0")) {
    const indianDigits = digitsOnly.slice(1);
    if (!/^[6-9]\d{9}$/.test(indianDigits)) {
      return {
        isValid: false,
        message: "Please enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.",
        cleanPhone: indianDigits
      };
    }
    return { isValid: true, message: "", cleanPhone: indianDigits };
  }

  if (country && country.toLowerCase() !== "india" && digitsOnly.length >= 7 && digitsOnly.length <= 15) {
    return { isValid: true, message: "", cleanPhone: digitsOnly };
  }

  return {
    isValid: false,
    message: "Please enter a valid 10-digit mobile number starting with 6, 7, 8, or 9 (e.g. 9876543210).",
    cleanPhone: digitsOnly
  };
};

const validatePassword = (value) => {
  const password = typeof value === "string" ? value : "";
  if (!password) {
    return { isValid: false, message: "Password is required." };
  }
  if (password.startsWith(" ") || password.endsWith(" ")) {
    return { isValid: false, message: "Password cannot start or end with a space." };
  }
  const trimmed = password.trim();
  if (trimmed.length < 8) {
    return { isValid: false, message: "Password must be at least 8 characters (excluding spaces)." };
  }
  if (password.length > 128) {
    return { isValid: false, message: "Password must be 128 characters or fewer." };
  }
  if (/^\s+$/.test(password)) {
    return { isValid: false, message: "Password cannot consist only of spaces." };
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return { isValid: false, message: "Password must contain at least one letter and one number." };
  }
  return { isValid: true };
};

const normalizeAddress = (item = {}, index = 0) => {
  const normalizedLabel = ["Home", "Work", "Other"].includes(String(item?.label || "").trim())
    ? String(item.label).trim()
    : "Home";

  const latitudeRaw = item?.latitude;
  const longitudeRaw = item?.longitude;
  const latitude =
    latitudeRaw === null || latitudeRaw === undefined || latitudeRaw === "" ? null : Number(latitudeRaw);
  const longitude =
    longitudeRaw === null || longitudeRaw === undefined || longitudeRaw === "" ? null : Number(longitudeRaw);

  return {
    label: normalizedLabel,
    name: String(item?.name || "").trim(),
    phone: String(item?.phone || "").trim(),
    address: String(item?.address || "").trim(),
    landmark: String(item?.landmark || "").trim(),
    city: String(item?.city || "").trim(),
    state: String(item?.state || "").trim(),
    pincode: String(item?.pincode || "").trim(),
    country: String(item?.country || "").trim() || "India",
    latitude: Number.isNaN(latitude) ? null : latitude,
    longitude: Number.isNaN(longitude) ? null : longitude,
    isDefault: Boolean(item?.isDefault && index >= 0)
  };
};

const normalizeAddressList = (rawAddresses = []) => {
  const list = Array.isArray(rawAddresses) ? rawAddresses : [];
  const normalized = list.map((item, index) => normalizeAddress(item, index));

  if (normalized.length > 0 && !normalized.some((item) => item.isDefault)) {
    normalized[0].isDefault = true;
  }

  let defaultSeen = false;
  return normalized.map((item) => {
    if (!item.isDefault) return item;
    if (!defaultSeen) {
      defaultSeen = true;
      return item;
    }
    return { ...item, isDefault: false };
  });
};

// ── WhatsApp OTP Endpoints ───────────────────────────────────────────────────

router.post("/send-whatsapp-otp", otpLimiter, async (req, res) => {
  try {
    const otpRequired = await isWhatsAppOtpRequired();
    if (!otpRequired) {
      return res.status(400).json({
        message: "WhatsApp OTP verification is currently disabled in store settings."
      });
    }

    const rawPhone = String(req.body?.phone || "").trim();
    if (!rawPhone) {
      return res.status(400).json({ message: "Phone number is required." });
    }

    const phoneValidation = validatePhoneNumber(rawPhone);
    if (!phoneValidation.isValid) {
      return res.status(400).json({ message: phoneValidation.message });
    }

    const cleanPhone = phoneValidation.cleanPhone;

    // Check if OTP was requested within last 30s
    const existingOtp = await PhoneOtp.findOne({
      phone: cleanPhone,
      expiresAt: { $gt: new Date() },
      verified: false
    }).sort({ createdAt: -1 });

    if (existingOtp && Date.now() - new Date(existingOtp.createdAt).getTime() < 30 * 1000) {
      return res.status(429).json({
        message: "Please wait 30 seconds before requesting a new OTP."
      });
    }

    // Generate 6-digit OTP
    const otp = crypto.randomInt(100000, 999999).toString();
    const otpHash = await bcrypt.hash(otp, 10);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes

    // Invalidate previous unverified OTPs for this phone
    await PhoneOtp.deleteMany({ phone: cleanPhone, verified: false });

    // Save new OTP record
    await PhoneOtp.create({
      phone: cleanPhone,
      otpHash,
      expiresAt
    });

    // Dispatch via WhatsApp
    const dispatchResult = await sendWhatsAppOtp(cleanPhone, otp);

    if (!dispatchResult?.success) {
      // Don't leave an OTP the user never received; let them retry cleanly.
      await PhoneOtp.deleteMany({ phone: cleanPhone, verified: false });
      return res.status(502).json({
        message: "We couldn't send the OTP on WhatsApp right now. Please try again in a few minutes."
      });
    }

    return res.json({
      success: true,
      message: `OTP sent to your WhatsApp (+${cleanPhone.replace(/^\+/, "")}) successfully.`,
      phone: cleanPhone,
      devMode: Boolean(dispatchResult?.devMode),
      note: dispatchResult?.note || ""
    });
  } catch (error) {
    console.error("[Auth] Send WhatsApp OTP error:", error);
    return res.status(500).json({ message: "Failed to send WhatsApp OTP. Please try again." });
  }
});

router.post("/verify-whatsapp-otp", otpLimiter, async (req, res) => {
  try {
    const rawPhone = String(req.body?.phone || "").trim();
    const otp = String(req.body?.otp || "").trim();

    if (!rawPhone || !otp) {
      return res.status(400).json({ message: "Phone number and OTP code are required." });
    }

    const phoneValidation = validatePhoneNumber(rawPhone);
    if (!phoneValidation.isValid) {
      return res.status(400).json({ message: phoneValidation.message });
    }

    const cleanPhone = phoneValidation.cleanPhone;

    const record = await PhoneOtp.findOne({
      phone: cleanPhone,
      verified: false,
      expiresAt: { $gt: new Date() }
    }).sort({ createdAt: -1 });

    if (!record) {
      return res.status(400).json({
        message: "OTP expired or not found. Please request a new verification code."
      });
    }

    if (record.attempts >= 5) {
      await PhoneOtp.deleteOne({ _id: record._id });
      return res.status(400).json({
        message: "Too many incorrect attempts. Please request a new OTP code."
      });
    }

    const isMatch = await bcrypt.compare(otp, record.otpHash);
    if (!isMatch) {
      record.attempts = (record.attempts || 0) + 1;
      await record.save();
      const remaining = Math.max(0, 5 - record.attempts);
      return res.status(400).json({
        message: `Incorrect OTP. ${remaining} ${remaining === 1 ? "attempt" : "attempts"} remaining.`
      });
    }

    // Generate phone verification token
    const verificationToken = crypto.randomBytes(24).toString("hex");
    record.verified = true;
    record.verificationToken = verificationToken;
    record.expiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 mins
    await record.save();

    return res.json({
      success: true,
      message: "Phone number verified successfully!",
      phone: cleanPhone,
      phoneVerificationToken: verificationToken
    });
  } catch (error) {
    console.error("[Auth] Verify WhatsApp OTP error:", error);
    return res.status(500).json({ message: "Failed to verify OTP. Please try again." });
  }
});

router.get("/register", (_req, res) => {
  res.status(405).json({ message: "Use POST /api/auth/register with name, email, and password." });
});

router.post("/register", registerLimiter, honeypotMiddleware, turnstileMiddleware, async (req, res) => {
  try {
    const name = String(req.body?.name || "").trim();
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    const phone = String(req.body?.phone || "").trim();
    const { rememberMe } = req.body;

    if (!name || name.length < 2) {
      return res.status(400).json({ message: "Name must be at least 2 characters." });
    }
    if (name.length > 80) {
      return res.status(400).json({ message: "Name must be 80 characters or fewer." });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ message: "Please enter a valid email address." });
    }
    let cleanPhone = "";
    if (phone) {
      const phoneValidation = validatePhoneNumber(phone);
      if (!phoneValidation.isValid) {
        return res.status(400).json({ message: phoneValidation.message });
      }
      cleanPhone = phoneValidation.cleanPhone;

      if (await isPhoneTakenByAnotherUser(cleanPhone)) {
        return res.status(400).json({ message: "This phone number is already linked to another account." });
      }

      const otpRequired = await isWhatsAppOtpRequired();
      if (otpRequired) {
        if (!req.body?.phoneVerificationToken) {
          return res.status(400).json({ message: "Please verify your phone number via WhatsApp OTP before registering." });
        }
        const consumed = await consumePhoneVerification(cleanPhone, req.body.phoneVerificationToken);
        if (!consumed) {
          return res.status(400).json({ message: "WhatsApp verification token expired or invalid. Please verify phone number again." });
        }
      }
    }
    const passwordValidation = validatePassword(password);
    if (!passwordValidation.isValid) {
      return res.status(400).json({ message: passwordValidation.message });
    }

    const userExists = await User.findOne({ email });
    if (userExists) {
      return res.status(400).json({ message: "An account with this email already exists." });
    }

    let acquisition = null;
    try {
      if (req.body?.attribution) {
        acquisition = sanitizeAttribution(req.body.attribution);
      }
    } catch {
      // Swallowed - analytics must never block registration
    }

    const hashedPassword = await bcrypt.hash(password, 12);
    const userData = {
      name,
      email,
      password: hashedPassword,
      phone: cleanPhone || phone
    };
    if (acquisition) {
      userData.acquisition = acquisition;
    }
    // The email must have been confirmed with the 6-digit code on this page.
    // The token is used up here, so it can't create a second account.
    const rawEmailToken = String(req.body?.emailVerificationToken || "").trim();
    const emailProof = /^[a-f0-9]{64}$/i.test(rawEmailToken)
      ? await SignupEmailCode.findOneAndDelete({
          email,
          isEmailVerified: true,
          tokenHash: crypto.createHash("sha256").update(rawEmailToken).digest("hex"),
          expiresAt: { $gt: new Date() }
        })
      : null;
    if (!emailProof) {
      return res.status(400).json({
        code: "EMAIL_NOT_VERIFIED",
        message: "Please verify your email with the 6-digit code before creating your account."
      });
    }

    userData.isEmailVerified = true;
    const user = await User.create(userData);

    const token = jwt.sign(
      { id: user._id, tokenVersion: Number(user.tokenVersion || 0) },
      process.env.JWT_SECRET,
      { expiresIn: getTokenExpiry(rememberMe === true) }
    );

    const adminLevel = Number(user.adminLevel || 1);
    res.status(201).json({
      _id: user._id,
      name: user.name,
      email: user.email,
      phone: user.phone || "",
      isAdmin: user.isAdmin,
      adminLevel,
      adminRole: user.adminRole || (adminLevel === 1 ? "Super Admin" : "Page Level Sub-Admin"),
      allowedPages: adminLevel === 1 ? ALL_ADMIN_PAGES : (Array.isArray(user.allowedPages) && user.allowedPages.length > 0 ? user.allowedPages : ["dashboard"]),
      isEmailVerified: true,
      token
    });
  } catch (err) {
    console.error("[Auth] Register error:", err.message);
    res.status(500).json({ message: "Registration failed. Please try again." });
  }
});

router.get("/login", (_req, res) => {
  res.status(405).json({ message: "Use POST /api/auth/login with email and password." });
});

router.post("/login", authLimiter, honeypotMiddleware, turnstileMiddleware, async (req, res) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    const { rememberMe } = req.body;

    if (!isValidEmail(email)) {
      return res.status(400).json({ message: "Please enter a valid email address." });
    }
    if (!password) {
      return res.status(400).json({ message: "Password is required." });
    }

    const user = await User.findOne({ email });

    // Check the password first (against a stand-in hash when there is no account, so both
    // cases take the same time). Only someone who knows the password learns that an
    // account is deleted or blocked; everyone else gets the same "Invalid email or password".
    const passwordMatches = await bcrypt.compare(password, user?.password || LOGIN_TIMING_HASH).catch(() => false);
    if (!user || !passwordMatches) {
      // Print-shop accounts: logged, and super admins are emailed after repeated failures
      if (user && isPrinter(user)) await onPrinterLoginFailed(req, user);
      return res.status(401).json({ message: "Invalid email or password." });
    }

    if (user.isDeleted) {
      return res.status(401).json({ message: "This account has been deleted or deactivated." });
    }

    if (user.isBlocked) {
      return res.status(401).json({ message: "This account is blocked. Please contact support." });
    }

    // Print-shop accounts only work from a computer a super admin has approved
    if (isPrinter(user)) {
      const gate = await checkPrinterDevice(req, user, { onLogin: true });
      if (!gate.ok) return res.status(gate.status).json({ code: gate.code, message: gate.message });
    }

    User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } }).catch((err) => {
      console.error("[Auth] Failed to update lastLoginAt on login:", err?.message);
    });

    const token = jwt.sign(
      { id: user._id, tokenVersion: Number(user.tokenVersion || 0) },
      process.env.JWT_SECRET,
      { expiresIn: getTokenExpiry(rememberMe === true) }
    );
    const adminLevel = Number(user.adminLevel || 1);
    const allowedPages = adminLevel === 1
      ? ALL_ADMIN_PAGES
      : (Array.isArray(user.allowedPages) && user.allowedPages.length > 0 ? user.allowedPages : ["dashboard"]);

    // Print-shop accounts: every login is logged and emailed to the super admins
    if (isPrinter(user)) await onPrinterLogin(req, user);

    return res.json({
      _id: user._id,
      name: user.name,
      email: user.email,
      phone: user.phone || "",
      isAdmin: user.isAdmin,
      adminLevel,
      adminRole: user.adminRole || (adminLevel === 1 ? "Super Admin" : "Page Level Sub-Admin"),
      allowedPages,
      isEmailVerified: user.isEmailVerified === true,
      token
    });
  } catch (err) {
    console.error("[Auth] Login error:", err.message);
    res.status(500).json({ message: "Login failed. Please try again." });
  }
});

const ALL_ADMIN_PAGES = [
  "dashboard",
  "users",
  "admin-access",
  "orders",
  "products",
  "add-products",
  "coupons",
  "marketing",
  "theme",
  "settings",
  "security-logs"
];

function sanitizeAllowedPages(inputPages = [], isSuperAdmin = false) {
  if (isSuperAdmin) return ALL_ADMIN_PAGES;
  if (!Array.isArray(inputPages)) return [];

  const filtered = inputPages
    .map((p) => String(p || "").trim().toLowerCase())
    .filter((p) => ALL_ADMIN_PAGES.includes(p));

  return [...new Set(filtered)];
}

router.put("/make-admin", protect, admin, admin.requireSuperAdmin, async (req, res) => {
  try {
    const email = (req.body.email || "").trim().toLowerCase();
    const requestedLevel = Number(req.body.adminLevel || 1);
    const adminLevel = [1, 2].includes(requestedLevel) ? requestedLevel : 1;
    const requestedRole = String(req.body.adminRole || (adminLevel === 1 ? "Super Admin" : "Custom Sub-Admin")).trim();
    // A Printer (print shop) is always level 2 with only the Print queue
    const printerRole = adminLevel === 2 && requestedRole === PRINTER_ROLE;
    const allowedPages = printerRole ? [PRINTER_PAGE] : sanitizeAllowedPages(req.body.allowedPages, adminLevel === 1);

    if (!email) {
      return res.status(400).json({ message: "Email is required" });
    }

    const user = await User.findOne({ email });
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const actor = await User.findById(req.user).select("name email").lean();
    if (actor?.email && actor.email.toLowerCase() === user.email.toLowerCase() && adminLevel === 2) {
      return res.status(400).json({
        message: "You cannot demote your own Super Admin account to Level 2 Sub-Admin."
      });
    }

    user.isAdmin = true;
    user.adminLevel = adminLevel;
    user.adminRole = adminLevel === 1 ? "Super Admin" : requestedRole;
    user.allowedPages = allowedPages;
    user.adminGrantedAt = new Date();
    user.adminGrantedByName = String(actor?.name || "").trim();
    user.adminGrantedByEmail = String(actor?.email || "").trim().toLowerCase();
    await user.save();

    await logAdminAction({
      req,
      actorName: actor?.name,
      actorEmail: actor?.email,
      action: "admin-access-granted",
      entityType: "user",
      entityId: String(user._id || ""),
      entityLabel: user.email,
      summary: `Granted Level ${adminLevel} (${user.adminRole}) access to ${user.email}`,
      details: {
        targetUserName: String(user.name || "").trim(),
        targetUserEmail: user.email,
        adminLevel,
        assignedRole: user.adminRole,
        allowedPages
      }
    });

    res.json({
      message: `${user.email} is now a Level ${adminLevel} Admin (${user.adminRole})`,
      adminLevel,
      adminRole: user.adminRole,
      allowedPages
    });
  } catch (err) {
    console.error("[Auth] Make-admin error:", err.message);
    res.status(500).json({ message: err?.message || "Failed to update admin status." });
  }
});

router.put("/update-admin-role", protect, admin, admin.requireSuperAdmin, async (req, res) => {
  try {
    const userId = String(req.body.userId || "").trim();
    const actionType = String(req.body.action || "updateRole").trim(); // "updateRole" or "revokeAdmin"
    const requestedLevel = Number(req.body.adminLevel || 1);
    const adminLevel = [1, 2].includes(requestedLevel) ? requestedLevel : 1;
    const requestedRole = String(req.body.adminRole || (adminLevel === 1 ? "Super Admin" : "Custom Sub-Admin")).trim();
    // A Printer (print shop) is always level 2 with only the Print queue
    const printerRole = adminLevel === 2 && requestedRole === PRINTER_ROLE;
    const allowedPages = printerRole ? [PRINTER_PAGE] : sanitizeAllowedPages(req.body.allowedPages, adminLevel === 1);

    if (!userId) {
      return res.status(400).json({ message: "User ID is required." });
    }

    const targetUser = await User.findById(userId);
    if (!targetUser) {
      return res.status(404).json({ message: "User not found." });
    }

    const actor = await User.findById(req.user).select("name email").lean();

    if (actionType === "revokeAdmin") {
      if (String(targetUser._id) === String(req.user)) {
        return res.status(400).json({ message: "You cannot revoke your own Super Admin access." });
      }

      targetUser.isAdmin = false;
      await targetUser.save();

      await logAdminAction({
        req,
        actorName: actor?.name,
        actorEmail: actor?.email,
        action: "admin-access-revoked",
        entityType: "user",
        entityId: String(targetUser._id),
        entityLabel: targetUser.email,
        summary: `Revoked admin access for ${targetUser.email}`,
        details: { targetUserEmail: targetUser.email }
      });

      return res.json({ message: `Revoked admin access for ${targetUser.email}` });
    }

    // Changing to or from Printer signs the account out everywhere, so its access changes at once
    if ((targetUser.adminRole === PRINTER_ROLE) !== printerRole) targetUser.tokenVersion = Number(targetUser.tokenVersion || 0) + 1;
    targetUser.isAdmin = true;
    targetUser.adminLevel = adminLevel;
    targetUser.adminRole = adminLevel === 1 ? "Super Admin" : requestedRole;
    targetUser.allowedPages = allowedPages;
    await targetUser.save();

    await logAdminAction({
      req,
      actorName: actor?.name,
      actorEmail: actor?.email,
      action: "admin-role-updated",
      entityType: "user",
      entityId: String(targetUser._id),
      entityLabel: targetUser.email,
      summary: `Updated Level ${adminLevel} permissions for ${targetUser.email}`,
      details: { targetUserEmail: targetUser.email, adminLevel, newRole: targetUser.adminRole, allowedPages }
    });

    res.json({
      message: `Updated Level ${adminLevel} access for ${targetUser.email}`,
      adminLevel,
      adminRole: targetUser.adminRole,
      allowedPages
    });
  } catch (err) {
    console.error("[Auth] Update-admin-role error:", err.message);
    res.status(500).json({ message: err?.message || "Failed to update admin role." });
  }
});

router.post("/activity", protect, async (req, res) => {
  try {
    const raw = Number(req.body?.timeSpentSec || 0);
    const safeTimeSpentSec = Number.isNaN(raw) ? 0 : Math.max(0, Math.min(600, raw));

    // One atomic update: two open tabs sending at the same moment both get counted.
    const result = await User.updateOne(
      { _id: req.user },
      { $set: { lastActiveAt: new Date() }, $inc: { totalTimeSpentSec: Math.round(safeTimeSpentSec) } }
    );
    if (!result.matchedCount) {
      return res.status(404).json({ message: "User not found" });
    }

    res.json({ ok: true });
  } catch (err) {
    console.error("[Auth] Activity error:", err.message);
    res.status(500).json({ message: "Failed to record activity." });
  }
});

router.get("/admin/audit-logs", protect, admin, requireAdminPage("users"), async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.max(1, Math.min(100, Number(req.query.limit || 10)));
    const skip = (page - 1) * limit;

    const total = await AdminAuditLog.countDocuments();
    const logs = await AdminAuditLog.find()
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    const recentAdminActions = logs.map((entry) => ({
      _id: String(entry?._id || ""),
      actorUser: entry?.actorUser ? String(entry.actorUser) : "",
      actorName: String(entry?.actorName || "").trim() || "Admin",
      actorEmail: String(entry?.actorEmail || "").trim().toLowerCase(),
      action: String(entry?.action || "").trim(),
      entityType: String(entry?.entityType || "").trim(),
      entityId: String(entry?.entityId || "").trim(),
      entityLabel: String(entry?.entityLabel || "").trim(),
      summary: String(entry?.summary || "").trim(),
      details: entry?.details && typeof entry.details === "object" ? entry.details : {},
      createdAt: entry?.createdAt || null
    }));

    res.json({
      recentAdminActions,
      total,
      hasMore: skip + logs.length < total
    });
  } catch (err) {
    console.error("[Auth] Audit logs pagination error:", err.message);
    res.status(500).json({ message: "Failed to load audit logs." });
  }
});

router.get("/admin/security-logs", protect, admin, requireSuperAdmin, async (req, res) => {
  try {
    // Reads only the newest part of the log, without blocking the server, and sends one page.
    const { lines, truncated } = await readTail(SECURITY_LOG_FILE);
    const result = pageLogs(lines, {
      page: req.query.page,
      limit: req.query.limit,
      search: req.query.search,
      threat: req.query.threat
    });
    res.json({ ...result, truncated });
  } catch (err) {
    console.error("[Auth] Security logs fetch error:", err.message);
    res.status(500).json({ message: "Failed to load security logs." });
  }
});

router.get("/admin/users-metrics", protect, admin, requireAdminPage("users"), async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limitQuery = req.query.limit;
    const isPaginated = limitQuery !== "all";
    const limit = isPaginated ? Math.max(1, Math.min(100, parseInt(limitQuery, 10) || 25)) : 10000;
    const search = String(req.query.search || "").trim();
    const statusFilter = String(req.query.status || "All").trim();

    const now = Date.now();
    const activeWindowMs = 5 * 60 * 1000;
    const activeThresholdDate = new Date(now - activeWindowMs);

    // 1. Overall Metrics across ALL users in database
    const [totalUsers, activeUsersCount, timeAgg] = await Promise.all([
      User.countDocuments({ isDeleted: { $ne: true } }),
      User.countDocuments({ isDeleted: { $ne: true }, lastActiveAt: { $gte: activeThresholdDate } }),
      User.aggregate([
        { $match: { isDeleted: { $ne: true } } },
        { $group: { _id: null, totalSec: { $sum: "$totalTimeSpentSec" } } }
      ])
    ]);

    const totalTimeSpentSec = timeAgg.length > 0 ? (timeAgg[0].totalSec || 0) : 0;

    // 2. Build filter query for user listing
    const escapeRegex = (str) => String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const query = { isDeleted: { $ne: true } };
    const conditions = [];

    if (search) {
      const safeSearch = escapeRegex(search);
      conditions.push({
        $or: [
          { name: { $regex: safeSearch, $options: "i" } },
          { email: { $regex: safeSearch, $options: "i" } }
        ]
      });
    }

    if (statusFilter === "Online") {
      query.lastActiveAt = { $gte: activeThresholdDate };
    } else if (statusFilter === "Offline") {
      conditions.push({
        $or: [
          { lastActiveAt: { $lt: activeThresholdDate } },
          { lastActiveAt: { $exists: false } },
          { lastActiveAt: null }
        ]
      });
    } else if (statusFilter === "Admin") {
      query.isAdmin = true;
    } else if (statusFilter === "Customer") {
      query.isAdmin = { $ne: true };
    }

    if (conditions.length > 0) {
      query.$and = conditions;
    }

    const skip = (page - 1) * limit;

    const [rawUsers, totalMatching] = await Promise.all([
      User.find(query)
        .select("name email isAdmin adminLevel adminRole allowedPages lastActiveAt totalTimeSpentSec acquisition.source acquisition.campaign")
        .sort(userListSort(String(req.query.sort || "")))
        .skip(skip)
        .limit(limit)
        .lean(),
      User.countDocuments(query)
    ]);

    // Paid orders and net spend (after refunds, in INR) for just the users on this page.
    const orderStats = new Map();
    if (rawUsers.length) {
      const grouped = await Order.aggregate([
        { $match: { user: { $in: rawUsers.map((u) => u._id) }, paymentStatus: "Paid" } },
        {
          $group: {
            _id: "$user",
            orders: { $sum: 1 },
            spentInr: {
              $sum: {
                $subtract: [
                  { $ifNull: ["$totalInInr", { $ifNull: ["$total", 0] }] },
                  { $ifNull: ["$refundedAmountInInr", 0] }
                ]
              }
            }
          }
        }
      ]);
      for (const row of grouped) orderStats.set(String(row._id), row);
    }

    const mappedUsers = rawUsers.map((user) => {
      const lastActiveTs = user?.lastActiveAt ? new Date(user.lastActiveAt).getTime() : NaN;
      const isActive = !Number.isNaN(lastActiveTs) && now - lastActiveTs <= activeWindowMs;
      const adminLevel = Number(user?.adminLevel || 1);
      return {
        _id: String(user?._id || ""),
        name: user?.name || "User",
        email: user?.email || "",
        isAdmin: Boolean(user?.isAdmin),
        adminLevel,
        adminRole: user?.adminRole || (adminLevel === 1 ? "Super Admin" : "Page Level Sub-Admin"),
        allowedPages: Array.isArray(user?.allowedPages) && user.allowedPages.length > 0 ? user.allowedPages : ["dashboard"],
        lastActiveAt: user?.lastActiveAt || null,
        totalTimeSpentSec: Math.max(0, Number(user?.totalTimeSpentSec || 0)),
        isActive,
        source: user?.acquisition?.source || "",
        campaign: user?.acquisition?.campaign || "",
        joinedAt: user?._id?.getTimestamp ? user._id.getTimestamp() : null,
        orders: orderStats.get(String(user?._id))?.orders || 0,
        spentInr: Math.max(0, Math.round((orderStats.get(String(user?._id))?.spentInr || 0) * 100) / 100)
      };
    });

    const adminUsersRaw = await User.find({ isAdmin: true, isDeleted: { $ne: true } })
      .select("name email isAdmin adminLevel adminRole allowedPages adminGrantedAt adminGrantedByName adminGrantedByEmail lastActiveAt")
      .sort({ adminGrantedAt: -1, createdAt: -1 })
      .lean();

    const admins = adminUsersRaw.map((user) => {
      const lastActiveTs = user?.lastActiveAt ? new Date(user.lastActiveAt).getTime() : NaN;
      const adminLevel = Number(user?.adminLevel || 1);
      return {
        _id: String(user?._id || ""),
        name: user?.name || "Admin",
        email: user?.email || "",
        adminLevel,
        adminRole: user?.adminRole || (adminLevel === 1 ? "Super Admin" : "Page Level Sub-Admin"),
        allowedPages: Array.isArray(user?.allowedPages) && user.allowedPages.length > 0 ? user.allowedPages : ALL_ADMIN_PAGES,
        isActive: !Number.isNaN(lastActiveTs) && now - lastActiveTs <= activeWindowMs,
        lastActiveAt: user?.lastActiveAt || null,
        adminGrantedAt: user?.adminGrantedAt || null,
        adminGrantedByName: String(user?.adminGrantedByName || "").trim(),
        adminGrantedByEmail: String(user?.adminGrantedByEmail || "").trim().toLowerCase()
      };
    });

    res.json({
      totalUsers,
      activeUsers: activeUsersCount,
      totalTimeSpentSec,
      users: mappedUsers,
      pagination: {
        page,
        limit,
        total: totalMatching,
        totalPages: Math.ceil(totalMatching / limit)
      },
      admins,
      recentAdminActions: []
    });
  } catch (err) {
    console.error("[Auth] Users-metrics error:", err.message);
    res.status(500).json({ message: "Failed to load user metrics." });
  }
});

router.get("/admin/users-overview", protect, admin, requireAdminPage("users"), async (req, res) => {
  try {
    const range = parseReportRange(req.query.from, req.query.to);
    if (range.error) {
      return res.status(400).json({ success: false, message: range.error });
    }
    const { startDate, endDate } = range;
    const length = endDate.getTime() - startDate.getTime();
    const previousStart = new Date(startDate.getTime() - length - 1);
    const previousEnd = new Date(startDate.getTime() - 1);

    const customer = { isAdmin: { $ne: true }, isDeleted: { $ne: true } };
    const now = Date.now();
    const activeSince = (ms) => User.countDocuments({ ...customer, lastActiveAt: { $gte: new Date(now - ms) } });

    const [customers, onlineNow, active24h, active7d, active30d, timeAgg, periodSignups, previousSignups] =
      await Promise.all([
        User.countDocuments(customer),
        activeSince(ACTIVE_WINDOWS_MS.onlineNow),
        activeSince(ACTIVE_WINDOWS_MS.active24h),
        activeSince(ACTIVE_WINDOWS_MS.active7d),
        activeSince(ACTIVE_WINDOWS_MS.active30d),
        User.aggregate([
          { $match: customer },
          {
            $group: {
              _id: null,
              totalSec: { $sum: { $ifNull: ["$totalTimeSpentSec", 0] } },
              engaged: { $sum: { $cond: [{ $gt: ["$totalTimeSpentSec", 0] }, 1, 0] } }
            }
          }
        ]),
        User.find({ ...customer, _id: idRangeForDates(startDate, endDate) }).select("_id").lean(),
        User.countDocuments({ ...customer, _id: idRangeForDates(previousStart, previousEnd) })
      ]);

    const signupIds = periodSignups.map((u) => u._id);
    const buyers = signupIds.length
      ? await Order.distinct("user", { user: { $in: signupIds }, paymentStatus: "Paid" })
      : [];

    const overview = computeUserOverview({
      counts: {
        customers,
        onlineNow,
        active24h,
        active7d,
        active30d,
        engagedCustomers: timeAgg[0]?.engaged || 0,
        totalTimeSec: timeAgg[0]?.totalSec || 0
      },
      signupDates: signupIds.map((id) => id.getTimestamp()),
      previousSignups,
      newBuyers: buyers.length,
      startDate,
      endDate
    });

    res.json({ success: true, ...overview });
  } catch (err) {
    console.error("[Auth] Admin users overview error:", err.message);
    res.status(500).json({ success: false, message: "Failed to load the user overview." });
  }
});

router.get("/admin/signups-by-source", protect, admin, requireAdminPage("users"), async (req, res) => {
  try {
    const rangeResult = parseReportRange(req.query.from, req.query.to);
    if (rangeResult.error) {
      return res.status(400).json({ success: false, message: rangeResult.error });
    }

    const { from, to, startDate, endDate } = rangeResult;
    const idRange = idRangeForDates(startDate, endDate);

    const userMatch = {
      _id: idRange,
      isAdmin: { $ne: true },
      isDeleted: { $ne: true }
    };

    const groupedData = await User.aggregate([
      { $match: userMatch },
      {
        $lookup: {
          from: "orders",
          let: { userId: "$_id" },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ["$user", "$$userId"] },
                    { $eq: ["$paymentStatus", "Paid"] },
                    { $ne: ["$status", "Cancelled"] },
                    { $ne: ["$refundStatus", "Refunded"] }
                  ]
                }
              }
            },
            {
              $project: {
                revenue: {
                  $cond: {
                    if: {
                      $and: [
                        { $ne: [{ $type: "$totalInInr" }, "missing"] },
                        { $ne: ["$totalInInr", null] }
                      ]
                    },
                    then: "$totalInInr",
                    else: {
                      $cond: {
                        if: {
                          $in: [
                            { $toUpper: { $ifNull: ["$currencyDisplay.currency", "INR"] } },
                            ["INR", ""]
                          ]
                        },
                        then: { $ifNull: ["$total", 0] },
                        else: 0
                      }
                    }
                  }
                }
              }
            }
          ],
          as: "validOrders"
        }
      },
      {
        $project: {
          source: { $ifNull: ["$acquisition.source", ""] },
          medium: { $ifNull: ["$acquisition.medium", ""] },
          campaign: { $ifNull: ["$acquisition.campaign", ""] },
          isBuyer: {
            $cond: [{ $gt: [{ $size: "$validOrders" }, 0] }, 1, 0]
          },
          userRevenue: {
            $sum: "$validOrders.revenue"
          }
        }
      },
      {
        $group: {
          _id: {
            source: "$source",
            medium: "$medium",
            campaign: "$campaign"
          },
          signups: { $sum: 1 },
          buyers: { $sum: "$isBuyer" },
          revenueInInr: { $sum: "$userRevenue" }
        }
      }
    ]);

    const totalSignups = groupedData.reduce((acc, g) => acc + (g.signups || 0), 0);
    const trackedSignups = groupedData
      .filter((g) => g._id?.source && String(g._id.source).trim() !== "" && String(g._id.source).trim() !== "Not tracked")
      .reduce((acc, g) => acc + (g.signups || 0), 0);

    const rows = summarizeSignupRows(groupedData, totalSignups);

    res.json({
      from,
      to,
      totalSignups,
      trackedSignups,
      rows
    });
  } catch (err) {
    console.error("[Auth] Admin signups by source error:", err.message);
    res.status(500).json({ success: false, message: "Failed to generate signups by source report." });
  }
});

router.get("/me", protect, async (req, res) => {
  try {
    const user = await User.findById(req.user).select("_id name email phone isAdmin adminLevel adminRole allowedPages addresses hasLocalPassword googleSub isEmailVerified");
    if (!user) return res.status(404).json({ message: "User not found" });
    const adminLevel = Number(user.adminLevel || 1);
    res.json({
      _id: user._id,
      name: user.name,
      email: user.email,
      phone: user.phone || "",
      hasLocalPassword: user.hasLocalPassword !== false,
      googleLinked: Boolean(user.googleSub),
      isEmailVerified: user.isEmailVerified === true,
      isAdmin: Boolean(user.isAdmin),
      adminLevel,
      adminRole: user.adminRole || (adminLevel === 1 ? "Super Admin" : "Page Level Sub-Admin"),
      allowedPages: Array.isArray(user.allowedPages) && user.allowedPages.length > 0 ? user.allowedPages : ALL_ADMIN_PAGES,
      addresses: normalizeAddressList(user.addresses || [])
    });
  } catch (err) {
    console.error("[Auth] /me error:", err.message);
    res.status(500).json({ message: "Failed to load account." });
  }
});

// Screen tips: whether this customer has turned them off (shared across their devices)
router.get("/screen-tips", protect, async (req, res) => {
  try {
    const user = await User.findById(req.user).select("screenTipsOff").lean();
    if (!user) return res.status(404).json({ message: "User not found" });
    res.json({ off: user.screenTipsOff === true });
  } catch (err) {
    console.error("[Auth] screen-tips read error:", err.message);
    res.status(500).json({ message: "Could not load screen tips setting." });
  }
});

router.put("/screen-tips", protect, async (req, res) => {
  if (typeof req.body?.off !== "boolean") {
    return res.status(400).json({ message: "off must be true or false" });
  }
  try {
    const user = await User.findByIdAndUpdate(req.user, { $set: { screenTipsOff: req.body.off } }, { new: true })
      .select("screenTipsOff")
      .lean();
    if (!user) return res.status(404).json({ message: "User not found" });
    res.json({ off: user.screenTipsOff === true });
  } catch (err) {
    console.error("[Auth] screen-tips save error:", err.message);
    res.status(500).json({ message: "Could not save screen tips setting." });
  }
});

router.get("/addresses", protect, async (req, res) => {
  try {
    const user = await User.findById(req.user).select("addresses");
    if (!user) return res.status(404).json({ message: "User not found" });
    res.json({ addresses: normalizeAddressList(user.addresses || []) });
  } catch (err) {
    console.error("[Auth] Addresses error:", err.message);
    res.status(500).json({ message: "Failed to load addresses." });
  }
});

router.put("/addresses", protect, async (req, res) => {
  try {
    const user = await User.findById(req.user).select("addresses");
    if (!user) return res.status(404).json({ message: "User not found" });
    const normalized = normalizeAddressList(req.body?.addresses || []);
    user.addresses = normalized.slice(0, 20);
    await user.save();
    res.json({ addresses: normalizeAddressList(user.addresses || []) });
  } catch (err) {
    console.error("[Auth] Update addresses error:", err.message);
    res.status(500).json({ message: "Failed to update addresses." });
  }
});

// ── Password Reset Flow ──────────────────────────────────────────────────────
router.post("/forgot-password", passwordResetLimiter, honeypotMiddleware, turnstileMiddleware, async (req, res) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    if (!isValidEmail(email)) {
      return res.status(400).json({ message: "Please enter a valid email address." });
    }

    const user = await User.findOne({ email });
    if (user) {
      await sendPasswordResetEmail(user);
    }

    // Always return success to prevent account enumeration
    res.json({ message: "If that email is registered, a password reset link has been sent." });
  } catch (err) {
    console.error("[Auth] Forgot password error:", err.message);
    res.status(500).json({ message: "Failed to request password reset. Please try again." });
  }
});

router.post("/reset-password", passwordResetLimiter, honeypotMiddleware, turnstileMiddleware, async (req, res) => {
  try {
    const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";

    if (!token || !/^[a-f0-9]{64}$/i.test(token)) {
      return res.status(400).json({ message: "Password reset token is invalid or has expired." });
    }
    const passwordValidation = validatePassword(password);
    if (!passwordValidation.isValid) {
      return res.status(400).json({ message: passwordValidation.message });
    }

    const hashedToken = crypto.createHash("sha256").update(token).digest("hex");
    const user = await User.findOne({
      resetPasswordToken: hashedToken,
      resetPasswordExpires: { $gt: Date.now() }
    });

    if (!user) {
      return res.status(400).json({ message: "Password reset token is invalid or has expired." });
    }

    const hashedPassword = await bcrypt.hash(password, 12);
    user.password = hashedPassword;
    user.hasLocalPassword = true;
    user.resetPasswordToken = null;
    user.resetPasswordExpires = null;
    user.isEmailVerified = true; // the link reached this inbox, so the email is theirs
    user.tokenVersion = Number(user.tokenVersion || 0) + 1; // Invalidate previous active sessions
    await user.save();

    res.json({ message: "Your password has been successfully updated. You can now log in." });
  } catch (err) {
    console.error("[Auth] Reset password error:", err.message);
    res.status(500).json({ message: "Failed to reset password. Please try again." });
  }
});

// Emails the signed-in user a link to set a password (Google sign-in accounts).
// Accounts linked to Google before hasLocalPassword existed are stored as true
// even when the person never chose a password, so any Google-linked account may
// use the link. It goes to the account's own email, like Forgot password does.
router.post("/set-password-link", protect, passwordResetLimiter, async (req, res) => {
  try {
    const user = await User.findById(req.user);
    if (!user) {
      return res.status(404).json({ message: "User not found." });
    }
    if (user.hasLocalPassword !== false && !user.googleSub) {
      return res.status(400).json({ message: "Your account already has a password. Use the form to change it." });
    }
    await sendPasswordResetEmail(user);
    res.json({ message: `We've emailed a link to ${user.email}. It is valid for 1 hour.` });
  } catch (err) {
    console.error("[Auth] Set password link error:", err.message);
    res.status(500).json({ message: "Failed to send the link. Please try again." });
  }
});

// Update user profile details
router.put("/profile", protect, async (req, res) => {
  try {
    const user = await User.findById(req.user);
    if (!user) {
      return res.status(404).json({ message: "User not found." });
    }

    const name = String(req.body.name || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const phone = req.body.phone !== undefined ? String(req.body.phone || "").trim() : undefined;
    const password = req.body.password;

    if (name) {
      if (name.length < 2) {
        return res.status(400).json({ message: "Name must be at least 2 characters." });
      }
      user.name = name;
    }

    let phoneTokenToConsume = null;
    if (phone !== undefined) {
      if (phone) {
        const phoneValidation = validatePhoneNumber(phone);
        if (!phoneValidation.isValid) {
          return res.status(400).json({ message: phoneValidation.message });
        }
        const cleanPhone = phoneValidation.cleanPhone;
        if (cleanPhone !== user.phone && (await isPhoneTakenByAnotherUser(cleanPhone, user._id))) {
          return res.status(400).json({ message: "This phone number is already linked to another account." });
        }
        const otpRequired = await isWhatsAppOtpRequired();
        if (otpRequired && cleanPhone !== user.phone) {
          if (!req.body?.phoneVerificationToken) {
            return res.status(400).json({ message: "Please verify your new phone number via WhatsApp OTP." });
          }
          const otpRecord = await PhoneOtp.findOne({
            phone: cleanPhone,
            verificationToken: req.body.phoneVerificationToken,
            verified: true,
            expiresAt: { $gt: new Date() }
          });
          if (!otpRecord) {
            return res.status(400).json({ message: "WhatsApp verification token expired or invalid. Please verify phone number again." });
          }
          // Used up once the rest of the update is valid (below), so it can't be reused
          phoneTokenToConsume = { phone: cleanPhone, token: req.body.phoneVerificationToken };
        }
        user.phone = cleanPhone;
      } else {
        user.phone = "";
      }
    }

    if (email && email !== String(user.email).toLowerCase()) {
      return res.status(400).json({ message: "Email address cannot be changed." });
    }

    if (password) {
      // Google sign-in accounts have no password to confirm, so a logged-in session
      // alone must not be enough to add one; they set it through an emailed link.
      if (user.hasLocalPassword === false) {
        return res.status(403).json({
          message: "This account signs in with Google. Use \"Set a password\" to get a secure link by email."
        });
      }
      const currentPassword = req.body.currentPassword;
      if (!currentPassword) {
        return res.status(400).json({ message: "Current password is required to set a new password." });
      }
      const isMatch = await bcrypt.compare(currentPassword, user.password);
      if (!isMatch) {
        return res.status(400).json({ message: "Current password is incorrect." });
      }
      const passwordValidation = validatePassword(password);
      if (!passwordValidation.isValid) {
        return res.status(400).json({ message: passwordValidation.message });
      }
      user.password = await bcrypt.hash(password, 12);
      user.hasLocalPassword = true;
      user.tokenVersion = Number(user.tokenVersion || 0) + 1;
    }

    if (phoneTokenToConsume) {
      const consumed = await consumePhoneVerification(phoneTokenToConsume.phone, phoneTokenToConsume.token);
      if (!consumed) {
        return res.status(400).json({ message: "WhatsApp verification token expired or invalid. Please verify phone number again." });
      }
    }

    await user.save();

    const token = jwt.sign(
      { id: user._id, tokenVersion: Number(user.tokenVersion || 0) },
      process.env.JWT_SECRET,
      { expiresIn: "12h" }
    );

    res.json({
      success: true,
      _id: user._id,
      name: user.name,
      email: user.email,
      phone: user.phone || "",
      isAdmin: Boolean(user.isAdmin),
      token,
      message: "Profile details updated successfully."
    });
  } catch (err) {
    console.error("[Auth] Profile update error:", err.message);
    res.status(500).json({ message: "Failed to update profile details. Please try again." });
  }
});

// ── Email verification (6-digit code) ─────────────────────────────────────────
const emailCodeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: perWorker(20),
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many attempts. Please wait a few minutes and try again." }
});

const SIGNUP_MAX_SENDS = 5; // per email, per hour

// POST /api/auth/register/email-code - email a code from the Create Account page
router.post("/register/email-code", emailCodeLimiter, honeypotMiddleware, async (req, res) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    if (!isValidEmail(email)) {
      return res.status(400).json({ message: "Please enter a valid email address." });
    }
    if (await User.exists({ email })) {
      return res.status(400).json({ message: "An account with this email already exists. Please log in instead." });
    }

    let doc = await SignupEmailCode.findOne({ email });
    if (doc) {
      const wait = resendWaitSeconds(doc);
      if (wait > 0) {
        return res.status(429).json({ retryAfter: wait, message: `Please wait ${wait} seconds before asking for a new code.` });
      }
      if (Number(doc.sendCount || 0) >= SIGNUP_MAX_SENDS) {
        return res.status(429).json({ message: "Too many codes for this email. Please try again in an hour." });
      }
    } else {
      doc = new SignupEmailCode({ email });
    }
    doc.sendCount = Number(doc.sendCount || 0) + 1;
    doc.isEmailVerified = false;
    doc.tokenHash = null;
    doc.expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    const sent = await sendVerificationCode(doc, { name: req.body?.name });
    if (!wasSent(sent)) {
      return res.status(503).json({ message: "We couldn't send the email right now. Please try again in a few minutes." });
    }
    res.json({ message: `We've emailed a 6-digit code to ${email}. It is valid for 15 minutes.` });
  } catch (err) {
    console.error("[Auth] Signup email code error:", err.message);
    res.status(500).json({ message: "Couldn't send the code. Please try again." });
  }
});

// POST /api/auth/register/email-code/verify - check the code; returns a one-time
// token for POST /api/auth/register
router.post("/register/email-code/verify", emailCodeLimiter, async (req, res) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const doc = isValidEmail(email) ? await SignupEmailCode.findOne({ email }) : null;
    // A code that was already used to get a token can't be entered again
    if (!doc || doc.isEmailVerified) {
      return res.status(400).json({ message: "Please ask for a new code." });
    }
    const result = checkCode(doc, req.body?.code);
    if (!result.ok) {
      await doc.save();
      return res.status(400).json({ message: result.message });
    }
    const raw = crypto.randomBytes(32).toString("hex");
    doc.tokenHash = crypto.createHash("sha256").update(raw).digest("hex");
    doc.expiresAt = new Date(Date.now() + 30 * 60 * 1000); // time to finish the form
    await doc.save();
    res.json({ emailVerificationToken: raw, message: "Email verified." });
  } catch (err) {
    console.error("[Auth] Signup email verify error:", err.message);
    res.status(500).json({ message: "Couldn't check the code. Please try again." });
  }
});

// POST /api/auth/email-verification/send - email a new code to the signed-in user
router.post("/email-verification/send", protect, emailCodeLimiter, async (req, res) => {
  try {
    const user = await User.findById(req.user);
    if (!user) return res.status(404).json({ message: "User not found." });
    if (user.isEmailVerified === true) {
      return res.json({ alreadyVerified: true, message: "Your email is already verified." });
    }
    const wait = resendWaitSeconds(user);
    if (wait > 0) {
      return res.status(429).json({ retryAfter: wait, message: `Please wait ${wait} seconds before asking for a new code.` });
    }
    const sent = await sendVerificationCode(user);
    if (!wasSent(sent)) {
      return res.status(503).json({ message: "We couldn't send the email right now. Please try again in a few minutes." });
    }
    res.json({ message: `We've emailed a 6-digit code to ${user.email}. It is valid for 15 minutes.` });
  } catch (err) {
    console.error("[Auth] Send verification code error:", err.message);
    res.status(500).json({ message: "Couldn't send the code. Please try again." });
  }
});

// POST /api/auth/email-verification/verify - check the code and mark the email verified
router.post("/email-verification/verify", protect, emailCodeLimiter, async (req, res) => {
  try {
    const user = await User.findById(req.user).select("+emailVerifyCodeHash");
    if (!user) return res.status(404).json({ message: "User not found." });
    const result = checkCode(user, req.body?.code);
    if (!result.already) await user.save();
    if (!result.ok) return res.status(400).json({ message: result.message });
    res.json({ isEmailVerified: true, message: "Thank you, your email is verified." });
  } catch (err) {
    console.error("[Auth] Verify email code error:", err.message);
    res.status(500).json({ message: "Couldn't check the code. Please try again." });
  }
});

// ── Google Sign-In ───────────────────────────────────────────────────────────
router.post("/google", async (req, res) => {
  try {
    const { idToken, rememberMe } = req.body;
    if (!idToken) {
      return res.status(400).json({ message: "Google ID Token is required." });
    }

    let email = "";
    let name = "";
    let googleSub = "";

    // Check for dev/testing simulation token (only in non-production)
    if (process.env.NODE_ENV !== "production" && idToken.startsWith("mock-google-token-")) {
      email = "mock.google.user@example.com";
      name = "Demo Google User";
      googleSub = "mock-google-sub";
    } else {
      const expectedClientId = String(process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || "").trim();
      if (process.env.NODE_ENV === "production" && !expectedClientId) {
        return res.status(503).json({ message: "Google sign-in is not configured." });
      }

      const tokenInfoUrl = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`;
      const googleRes = await axios.get(tokenInfoUrl, { timeout: 5000 });

      const payload = googleRes.data;
      if (!payload || !payload.email) {
        return res.status(400).json({ message: "Invalid Google token payload." });
      }

      if (expectedClientId && payload.aud !== expectedClientId) {
        return res.status(401).json({ message: "Google token audience mismatch." });
      }

      if (payload.iss && !["accounts.google.com", "https://accounts.google.com"].includes(payload.iss)) {
        return res.status(401).json({ message: "Google token issuer mismatch." });
      }

      if (payload.exp && Number(payload.exp) * 1000 <= Date.now()) {
        return res.status(401).json({ message: "Google token expired." });
      }

      if (payload.email_verified === false || payload.email_verified === "false") {
        return res.status(401).json({ message: "Google account email is not verified." });
      }

      email = String(payload.email).trim().toLowerCase();
      name = String(payload.name || payload.given_name || "Google User").trim();
      googleSub = String(payload.sub || "").trim();
    }

    if (!isValidEmail(email)) {
      return res.status(400).json({ message: "Invalid email from Google account." });
    }

    let user = await User.findOne({ email });
    let isNewUser = false;
    let passwordCleared = false;
    if (user) {
      if (user.isDeleted || user.isBlocked) {
        return res.status(403).json({ message: "This account is deactivated or blocked." });
      }
      if (user.googleSub && googleSub && user.googleSub !== googleSub) {
        return res.status(401).json({ message: "Google account does not match this user." });
      }
      if (!user.googleSub && googleSub && user.isAdmin) {
        return res.status(403).json({ message: "Admin accounts must sign in with email and password." });
      }
      // Google has proved this email. If the account was never verified, anyone
      // could have created it, so clear its password and sign out other sessions.
      const claim = await claimWithGoogle(user, googleSub, {
        hashPassword: (plain) => bcrypt.hash(plain, 12)
      });
      passwordCleared = claim.passwordCleared;
      if (claim.linked || claim.verified) {
        await user.save();
      }
      if (passwordCleared) {
        console.warn(`[Auth] Google sign-in verified ${user._id}; its password was cleared and other sessions signed out.`);
      }
    } else {
      isNewUser = true;
      let acquisition = null;
      try {
        if (req.body?.attribution) {
          acquisition = sanitizeAttribution(req.body.attribution);
        }
      } catch {
        // Swallowed - analytics must never block Google sign-in
      }

      const randomPassword = crypto.randomBytes(32).toString("hex");
      const hashedPassword = await bcrypt.hash(randomPassword, 12);
      const newUserData = {
        name,
        email,
        password: hashedPassword,
        googleSub: googleSub || undefined,
        hasLocalPassword: false,
        isEmailVerified: true
      };
      if (acquisition) {
        newUserData.acquisition = acquisition;
      }
      user = await User.create(newUserData);
    }

    User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } }).catch((err) => {
      console.error("[Auth] Failed to update lastLoginAt on Google login:", err?.message);
    });

    const token = jwt.sign(
      { id: user._id, tokenVersion: Number(user.tokenVersion || 0) },
      process.env.JWT_SECRET,
      { expiresIn: getTokenExpiry(rememberMe === true) }
    );

    res.json({
      _id: user._id,
      name: user.name,
      email: user.email,
      phone: user.phone || "",
      isAdmin: Boolean(user.isAdmin),
      token,
      isNewUser,
      passwordCleared,
      isEmailVerified: true
    });
  } catch (err) {
    console.error("[Auth] Google sign-in validation error:", err?.response?.data || err.message);
    res.status(401).json({ message: "Google verification failed. Please try again." });
  }
});

// DELETE /api/auth/admin/users/:id - Soft delete user (ADMIN)
router.delete("/admin/users/:id", protect, admin, admin.requireSuperAdmin, async (req, res) => {
  try {
    const userToSoftDelete = await User.findById(req.params.id);
    if (!userToSoftDelete) {
      return res.status(404).json({ message: "User not found." });
    }
    if (String(userToSoftDelete._id) === String(req.user)) {
      return res.status(400).json({ message: "You cannot delete your own account." });
    }

    const actor = await User.findById(req.user).select("name email").lean();
    userToSoftDelete.isDeleted = true;
    userToSoftDelete.deletedAt = new Date();
    userToSoftDelete.deletedBy = {
      name: actor?.name || "Admin",
      email: actor?.email || ""
    };
    await userToSoftDelete.save();

    await logAdminAction({
      req,
      actorName: actor?.name,
      actorEmail: actor?.email,
      action: "user-soft-deleted",
      entityType: "user",
      entityId: String(userToSoftDelete._id),
      entityLabel: userToSoftDelete.email,
      summary: `Soft-deleted user ${userToSoftDelete.email}`,
      details: { email: userToSoftDelete.email }
    });

    res.json({ message: `Soft-deleted user ${userToSoftDelete.email}` });
  } catch (err) {
    res.status(500).json({ message: "Failed to soft delete user", error: err.message });
  }
});

// POST /api/auth/admin/users/:id/restore - Restore soft-deleted user (ADMIN)
router.post("/admin/users/:id/restore", protect, admin, admin.requireSuperAdmin, async (req, res) => {
  try {
    const userToRestore = await User.findById(req.params.id);
    if (!userToRestore) {
      return res.status(404).json({ message: "User not found." });
    }

    const actor = await User.findById(req.user).select("name email").lean();
    userToRestore.isDeleted = false;
    userToRestore.deletedAt = null;
    userToRestore.deletedBy = { name: "", email: "" };
    await userToRestore.save();

    await logAdminAction({
      req,
      actorName: actor?.name,
      actorEmail: actor?.email,
      action: "user-restored",
      entityType: "user",
      entityId: String(userToRestore._id),
      entityLabel: userToRestore.email,
      summary: `Restored user ${userToRestore.email}`,
      details: { email: userToRestore.email }
    });

    res.json({ message: `Restored user ${userToRestore.email}` });
  } catch (err) {
    res.status(500).json({ message: "Failed to restore user", error: err.message });
  }
});

// DELETE /api/auth/admin/users/:id/purge - Permanently delete user (ADMIN)
router.delete("/admin/users/:id/purge", protect, admin, admin.requireSuperAdmin, async (req, res) => {
  try {
    const userToPurge = await User.findById(req.params.id);
    if (!userToPurge) {
      return res.status(404).json({ message: "User not found." });
    }
    if (String(userToPurge._id) === String(req.user)) {
      return res.status(400).json({ message: "You cannot purge your own account." });
    }

    const email = userToPurge.email;
    const actor = await User.findById(req.user).select("name email").lean();
    await userToPurge.deleteOne();

    await logAdminAction({
      req,
      actorName: actor?.name,
      actorEmail: actor?.email,
      action: "user-permanently-deleted",
      entityType: "user",
      entityId: String(req.params.id),
      entityLabel: email,
      summary: `Permanently deleted user ${email}`,
      details: { email }
    });

    res.json({ message: `User ${email} permanently deleted.` });
  } catch (err) {
    res.status(500).json({ message: "Failed to purge user", error: err.message });
  }
});

module.exports = router;
