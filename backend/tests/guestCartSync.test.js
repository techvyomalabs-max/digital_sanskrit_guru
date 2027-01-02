const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../../src/utils/guestCartSync.js");

const fakeStorage = () => {
  const data = new Map();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key)
  };
};

const httpError = (status, message = "") => Object.assign(new Error(message), { response: { status, data: { message } } });
const limit = (line, quantity) => Math.min(5, quantity);

// Account cart that adds like POST /api/cart. fail[id]: what to throw; lost[id]: add, then lose the answer
const fakeServer = (start = {}, { fail = {}, lost = {} } = {}) => {
  const cart = { ...start };
  const calls = [];
  const items = () => Object.entries(cart).map(([id, quantity]) => ({ id, quantity }));
  return {
    cart,
    calls,
    fail,
    lost,
    api: {
      getCart: async () => items(),
      add: async (id, qty) => {
        calls.push(id);
        if (fail[id]) throw fail[id];
        cart[id] = limit(null, (cart[id] || 0) + qty);
        if (lost[id]) throw new Error("Network Error");
        return items();
      },
      setQuantity: async (id, qty) => {
        cart[id] = qty;
        return items();
      }
    }
  };
};

const setup = async (guest, server, owner = "u1", storage = fakeStorage()) => {
  const lib = await load();
  let guestItems = guest;
  const rejected = [];
  const waits = [];
  const run = async (extra = {}) => {
    lib.claimGuestItems({ storage, guestItems, clearGuestCart: () => (guestItems = []), owner });
    return lib.syncClaimedItems({
      storage,
      api: server.api,
      limitQuantity: limit,
      isActive: () => true,
      onRejected: (entry, message) => rejected.push([entry.id, message]),
      wait: async (ms) => waits.push(ms),
      ...extra
    });
  };
  const pending = () => lib.parsePending(storage.getItem(lib.GUEST_CART_SYNC_KEY)).items;
  return { lib, storage, rejected, waits, run, pending, guest: () => guestItems };
};

test("guest cart sync: adds each item once, on top of what the account has", async () => {
  const server = fakeServer({ a: 1, z: 2 });
  const s = await setup([{ id: "a", quantity: 2 }, { id: "b", quantity: 1 }], server);
  const result = await s.run();
  assert.equal(result.added, 2);
  assert.deepEqual(result.waiting, []);
  assert.deepEqual(s.guest(), []);
  await s.run();
  assert.deepEqual(server.cart, { a: 3, b: 1, z: 2 });
  assert.deepEqual(server.calls, ["a", "b"]);
});

test("guest cart sync: a refused item is reported and dropped, the others are added", async () => {
  const server = fakeServer({}, { fail: { b: httpError(404, "Product not found") } });
  const s = await setup([{ id: "a" }, { id: "b" }, { id: "c" }], server);
  const result = await s.run();
  assert.equal(result.added, 2);
  assert.deepEqual(server.cart, { a: 1, c: 1 });
  assert.deepEqual(s.rejected, [["b", "Product not found"]]);
  assert.deepEqual(s.pending(), []);
});

test("guest cart sync: added but the answer was lost, so it isn't sent again", async () => {
  const server = fakeServer({ a: 1 }, { lost: { a: true } });
  const s = await setup([{ id: "a" }], server);
  const result = await s.run();
  assert.equal(result.added, 1);
  assert.deepEqual(result.waiting, []);
  await s.run();
  assert.deepEqual(server.cart, { a: 2 });
  assert.deepEqual(server.calls, ["a"]);
});

test("guest cart sync: never arrived, so it is sent again at the next load after the wait", async () => {
  const server = fakeServer({ a: 1 }, { fail: { a: new Error("Network Error") } });
  const s = await setup([{ id: "a", quantity: 2 }], server);
  const first = await s.run();
  assert.equal(first.waiting.length, 1);
  assert.deepEqual(s.waits, []);
  server.fail.a = null;
  const second = await s.run();
  assert.equal(second.added, 1);
  assert.equal(s.waits.length, 1);
  assert.ok(s.waits[0] > 4000 && s.waits[0] <= 5000);
  assert.deepEqual(server.cart, { a: 3 });
  assert.deepEqual(s.pending(), []);
});

test("guest cart sync: the cut-off request arrives during the wait, or just before the resend", async () => {
  const server = fakeServer({}, { fail: { a: new Error("Network Error") } });
  const s = await setup([{ id: "a" }], server);
  await s.run();
  server.fail.a = null;
  await s.run({ wait: async () => (server.cart.a = 1) });
  assert.deepEqual(server.cart, { a: 1 });
  assert.deepEqual(server.calls, ["a"]);

  const late = fakeServer({}, { fail: { a: new Error("Network Error") } });
  const t = await setup([{ id: "a" }], late);
  await t.run();
  late.fail.a = null;
  const add = late.api.add;
  late.api.add = async (id, qty) => {
    late.cart.a = 1;
    return add(id, qty);
  };
  await t.run();
  assert.deepEqual(late.cart, { a: 1 });
});

test("guest cart sync: signed-out session keeps the items and stops; server errors give up after 3", async () => {
  const server = fakeServer({}, { fail: { a: httpError(401) } });
  const s = await setup([{ id: "a" }, { id: "b" }], server);
  const result = await s.run();
  assert.deepEqual(result.waiting.map((entry) => [entry.id, entry.sentAt]), [["a", undefined], ["b", undefined]]);
  assert.deepEqual(server.calls, ["a"]);

  const broken = fakeServer({}, { fail: { a: httpError(500, "boom") } });
  const t = await setup([{ id: "a" }], broken);
  await t.run();
  await t.run();
  assert.equal(t.rejected.length, 0);
  await t.run();
  assert.deepEqual(t.rejected, [["a", ""]]);
  assert.deepEqual(t.pending(), []);
});

test("guest cart sync: cleared by logout while sending stays cleared", async () => {
  const server = fakeServer({}, { fail: { a: new Error("Network Error") } });
  const s = await setup([{ id: "a" }, { id: "b" }], server);
  let active = true;
  const add = server.api.add;
  server.api.add = async (id, qty) => {
    s.storage.removeItem(s.lib.GUEST_CART_SYNC_KEY);
    active = false;
    return add(id, qty);
  };
  await s.run({ isActive: () => active });
  assert.deepEqual(server.calls, ["a"]);
  assert.equal(s.storage.getItem(s.lib.GUEST_CART_SYNC_KEY), null);
});

test("guest cart sync: another account's leftovers are dropped; other tabs see only new claims", async () => {
  const { claimGuestItems, newlyClaimedIds, GUEST_CART_SYNC_KEY } = await load();
  const storage = fakeStorage();
  const clearGuestCart = () => {};
  claimGuestItems({ storage, guestItems: [{ id: "a" }], clearGuestCart, owner: "u1", now: 1 });
  const first = storage.getItem(GUEST_CART_SYNC_KEY);
  claimGuestItems({ storage, guestItems: [{ id: "b" }], clearGuestCart, owner: "u1", now: 2 });
  const second = storage.getItem(GUEST_CART_SYNC_KEY);
  assert.deepEqual([...newlyClaimedIds(null, first)], ["a"]);
  assert.deepEqual([...newlyClaimedIds(first, second)], ["b"]);
  assert.deepEqual([...newlyClaimedIds(second, null)], []);
  const items = claimGuestItems({ storage, guestItems: [{ id: "c" }], clearGuestCart, owner: "u2", now: 3 });
  assert.deepEqual(items.map((entry) => entry.id), ["c"]);
});
