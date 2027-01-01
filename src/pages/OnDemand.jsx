import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import axios from "axios";
import { ArrowRight, ArrowUpDown, Heart, LayoutGrid, PackageSearch, RefreshCw, SlidersHorizontal, Star, WifiOff, X } from "lucide-react";
import { useDocumentMetadata } from "../hooks/useDocumentMetadata";
import { getCategoryIcon } from "../utils/categoryIcons";
import { formatRupees, loadOnDemandCatalog, onDemandProductPath } from "../utils/onDemand";
import { searchOnDemand, suggestOnDemand } from "../utils/onDemandSearch";
import { useOnDemandWishlist } from "../utils/onDemandWishlist";
import { useToast } from "../hooks/useToast";
import "./Collection.css";
import "../components/ProductCard.css";
import "./OnDemand.css";
import "../components/ondemand/OnDemandProductExtras.css";

const NO_IMAGE = "/no-image.webp";
const PAGE_SIZE = 24;

const LEVEL_ORDER = ["Beginner", "Intermediate", "Advanced", "All levels"];
const toggleIn = (list, value) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

function sortProducts(list, sort) {
  const next = [...list];
  if (sort === "priceLow") next.sort((a, b) => Number(a.price) - Number(b.price));
  else if (sort === "priceHigh") next.sort((a, b) => Number(b.price) - Number(a.price));
  else if (sort === "name") next.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return next; // "featured": the order set in admin, or best match first when searching
}

/** A course card, drawn like the store's product cards (also used for related products). */
export function OnDemandCard({ product, printable }) {
  const path = onDemandProductPath(product);
  const navigate = useNavigate();
  const { showToast } = useToast();
  const wishlist = useOnDemandWishlist();
  const isWishlisted = wishlist.has(product._id);
  const toggleWishlist = async (event) => {
    event.preventDefault();
    try {
      const result = await wishlist.toggle(product);
      if (result === "login") navigate(`/login?redirect=${encodeURIComponent("/ondemand")}`);
      else showToast(result === "added" ? "Added to wishlist" : "Removed from wishlist");
    } catch {
      showToast("Couldn't update your wishlist. Please try again.", "error");
    }
  };
  const mrp = Number(product.mrp) > Number(product.price) ? Number(product.mrp) : 0;
  return (
    <div className="product-card product-card-home od-card-product">
      <button
        type="button"
        className={`wishlist-heart-btn ${isWishlisted ? "active" : ""}`}
        onClick={toggleWishlist}
        aria-label={isWishlisted ? "Remove from wishlist" : "Add to wishlist"}
        style={{ display: "inline-flex", alignItems: "center", justifyContent: "center" }}
      >
        <Heart size={15} strokeWidth={2.5} fill={isWishlisted ? "currentColor" : "none"} />
      </button>
      <Link to={path} className="product-image-wrap">
        {product.image ? <img src={product.image} alt="" className="product-image-ambient-bg" loading="lazy" decoding="async" aria-hidden="true" /> : null}
        <img src={product.image || NO_IMAGE} alt={product.name} className="product-image-main" width="300" height="200" loading="lazy" decoding="async" />
      </Link>
      <div className="product-info">
        <p className="product-card-meta">
          {/* The category, else the genre; no made-up "Product" label */}
          {product.category || product.genre ? <span className="product-category">{product.category || product.genre}</span> : null}
          {printable && product.printableAvailable ? <span className="product-format-pill">Printed book too</span> : null}
        </p>
        <Link to={path} className="product-title-link" title={product.name}>
          <h3 className="product-title">{product.name}</h3>
        </Link>
        {product.teacherName ? <p className="product-description od-card-teacher">{product.teacherName}{product.level ? ` · ${product.level}` : ""}</p> : null}
        {Number(product.reviewsCount) > 0 ? (
          <p className="od-card-rating" aria-label={`Rated ${product.rating} out of 5 by ${product.reviewsCount} ${product.reviewsCount === 1 ? "customer" : "customers"}`}>
            <Star size={13} fill="currentColor" aria-hidden="true" /> {Number(product.rating).toFixed(1)} <span>({product.reviewsCount})</span>
          </p>
        ) : null}
        <div className="price-box">
          <span className="discount-price">{formatRupees(product.price)}</span>
          {mrp ? <span className="original-price">{formatRupees(mrp)}</span> : null}
          {mrp ? <span className="product-discount-chip">-{Math.round(((mrp - product.price) / mrp) * 100)}%</span> : null}
          <span className="od-card-price-note">+ device</span>
        </div>
        <div className="product-actions">
          <Link to={path} className="product-cta">
            View details
            <ArrowRight size={15} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </div>
  );
}


