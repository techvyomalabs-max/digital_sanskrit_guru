import { useCallback, useEffect, useSyncExternalStore } from "react";
import axios from "axios";
import { useAuth } from "../hooks/useAuth";
import { useToast } from "../hooks/useToast";
import { setPendingAction, takePendingAction } from "./onDemand";
import { isOnDemandEnabled } from "./onDemandEnabled";

// The customer's OnDemand wishlist, shared by every component that shows a heart,
// the store's Wishlist page and the header count. Kept in the account (signed in only).
let state = { token: "", products: [], loading: false };
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn());
const setState = (next) => {
  state = { ...state, ...next };
  emit();
};
const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const getSnapshot = () => state;

const headers = (token) => ({ headers: { Authorization: `Bearer ${token}` } });

// Loads the list; first adds the product a guest hearted before logging in.
// Returns true when that product was added.
async function load(token) {
  setState({ token, loading: true });
  const pending = takePendingAction("wishlist");
  let added = false;
  if (pending?.productId) {
    try {
      await axios.post(`/api/ondemand/wishlist/${encodeURIComponent(pending.productId)}`, {}, headers(token));
      added = true;
    } catch {
      /* product gone or not offered: nothing to add */
    }
  }
  try {
    const { data } = await axios.get("/api/ondemand/wishlist", headers(token));
    if (state.token === token) setState({ products: Array.isArray(data?.products) ? data.products : [], loading: false });
  } catch {
    if (state.token === token) setState({ loading: false });
  }
  return added;
}

export function useOnDemandWishlist() {
  // Switched off: behaves as if signed out, so nothing is loaded or shown
  const { token: authToken } = useAuth();
  const token = isOnDemandEnabled ? authToken : "";
  const { showToast } = useToast();
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    if (!token) {
      if (state.token || state.products.length) setState({ token: "", products: [], loading: false });
      return;
    }
    if (state.token !== token) {
      load(token).then((added) => {
        if (added) showToast("Added to your wishlist");
      });
    }
  }, [token, showToast]);

  const has = useCallback((id) => snap.products.some((p) => String(p._id) === String(id)), [snap.products]);

  // Returns "login" when the customer must sign in first
  const toggle = useCallback(
    async (product) => {
      if (!token) {
        setPendingAction({ type: "wishlist", productId: String(product._id) });
        return "login";
      }
      const id = String(product._id);
      const adding = !state.products.some((p) => String(p._id) === id);
      const before = state.products;
      setState({ products: adding ? [...before, product] : before.filter((p) => String(p._id) !== id) });
      try {
        const { data } = adding
          ? await axios.post(`/api/ondemand/wishlist/${id}`, {}, headers(token))
          : await axios.delete(`/api/ondemand/wishlist/${id}`, headers(token));
        if (Array.isArray(data?.products)) setState({ products: data.products });
        return adding ? "added" : "removed";
      } catch (err) {
        setState({ products: before });
        throw err;
      }
    },
    [token]
  );

  return { products: token ? snap.products : [], loading: snap.loading, has, toggle };
}
