import { useCallback, useEffect, useState, useRef, useMemo } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import axios from "axios";
import { useCart } from "../hooks/useCart";
import { useAuth } from "../hooks/useAuth";
import { useDeliveryLocation } from "../hooks/useDeliveryLocation";
import { useToast } from "../hooks/useToast";
import { useDialog } from "../hooks/useDialog";
import { useWishlist } from "../hooks/useWishlist";
import "./Product.css";
import { useDigitalOwnership } from "../hooks/useDigitalOwnership";
import { formatCurrencyExact, formatResolvedPrice } from "../utils/currency";
import { getProductPriceDetails, isInternationalCountry } from "../utils/productPricing";
import { isDigitalItem } from "../utils/deliveryPricing";
import { isExternalDelivery } from "../utils/digitalDelivery";
import { getFormatBlurb } from "../utils/formatBlurb";
import { isKindleProduct } from "../utils/kindle";
import {
  isOptionsParent,
  isOptionAvailable,
  pickDefaultOptionId,
  getBuyProduct,
  orderFormatOptions,
  optionLanguages,
  optionDisplayLabel,
  optionsForLanguage,
  optionIdForLanguage
} from "../utils/productOptions";
import { couponsForProduct } from "../utils/couponMatching";
import { useDocumentMetadata } from "../hooks/useDocumentMetadata";
import { htmlToPlainText } from "../utils/plainText";
import { getShownMrp } from "../utils/productMrp";
import { fetchPublicCatalog } from "../utils/productCatalog";
import { getRelatedProducts } from "../utils/recommendationEngine";
import LoadingSpinner from "../components/common/LoadingSpinner";
import DOMPurify from "dompurify";
import {
  Star,
  CheckCircle2,
  ThumbsUp,
  Filter,
  PenLine,
  MessageSquare,
  ShieldCheck,
  Sparkles,
  ChevronDown,
  MessageCircle,
  X,
  Tag,
  Copy,
  Package,
  Smartphone,
  ExternalLink,
  AlertTriangle,
  Gift,
  Info,
  Globe,
  Laptop,
  Mail,
  GraduationCap,
  Check,
  Tablet,
  BookOpen,
  Usb,
  Music,
  Disc3,
  FileText,
  BookMarked,
  Book,
  Truck,
  Clock,
  Zap,
  MonitorSmartphone,
  Minus,
  Plus,
  Camera,
  Maximize2
} from "lucide-react";
import { validatePhoneNumber } from "../utils/phoneValidation";
import {
  COUNTRY_PHONE_CODES,
  getCountryPhoneData
} from "../utils/countryPhoneCodes";
import WhatsAppOtpModal from "../components/common/WhatsAppOtpModal";
import { formatDate } from "../utils/date";
import { MAX_RETAIL_QUANTITY, maxCartQuantity } from "../utils/orderQuantity";
import { applySeoTags } from "../utils/seo";
import { productPath, productUrl } from "../utils/productLink";
import ReviewPhotoPicker from "../components/reviews/ReviewPhotoPicker";
import ProductRow from "../components/product/ProductRow";
import { otherEditions, editionLabelOf } from "../utils/editions";
import ReviewPhotoStrip from "../components/reviews/ReviewPhotoStrip";
import ZoomableImage from "../components/product/ZoomableImage";

const AVATAR_PALETTES = [
  { bg: "rgba(37, 99, 235, 0.12)", text: "#2563eb" }, // Blue
  { bg: "rgba(22, 163, 74, 0.12)", text: "#16a34a" }, // Green
  { bg: "rgba(147, 51, 234, 0.12)", text: "#9333ea" }, // Purple
  { bg: "rgba(217, 119, 6, 0.12)", text: "#d97706" }, // Amber
  { bg: "rgba(225, 29, 72, 0.12)", text: "#e11d48" }, // Rose
  { bg: "rgba(13, 148, 136, 0.12)", text: "#0d9488" }  // Teal
];

function getAvatarColors(name = "") {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  const index = Math.abs(hash) % AVATAR_PALETTES.length;
  return AVATAR_PALETTES[index];
}

const RATING_DESCRIPTIONS = {
  1: "1.0 - Poor",
  2: "2.0 - Below Average",
  3: "3.0 - Average",
  4: "4.0 - Very Good",
  5: "5.0 - Outstanding / Excellent"
};

function getMergedUpgradeOwnedDetails(upgradeCreditItems) {
  if (!Array.isArray(upgradeCreditItems)) return [];
  const map = new Map();
  for (const item of upgradeCreditItems) {
    if (Array.isArray(item?.ownedDetails) && item.ownedDetails.length > 0) {
      for (const od of item.ownedDetails) {
        const name = String(od?.name || "").trim();
        if (!name) continue;
        const prev = map.get(name) || 0;
        map.set(name, Math.round((prev + (Number(od?.amount) || 0)) * 100) / 100);
      }
    } else if (Array.isArray(item?.ownedItems)) {
      for (const nameStr of item.ownedItems) {
        const name = String(nameStr || "").trim();
        if (!name || map.has(name)) continue;
        map.set(name, null);
      }
    }
  }
  return Array.from(map.entries()).map(([name, amount]) => ({ name, amount }));
}

function StarRating({ rating = 0, size = 16, className = "" }) {
  const num = Number(rating || 0);
  return (
    <span
      className={`star-rating-row ${className}`}
      style={{ display: "inline-flex", alignItems: "center", gap: "2px", verticalAlign: "middle" }}
      aria-label={`${num} out of 5 stars`}
    >
      {[1, 2, 3, 4, 5].map((star) => {
        const fillPercent = Math.max(0, Math.min(100, (num - (star - 1)) * 100));
        return (
          <span
            key={star}
            className="star-icon-wrapper"
            style={{
              position: "relative",
              display: "inline-block",
              width: `${size}px`,
              height: `${size}px`,
              lineHeight: 0
            }}
          >
            <Star
              size={size}
              className="star-empty"
              style={{ color: "#cbd5e1", fill: "#e2e8f0" }}
            />
            {fillPercent > 0 && (
              <span
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: `${fillPercent}%`,
                  height: "100%",
                  overflow: "hidden",
                  lineHeight: 0
                }}
              >
                <Star
                  size={size}
                  className="star-filled"
                  style={{ color: "#f59e0b", fill: "#f59e0b" }}
                />
              </span>
            )}
          </span>
        );
      })}
    </span>
  );
}

const PRODUCT_EXTRA_DETAILS = {
  soundaryalahari: {
    detailItems: [
      { label: "Publisher", value: "Giri Trading Agency Private Limited" },
      { label: "Publication date", value: "1 January 2013" },
      { label: "Language", value: "Sanskrit" },
      { label: "Print length", value: "848 pages" },
      { label: "ISBN-10", value: "8179503410" },
      { label: "ISBN-13", value: "978-8179503416" },
      { label: "Item Weight", value: "199 g" },
      { label: "Dimensions", value: "21.5 x 14 x 2 cm" },
      { label: "Country of Origin", value: "India" },
      {
        label: "Importer",
        value: "Giri Trading Agency Pvt Ltd 372/1, Pattur Koot Road, Mangadu, Chennai, Tamil Nadu 600122 IN"
      },
      {
        label: "Packer",
        value: "Giri Trading Agency Pvt Ltd 372/1, Pattur Koot Road, Mangadu, Chennai, Tamil Nadu 600122 IN"
      },
      { label: "Generic Name", value: "Book" }
    ]
    // No sales ranks or review counts here: those must come from this store's real orders
    // and reviews, never typed in (Dark Patterns Guidelines, 2023: false popularity)
  }
};

function getExtraProductDetails(productName) {
  const normalizedName = String(productName || "").toLowerCase();
  if (normalizedName.includes("soundaryalahari")) {
    return PRODUCT_EXTRA_DETAILS.soundaryalahari;
  }
  return null;
}

function buildAboutProductPoints(product, extraProductDetails) {
  if (Array.isArray(product?.aboutProduct) && product.aboutProduct.length > 0) {
    return product.aboutProduct
      .map((point) => String(point || "").trim())
      .filter(Boolean);
  }

  const stockHighlight = product.isDigital === true
    ? (product.externalAccessManual === true
      ? "Access will be given by our team within 24–48 hours of purchase."
      : isKindleProduct(product)
        ? "Kindle edition, sold on Amazon."
        : "Instant digital access.")
    : (product.stock > 0 ? `${product.stock} copies currently available for order.` : "Currently unavailable for ordering.");

  const points = [
    `${product.category || "General"} title for readers looking for ${String(product.category || "traditional learning").toLowerCase()} material.`,
    stockHighlight,
    `${Number(product.rating || 0).toFixed(1)} / 5 rating from ${Array.isArray(product.reviews) ? product.reviews.length : 0} customer reviews.`
  ];

  if (extraProductDetails?.detailItems) {
    const language = extraProductDetails.detailItems.find((item) => item.label === "Language");
    const publisher = extraProductDetails.detailItems.find((item) => item.label === "Publisher");
    const printLength = extraProductDetails.detailItems.find((item) => item.label === "Print length");

    if (language) points.unshift(`Published in ${language.value}.`);
    if (publisher) points.push(`Published by ${publisher.value}.`);
    if (printLength) points.push(`${printLength.value} edition for extended reading or parayana use.`);
  }

  return points;
}

function getProductTrailerEmbed(url) {
  const value = String(url || "").trim();
  if (!value) return null;

  const youtubeMatch =
    value.match(/(?:youtube\.com\/watch\?v=|youtube\.com\/embed\/|youtu\.be\/)([^&?/]+)/i) || null;
  if (youtubeMatch?.[1]) {
    return {
      type: "iframe",
      provider: "youtube",
      videoId: youtubeMatch[1],
      src: `https://www.youtube.com/embed/${youtubeMatch[1]}`,
      title: "Product trailer"
    };
  }

  const vimeoMatch = value.match(/vimeo\.com\/(?:video\/)?(\d+)/i) || null;
  if (vimeoMatch?.[1]) {
    return {
      type: "iframe",
      provider: "vimeo",
      videoId: vimeoMatch[1],
      src: `https://player.vimeo.com/video/${vimeoMatch[1]}`,
      title: "Product trailer"
    };
  }

  if (/\.(mp4|webm|ogg)(\?.*)?$/i.test(value)) {
    return { type: "video", src: value, title: "Product trailer" };
  }

  return { type: "link", src: value, title: "Product trailer" };
}

function buildProductMediaItems(product, galleryImages, trailerVideo) {
  const imageItems = galleryImages.map((src, index) => ({
    key: `image-${index}`,
    kind: "image",
    src,
    alt: `${product?.name || "Product"} image ${index + 1}`,
    thumbnail: src
  }));

  if (!trailerVideo) return imageItems;

  const fallbackThumb = galleryImages[0] || String(product?.image || "").trim() || "/no-image.webp";
  const thumbnail =
    trailerVideo.provider === "youtube" && trailerVideo.videoId
      ? `https://img.youtube.com/vi/${trailerVideo.videoId}/hqdefault.jpg`
      : fallbackThumb;

  return [
    ...imageItems,
    {
      key: "trailer-video",
      kind: "trailer",
      trailerType: trailerVideo.type,
      src: trailerVideo.src,
      title: trailerVideo.title,
      thumbnail
    }
  ];
}

// ── Skeleton loader for product page ─────────────────────────────────────────
function ProductSkeleton() {
  return (
    <div className="product-skeleton-wrap product-skeleton-wrap-pad" aria-label="Loading product" aria-busy="true">
      <LoadingSpinner text="Loading product details..." minHeight="300px" size="44px" />
    </div>
  );
}

// ── Not-found page ────────────────────────────────────────────────────────────
function ProductNotFound() {
  return (
    <div className="product-not-found">
      <div className="product-not-found-icon" aria-hidden="true"><Package size={44} /></div>
      <h1>Product not found</h1>
      <p>We couldn't find the product you're looking for. It may have been removed or the link is incorrect.</p>
      <div className="product-not-found-actions">
        <Link to="/" className="add-cart-btn">Go to Home</Link>
        <Link to="/collection" className="buy-now-btn">Browse Collection</Link>
      </div>
    </div>
  );
}

function isDigitalOnlyBundle(product) {
  const items = Array.isArray(product?.bundleItems) ? product.bundleItems : [];
  if (items.length === 0) return false;
  return items.every((comp) => {
    if (comp?.product && typeof comp.product === "object" && typeof comp.product.isDigital === "boolean") {
      return comp.product.isDigital === true;
    }
    return comp?.isDigital === true;
  });
}

// Icons for the format picker and its spotlight (see utils/formatBlurb.js)
// Short "how you get it" line on each format card (from the delivery chip kind)
const FORMAT_HINTS = {
  ships: "Ships to you",
  instant: "Instant access",
  later: "Access in 24–48h",
  external: "On Amazon"
};

const FORMAT_ICONS = {
  kindle: Tablet,
  flipbook: BookOpen,
  web: Globe,
  course: GraduationCap,
  pendrive: Usb,
  audio: Music,
  disc: Disc3,
  ebook: FileText,
  hardcover: BookMarked,
  book: Book,
  digital: Laptop,
  physical: Package
};
const FORMAT_CHIP_ICONS = { ships: Truck, external: ExternalLink, later: Clock, instant: Zap, devices: MonitorSmartphone };

function isManualAccessProduct(product) {
  if (!product) return false;
  if (product.externalAccessManual === true && isExternalDelivery(product)) return true;
  const bundleItems = Array.isArray(product.bundleItems) ? product.bundleItems : [];
  return bundleItems.some((bi) => {
    const bp = bi?.product && typeof bi.product === "object" ? bi.product : null;
    const manual = bp?.externalAccessManual === true || bi?.externalAccessManual === true;
    const delivery = bp?.digitalDelivery || bi?.digitalDelivery;
    return manual && delivery === "external";
  });
}