const FILTERS_KEY = "dsg_ondemand_filters";
const EMPTY_FILTERS = { categories: [], levels: [], genres: [] };
const SORTS = new Set(["featured", "priceLow", "priceHigh", "name", "newest"]);

// Filters and sort saved earlier in this visit (see the OnDemand page)
function readSavedFilters() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(FILTERS_KEY) || "null");
    const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 50) : []);
    return {
      picked: {
        categories: list(saved?.picked?.categories).slice(0, 1),
        levels: list(saved?.picked?.levels),
        genres: list(saved?.picked?.genres)
      },
      sort: SORTS.has(saved?.sort) ? saved.sort : "featured"
    };
  } catch {
    return { picked: EMPTY_FILTERS, sort: "featured" };
  }
}

function OnDemand() {
  useDocumentMetadata("OnDemand | Digital Sanskrit Guru", "Products loaded on an audio player, pendrive or e-book device, delivered to you.");
  const [catalog, setCatalog] = useState(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  // One category at a time; several levels and genres can be picked. None picked = all.
  // The choices are kept for the visit, so opening a product and going back keeps them.
  const [picked, setPicked] = useState(() => readSavedFilters().picked);
  const [sort, setSort] = useState(() => readSavedFilters().sort);
  useEffect(() => {
    try {
      sessionStorage.setItem(FILTERS_KEY, JSON.stringify({ picked, sort }));
    } catch {
      // storage blocked: filters just aren't remembered
    }
  }, [picked, sort]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // The search is the header's search box: on this page it searches OnDemand (?q=)
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get("q") || "";
  const setQuery = (q) => setSearchParams(q ? { q } : {}, { replace: true });
  const [shown, setShown] = useState(PAGE_SIZE);

  useEffect(() => {
    let active = true;
    loadOnDemandCatalog(axios, { fresh: retry > 0 })
      .then((data) => active && (setCatalog(data), setFailed(false)))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [retry]);

  const products = useMemo(() => catalog?.products || [], [catalog]);
  const counts = useMemo(() => {
    const map = { All: products.length };
    products.forEach((p) => {
      const c = p.category || "Other";
      map[c] = (map[c] || 0) + 1;
    });
    return map;
  }, [products]);
  const categories = ["All", ...Object.keys(counts).filter((c) => c !== "All").sort()];
  // A category list only helps when there are at least two categories to choose between
  const showCategories = categories.length > 2;
  const levels = useMemo(() => LEVEL_ORDER.filter((l) => products.some((p) => p.level === l)), [products]);
  const genres = useMemo(() => [...new Set(products.map((p) => p.genre).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [products]);
  const filterCount = picked.categories.length + picked.levels.length + picked.genres.length;
  const filtered = useMemo(
    () => products.filter((p) =>
      (!picked.categories.length || picked.categories.includes(p.category || "Other")) &&
      (!picked.levels.length || picked.levels.includes(p.level)) &&
      (!picked.genres.length || picked.genres.includes(p.genre))
    ),
    [products, picked]
  );
  const matching = useMemo(() => sortProducts(searchOnDemand(filtered, query), sort), [filtered, query, sort]);
  // Nothing found: a corrected search that finds something, and popular products instead
  const suggestion = useMemo(() => (query.trim() && !matching.length ? suggestOnDemand(products, query) : null), [products, query, matching.length]);
  const popular = useMemo(() => (matching.length ? [] : products.slice(0, 4)), [products, matching.length]);
  const visible = matching.slice(0, shown);
  const left = matching.length - visible.length;
  const loading = !catalog && !failed;
  const enabled = catalog?.settings?.enabled !== false;
  const printable = catalog?.settings?.printable?.enabled !== false;

  const toggleFilter = (kind, value) => {
    setPicked((prev) => ({
      ...prev,
      // Categories work like the store: picking one replaces the last; picking it again clears it
      [kind]: kind === "categories" ? (prev.categories.includes(value) ? [] : [value]) : toggleIn(prev[kind], value)
    }));
    setShown(PAGE_SIZE);
  };
  const clearFilters = () => {
    setPicked({ categories: [], levels: [], genres: [] });
    setShown(PAGE_SIZE);
  };
  const chips = [
    ...picked.categories.map((v) => ["categories", v]),
    ...picked.levels.map((v) => ["levels", v]),
    ...picked.genres.map((v) => ["genres", v])
  ];

  const sortSelect = (id, extraClass = "") => (
    <div className={`collection-sort-box${extraClass}`}>
      <label htmlFor={id} aria-label="Sort by" style={{ display: "inline-flex" }}>
        <ArrowUpDown size={16} className="lucide-icon" style={{ color: "var(--site-text-soft)" }} />
      </label>
      <select id={id} value={sort} onChange={(e) => { setSort(e.target.value); setShown(PAGE_SIZE); }}>
        <option value="featured">Featured</option>
        <option value="priceLow">Price: Low to High</option>
        <option value="priceHigh">Price: High to Low</option>
        <option value="name">Name: A to Z</option>
      </select>
    </div>
  );

  return (
    <div className="collection-page od-collection">
      <section className="collection-shell">
        <div className="collection-content">
          {filtersOpen ? (
            <button type="button" className="collection-filter-backdrop" aria-label="Close filters" onClick={() => setFiltersOpen(false)} />
          ) : null}

          <aside className={`collection-sidebar${filtersOpen ? " open" : ""}`}>
            <div className="collection-sidebar-card">
              <div className="collection-mobile-filter-head">
                <h3>Filters</h3>
                <button type="button" onClick={() => setFiltersOpen(false)} aria-label="Close filters">
                  <X size={18} className="lucide-icon" />
                </button>
              </div>
              {showCategories ? (
                <>
                <h3 className="collection-category-title">Categories</h3>
                <div className="collection-device-row" role="group" aria-label="Categories (pick one)">
                  {categories.map((c) => {
                    const Icon = c === "All" ? LayoutGrid : getCategoryIcon(c);
                    const isActive = c === "All" ? !picked.categories.length : picked.categories.includes(c);
                    return (
                      <button
                        key={c}
                        type="button"
                        className={isActive ? "active" : ""}
                        aria-pressed={isActive}
                        onClick={() => (c === "All" ? setPicked((prev) => ({ ...prev, categories: [] })) : toggleFilter("categories", c))}
                      >
                        <span className="collection-category-icon" aria-hidden="true"><Icon size={16} /></span>
                        <span className="collection-category-name">{c === "All" ? "All products" : c}</span>
                        <span className="collection-category-count">{counts[c] || 0}</span>
                      </button>
                    );
                  })}
                </div>
                </>
              ) : null}
              {levels.length ? (
                <>
                  <h3 className={`collection-category-title od-filter-title${showCategories ? "" : " od-filter-title--first"}`}>Level</h3>
                  <div className="od-filter-chips" role="group" aria-label="Level">
                    {levels.map((l) => (
                      <button key={l} type="button" className={`od-filter-chip${picked.levels.includes(l) ? " is-on" : ""}`} aria-pressed={picked.levels.includes(l)} onClick={() => toggleFilter("levels", l)}>{l}</button>
                    ))}
                  </div>
                </>
              ) : null}
              {genres.length ? (
                <>
                  <h3 className="collection-category-title od-filter-title">Genre</h3>
                  <div className="od-filter-chips" role="group" aria-label="Genre">
                    {genres.map((g) => (
                      <button key={g} type="button" className={`od-filter-chip${picked.genres.includes(g) ? " is-on" : ""}`} aria-pressed={picked.genres.includes(g)} onClick={() => toggleFilter("genres", g)}>{g}</button>
                    ))}
                  </div>
                </>
              ) : null}
              <button type="button" className="collection-mobile-reset-btn" onClick={clearFilters}>Reset filters</button>
              <button type="button" className="collection-mobile-apply-btn" onClick={() => setFiltersOpen(false)}>View {matching.length} items</button>
            </div>
          </aside>

          <div className="collection-main-col">
            <div className="collection-head">
              <div>
                <span className="collection-kicker">OnDemand</span>
                <h1>Products on a device, delivered</h1>
                <p>{catalog?.settings?.intro || "Choose a product, pick the device to load it on, and add more products that fit. We prepare the device and deliver it to you."}</p>
              </div>
              <Link to="/my-orders?tab=ondemand" className="collection-back-link">My OnDemand orders</Link>
            </div>

            <div className="collection-main">
              <div className="collection-mobile-toolbar">
                <button type="button" className="collection-mobile-filter-btn" onClick={() => setFiltersOpen(true)} aria-label="Filters">
                  <SlidersHorizontal size={18} className="lucide-icon" />
                  {filterCount ? <span className="filter-badge">{filterCount}</span> : null}
                </button>
                {sortSelect("od-sort-mobile", " collection-sort-box-mobile")}
              </div>

              <div className="collection-main-head">
                <div>
                  <div className="collection-results-meta">
                    {loading
                      ? "Loading products…"
                      : matching.length > visible.length
                        ? `Showing ${visible.length} of ${matching.length} products`
                        : `Showing ${matching.length} product${matching.length === 1 ? "" : "s"}`}
                    {query.trim() ? <> for “{query.trim()}” <button type="button" className="od-clear-filters" onClick={() => setQuery("")}>Clear search</button></> : null}
                  </div>
                  {chips.length ? (
                    <div className="collection-active-filters">
                      {chips.map(([kind, value]) => (
                        <button key={`${kind}-${value}`} type="button" className="collection-filter-chip" onClick={() => toggleFilter(kind, value)} aria-label={`Remove ${value} filter`}>
                          {value}
                          <X size={14} className="ui-inline-icon-end" aria-hidden="true" />
                        </button>
                      ))}
                      {chips.length > 1 ? <button type="button" className="od-clear-filters" onClick={clearFilters}>Clear all</button> : null}
                    </div>
                  ) : null}
                </div>
                <div className="collection-head-actions">{sortSelect("od-sort")}</div>
              </div>

              <div className="collection-grid" aria-busy={loading}>
                {loading ? (
                  Array.from({ length: 8 }).map((_, i) => (
                    <div key={i} className="ux-card-skeleton" aria-hidden="true">
                      <span className="ux-skeleton" />
                      <span className="ux-skeleton" />
                      <span className="ux-skeleton" />
                      <span className="ux-skeleton" />
                    </div>
                  ))
                ) : failed ? (
                  <div className="ux-state" role="alert">
                    <span className="ux-state-icon" aria-hidden="true"><WifiOff size={32} /></span>
                    <h2>We couldn't load the products</h2>
                    <p>This may be a brief connection problem. Please try again.</p>
                    <div className="ux-state-actions">
                      <button type="button" className="ux-btn ux-btn-primary" onClick={() => setRetry((n) => n + 1)}>
                        <RefreshCw size={18} aria-hidden="true" />
                        Try again
                      </button>
                    </div>
                  </div>
                ) : !enabled ? (
                  <div className="ux-state">
                    <span className="ux-state-icon" aria-hidden="true"><PackageSearch size={32} /></span>
                    <h2>OnDemand isn't available right now</h2>
                    <p>Please check back soon.</p>
                  </div>
                ) : visible.length ? (
                  visible.map((p) => <OnDemandCard key={p._id} product={p} printable={printable} />)
                ) : (
                  <div className="ux-state od-no-results">
                    <span className="ux-state-icon" aria-hidden="true"><PackageSearch size={32} /></span>
                    <h2>{query.trim() ? `No products found for “${query.trim()}”` : "No products found"}</h2>
                    {suggestion ? (
                      <p>
                        Did you mean{" "}
                        <button type="button" className="od-suggest-btn" onClick={() => { setQuery(suggestion); setShown(PAGE_SIZE); }}>{suggestion}</button>?
                      </p>
                    ) : (
                      <p>{query ? "Check the spelling, try fewer words, or remove a filter." : "Try removing a filter."}</p>
                    )}
                    <div className="ux-state-actions">
                      <button type="button" className="ux-btn ux-btn-primary" onClick={() => { setQuery(""); clearFilters(); }}>Show all products</button>
                    </div>
                    {popular.length ? (
                      <div className="od-popular">
                        <h3>You may also like</h3>
                        <div className="collection-grid">
                          {popular.map((p) => <OnDemandCard key={p._id} product={p} printable={printable} />)}
                        </div>
                      </div>
                    ) : null}
                  </div>
                )}
              </div>

              {!loading && !failed && enabled && left > 0 ? (
                <div className="collection-load-more-wrap">
                  <button type="button" className="collection-load-more-btn" onClick={() => setShown((n) => n + PAGE_SIZE)}>
                    Load {Math.min(PAGE_SIZE, left)} more ({left} left)
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

export default OnDemand;
