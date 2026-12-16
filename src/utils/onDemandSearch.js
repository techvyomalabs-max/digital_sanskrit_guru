/**
 * OnDemand search, using DSG's search engine (utils/searchText.js): typos, Sanskrit
 * transliteration and spelling variants (Gita / Geeta), Indic scripts, and "Did you mean…".
 * OnDemand products are mapped onto the fields that engine reads; nothing in it changes.
 */
import { getSearchSuggestion, scoreProduct } from "./searchText.js";

const views = new WeakMap();

// The fields DSG's search reads, filled from an OnDemand product
function searchView(product) {
  const hit = views.get(product);
  if (hit) return hit;
  const view = {
    name: product.name || "",
    category: [product.category, product.genre, product.level].filter(Boolean).join(" "),
    description: product.description || "",
    aboutProduct: [product.teacherName, product.level, product.genre, ...(product.aboutPoints || [])].filter(Boolean).join(" ")
  };
  views.set(product, view);
  return view;
}

/** Products matching the query, best first (ties keep their order). Empty query: all, as given. */
export function searchOnDemand(products = [], query = "") {
  const q = String(query || "").trim();
  if (!q) return products;
  return products
    .map((p, i) => ({ p, i, score: scoreProduct(searchView(p), q) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((r) => r.p);
}

/** A corrected search that finds something ("bagavad" -> "bhagavad"), or null. */
export function suggestOnDemand(products = [], query = "") {
  const q = String(query || "").trim();
  if (!q) return null;
  const suggestion = getSearchSuggestion(q, products.map(searchView));
  if (!suggestion || suggestion.toLowerCase() === q.toLowerCase()) return null;
  return searchOnDemand(products, suggestion).length ? suggestion : null;
}
