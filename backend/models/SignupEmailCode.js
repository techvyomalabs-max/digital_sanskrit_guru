const mongoose = require("mongoose");

// A 6-digit code sent from the Create Account page, before the account exists.
// The field names match User's, so utils/emailVerification.js works on both.
// After the right code is entered, `tokenHash` holds a one-time token that
// POST /api/auth/register must present; the document is deleted when used.
const signupEmailCodeSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    emailVerifyCodeHash: { type: String, default: null },
    emailVerifyExpires: { type: Date, default: null },
    emailVerifyAttempts: { type: Number, default: 0 },
    emailVerifySentAt: { type: Date, default: null },
    isEmailVerified: { type: Boolean, default: false },
    sendCount: { type: Number, default: 0 },
    tokenHash: { type: String, default: null },
    // Removed by MongoDB an hour after the last code (or 30 minutes after verifying)
    expiresAt: { type: Date, required: true, index: { expires: 0 } }
  },
  { timestamps: true }
);

module.exports = mongoose.model("SignupEmailCode", signupEmailCodeSchema);
