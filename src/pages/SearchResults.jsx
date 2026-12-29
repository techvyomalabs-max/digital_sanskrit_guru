import { useEffect, useMemo, useState } from "react";
import { ArrowUpDown, LayoutGrid, Lightbulb, RefreshCw, SlidersHorizontal, WifiOff, X } from "lucide-react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { fetchSearchCatalog, oneResultPerProduct } from "../utils/productCatalog";
import {
  Sparkles,
  Truck,
  BookOpen,
  HelpCircle,
  Mail,
  Package,
  User,
  Heart,
  ShoppingCart,
  Gift,
  Info,
  Shield,
  FileText,
  Grid,
  Globe,
  Languages
} from "lucide-react";
import ProductCard from "../components/ProductCard";
import SearchOverview from "../components/SearchOverview";
import { getOverviewQuery } from "../utils/searchOverview";
import { isRelatedSearchEnabled } from "../utils/chatbotEnabled";
import "./Home.css";
// Same layout as the Collection page (sidebar, header, toolbar, grid), plus the search-only parts
import "./Collection.css";
import "./SearchResults.css";
import { useDocumentMetadata } from "../hooks/useDocumentMetadata";
import { searchWebsite } from "../utils/searchText";
import { CategoryIcon, getCategoryIcon } from "../utils/categoryIcons";

const VALID_SORT_OPTIONS = ["relevance", "latest", "rating", "priceLow", "priceHigh"];

function getCategoryLabel(product) {
  const raw = String(product?.category || "").trim();

  if (raw && raw.toLowerCase() !== "general") {
    return raw;
  }

  const name = String(product?.name || "").toLowerCase();
  if (name.includes("gita")) return "Gita";
  if (name.includes("grammar")) return "Grammar";
  if (name.includes("vedanta")) return "Vedanta";
  if (name.includes("chant")) return "Chanting";
  return "General";
}

function getAverageRating(product) {
  const reviews = Array.isArray(product?.reviews) ? product.reviews : [];
  if (reviews.length === 0) return Number(product?.rating || 0);
  return reviews.reduce((sum, review) => sum + Number(review?.rating || 0), 0) / reviews.length;
}

function getReviewCount(product) {
  const arrCount = Array.isArray(product?.reviews) ? product.reviews.length : 0;
  const numCount = Number(product?.reviewsCount || 0);
  return Math.max(arrCount, numCount);
}

