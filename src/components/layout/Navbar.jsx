import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import axios from "axios";
import { fetchSearchCatalog, oneResultPerProduct } from "../../utils/productCatalog";
import {
  House,
  Info,
  Heart,
  Package,
  BookOpen,
  User,
  LogIn,
  UserPlus,
  HelpCircle,
  Mail,
  ShieldCheck,
  LogOut,
  Grid,
  ShoppingCart,
  Search,
  Menu,
  X,
  MapPin,
  ChevronRight,
  LocateFixed,
  Check,
  Building2,
  Pin,
  Phone,
  Settings,
  Trash2,
  Globe,
  Sparkles,
  LayoutGrid,
  ArrowRight,
  Truck,
  Gift,
  FileText,
  Shield,
  Pencil,
  Star,
  MoreHorizontal,
  Bot
} from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { useCart } from "../../hooks/useCart";
import { useWishlist } from "../../hooks/useWishlist";
import { Usb } from "lucide-react";
import { useOnDemandWishlist } from "../../utils/onDemandWishlist";
import { useOnDemandCart } from "../../utils/onDemandCart";
import { isOnDemandEnabled } from "../../utils/onDemandEnabled";
import { useDeliveryLocation } from "../../hooks/useDeliveryLocation";
import { useToast } from "../../hooks/useToast";
import { CategoryIcon, getCategoryIcon } from "../../utils/categoryIcons";
import { searchWebsite } from "../../utils/searchText";
import { getOverviewQuery } from "../../utils/searchOverview";
import { recordSearchQuery } from "../../utils/recommendationEngine";
import "./Navbar.css";
import { productPath } from "../../utils/productLink";
import { formatResolvedPrice } from "../../utils/currency";
import { getProductPriceDetails } from "../../utils/productPricing";
import { isOptionsParent } from "../../utils/productOptions";
import { isChatbotEnabled, isRelatedSearchEnabled, isSearchOverviewEnabled } from "../../utils/chatbotEnabled";
import { openChatAssistant, CHAT_UNREAD_EVENT } from "../../utils/chatEvents";

const SEARCH_SUGGESTION_DELAY_MS = 120;

const EMPTY_SEARCH_RESULTS = Object.freeze({
  query: "",
  effectiveQuery: "",
  isIndicSearch: false,
  detectedLanguage: null,
  isAutoCorrected: false,
  autoCorrection: null,
  matchingCategories: [],
  matchingPages: [],
  matchingProducts: [],
  totalProductsCount: 0,
  totalResultsCount: 0
});

function runSuggestionSearch(trimmed, catalogProducts) {
  if (!trimmed || trimmed.length < 2 || catalogProducts.length === 0) {
    return { ...EMPTY_SEARCH_RESULTS, query: trimmed, effectiveQuery: trimmed };
  }
  // Same engine, product list and "one result per product" as the search page, so the
  // suggestions match what pressing Enter shows
  const results = searchWebsite(trimmed, { catalogProducts, enableAutoCorrection: true });
  const matchingProducts = oneResultPerProduct(results.matchingProducts);
  return {
    ...results,
    matchingProducts,
    totalProductsCount: matchingProducts.length,
    totalResultsCount: results.matchingCategories.length + results.matchingPages.length + matchingProducts.length
  };
}

const DEFAULT_COLLECTION_CATEGORIES = [
  "All",
  "Web Version",
  "E-Book - Kindle",
  "Book - Paperback",
  "Combo",
  "Flipbook",
  "Learning path",
  "Course Products",
  "USB Stick",
  "Audio Device",
  "Bulk Products",
  "Festival Offer",
  "Calendar - Paperback"
];

const getAddressLocationText = (item) =>
  [item?.city, item?.state, item?.pincode, item?.country].filter(Boolean).join(", ");

/** The address on one line, adding city/state/PIN/country only when the address doesn't already say them. */
const getAddressDisplayText = (item) => {
  const line = String(item?.address || "").trim().replace(/\s*,\s*/g, ", ");
  const lower = line.toLowerCase();
  const extra = [item?.city, item?.state, item?.pincode, item?.country]
    .map((part) => String(part || "").trim())
    .filter((part) => part && !lower.includes(part.toLowerCase()))
    .map((part) => (part === part.toLowerCase() ? part.replace(/\b\p{L}/gu, (c) => c.toUpperCase()) : part));
  return [line, ...extra].filter(Boolean).join(", ");
};

