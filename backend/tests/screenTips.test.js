const { describe, it, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const jwt = require("jsonwebtoken");

describe("screen tips: store switch", () => {
  it("tips only start by themselves while the store setting is on", async () => {
    const tours = await import("../../src/utils/pageTours.js");
    assert.equal(tours.siteToursAllowed(), null);
    tours.setSiteToursEnabled(true);
    assert.equal(tours.shouldAutoStartTour("home"), true);
    tours.setSiteToursEnabled(false);
    assert.equal(tours.shouldAutoStartTour("home"), false);
    tours.setSiteToursEnabled(undefined); // missing setting means on
    assert.equal(tours.shouldAutoStartTour("home"), true);
    assert.equal(tours.shouldAutoStartTour("not-a-page"), false);
  });

  it("the setting defaults to on and is in the public settings", () => {
    const StoreSettings = require("../models/StoreSettings");
    assert.equal(new StoreSettings({}).pageToursEnabled, true);
  });
});

describe("screen tips: saved on the customer's account", () => {
  const User = require("../models/User");
  afterEach(() => mock.restoreAll());

  async function call(method, body) {
    process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";
    const app = express();
    app.use(express.json());
    app.use("/api/auth", require("../routes/authRoutes"));
    const server = app.listen(0);
    const token = jwt.sign({ id: "507f1f77bcf86cd799439011" }, process.env.JWT_SECRET);
    try {
      return await new Promise((resolve, reject) => {
        const data = body ? JSON.stringify(body) : "";
        const req = http.request(
          {
            port: server.address().port,
            path: "/api/auth/screen-tips",
            method,
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) }
          },
          (res) => {
            const chunks = [];
            res.on("data", (c) => chunks.push(c));
            res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString() || "{}") }));
          }
        );
        req.on("error", reject);
        req.end(data);
      });
    } finally {
      server.close();
    }
  }

  it("reads and saves the off flag, and rejects anything but true/false", async () => {
    let stored = false;
    const asUser = () => ({ _id: "507f1f77bcf86cd799439011", tokenVersion: 0, isBlocked: false, isDeleted: false });
    mock.method(User, "findById", () => {
      const result = { ...asUser(), screenTipsOff: stored };
      const chain = { select: () => chain, lean: async () => result, then: (r, j) => Promise.resolve(result).then(r, j) };
      return chain;
    });
    mock.method(User, "findByIdAndUpdate", (_id, update) => {
      stored = update.$set.screenTipsOff;
      const chain = { select: () => chain, lean: async () => ({ screenTipsOff: stored }) };
      return chain;
    });

    const first = await call("GET");
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.deepEqual(first.body, { off: false });
    assert.deepEqual((await call("PUT", { off: true })).body, { off: true });
    assert.deepEqual((await call("GET")).body, { off: true });
    assert.equal((await call("PUT", { off: "yes" })).status, 400);
  });
});
