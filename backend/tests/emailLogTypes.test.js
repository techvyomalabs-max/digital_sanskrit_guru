// Every email type the code sends must be allowed by the EmailLog model, or the
// log write fails and the send is reported as failed (this broke the sign-up
// code email in v1.0.1).
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const EmailLog = require("../models/EmailLog");

const allowed = new Set(EmailLog.schema.path("type").enumValues);

function jsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return ["node_modules", "tests"].includes(e.name) ? [] : jsFiles(p);
    return e.name.endsWith(".js") ? [p] : [];
  });
}

describe("EmailLog types", () => {
  it("allows every type passed to sendEmail in the backend", () => {
    const root = path.join(__dirname, "..");
    const used = new Map();
    for (const file of jsFiles(root)) {
      const src = fs.readFileSync(file, "utf8");
      if (!src.includes("sendEmail")) continue;
      for (const m of src.matchAll(/\btype:\s*"([a-z][a-z-]*)"/g)) {
        // Only types that sit inside a sendEmail({ ... }) call
        const before = src.slice(Math.max(0, m.index - 1500), m.index);
        const call = before.lastIndexOf("sendEmail(");
        if (call === -1 || before.slice(call).includes("});")) continue;
        used.set(m[1], path.relative(root, file));
      }
    }
    assert.ok(used.has("email-verification"), "the scan should find the verification email");
    const missing = [...used].filter(([t]) => !allowed.has(t));
    assert.deepEqual(missing, [], `EmailLog.type enum is missing: ${missing.map(([t, f]) => `${t} (${f})`).join(", ")}`);
  });
});
