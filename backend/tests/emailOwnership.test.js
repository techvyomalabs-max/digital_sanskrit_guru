const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { claimWithGoogle } = require("../utils/emailOwnership");

const hashPassword = async (plain) => `hashed:${plain}`;

describe("claimWithGoogle (Google proves the email)", () => {
  it("clears the password and signs out other sessions on an unverified password account", async () => {
    // Someone signed up with this email and chose a password; the real owner now uses Google
    const user = { password: "attacker-hash", hasLocalPassword: true, tokenVersion: 3, isEmailVerified: false };
    const result = await claimWithGoogle(user, "google-sub-1", { hashPassword });

    assert.equal(result.passwordCleared, true);
    assert.notEqual(user.password, "attacker-hash");
    assert.match(user.password, /^hashed:[a-f0-9]{64}$/);
    assert.equal(user.hasLocalPassword, false);
    assert.equal(user.tokenVersion, 4);
    assert.equal(user.isEmailVerified, true);
    assert.equal(user.googleSub, "google-sub-1");
  });

  it("treats a missing hasLocalPassword (older accounts) as having a password", async () => {
    const user = { password: "old", tokenVersion: 0 };
    const result = await claimWithGoogle(user, "sub", { hashPassword });
    assert.equal(result.passwordCleared, true);
    assert.equal(user.tokenVersion, 1);
  });

  it("leaves a verified account alone apart from linking Google", async () => {
    const user = { password: "own-hash", hasLocalPassword: true, tokenVersion: 2, isEmailVerified: true };
    const result = await claimWithGoogle(user, "sub", { hashPassword });
    assert.deepEqual(result, { linked: true, verified: false, passwordCleared: false });
    assert.equal(user.password, "own-hash");
    assert.equal(user.tokenVersion, 2);
  });

  it("only marks a Google-only account verified (no password to clear, no sign-out)", async () => {
    const user = { password: "random", hasLocalPassword: false, googleSub: "sub", tokenVersion: 1, isEmailVerified: false };
    const result = await claimWithGoogle(user, "sub", { hashPassword });
    assert.deepEqual(result, { linked: false, verified: true, passwordCleared: false });
    assert.equal(user.password, "random");
    assert.equal(user.tokenVersion, 1);
    assert.equal(user.isEmailVerified, true);
  });

  it("never clears an admin's password", async () => {
    const user = { isAdmin: true, password: "admin-hash", hasLocalPassword: true, tokenVersion: 0, googleSub: "sub" };
    const result = await claimWithGoogle(user, "sub", { hashPassword });
    assert.equal(result.passwordCleared, false);
    assert.equal(user.password, "admin-hash");
  });
});
