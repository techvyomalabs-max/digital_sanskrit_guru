const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  CODE_TTL_MS,
  MAX_ATTEMPTS,
  hashCode,
  resendWaitSeconds,
  issueCode,
  checkCode
} = require("../utils/emailVerification");

const NOW = Date.parse("2026-12-08T10:00:00Z");
const newUser = () => ({ _id: "user_1", isEmailVerified: false });

describe("email verification code", () => {
  it("issues a 6-digit code and stores only its hash", () => {
    const user = newUser();
    const code = issueCode(user, NOW);
    assert.match(code, /^\d{6}$/);
    assert.notEqual(user.emailVerifyCodeHash, code);
    assert.equal(user.emailVerifyCodeHash, hashCode("user_1", code));
    assert.equal(user.emailVerifyExpires.getTime(), NOW + CODE_TTL_MS);
    assert.equal(user.emailVerifyAttempts, 0);
  });

  it("verifies the right code and clears it", () => {
    const user = newUser();
    const code = issueCode(user, NOW);
    const result = checkCode(user, ` ${code} `, NOW + 1000);
    assert.equal(result.ok, true);
    assert.equal(user.isEmailVerified, true);
    assert.equal(user.emailVerifyCodeHash, null);
  });

  it("a code issued for one account does not verify another", () => {
    const a = newUser();
    const code = issueCode(a, NOW);
    const b = { _id: "user_2", isEmailVerified: false, emailVerifyCodeHash: a.emailVerifyCodeHash, emailVerifyExpires: a.emailVerifyExpires, emailVerifyAttempts: 0 };
    assert.equal(checkCode(b, code, NOW).ok, false);
  });

  it("counts wrong codes and locks after the limit, even for the right code", () => {
    const user = newUser();
    const code = issueCode(user, NOW);
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 1; i < MAX_ATTEMPTS; i += 1) {
      const r = checkCode(user, wrong, NOW);
      assert.equal(r.ok, false);
      assert.match(r.message, /tr(y|ies) left/);
    }
    assert.match(checkCode(user, wrong, NOW).message, /Too many wrong tries/);
    const after = checkCode(user, code, NOW);
    assert.equal(after.ok, false);
    assert.equal(user.isEmailVerified, false);
  });

  it("rejects an expired code", () => {
    const user = newUser();
    const code = issueCode(user, NOW);
    const r = checkCode(user, code, NOW + CODE_TTL_MS + 1);
    assert.equal(r.ok, false);
    assert.match(r.message, /expired/);
  });

  it("rejects input that is not 6 digits without using up a try", () => {
    const user = newUser();
    issueCode(user, NOW);
    assert.equal(checkCode(user, "12ab", NOW).ok, false);
    assert.equal(user.emailVerifyAttempts, 0);
  });

  it("makes people wait a minute between codes", () => {
    const user = newUser();
    issueCode(user, NOW);
    assert.equal(resendWaitSeconds(user, NOW + 10 * 1000), 50);
    assert.equal(resendWaitSeconds(user, NOW + 61 * 1000), 0);
    assert.equal(resendWaitSeconds(newUser(), NOW), 0);
  });
});
