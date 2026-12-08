// Email ownership.
//
// Signing up with a password does not prove the person owns the email, so a
// new account starts with isEmailVerified = false. Only something that reaches
// the real inbox (a password-reset link) or a Google sign-in for that address
// proves it.
//
// The risk this closes: someone signs up with another person's email and
// chooses a password. When the real owner later signs in with Google, they
// land in that same account, and the first person could still sign in with
// the password they chose. So the first time Google proves an unverified
// account, any password on it is replaced and every other session is signed
// out. The real owner can set a password again with "Forgot password".

const crypto = require("crypto");

// Changes the user document in place (the caller saves it). Returns what
// happened so the route can tell the person their password was cleared.
async function claimWithGoogle(user, googleSub, { hashPassword } = {}) {
  const result = { linked: false, verified: false, passwordCleared: false };
  if (!user) return result;

  if (googleSub && !user.googleSub) {
    user.googleSub = googleSub;
    result.linked = true;
  }

  if (user.isEmailVerified === true) return result;

  // Admin accounts are made by the admin script (already verified) and can't
  // be linked to Google, so never clear an admin's password here.
  if (!user.isAdmin && user.hasLocalPassword !== false) {
    const random = crypto.randomBytes(32).toString("hex");
    user.password = hashPassword ? await hashPassword(random) : random;
    user.hasLocalPassword = false;
    user.tokenVersion = Number(user.tokenVersion || 0) + 1;
    result.passwordCleared = true;
  }

  user.isEmailVerified = true;
  user.emailVerifyCodeHash = null; // any emailed code is no longer needed
  user.emailVerifyExpires = null;
  result.verified = true;
  return result;
}

module.exports = { claimWithGoogle };