function Product() {
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const formatParam = searchParams.get("format") || "";
  const [selectedOptionId, setSelectedOptionId] = useState("");
  // The language last chosen, kept while a type with no language (e.g. an Audio Device for all) is selected
  const [pickedLanguage, setPickedLanguage] = useState("");
  const location = useLocation();
  const { addToCart } = useCart();
  const { user, token } = useAuth();
  const { selectedAddress } = useDeliveryLocation();
  const { showToast } = useToast();
  const { prompt: dialogPrompt } = useDialog();
  const navigate = useNavigate();
  const { wishlist, addToWishlist, removeFromWishlist } = useWishlist();

  const [product, setProduct] = useState(null);
  const [reviews, setReviews] = useState([]);
  const [hasMoreReviews, setHasMoreReviews] = useState(false);
  const [isLoadingMoreReviews, setIsLoadingMoreReviews] = useState(false);
  useDocumentMetadata(product?.name, htmlToPlainText(product?.description, 160));

  // Canonical is the product's current link name; a format page shares its
  // main product's content, so it points search engines at the main product
  const seoCanonicalPath = product
    ? product.optionParent
      ? productPath(typeof product.optionParent === "object" ? product.optionParent : { _id: product.optionParent })
      : productPath(product)
    : "";
  // Hidden products (not formats) are only reached by direct link
  const seoNoindex = Boolean(product?.hideFromListings && !product?.optionParent);
  useEffect(() => {
    applySeoTags(location.pathname, seoCanonicalPath, { noindex: seoNoindex });
  }, [location.pathname, seoCanonicalPath, seoNoindex]);

  const [managedRelatedProducts, setManagedRelatedProducts] = useState([]);
  const [relatedProducts, setRelatedProducts] = useState([]);
  const [loading, setLoading] = useState(true);

  const [isReviewFormOpen, setIsReviewFormOpen] = useState(false);
  const [hoverRating, setHoverRating] = useState(0);
  const [selectedRatingFilter, setSelectedRatingFilter] = useState(null);
  const [reviewSort, setReviewSort] = useState("newest");
  const [helpfulVotes, setHelpfulVotes] = useState({});
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reviewPhotos, setReviewPhotos] = useState([]);
  const [photosOnly, setPhotosOnly] = useState(false);
  const [showAllBundleItems, setShowAllBundleItems] = useState(false);
  // { verifiedBuyer, canAddPhotos, maxPhotos } for the signed-in user, checked when the form opens
  const [photoEligibility, setPhotoEligibility] = useState(null);

  useEffect(() => {
    if (!loading && product && (location.hash === "#write-review" || location.hash === "#reviews-section" || location.state?.scrollToReview)) {
      if (location.hash === "#write-review" || location.state?.scrollToReview) {
        setIsReviewFormOpen(true);
      }
      setTimeout(() => {
        const targetEl = document.getElementById("write-review") || document.getElementById("reviews-section");
        if (targetEl) {
          targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
          const textarea = targetEl.querySelector("textarea");
          if (textarea) {
            textarea.focus();
          }
        }
      }, 300);
    }
  }, [loading, product, location.hash, location.state]);

  const ratingDistribution = useMemo(() => {
    const counts = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    const total = reviews.length;
    reviews.forEach((r) => {
      const star = Math.max(1, Math.min(5, Math.round(Number(r.rating || 5))));
      counts[star] = (counts[star] || 0) + 1;
    });
    return [5, 4, 3, 2, 1].map((star) => ({
      star,
      count: counts[star],
      percent: total > 0 ? Math.round((counts[star] / total) * 100) : 0
    }));
  }, [reviews]);

  const averageRating = useMemo(() => {
    if (!reviews.length) return Number(product?.rating || 0);
    const sum = reviews.reduce((acc, r) => acc + Number(r.rating || 0), 0);
    return Math.round((sum / reviews.length) * 10) / 10;
  }, [reviews, product?.rating]);

  const filteredReviews = useMemo(() => {
    let list = [...reviews];
    if (selectedRatingFilter !== null) {
      list = list.filter((r) => Math.round(Number(r.rating || 5)) === selectedRatingFilter);
    }
    if (photosOnly) {
      list = list.filter((r) => Array.isArray(r.photos) && r.photos.length > 0);
    }
    if (reviewSort === "highest") {
      list.sort((a, b) => Number(b.rating || 5) - Number(a.rating || 5));
    } else if (reviewSort === "lowest") {
      list.sort((a, b) => Number(a.rating || 5) - Number(b.rating || 5));
    } else {
      list.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    }
    return list;
  }, [reviews, selectedRatingFilter, reviewSort, photosOnly]);

  const reviewsWithPhotos = useMemo(
    () => reviews.filter((r) => Array.isArray(r.photos) && r.photos.length > 0).length,
    [reviews]
  );
  const verifiedReviewCount = useMemo(() => reviews.filter((r) => r.verifiedPurchase === true).length, [reviews]);

  const reviewProductId = product?._id || "";
  useEffect(() => {
    if (!isReviewFormOpen || !token || !reviewProductId) return undefined;
    let cancelled = false;
    axios
      .get(`/api/products/${reviewProductId}/reviews/photo-eligibility`, { headers: { Authorization: `Bearer ${token}` } })
      .then(({ data }) => {
        if (!cancelled) setPhotoEligibility(data || null);
      })
      .catch(() => {
        if (!cancelled) setPhotoEligibility(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isReviewFormOpen, token, reviewProductId]);

  const handleHelpfulClick = (reviewId) => {
    setHelpfulVotes((prev) => {
      const current = prev[reviewId] || { count: 0, voted: false };
      if (current.voted) {
        return { ...prev, [reviewId]: { count: Math.max(0, current.count - 1), voted: false } };
      }
      showToast("Thank you for your feedback!");
      return { ...prev, [reviewId]: { count: current.count + 1, voted: true } };
    });
  };

  const [qty, setQty] = useState(1);
  const [rating, setRating] = useState("5");
  const [comment, setComment] = useState("");
  const [reviewError, setReviewError] = useState("");

  const MAX_REVIEW_WORDS = 800;
  const reviewWordCount = useMemo(() => {
    const trimmed = String(comment || "").trim();
    if (!trimmed) return 0;
    return trimmed.split(/\s+/).filter(Boolean).length;
  }, [comment]);

  const hasUserReviewed = useMemo(() => {
    if (!user || !Array.isArray(reviews)) return false;
    const currentUserId = String(user._id || user.id || "").trim();
    const currentUserName = String(user.name || "").trim().toLowerCase();
    return reviews.some((r) => {
      if (r.userId && String(r.userId).trim() === currentUserId) return true;
      if (r.user && String(r.user).trim() === currentUserId) return true;
      if (r.userName && currentUserName && String(r.userName).trim().toLowerCase() === currentUserName) return true;
      return false;
    });
  }, [reviews, user]);
  const [selectedMedia, setSelectedMedia] = useState(null);
  const [showAllThumbnails, setShowAllThumbnails] = useState(false);
  const [showLightbox, setShowLightbox] = useState(false);

  useEffect(() => {
    setShowAllThumbnails(false);
    setShowLightbox(false);
  }, [id]);

  const [storeSettings, setStoreSettings] = useState(null);

  useEffect(() => {
    axios.get("/api/settings/public")
      .then((res) => setStoreSettings(res.data))
      .catch(() => setStoreSettings(null));
  }, []);

  // Slim buy bar: shown once the side buy box has scrolled up out of view
  const [showBuyBar, setShowBuyBar] = useState(false);
  const [editions, setEditions] = useState([]);
  // The buy box element itself (a callback ref follows it when the page re-renders it)
  const [buyBoxEl, setBuyBoxEl] = useState(null);
  useEffect(() => {
    if (!buyBoxEl || typeof IntersectionObserver === "undefined") {
      setShowBuyBar(false);
      return undefined;
    }
    const observer = new IntersectionObserver(
      // Shown whenever the buy box is off screen: above (scrolled past) or, on a phone, still below
      ([entry]) => setShowBuyBar(!entry.isIntersecting),
      // The sticky menu bar covers the top of the window, so a box behind it counts as out of view
      { threshold: 0, rootMargin: "-110px 0px 0px 0px" }
    );
    observer.observe(buyBoxEl);
    return () => observer.disconnect();
  }, [buyBoxEl]);
  useEffect(() => {
    document.body.classList.toggle("product-buybar-open", showBuyBar);
    return () => document.body.classList.remove("product-buybar-open");
  }, [showBuyBar]);

  // How formats are ordered and which can be bought here (see orderFormatOptions)
  const formatContext = useMemo(
    () => ({
      isInternational: isInternationalCountry(selectedAddress?.country),
      physicalAbroad: storeSettings?.internationalDelivery?.enabled !== false,
      typeOrder: (Array.isArray(storeSettings?.productFormatTypes) ? storeSettings.productFormatTypes : []).map((t) => t.key)
    }),
    [selectedAddress?.country, storeSettings]
  );
  const formatTypeNotes = useMemo(
    () =>
      Object.fromEntries(
        (Array.isArray(storeSettings?.productFormatTypes) ? storeSettings.productFormatTypes : [])
          .filter((t) => t?.key && t?.note)
          .map((t) => [t.key, t.note])
      ),
    [storeSettings]
  );

  useEffect(() => {
    if (isOptionsParent(product)) {
      const nextOptionId = pickDefaultOptionId(product.publicOptions, formatParam, formatContext);
      setSelectedOptionId(nextOptionId);
      const initialOpt = getBuyProduct(product, nextOptionId);
      setQty(initialOpt?.productType === "bulk" ? 10 : 1);
    } else {
      setSelectedOptionId("");
    }
  }, [product, formatParam, formatContext]);

  // Until the effect above has stored the choice (first render, or right after moving to another
  // product), fall back to the default option so the page never flashes "currently unavailable".
  const memoBuyProduct = useMemo(
    () =>
      getBuyProduct(product, selectedOptionId) ||
      (isOptionsParent(product) ? getBuyProduct(product, pickDefaultOptionId(product.publicOptions, formatParam, formatContext)) : null),
    [product, selectedOptionId, formatParam, formatContext]
  );

  // Breadcrumb: the same category the page shows, i.e. the chosen format's own category
  // (e.g. E-Book - Kindle) when the product has formats, else the product's
  const breadcrumbCategory = String(
    (isOptionsParent(product) && String(memoBuyProduct?.category || "").trim()) || product?.category || ""
  ).trim();
  useEffect(() => {
    if (typeof window !== "undefined" && product?.name) {
      window.dispatchEvent(
        new CustomEvent("dsg:breadcrumb", {
          detail: { name: product.name, category: breadcrumbCategory }
        })
      );
    }
    return () => {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("dsg:breadcrumb", { detail: { name: "", category: "" } }));
      }
    };
  }, [product?.name, breadcrumbCategory]);

  // Choosing another format starts the gallery at its first picture: the gallery shows that
  // format's own pictures (see galleryImages below).
  useEffect(() => {
    if (!isOptionsParent(product) || !memoBuyProduct) return;
    setSelectedMedia(null);
  }, [product, memoBuyProduct]);

  const [purchaseAsGift, setPurchaseAsGift] = useState(false);
  const digitalOwnershipItems = useMemo(() => {
    if (!memoBuyProduct?._id) return [];
    const isDigital = memoBuyProduct.isDigital === true;
    const isCombo =
      memoBuyProduct.productType === "bundle" ||
      (Array.isArray(memoBuyProduct.bundleItems) && memoBuyProduct.bundleItems.length > 0);
    return isDigital || isCombo ? [{ product: memoBuyProduct._id, quantity: 1 }] : [];
  }, [memoBuyProduct]);
  const digitalOwnership = useDigitalOwnership(digitalOwnershipItems, purchaseAsGift, selectedAddress?.country);

  // Public coupons, to show offers made for this product
  const [publicCoupons, setPublicCoupons] = useState([]);
  useEffect(() => {
    let active = true;
    axios.get("/api/coupons")
      .then((res) => {
        if (active) setPublicCoupons(Array.isArray(res.data) ? res.data : []);
      })
      .catch(() => {
        if (active) setPublicCoupons([]);
      });
    return () => {
      active = false;
    };
  }, []);

  const isIntlPhysicalRestricted = Boolean(
    memoBuyProduct &&
    !isDigitalItem(memoBuyProduct) &&
    isInternationalCountry(selectedAddress?.country) &&
    storeSettings?.internationalDelivery?.enabled === false
  );

  // Bulk Enquiry Form States
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkName, setBulkName] = useState("");
  const [bulkEmail, setBulkEmail] = useState("");
  const [bulkPhone, setBulkPhone] = useState("");
  const [bulkPhoneCountry, setBulkPhoneCountry] = useState("India");
  const [bulkPhoneError, setBulkPhoneError] = useState("");
  const [isBulkPhoneVerified, setIsBulkPhoneVerified] = useState(false);
  const [bulkPhoneVerificationToken, setBulkPhoneVerificationToken] = useState("");
  const [isBulkOtpModalOpen, setIsBulkOtpModalOpen] = useState(false);
  const [bulkQty, setBulkQty] = useState(20);
  const [bulkInst, setBulkInst] = useState("");
  const [bulkMsg, setBulkMsg] = useState("");
  const [bulkSubmitting, setBulkSubmitting] = useState(false);
  const [bulkSuccess, setBulkSuccess] = useState(false);
  const [bulkError, setBulkError] = useState("");
  const [honeyValue, setHoneyValue] = useState("");
  const [showReviewSuccessModal, setShowReviewSuccessModal] = useState(false);

  const currentBulkPhoneData = useMemo(() => getCountryPhoneData(bulkPhoneCountry), [bulkPhoneCountry]);

  // Prevent background page scrolling when modal or lightbox is open
  useEffect(() => {
    const isAnyModalOpen = Boolean(showBulkModal || showReviewSuccessModal || showLightbox);
    if (!isAnyModalOpen) return;

    const handleEscape = (event) => {
      if (event.key === "Escape") {
        setShowBulkModal(false);
        setShowReviewSuccessModal(false);
        setShowLightbox(false);
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", handleEscape);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleEscape);
    };
  }, [showBulkModal, showReviewSuccessModal, showLightbox]);

  const whatsappSettings = storeSettings?.whatsappSettings;
  const isBulkOtpRequired = Boolean(
    whatsappSettings?.mode === "api" && whatsappSettings?.enableOtpVerification !== false
  );

  const getFullBulkPhoneNumber = () => {
    const clean = String(bulkPhone || "").trim();
    if (!clean) return "";
    if (clean.startsWith("+")) return clean;
    return `${currentBulkPhoneData.code} ${clean}`.trim();
  };

  const handleOpenBulkOtpModal = () => {
    const fullPhone = getFullBulkPhoneNumber();
    if (!fullPhone) {
      setBulkPhoneError("Please enter a phone number to verify.");
      return;
    }
    const phoneValidation = validatePhoneNumber(fullPhone, bulkPhoneCountry);
    if (!phoneValidation.isValid) {
      setBulkPhoneError(phoneValidation.message);
      return;
    }
    setBulkPhoneError("");
    setIsBulkOtpModalOpen(true);
  };

  const handleBulkOtpVerified = ({ phone: verifiedPhone, phoneVerificationToken: token }) => {
    setIsBulkPhoneVerified(true);
    setBulkPhoneVerificationToken(token);
    setBulkPhone(verifiedPhone);
    setBulkPhoneError("");
  };


  const thumbnailColumnRef = useRef(null);

  useEffect(() => {
    if (thumbnailColumnRef.current && selectedMedia) {
      const container = thumbnailColumnRef.current;
      const activeElem = container.querySelector(".thumbnail.active");
      if (activeElem) {
        const elemTop = activeElem.offsetTop;
        const elemHeight = activeElem.offsetHeight;
        const containerHeight = container.clientHeight;
        const containerScrollTop = container.scrollTop;

        if (elemTop < containerScrollTop || elemTop + elemHeight > containerScrollTop + containerHeight) {
          container.scrollTo({
            top: Math.max(0, elemTop - containerHeight / 2 + elemHeight / 2),
            behavior: "smooth"
          });
        }
      }
    }
  }, [selectedMedia]);

  const isWishlisted = product ? wishlist.some((p) => p._id === product._id) : false;

  const handleWishlistToggle = () => {
    if (!product) return;
    if (isWishlisted) {
      removeFromWishlist(product._id);
      showToast("Removed from wishlist");
    } else {
      addToWishlist(product);
    }
  };

  const handleShare = async () => {
    if (!product) return;
    const shareUrl = productUrl(product);

    // 1. Web Share API (Mobile & supported desktop browsers)
    if (navigator.share) {
      try {
        await navigator.share({
          title: product.name,
          text: product.description
            ? `${product.name} - ${htmlToPlainText(product.description, 80)}`
            : `Check out ${product.name} on Digital Sanskrit Guru!`,
          url: shareUrl
        });
        showToast("Product link shared!");
        return;
      } catch (err) {
        if (err.name === "AbortError") return; // User closed share menu
      }
    }

    // 2. Modern Clipboard API
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(shareUrl);
        showToast("Product link copied to clipboard!");
        return;
      }
    } catch (clipErr) {
      console.warn("Clipboard API write failed, using execCommand fallback:", clipErr);
    }

    // 3. Fallback textarea copy for older devices & HTTP / iframe contexts
    try {
      const textarea = document.createElement("textarea");
      textarea.value = shareUrl;
      textarea.style.position = "fixed";
      textarea.style.left = "-9999px";
      textarea.style.top = "-9999px";
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      const successful = document.execCommand("copy");
      document.body.removeChild(textarea);

      if (successful) {
        showToast("Product link copied to clipboard!");
      } else {
        await dialogPrompt({
          title: "Share Link",
          message: "Copy product share link:",
          defaultValue: shareUrl,
          confirmText: "Done",
          cancelText: "Close"
        });
      }
    } catch {
      await dialogPrompt({
        title: "Share Link",
        message: "Copy product share link:",
        defaultValue: shareUrl,
        confirmText: "Done",
        cancelText: "Close"
      });
    }
  };

  const getGalleryImages = (item) => {
    const images = Array.isArray(item?.images)
      ? item.images.map((image) => String(image || "").trim()).filter(Boolean)
      : [];

    if (images.length > 0) return images;

    const fallback = String(item?.image || "").trim();
    return fallback ? [fallback] : [];
  };

  // Set when the address is switched to the product's link name, so the same product isn't loaded twice.
  const switchedToSlugRef = useRef("");

  const loadData = useCallback(async () => {
    if (switchedToSlugRef.current && switchedToSlugRef.current === id) {
      switchedToSlugRef.current = "";
      return;
    }
    try {
      setLoading(true);
      setRelatedProducts([]);

      // ── Fix #6: No double-fetch fallback — just fetch by ID directly ────────
      const productRes = await axios.get(`/api/products/${id}`).catch(() => ({ data: null }));
      const found = productRes?.data?._id ? productRes.data : null;

      // A format's own page (an old link to "X Web Version") opens the main product with that format chosen
      const parentRef = found?.optionParent
        ? typeof found.optionParent === "object" ? found.optionParent : { _id: found.optionParent }
        : null;
      if (parentRef && (parentRef._id || parentRef.slug) && String(parentRef._id || "") !== String(found._id)) {
        navigate(`${productPath(parentRef)}?format=${encodeURIComponent(String(found._id))}`, { replace: true });
        return;
      }

      const galleryImages = found ? getGalleryImages(found) : [];

      setProduct(found);
      // Old links (/product/<id>, old site numbers, earlier link names) move to the current link name.
      if (found?.slug) {
        const params = new URLSearchParams(window.location.search);
        const hadCacheParam = params.has("v"); // old site added ?v=... to its links
        params.delete("v");
        const target = productPath(found);
        if (decodeURIComponent(window.location.pathname) !== decodeURIComponent(target) || hadCacheParam) {
          if (found.slug !== id) switchedToSlugRef.current = found.slug;
          const query = params.toString();
          navigate(`${target}${query ? `?${query}` : ""}${window.location.hash}`, { replace: true });
        }
      }
      if (found) {
        setReviews(found.reviews || []);
        setHasMoreReviews((found.reviewsCount || 0) > (found.reviews?.length || 0));
        axios.post(`/api/products/${found._id}/view`).catch(() => { });
      } else {
        setReviews([]);
        setHasMoreReviews(false);
      }
      setSelectedMedia(
        galleryImages[0]
          ? {
            key: "image-0",
            kind: "image",
            src: galleryImages[0],
            alt: `${found?.name || "Product"} image 1`,
            thumbnail: galleryImages[0]
          }
          : null
      );
      setQty(found && found.productType === "bulk" ? 10 : 1);
      // Filled from the catalog below, so that even admin picks must match the product's name
      setManagedRelatedProducts([]);

      if (!found) {
        setRelatedProducts([]);
        return;
      }

      setLoading(false);

      const recRes = await axios.get(`/api/products/recommend/${found._id}`).catch(() => ({ data: [] }));
      const recommended = Array.isArray(recRes.data) ? recRes.data : [];
      setRelatedProducts(recommended.filter((p) => String(p?._id) !== String(found._id)));
    } catch {
      setProduct(null);
      setManagedRelatedProducts([]);
      setRelatedProducts([]);
    } finally {
      setLoading(false);
    }
  }, [id, navigate]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Related Products: products whose names share this product's title keyword, from the
  // shared catalog the search already loads
  useEffect(() => {
    if (!product?._id) return;
    let cancelled = false;
    fetchPublicCatalog()
      .then((catalog) => {
        // Every product that matches (no limit)
        if (!cancelled) {
          setManagedRelatedProducts(getRelatedProducts(product, catalog, Infinity));
          // Same title in other editions, sold as separate products (until grouped into types)
          setEditions(isOptionsParent(product) || product?.optionParent ? [] : otherEditions(product, catalog));
        }
      })
      .catch(() => { });
    return () => {
      cancelled = true;
    };
  }, [product]);

  useEffect(() => {
    if (!product) return;
    try {
      const stored = JSON.parse(localStorage.getItem("recentProducts")) || [];
      const filtered = stored.filter((p) => p._id !== product._id);
      const updated = [product, ...filtered].slice(0, 6);
      localStorage.setItem("recentProducts", JSON.stringify(updated));
    } catch {
      // ignore
    }
  }, [product]);

  useEffect(() => {
    if (!product) return undefined;

    const pricing = getProductPriceDetails(product, selectedAddress?.country);
    const displayPrice = Number(pricing.price || 0);
    const displayCurrency = pricing.currency || "INR";
    const publicOpts = Array.isArray(product.publicOptions) ? product.publicOptions : [];
    const optPricings = publicOpts
      .map((entry) => (entry?.product ? getProductPriceDetails(entry.product, selectedAddress?.country) : null))
      .filter(Boolean);
    const optPrices = optPricings.map((p) => Number(p.price || 0));
    const lowPrice = optPrices.length > 0 ? Math.min(...optPrices) : displayPrice;
    const highPrice = optPrices.length > 0 ? Math.max(...optPrices) : displayPrice;
    const offerCurrency = optPricings[0]?.currency || displayCurrency;
    const anyOptionAvailable = publicOpts.some((entry) => isOptionAvailable(entry?.product));

    const schemaData = {
      "@context": "https://schema.org/",
      "@type": "Product",
      "name": product.name,
      "image": product.image ? [product.image] : [],
      "description": htmlToPlainText(product.description) || `Buy ${product.name} on Digital Sanskrit Guru.`,
      "brand": {
        "@type": "Brand",
        "name": "Digital Sanskrit Guru"
      },
      "offers": isOptionsParent(product)
        ? {
          "@type": "AggregateOffer",
          "lowPrice": lowPrice.toString(),
          "highPrice": highPrice.toString(),
          "offerCount": publicOpts.length,
          "priceCurrency": offerCurrency,
          "availability": anyOptionAvailable ? "https://schema.org/InStock" : "https://schema.org/OutOfStock"
        }
        : {
          "@type": "Offer",
          "url": window.location.href,
          "priceCurrency": displayCurrency,
          "price": displayPrice.toString(),
          "itemCondition": "https://schema.org/NewCondition",
          "availability": (product.isDigital === true || product.stock > 0) ? "https://schema.org/InStock" : "https://schema.org/OutOfStock"
        }
    };

    if (product.rating) {
      schemaData.aggregateRating = {
        "@type": "AggregateRating",
        "ratingValue": product.rating.toString(),
        "reviewCount": Array.isArray(product.reviews) ? product.reviews.length.toString() : "0"
      };
    }

    const scriptId = "product-jsonld-schema";
    let scriptTag = document.getElementById(scriptId);
    if (!scriptTag) {
      scriptTag = document.createElement("script");
      scriptTag.id = scriptId;
      scriptTag.type = "application/ld+json";
      document.head.appendChild(scriptTag);
    }
    scriptTag.text = JSON.stringify(schemaData);

    return () => {
      const tag = document.getElementById(scriptId);
      if (tag) tag.remove();
    };
  }, [product, selectedAddress]);

  const submitReview = async () => {
    setReviewError("");

    // ── Fix #8: gate review submission for logged-out users ──────────────────
    if (!token) {
      showToast("Please login to submit a review.");
      return;
    }
    if (hasUserReviewed) {
      setReviewError("You have already submitted a review for this product.");
      return;
    }
    if (!comment.trim()) {
      setReviewError("Please write a review comment.");
      return;
    }
    if (reviewWordCount > MAX_REVIEW_WORDS) {
      setReviewError(`Review comment cannot exceed ${MAX_REVIEW_WORDS} words (currently ${reviewWordCount} words).`);
      return;
    }

    try {
      setSubmittingReview(true);
      await axios.post(
        `/api/products/${product?._id || id}/reviews`,
        { rating: Number(rating), comment: comment.trim(), photos: reviewPhotos },
        { headers: { Authorization: `Bearer ${token}` } }
      );

      setRating("5");
      setHoverRating(0);
      setComment("");
      setReviewPhotos([]);
      setReviewError("");
      setShowReviewSuccessModal(true);
      setIsReviewFormOpen(false);
      await loadData();
    } catch (err) {
      const message = err?.response?.data?.message || "Failed to submit review";
      setReviewError(message);
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleCancelReview = () => {
    setIsReviewFormOpen(false);
    setComment("");
    setReviewPhotos([]);
    setRating("5");
    setHoverRating(0);
    setReviewError("");
  };

  const handleLoadMoreReviews = async () => {
    if (isLoadingMoreReviews) return;
    setIsLoadingMoreReviews(true);
    try {
      const response = await axios.get(
        `/api/products/${product?._id || id}/reviews?skip=${reviews.length}&limit=10`
      );
      const newReviews = response.data;
      if (Array.isArray(newReviews) && newReviews.length > 0) {
        setReviews((current) => [...current, ...newReviews]);
        if (newReviews.length < 10) {
          setHasMoreReviews(false);
        }
      } else {
        setHasMoreReviews(false);
      }
    } catch {
      showToast("Failed to load more reviews.");
    } finally {
      setIsLoadingMoreReviews(false);
    }
  };

  useEffect(() => {
    if (user && showBulkModal) {
      setBulkName(user.name || "");
      setBulkEmail(user.email || "");
      if (user.phone) {
        setBulkPhone(user.phone || "");
        if (user.isPhoneVerified) {
          setIsBulkPhoneVerified(true);
        }
      }
    }
  }, [user, showBulkModal]);

  const handleBulkSubmit = async (e) => {
    e.preventDefault();
    setBulkError("");
    setBulkPhoneError("");
    setBulkSuccess(false);

    if (!bulkName || !bulkEmail || !bulkQty) {
      setBulkError("Please fill in all required fields (Name, Email, Phone, and Quantity).");
      return;
    }

    const fullPhone = getFullBulkPhoneNumber();
    if (!bulkPhone || !fullPhone) {
      setBulkPhoneError("Phone number is required for bulk quotes.");
      return;
    }

    const phoneValidation = validatePhoneNumber(fullPhone, bulkPhoneCountry);
    if (!phoneValidation.isValid) {
      setBulkPhoneError(phoneValidation.message);
      return;
    }

    if (isBulkOtpRequired && !isBulkPhoneVerified) {
      setIsBulkOtpModalOpen(true);
      return;
    }

    try {
      setBulkSubmitting(true);
      const targetBulkId = (memoBuyProduct || product)?._id;
      await axios.post(`/api/products/${targetBulkId}/bulk-enquiry`, {
        name: bulkName,
        email: bulkEmail,
        phone: fullPhone,
        isPhoneVerified: isBulkPhoneVerified,
        phoneVerificationToken: bulkPhoneVerificationToken,
        quantity: Number(bulkQty),
        institution: bulkInst,
        message: bulkMsg,
        honey_pot_field: honeyValue
      });
      setBulkSuccess(true);
      setBulkPhone("");
      setBulkInst("");
      setBulkMsg("");
      setHoneyValue("");
      setIsBulkPhoneVerified(false);
      setBulkPhoneVerificationToken("");
      setTimeout(() => {
        setShowBulkModal(false);
        setBulkSuccess(false);
      }, 2500);
    } catch (err) {
      setBulkError(err.response?.data?.message || "Failed to submit wholesale quote request. Please try again.");
    } finally {
      setBulkSubmitting(false);
    }
  };

  // Buy Now: straight to checkout (no pop-up)
  const handleBuyNow = async () => {
    if (!memoBuyProduct || (memoBuyProduct.isDigital !== true && memoBuyProduct.stock === 0)) return;
    const added = await addToCart(memoBuyProduct, qty, { silent: true });
    if (added) navigate("/checkout");
  };

  // ── Fix #12: Styled skeleton loader instead of raw <p> ──────────────────────
  if (loading) return <ProductSkeleton />;

  // ── Fix #13: Styled not-found page ──────────────────────────────────────────
  if (!product) return <ProductNotFound />;

  const buyProduct = memoBuyProduct;
  // The title's other formats, offered in the cart pop-up ("Also get"). Bulk (10+ copies) and
  // Kindle (sold on Amazon) are left out: they are bought on their own.
  const isSoloFormat = (p) => String(p?.productType || "").toLowerCase() === "bulk" || isKindleProduct(p);
  const formatOptionList = isOptionsParent(product) && Array.isArray(product.publicOptions)
    ? orderFormatOptions(product.publicOptions, formatContext)
    : [];
  const popupFormatSuggestions = formatOptionList
    .filter((o) => o.status === "available" && !isSoloFormat(o.product) && String(o.product?._id || "") !== selectedOptionId)
    .map((o) => ({ product: o.product, label: optionDisplayLabel(o) }));
  const handleAddSelectedToCart = async () => {
    const chosen = formatOptionList.find((o) => String(o?.product?._id || "") === selectedOptionId);
    const label = chosen ? optionDisplayLabel(chosen) : "";
    await addToCart(buyProduct, qty, { formatLabel: label, suggestions: popupFormatSuggestions });
  };
  // With formats, the category is the chosen format's own (e.g. Kindle), else the listing's
  const shownCategory = String(
    (isOptionsParent(product) && String(buyProduct?.category || "").trim()) || product?.category || ""
  ).trim();
  // Same per-order limit the cart applies: 5, or the stock left if lower
  const retailMaxQty = maxCartQuantity({ stock: buyProduct?.stock });
  // Products not worth suggesting here: this one, its formats (already in the picker), its
  // bundle items (listed above), hidden products, and repeats of a title already shown
  const relatedSkipIds = new Set([
    String(product?._id || ""),
    ...(Array.isArray(product?.publicOptions) ? product.publicOptions : []).map((o) => String(o?.product?._id || "")),
    ...(Array.isArray(product?.options) ? product.options : []).map((o) => String(o?.product?._id || o?.product || "")),
    ...(Array.isArray(product?.bundleItems) ? product.bundleItems : []).map((b) => String(b?.product?._id || b?.product || "")),
    ...editions.map((e) => String(e.product?._id || ""))
  ].filter(Boolean));
  const relatedTitleKey = (p) => String(p?.name || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const pickRelated = (list, seen, limit = 8) => {
    const out = [];
    for (const p of Array.isArray(list) ? list : []) {
      if (!p?._id || out.length >= limit) continue;
      const pid = String(p._id);
      const parentId = String(p.optionParent?._id || p.optionParent || "");
      if (relatedSkipIds.has(pid) || parentId === String(product?._id || "") || p.hideFromListings) continue;
      const key = relatedTitleKey(p);
      if (seen.has(pid) || (key && seen.has(key))) continue;
      seen.add(pid);
      if (key) seen.add(key);
      out.push(p);
    }
    return out;
  };
  const relatedSeen = new Set();
  const relatedRow = pickRelated(managedRelatedProducts, relatedSeen);
  const alsoLikeRow = pickRelated(relatedProducts, relatedSeen);
  const optionParentId = product?.optionParent
    ? String(product.optionParent?._id || product.optionParent).trim()
    : "";
  const handleSelectOption = (optionProduct) => {
    const nextId = String(optionProduct?._id || "");
    if (!nextId) return;
    setSelectedOptionId(nextId);
    setSearchParams({ format: nextId }, { replace: true });
    setQty(optionProduct?.productType === "bulk" ? 10 : 1);
  };
  // Languages: when a grouped product's types come in two or more languages, the page asks for
  // the language first and then shows only that language's formats (plus any with no language).
  const allPublicOptions = isOptionsParent(product) && Array.isArray(product.publicOptions) ? product.publicOptions : [];
  const languages = optionLanguages(allPublicOptions);
  const hasLanguagePicker = languages.length >= 2;
  const selectedOptionEntry = allPublicOptions.find((o) => String(o?.product?._id || "") === selectedOptionId) || null;
  const languageOf = (value) => languages.find((l) => l.toLowerCase() === String(value || "").trim().toLowerCase()) || "";
  const selectedLanguage = hasLanguagePicker
    ? languageOf(selectedOptionEntry?.language) || languageOf(pickedLanguage) || languages[0]
    : "";
  const shownFormatOptions = hasLanguagePicker ? optionsForLanguage(allPublicOptions, selectedLanguage) : allPublicOptions;
  const handleSelectLanguage = (language) => {
    if (!language || language === selectedLanguage) return;
    setPickedLanguage(language);
    // A type for every language (no language of its own, e.g. an Audio Device) stays chosen
    if (selectedOptionEntry && !String(selectedOptionEntry.language || "").trim()) return;
    const nextId = optionIdForLanguage(allPublicOptions, language, selectedOptionEntry?.label, formatContext);
    const next = allPublicOptions.find((o) => String(o?.product?._id || "") === nextId);
    if (next?.product) handleSelectOption(next.product);
  };
  const extraProductDetails = getExtraProductDetails(product.name);
  // With formats, the details shown are the chosen format's own (e.g. the Kindle edition's
  // description and points), falling back to the listing's where the format has none. The
  // page title, reviews, share text and search-engine tags stay the listing's.
  const formatInfo = isOptionsParent(product) && buyProduct ? buyProduct : null;
  // Gallery: only the chosen format's own pictures, so a Flipbook doesn't show paperback
  // photos. The main product's pictures are used only when the format has none of its own.
  const formatImages = formatInfo ? getGalleryImages(formatInfo) : [];
  const galleryImages = Array.from(new Set(formatImages.length > 0 ? formatImages : getGalleryImages(product)));
  const hasText = (value) => htmlToPlainText(String(value || "")).trim() !== "";
  const formatAbout = Array.isArray(formatInfo?.aboutProduct)
    ? formatInfo.aboutProduct.filter((point) => String(point || "").trim())
    : [];
  const aboutProductPoints = buildAboutProductPoints(
    formatInfo ? { ...formatInfo, aboutProduct: formatAbout.length > 0 ? formatAbout : product.aboutProduct } : product,
    extraProductDetails
  );
  const shownDescription = formatInfo && hasText(formatInfo.description) ? formatInfo.description : product.description;

  // About points written per format ("Audio Device: Preloaded with...", "OTG Version: ...") belong in
  // the Compare formats table; About then keeps only the general points, so nothing is said twice.
  const compareOptions = isOptionsParent(product) && Array.isArray(product.publicOptions) && product.publicOptions.length > 1
    ? product.publicOptions
    : [];
  const aboutForFormat = new Map();
  const generalAboutPoints = [];
  for (const point of aboutProductPoints) {
    const text = String(point || "").trim();
    const colon = text.indexOf(":");
    const head = colon > 0 && colon <= 60 ? text.slice(0, colon).trim() : "";
    const headKey = head.toLowerCase();
    const match = head
      ? compareOptions.find((o) => {
          const label = String(o?.label || "").trim().toLowerCase();
          return label && !aboutForFormat.has(String(o?.product?._id || "")) && (headKey === label || headKey.startsWith(`${label} `) || headKey.startsWith(`${label}(`));
        })
      : null;
    if (match) {
      // Keep any detail in brackets after the format's name: "Book (Vol I, 1-25 Daśaka-s): ..."
      const extra = head.slice(String(match.label).trim().length).trim().replace(/^\((.*)\)$/, "$1").trim();
      const body = text.slice(colon + 1).trim();
      aboutForFormat.set(String(match?.product?._id || ""), extra && !/^version$/i.test(extra) ? `${extra}: ${body}` : body);
    } else {
      generalAboutPoints.push(point);
    }
  }
  const bundleItems = Array.isArray(buyProduct?.bundleItems) ? buyProduct.bundleItems : [];
  const isBundle =
    Boolean(buyProduct) &&
    (String(buyProduct.productType || "single") === "bundle" || bundleItems.length > 0);
  const isFestiveOffer = buyProduct?.festiveOffer === true;
  const festiveDiscountPercent = Math.min(95, Math.max(0, Number(buyProduct?.festiveDiscountPercent || 0)));
  const reviewCount = product.reviewsCount !== undefined ? product.reviewsCount : (Array.isArray(product.reviews) ? product.reviews.length : 0);
  const pricing = getProductPriceDetails(buyProduct || product, selectedAddress?.country);
  const displayPrice = Number(pricing.price || 0);
  const displayCurrency = pricing.currency || "INR";
  const currentQty = Math.max(1, Number(qty || 1));
  const calculatedTotalPrice = Math.round(displayPrice * currentQty * 100) / 100;
  // Bulk products: sold per copy in packs of 10 to 100 copies
  const isBulkBuy = String(buyProduct?.productType || "").toLowerCase() === "bulk";
  const BULK_QTY_CHOICES = [10, 20, 30, 40, 50, 100];
  const bulkStock = isBulkBuy ? Math.max(0, Number(buyProduct?.stock) || 0) : 0;
  // The single-copy price of the same title (when it is a type of this product), to show the saving
  const bulkRetailPrice = (() => {
    if (!isBulkBuy || !isOptionsParent(product) || !Array.isArray(product.publicOptions)) return 0;
    const retail = product.publicOptions
      .map((o) => o?.product)
      .filter((p) => p && String(p.productType || "single").toLowerCase() !== "bulk" && p.isDigital !== true)
      .map((p) => getProductPriceDetails(p, selectedAddress?.country))
      .filter((d) => (d.currency || "INR") === displayCurrency && Number(d.price) > 0)
      .map((d) => Number(d.price));
    return retail.length > 0 ? Math.min(...retail) : 0;
  })();
  const bulkSavingPerCopy = bulkRetailPrice > displayPrice ? Math.round((bulkRetailPrice - displayPrice) * 100) / 100 : 0;
  const bundleOriginalTotal = bundleItems.reduce((sum, item) => {
    const bundledProduct = item?.product;
    const itemPrice = bundledProduct
      ? Number(getProductPriceDetails(bundledProduct, selectedAddress?.country).price || 0)
      : Number(item?.price || 0);
    return sum + itemPrice * Math.max(1, Number(item?.quantity || 1));
  }, 0);
  const bundleSavings = Math.max(0, bundleOriginalTotal - displayPrice);
  const marketRegularPrice = Number(pricing.marketRegularPrice || 0);
  const hasActiveMarketSale =
    pricing.priceType === "international-market-sale" && marketRegularPrice > displayPrice;
  const festiveOriginalPrice =
    isFestiveOffer && festiveDiscountPercent > 0
      ? Math.round(displayPrice / (1 - festiveDiscountPercent / 100))
      : 0;
  // A crossed-out price is shown only when there is a real one: the market's regular price
  // during a sale, a combo's items bought separately, or the price before the admin's discount.
  // (It used to fall back to price x 1.1, which showed a made-up "9% off" on every product.)
  // The admin's M.R.P. (e.g. printed cover price) comes first; for a format, the format's own.
  const shownMrp = getShownMrp(buyProduct || product, pricing, displayPrice);
  const listPrice = shownMrp
    ? shownMrp
    : hasActiveMarketSale
      ? marketRegularPrice
      : isBundle && bundleOriginalTotal > displayPrice
        ? bundleOriginalTotal
        : festiveOriginalPrice > displayPrice
          ? festiveOriginalPrice
          : displayPrice;
  const hasListPrice = listPrice > displayPrice;
  const _calculatedTotalListPrice = Math.round(listPrice * currentQty * 100) / 100;
  const calculatedBundleOriginalTotal = Math.round(bundleOriginalTotal * currentQty * 100) / 100;
  const _calculatedBundleSavings = Math.max(0, calculatedBundleOriginalTotal - calculatedTotalPrice);
  const discountPercent = listPrice > 0 ? Math.max(0, Math.round(((listPrice - displayPrice) / listPrice) * 100)) : 0;
  const trailerVideo = getProductTrailerEmbed(product.trailerVideoUrl);
  const mediaItems = buildProductMediaItems(product, galleryImages, trailerVideo);
  const activeMedia = selectedMedia || mediaItems[0] || null;
  const isKindleBook = isKindleProduct(buyProduct);
  // Coupons made for the exact product (or chosen format) being bought. Kindle editions are
  // sold on Amazon, so no store coupon applies to them.
  const productOffers = buyProduct && !isKindleBook
    ? couponsForProduct(publicCoupons, buyProduct._id).filter(
        (coupon) => !coupon.expiresAt || new Date(coupon.expiresAt).getTime() >= Date.now()
      )
    : [];
  const copyCouponCode = async (couponCode) => {
    try {
      await navigator.clipboard.writeText(couponCode);
      showToast(`Code ${couponCode} copied. Apply it at checkout.`);
    } catch {
      showToast(`Use code ${couponCode} at checkout.`);
    }
  };





  const activeMediaIndex = mediaItems.findIndex((item) => item.key === activeMedia?.key);
  const currentMediaNum = activeMediaIndex >= 0 ? activeMediaIndex + 1 : 1;

  const handlePrevMedia = (e) => {
    e?.stopPropagation();
    if (mediaItems.length <= 1) return;
    const prevIdx = (activeMediaIndex - 1 + mediaItems.length) % mediaItems.length;
    setSelectedMedia(mediaItems[prevIdx]);
  };

  const handleNextMedia = (e) => {
    e?.stopPropagation();
    if (mediaItems.length <= 1) return;
    const nextIdx = (activeMediaIndex + 1) % mediaItems.length;
    setSelectedMedia(mediaItems[nextIdx]);
  };

  return (
    <>
      <div className="product-container">
        <div className="product-left">
          <div className={`image-gallery ${mediaItems.length <= 1 ? "single-media" : ""}`}>
            {mediaItems.length > 1 && (
              <div className="thumbnail-column-wrapper">
                <div ref={thumbnailColumnRef} className="thumbnail-column">
                  {(mediaItems.length > 5 && !showAllThumbnails
                    ? mediaItems.slice(0, 5)
                    : mediaItems
                  ).map((item, i) => {
                    const isLastVisibleInCollapsed =
                      mediaItems.length > 5 && !showAllThumbnails && i === 4;
                    const remainingCount = mediaItems.length - 4;

                    if (isLastVisibleInCollapsed) {
                      return (
                        <div
                          key={item.key}
                          className="thumbnail-more-wrap"
                          onClick={() => {
                            setSelectedMedia(item);
                            setShowAllThumbnails(true);
                          }}
                          title={`Click to view all ${mediaItems.length} images`}
                        >
                          {item.kind === "image" ? (
                            <img
                              src={item.thumbnail || "/no-image.webp"}
                              className={`thumbnail ${activeMedia?.key === item.key ? "active" : ""}`}
                              alt={`${product.name} thumbnail ${i + 1}`}
                              width="120"
                              height="120"
                              loading="lazy"
                              decoding="async"
                            />
                          ) : (
                            <div className={`thumbnail thumbnail-video ${activeMedia?.key === item.key ? "active" : ""}`}>
                              <img
                                src={item.thumbnail || "/no-image.webp"}
                                alt={`${product.name} trailer thumbnail`}
                                width="120"
                                height="120"
                                loading="lazy"
                                decoding="async"
                              />
                              <span>Trailer</span>
                            </div>
                          )}
                          <div className="thumbnail-more-overlay">
                            <div>+{remainingCount}</div>
                            <span>More</span>
                          </div>
                        </div>
                      );
                    }

                    return item.kind === "image" ? (
                      <img
                        key={item.key}
                        src={item.thumbnail || "/no-image.webp"}
                        className={`thumbnail ${activeMedia?.key === item.key ? "active" : ""}`}
                        onClick={() => setSelectedMedia(item)}
                        alt={`${product.name} thumbnail ${i + 1}`}
                        width="120"
                        height="120"
                        loading="lazy"
                        decoding="async"
                      />
                    ) : (
                      <button
                        key={item.key}
                        type="button"
                        className={`thumbnail thumbnail-video ${activeMedia?.key === item.key ? "active" : ""}`}
                        onClick={() => setSelectedMedia(item)}
                        aria-label="Open product trailer"
                      >
                        <img
                          src={item.thumbnail || "/no-image.webp"}
                          alt={`${product.name} trailer thumbnail`}
                          width="120"
                          height="120"
                          loading="lazy"
                          decoding="async"
                        />
                        <span>Trailer</span>
                      </button>
                    );
                  })}
                </div>
                {mediaItems.length > 5 && (
                  <button
                    type="button"
                    className="thumbnail-toggle-btn"
                    onClick={() => setShowAllThumbnails((prev) => !prev)}
                  >
                    {showAllThumbnails ? "Show Less" : `+${mediaItems.length - 4} More`}
                  </button>
                )}
              </div>
            )}

            <div className={`main-image-container${activeMedia?.kind === "trailer" ? " is-video" : ""}`}>
              <div className="product-image-actions">
                <button
                  type="button"
                  className={`product-image-action-btn fav-btn ${isWishlisted ? "active" : ""}`}
                  onClick={handleWishlistToggle}
                  aria-label={isWishlisted ? "Remove from wishlist" : "Add to wishlist"}
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill={isWishlisted ? "currentColor" : "none"}
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="heart-icon"
                    width="16"
                    height="16"
                  >
                    <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
                  </svg>
                </button>

                <button
                  type="button"
                  className="product-image-action-btn share-btn"
                  onClick={handleShare}
                  aria-label="Share product"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="share-icon"
                    width="16"
                    height="16"
                  >
                    <circle cx="18" cy="5" r="3" />
                    <circle cx="6" cy="12" r="3" />
                    <circle cx="18" cy="19" r="3" />
                    <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
                    <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
                  </svg>
                </button>
              </div>
              {mediaItems.length > 1 && (
                <>
                  <button
                    type="button"
                    className="main-image-nav-btn prev-btn"
                    onClick={handlePrevMedia}
                    aria-label="Previous image"
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    className="main-image-nav-btn next-btn"
                    onClick={handleNextMedia}
                    aria-label="Next image"
                  >
                    ›
                  </button>
                  <div className="main-image-counter-pill">
                    {currentMediaNum} / {mediaItems.length}
                  </div>
                </>
              )}
              {activeMedia?.kind === "trailer" ? (
                activeMedia.trailerType === "iframe" ? (
                  <iframe
                    src={activeMedia.src}
                    title={activeMedia.title}
                    className="product-main-video"
                    loading="eager"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    allowFullScreen
                  />
                ) : activeMedia.trailerType === "video" ? (
                  <video className="product-main-video" controls preload="metadata">
                    <source src={activeMedia.src} />
                    Your browser does not support the video tag.
                  </video>
                ) : (
                  <a className="product-main-video-link" href={activeMedia.src} target="_blank" rel="noreferrer">
                    Open Trailer Video
                  </a>
                )
              ) : (
                <>
                  {/* Soft blurred copy of the picture behind it, like the product cards on the home page. */}
                  {activeMedia?.src || galleryImages[0] || product.image ? (
                    <div
                      className="product-main-ambient-bg"
                      style={{
                        backgroundImage: `url("${String(activeMedia?.src || galleryImages[0] || product.image).replace(/"/g, "%22")}")`
                      }}
                      aria-hidden="true"
                    />
                  ) : null}
                  <img
                    src={activeMedia?.src || galleryImages[0] || product.image || "/no-image.webp"}
                    alt={product.name}
                    className="product-main-image"
                    width="800"
                    height="800"
                    loading="eager"
                    fetchPriority="high"
                    decoding="async"
                    onClick={() => setShowLightbox(true)}
                    title="Click to view full screen and zoom"
                    style={{ cursor: "zoom-in" }}
                  />
                </>
              )}
            </div>
            {activeMedia?.kind === "trailer" && activeMedia.trailerType !== "link" && (
              <button
                type="button"
                className="product-video-expand-btn"
                onClick={() => setShowLightbox(true)}
                aria-label="Watch the trailer larger"
              >
                <Maximize2 size={14} aria-hidden="true" /> Watch larger
              </button>
            )}
          </div>
        </div>

        <div className="product-center">
          <h1 className="product-title product-detail-title">{product.name}</h1>
          {shownCategory && shownCategory.toLowerCase() !== "general" ? (
            <p className="product-category-line">
              Category:{" "}
              <Link to={`/collection?category=${encodeURIComponent(shownCategory)}`}>
                {shownCategory}
              </Link>
            </p>
          ) : null}
          {isFestiveOffer ? (
            <p className={`product-bundle-pill product-festive-pill ${buyProduct?.discountType === "new_launch" ? "pill-new-launch" : buyProduct?.discountType === "combo" ? "pill-combo" : buyProduct?.discountType === "monthly" ? "pill-monthly" : ""}`}>
              {buyProduct?.discountType === "new_launch"
                ? (festiveDiscountPercent > 0 ? `New launch offer • ${festiveDiscountPercent}% off` : "New launch offer")
                : buyProduct?.discountType === "combo"
                  ? (festiveDiscountPercent > 0 ? `combo discount • ${festiveDiscountPercent}% off` : "combo discount")
                  : buyProduct?.discountType === "monthly"
                    ? (festiveDiscountPercent > 0 ? `Monthly discount • ${festiveDiscountPercent}% off` : "Monthly discount")
                    : (festiveDiscountPercent > 0 ? `Festive offer • ${festiveDiscountPercent}% off` : "Festive offer")}
            </p>
          ) : null}
          <div className="product-hero-rating-wrap">
            <StarRating rating={product.rating || averageRating || 0} size={18} />
            <span className="product-hero-rating-val">{Number(product.rating || averageRating || 0).toFixed(1)}</span>
            <span className="product-hero-rating-sep">•</span>
            <a
              href="#reviews-section"
              className="product-hero-reviews-link"
              onClick={(event) => {
                // Scroll in place instead of following the hash, so the router never treats
                // "#reviews-section" as a page change (that is what produced "Home / Reviews Section").
                event.preventDefault();
                document.getElementById("reviews-section")?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
            >
              {reviewCount} {reviewCount === 1 ? "customer review" : "customer reviews"}
            </a>
          </div>
          {!isOptionsParent(product) && editions.length > 0 ? (
            <div className="product-editions" aria-label="Also available as">
              <div className="product-format-picker-heading">Also available as</div>
              <div className="product-editions-list">
                <span className="product-edition-chip is-current" aria-current="true">
                  <Check size={15} aria-hidden="true" />
                  {editionLabelOf(product)} (this page) · {formatResolvedPrice(getProductPriceDetails(product, selectedAddress?.country))}
                </span>
                {editions.map((edition) => (
                  <Link key={edition.product._id} to={productPath(edition.product)} className="product-edition-chip">
                    {editionLabelOf(edition.product)} · {formatResolvedPrice(getProductPriceDetails(edition.product, selectedAddress?.country))}
                  </Link>
                ))}
              </div>
            </div>
          ) : null}
          {isOptionsParent(product) && Array.isArray(product.publicOptions) && product.publicOptions.length > 0 && (
            <div className="product-format-picker">
              {hasLanguagePicker ? (
                <>
                  <div className="product-format-picker-heading">Choose language</div>
                  <div className="product-language-picker" role="radiogroup" aria-label="Choose language">
                    {languages.map((language) => {
                      const isOn = language === selectedLanguage;
                      return (
                        <button
                          key={language}
                          type="button"
                          role="radio"
                          aria-checked={isOn}
                          className={`product-language-chip${isOn ? " is-selected" : ""}`}
                          onClick={() => handleSelectLanguage(language)}
                        >
                          {isOn ? <Check size={14} aria-hidden="true" /> : null}
                          {language}
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : null}
              <div className="product-format-picker-heading">
                {hasLanguagePicker ? `Choose format · ${selectedLanguage}` : "Choose format"}
              </div>
              <div className="product-format-picker-options" role="radiogroup" aria-label="Choose format">
                {orderFormatOptions(shownFormatOptions, formatContext).map((option) => {
                  const optProduct = option?.product;
                  const optId = String(optProduct?._id || "");
                  const isSelected = Boolean(optId && optId === selectedOptionId);
                  const available = option.status === "available";
                  const optPricing = getProductPriceDetails(optProduct, selectedAddress?.country);
                  const optBlurb = getFormatBlurb(option);
                  const OptionIcon = FORMAT_ICONS[optBlurb.kind] || Package;
                  const optHint = FORMAT_HINTS[optBlurb.chips[0]?.kind] || "";
                  return (
                    <button
                      key={optId || option?.label}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      aria-describedby={isSelected ? "product-format-spotlight" : undefined}
                      className={`product-format-option-btn${isSelected ? " is-selected" : ""}${!available ? " is-unavailable" : ""}`}
                      onClick={() => handleSelectOption(optProduct)}
                      disabled={!available && !isSelected}
                      title={option.status === "not-in-country" ? "Not delivered to your country" : undefined}
                    >
                      {isSelected ? <Check size={14} className="product-format-option-check" aria-hidden="true" /> : null}
                      <span className="product-format-option-label">
                        <OptionIcon size={15} className="product-format-option-icon" aria-hidden="true" />
                        {option?.label}
                      </span>
                      <span className="product-format-option-price">
                        {available
                          ? `${formatResolvedPrice(optPricing)}${String(optProduct?.productType || "").toLowerCase() === "bulk" ? " / copy" : ""}`
                          : option.status === "not-in-country"
                            ? "Not available in your country"
                            : "Out of stock"}
                      </span>
                      {available && optHint ? <span className="product-format-option-hint">{optHint}</span> : null}
                    </button>
                  );
                })}
              </div>
              {(() => {
                const selectedOption = product.publicOptions.find(
                  (option) => String(option?.product?._id || "") === selectedOptionId
                );
                if (!selectedOption) return null;
                const blurb = getFormatBlurb(
                  selectedOption,
                  product.formatNotes,
                  formatTypeNotes[String(selectedOption?.product?.formatTypeKey || "")] || ""
                );
                const SpotIcon = FORMAT_ICONS[blurb.kind] || Package;
                return (
                  <div
                    key={selectedOptionId}
                    id="product-format-spotlight"
                    className={`product-format-spotlight kind-${blurb.kind}`}
                    aria-live="polite"
                  >
                    <span className="product-format-spotlight-icon" aria-hidden="true">
                      <SpotIcon size={22} strokeWidth={2} />
                    </span>
                    <div className="product-format-spotlight-body">
                      <p className="product-format-spotlight-text">
                        <strong>{selectedOption.label}:</strong> {blurb.text}
                      </p>
                      {blurb.chips.length > 0 ? (
                        <ul className="product-format-spotlight-chips">
                          {blurb.chips.map((chip) => {
                            const ChipIcon = FORMAT_CHIP_ICONS[chip.kind] || Check;
                            return (
                              <li key={chip.kind} className={`chip-${chip.kind}`}>
                                <ChipIcon size={13} aria-hidden="true" />
                                {chip.text}
                              </li>
                            );
                          })}
                        </ul>
                      ) : null}
                    </div>
                  </div>
                );
              })()}
            </div>
          )}
          <hr />
          {buyProduct ? (
            <>
              <div className="price-block">
                <p className="price">
                  <strong>{formatCurrencyExact(displayPrice, displayCurrency)}</strong>
                  {isBulkBuy ? <small className="product-bulk-unit">per copy</small> : null}
                  {pricing.priceType === "international-country"
                    ? <small>{pricing.matchedCountry} price</small>
                    : pricing.isInternational
                      ? <small>International price</small>
                      : null}
                </p>
                {isBundle && bundleOriginalTotal > displayPrice ? (
                  <div className="bundle-savings-box">
                    <span>Individual total: {formatCurrencyExact(bundleOriginalTotal, displayCurrency)}</span>
                    <strong>You save {formatCurrencyExact(bundleSavings, displayCurrency)}</strong>
                  </div>
                ) : null}
                {hasListPrice ? (
                  <p className="price-meta">
                    {shownMrp ? "M.R.P." : "Regular price"}: <span>{formatCurrencyExact(listPrice, displayCurrency)}</span> ({discountPercent}% off)
                  </p>
                ) : null}
                {isBulkBuy ? (
                  <ul className="product-bulk-facts">
                    <li>Minimum order: {BULK_QTY_CHOICES[0]} copies</li>
                    {bulkSavingPerCopy > 0 ? (
                      <li className="product-bulk-saving">
                        {formatCurrencyExact(bulkSavingPerCopy, displayCurrency)} less per copy than buying single copies (
                        {formatCurrencyExact(bulkRetailPrice, displayCurrency)})
                      </li>
                    ) : null}
                  </ul>
                ) : null}
                <p className="tax-note">Inclusive of all taxes</p>
              </div>
              {productOffers.length > 0 && (
                <div className="product-coupon-offers" aria-label="Coupon offers for this product">
                  {productOffers.map((coupon) => {
                    const minOrder = Number(coupon.minOrder || 0);
                    return (
                      <div key={coupon._id || coupon.code} className="product-coupon-offer">
                        <Tag size={16} className="product-coupon-offer-icon" aria-hidden="true" />
                        <p>
                          <strong>
                            {coupon.type === "percentage"
                              ? `Extra ${Number(coupon.value || 0)}% off`
                              : `Extra ${formatCurrencyExact(Number(coupon.value || 0), "INR")} off`}
                          </strong>{" "}
                          with code <span className="product-coupon-code">{coupon.code}</span>
                          {minOrder > 0 ? ` when you buy ${formatCurrencyExact(minOrder, "INR")} or more of this item` : ""}
                          . Apply it at checkout.
                        </p>
                        <button
                          type="button"
                          className="product-coupon-copy"
                          onClick={() => copyCouponCode(coupon.code)}
                          aria-label={`Copy coupon code ${coupon.code}`}
                        >
                          <Copy size={14} aria-hidden="true" /> Copy
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
              <p className="stock">
                {buyProduct.isDigital === true ? (
                  <span className="in-stock">
                    {/* A bundle needs set-up time when any of its items does, same as the note under the buttons */}
                    {buyProduct.externalAccessManual === true || isManualAccessProduct(buyProduct)
                      ? "Access within 24–48 hours"
                      : isKindleProduct(buyProduct)
                        ? "Sold on Amazon Kindle"
                        : "Instant digital access"}
                  </span>
                ) : buyProduct.stock > 0 ? (
                  <span className="in-stock">
                    {isBulkBuy && bulkStock < BULK_QTY_CHOICES[BULK_QTY_CHOICES.length - 1]
                      ? `In stock: ${bulkStock} copies`
                      : "In Stock"}
                  </span>
                ) : (
                  <span className="out-stock">Out of Stock</span>
                )}
              </p>
            </>
          ) : (
            <p className="stock">
              <span className="out-stock">This product is currently unavailable.</span>
            </p>
          )}
        </div>

        <div className="product-right">
          {optionParentId ? (
            <Link to={productPath(typeof product.optionParent === "object" ? product.optionParent : { _id: optionParentId })} className="product-option-parent-link">
              Also available in other formats — See all formats
            </Link>
          ) : null}
          <div className="buy-box" ref={setBuyBoxEl}>
            {!buyProduct ? (
              <>
                <p className="out-stock">This product is currently unavailable.</p>
                <button className="add-cart-btn" disabled>Add to Cart</button>
                <button className="buy-now-btn" disabled>Buy Now</button>
              </>
            ) : (
              <>
                {isBulkBuy ? null : (
                <p className="buy-price">
                  {formatCurrencyExact(calculatedTotalPrice, displayCurrency)}
                  {currentQty > 1 ? (
                    <span className="product-buy-price-multiplier">
                      ({formatResolvedPrice(pricing)} × {currentQty} copies)
                    </span>
                  ) : null}
                </p>
                )}
                {/* <p className="delivery">Fast Delivery</p> */}
                <p className="buy-box-note">
                  {isManualAccessProduct(buyProduct)
                    ? "After you pay, our team will set up your access and email you when it's ready. You'll then find it in My Digital Library."
                    : isExternalDelivery(buyProduct)
                      ? "Delivered via another website. After purchase, find your link in My Digital Library."
                      : isKindleBook
                        ? "Kindle edition: sold and delivered by Amazon Kindle."
                        : (buyProduct.isDigital === true || isDigitalOnlyBundle(buyProduct))
                          ? "Digital product: read it in My Digital Library right after you pay. No shipping needed."
                          : ""}
                </p>

                {isKindleBook ? (
                  <div className="product-kindle-btn-wrap">
                    <a
                      href={buyProduct.kindleLink || "https://www.amazon.in/s?k=kindle+digital+sanskrit+guru"}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="product-kindle-cta-btn"
                    >
                      <Smartphone size={16} className="ui-inline-icon" aria-hidden="true" />Buy Kindle Edition on Amazon <ExternalLink size={14} className="ui-inline-icon-end" aria-hidden="true" />
                    </a>
                    <p className="product-kindle-note">
                      Kindle books are sold and fulfilled directly on Amazon Kindle Store.
                    </p>
                  </div>
                ) : (
                  <>
                    {digitalOwnership.blocked ? (
                      <div className="product-purchased-alert">
                        <p className="product-purchased-alert-title">
                          <AlertTriangle size={16} className="ui-inline-icon" aria-hidden="true" />{digitalOwnership.message || "You have already purchased this web version."}
                        </p>
                        {digitalOwnership.giftAllowed && (
                          <p style={{ margin: "6px 0 0", fontSize: "12px", color: "#991b1b" }}>
                            Tick &quot;Purchase as a gift for someone else&quot; below to proceed.
                          </p>
                        )}
                        {digitalOwnership.giftAllowed && (
                          <label className="product-purchased-gift-label">
                            <input
                              type="checkbox"
                              checked={purchaseAsGift}
                              onChange={(e) => setPurchaseAsGift(e.target.checked)}
                              className="product-purchased-checkbox"
                            />
                            <Gift size={15} className="ui-inline-icon" aria-hidden="true" />Purchase as a gift for someone else
                          </label>
                        )}
                      </div>
                    ) : digitalOwnership.notice ? (
                      <div
                        className="product-ownership-notice"
                        style={{
                          margin: "10px 0 16px",
                          padding: "12px",
                          borderRadius: "8px",
                          border: "1px solid #93c5fd",
                          backgroundColor: "#eff6ff",
                          color: "#1e40af",
                          fontSize: "13px",
                          lineHeight: 1.4,
                          textAlign: "left"
                        }}
                      >
                        <p style={{ margin: 0, fontWeight: "600", display: "flex", alignItems: "center", gap: "6px" }}>
                          <Info size={16} style={{ flexShrink: 0 }} aria-hidden="true" />{digitalOwnership.message}
                        </p>
                        {digitalOwnership.upgradeCredit > 0 && (() => {
                          const mergedDetails = getMergedUpgradeOwnedDetails(digitalOwnership.upgradeCreditItems);
                          return (
                            <div style={{ marginTop: "6px", color: "#1e3a8a", fontSize: "12.5px" }}>
                              <p style={{ margin: "0 0 6px", fontWeight: "500" }}>
                                You already own these, so {formatCurrencyExact(digitalOwnership.upgradeCredit, digitalOwnership.currency)} is taken off the price automatically at checkout.
                              </p>
                              <div style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
                                {mergedDetails.map((od) => (
                                  <div key={od.name} style={{ display: "flex", justifyContent: "space-between" }}>
                                    <span>{od.name}</span>
                                    <span>{od.amount !== null ? `-${formatCurrencyExact(od.amount, digitalOwnership.currency)}` : ""}</span>
                                  </div>
                                ))}
                                <div style={{ display: "flex", justifyContent: "space-between", fontWeight: "700", marginTop: "4px", borderTop: "1px dashed #bfdbfe", paddingTop: "4px" }}>
                                  <span>Total taken off</span>
                                  <span>-{formatCurrencyExact(digitalOwnership.upgradeCredit, digitalOwnership.currency)}</span>
                                </div>
                              </div>
                            </div>
                          );
                        })()}
                        {digitalOwnership.giftAllowed && (
                          <label className="product-purchased-gift-label" style={{ marginTop: "10px" }}>
                            <input
                              type="checkbox"
                              checked={purchaseAsGift}
                              onChange={(e) => setPurchaseAsGift(e.target.checked)}
                              className="product-purchased-checkbox"
                            />
                            <Gift size={15} className="ui-inline-icon" aria-hidden="true" />Purchase as a gift for someone else
                          </label>
                        )}
                      </div>
                    ) : null}

                    {isBulkBuy ? (
                      <div className="product-bulk-buy">
                        <span className="product-bulk-buy-label" id="product-bulk-qty-label">How many copies?</span>
                        <div className="product-bulk-qty-chips" role="radiogroup" aria-labelledby="product-bulk-qty-label">
                          {BULK_QTY_CHOICES.map((num) => {
                            const tooMany = bulkStock > 0 && num > bulkStock;
                            const selected = Number(qty) === num;
                            return (
                              <button
                                key={num}
                                type="button"
                                role="radio"
                                aria-checked={selected}
                                className={`product-bulk-qty-chip${selected ? " is-selected" : ""}`}
                                disabled={tooMany}
                                title={tooMany ? `Only ${bulkStock} copies in stock` : undefined}
                                onClick={() => setQty(num)}
                              >
                                <span className="product-bulk-qty-chip-num">{num}</span>
                                <span className="product-bulk-qty-chip-total">
                                  {formatCurrencyExact(Math.round(displayPrice * num * 100) / 100, displayCurrency).replace(/\.00$/, "")}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                        <div className="product-bulk-summary" aria-live="polite">
                          <span className="product-bulk-summary-line">
                            {currentQty} copies × {formatCurrencyExact(displayPrice, displayCurrency)}
                          </span>
                          <span className="product-bulk-summary-total">
                            <span>Total</span>
                            <strong>{formatCurrencyExact(calculatedTotalPrice, displayCurrency)}</strong>
                          </span>
                          {(() => {
                            // The next amount up, when it is in stock: a gentle "for a bigger class" hint
                            const next = BULK_QTY_CHOICES.find((n) => n > currentQty && (bulkStock === 0 || n <= bulkStock));
                            if (!next) return null;
                            return (
                              <button type="button" className="product-bulk-summary-next" onClick={() => setQty(next)}>
                                For a bigger group: {next} copies for{" "}
                                {formatCurrencyExact(Math.round(displayPrice * next * 100) / 100, displayCurrency)}
                              </button>
                            );
                          })()}
                          {bulkSavingPerCopy > 0 ? (
                            <span className="product-bulk-summary-saving">
                              You save {formatCurrencyExact(Math.round(bulkSavingPerCopy * currentQty * 100) / 100, displayCurrency)} compared with single copies
                            </span>
                          ) : null}
                          <span className="product-bulk-summary-note">Delivery is charged by weight at checkout.</span>
                        </div>
                      </div>
                    ) : isDigitalItem(buyProduct) ? (
                      <div className="product-digital-badge-wrap">
                        <p className="product-digital-badge-pill">
                          {isManualAccessProduct(buyProduct)
                            ? <><Globe size={14} className="ui-inline-icon" aria-hidden="true" />Access will be provided within 24–48 hours of purchase</>
                            : isExternalDelivery(buyProduct)
                              ? <><Globe size={14} className="ui-inline-icon" aria-hidden="true" />External Digital Access</>
                              : <><Laptop size={14} className="ui-inline-icon" aria-hidden="true" />Web Version – Available for one-time purchase only.</>}
                        </p>
                      </div>
                    ) : (
                      <div>
                        <div className="product-qty-stepper" role="group" aria-label="Quantity">
                          <button
                            type="button"
                            className="product-qty-btn"
                            aria-label="Decrease quantity"
                            disabled={Number(qty || 1) <= 1}
                            onClick={() => setQty(Number(qty || 1) > 1 ? Number(qty || 1) - 1 : 1)}
                          >
                            <Minus size={18} strokeWidth={2.5} aria-hidden="true" />
                          </button>
                          <input
                            type="number"
                            inputMode="numeric"
                            aria-label="Quantity"
                            className="product-qty-input"
                            value={qty}
                            min="1"
                            max={retailMaxQty}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val === "") {
                                setQty("");
                              } else {
                                const num = parseInt(val, 10);
                                if (!isNaN(num)) {
                                  setQty(Math.max(1, Math.min(retailMaxQty, num)));
                                }
                              }
                            }}
                            onBlur={() => {
                              const num = parseInt(qty, 10);
                              if (qty === "" || isNaN(num) || num < 1) {
                                setQty(1);
                              }
                            }}
                          />
                          <button
                            type="button"
                            className="product-qty-btn"
                            aria-label="Increase quantity"
                            disabled={Number(qty || 1) >= retailMaxQty}
                            onClick={() => setQty(Number(qty || 1) < retailMaxQty ? Number(qty || 1) + 1 : Number(qty || 1))}
                          >
                            <Plus size={18} strokeWidth={2.5} aria-hidden="true" />
                          </button>
                        </div>
                        <p className="product-retail-qty-note">
                          Standard retail order limit: Maximum {MAX_RETAIL_QUANTITY} units.
                        </p>
                      </div>
                    )}

                    {isIntlPhysicalRestricted && (
                      <div className="product-intl-restricted-alert">
                        <strong><AlertTriangle size={15} className="ui-inline-icon" aria-hidden="true" />International Delivery Unavailable:</strong> Physical product shipping to {selectedAddress?.country || "international addresses"} is currently disabled. Only digital products (E-books, Flipbooks & Web versions) can be ordered internationally.
                      </div>
                    )}

                    <button
                      className="add-cart-btn"
                      disabled={(buyProduct.isDigital !== true && buyProduct.stock === 0) || digitalOwnership.blocked || isIntlPhysicalRestricted}
                      onClick={handleAddSelectedToCart}
                      style={isIntlPhysicalRestricted ? { backgroundColor: "#94a3b8", cursor: "not-allowed" } : {}}
                    >
                      {(buyProduct.isDigital !== true && buyProduct.stock === 0) ? "Out of Stock" : isIntlPhysicalRestricted ? "Not Available Internationally" : "Add to Cart"}
                    </button>
                    <button
                      className="buy-now-btn"
                      disabled={(buyProduct.isDigital !== true && buyProduct.stock === 0) || digitalOwnership.blocked || isIntlPhysicalRestricted}
                      onClick={handleBuyNow}
                      style={isIntlPhysicalRestricted ? { backgroundColor: "#94a3b8", cursor: "not-allowed" } : {}}
                    >
                      {(buyProduct.isDigital !== true && buyProduct.stock === 0) ? "Out of Stock" : isIntlPhysicalRestricted ? "Not Available Internationally" : "Buy Now"}
                    </button>

                    {(buyProduct.isDigital === true || buyProduct.stock > 0 || isBulkBuy) && (
                      <div className="product-bulk-quote-section">
                        <p className="product-bulk-quote-hint">
                          {isBulkBuy
                            ? "Need more than 100 copies, or a quote for your school or institution?"
                            : "Planning to purchase in bulk for a school, class, or institution?"}
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setBulkQty(isBulkBuy ? Math.max(Number(qty) || 0, 150) : qty || 20);
                            setShowBulkModal(true);
                          }}
                          className="bulk-quote-btn product-bulk-quote-btn"
                        >
                          <Mail size={15} className="ui-inline-icon" aria-hidden="true" />Request Bulk / Wholesale Quote
                        </button>
                      </div>
                    )}
                  </>
                )}


                {buyProduct?.courseLink ? (
                  <div className="product-course-link-section">
                    <a
                      href={
                        /^https?:\/\//i.test(String(buyProduct.courseLink).trim())
                          ? String(buyProduct.courseLink).trim()
                          : `https://${String(buyProduct.courseLink).trim()}`
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                      className="view-course-btn"
                    >
                      <GraduationCap size={16} className="ui-inline-icon" aria-hidden="true" />View Course on SFH <ExternalLink size={14} className="ui-inline-icon-end" aria-hidden="true" />
                    </a>
                  </div>
                ) : null}
              </>
            )}

            {/* <p className="secure-line">Secure transaction</p> */}
          </div>
          {/* Description after the buy buttons, so Add to Cart sits right under the price */}
          <div className="description product-right-description" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(shownDescription || "") }} />
        </div>
      </div>

      <div className="product-details-section" id="product-details">
        <div className="product-details-head">
          <h3>Product Details</h3>
          <p>Key information about this item before you place your order.</p>
        </div>

        {/* Only facts not already shown at the top of the page (name, rating and reviews are) */}
        {(() => {
          const facts = [];
          const selectedLabel = isOptionsParent(product) && selectedOptionEntry ? optionDisplayLabel(selectedOptionEntry) : "";
          if (selectedLabel) facts.push({ label: "Format", value: selectedLabel });
          // Stock and category are already shown at the top of the page
          if (isBundle) {
            facts.push({ label: "In this bundle", value: `${bundleItems.length} ${bundleItems.length === 1 ? "product" : "products"}` });
          }
          return facts.length > 0 ? (
            <div className="product-details-grid product-details-facts">
              {facts.map((fact) => (
                <div key={fact.label} className="product-detail-card">
                  <span>{fact.label}</span>
                  <strong>{fact.value}</strong>
                </div>
              ))}
            </div>
          ) : null;
        })()}

        {/* Compare formats: what each one gives, how it arrives and its price. A row selects it. */}
        {compareOptions.length > 0 ? (
          <div className="product-details-description product-compare">
            <h4>Compare formats</h4>
            <div className="product-compare-table" role="table" aria-label="Compare formats">
              <div className="product-compare-row product-compare-head" role="row">
                <span role="columnheader">Format</span>
                <span role="columnheader">What you get</span>
                <span role="columnheader">Delivery</span>
                <span role="columnheader">Price</span>
              </div>
              {orderFormatOptions(shownFormatOptions, formatContext).map((option) => {
                const optProduct = option?.product;
                const optId = String(optProduct?._id || "");
                const blurb = getFormatBlurb(option, product.formatNotes, formatTypeNotes[String(optProduct?.formatTypeKey || "")] || "");
                const RowIcon = FORMAT_ICONS[blurb.kind] || Package;
                // The admin's own line for this format wins, then its "About" point, then the automatic line
                const ownNote = (Array.isArray(product.formatNotes) ? product.formatNotes : []).find(
                  (n) => String(n?.label || "").trim().toLowerCase() === String(option?.label || "").trim().toLowerCase() && String(n?.note || "").trim()
                );
                const whatYouGet = ownNote ? String(ownNote.note).trim() : aboutForFormat.get(optId) || blurb.text;
                const available = option.status === "available";
                const isSelected = optId === selectedOptionId;
                return (
                  <div
                    key={optId || option?.label}
                    role="row"
                    className={`product-compare-row${isSelected ? " is-selected" : ""}${available ? "" : " is-unavailable"}`}
                  >
                    <span role="cell" className="product-compare-format">
                      <RowIcon size={16} aria-hidden="true" />
                      <strong>{option?.label}</strong>
                    </span>
                    <span role="cell" className="product-compare-text">{whatYouGet}</span>
                    <span role="cell" className="product-compare-delivery">{blurb.chips[0]?.text || "—"}</span>
                    <span role="cell" className="product-compare-price">
                      {available ? (
                        <>
                          <strong>{formatResolvedPrice(getProductPriceDetails(optProduct, selectedAddress?.country))}</strong>
                          {isSelected ? (
                            <span className="product-compare-chosen"><Check size={13} aria-hidden="true" />Chosen</span>
                          ) : (
                            <button type="button" className="product-compare-choose" onClick={() => handleSelectOption(optProduct)}>
                              Choose
                            </button>
                          )}
                        </>
                      ) : (
                        <span className="product-compare-status">
                          {option.status === "not-in-country" ? "Not available in your country" : "Out of stock"}
                        </span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {isBundle && bundleItems.length > 0 ? (() => {
          // Big bundles start with the first few items (8 = two full rows; phones show 4) and a "Show all" button
          const BUNDLE_PREVIEW = 8;
          const canCollapse = bundleItems.length > BUNDLE_PREVIEW + 2;
          const visibleItems = canCollapse && !showAllBundleItems ? bundleItems.slice(0, BUNDLE_PREVIEW) : bundleItems;
          return (
          <div className="product-details-description product-bundle-section" id="bundle-items">
            <h4>
              Included in this bundle{" "}
              <span className="product-bundle-count">{bundleItems.length} {bundleItems.length === 1 ? "item" : "items"}</span>
            </h4>
            <ul className={`product-bundle-list ${canCollapse && !showAllBundleItems ? "is-collapsed" : ""}`} id="product-bundle-list">
              {visibleItems.map((item, index) => {
                const includedProduct = item?.product;
                const includedId = includedProduct?._id || item?.product;
                const includedName = includedProduct?.name || item?.name || "Included Item";
                const includedImage = includedProduct?.image || item?.image || "";
                const includedPrice = includedProduct ? Number(getProductPriceDetails(includedProduct, selectedAddress?.country).price || 0) : Number(item?.price || 0);
                const isDigitalItem = item?.isDigital === true || includedProduct?.isDigital === true;
                // Digital parts show their own format (Web Version, Flipbook, Kindle...). Physical parts
                // show the medium when the combo format sets one (e.g. "USB" for content shipped on a USB),
                // otherwise a neutral label (a combo can hold devices and pendrives, not only books).
                const includedDigitalType = String(includedProduct?.digitalType || item?.digitalType || "").trim();
                const digitalFormatLabel =
                  includedDigitalType && includedDigitalType.toLowerCase() !== "other" ? includedDigitalType : "Digital";
                const physicalFormatLabel = String(item?.digitalType || "").trim() || "Physical item";
                const qty = Math.max(1, Number(item?.quantity || 1));
                const linkTo = includedProduct?._id ? productPath(includedProduct) : "";

                const body = (
                  <>
                    <div className="bundle-item-img-wrap">
                      {includedImage ? (
                        <img src={includedImage} alt="" className="bundle-item-img" loading="lazy" />
                      ) : (
                        <Package size={22} aria-hidden="true" />
                      )}
                    </div>
                    <div className="bundle-item-content">
                      <strong className="bundle-item-name" title={includedName}>
                        {includedName}
                      </strong>
                      <div className="bundle-item-meta">
                        {isDigitalItem ? (
                          <span className="bundle-format-tag bundle-format-tag--digital"><Laptop size={12} className="ui-inline-icon" aria-hidden="true" />{digitalFormatLabel}</span>
                        ) : (
                          <span className="bundle-format-tag bundle-format-tag--physical"><Package size={12} className="ui-inline-icon" aria-hidden="true" />{physicalFormatLabel}</span>
                        )}
                        {qty > 1 ? <span className="bundle-item-qty-badge">x{qty}</span> : null}
                        {includedPrice > 0 ? (
                          <span className="bundle-item-price-val">{formatCurrencyExact(includedPrice * qty, displayCurrency)}</span>
                        ) : null}
                      </div>
                    </div>
                  </>
                );

                return (
                  <li key={`${includedId || "bundle-item"}-${index}`}>
                    {linkTo ? (
                      <Link to={linkTo} className="bundle-item-card is-link" aria-label={`${includedName} – view item`}>
                        {body}
                      </Link>
                    ) : (
                      <div className="bundle-item-card">{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
            {canCollapse ? (
              <button
                type="button"
                className={`product-bundle-toggle ${showAllBundleItems ? "is-open" : ""}`}
                aria-expanded={showAllBundleItems}
                aria-controls="product-bundle-list"
                onClick={() => {
                  if (showAllBundleItems) {
                    document.getElementById("bundle-items")?.scrollIntoView({ behavior: "smooth", block: "start" });
                  }
                  setShowAllBundleItems((v) => !v);
                }}
              >
                {showAllBundleItems ? "Show less" : `Show all ${bundleItems.length} items`}
                <ChevronDown size={16} aria-hidden="true" />
              </button>
            ) : null}
          </div>
          );
        })() : null}

        {(compareOptions.length > 0 ? generalAboutPoints : aboutProductPoints).length > 0 ? (
          <div className="product-details-description">
            <h4>About this product</h4>
            <ul className="product-about-list">
              {(compareOptions.length > 0 ? generalAboutPoints : aboutProductPoints).map((point) => (
                // Points typed with their own bullet ("•Laṭ – ...") would show two
                <li key={point}>{String(point).replace(/^[\s•·\u2022\-–]+/, "")}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {/* Seller and policy information (what Indian e-commerce rules ask a listing to show) */}
        <div className="product-details-description product-seller-info" id="seller-information">
          <h4>Seller &amp; policies</h4>
          <dl className="product-seller-list">
            {storeSettings?.sellerDetails?.legalName ? (
              <>
                <dt>Sold by</dt>
                <dd>{storeSettings.sellerDetails.legalName}</dd>
              </>
            ) : null}
            {storeSettings?.sellerDetails?.address ? (
              <>
                <dt>Address</dt>
                <dd>{storeSettings.sellerDetails.address}</dd>
              </>
            ) : null}
            {storeSettings?.sellerDetails?.gstin ? (
              <>
                <dt>GSTIN</dt>
                <dd>{storeSettings.sellerDetails.gstin}</dd>
              </>
            ) : null}
            <dt>Price</dt>
            <dd>M.R.P. and selling price include all taxes (GST). Delivery charges, if any, are shown before you pay.</dd>
            <dt>Delivery</dt>
            <dd>
              {buyProduct?.isDigital === true
                ? "Digital item: no shipping. You open it from your Digital Library after payment."
                : "Shipped to your address. We email you when your order is on its way."}
            </dd>
            <dt>Returns &amp; refunds</dt>
            <dd><Link to="/shipping-refund-policy">Read the shipping, cancellation, returns and refund policy</Link></dd>
            <dt>Customer care</dt>
            <dd><Link to="/contact">Contact us</Link> · <Link to="/faq">Frequently asked questions</Link></dd>
            <dt>Terms</dt>
            <dd><Link to="/terms-and-conditions">Terms and conditions</Link> · <Link to="/privacy-policy">Privacy policy</Link></dd>
          </dl>
        </div>

      </div>

      {/* ── Customer Reviews Section ─────────────────────────────────── */}
      <div className="reviews-section" id="reviews-section">
        <div className="reviews-section-header">
          <div className="reviews-header-titles">
            <h3 className="reviews-main-title">
              Customer Reviews
              <span className="reviews-count-badge">{reviews.length}</span>
            </h3>
            <p className="reviews-subtitle">
              Verified feedback from Sanskrit learners, scholars, and readers worldwide
            </p>
          </div>

          {!isReviewFormOpen && (
            hasUserReviewed ? (
              <div
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  padding: "8px 14px",
                  borderRadius: "8px",
                  backgroundColor: "rgba(16, 185, 129, 0.1)",
                  border: "1px solid rgba(16, 185, 129, 0.3)",
                  color: "#059669",
                  fontSize: "13px",
                  fontWeight: 600
                }}
              >
                <CheckCircle2 size={16} />
                <span>Reviewed by you</span>
              </div>
            ) : reviews.length > 0 ? (
              <button
                type="button"
                className="reviews-write-cta-btn"
                onClick={() => {
                  setIsReviewFormOpen(true);
                  setTimeout(() => {
                    const targetEl = document.getElementById("write-review");
                    if (targetEl) {
                      targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
                      const textarea = targetEl.querySelector("textarea");
                      if (textarea) textarea.focus();
                    }
                  }, 100);
                }}
              >
                <PenLine size={16} />
                <span>Write a Review</span>
              </button>
            ) : null
          )}
        </div>

        {/* ── Review Summary & Breakdown Dashboard ── */}
        <div className="reviews-dashboard-grid">
          {/* 1. Overall Score Box */}
          <div className="reviews-score-card">
            <div className="reviews-score-big">
              {Number(averageRating || product.rating || 0).toFixed(1)}
            </div>
            <div className="reviews-score-stars">
              <StarRating rating={averageRating || product.rating || 0} size={20} />
            </div>
            <div className="reviews-score-meta">
              Based on <strong>{reviews.length}</strong> {reviews.length === 1 ? "rating" : "ratings"}
            </div>
            {verifiedReviewCount > 0 && (
              <div className="reviews-verified-badge-tag">
                <ShieldCheck size={14} />
                <span>
                  {verifiedReviewCount} verified {verifiedReviewCount === 1 ? "purchase" : "purchases"}
                </span>
              </div>
            )}
          </div>

          {/* 2. Rating Breakdown Bars */}
          <div className="reviews-breakdown-card">
            <h4 className="reviews-breakdown-title">Rating Breakdown</h4>
            <div className="reviews-breakdown-list">
              {ratingDistribution.map(({ star, count, percent }) => {
                const isActive = selectedRatingFilter === star;
                return (
                  <button
                    key={star}
                    type="button"
                    className={`reviews-breakdown-row ${isActive ? "active-filter" : ""}`}
                    onClick={() => {
                      setSelectedRatingFilter(isActive ? null : star);
                    }}
                    title={`Filter by ${star} star reviews (${count})`}
                  >
                    <span className="reviews-star-label">
                      {star} <Star size={13} className="star-mini" style={{ fill: "#f59e0b", color: "#f59e0b" }} />
                    </span>
                    <div className="reviews-bar-track">
                      <div
                        className="reviews-bar-fill"
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                    <span className="reviews-bar-percent">{percent}%</span>
                    <span className="reviews-bar-count">({count})</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* ── Review Form (Expandable / Anchorable) ── */}
        {isReviewFormOpen && (
          <div className="reviews-form-panel" id="write-review">
            <div className="reviews-form-header">
              <div className="reviews-form-title-wrap">
                <PenLine size={18} className="form-pen-icon" />
                <h4>Write a Customer Review</h4>
              </div>
              <button
                type="button"
                className="reviews-form-close-btn"
                onClick={handleCancelReview}
                aria-label="Close review form"
              >
                <X size={18} />
              </button>
            </div>

            {hasUserReviewed ? (
              <div className="reviews-login-gate" style={{ padding: "30px 20px", textAlign: "center" }}>
                <div className="reviews-login-gate-icon" style={{ background: "rgba(16, 185, 129, 0.12)", color: "#10b981", margin: "0 auto 12px" }}>
                  <CheckCircle2 size={32} />
                </div>
                <h5 style={{ margin: "0 0 8px", fontSize: "16px", color: "var(--site-text)", fontWeight: 700 }}>
                  You've Already Reviewed This Product
                </h5>
                <p style={{ margin: "0 auto 18px", maxWidth: "440px", fontSize: "13.5px", color: "var(--site-text-soft)", lineHeight: 1.5 }}>
                  Thank you for your valuable feedback! To maintain authentic community ratings, each registered customer can submit one review per product.
                </p>
                <button
                  type="button"
                  className="reviews-form-cancel-btn"
                  onClick={handleCancelReview}
                  style={{ display: "inline-block", padding: "8px 22px" }}
                >
                  Close
                </button>
              </div>
            ) : user ? (
              <div className="reviews-form-body">
                <div className="reviews-form-group">
                  <label className="reviews-form-label">
                    Overall Rating <span className="req-star">*</span>
                  </label>
                  <div className="star-picker-container">
                    <div
                      className="star-picker-row"
                      onMouseLeave={() => setHoverRating(0)}
                    >
                      {[1, 2, 3, 4, 5].map((starVal) => {
                        const activeVal = hoverRating || Number(rating) || 5;
                        const isFilled = starVal <= activeVal;
                        return (
                          <button
                            key={starVal}
                            type="button"
                            className="star-picker-btn"
                            onMouseEnter={() => setHoverRating(starVal)}
                            onClick={() => setRating(String(starVal))}
                            aria-label={`${starVal} Star`}
                          >
                            <Star
                              size={28}
                              style={{
                                color: isFilled ? "#f59e0b" : "#cbd5e1",
                                fill: isFilled ? "#f59e0b" : "transparent"
                              }}
                            />
                          </button>
                        );
                      })}
                    </div>
                    <span className="star-picker-hint">
                      {RATING_DESCRIPTIONS[hoverRating || Number(rating) || 5]}
                    </span>
                  </div>
                </div>

                <div className="reviews-form-group">
                  <div className="reviews-label-row">
                    <label className="reviews-form-label">
                      Your Review <span className="req-star">*</span>
                    </label>
                    <span
                      className="reviews-char-hint"
                      style={{
                        color: reviewWordCount > MAX_REVIEW_WORDS ? "#ef4444" : undefined,
                        fontWeight: reviewWordCount > MAX_REVIEW_WORDS ? 700 : 500
                      }}
                    >
                      {reviewWordCount} / {MAX_REVIEW_WORDS} words
                    </span>
                  </div>
                  <textarea
                    value={comment}
                    onChange={(e) => {
                      setComment(e.target.value);
                      setReviewError("");
                    }}
                    rows={4}
                    placeholder="What did you like or dislike? How was the content, print quality, or language clarity? (Maximum 800 words)"
                    className="reviews-form-textarea"
                    style={
                      reviewWordCount > MAX_REVIEW_WORDS
                        ? { borderColor: "#ef4444", boxShadow: "0 0 0 2px rgba(239, 68, 68, 0.2)" }
                        : undefined
                    }
                  />
                  {reviewWordCount > MAX_REVIEW_WORDS && (
                    <p className="review-form-error-msg" style={{ marginTop: "6px" }}>
                      <AlertTriangle size={14} className="ui-inline-icon" aria-hidden="true" />Word limit exceeded: Your review has {reviewWordCount} words. Please shorten it to at most {MAX_REVIEW_WORDS} words to submit.
                    </p>
                  )}
                  {reviewError && (
                    <p className="review-form-error-msg"><AlertTriangle size={14} className="ui-inline-icon" aria-hidden="true" />{reviewError}</p>
                  )}
                </div>

                {photoEligibility?.canAddPhotos ? (
                  <div className="reviews-form-group">
                    <ReviewPhotoPicker
                      productId={product?._id || id}
                      token={token}
                      photos={reviewPhotos}
                      onChange={setReviewPhotos}
                      maxPhotos={photoEligibility.maxPhotos || 4}
                      disabled={submittingReview}
                    />
                  </div>
                ) : photoEligibility && !photoEligibility.verifiedBuyer ? (
                  <p className="review-photo-buyers-note">Customers who bought this product can also add photos.</p>
                ) : null}

                <div className="reviews-form-actions">
                  <button
                    type="button"
                    className="reviews-form-cancel-btn"
                    onClick={handleCancelReview}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="reviews-form-submit-btn"
                    disabled={submittingReview || reviewWordCount > MAX_REVIEW_WORDS}
                    onClick={submitReview}
                  >
                    {submittingReview ? "Submitting Review..." : "Submit Review"}
                  </button>
                </div>
              </div>
            ) : (
              <div className="reviews-login-gate">
                <div className="reviews-login-gate-icon">
                  <MessageSquare size={28} />
                </div>
                <h5>Sign in to Share Your Review</h5>
                <p>You must have an account to post a review and help the reader community.</p>
                <Link
                  to="/login"
                  state={{ from: `/product/${id}#write-review` }}
                  className="reviews-login-gate-btn"
                >
                  Sign In to Review
                </Link>
              </div>
            )}
          </div>
        )}

        {/* ── Filter & Sort Toolbar ── */}
        {reviews.length > 0 && (
          <div className="reviews-toolbar">
            <div className="reviews-filter-chips">
              <span className="reviews-toolbar-label">
                <Filter size={14} /> Filter:
              </span>
              <button
                type="button"
                className={`reviews-chip ${selectedRatingFilter === null ? "active" : ""}`}
                onClick={() => setSelectedRatingFilter(null)}
              >
                All ({reviews.length})
              </button>
              {reviewsWithPhotos > 0 && (
                <button
                  type="button"
                  className={`reviews-chip ${photosOnly ? "active" : ""}`}
                  aria-pressed={photosOnly}
                  onClick={() => setPhotosOnly((v) => !v)}
                >
                  <Camera size={13} className="ui-inline-icon" aria-hidden="true" /> With photos ({reviewsWithPhotos})
                </button>
              )}
              {ratingDistribution
                .filter((d) => d.count > 0)
                .map((d) => (
                  <button
                    key={d.star}
                    type="button"
                    className={`reviews-chip ${selectedRatingFilter === d.star ? "active" : ""}`}
                    onClick={() => setSelectedRatingFilter(selectedRatingFilter === d.star ? null : d.star)}
                  >
                    {d.star} <Star size={13} fill="currentColor" className="ui-inline-icon" style={{ marginInlineEnd: "0.2em" }} aria-label="star" /> ({d.count})
                  </button>
                ))}
            </div>

            <div className="reviews-sort-wrap">
              <label htmlFor="review-sort-select">Sort by:</label>
              <select
                id="review-sort-select"
                value={reviewSort}
                onChange={(e) => setReviewSort(e.target.value)}
                className="reviews-sort-select"
              >
                <option value="newest">Most Recent</option>
                <option value="highest">Highest Rating</option>
                <option value="lowest">Lowest Rating</option>
              </select>
            </div>
          </div>
        )}

        {/* Active Filter Notice */}
        {selectedRatingFilter !== null && (
          <div className="reviews-active-filter-alert">
            <span>Showing only <strong>{selectedRatingFilter}-star</strong> reviews ({filteredReviews.length} found)</span>
            <button
              type="button"
              className="reviews-clear-filter-btn"
              onClick={() => setSelectedRatingFilter(null)}
            >
              Clear filter
            </button>
          </div>
        )}

        {/* ── Reviews Cards List ── */}
        <div className="reviews-cards-list">
          {filteredReviews.length > 0 ? (
            filteredReviews.map((r, index) => {
              const reviewId = r._id || `rev-${index}`;
              const reviewerName = r.userName || (typeof r.user === "string" ? r.user : r.user?.name) || "Customer";
              const avatarColors = getAvatarColors(reviewerName);
              const initial = reviewerName.trim().charAt(0).toUpperCase() || "U";
              const isHelpfulVoted = helpfulVotes[reviewId]?.voted;
              const helpfulCount = (helpfulVotes[reviewId]?.count || 0) + (r.helpfulCount || 0);

              return (
                <div key={reviewId} className="review-card-modern">
                  <div className="review-card-top">
                    <div className="review-user-info">
                      <div
                        className="review-avatar-circle"
                        style={{ backgroundColor: avatarColors.bg, color: avatarColors.text }}
                      >
                        {initial}
                      </div>
                      <div className="review-user-meta">
                        <div className="review-user-name-row">
                          <strong className="review-user-name">{reviewerName}</strong>
                          {r.verifiedPurchase === true && (
                            <span className="review-verified-tag">
                              <CheckCircle2 size={13} className="check-icon" />
                              Verified Buyer
                            </span>
                          )}
                        </div>
                        {r.createdAt && (
                          <span className="review-date-text">
                            Reviewed on {formatDate(r.createdAt)}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="review-rating-pill">
                      <StarRating rating={r.rating} size={15} />
                      <span className="review-rating-num">{Number(r.rating || 5).toFixed(1)}</span>
                    </div>
                  </div>

                  <div className="review-card-content">
                    <p className="review-comment-text">{r.comment}</p>
                    <ReviewPhotoStrip photos={r.photos} reviewerName={reviewerName} />
                  </div>

                  <div className="review-card-footer">
                    <button
                      type="button"
                      className={`review-helpful-btn ${isHelpfulVoted ? "voted" : ""}`}
                      onClick={() => handleHelpfulClick(reviewId)}
                      title="Mark as helpful"
                    >
                      <ThumbsUp size={14} />
                      <span>{isHelpfulVoted ? "Helpful (Voted)" : "Helpful"}</span>
                      {helpfulCount > 0 && <span className="helpful-count-badge">{helpfulCount}</span>}
                    </button>
                  </div>
                </div>
              );
            })
          ) : reviews.length === 0 ? (
            <div className="reviews-empty-state">
              <div className="reviews-empty-icon">
                <Sparkles size={36} />
              </div>
              <h4>No Customer Reviews Yet</h4>
              <p>
                {isReviewFormOpen
                  ? "Writing your review in the form above..."
                  : "Be the first person to share your experience and thoughts about this book!"}
              </p>
              {!isReviewFormOpen && !hasUserReviewed && (
                <button
                  type="button"
                  className="reviews-empty-cta-btn"
                  onClick={() => {
                    setIsReviewFormOpen(true);
                    setTimeout(() => {
                      const targetEl = document.getElementById("write-review");
                      if (targetEl) targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
                    }, 100);
                  }}
                >
                  <PenLine size={16} />
                  Write the First Review
                </button>
              )}
            </div>
          ) : (
            <div className="reviews-no-filter-results">
              <p>No reviews found matching the selected rating filter ({selectedRatingFilter} stars).</p>
              <button
                type="button"
                className="reviews-chip active"
                onClick={() => setSelectedRatingFilter(null)}
              >
                View all {reviews.length} reviews
              </button>
            </div>
          )}

          {hasMoreReviews && selectedRatingFilter === null && (
            <div className="reviews-load-more-wrap">
              <button
                type="button"
                className="reviews-load-more-btn"
                disabled={isLoadingMoreReviews}
                onClick={handleLoadMoreReviews}
              >
                {isLoadingMoreReviews ? "Loading Reviews..." : "Load More Reviews"}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Related rows: this product's own formats and bundle items are already on the page,
          and the same title is shown once */}
      <ProductRow title="Related Products" products={relatedRow} emptyText="No related products found." />
      <ProductRow title="You may also like" products={alsoLikeRow} />
      {/* Slim buy bar, so Add to Cart stays within reach while reading the rest of the page */}
      {buyProduct && !isKindleBook && buyProduct.productType !== "bulk" ? (() => {
        const cannotBuy = (buyProduct.isDigital !== true && buyProduct.stock === 0) || digitalOwnership.blocked || isIntlPhysicalRestricted;
        const chosenLabel = isOptionsParent(product) && selectedOptionEntry ? optionDisplayLabel(selectedOptionEntry) : "";
        return (
          <div className={`product-buybar${showBuyBar ? " is-visible" : ""}`} aria-hidden={!showBuyBar} role="region" aria-label="Quick buy">
            <div className="product-buybar-inner">
              {product.image ? <img src={String(buyProduct.image || product.image)} alt="" className="product-buybar-img" /> : null}
              <div className="product-buybar-info">
                <strong className="product-buybar-name">{product.name}</strong>
                <span className="product-buybar-meta">
                  {chosenLabel ? (
                    <button
                      type="button"
                      className="product-buybar-format"
                      tabIndex={showBuyBar ? 0 : -1}
                      onClick={() => document.querySelector(".product-format-picker")?.scrollIntoView({ behavior: "smooth", block: "center" })}
                    >
                      {chosenLabel} · Change
                    </button>
                  ) : null}
                  <span className="product-buybar-price">{formatResolvedPrice(getProductPriceDetails(buyProduct, selectedAddress?.country))}</span>
                </span>
              </div>
              <div className="product-buybar-actions">
                <button
                  type="button"
                  className="add-cart-btn"
                  tabIndex={showBuyBar ? 0 : -1}
                  disabled={cannotBuy}
                  onClick={handleAddSelectedToCart}
                >
                  {cannotBuy ? "Unavailable" : "Add to Cart"}
                </button>
                <button
                  type="button"
                  className="buy-now-btn"
                  tabIndex={showBuyBar ? 0 : -1}
                  disabled={cannotBuy}
                  onClick={handleBuyNow}
                >
                  Buy Now
                </button>
              </div>
            </div>
          </div>
        );
      })() : null}

      {/* ── Wholesale / Bulk Enquiry Modal Overlay ── */}
      {showBulkModal && (
        <div className="product-bulk-modal-backdrop">
          <div className="product-bulk-modal-card">
            <div className="product-bulk-modal-header">
              <h3>Request Wholesale / Bulk Quote</h3>
              <button
                type="button"
                onClick={() => setShowBulkModal(false)}
                className="product-bulk-modal-close"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleBulkSubmit} className="product-bulk-modal-form">
              {bulkSuccess ? (
                <div className="product-bulk-modal-success">
                  <span className="product-bulk-modal-success-icon"><CheckCircle2 size={40} aria-hidden="true" /></span>
                  <h4 className="product-bulk-modal-success-title">Enquiry Submitted Successfully!</h4>
                  <p className="product-bulk-modal-success-desc">
                    We have logged your wholesale enquiry. Our administrative team will get back to you with custom rates within 24 hours.
                  </p>
                </div>
              ) : (
                <>
                  <p className="product-bulk-modal-intro">
                    Interested in bulk copies of <strong>{product.name}</strong>? Submitting this form alerts our team to contact you with wholesale pricing.
                  </p>

                  {bulkError && (
                    <div className="product-bulk-modal-error">
                      <AlertTriangle size={14} className="ui-inline-icon" aria-hidden="true" />{bulkError}
                    </div>
                  )}

                  <div className="product-bulk-modal-row">
                    <div className="product-bulk-modal-col">
                      <label className="product-bulk-modal-label">Name <span className="product-bulk-modal-req">*</span></label>
                      <input
                        type="text"
                        required
                        value={bulkName}
                        onChange={(e) => setBulkName(e.target.value)}
                        placeholder="Your Name"
                        className="product-bulk-modal-input"
                      />
                    </div>
                    <div className="product-bulk-modal-col">
                      <label className="product-bulk-modal-label">Email <span className="product-bulk-modal-req">*</span></label>
                      <input
                        type="email"
                        required
                        value={bulkEmail}
                        onChange={(e) => setBulkEmail(e.target.value)}
                        placeholder="your@email.com"
                        className="product-bulk-modal-input"
                      />
                    </div>
                  </div>

                  {/* Row 2: Full-Width Phone & WhatsApp Verification */}
                  <div style={{ marginBottom: "12px" }}>
                    <div className="product-bulk-modal-label-row">
                      <label className="product-bulk-modal-label">Phone <span className="product-bulk-modal-req">*</span></label>
                      {isBulkPhoneVerified ? (
                        <span className="product-bulk-verified-badge">
                          <CheckCircle2 size={13} /> Verified on WhatsApp
                        </span>
                      ) : null}
                    </div>
                    <div className="product-bulk-phone-field-row">
                      <div className={`product-bulk-phone-input-group ${bulkPhoneError ? "invalid-input" : ""}`}>
                        <div
                          className="product-bulk-phone-prefix-wrap"
                          title="Click to change country calling code"
                        >
                          <span className="product-bulk-phone-prefix-display">
                            <span>{currentBulkPhoneData.flag}</span>
                            <span>{currentBulkPhoneData.code}</span>
                            <ChevronDown size={13} className="product-bulk-phone-chevron" />
                          </span>
                          <select
                            className="product-bulk-phone-select-overlay"
                            value={bulkPhoneCountry}
                            onChange={(e) => {
                              setBulkPhoneCountry(e.target.value);
                              if (isBulkPhoneVerified) {
                                setIsBulkPhoneVerified(false);
                                setBulkPhoneVerificationToken("");
                              }
                            }}
                            aria-label="Select Country Phone Code"
                          >
                            {COUNTRY_PHONE_CODES.map((item) => (
                              <option key={`${item.country}-${item.code}`} value={item.country}>
                                {item.flag} {item.code} - {item.country}
                              </option>
                            ))}
                          </select>
                        </div>
                        <input
                          type="tel"
                          required
                          maxLength={16}
                          placeholder={currentBulkPhoneData.placeholder || "Phone number"}
                          value={bulkPhone}
                          onChange={(e) => {
                            setBulkPhone(e.target.value.replace(/[^\d+\s-]/g, ""));
                            if (bulkPhoneError) setBulkPhoneError("");
                            if (isBulkPhoneVerified) {
                              setIsBulkPhoneVerified(false);
                              setBulkPhoneVerificationToken("");
                            }
                          }}
                          className="product-bulk-modal-phone-input"
                        />
                      </div>
                      {Boolean(bulkPhone && !isBulkPhoneVerified) && (
                        <button
                          type="button"
                          onClick={handleOpenBulkOtpModal}
                          className="product-bulk-verify-wa-btn"
                          title="Verify phone number via WhatsApp OTP"
                        >
                          <MessageCircle size={14} /> Verify via WhatsApp
                        </button>
                      )}
                    </div>
                    {bulkPhoneError && (
                      <span className="product-bulk-field-error">
                        {bulkPhoneError}
                      </span>
                    )}
                  </div>

                  {/* Row 3: Quantity Needed & Institution / School Name */}
                  <div className="product-bulk-modal-row">
                    <div className="product-bulk-modal-col">
                      <label className="product-bulk-modal-label">Quantity Needed <span className="product-bulk-modal-req">*</span></label>
                      <input
                        type="number"
                        required
                        min="5"
                        value={bulkQty}
                        onChange={(e) => setBulkQty(Math.max(1, parseInt(e.target.value) || ""))}
                        placeholder="Quantity (e.g. 20)"
                        className="product-bulk-modal-input"
                      />
                    </div>
                    <div className="product-bulk-modal-col">
                      <label className="product-bulk-modal-label">Institution / School Name</label>
                      <input
                        type="text"
                        value={bulkInst}
                        onChange={(e) => setBulkInst(e.target.value)}
                        placeholder="e.g. Sanskrit Academy / Public School"
                        className="product-bulk-modal-input"
                      />
                    </div>
                  </div>

                  <div style={{ marginBottom: "20px" }}>
                    <label className="product-bulk-modal-label">Special Requirements / Message</label>
                    <textarea
                      value={bulkMsg}
                      onChange={(e) => setBulkMsg(e.target.value)}
                      rows={3}
                      placeholder="Specify if you require bulk shipping outside India, custom print format, or specific delivery timelines."
                      className="product-bulk-modal-textarea"
                    />
                  </div>

                  {/* Honeypot field hidden from humans */}
                  <div style={{ display: "none" }}>
                    <input
                      type="text"
                      name="honey_pot_field"
                      value={honeyValue}
                      onChange={(e) => setHoneyValue(e.target.value)}
                      tabIndex="-1"
                      autoComplete="off"
                    />
                  </div>

                  <div style={{ display: "flex", gap: "12px", justifyContent: "flex-end" }}>
                    <button
                      type="button"
                      onClick={() => setShowBulkModal(false)}
                      style={{
                        padding: "8px 16px",
                        borderRadius: "6px",
                        border: "1px solid var(--border-color, #cbd5e1)",
                        background: "transparent",
                        fontSize: "13.5px",
                        cursor: "pointer",
                        color: "inherit"
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={bulkSubmitting}
                      style={{
                        padding: "8px 20px",
                        borderRadius: "6px",
                        border: "none",
                        backgroundColor: "#2563eb",
                        color: "#fff",
                        fontSize: "13.5px",
                        fontWeight: "600",
                        cursor: "pointer"
                      }}
                    >
                      {bulkSubmitting ? "Submitting..." : "Submit Enquiry"}
                    </button>
                  </div>
                </>
              )}
            </form>
          </div>
        </div>
      )}

      {isBulkOtpModalOpen && (
        <WhatsAppOtpModal
          phone={getFullBulkPhoneNumber()}
          isOpen={isBulkOtpModalOpen}
          onClose={() => setIsBulkOtpModalOpen(false)}
          onVerified={handleBulkOtpVerified}
        />
      )}

      {showLightbox && activeMedia?.kind === "trailer" && activeMedia.trailerType !== "link" && (
        <div className="product-lightbox-modal" onClick={() => setShowLightbox(false)}>
          <div className="product-lightbox-content" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="lightbox-close-btn"
              onClick={() => setShowLightbox(false)}
              aria-label="Close video"
            >
              <X size={22} aria-hidden="true" />
            </button>
            {activeMedia.trailerType === "iframe" ? (
              <iframe
                src={activeMedia.src}
                title={activeMedia.title}
                className="product-lightbox-video"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
              />
            ) : (
              <video className="product-lightbox-video" controls autoPlay preload="metadata">
                <source src={activeMedia.src} />
              </video>
            )}
          </div>
        </div>
      )}

      {showLightbox && activeMedia?.kind === "image" && (
        <div className="product-lightbox-modal" onClick={() => setShowLightbox(false)}>
          <div className="product-lightbox-content" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="lightbox-close-btn"
              onClick={() => setShowLightbox(false)}
              aria-label="Close image preview"
            >
              <X size={22} aria-hidden="true" />
            </button>

            {mediaItems.length > 1 && (
              <>
                <button
                  type="button"
                  className="lightbox-nav-btn prev"
                  onClick={handlePrevMedia}
                  aria-label="Previous image"
                >
                  ‹
                </button>
                <button
                  type="button"
                  className="lightbox-nav-btn next"
                  onClick={handleNextMedia}
                  aria-label="Next image"
                >
                  ›
                </button>
              </>
            )}

            <ZoomableImage
              src={activeMedia?.src || galleryImages[0] || product.image || "/no-image.webp"}
              alt={product.name}
              className="product-lightbox-img"
            />
            {mediaItems.length > 1 && (
              <div className="main-image-counter-pill product-lightbox-counter">
                {currentMediaNum} / {mediaItems.length}
              </div>
            )}
          </div>
        </div>
      )}

      {showReviewSuccessModal && (
        <div className="review-redirect-modal-backdrop" onClick={() => setShowReviewSuccessModal(false)}>
          <div className="review-redirect-modal" onClick={(e) => e.stopPropagation()}>
            <div className="review-success-popup-icon"><Check size={32} strokeWidth={3} aria-hidden="true" /></div>
            <h2>Review Added Successfully!</h2>
            <p>Thank you for sharing your feedback. Your review has been added to this product.</p>
            <div className="review-redirect-modal-actions">
              <button
                type="button"
                className="review-redirect-btn-primary"
                onClick={() => setShowReviewSuccessModal(false)}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default Product;
