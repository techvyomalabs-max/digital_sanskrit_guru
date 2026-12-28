import { useCallback, useEffect, useSyncExternalStore } from "react";
import axios from "axios";
import { useAuth } from "../hooks/useAuth";
import { isOnDemandEnabled } from "./onDemandEnabled";

// OnDemand bundles in the customer's cart, shared by the Cart page section and the
// header cart count (each bundle counts as one item). Kept in the account, signed in only.
let state = { token: "", bundles: [] };
const listeners = new Set();
const setState = (next) => {
  state = { ...state, ...next };
  listeners.forEach((fn) => fn());
};
const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const getSnapshot = () => state;
const headers = (token) => ({ headers: { Authorization: `Bearer ${token}` } });

async function load(token) {
  try {
    const { data } = await axios.get("/api/ondemand/bundles", headers(token));
    if (state.token === token) setState({ bundles: Array.isArray(data?.bundles) ? data.bundles : [] });
  } catch {
    /* keep what we had */
  }
}

// Call after a bundle is saved or bought somewhere else in the app
export function refreshOnDemandCart() {
  if (state.token) load(state.token);
}

export function useOnDemandCart() {
  // Switched off: behaves as if signed out, so nothing is loaded or shown
  const { token: authToken } = useAuth();
  const token = isOnDemandEnabled ? authToken : "";
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    if (!token) {
      if (state.token || state.bundles.length) setState({ token: "", bundles: [] });
      return;
    }
    if (state.token !== token) {
      setState({ token, bundles: [] });
      load(token);
    }
  }, [token]);

  const remove = useCallback(
    async (id) => {
      await axios.delete(`/api/ondemand/bundles/${encodeURIComponent(id)}`, headers(token));
      setState({ bundles: state.bundles.filter((b) => String(b._id) !== String(id)) });
    },
    [token]
  );

  return { bundles: token ? snap.bundles : [], remove, refresh: refreshOnDemandCart };
}
