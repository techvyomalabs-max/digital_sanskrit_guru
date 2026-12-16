import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import axios from "axios";
import { ArrowRight, ArrowUpDown, Heart, LayoutGrid, PackageSearch, RefreshCw, Search, SlidersHorizontal, WifiOff, X } from "lucide-react";
import { useDocumentMetadata } from "../hooks/useDocumentMetadata";
import { getCategoryIcon } from "../utils/categoryIcons";
import { formatRupees, loadOnDemandCatalog, onDemandProductPath } from "../utils/onDemand";
import { useOnDemandWishlist } from "../utils/onDemandWishlist";
import { useToast } from "../hooks/useToast";
import "./Collection.css";
import "../components/ProductCard.css";
import "./OnDemand.css";

const NO_IMAGE = "/no-image.webp";
const PAGE_SIZE = 24;

/** Every word must appear in the name, category, teacher or level. */
function matchesSearch(product, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = [product.name, product.category, product.teacherName, product.level].filter(Boolean).join(" ").toLowerCase();
  return words.every((w) => text.includes(w));
}

function sortProducts(list, sort) {
  const next = [...list];
  if (sort === "priceLow") next.sort((a, b) => Number(a.price) - Number(b.price));
  else if (sort === "priceHigh") next.sort((a, b) => Number(b.price) - Number(a.price));
  else if (sort === "name") next.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return next; // "featured": the order set in admin
}

/** A course card, drawn like the store's product cards. */
function OnDemandCard({ product, printable }) {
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
          <span className="product-category">{product.category || "Product"}</span>
          {printable && product.printableAvailable ? <span className="product-format-pill">Printed book too</span> : null}
        </p>
        <Link to={path} className="product-title-link" title={product.name}>
          <h3 className="product-title">{product.name}</h3>
        </Link>
        {product.teacherName ? <p className="product-description od-card-teacher">{product.teacherName}{product.level ? ` · ${product.level}` : ""}</p> : null}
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

function OnDemand() {
  useDocumentMetadata("OnDemand | Digital Sanskrit Guru", "Products loaded on an audio player, pendrive or e-book device, delivered to you.");
  const [catalog, setCatalog] = useState(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [category, setCategory] = useState("All");
  const [sort, setSort] = useState("featured");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [query, setQuery] = useState("");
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
      const c = p.category || "Product";
      map[c] = (map[c] || 0) + 1;
    });
    return map;
  }, [products]);
  const categories = ["All", ...Object.keys(counts).filter((c) => c !== "All").sort()];
  const matching = useMemo(
    () => sortProducts(
      products.filter((p) => (category === "All" || (p.category || "Product") === category) && matchesSearch(p, query)),
      sort
    ),
    [products, category, query, sort]
  );
  const visible = matching.slice(0, shown);
  const left = matching.length - visible.length;
  const loading = !catalog && !failed;
  const enabled = catalog?.settings?.enabled !== false;
  const printable = catalog?.settings?.printable?.enabled !== false;

  const chooseCategory = (next) => {
    setCategory(next);
    setShown(PAGE_SIZE);
    setFiltersOpen(false);
  };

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
              <h3 className="collection-category-title">Categories</h3>
              <div className="collection-device-row" role="list">
                {categories.map((c) => {
                  const Icon = c === "All" ? LayoutGrid : getCategoryIcon(c);
                  const isActive = category === c;
                  return (
                    <button key={c} type="button" role="listitem" className={isActive ? "active" : ""} aria-current={isActive ? "true" : undefined} onClick={() => chooseCategory(c)}>
                      <span className="collection-category-icon" aria-hidden="true"><Icon size={16} /></span>
                      <span className="collection-category-name">{c === "All" ? "All products" : c}</span>
                      <span className="collection-category-count">{counts[c] || 0}</span>
                    </button>
                  );
                })}
              </div>
              <button type="button" className="collection-mobile-reset-btn" onClick={() => chooseCategory("All")}>Reset filters</button>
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
                  {category !== "All" ? <span className="filter-badge">1</span> : null}
                </button>
                {sortSelect("od-sort-mobile", " collection-sort-box-mobile")}
              </div>

              <label className="od-search od-collection-search">
                <Search size={18} aria-hidden="true" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => { setQuery(e.target.value); setShown(PAGE_SIZE); }}
                  placeholder="Search OnDemand by name, teacher or category"
                  aria-label="Search OnDemand products"
                />
              </label>

              <div className="collection-main-head">
                <div>
                  <div className="collection-results-meta">
                    {loading
                      ? "Loading products…"
                      : matching.length > visible.length
                        ? `Showing ${visible.length} of ${matching.length} products`
                        : `Showing ${matching.length} product${matching.length === 1 ? "" : "s"}`}
                    {category !== "All" ? ` in ${category}` : ""}
                  </div>
                  {category !== "All" ? (
                    <div className="collection-active-filters">
                      <button type="button" className="collection-filter-chip" onClick={() => chooseCategory("All")} aria-label={`Remove ${category} filter`}>
                        {category}
                        <X size={14} className="ui-inline-icon-end" aria-hidden="true" />
                      </button>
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
                  <div className="ux-state">
                    <span className="ux-state-icon" aria-hidden="true"><PackageSearch size={32} /></span>
                    <h2>No products found</h2>
                    <p>{query ? "Try a different search or another category." : "Try another category."}</p>
                    <div className="ux-state-actions">
                      <button type="button" className="ux-btn ux-btn-primary" onClick={() => { setQuery(""); chooseCategory("All"); }}>Show all products</button>
                    </div>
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
