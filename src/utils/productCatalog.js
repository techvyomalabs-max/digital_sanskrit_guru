// One shared copy of the public product list per visit. The Navbar search, the
// search page and the recommendations all need the full list, so they share a
// single request instead of each downloading it.

import axios from "axios";

const MAX_AGE_MS = 5 * 60 * 1000;

let cached = null;
let cachedAt = 0;

/** Resolves to the public product list. Falls back to static catalog if API is unreachable. */
export function fetchPublicCatalog() {
  if (cached && Date.now() - cachedAt < MAX_AGE_MS) return cached;

  cachedAt = Date.now();
  cached = axios
    .get("/api/products")
    .then((res) => {
      if (Array.isArray(res.data) && res.data.length > 0) {
        return res.data;
      }
      return axios.get("/products.json").then((r) => (Array.isArray(r.data) ? r.data : []));
    })
    .catch((err) => {
      // Fallback to static catalog if local API server is unreachable (e.g. dev mode without local mongo)
      return axios
        .get("/products.json")
        .then((res) => (Array.isArray(res.data) ? res.data : []))
        .catch(() => {
          cached = null;
          throw err;
        });
    });
  return cached;
}

let searchCached = null;
let searchCachedAt = 0;

/**
 * The product list for the search page: the public list plus a card for each product
 * linked to another product as a format (isFormatCard, formatParentId), so search can find
 * a format by its own name and list it under its own category, as the collection page does.
 * Falls back to the plain list if the server doesn't answer.
 */
export function fetchSearchCatalog() {
  if (searchCached && Date.now() - searchCachedAt < MAX_AGE_MS) return searchCached;

  searchCachedAt = Date.now();
  searchCached = axios
    .get("/api/products", { params: { withFormats: 1 } })
    .then((res) => (Array.isArray(res.data) && res.data.length > 0 ? res.data : fetchPublicCatalog()))
    .catch(() => {
      searchCached = null;
      return fetchPublicCatalog();
    });
  return searchCached;
}

/** One result per main product: keeps the best-ranked of a main product and its format cards. */
export function oneResultPerProduct(products) {
  const seen = new Set();
  const out = [];
  for (const product of Array.isArray(products) ? products : []) {
    const key = String((product?.isFormatCard && product.formatParentId) || product?._id || "");
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    out.push(product);
  }
  return out;
}
