// Create Account: the email is confirmed with a 6-digit code before the account
// exists. Runs the real routes with the database calls stubbed out.
process.env.TURNSTILE_ENABLED = "false";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";

const { describe, it, before, after, mock } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const User = require("../models/User");
const EmailLog = require("../models/EmailLog");
const SignupEmailCode = require("../models/SignupEmailCode");
const StoreSettings = require("../models/StoreSettings");
const authRoutes = require("../routes/authRoutes");

describe("sign-up email code", () => {
  let server;
  let base;
  let doc = null; // the stored SignupEmailCode
  let created = null; // the User.create payload
  let sentCode = "";

  before(async () => {
    mock.method(EmailLog, "create", async () => ({}));
    const noSettings = { select: () => noSettings, lean: async () => null, then: (r) => r(null) };
    mock.method(StoreSettings, "findOne", () => noSettings);
    mock.method(User, "exists", async () => null);
    mock.method(User, "findOne", async () => null);
    mock.method(User, "create", async (data) => {
      created = data;
      return { _id: "507f1f77bcf86cd799439011", tokenVersion: 0, ...data };
    });
    mock.method(SignupEmailCode, "findOne", async () => doc);
    mock.method(SignupEmailCode.prototype, "save", async function save() {
      doc = this;
      return this;
    });
    mock.method(SignupEmailCode, "findOneAndDelete", async (q) => {
      const ok = doc && q.email === doc.email && q.isEmailVerified === doc.isEmailVerified &&
        q.tokenHash === doc.tokenHash && doc.expiresAt > q.expiresAt.$gt;
      if (!ok) return null;
      const used = doc;
      doc = null;
      return used;
    });
    // Email is off in tests, so the code is logged instead of sent
    const realLog = console.log;
    mock.method(console, "log", (...args) => {
      const m = String(args[0] || "").match(/code for .* is (\d{6})/);
      if (m) sentCode = m[1];
      else realLog(...args);
    });

    const app = express();
    app.use(express.json());
    app.use("/api/auth", authRoutes);
    await new Promise((resolve) => {
      server = app.listen(0, resolve);
    });
    base = `http://127.0.0.1:${server.address().port}/api/auth`;
  });

  after(() => {
    server.close();
    mock.restoreAll();
  });

  const post = async (path, body) => {
    const res = await fetch(base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    return { status: res.status, body: await res.json() };
  };
  const form = (extra = {}) => ({
    name: "Asha Rao",
    email: "Asha@Example.com",
    password: "secret123",
    phone: "+91 9876543210",
    ...extra
  });

  it("refuses to create an account without a verified email", async () => {
    const r = await post("/register", form());
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "EMAIL_NOT_VERIFIED");
    assert.equal(created, null);
  });

  it("sends a code, rejects a wrong one, then gives a token for the right one", async () => {
    const sent = await post("/register/email-code", { email: "Asha@Example.com", name: "Asha" });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.match(sentCode, /^\d{6}$/);
    assert.equal(doc.email, "asha@example.com");

    const again = await post("/register/email-code", { email: "asha@example.com" });
    assert.equal(again.status, 429);

    const wrong = sentCode === "000000" ? "111111" : "000000";
    const bad = await post("/register/email-code/verify", { email: "asha@example.com", code: wrong });
    assert.equal(bad.status, 400);

    const good = await post("/register/email-code/verify", { email: "asha@example.com", code: sentCode });
    assert.equal(good.status, 200);
    assert.match(good.body.emailVerificationToken, /^[a-f0-9]{64}$/);

    // The same code can't be used again for another token
    const reuse = await post("/register/email-code/verify", { email: "asha@example.com", code: sentCode });
    assert.equal(reuse.status, 400);

    // A token for this email doesn't work for a different email
    const other = await post("/register", form({ email: "someone.else@example.com", emailVerificationToken: good.body.emailVerificationToken }));
    assert.equal(other.status, 400);
    assert.equal(created, null);

    const reg = await post("/register", form({ emailVerificationToken: good.body.emailVerificationToken }));
    assert.equal(reg.status, 201, JSON.stringify(reg.body));
    assert.equal(reg.body.isEmailVerified, true);
    assert.equal(created.isEmailVerified, true);

    // The token is used up
    created = null;
    const twice = await post("/register", form({ emailVerificationToken: good.body.emailVerificationToken }));
    assert.equal(twice.status, 400);
    assert.equal(created, null);
  });

  it("won't send a code for an email that already has an account", async () => {
    User.exists.mock.mockImplementation(async () => ({ _id: "x" }));
    const r = await post("/register/email-code", { email: "taken@example.com" });
    assert.equal(r.status, 400);
    assert.match(r.body.message, /already exists/);
  });
});