function Navbar({ bannerActive = false }) {
  const { user, logout } = useAuth();
  const { cartItems } = useCart();
  const { wishlist } = useWishlist();
  const onDemandWishlist = useOnDemandWishlist();
  // Store items plus OnDemand products, as on the Wishlist page
  const wishlistCount = wishlist.length + onDemandWishlist.products.length;
  const {
    selectedAddress,
    addresses,
    selectedIndex,
    selectAddress,
    removeAddress,
    setDefaultAddress
  } = useDeliveryLocation();
  const { showToast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  // On the OnDemand page the header search searches OnDemand products (results on that page)
  const isOnDemandSearch = isOnDemandEnabled && location.pathname === "/ondemand";

  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef(null);
  const searchContainerRef = useRef(null);
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState(-1);
  const [catalogProducts, setCatalogProducts] = useState([]);
  const hasLoadedCatalog = useRef(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isAddressModalOpen, setIsAddressModalOpen] = useState(false);
  // Which saved address has its ⋯ menu open, and whether it opens upwards (near the bottom of the list)
  const [addressMenu, setAddressMenu] = useState(null);

  useEffect(() => {
    if (!addressMenu) return undefined;
    const close = (event) => {
      if (event.type === "keydown" && event.key !== "Escape") return;
      if (event.type === "mousedown" && event.target.closest?.(".navbar-address-more")) return;
      setAddressMenu(null);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [addressMenu]);

  useEffect(() => {
    if (!isAddressModalOpen) setAddressMenu(null);
  }, [isAddressModalOpen]);
  const [addressToDelete, setAddressToDelete] = useState(null);
  const [showSignOutModal, setShowSignOutModal] = useState(false);
  const [isCollectionFilterMenuOpen, setIsCollectionFilterMenuOpen] = useState(false);
  // A reply from the AI assistant that hasn't been read yet (shown on the phone menu's "Ask AI")
  const [chatHasUnread, setChatHasUnread] = useState(false);
  useEffect(() => {
    if (!isChatbotEnabled) return undefined;
    const onUnread = (event) => setChatHasUnread(Boolean(event?.detail));
    window.addEventListener(CHAT_UNREAD_EVENT, onUnread);
    return () => window.removeEventListener(CHAT_UNREAD_EVENT, onUnread);
  }, []);
  const [collectionCategories, setCollectionCategories] = useState(DEFAULT_COLLECTION_CATEGORIES);
  const [collectionCategoryCounts, setCollectionCategoryCounts] = useState({});
  const [showAttachedBar, setShowAttachedBar] = useState(true);
  const hasLoadedCollectionCategories = useRef(false);
  const categorySidebarCloseRef = useRef(null);
  const isAdminRoute = location.pathname.startsWith("/admin");

  const [storeIcons, setStoreIcons] = useState({
    home: "🏠",
    categories: "📚",
    wishlist: "❤️",
    cart: "🛒",
    profile: "👤",
    search: "🔍"
  });
  const [enableCurrentLocation, setEnableCurrentLocation] = useState(true);

  // Fetch public settings / icons
  useEffect(() => {
    let active = true;
    const fetchIcons = () => {
      axios
        .get("/api/settings/public")
        .then((res) => {
          if (active) {
            if (res.data?.storeIcons) {
              setStoreIcons(res.data.storeIcons);
            }
            if (res.data?.enableCurrentLocation !== undefined) {
              setEnableCurrentLocation(res.data.enableCurrentLocation);
            }
          }
        })
        .catch(() => { });
    };

    fetchIcons();
    window.addEventListener("siteSettingsUpdated", fetchIcons);
    return () => {
      active = false;
      window.removeEventListener("siteSettingsUpdated", fetchIcons);
    };
  }, []);

  const renderIcon = (type, customValue) => {
    const isDefault =
      !customValue ||
      (type === "home" && customValue === "🏠") ||
      (type === "categories" && customValue === "📚") ||
      (type === "wishlist" && customValue === "❤️") ||
      (type === "cart" && customValue === "🛒") ||
      (type === "profile" && customValue === "👤") ||
      (type === "search" && customValue === "🔍");

    if (isDefault) {
      switch (type) {
        case "home":
          return <House size={20} className="lucide-icon" />;
        case "categories":
          return <Grid size={20} className="lucide-icon" />;
        case "wishlist":
          return <Heart size={20} className="lucide-icon" />;
        case "cart":
          return <ShoppingCart size={20} className="lucide-icon" />;
        case "profile":
          return <User size={20} className="lucide-icon" />;
        case "search":
          return <Search size={20} className="lucide-icon" />;
        default:
          return null;
      }
    }
    return <span className="custom-emoji-icon">{customValue}</span>;
  };

  // Performant scroll listener with state guards
  useEffect(() => {
    const handleScroll = () => {
      const currentScrollY = window.scrollY;
      if (currentScrollY > 140) {
        setShowAttachedBar((prev) => {
          if (prev) {
            setIsCollectionFilterMenuOpen(false);
            return false;
          }
          return prev;
        });
      } else if (currentScrollY < 60) {
        setShowAttachedBar((prev) => (!prev ? true : prev));
      }
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    handleScroll();
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  useEffect(() => {
    if (!showAttachedBar) {
      document.documentElement.classList.add("navbar-attached-hidden");
    } else {
      document.documentElement.classList.remove("navbar-attached-hidden");
    }
    return () => {
      document.documentElement.classList.remove("navbar-attached-hidden");
    };
  }, [showAttachedBar]);

  // Synchronize search query with URL params
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const queryFromUrl = params.get("q") || params.get("search") || "";
    if (location.pathname === "/search" || location.pathname === "/ondemand") {
      setSearchQuery(queryFromUrl);
    } else if (location.pathname === "/" && queryFromUrl) {
      setSearchQuery(queryFromUrl);
    } else {
      setSearchQuery("");
    }
  }, [location.pathname, location.search]);

  // Reset transient menus on route navigation
  useEffect(() => {
    setIsMenuOpen(false);
    setIsAddressModalOpen(false);
    setIsCollectionFilterMenuOpen(false);
    setShowAttachedBar(window.scrollY < 140);
  }, [location.pathname, location.search]);

  // Prevent background page scrolling when modal or mobile drawer is open
  useEffect(() => {
    const isAnyModalOpen = Boolean(isAddressModalOpen || addressToDelete !== null || showSignOutModal || isMenuOpen);
    if (!isAnyModalOpen) return;

    const handleEscape = (event) => {
      if (event.key === "Escape") {
        setIsAddressModalOpen(false);
        setAddressToDelete(null);
        setShowSignOutModal(false);
        setIsMenuOpen(false);
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Lets CSS hide the floating chat/WhatsApp buttons, which would sit on top of the menu
    document.body.classList.add("navbar-overlay-open");
    window.addEventListener("keydown", handleEscape);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.body.classList.remove("navbar-overlay-open");
      window.removeEventListener("keydown", handleEscape);
    };
  }, [isAddressModalOpen, addressToDelete, showSignOutModal, isMenuOpen]);

  // Fetch product categories once for collection dropdown
  useEffect(() => {
    if (isAdminRoute || hasLoadedCollectionCategories.current) {
      return undefined;
    }

    let active = true;

    axios
      .get("/api/products", {
        params: {
          page: 1,
          limit: 1,
          sort: "featured",
          category: "All"
        }
      })
      .then((res) => {
        if (!active) return;
        hasLoadedCollectionCategories.current = true;
        if (Array.isArray(res.data?.categories) && res.data.categories.length > 0) {
          setCollectionCategories(res.data.categories);
        }
        if (res.data?.categoryCounts && typeof res.data.categoryCounts === "object") {
          setCollectionCategoryCounts(res.data.categoryCounts);
        }
      })
      .catch(() => {
        if (!active) return;
        hasLoadedCollectionCategories.current = true;
      });

    return () => {
      active = false;
    };
  }, [isAdminRoute]);

  // Escape key handler for address modal
  useEffect(() => {
    if (!isAddressModalOpen) return undefined;

    const handleEscape = (event) => {
      if (event.key === "Escape") {
        setIsAddressModalOpen(false);
      }
    };

    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [isAddressModalOpen]);

  const handleNavClick = useCallback(() => {
    setIsMenuOpen(false);
    setSearchQuery("");
  }, []);

  const loadCatalog = useCallback(() => {
    if (hasLoadedCatalog.current || isAdminRoute) return;
    hasLoadedCatalog.current = true;
    fetchSearchCatalog()
      .then(setCatalogProducts)
      .catch(() => {});
  }, [isAdminRoute]);

  const handleSearchFocus = () => {
    setIsSearchFocused(true);
    loadCatalog();
  };

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target)) {
        setIsSearchFocused(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // The suggestion search is CPU-heavy, so it runs on a short pause in typing rather
  // than on every keystroke; the input itself always updates instantly.
  const [suggestionQuery, setSuggestionQuery] = useState("");
  useEffect(() => {
    const trimmed = searchQuery.trim();
    const delay = trimmed.length < 2 ? 0 : SEARCH_SUGGESTION_DELAY_MS;
    const timer = setTimeout(() => setSuggestionQuery(trimmed), delay);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const searchResults = useMemo(
    () => runSuggestionSearch(suggestionQuery, catalogProducts),
    [suggestionQuery, catalogProducts]
  );
  const isSuggestionPending = suggestionQuery !== searchQuery.trim();

  const navigableItems = useMemo(() => {
    const items = [];
    (searchResults.matchingCategories || []).slice(0, 3).forEach((cat) => {
      items.push({ type: "category", data: cat, url: cat.url });
    });
    (searchResults.matchingPages || []).slice(0, 2).forEach((page) => {
      items.push({ type: "page", data: page, url: page.url });
    });
    (searchResults.matchingProducts || []).slice(0, 5).forEach((product) => {
      items.push({ type: "product", data: product, url: productPath(product) });
    });
    return items;
  }, [searchResults]);

  const handleSearchKeyDown = (e) => {
    if (isOnDemandSearch) return; // no store suggestions on the OnDemand page
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (navigableItems.length > 0) {
        setActiveSuggestionIndex((prev) => (prev + 1) % navigableItems.length);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (navigableItems.length > 0) {
        setActiveSuggestionIndex((prev) => (prev <= 0 ? navigableItems.length - 1 : prev - 1));
      }
    } else if (e.key === "Escape") {
      setIsSearchFocused(false);
      setActiveSuggestionIndex(-1);
    }
  };

  const handleSearchSubmit = (e) => {
    e?.preventDefault?.();
    setIsSearchFocused(false);
    if (isOnDemandSearch) {
      const q = searchQuery.trim();
      navigate(q ? `/ondemand?q=${encodeURIComponent(q)}` : "/ondemand", { replace: true });
      searchInputRef.current?.blur();
      return;
    }
    if (activeSuggestionIndex >= 0 && navigableItems[activeSuggestionIndex]) {
      navigate(navigableItems[activeSuggestionIndex].url);
      setActiveSuggestionIndex(-1);
      return;
    }
    // Enter pressed during the typing pause: search exactly what is in the box now
    const latestResults = isSuggestionPending
      ? runSuggestionSearch(searchQuery.trim(), catalogProducts)
      : searchResults;
    const query = searchQuery.trim();
    if (latestResults.effectiveQuery || query) {
      recordSearchQuery((latestResults.effectiveQuery || query).trim());
    }
    navigate(query ? `/search?q=${encodeURIComponent(query)}` : "/collection");
  };

  const activeCollectionCategory =
    location.pathname === "/collection"
      ? String(new URLSearchParams(location.search).get("category") || "").trim()
      : "";

  const openCollectionCategory = (category) => {
    setIsCollectionFilterMenuOpen(false);
    setSearchQuery("");
    navigate(
      category === "All"
        ? "/collection"
        : `/collection?category=${encodeURIComponent(category)}`
    );
  };

  // Category sidebar: Escape closes it, focus moves in and back, page scroll is locked
  useEffect(() => {
    if (!isCollectionFilterMenuOpen) return undefined;
    const previouslyFocused = document.activeElement;
    const handleEscape = (event) => {
      if (event.key === "Escape") setIsCollectionFilterMenuOpen(false);
    };
    window.addEventListener("keydown", handleEscape);
    // Lets CSS hide the floating chat/WhatsApp buttons and lock page scroll
    document.body.classList.add("category-menu-open");
    categorySidebarCloseRef.current?.focus();
    return () => {
      window.removeEventListener("keydown", handleEscape);
      document.body.classList.remove("category-menu-open");
      if (previouslyFocused && typeof previouslyFocused.focus === "function") {
        previouslyFocused.focus();
      }
    };
  }, [isCollectionFilterMenuOpen]);

  const handleSectionNav = (sectionKey) => {
    setSearchQuery("");
    const targetId = `home-section-${sectionKey}`;
    if (location.pathname === "/") {
      document.querySelectorAll(".home-section-highlighted").forEach((el) => {
        el.classList.remove("home-section-highlighted");
      });

      const elem = document.getElementById(targetId);
      if (elem) {
        const header =
          document.querySelector(".navbar-container") || document.querySelector("header");
        const navbarHeight = header ? header.getBoundingClientRect().height : 120;
        const elementPosition = elem.getBoundingClientRect().top + window.pageYOffset;
        const offsetPosition = Math.max(0, elementPosition - navbarHeight - 16);

        window.scrollTo({
          top: offsetPosition,
          behavior: "smooth"
        });

        void elem.offsetWidth;
        elem.classList.add("home-section-highlighted");
      }
    } else {
      navigate(`/?scrollTo=${sectionKey}`);
    }
  };

  // Memoized values for performance
  const activeAddress = useMemo(
    () => selectedAddress || addresses[0] || null,
    [selectedAddress, addresses]
  );

  const deliveryLine1 = "Deliver to";
  const deliveryLine2 = useMemo(() => {
    if (!activeAddress) return "Select your address";
    return (
      activeAddress.address ||
      getAddressLocationText(activeAddress) ||
      "Saved address"
    );
  }, [activeAddress]);

  // Store items plus OnDemand bundles in the cart (each bundle counts as one)
  const onDemandCart = useOnDemandCart();
  const onDemandBundleCount = onDemandCart.bundles.length;
  const totalCartCount = useMemo(
    () => cartItems.reduce((sum, item) => sum + (Number(item.quantity) || 1), 0) + onDemandBundleCount,
    [cartItems, onDemandBundleCount]
  );

  const linkClassName = ({ isActive }) =>
    `navbar-link navbar-outline${isActive ? " navbar-link-active" : ""}`;

  // Address modal navigation handlers
  const handleAddNewAddressRedirect = () => {
    setIsAddressModalOpen(false);
    if (user) {
      navigate("/account?addNewAddress=true#manage-address", {
        state: { targetSection: "manage-address", action: "add-address" }
      });
      window.dispatchEvent(new CustomEvent("addNewAccountAddress"));
    } else {
      navigate(
        `/login?redirect=${encodeURIComponent("/account?addNewAddress=true#manage-address")}`
      );
    }
  };

  const handleUseCurrentLocationRedirect = () => {
    setIsAddressModalOpen(false);
    if (user) {
      navigate("/account?useCurrentLocation=true#manage-address", {
        state: { targetSection: "manage-address", action: "use-current-location" }
      });
      window.dispatchEvent(new CustomEvent("useCurrentLocationAccountAddress"));
    } else {
      navigate(
        `/login?redirect=${encodeURIComponent("/account?useCurrentLocation=true#manage-address")}`
      );
    }
  };

  const handleOpenEditAddressForm = (index) => {
    setIsAddressModalOpen(false);
    if (user) {
      navigate(`/account?editAddress=${index}#manage-address`, {
        state: { targetSection: "manage-address", editAddressIndex: index }
      });
      window.dispatchEvent(
        new CustomEvent("editAccountAddress", {
          detail: { index }
        })
      );
    } else {
      navigate(
        `/login?redirect=${encodeURIComponent(`/account?editAddress=${index}#manage-address`)}`
      );
    }
  };

  const handleManageAddressesRedirect = () => {
    setIsAddressModalOpen(false);
    if (user) {
      navigate("/account#manage-address", { state: { targetSection: "manage-address" } });
      setTimeout(() => {
        const el = document.getElementById("manage-address");
        if (el) {
          const navOffset = 140;
          const elementPosition = el.getBoundingClientRect().top + window.pageYOffset;
          window.scrollTo({
            top: Math.max(0, elementPosition - navOffset),
            behavior: "smooth"
          });
          el.classList.add("my-account-panel-highlight");
          setTimeout(() => el.classList.remove("my-account-panel-highlight"), 2500);
        }
      }, 50);
    } else {
      navigate("/login?redirect=/account");
    }
  };

  return (
    <>
      <nav
        className={`navbar${bannerActive ? " banner-active" : ""}${isAdminRoute ? " admin-navbar-mode" : ""
          }`}
      >
        {!isAdminRoute && (
          <div className="navbar-top">
            <div className="navbar-inner">
              <Link to="/" className="navbar-logo navbar-outline" onClick={handleNavClick}>
                <img
                  src="/logo-nav.webp"
                  alt="Digital Sanskrit Guru"
                  className="navbar-logo-img"
                  width="223"
                  height="108"
                  fetchPriority="high"
                />
              </Link>

              <button
                type="button"
                className="navbar-location navbar-location-btn navbar-outline"
                onClick={() => setIsAddressModalOpen(true)}
              >
                <span
                  className="navbar-location-icon"
                  aria-hidden="true"
                  style={{ display: "inline-flex", alignItems: "center", justifyContent: "center" }}
                >
                  <MapPin size={18} className="lucide-icon" />
                </span>
                <span className="navbar-location-text">
                  <span className="navbar-location-label">{deliveryLine1}</span>
                  <span className="navbar-location-value">{deliveryLine2}</span>
                </span>
              </button>

              <div className="navbar-search-outer" ref={searchContainerRef}>
                <form className="navbar-search-wrap" onSubmit={handleSearchSubmit}>
                  <input
                    ref={searchInputRef}
                    className="navbar-search"
                    placeholder={isOnDemandSearch ? "Search OnDemand by name, teacher, topic or genre" : "Search products, courses, and topics"}
                    aria-label={isOnDemandSearch ? "Search OnDemand products" : "Search products, courses, and topics"}
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      if (isOnDemandSearch) {
                        // Results update on the page as you type; keepScroll stops each keystroke
                        // from sending the page back to the top
                        const q = e.target.value.trim();
                        navigate(q ? `/ondemand?q=${encodeURIComponent(q)}` : "/ondemand", {
                          replace: true,
                          state: { keepScroll: true }
                        });
                        return;
                      }
                      if (!hasLoadedCatalog.current) loadCatalog();
                      setIsSearchFocused(true);
                      setActiveSuggestionIndex(-1);
                    }}
                    onFocus={handleSearchFocus}
                    onKeyDown={handleSearchKeyDown}
                  />
                  {searchQuery ? (
                    <button
                      type="button"
                      className="navbar-search-clear-btn"
                      aria-label="Clear search"
                      title="Clear search"
                      onClick={() => {
                        setSearchQuery("");
                        setIsSearchFocused(false);
                        if (location.pathname === "/search") {
                          navigate("/collection");
                        } else if (isOnDemandSearch) {
                          navigate("/ondemand", { replace: true });
                        } else if (searchInputRef.current) {
                          searchInputRef.current.focus();
                        }
                      }}
                    >
                      <X size={16} />
                    </button>
                  ) : null}
                  <button type="submit" className="navbar-search-btn" aria-label="Search">
                    <span className="navbar-search-btn-icon" aria-hidden="true">
                      {renderIcon("search", storeIcons.search)}
                    </span>
                  </button>
                </form>

                {isSearchFocused && !isOnDemandSearch && searchQuery.trim().length >= 2 && (
                  <div className="navbar-search-dropdown" role="listbox">
                    {/* Multilingual Indic AI Recognition Banner */}
                    {searchResults.isIndicSearch && searchResults.detectedLanguage && (
                      <div className="navbar-search-multilingual-banner">
                        <div className="navbar-search-multilingual-text">
                          <span className="navbar-search-lang-pill">
                            <Globe size={13} className="navbar-search-lang-icon" />
                            {searchResults.detectedLanguage.name} Recognized
                          </span>
                          <span className="navbar-search-lang-detail">
                            &ldquo;{searchResults.query}&rdquo; &rarr; <strong>{searchResults.effectiveQuery}</strong>
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Auto-Correction Notice Banner */}
                    {searchResults.isAutoCorrected && searchResults.autoCorrection && (
                      <div className="navbar-search-autocorrect-banner">
                        <div className="navbar-search-autocorrect-text">
                          <Sparkles size={14} className="navbar-search-autocorrect-icon" />
                          <span>
                            Showing results for <strong>{searchResults.effectiveQuery}</strong>
                            <span className="navbar-search-original-note">
                              {" "}(corrected from &ldquo;{searchResults.query}&rdquo;)
                            </span>
                          </span>
                        </div>
                        <button
                          type="button"
                          className="navbar-search-original-btn"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            navigate(`/search?q=${encodeURIComponent(searchResults.query)}&no_correct=1`);
                            setIsSearchFocused(false);
                          }}
                        >
                          Search &ldquo;{searchResults.query}&rdquo; instead
                        </button>
                      </div>
                    )}

                    {/* Section 1: Matching Categories & Formats */}
                    {searchResults.matchingCategories.length > 0 && (
                      <div className="navbar-search-section">
                        <div className="navbar-search-section-header">
                          <Grid size={13} />
                          <span>Categories & Formats</span>
                        </div>
                        <div className="navbar-search-category-chips">
                          {searchResults.matchingCategories.slice(0, 3).map((cat) => (
                            <button
                              key={cat.name}
                              type="button"
                              className="navbar-search-category-chip"
                              onMouseDown={() => {
                                navigate(cat.url);
                                setIsSearchFocused(false);
                              }}
                            >
                              <span className="navbar-search-cat-icon"><CategoryIcon category={cat.name} size={14} aria-hidden="true" /></span>
                              <span className="navbar-search-cat-name">{cat.name}</span>
                              {cat.count > 0 && (
                                <span className="navbar-search-cat-count">({cat.count})</span>
                              )}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Section 2: Website Pages, FAQ & Help */}
                    {searchResults.matchingPages.length > 0 && (
                      <div className="navbar-search-section">
                        <div className="navbar-search-section-header">
                          <BookOpen size={13} />
                          <span>Website Pages & Help</span>
                        </div>
                        <div className="navbar-search-pages-list">
                          {searchResults.matchingPages.slice(0, 2).map((page) => (
                            <div
                              key={page.id}
                              className="navbar-search-page-item"
                              onMouseDown={() => {
                                navigate(page.url);
                                setIsSearchFocused(false);
                              }}
                            >
                              <div className="navbar-search-page-icon-wrap">
                                {page.icon === "Truck" && <Truck size={15} />}
                                {page.icon === "BookOpen" && <BookOpen size={15} />}
                                {page.icon === "HelpCircle" && <HelpCircle size={15} />}
                                {page.icon === "Mail" && <Mail size={15} />}
                                {page.icon === "Package" && <Package size={15} />}
                                {page.icon === "User" && <User size={15} />}
                                {page.icon === "Heart" && <Heart size={15} />}
                                {page.icon === "ShoppingCart" && <ShoppingCart size={15} />}
                                {page.icon === "Gift" && <Gift size={15} />}
                                {page.icon === "Info" && <Info size={15} />}
                                {page.icon === "Shield" && <Shield size={15} />}
                                {page.icon === "FileText" && <FileText size={15} />}
                              </div>
                              <div className="navbar-search-page-info">
                                <div className="navbar-search-page-title-row">
                                  <span className="navbar-search-page-title">{page.title}</span>
                                  {page.badge && (
                                    <span className="navbar-search-page-badge">{page.badge}</span>
                                  )}
                                </div>
                                <p className="navbar-search-page-desc">{page.description}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Section 3: Matching Products */}
                    {searchResults.matchingProducts.length > 0 ? (
                      <div className="navbar-search-section">
                        <div className="navbar-search-section-header">
                          <Package size={13} />
                          <span>Products ({searchResults.totalProductsCount})</span>
                        </div>
                        <div className="navbar-search-dropdown-results">
                          {searchResults.matchingProducts.slice(0, 5).map((product, idx) => (
                            <div
                              key={product._id}
                              role="option"
                              aria-selected={activeSuggestionIndex === idx}
                              className={`navbar-search-dropdown-item ${activeSuggestionIndex === idx ? "active" : ""}`}
                              onMouseDown={() => {
                                navigate(productPath(product));
                                setIsSearchFocused(false);
                              }}
                            >
                              <div className="navbar-search-item-thumb">
                                {product.image ? (
                                  <img src={product.image} alt={product.name} />
                                ) : (
                                  <span className="navbar-search-item-placeholder" aria-hidden="true"><BookOpen size={18} /></span>
                                )}
                              </div>
                              <div className="navbar-search-item-info">
                                <span className="navbar-search-item-title">{product.name}</span>
                                <div className="navbar-search-item-meta">
                                  <span className="navbar-search-item-cat">{product.category || "General"}</span>
                                  {product._matchReason && (
                                    <span className="navbar-search-item-reason">{product._matchReason}</span>
                                  )}
                                  {product.price !== undefined && (
                                    <span className="navbar-search-item-price">
                                      {/* Same price and currency as the product cards, for the visitor's country */}
                                      {isOptionsParent(product) ? "From " : ""}
                                      {formatResolvedPrice(getProductPriceDetails(product, activeAddress?.country))}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                        <div
                          className="navbar-search-dropdown-footer"
                          onMouseDown={() => {
                            // Preserve the visitor's language just as Enter does. The
                            // results page still computes the local catalogue matches.
                            const query = isRelatedSearchEnabled ? searchQuery.trim() : searchResults.effectiveQuery;
                            navigate(`/search?q=${encodeURIComponent(query)}`);
                            setIsSearchFocused(false);
                          }}
                        >
                          <span>
                            View all {searchResults.totalResultsCount} results for &ldquo;{searchResults.effectiveQuery}&rdquo;
                          </span>
                          <ChevronRight size={14} />
                        </div>
                      </div>
                    ) : (
                      !isSuggestionPending &&
                      searchResults.matchingCategories.length === 0 && searchResults.matchingPages.length === 0 && (
                        <div className="navbar-search-dropdown-empty">
                          <p>No matching catalog products or website pages found for &ldquo;{searchQuery}&rdquo;</p>
                          {isRelatedSearchEnabled && getOverviewQuery(searchQuery) && (
                            <button type="button" className="navbar-search-empty-btn" onClick={handleSearchSubmit}>
                              {isSearchOverviewEnabled ? "Search with AI and other Vyoma sites" : "Search other Vyoma sites"}
                            </button>
                          )}
                          <button
                            type="button"
                            className="navbar-search-empty-btn"
                            onMouseDown={() => {
                              navigate(`/collection`);
                              setIsSearchFocused(false);
                            }}
                          >
                            Browse All Categories &rarr;
                          </button>
                        </div>
                      )
                    )}
                  </div>
                )}
              </div>

              <div className="navbar-right">
                {user ? (
                  <Link
                    className="navbar-account navbar-outline"
                    to="/account"
                    onClick={handleNavClick}
                  >
                    <span className="navbar-account-line1">Hello, {user.name}</span>
                    <span className="navbar-account-line2">Your Account</span>
                  </Link>
                ) : (
                  <Link
                    className="navbar-account navbar-outline"
                    to="/login"
                    onClick={handleNavClick}
                  >
                    <span className="navbar-account-line1">Hello, Sign in</span>
                    <span className="navbar-account-line2">Account & Lists</span>
                  </Link>
                )}

                <Link
                  className="navbar-orders navbar-outline"
                  to="/my-orders"
                  onClick={handleNavClick}
                >
                  <span className="navbar-account-line1">Returns</span>
                  <span className="navbar-account-line2">& Orders</span>
                </Link>

                <Link
                  className="navbar-orders navbar-outline"
                  to="/faq"
                  onClick={handleNavClick}
                >
                  <span className="navbar-account-line1">Help</span>
                  <span className="navbar-account-line2">& FAQs</span>
                </Link>

                <Link
                  className="navbar-cart navbar-outline"
                  to="/cart"
                  onClick={handleNavClick}
                >
                  <span className="navbar-cart-icon" aria-hidden="true">
                    {renderIcon("cart", storeIcons.cart)}
                  </span>
                  <span className="navbar-cart-label">Cart</span>
                  <span key={totalCartCount} className="navbar-badge ux-count-pop">{totalCartCount}</span>
                </Link>

                <button
                  type="button"
                  className="navbar-menu-toggle navbar-outline"
                  aria-expanded={isMenuOpen}
                  aria-controls="navbar-subbar-links"
                  aria-label={isMenuOpen ? "Close menu" : "Open menu"}
                  onClick={() => setIsMenuOpen((current) => !current)}
                >
                  <span className="navbar-menu-icon" aria-hidden="true">
                    {isMenuOpen ? (
                      <X size={20} className="lucide-icon" />
                    ) : (
                      <Menu size={20} className="lucide-icon" />
                    )}
                  </span>
                  <span className="navbar-menu-text">{isMenuOpen ? "Close" : "Menu"}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        <div
          className={`navbar-attached-bar ${!showAttachedBar && !isAdminRoute ? "navbar-attached-bar-hidden" : ""
            }`}
        >
          <div className="navbar-inner navbar-attached-bar-inner">
            <div className="navbar-attached-bar-start">
              {isAdminRoute ? (
                <>
                  <Link
                    to="/"
                    className="navbar-quick-nav-btn"
                    style={{ fontWeight: 700, color: "#f59e0b" }}
                  >
                    ← Storefront
                  </Link>
                  {/* Print-shop accounts: only their Print queue */}
                  {user?.adminRole === "Printer" && Number(user?.adminLevel) === 2 ? (
                    <NavLink
                      to="/admin/print-queue"
                      className={({ isActive }) => `navbar-quick-nav-btn${isActive ? " active" : ""}`}
                    >
                      Print Queue
                    </NavLink>
                  ) : (
                  <>
                  <NavLink
                    to="/admin"
                    end
                    className={({ isActive }) =>
                      `navbar-quick-nav-btn${isActive ? " active" : ""}`
                    }
                  >
                    Dashboard
                  </NavLink>
                  <NavLink
                    to="/admin/sales-dashboard"
                    className={({ isActive }) =>
                      `navbar-quick-nav-btn${isActive ? " active" : ""}`
                    }
                  >
                    Sales Analytics
                  </NavLink>
                  <NavLink
                    to="/admin/orders"
                    className={({ isActive }) =>
                      `navbar-quick-nav-btn${isActive ? " active" : ""}`
                    }
                  >
                    Orders
                  </NavLink>
                  <NavLink
                    to="/admin/products"
                    className={({ isActive }) =>
                      `navbar-quick-nav-btn${isActive ? " active" : ""}`
                    }
                  >
                    Warehouse
                  </NavLink>
                  <NavLink
                    to="/admin/users"
                    className={({ isActive }) =>
                      `navbar-quick-nav-btn${isActive ? " active" : ""}`
                    }
                  >
                    Users
                  </NavLink>
                  </>
                  )}
                </>
              ) : (
                <>
                  {location.pathname !== "/collection" && (
                    <button
                      type="button"
                      className="navbar-collection-menu-btn"
                      aria-label="Open collection filters"
                      aria-expanded={isCollectionFilterMenuOpen}
                      onClick={() => setIsCollectionFilterMenuOpen((current) => !current)}
                    >
                      <Menu size={16} className="lucide-icon" style={{ marginRight: "6px" }} />
                      <span className="navbar-collection-menu-text">All</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="navbar-quick-nav-btn"
                    onClick={() => handleSectionNav("top-rated")}
                  >
                    Top Rated
                  </button>
                  <button
                    type="button"
                    className="navbar-quick-nav-btn"
                    onClick={() => handleSectionNav("new-arrivals")}
                  >
                    New Arrivals
                  </button>
                  <button
                    type="button"
                    className="navbar-quick-nav-btn"
                    onClick={() => handleSectionNav("budget-picks")}
                  >
                    Budget Picks
                  </button>
                  {isOnDemandEnabled && (
                    <button
                      type="button"
                      className="navbar-quick-nav-btn"
                      onClick={() => navigate("/ondemand")}
                    >
                      OnDemand
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
        {!isAdminRoute && isCollectionFilterMenuOpen && typeof document !== "undefined"
          ? createPortal(
          <div className="category-sidebar-root">
            <button
              type="button"
              className="category-sidebar-backdrop"
              aria-label="Close categories"
              tabIndex={-1}
              onClick={() => setIsCollectionFilterMenuOpen(false)}
            />
            <aside
              className="category-sidebar"
              role="dialog"
              aria-modal="true"
              aria-labelledby="category-sidebar-title"
            >
              <div className="category-sidebar-top">
                <span className="category-sidebar-greeting">
                  <User size={20} aria-hidden="true" />
                  {user ? `Hello, ${user.name}` : "Hello, Sign in"}
                </span>
                <button
                  type="button"
                  ref={categorySidebarCloseRef}
                  className="category-sidebar-close"
                  aria-label="Close categories"
                  onClick={() => setIsCollectionFilterMenuOpen(false)}
                >
                  <X size={22} aria-hidden="true" />
                </button>
              </div>
              <div className="category-sidebar-scroll">
              <div className="navbar-collection-filter-head">
                <strong className="navbar-collection-filter-title" id="category-sidebar-title">
                  <LayoutGrid size={17} aria-hidden="true" />
                  Shop by category
                </strong>
              </div>
              <div className="navbar-collection-filter-list">
                <button
                  type="button"
                  className={`navbar-collection-filter-item is-all${location.pathname === "/collection" && !activeCollectionCategory ? " is-current" : ""}`}
                  onClick={() => openCollectionCategory("All")}
                >
                  <span className="navbar-collection-filter-icon" aria-hidden="true">
                    <Grid size={18} />
                  </span>
                  <span className="navbar-collection-filter-text">
                    <span className="navbar-collection-filter-name">All products</span>
                    {collectionCategoryCounts.All ? (
                      <span className="navbar-collection-filter-count">{collectionCategoryCounts.All} items</span>
                    ) : null}
                  </span>
                  <ChevronRight size={18} className="navbar-collection-filter-chevron" aria-hidden="true" />
                </button>
                {collectionCategories
                  .filter((category) => category !== "All")
                  .map((category) => {
                    const CategoryIcon = getCategoryIcon(category);
                    const count = Number(collectionCategoryCounts[category] || 0);
                    const isCurrent = activeCollectionCategory === category;
                    return (
                      <button
                        key={category}
                        type="button"
                        className={`navbar-collection-filter-item${isCurrent ? " is-current" : ""}`}
                        aria-current={isCurrent ? "page" : undefined}
                        onClick={() => openCollectionCategory(category)}
                      >
                        <span className="navbar-collection-filter-icon" aria-hidden="true">
                          <CategoryIcon size={18} />
                        </span>
                        <span className="navbar-collection-filter-text">
                          <span className="navbar-collection-filter-name">{category}</span>
                          {count > 0 && (
                            <span className="navbar-collection-filter-count">
                              {count} {count === 1 ? "item" : "items"}
                            </span>
                          )}
                        </span>
                        <ChevronRight size={18} className="navbar-collection-filter-chevron" aria-hidden="true" />
                      </button>
                    );
                  })}
              </div>
              <div className="navbar-collection-filter-head category-sidebar-section">
                <strong className="navbar-collection-filter-title">
                  <Sparkles size={17} aria-hidden="true" />
                  Highlights
                </strong>
              </div>
              <div className="navbar-collection-filter-list category-sidebar-links">
                {[
                  ["top-rated", "Top Rated"],
                  ["new-arrivals", "New Arrivals"],
                  ["budget-picks", "Budget Picks"]
                ].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className="navbar-collection-filter-item"
                    onClick={() => {
                      setIsCollectionFilterMenuOpen(false);
                      handleSectionNav(key);
                    }}
                  >
                    <span className="navbar-collection-filter-name">{label}</span>
                    <ChevronRight size={18} className="navbar-collection-filter-chevron" aria-hidden="true" />
                  </button>
                ))}
              </div>
              </div>
            </aside>
          </div>,
          document.body
        )
          : null}

        {/* Saved Delivery Addresses Modal */}
        {isAddressModalOpen &&
          typeof document !== "undefined" &&
          createPortal(
            <div
              className="navbar-address-modal-backdrop"
              onClick={() => setIsAddressModalOpen(false)}
              role="presentation"
            >
            <div
              className="navbar-address-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="navbar-address-modal-title"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="navbar-address-modal-head">
                <div>
                  <h3 id="navbar-address-modal-title">
                    <span className="navbar-address-modal-head-icon" aria-hidden="true">
                      <MapPin size={20} />
                    </span>
                    Select Delivery Address
                  </h3>
                  <p className="navbar-address-modal-subtitle">
                    Choose a location to see product availability & delivery charges
                  </p>
                </div>
                <button
                  type="button"
                  className="navbar-address-modal-close-btn"
                  onClick={() => setIsAddressModalOpen(false)}
                  aria-label="Close"
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>

              {enableCurrentLocation && (
                <div className="navbar-address-current-location">
                  <button
                    type="button"
                    className="navbar-address-current-location-btn"
                    onClick={handleUseCurrentLocationRedirect}
                  >
                    <span className="navbar-location-gps-icon"><LocateFixed size={18} aria-hidden="true" /></span>
                    <span className="navbar-location-btn-text">
                      <strong>Use my current location</strong>
                      <span>Detect automatically with GPS</span>
                    </span>
                    <ChevronRight size={18} className="navbar-location-chevron" aria-hidden="true" />
                  </button>
                </div>
              )}

              {addresses.length > 0 ? (
                <div className="navbar-address-options" role="radiogroup" aria-label="Saved addresses">
                  {addresses.map((item, index) => {
                    const isSelected = selectedIndex === index;
                    const fullAddress = getAddressDisplayText(item);
                    const labelText = item.label === "Work" || item.label === "Other" ? item.label : "Home";
                    const menuOpen = addressMenu?.index === index;
                    const who = item.name || "this address";
                    const chooseAddress = () => {
                      selectAddress(index);
                      setIsAddressModalOpen(false);
                    };
                    return (
                      <div
                        key={`${item.name}-${item.pincode}-${index}`}
                        className={`navbar-address-option ${isSelected ? "active" : ""} ${menuOpen ? "menu-open" : ""}`}
                        role="radio"
                        aria-checked={isSelected}
                        tabIndex={0}
                        onClick={chooseAddress}
                        onKeyDown={(event) => {
                          if (event.target !== event.currentTarget) return;
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            chooseAddress();
                          }
                        }}
                      >
                        <span className={`navbar-address-radio-dot ${isSelected ? "checked" : ""}`} aria-hidden="true" />

                        <div className="navbar-address-body">
                          <div className="navbar-address-line1">
                            <strong className="navbar-address-user-name">{item.name || "Address"}</strong>
                            <span className="navbar-address-label-text">· {labelText}</span>
                            {item.isDefault ? <span className="navbar-address-badge default">Default</span> : null}
                          </div>
                          <p className="navbar-address-text" title={fullAddress}>
                            {fullAddress || "Location details not available"}
                          </p>
                        </div>

                        <div className="navbar-address-more" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="navbar-address-more-btn"
                            aria-label={`More options for ${who}`}
                            aria-haspopup="menu"
                            aria-expanded={menuOpen}
                            onClick={(event) => {
                              if (menuOpen) {
                                setAddressMenu(null);
                                return;
                              }
                              const list = event.currentTarget.closest(".navbar-address-options");
                              const btn = event.currentTarget.getBoundingClientRect();
                              const bottom = list ? list.getBoundingClientRect().bottom : window.innerHeight;
                              setAddressMenu({ index, up: btn.bottom + 140 > bottom });
                            }}
                          >
                            <MoreHorizontal size={18} aria-hidden="true" />
                          </button>
                          {menuOpen ? (
                            <div className={`navbar-address-menu ${addressMenu.up ? "up" : ""}`} role="menu">
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setAddressMenu(null);
                                  handleOpenEditAddressForm(index);
                                }}
                              >
                                <Pencil size={14} aria-hidden="true" />Edit
                              </button>
                              {!item.isDefault ? (
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setAddressMenu(null);
                                    setDefaultAddress(index);
                                  }}
                                >
                                  <Star size={14} aria-hidden="true" />Make default
                                </button>
                              ) : null}
                              <button
                                type="button"
                                role="menuitem"
                                className="danger"
                                onClick={() => {
                                  setAddressMenu(null);
                                  setAddressToDelete({ index, address: item });
                                }}
                              >
                                <Trash2 size={14} aria-hidden="true" />Delete
                              </button>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="navbar-address-empty">
                  <div className="navbar-address-empty-icon"><MapPin size={36} aria-hidden="true" /></div>
                  <p>No saved addresses yet.</p>
                  <span>Add a delivery address to enable quick location selection.</span>
                </div>
              )}

              <div className="navbar-address-modal-actions">
                <button
                  type="button"
                  className="navbar-address-add-btn"
                  onClick={handleAddNewAddressRedirect}
                >
                  <span>＋</span> Add a New Address
                </button>
                <button
                  type="button"
                  className="navbar-address-manage-btn"
                  onClick={handleManageAddressesRedirect}
                >
                  <Settings size={15} className="ui-inline-icon" aria-hidden="true" />Manage Addresses
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

        {/* Delete Address Confirmation Popup Modal */}
        {addressToDelete !== null &&
          typeof document !== "undefined" &&
          createPortal(
            <div
              className="address-delete-modal-backdrop"
              onClick={() => setAddressToDelete(null)}
              role="dialog"
              aria-modal="true"
              aria-labelledby="navbar-delete-address-modal-title"
            >
              <div
                className="address-delete-modal-card"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="address-delete-modal-icon-wrap">
                  <Trash2 size={24} aria-hidden="true" />
                </div>
                <h3 id="navbar-delete-address-modal-title" className="address-delete-modal-title">Delete Address?</h3>
                <p className="address-delete-modal-desc">
                  Are you sure you want to delete this delivery address? This action cannot be undone.
                </p>

                {addressToDelete.address && (
                  <div className="address-delete-preview-box">
                    <div style={{ fontWeight: 700, marginBottom: "3px" }}>
                      {addressToDelete.address.name}{" "}
                      {addressToDelete.address.phone ? `(${addressToDelete.address.phone})` : ""}
                    </div>
                    <div>{addressToDelete.address.address}</div>
                    <div>{getAddressLocationText(addressToDelete.address)}</div>
                  </div>
                )}

                <div className="address-delete-modal-actions">
                  <button
                    type="button"
                    className="address-delete-btn-cancel"
                    onClick={() => setAddressToDelete(null)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="address-delete-btn-confirm"
                    onClick={() => {
                      removeAddress(addressToDelete.index);
                      setAddressToDelete(null);
                      if (showToast) {
                        showToast("Deleted", "success");
                      }
                    }}
                  >
                    Delete
                  </button>
                </div>
              </div>
            </div>,
            document.body
          )}

        {/* Sign Out Confirmation Popup Modal */}
        {showSignOutModal &&
          typeof document !== "undefined" &&
          createPortal(
            <div
              className="address-delete-modal-backdrop"
              onClick={() => setShowSignOutModal(false)}
              role="dialog"
              aria-modal="true"
              aria-labelledby="navbar-signout-modal-title"
            >
              <div
                className="address-delete-modal-card"
                onClick={(e) => e.stopPropagation()}
              >
                <div
                  className="address-delete-modal-icon-wrap"
                  style={{
                    backgroundColor: "rgba(239, 68, 68, 0.12)",
                    color: "#ef4444"
                  }}
                >
                  <LogOut size={26} />
                </div>
                <h3 id="navbar-signout-modal-title" className="address-delete-modal-title">
                  Sign Out?
                </h3>
                <p className="address-delete-modal-desc">
                  Are you sure you want to sign out of <strong>{user?.name || "your account"}</strong>?
                </p>

                <div className="address-delete-modal-actions">
                  <button
                    type="button"
                    className="address-delete-btn-cancel"
                    onClick={() => setShowSignOutModal(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="address-delete-btn-confirm"
                    style={{
                      backgroundColor: "#ef4444",
                      borderColor: "#ef4444",
                      boxShadow: "0 4px 14px rgba(239, 68, 68, 0.25)"
                    }}
                    onClick={() => {
                      setShowSignOutModal(false);
                      logout();
                      if (showToast) {
                        showToast("Signed out successfully", "info");
                      }
                    }}
                  >
                    Sign Out
                  </button>
                </div>
              </div>
            </div>,
            document.body
          )}
      </nav>

      {/* Mobile Bottom Navigation Bar */}
      <div className="navbar-mobile-bottom-bar">
        <NavLink
          to="/"
          className={({ isActive }) => `mobile-bottom-item${isActive ? " active" : ""}`}
          end
          onClick={handleNavClick}
        >
          <span className="mobile-bottom-icon">{renderIcon("home", storeIcons.home)}</span>
          <span className="mobile-bottom-label">Home</span>
        </NavLink>
        <button
          type="button"
          className={`mobile-bottom-item${isCollectionFilterMenuOpen ? " active" : ""}`}
          onClick={() => {
            setIsCollectionFilterMenuOpen((prev) => !prev);
            setSearchQuery("");
            if (location.pathname !== "/collection") {
              navigate("/collection");
            }
          }}
        >
          <span className="mobile-bottom-icon">
            {renderIcon("categories", storeIcons.categories)}
          </span>
          <span className="mobile-bottom-label">Categories</span>
        </button>
        {isChatbotEnabled && !location.pathname.startsWith("/admin") ? (
          <button
            type="button"
            className="mobile-bottom-item mobile-bottom-ai"
            onClick={() => {
              setIsMenuOpen(false);
              openChatAssistant();
            }}
            aria-label={chatHasUnread ? "Ask AI (new reply)" : "Ask AI"}
          >
            <div className="mobile-bottom-cart-wrap">
              <span className="mobile-bottom-icon">
                <Bot size={20} className="lucide-icon" aria-hidden="true" />
              </span>
              {chatHasUnread ? <span className="mobile-bottom-dot" aria-hidden="true" /> : null}
            </div>
            <span className="mobile-bottom-label">Ask AI</span>
          </button>
        ) : null}
        <NavLink
          to="/wishlist"
          className={({ isActive }) => `mobile-bottom-item${isActive ? " active" : ""}`}
          onClick={handleNavClick}
        >
          <div className="mobile-bottom-cart-wrap">
            <span className="mobile-bottom-icon">
              {renderIcon("wishlist", storeIcons.wishlist)}
            </span>
            {wishlistCount > 0 ? (
              <span className="mobile-bottom-badge">{wishlistCount}</span>
            ) : null}
          </div>
          <span className="mobile-bottom-label">Wishlist</span>
        </NavLink>
        <NavLink
          to={user ? "/account" : "/login"}
          className={({ isActive }) => `mobile-bottom-item${isActive ? " active" : ""}`}
          onClick={handleNavClick}
        >
          <span className="mobile-bottom-icon">{renderIcon("profile", storeIcons.profile)}</span>
          <span className="mobile-bottom-label">{user ? "Profile" : "Login"}</span>
        </NavLink>
      </div>

      {/* Mobile Menu Backdrop */}
      {isMenuOpen && (
        <button
          type="button"
          className="navbar-menu-backdrop"
          aria-label="Close navigation menu"
          onClick={() => setIsMenuOpen(false)}
        />
      )}

      {/* Mobile Slide-Out Drawer Subbar */}
      <div className={`navbar-subbar ${isMenuOpen ? "navbar-subbar-open" : ""}`}>
        <div className="navbar-inner navbar-subbar-inner" id="navbar-subbar-links">
          <div className="navbar-subbar-header">
            <span className="navbar-subbar-title">Menu</span>
            <button
              type="button"
              className="navbar-subbar-close"
              onClick={() => setIsMenuOpen(false)}
              aria-label="Close menu"
            >
              <X size={20} aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            className="navbar-mobile-location-card"
            onClick={() => {
              setIsMenuOpen(false);
              setIsAddressModalOpen(true);
            }}
            aria-label="Change delivery location"
          >
            <div className="navbar-mobile-location-icon-badge" aria-hidden="true">
              <MapPin size={15} />
            </div>
            <div className="navbar-mobile-location-info">
              <span className="navbar-mobile-location-kicker">{deliveryLine1}</span>
              <strong className="navbar-mobile-location-address" title={deliveryLine2}>
                {deliveryLine2}
              </strong>
            </div>
            <ChevronRight size={15} className="navbar-mobile-location-arrow" aria-hidden="true" />
          </button>

          <NavLink className={linkClassName} to="/" end onClick={handleNavClick}>
            <House size={18} className="navbar-link-icon" />
            <span>Home</span>
          </NavLink>
          <NavLink className={linkClassName} to="/about" onClick={handleNavClick}>
            <Info size={18} className="navbar-link-icon" />
            <span>About Us</span>
          </NavLink>
          {isOnDemandEnabled && (
            <NavLink className={linkClassName} to="/ondemand" end onClick={handleNavClick}>
              <Usb size={18} className="navbar-link-icon" />
              <span>OnDemand device bundles</span>
            </NavLink>
          )}
          <NavLink className={linkClassName} to="/wishlist" onClick={handleNavClick}>
            <Heart size={18} className="navbar-link-icon" />
            <span>Wishlist</span>
            <span className="navbar-inline-count">{wishlistCount}</span>
          </NavLink>
          {user && (
            <>
              <NavLink className={linkClassName} to="/my-orders" onClick={handleNavClick}>
                <Package size={18} className="navbar-link-icon" />
                <span>My Orders</span>
              </NavLink>
              <NavLink className={linkClassName} to="/my-library" onClick={handleNavClick}>
                <BookOpen size={18} className="navbar-link-icon" />
                <span>My Digital Library</span>
              </NavLink>
              <NavLink className={linkClassName} to="/account" onClick={handleNavClick}>
                <User size={18} className="navbar-link-icon" />
                <span>My Account</span>
              </NavLink>
            </>
          )}
          <NavLink className={linkClassName} to="/faq" onClick={handleNavClick}>
            <HelpCircle size={18} className="navbar-link-icon" />
            <span>FAQ</span>
          </NavLink>
          <NavLink className={linkClassName} to="/contact" onClick={handleNavClick}>
            <Mail size={18} className="navbar-link-icon" />
            <span>Contact Us</span>
          </NavLink>
          {user?.isAdmin && (
            <NavLink className={linkClassName} to="/admin" onClick={handleNavClick}>
              <ShieldCheck size={18} className="navbar-link-icon" />
              <span>Admin Dashboard</span>
            </NavLink>
          )}
          {user ? (
            <button
              type="button"
              className="navbar-link navbar-logout navbar-outline"
              onClick={() => {
                handleNavClick();
                setShowSignOutModal(true);
              }}
            >
              <LogOut size={18} className="navbar-link-icon" />
              <span>Sign Out</span>
            </button>
          ) : (
            <>
              <NavLink className={linkClassName} to="/login" onClick={handleNavClick}>
                <LogIn size={18} className="navbar-link-icon" />
                <span>Login</span>
              </NavLink>
              <NavLink className={linkClassName} to="/register" onClick={handleNavClick}>
                <UserPlus size={18} className="navbar-link-icon" />
                <span>New Customer? Register</span>
              </NavLink>
            </>
          )}
        </div>
      </div>
    </>
  );
}

export default Navbar;
