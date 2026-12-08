// Email verification with a 6-digit code.
//
// Signing up with a password does not prove the person owns the email. After
// registering we email a code; entering it in My Account marks the email
// verified. Until then the person can still sign in and shop (soft
// verification), but the account counts as unverified (see emailOwnership.js).
//
// The code is stored only as a hash, expires after 15 minutes, allows 5 wrong
// tries, and a new code can be sent at most once a minute.

const crypto = require("crypto");
const { sendEmail } = require("./email");

const CODE_TTL_MS = 15 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;

const esc = (s) =>
  String(s || "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));

// Tied to the account, so a code's hash is useless for any other user
const hashCode = (userId, code) =>
  crypto.createHash("sha256").update(`${String(userId)}:${String(code)}`).digest("hex");

// Seconds until another code may be sent (0 = now).
function resendWaitSeconds(user, now = Date.now()) {
  const sentAt = user?.emailVerifySentAt ? new Date(user.emailVerifySentAt).getTime() : 0;
  const wait = sentAt + RESEND_COOLDOWN_MS - now;
  return wait > 0 ? Math.ceil(wait / 1000) : 0;
}

// Puts a new code on the user (caller saves) and returns it.
function issueCode(user, now = Date.now()) {
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
  user.emailVerifyCodeHash = hashCode(user._id, code);
  user.emailVerifyExpires = new Date(now + CODE_TTL_MS);
  user.emailVerifyAttempts = 0;
  user.emailVerifySentAt = new Date(now);
  return code;
}

function clearCode(user) {
  user.emailVerifyCodeHash = null;
  user.emailVerifyExpires = null;
  user.emailVerifyAttempts = 0;
}

// Checks a typed code against the user (loaded with +emailVerifyCodeHash).
// Changes the user (caller saves). Returns { ok, message }.
function checkCode(user, typed, now = Date.now()) {
  const code = String(typed || "").trim();
  if (user.isEmailVerified === true) return { ok: true, already: true };
  if (!/^\d{6}$/.test(code)) {
    return { ok: false, message: "Please enter the 6-digit code from the email." };
  }
  if (!user.emailVerifyCodeHash || !user.emailVerifyExpires || new Date(user.emailVerifyExpires).getTime() <= now) {
    return { ok: false, message: "This code has expired. Please send a new one." };
  }
  if (Number(user.emailVerifyAttempts || 0) >= MAX_ATTEMPTS) {
    return { ok: false, message: "Too many wrong tries. Please send a new code." };
  }
  const expected = Buffer.from(user.emailVerifyCodeHash, "hex");
  const given = Buffer.from(hashCode(user._id, code), "hex");
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) {
    user.emailVerifyAttempts = Number(user.emailVerifyAttempts || 0) + 1;
    const left = MAX_ATTEMPTS - user.emailVerifyAttempts;
    return {
      ok: false,
      message: left > 0
        ? `That code is not right. ${left} ${left === 1 ? "try" : "tries"} left.`
        : "Too many wrong tries. Please send a new code."
    };
  }
  user.isEmailVerified = true;
  clearCode(user);
  return { ok: true };
}

function emailCode({ to, name, code }) {
  return sendEmail({
    to,
    // The code stays out of the subject: subjects are kept in the email log
    subject: "Your Digital Sanskrit Guru verification code",
    type: "email-verification",
    html: `<p>Hello ${esc(name || "there")},</p>
<p>Use this code to verify your email address on Digital Sanskrit Guru:</p>
<p style="margin: 20px 0; font-size: 28px; font-weight: bold; letter-spacing: 6px;">${code}</p>
<p style="font-size: 12px; color: #666;">The code is valid for 15 minutes. If you did not ask for it, you can ignore this email.</p>`
  }).then((result) => {
    // With email switched off (local development) there is no inbox to read
    if (result?.skipped && process.env.NODE_ENV !== "production") {
      console.log(`[EmailVerify] Email is off; code for ${to} is ${code}`);
    }
    return result || {};
  });
}

// True when the email really went out (or email is off outside production).
const wasSent = (result) =>
  Boolean(result && !result.error && (!result.skipped || process.env.NODE_ENV !== "production"));

// Issues a code, saves the doc (a User, or a SignupEmailCode before the account
// exists) and emails the code. Returns sendEmail's result.
async function sendVerificationCode(doc, { to = doc.email, name = doc.name } = {}) {
  const code = issueCode(doc);
  await doc.save();
  return emailCode({ to, name, code });
}

module.exports = {
  CODE_TTL_MS,
  RESEND_COOLDOWN_MS,
  MAX_ATTEMPTS,
  hashCode,
  resendWaitSeconds,
  issueCode,
  clearCode,
  checkCode,
  sendVerificationCode,
  wasSent
};