function SearchResults() {
  const [products, setProducts] = useState([]);
  const [isLoadingProducts, setIsLoadingProducts] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [isMobileFilterOpen, setIsMobileFilterOpen] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const query = (searchParams.get("q") || searchParams.get("search") || "").trim();
  const overviewQuery = isRelatedSearchEnabled && getOverviewQuery(query);
  const noCorrect = searchParams.get("no_correct") === "1";
  const defaultSort = "relevance";

  const rawCategory = searchParams.get("cat");

  const rawSort = searchParams.get("sort");
  const sortOption = rawSort && VALID_SORT_OPTIONS.includes(rawSort) ? rawSort : defaultSort;

  useDocumentMetadata(
    query ? `Search: "${query}"` : "Search Catalog",
    `Search results for "${query}" on Digital Sanskrit Guru. Discover books, scriptures, grammar tutorials, and study aids.`
  );

  useEffect(() => {
    fetchSearchCatalog()
      .then(setProducts)
      .catch(() => {
        setProducts([]);
        setLoadFailed(true);
      })
      .finally(() => setIsLoadingProducts(false));
  }, [retryCount]);

  const retrySearch = () => {
    setIsLoadingProducts(true);
    setLoadFailed(false);
    setRetryCount((count) => count + 1);
  };

  const handleCategorySelect = (category) => {
    const nextParams = new URLSearchParams(searchParams);
    if (category && category !== "All") {
      nextParams.set("cat", category);
    } else {
      nextParams.delete("cat");
    }
    setSearchParams(nextParams, { replace: true });
  };

  const handleSortChange = (newSort) => {
    const nextParams = new URLSearchParams(searchParams);
    if (newSort && newSort !== defaultSort && VALID_SORT_OPTIONS.includes(newSort)) {
      nextParams.set("sort", newSort);
    } else {
      nextParams.delete("sort");
    }
    setSearchParams(nextParams, { replace: true });
  };

  const websiteSearch = useMemo(() => {
    if (!query || isLoadingProducts || products.length === 0) {
      return {
        query,
        effectiveQuery: query,
        isAutoCorrected: false,
        autoCorrection: null,
        matchingCategories: [],
        matchingPages: [],
        matchingProducts: [],
        totalProductsCount: 0,
        totalResultsCount: 0
      };
    }

    return searchWebsite(query, {
      catalogProducts: products,
      enableAutoCorrection: !noCorrect
    });
  }, [query, products, isLoadingProducts, noCorrect]);

  // Every match, format cards included: used for the Department filter, so a format
  // (e.g. a bulk purchase) is listed under its own category like on the collection page
  const allMatchedProducts = websiteSearch.matchingProducts;
  // "All": one result per main product, whichever of it and its formats ranked best
  const searchMatchedProducts = useMemo(() => oneResultPerProduct(allMatchedProducts), [allMatchedProducts]);
  const isAutoCorrected = websiteSearch.isAutoCorrected;
  // Shown when the typed word was kept but a close spelling also matches products
  const suggestedCorrection = !isAutoCorrected && !noCorrect ? websiteSearch.suggestedCorrection : null;
  const effectiveQuery = websiteSearch.effectiveQuery;
  const isIndicSearch = websiteSearch.isIndicSearch;
  const detectedLanguage = websiteSearch.detectedLanguage;
  const matchingCategories = websiteSearch.matchingCategories;
  const matchingPages = websiteSearch.matchingPages;

  const { categories, categoryCounts, matchedCategories } = useMemo(() => {
    const counts = {};
    const matched = [];

    allMatchedProducts.forEach((product) => {
      const category = getCategoryLabel(product);
      if (!counts[category]) {
        counts[category] = 0;
        matched.push(category);
      }
      counts[category] += 1;
    });

    return {
      categories: ["All", ...matched],
      categoryCounts: counts,
      matchedCategories: matched,
    };
  }, [allMatchedProducts]);

  const activeCategory = useMemo(() => {
    if (!rawCategory || !rawCategory.trim()) return "All";
    const trimmed = rawCategory.trim();
    if (trimmed.toLowerCase() === "all") return "All";

    const matched = matchedCategories.find(
      (cat) => cat.toLowerCase() === trimmed.toLowerCase()
    );
    return matched || null;
  }, [rawCategory, matchedCategories]);

  const filteredProducts = useMemo(() => {
    if (!activeCategory || activeCategory === "All") {
      return searchMatchedProducts;
    }

    return allMatchedProducts.filter((product) => {
      const category = getCategoryLabel(product).toLowerCase();
      return category === activeCategory.toLowerCase();
    });
  }, [searchMatchedProducts, allMatchedProducts, activeCategory]);

  const sortedProducts = useMemo(() => {
    const nextProducts = [...filteredProducts];

    if (sortOption === "relevance") {
      nextProducts.sort((a, b) => {
        const scoreDiff = Number(b?._score || 0) - Number(a?._score || 0);
        if (scoreDiff !== 0) return scoreDiff;
        return getAverageRating(b) - getAverageRating(a);
      });
    } else if (sortOption === "priceLow") {
      nextProducts.sort((a, b) => Number(a?.price || 0) - Number(b?.price || 0));
    } else if (sortOption === "priceHigh") {
      nextProducts.sort((a, b) => Number(b?.price || 0) - Number(a?.price || 0));
    } else if (sortOption === "rating") {
      nextProducts.sort((a, b) => getAverageRating(b) - getAverageRating(a));
    } else if (sortOption === "latest") {
      nextProducts.sort(
        (a, b) =>
          new Date(b?.createdAt || 0).getTime() - new Date(a?.createdAt || 0).getTime()
      );
    }

    return nextProducts;
  }, [filteredProducts, sortOption]);

  const popularProducts = useMemo(() => {
    if (!Array.isArray(products) || products.length === 0) return [];
    return [...products]
      .sort((a, b) => {
        const countDiff = getReviewCount(b) - getReviewCount(a);
        if (countDiff !== 0) return countDiff;
        return (
          new Date(b?.createdAt || 0).getTime() -
          new Date(a?.createdAt || 0).getTime()
        );
      })
      .slice(0, 4);
  }, [products]);

  const filteredByCategory = Boolean(activeCategory && activeCategory !== "All");
  const sortSelect = (id) => (
    <div className={`collection-sort-box${id.endsWith("mobile") ? " collection-sort-box-mobile" : ""}`}>
      <label htmlFor={id} aria-label="Sort by" style={{ display: "inline-flex" }}>
        <ArrowUpDown size={16} className="lucide-icon" style={{ color: "var(--site-text-soft)" }} />
      </label>
      <select id={id} value={sortOption} onChange={(e) => handleSortChange(e.target.value)}>
        <option value="relevance">Best match</option>
        <option value="latest">Latest</option>
        <option value="rating">Highest Rated</option>
        <option value="priceLow">Price: Low to High</option>
        <option value="priceHigh">Price: High to Low</option>
      </select>
    </div>
  );

  return (
    <div className="collection-page search-results-page">
      <section className="collection-shell">
        <div className="collection-content">
          {query && isMobileFilterOpen ? (
            <button
              type="button"
              className="collection-filter-backdrop"
              aria-label="Close filters"
              onClick={() => setIsMobileFilterOpen(false)}
            />
          ) : null}

          {query && (
            <aside className={`collection-sidebar${isMobileFilterOpen ? " open" : ""}`}>
              <div className="collection-sidebar-card">
                <div className="collection-mobile-filter-head">
                  <h3>Filters</h3>
                  <button type="button" onClick={() => setIsMobileFilterOpen(false)} aria-label="Close filters">
                    <X size={18} className="lucide-icon" />
                  </button>
                </div>

                <h3 className="collection-category-title">Department</h3>
                <div className="collection-device-row" role="list">
                  {categories.map((category) => {
                    const Icon = category === "All" ? LayoutGrid : getCategoryIcon(category);
                    const isActive = activeCategory === category;
                    return (
                      <button
                        key={category}
                        type="button"
                        role="listitem"
                        className={isActive ? "active" : ""}
                        aria-current={isActive ? "true" : undefined}
                        onClick={() => {
                          handleCategorySelect(category);
                          setIsMobileFilterOpen(false);
                        }}
                      >
                        <span className="collection-category-icon" aria-hidden="true">
                          <Icon size={16} />
                        </span>
                        <span className="collection-category-name">{category === "All" ? "All results" : category}</span>
                        <span className="collection-category-count">
                          {category === "All" ? searchMatchedProducts.length : categoryCounts[category] || 0}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  className="collection-mobile-reset-btn"
                  onClick={() => {
                    handleCategorySelect("All");
                    setIsMobileFilterOpen(false);
                  }}
                >
                  Reset filters
                </button>
                <button type="button" className="collection-mobile-apply-btn" onClick={() => setIsMobileFilterOpen(false)}>
                  View {sortedProducts.length} item{sortedProducts.length === 1 ? "" : "s"}
                </button>
              </div>
            </aside>
          )}

          <div className="collection-main-col">
            <div className="collection-head">
              <div>
                <span className="collection-kicker">Search results</span>
                <h1>{query ? `Results for "${query}"` : "Search the catalog"}</h1>
                <p>
                  {query
                    ? isLoadingProducts
                      ? "Searching the catalog…"
                      : `${searchMatchedProducts.length} product${searchMatchedProducts.length === 1 ? "" : "s"} matched your search.`
                    : "Use the search box at the top to find products by name or description."}
                </p>
              </div>
              <Link to="/" className="collection-back-link">
                Back to Home
              </Link>
            </div>

            {isIndicSearch && detectedLanguage && (
              <div className="search-results-multilingual-banner" role="status">
                <div className="search-results-multilingual-content">
                  <span className="search-results-multilingual-badge">
                    <Globe size={14} /> {detectedLanguage.name} AI Search
                  </span>
                  <span className="search-results-multilingual-title">
                    Showing results for <strong>&ldquo;{effectiveQuery}&rdquo;</strong>
                  </span>
                </div>
                <div className="search-results-multilingual-actions">
                  <span>
                    Original query: &ldquo;{query}&rdquo; &bull; Recognized Script: <strong>{detectedLanguage.script} ({detectedLanguage.nativeName})</strong>
                  </span>
                </div>
              </div>
            )}

            {isAutoCorrected && (
              <div className="search-results-autocorrect-banner" role="alert">
                <div className="search-results-autocorrect-content">
                  <span className="search-results-autocorrect-badge">
                    <Sparkles size={14} /> AI Auto-Corrected
                  </span>
                  <span className="search-results-autocorrect-title">
                    Showing results for <strong>&ldquo;{effectiveQuery}&rdquo;</strong>
                  </span>
                </div>
                <div className="search-results-autocorrect-actions">
                  <span>Searched for &ldquo;{query}&rdquo; &bull; </span>
                  <button
                    type="button"
                    className="search-results-autocorrect-link"
                    onClick={() => {
                      const nextParams = new URLSearchParams(searchParams);
                      nextParams.set("q", query);
                      nextParams.set("no_correct", "1");
                      setSearchParams(nextParams);
                    }}
                  >
                    Search for original &ldquo;{query}&rdquo; instead
                  </button>
                </div>
              </div>
            )}

            {suggestedCorrection && (
              <p className="search-results-did-you-mean">
                Did you mean{" "}
                <button
                  type="button"
                  className="search-results-autocorrect-link"
                  onClick={() => {
                    const nextParams = new URLSearchParams(searchParams);
                    nextParams.set("q", suggestedCorrection.corrected);
                    nextParams.delete("no_correct");
                    nextParams.delete("cat");
                    setSearchParams(nextParams);
                  }}
                >
                  &ldquo;{suggestedCorrection.corrected}&rdquo;
                </button>
                ?
              </p>
            )}

            {overviewQuery && (
              <SearchOverview
                key={overviewQuery}
                query={overviewQuery}
                products={isLoadingProducts || loadFailed ? null : products}
                language={detectedLanguage?.name}
                filtered={filteredByCategory}
              />
            )}

            {/* Matching Categories & Formats */}
            {matchingCategories.length > 0 && (
              <div className="search-results-categories-section">
                <span className="search-results-categories-title">
                  <Grid size={14} /> Matching Categories:
                </span>
                <div className="search-results-category-chips">
                  {matchingCategories.map((cat) => (
                    <Link key={cat.name} to={cat.url} className="search-results-category-chip">
                      <span className="search-results-chip-icon"><CategoryIcon category={cat.name} size={15} aria-hidden="true" /></span>
                      <span className="search-results-chip-name">{cat.name}</span>
                      {cat.count > 0 && <span className="search-results-chip-count">({cat.count})</span>}
                    </Link>
                  ))}
                </div>
              </div>
            )}

            {/* Matching Website Content & Pages */}
            {matchingPages.length > 0 && (
              <div className="search-results-pages-section">
                <div className="search-results-pages-header">
                  <BookOpen size={14} />
                  <span>Related Website Pages & Help ({matchingPages.length})</span>
                </div>
                <div className="search-results-pages-grid">
                  {matchingPages.map((page) => (
                    <Link key={page.id} to={page.url} className="search-results-page-card">
                      <div className="search-results-page-card-icon">
                        {page.icon === "Truck" && <Truck size={18} />}
                        {page.icon === "BookOpen" && <BookOpen size={18} />}
                        {page.icon === "HelpCircle" && <HelpCircle size={18} />}
                        {page.icon === "Mail" && <Mail size={18} />}
                        {page.icon === "Package" && <Package size={18} />}
                        {page.icon === "User" && <User size={18} />}
                        {page.icon === "Heart" && <Heart size={18} />}
                        {page.icon === "ShoppingCart" && <ShoppingCart size={18} />}
                        {page.icon === "Gift" && <Gift size={18} />}
                        {page.icon === "Info" && <Info size={18} />}
                        {page.icon === "Shield" && <Shield size={18} />}
                        {page.icon === "FileText" && <FileText size={18} />}
                      </div>
                      <div className="search-results-page-card-content">
                        <div className="search-results-page-card-title-row">
                          <h4>{page.title}</h4>
                          {page.badge && <span className="search-results-page-card-badge">{page.badge}</span>}
                        </div>
                        <p>{page.description}</p>
                      </div>
                    </Link>
                  ))}
                </div>
              </div>
            )}

            {query && (
              <div className="collection-main">
                <div className="collection-mobile-toolbar">
                  <button
                    type="button"
                    className="collection-mobile-filter-btn"
                    onClick={() => setIsMobileFilterOpen(true)}
                    aria-label="Filters"
                  >
                    <SlidersHorizontal size={18} className="lucide-icon" />
                    {filteredByCategory ? <span className="filter-badge">1</span> : null}
                  </button>
                  {sortSelect("search-results-sort-mobile")}
                </div>

                <div className="collection-main-head">
                  <div>
                    <div className="collection-results-meta" role="status" aria-live="polite">
                      Showing {sortedProducts.length} of {searchMatchedProducts.length}
                      {filteredByCategory ? ` in ${activeCategory}` : ""}
                    </div>
                    {filteredByCategory ? (
                      <div className="collection-active-filters">
                        <button
                          type="button"
                          className="collection-filter-chip"
                          onClick={() => handleCategorySelect("All")}
                          aria-label={`Remove ${activeCategory} filter`}
                        >
                          {activeCategory}
                          <X size={14} className="ui-inline-icon-end" aria-hidden="true" />
                        </button>
                      </div>
                    ) : null}
                  </div>

                  <div className="collection-head-actions">
                    <button type="button" className="collection-clear-btn" onClick={() => navigate("/collection")}>
                      Clear search
                    </button>
                    {sortSelect("search-results-sort")}
                  </div>
                </div>

                <div
                  className="collection-grid"
                  {...(isLoadingProducts
                    ? { role: "status", "aria-busy": "true", "aria-label": `Searching for "${query}"...` }
                    : {})}
                >
                  {isLoadingProducts ? (
                    Array.from({ length: 8 }).map((_, index) => (
                      <div key={`search-skeleton-${index}`} className="ux-card-skeleton" aria-hidden="true">
                        <span className="ux-skeleton" />
                        <span className="ux-skeleton" />
                        <span className="ux-skeleton" />
                        <span className="ux-skeleton" />
                      </div>
                    ))
                  ) : loadFailed ? (
                    <div className="ux-state" role="alert">
                      <span className="ux-state-icon" aria-hidden="true">
                        <WifiOff size={32} />
                      </span>
                      <h2>We couldn't load the results</h2>
                      <p>This may be a brief connection problem. Please try again.</p>
                      <div className="ux-state-actions">
                        <button type="button" className="ux-btn ux-btn-primary" onClick={retrySearch}>
                          <RefreshCw size={18} aria-hidden="true" />
                          Try again
                        </button>
                      </div>
                    </div>
                  ) : sortedProducts.length > 0 ? (
                    sortedProducts.map((product) => (
                      <ProductCard key={product._id} product={product} showDescription={false} variant="home" />
                    ))
                  ) : (
                    <div className="search-empty-state-wrap">
                      <div className="home-empty-state">
                        <strong>No matching DSG products for "{query}"</strong>
                        <p className="search-empty-tips">
                          Check the spelling or try fewer words. You can search without accents, for example 'gita' finds 'Gītā'.
                        </p>
                      </div>

                      {popularProducts.length > 0 && (
                        <div className="search-popular-section">
                          <h2 className="search-popular-title">You may also like</h2>
                          <div className="collection-grid search-popular-grid">
                            {popularProducts.map((product) => (
                              <ProductCard key={product._id} product={product} showDescription={false} variant="home" />
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

export default SearchResults;
