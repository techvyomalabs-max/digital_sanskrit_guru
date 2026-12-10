import { useCallback, useEffect, useSyncExternalStore } from "react";
import axios from "axios";
import { useAuth } from "../hooks/useAuth";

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

function load(token) {
  setState({ token, loading: true });
  axios
    .get("/api/ondemand/wishlist", headers(token))
    .then(({ data }) => state.token === token && setState({ products: Array.isArray(data?.products) ? data.products : [], loading: false }))
    .catch(() => state.token === token && setState({ loading: false }));
}

export function useOnDemandWishlist() {
  const { token } = useAuth();
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    if (!token) {
      if (state.token || state.products.length) setState({ token: "", products: [], loading: false });
      return;
    }
    if (state.token !== token) load(token);
  }, [token]);

  const has = useCallback((id) => snap.products.some((p) => String(p._id) === String(id)), [snap.products]);

  // Returns "login" when the customer must sign in first
  const toggle = useCallback(
    async (product) => {
      if (!token) return "login";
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
