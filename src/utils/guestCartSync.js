// Moves a guest's cart into the account cart after login, adding each item at most once.
//
// POST /api/cart adds to the quantity, so sending an item twice doubles it. Each item is
// therefore moved out of the guest cart into a small "being added" list (kept in
// localStorage, so it survives a reload) before anything is sent, together with the quantity
// the account cart had just before. If the answer never arrives, comparing the account cart
// with that quantity tells whether the item was added.
export const GUEST_CART_SYNC_KEY = "guestCartSync";

// A request cut off by a reload may still be on its way: wait this long after it was sent
// before deciding that it never arrived
export const RESEND_AFTER_MS = 5000;
// Server errors in a row before giving up on an item
const MAX_SERVER_ERRORS = 3;

const idOf = (item) => String(item?.id || item?._id || "").trim();

const quantityIn = (cart, id) => {
  const line = (Array.isArray(cart) ? cart : []).find((item) => idOf(item) === id);
  return line ? Math.max(1, Number(line.quantity || 1)) : 0;
};

// { owner, items: [{ key, id, name, qty, before?, sentAt?, errors? }] }. before/sentAt are
// set only while it isn't known whether the item was added.
export const parsePending = (raw) => {
  try {
    const parsed = JSON.parse(raw || "null");
    const items = Array.isArray(parsed?.items) ? parsed.items.filter((entry) => entry?.key && entry?.id) : [];
    return { owner: String(parsed?.owner || ""), items };
  } catch {
    return { owner: "", items: [] };
  }
};

const readPending = (storage) => parsePending(storage.getItem(GUEST_CART_SYNC_KEY));

const writePending = (storage, pending) => {
  if (pending.items.length === 0) storage.removeItem(GUEST_CART_SYNC_KEY);
  else storage.setItem(GUEST_CART_SYNC_KEY, JSON.stringify(pending));
};

// Both only touch an entry that is still there, so a list cleared by logout stays cleared
const updateEntry = (storage, key, changes) => {
  const pending = readPending(storage);
  writePending(storage, {
    ...pending,
    items: pending.items.map((entry) => (entry.key === key ? { ...entry, ...changes } : entry))
  });
};

const removeEntry = (storage, key) => {
  const pending = readPending(storage);
  writePending(storage, { ...pending, items: pending.items.filter((entry) => entry.key !== key) });
};

// Ids that another tab has just moved out of the guest cart (from a storage event)
export const newlyClaimedIds = (oldRaw, newRaw) => {
  const known = new Set(parsePending(oldRaw).items.map((entry) => entry.key));
  return new Set(parsePending(newRaw).items.filter((entry) => !known.has(entry.key)).map((entry) => entry.id));
};

// Takes the guest items out of the guest cart. Items left over from another account are dropped.
export const claimGuestItems = ({ storage, guestItems, clearGuestCart, owner, now = Date.now() }) => {
  const pending = readPending(storage);
  const otherAccount = Boolean(pending.owner && owner && pending.owner !== owner);
  const claimed = guestItems
    .filter((item) => idOf(item))
    .map((item, index) => ({
      key: `${now}-${index}-${idOf(item)}`,
      id: idOf(item),
      name: String(item.name || ""),
      qty: Math.max(1, Number(item.quantity || 1))
    }));
  const items = [...(otherAccount ? [] : pending.items), ...claimed];
  writePending(storage, { owner: owner || pending.owner, items });
  if (guestItems.length > 0) clearGuestCart();
  return items;
};

/**
 * Sends the claimed items one by one.
 * api: { getCart(), add(id, qty), setQuantity(id, qty) }, each resolving to the account cart's items.
 * limitQuantity(line, quantity): the per-order limit for a cart line.
 * isActive(): false once the customer signed out (or a newer run takes over); what is left stays listed.
 * onRejected(entry, message): an item the store refused; it is not tried again.
 * Returns { added, waiting }: how many were added, and the entries to try again at the next load.
 */
export const syncClaimedItems = async ({
  storage,
  api,
  limitQuantity,
  isActive,
  onRejected,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = () => Date.now()
}) => {
  let added = 0;
  const result = () => ({ added, waiting: readPending(storage).items });

  // Items sent earlier without an answer that are in the account cart now: done
  const settleSent = (cart) => {
    readPending(storage).items.forEach((entry) => {
      if (entry.sentAt && quantityIn(cart, entry.id) > entry.before) {
        removeEntry(storage, entry.key);
        added += 1;
      }
    });
  };

  // Returns false when there is no point in going on (signed out)
  const send = async (entry) => {
    const resend = Boolean(entry.sentAt);
    const before = resend ? entry.before : quantityIn(cart, entry.id);
    updateEntry(storage, entry.key, { before, sentAt: now() });
    try {
      cart = await api.add(entry.id, entry.qty);
      removeEntry(storage, entry.key);
      added += 1;
    } catch (err) {
      const status = Number(err?.response?.status || 0);
      const message = String(err?.response?.data?.message || "");
      if (status === 401 || status === 403 || status === 429) {
        // Refused before reaching the cart: this attempt added nothing. A resend keeps its
        // mark, as the first attempt is still unknown.
        if (!resend) updateEntry(storage, entry.key, { before: undefined, sentAt: undefined });
        return status === 429;
      }
      if (status >= 400 && status < 500) {
        removeEntry(storage, entry.key);
        onRejected(entry, message);
      } else if (status >= 500) {
        // May have failed after saving, so it stays marked as sent
        const errors = Number(entry.errors || 0) + 1;
        if (errors >= MAX_SERVER_ERRORS) {
          removeEntry(storage, entry.key);
          onRejected(entry, "");
        } else {
          updateEntry(storage, entry.key, { errors });
        }
      }
      return true;
    }

    if (resend) {
      // The first request arrived after all, just before this one: take the extra copies out
      const line = cart.find((item) => idOf(item) === entry.id);
      const expected = line ? limitQuantity(line, before + entry.qty) : 0;
      if (line && Number(line.quantity) > expected) {
        cart = await api.setQuantity(entry.id, expected).catch(() => cart);
      }
    }
    return true;
  };

  let cart;
  try {
    cart = await api.getCart();
  } catch {
    return result();
  }
  settleSent(cart);

  const entries = readPending(storage).items;
  const unanswered = entries.filter((entry) => entry.sentAt);
  for (const entry of entries.filter((item) => !item.sentAt)) {
    if (!isActive() || !(await send(entry))) return result();
  }

  if (unanswered.length > 0) {
    const lastSentAt = Math.max(...unanswered.map((entry) => entry.sentAt));
    await wait(Math.min(RESEND_AFTER_MS, Math.max(0, lastSentAt + RESEND_AFTER_MS - now())));
    if (!isActive()) return result();
    try {
      cart = await api.getCart();
    } catch {
      return result();
    }
    settleSent(cart);
    const stillMissing = new Set(readPending(storage).items.map((entry) => entry.key));
    for (const entry of unanswered.filter((item) => stillMissing.has(item.key))) {
      if (!isActive() || !(await send(entry))) return result();
    }
  }

  // No answer for some of them: see whether they were added before telling the customer
  if (isActive() && readPending(storage).items.some((entry) => entry.sentAt)) {
    await api.getCart().then(settleSent, () => {});
  }
  return result();
};

// One sync at a time, also across tabs where the browser supports it
let lastRun = Promise.resolve();
export const runExclusive = (task) => {
  const locks = typeof navigator !== "undefined" ? navigator.locks : null;
  if (locks?.request) return locks.request(GUEST_CART_SYNC_KEY, task);
  lastRun = lastRun.then(task, task);
  return lastRun;
};
