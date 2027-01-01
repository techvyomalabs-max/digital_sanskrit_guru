import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Search, X, ChevronUp, ChevronDown, Check, CheckCircle2, Trash2, Laptop, Lock, GraduationCap, Package, PenLine, Upload, Download, FileText, Link2, Eye, EyeOff, Layers } from "lucide-react";
import axios from "axios";
import { Link } from "react-router-dom";
import DOMPurify from "dompurify";
import { useAuth } from "../hooks/useAuth";
import { useDialog } from "../hooks/useDialog";
import { uploadImageDataUrl } from "../utils/mediaUpload";
import AdminSidebar from "../components/admin/AdminSidebar";
import ProductTypesManager from "../components/admin/ProductTypesManager";
import ProductTypesTable from "../components/admin/ProductTypesTable";
import { DEFAULT_PRODUCT_TYPES } from "../utils/productTypeDefaults";
import { COUNTRY_OPTIONS } from "../utils/countryOptions";
import { formatDate, formatDateForFileName, formatTime } from "../utils/date";
import { buildProductsCsv, buildProductsJson } from "../utils/productsCsv";
import { planProductImport, readImportFile, showValue } from "../utils/productImport";
import "./AdminShared.css";
import "./AdminAddProducts.css";
import { categoryKey } from "../utils/categoryKey";
import { TAX_CATEGORIES } from "../utils/tax";
import { absoluteUrl } from "../utils/seo";
import { slugPreview } from "../utils/productLink";

const DEFAULT_CATEGORY_OPTIONS = [
  "General",
  "Dharma",
  "Grammar",
  "Scriptures",
  "Gita",
  "Chanting",
  "Sanskrit",
  "Books"
];
const DEFAULT_DIGITAL_FORMAT_TYPES = [
  "Web Version",
  "Flipbook",
  "Kindle",
  "E-Book",
  "PDF",
  "Other"
];
const BUILT_IN_DIGITAL_FORMAT_TYPES = ["Web Version", "Flipbook", "Kindle"];
const formatTypeForKind = (kind) => (kind === "physical" ? "physical" : kind === "digital" || kind === "kindle" ? "digital" : "");

const getDigitalFormatTypeLabel = (type) => {
  switch (type) {
    case "Web Version":
      return "Web Version (Online Reader)";
    case "Flipbook":
      return "Flipbook (Interactive Book)";
    case "Kindle":
      return "Kindle E-Book";
    case "E-Book":
      return "Standard E-Book (EPUB/PDF)";
    case "PDF":
      return "PDF Download";
    case "Other":
      return "Other Digital Access";
    default:
      return type;
  }
};

function createEmptyHeroBanner() {
  return { image: "", mobileImage: "", productId: "" };
}

function createEmptyBundleItem() {
  return {
    itemType: "existing",
    productId: "",
    quantity: "1",
    name: "",
    image: "",
    description: "",
    price: "",
    isDigital: false,
    webReaderLink: "",
    kindleLink: "",
    digitalType: "",
    digitalDelivery: "onsite",
    externalAccessLink: "",
    externalAccessLabel: "",
    externalAccessManual: false,
    weight: "",
    length: "",
    width: "",
    height: "",
    formats: []
  };
}

// A combo format row in the form. rowKey ties items to the row (it is the saved key for
// formats loaded from the server, a temporary id for new ones).
function createEmptyBundleFormat() {
  return {
    rowKey: `new-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    key: "",
    label: "",
    type: "",
    price: "",
    stock: "",
    internationalPrice: "",
    weight: "",
    length: "",
    width: "",
    height: ""
  };
}

// A format of a single product: either a new one (the server keeps a hidden product for it)
// or an existing product linked to this listing.
function createEmptySingleFormat(kind = "new", productType = null) {
  return {
    rowKey: `sf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    kind,
    key: "",
    label: productType?.label || "",
    // The type's language (e.g. Kannada); "" = none. Shown as "Choose language" on the product page.
    language: "",
    // The product type (Paper, Web Version...) this format is; "" = a custom format
    typeKey: productType?.key || "",
    type: productType ? formatTypeForKind(productType.kind) : "",
    image: "",
    internationalPrice: "",
    // Online access of a digital format (each digital format has its own)
    digitalType: productType ? (productType.kind === "kindle" ? "Kindle" : productType.label) : "",
    webReaderLink: "",
    digitalDelivery: "onsite",
    externalAccessLink: "",
    externalAccessLabel: "",
    externalAccessManual: false,
    kindleLink: "",
    digitalInstructions: "",
    price: "",
    stock: "",
    weight: "",
    length: "",
    width: "",
    height: "",
    hsnSac: "",
    gstRate: "",
    mrp: "",
    // "" = same category as the product
    category: "",
    productId: ""
  };
}

function createEmptyCountryPrice() {
  return { country: "", price: "" };
}

function createEmptyMarketPrice() {
  return { market: "", regularPrice: "", salePrice: "", startDate: "", endDate: "" };
}

function hasNumericInput(value) {
  return value !== null && value !== undefined && String(value).trim() !== "";
}

function isValidHttpUrl(string) {
  if (!string || typeof string !== "string") return false;
  if (/\s/.test(string)) return false;
  try {
    const url = new URL(string);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}


function hasAnyMarketPriceInput(item) {
  return Boolean(
    String(item?.market || "").trim() ||
      hasNumericInput(item?.regularPrice) ||
      hasNumericInput(item?.salePrice) ||
      String(item?.startDate || "").trim() ||
      String(item?.endDate || "").trim()
  );
}

function createEmptyRelatedProduct() {
  return { productId: "" };
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.readAsDataURL(file);
  });
}

function SearchableProductSelect({ products = [], value = "", onChange, placeholder = "Search and select product..." }) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const containerRef = useRef(null);

  const selectedProduct = useMemo(
    () => products.find((p) => String(p._id) === String(value)),
    [products, value]
  );

  const filteredProducts = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    if (!query) return products;
    return products.filter(
      (p) =>
        String(p.name || "").toLowerCase().includes(query) ||
        String(p.category || "").toLowerCase().includes(query)
    );
  }, [products, searchTerm]);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  return (
    <div className="searchable-product-select" ref={containerRef}>
      <div
        className={`searchable-select-trigger ${isOpen ? "active" : ""} ${selectedProduct ? "has-value" : ""}`}
        onClick={() => setIsOpen((prev) => !prev)}
      >
        <div className="searchable-select-content">
          {selectedProduct ? (
            <div className="searchable-select-selected-item">
              <img
                src={selectedProduct.image || "/no-image.webp"}
                alt=""
                className="searchable-select-thumb"
              />
              <div className="searchable-select-details">
                <strong className="searchable-select-title">{selectedProduct.name}</strong>
                <span className="searchable-select-sub">
                  {selectedProduct.category || "General"} • ₹{selectedProduct.price}
                </span>
              </div>
            </div>
          ) : (
            <span className="searchable-select-placeholder"><Search size={14} className="ui-inline-icon" aria-hidden="true" />{placeholder}</span>
          )}
        </div>
        <div className="searchable-select-actions">
          {selectedProduct && (
            <button
              type="button"
              className="searchable-select-clear-btn"
              title="Clear selection"
              aria-label="Clear selection"
              onClick={(e) => {
                e.stopPropagation();
                onChange("");
                setSearchTerm("");
              }}
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
          <span className="searchable-select-arrow">{isOpen ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}</span>
        </div>
      </div>

      {isOpen && (
        <div className="searchable-select-dropdown">
          <div className="searchable-select-search-header">
            <span className="search-icon"><Search size={15} aria-hidden="true" /></span>
            <input
              type="text"
              className="searchable-select-input"
              placeholder="Type to search product name or category..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              autoFocus
              onClick={(e) => e.stopPropagation()}
            />
            {searchTerm && (
              <button
                type="button"
                className="searchable-select-input-clear"
                onClick={(e) => {
                  e.stopPropagation();
                  setSearchTerm("");
                }}
                aria-label="Clear search"
              >
                <X size={14} aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="searchable-select-results">
            <div
              className={`searchable-select-option ${!value ? "selected" : ""}`}
              onClick={() => {
                onChange("");
                setIsOpen(false);
                setSearchTerm("");
              }}
            >
              <em>-- None / Select product --</em>
            </div>

            {filteredProducts.length > 0 ? (
              filteredProducts.map((p) => {
                const isSelected = String(p._id) === String(value);
                return (
                  <div
                    key={p._id}
                    className={`searchable-select-option ${isSelected ? "selected" : ""}`}
                    onClick={() => {
                      onChange(p._id);
                      setIsOpen(false);
                      setSearchTerm("");
                    }}
                  >
                    <img src={p.image || "/no-image.webp"} alt="" className="searchable-select-thumb" />
                    <div className="searchable-select-option-info">
                      <strong className="searchable-select-option-name">{p.name}</strong>
                      <span className="searchable-select-option-meta">
                        {p.category || "General"} • ₹{p.price}
                      </span>
                    </div>
                    {isSelected && <span className="searchable-select-checkmark"><Check size={14} strokeWidth={3} aria-hidden="true" /></span>}
                  </div>
                );
              })
            ) : (
              <div className="searchable-select-empty">
                No products found matching "{searchTerm}"
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const image = new window.Image();
    if (!String(src || "").startsWith("data:")) {
      image.crossOrigin = "anonymous";
    }
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not process image."));
    image.src = src;
  });
}

async function optimizeImageSource(source, { maxWidth, maxHeight, quality = 0.82 } = {}) {
  if (!String(source || "").startsWith("data:")) {
    return source;
  }
  const image = await loadImageElement(source);
  const safeMaxWidth = Math.max(1, Number(maxWidth || image.width || 1));
  const safeMaxHeight = Math.max(1, Number(maxHeight || image.height || 1));
  const scale = Math.min(safeMaxWidth / image.width, safeMaxHeight / image.height, 1);
  const targetWidth = Math.max(1, Math.round(image.width * scale));
  const targetHeight = Math.max(1, Math.round(image.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const context = canvas.getContext("2d");
  if (!context) {
    return source;
  }

  try {
    context.drawImage(image, 0, 0, targetWidth, targetHeight);
    const mimeMatch = String(source || "").match(/^data:([^;]+);base64/);
    const mimeType = mimeMatch ? mimeMatch[1] : "image/jpeg";
    return canvas.toDataURL(mimeType, mimeType === "image/jpeg" || mimeType === "image/webp" ? quality : undefined);
  } catch {
    throw new Error("This image source does not allow optimization.");
  }
}

async function optimizeImageFile(file, options) {
  const source = await readFileAsDataUrl(file);
  return optimizeImageSource(source, options);
}

async function optimizeHeroBannerFile(file) {
  return optimizeImageFile(file, {
    maxWidth: 2048,
    maxHeight: 1080,
    quality: 0.95
  });
}

function AdminAddProducts() {
  const { token } = useAuth();
  const { confirm } = useDialog();
  const formSectionRef = useRef(null);
  const nameInputRef = useRef(null);
  const [products, setProducts] = useState([]);
  const [exportingProducts, setExportingProducts] = useState("");
  const [copiedProductId, setCopiedProductId] = useState("");

  const copyBuyLink = (productId) => {
    const buyLink = absoluteUrl(`/buy/${productId}`);
    navigator.clipboard.writeText(buyLink).then(() => {
      setCopiedProductId(productId);
      setTimeout(() => setCopiedProductId(""), 2000);
    });
  };

  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [internationalPrice, setInternationalPrice] = useState("");
  const [internationalCountryPrices, setInternationalCountryPrices] = useState([]);
  const [marketPrices, setMarketPrices] = useState([]);
  const [image, setImage] = useState("");
  const [imagesInput, setImagesInput] = useState("");
  const [trailerVideoUrl, setTrailerVideoUrl] = useState("");
  const [description, setDescription] = useState("");
  const [aboutProduct, setAboutProduct] = useState("");
  // A type of another product: its own content fields to put back to the main product's on save
  const [resetContentFields, setResetContentFields] = useState([]);
  const [discountType, setDiscountType] = useState("none");
  // Combos: set the price by hand instead of using the total of the items' prices
  const [bundlePriceManual, setBundlePriceManual] = useState(false);
  const [festiveOffer, setFestiveOffer] = useState(false);
  const [festiveDiscountPercent, setFestiveDiscountPercent] = useState("0");
  const [productType, setProductType] = useState("single");
  const [isDigital, setIsDigital] = useState(false);
  const [skipOwnershipRules, setSkipOwnershipRules] = useState(false);
  // Tax for this product: blank = automatic (printed books 0%, everything else the store GST rate)
  const [hsnSac, setHsnSac] = useState("");
  // The product's SKU code (optional)
  const [sku, setSku] = useState("");
  // Product link name (/product/<slug>); blank = made from the product name
  const [slug, setSlug] = useState("");
  const [gstRate, setGstRate] = useState("");
  const [digitalType, setDigitalType] = useState("Web Version");
  const [digitalDelivery, setDigitalDelivery] = useState("onsite");
  const [externalAccessLink, setExternalAccessLink] = useState("");
  const [externalAccessLabel, setExternalAccessLabel] = useState("");
  const [externalAccessManual, setExternalAccessManual] = useState(false);
  // Sanskrit From Home (Edmingle) course id: buyers are enrolled there automatically
  const [edmingleBundleId, setEdmingleBundleId] = useState("");
  const [externalLinkError, setExternalLinkError] = useState("");
  const [bundleItemErrors, setBundleItemErrors] = useState({});
  const [webReaderLink, setWebReaderLink] = useState("");
  const [kindleLink, setKindleLink] = useState("");
  const [kindleAsin, setKindleAsin] = useState("");
  const [digitalInstructions, setDigitalInstructions] = useState("");
  const [courseLink, setCourseLink] = useState("");
  const [bundleItems, setBundleItems] = useState([createEmptyBundleItem()]);
  const [bundleFormats, setBundleFormats] = useState([]);
  const [singleFormats, setSingleFormats] = useState([]);
  // Settings → Product types (Paper, Pendrive, Web Version, Audio Book, Kindle...)
  const [productTypes, setProductTypes] = useState(DEFAULT_PRODUCT_TYPES);
  const [showProductTypes, setShowProductTypes] = useState(false);
  // Units sold per product id: { all, last30 } (paid, not cancelled orders)
  const [formatSales, setFormatSales] = useState({});
  // One-line description per format, keyed by lower-case format name (shown under "Choose format")
  const [formatNotes, setFormatNotes] = useState({});
  // Shown in the shop, or hidden (page still opens by link). Formats follow their main listing.
  const [hideFromListings, setHideFromListings] = useState(false);
  // M.R.P. (e.g. printed cover price): optional, display-only, never below the price
  const [mrp, setMrp] = useState("");
  const [visibilityBusyId, setVisibilityBusyId] = useState("");
  const [visibilityMessage, setVisibilityMessage] = useState("");
  const [relatedProductItems, setRelatedProductItems] = useState([createEmptyRelatedProduct()]);
  const [category, setCategory] = useState("General");
  // Other shop categories this product is also listed in (listing only; tax uses `category`)
  const [extraCategories, setExtraCategories] = useState([]);
  const [categoryOptions, setCategoryOptions] = useState(DEFAULT_CATEGORY_OPTIONS);
  const [pricingMarkets, setPricingMarkets] = useState([]);
  const [newCategory, setNewCategory] = useState("");
  const [editingCategoryName, setEditingCategoryName] = useState("");
  const [categoryMessage, setCategoryMessage] = useState("");
  const [digitalFormatTypeOptions, setDigitalFormatTypeOptions] = useState(DEFAULT_DIGITAL_FORMAT_TYPES);
  const [newDigitalType, setNewDigitalType] = useState("");
  const [editingDigitalTypeName, setEditingDigitalTypeName] = useState("");
  const [digitalTypeMessage, setDigitalTypeMessage] = useState("");
  const [stock, setStock] = useState("1");
  const [weight, setWeight] = useState("0");
  const [height, setHeight] = useState("0");
  const [width, setWidth] = useState("0");
  const [length, setLength] = useState("0");
  const [editingProduct, setEditingProduct] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [uploadMessage, setUploadMessage] = useState("");
  // Bulk Import: what the chosen file would change, shown before anything is saved
  const [importPlan, setImportPlan] = useState(null);
  const [applyingImport, setApplyingImport] = useState(false);
  const [importFailures, setImportFailures] = useState([]);
  const [formMessage, setFormMessage] = useState("");
  const [isSavingProduct, setIsSavingProduct] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [isLoadingProducts, setIsLoadingProducts] = useState(true);
  const [heroBanners, setHeroBanners] = useState([createEmptyHeroBanner()]);
  const [activeHeroBannerIndex, setActiveHeroBannerIndex] = useState(0);
  const [isSavingHeroBanner, setIsSavingHeroBanner] = useState(false);
  const [isUploadingHeroBanners, setIsUploadingHeroBanners] = useState(false);
  const [isUploadingDesktopHeroBanners, setIsUploadingDesktopHeroBanners] = useState(false);
  const [isUploadingMobileHeroBanners, setIsUploadingMobileHeroBanners] = useState(false);
  const [heroBannerPreviewMode, setHeroBannerPreviewMode] = useState("desktop");
  const [isUploadingProductImages, setIsUploadingProductImages] = useState(false);
  const [isOptimizingStoredImages, setIsOptimizingStoredImages] = useState(false);
  const [heroBannerMessage, setHeroBannerMessage] = useState("");
  const [isFormOpen, setIsFormOpen] = useState(false);
  const imagePreview = image.trim() || "https://picsum.photos/120";
  const imagePreviews = imagesInput
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 4);

  useEffect(() => {
    let active = true;
    const authHeaders = token ? { headers: { Authorization: `Bearer ${token}` } } : {};

    axios
      .get("/api/settings", authHeaders)
      .then((res) => {
        if (!active) return;
        const nextCategories = Array.isArray(res.data?.productCategories) && res.data.productCategories.length > 0
          ? res.data.productCategories
          : DEFAULT_CATEGORY_OPTIONS;
        setCategoryOptions(nextCategories);
        const nextDigitalTypes = Array.isArray(res.data?.digitalFormatTypes) && res.data.digitalFormatTypes.length > 0
          ? res.data.digitalFormatTypes
          : DEFAULT_DIGITAL_FORMAT_TYPES;
        setDigitalFormatTypeOptions(nextDigitalTypes);
        setPricingMarkets(Array.isArray(res.data?.pricingMarkets) ? res.data.pricingMarkets : []);
        if (Array.isArray(res.data?.productFormatTypes) && res.data.productFormatTypes.length > 0) {
          setProductTypes(res.data.productFormatTypes);
        }
        const nextHeroBanners =
          Array.isArray(res.data?.heroBanners) && res.data.heroBanners.length > 0
            ? res.data.heroBanners.map((item) => ({
                image: String(item?.image || "").trim(),
                mobileImage: String(item?.mobileImage || "").trim(),
                productId: String(item?.productId || "").trim()
              }))
            : [
                {
                  image: String(res.data?.heroBannerImage || "").trim(),
                  mobileImage: "",
                  productId: String(res.data?.heroBannerProductId || "").trim()
                }
              ].filter((item) => item.image);
        setHeroBanners(nextHeroBanners.length > 0 ? nextHeroBanners : [createEmptyHeroBanner()]);
        setActiveHeroBannerIndex(0);
      })
      .catch(() => {
        axios.get("/api/settings/public").then((res) => {
          if (!active) return;
          const nextCategories = Array.isArray(res.data?.productCategories) && res.data.productCategories.length > 0
            ? res.data.productCategories
            : DEFAULT_CATEGORY_OPTIONS;
          setCategoryOptions(nextCategories);
          const nextDigitalTypes = Array.isArray(res.data?.digitalFormatTypes) && res.data.digitalFormatTypes.length > 0
            ? res.data.digitalFormatTypes
            : DEFAULT_DIGITAL_FORMAT_TYPES;
          setDigitalFormatTypeOptions(nextDigitalTypes);
          setPricingMarkets(Array.isArray(res.data?.pricingMarkets) ? res.data.pricingMarkets : []);
          if (Array.isArray(res.data?.productFormatTypes) && res.data.productFormatTypes.length > 0) {
            setProductTypes(res.data.productFormatTypes);
          }
        }).catch(() => {});
        if (!active) return;
        setCategoryOptions(DEFAULT_CATEGORY_OPTIONS);
        setDigitalFormatTypeOptions(DEFAULT_DIGITAL_FORMAT_TYPES);
        setPricingMarkets([]);
        setHeroBanners([createEmptyHeroBanner()]);
        setActiveHeroBannerIndex(0);
      });

    setIsLoadingProducts(true);
    axios
      .get("/api/products/admin/all", authHeaders)
      .then((res) => {
        if (!active) return;
        const data = Array.isArray(res.data) ? res.data : (res.data?.products || []);
        setProducts(data);
      })
      .catch(() => {
        if (!active) return;
        setProducts([]);
      })
      .finally(() => {
        if (!active) return;
        setIsLoadingProducts(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const saveCategoryOptions = async (nextCategories) => {
    const { data } = await axios.put(
      "/api/settings",
      { productCategories: nextCategories },
      { headers: { Authorization: `Bearer ${token}` } }
    );

    const normalized = Array.isArray(data?.productCategories) && data.productCategories.length > 0
      ? data.productCategories
      : DEFAULT_CATEGORY_OPTIONS;
    setCategoryOptions(normalized);
    return normalized;
  };

  const saveDigitalFormatTypeOptions = async (nextTypes) => {
    const { data } = await axios.put(
      "/api/settings",
      { digitalFormatTypes: nextTypes },
      { headers: { Authorization: `Bearer ${token}` } }
    );

    const normalized = Array.isArray(data?.digitalFormatTypes) && data.digitalFormatTypes.length > 0
      ? data.digitalFormatTypes
      : DEFAULT_DIGITAL_FORMAT_TYPES;
    setDigitalFormatTypeOptions(normalized);
    return normalized;
  };

  const saveProductTypes = async (nextTypes) => {
    const { data } = await axios.put(
      "/api/settings",
      { productFormatTypes: nextTypes },
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const saved = Array.isArray(data?.productFormatTypes) && data.productFormatTypes.length > 0 ? data.productFormatTypes : nextTypes;
    setProductTypes(saved);
    return saved;
  };

  const productTypeOf = (row) => productTypes.find((t) => t.key === row?.typeKey) || null;
  // "physical" | "digital" | "kindle" for a format row
  const rowKindOf = (row) => productTypeOf(row)?.kind || (row?.type === "digital" ? "digital" : row?.type === "physical" ? "physical" : "");

  const loadFormatSales = useCallback(async () => {
    try {
      const res = await axios.get("/api/products/admin/format-sales", { headers: { Authorization: `Bearer ${token}` } });
      setFormatSales(res.data?.sales || {});
    } catch {
      setFormatSales({});
    }
  }, [token]);

  useEffect(() => {
    loadFormatSales();
  }, [loadFormatSales]);

  const loadProducts = async () => {
    setIsLoadingProducts(true);
    try {
      const res = await axios.get("/api/products/admin/all", {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = Array.isArray(res.data) ? res.data : (res.data?.products || []);
      setProducts(data);
    } finally {
      setIsLoadingProducts(false);
    }
  };

  const activeHeroBanner = heroBanners[activeHeroBannerIndex] || createEmptyHeroBanner();
  const availableBundleProducts = useMemo(() => {
    const editingId = String(editingProduct?._id || "");
    return products.filter(
      (product) =>
        String(product?._id || "") !== editingId &&
        !product?.bundleFormatKey &&
        product?.hasOptions !== true
    );
  }, [products, editingProduct]);

  // Products that can go inside a bundle: the list above, plus a grouped product's own types
  // (e.g. its Web Version), which are full products with their own price and access. A combo's
  // formats (bundles themselves) stay out, so bundles are never nested.
  const bundleItemProducts = useMemo(() => {
    const editingId = String(editingProduct?._id || "");
    return products.filter((product) => {
      if (String(product?._id || "") === editingId || product?.hasOptions === true || product?.isDeleted === true) return false;
      if (!product?.bundleFormatKey) return true;
      const parentId = String(product?.optionParent?._id || product?.optionParent || "");
      return String(product?.productType || "single") === "single" && parentId !== editingId;
    });
  }, [products, editingProduct]);

  // Single product formats: products that can be linked (not already a format of another listing).
  const linkableFormatProducts = useMemo(() => {
    const editingId = String(editingProduct?._id || "");
    return availableBundleProducts.filter((product) => {
      const parentId = String(product?.optionParent?._id || product?.optionParent || "");
      return !parentId || parentId === editingId;
    });
  }, [availableBundleProducts, editingProduct]);
  const hasSingleFormats = productType === "single" && singleFormats.length > 0;
  // Names of the formats being edited (combo or single), for their one-line descriptions
  const formatNoteLabels = useMemo(() => {
    const rows = productType === "bundle" ? bundleFormats : productType === "single" ? singleFormats : [];
    const seen = new Set();
    return rows
      .map((row) => String(row?.label || "").trim())
      .filter((label) => label && !seen.has(label.toLowerCase()) && seen.add(label.toLowerCase()));
  }, [productType, bundleFormats, singleFormats]);
  const singleFormatProduct = useCallback(
    (row) => products.find((product) => String(product?._id || "") === String(row?.productId || "")),
    [products]
  );
  const isSingleFormatDigital = useCallback(
    (row) => (row.kind === "linked" ? singleFormatProduct(row)?.isDigital === true : row.type === "digital"),
    [singleFormatProduct]
  );
  const hasDigitalSingleFormat = hasSingleFormats && singleFormats.some((row) => row.kind === "new" && row.type === "digital");
  const singleFormatsFromPrice = useMemo(() => {
    if (!hasSingleFormats) return null;
    const prices = singleFormats
      .map((row) => (row.kind === "linked" ? Number(singleFormatProduct(row)?.price) : Number(row.price)))
      .filter((value) => Number.isFinite(value) && String(value) !== "");
    return prices.length ? Math.min(...prices) : null;
  }, [hasSingleFormats, singleFormats, singleFormatProduct]);

  // Combo formats: the value of each format = its ticked items (linked product price or typed value) x qty.
  const hasBundleFormats = productType === "bundle" && bundleFormats.length > 0;
  const hasAnyFormats = hasBundleFormats || hasSingleFormats;
  const bundleFormatTotals = useMemo(() => {
    const totals = {};
    for (const format of bundleFormats) {
      let total = 0;
      for (const item of bundleItems) {
        if (!Array.isArray(item?.formats) || !item.formats.includes(format.rowKey)) continue;
        const productId = String(item?.productId || "").trim();
        const isCustom = item?.itemType === "custom" || (!productId && String(item?.name || "").trim());
        const linked = !isCustom && productId ? products.find((product) => String(product?._id || "") === productId) : null;
        if (!isCustom && !linked) continue;
        const unit = isCustom ? Number(item?.price || 0) : Number(linked?.price || 0);
        total += Math.max(0, unit) * Math.max(1, Number(item?.quantity || 1));
      }
      totals[format.rowKey] = Math.round(total * 100) / 100;
    }
    return totals;
  }, [bundleFormats, bundleItems, products]);
  const bundleFormatsFromPrice = useMemo(() => {
    if (!hasBundleFormats) return null;
    const prices = bundleFormats.map((format) => {
      const manual = String(format.price ?? "").trim();
      return manual !== "" && !Number.isNaN(Number(manual)) ? Number(manual) : bundleFormatTotals[format.rowKey] || 0;
    });
    return prices.length > 0 ? Math.min(...prices) : null;
  }, [hasBundleFormats, bundleFormats, bundleFormatTotals]);

  const selectedBundleProducts = useMemo(() => {
    return bundleItems
      .map((item) => {
        const customName = String(item?.name || "").trim();
        const rawProductId = String(item?.productId || item?.product?._id || item?.product || "").trim();
        const isCustomItem = item?.itemType === "custom" || (Boolean(customName) && !rawProductId);

        if (isCustomItem) {
          if (!customName) return null;
          return {
            _id: `custom-${customName}`,
            name: customName,
            isDigital: item?.isDigital === true,
            price: Number(item.price || 0),
            quantity: Math.max(1, Number(item.quantity || 1)),
            image: item.image,
            isCustom: true
          };
        }
        const matchedProduct = bundleItemProducts.find(
          (product) => String(product?._id || "") === rawProductId
        );
        if (!matchedProduct) return null;
        return {
          ...matchedProduct,
          quantity: Math.max(1, Number(item.quantity || 1))
        };
      })
      .filter(Boolean);
  }, [bundleItemProducts, bundleItems]);

  const selectedRelatedProducts = useMemo(() => {
    return relatedProductItems
      .map((item) =>
        availableBundleProducts.find((product) => String(product?._id || "") === String(item.productId || "")) || null
      )
      .filter(Boolean);
  }, [availableBundleProducts, relatedProductItems]);

  const calculatedBundlePrice = useMemo(() => {
    return selectedBundleProducts.reduce(
      (sum, product) => sum + Number(product?.price || 0) * Math.max(1, Number(product?.quantity || 1)),
      0
    );
  }, [selectedBundleProducts]);

  // A combo needs stock, weight and size only when something inside it is shipped
  const comboHasPhysicalItems = useMemo(
    () => selectedBundleProducts.some((item) => item?.isDigital !== true),
    [selectedBundleProducts]
  );
  // Digital products (and digital combos with nothing shipped) never use stock, weight or size:
  // orders skip stock for them and nothing is posted.
  const hidePhysicalFields = isDigital === true && (productType !== "bundle" || !comboHasPhysicalItems);

  const selectedHeroProduct = useMemo(() => {
    return products.find((product) => product?._id === activeHeroBanner.productId) || null;
  }, [products, activeHeroBanner]);

  const productsById = useMemo(() => new Map(products.map((p) => [String(p?._id || ""), p])), [products]);

  const filteredProducts = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    // Formats (generated or linked) are shown inside their main product's row, not as products
    // of their own. A combo's format products are managed from the combo itself.
    const isMainListed = (product) => {
      if (product?.bundleFormatKey) return false;
      if (!product?.optionParent) return true;
      const parentId = String(product.optionParent?._id || product.optionParent);
      return !productsById.has(parentId);
    };
    const base = products
      .filter(isMainListed)
      .sort((a, b) => String(a?.name || "").localeCompare(String(b?.name || "")));
    if (!query) return base;

    const matches = (product) =>
      [String(product?.name || ""), String(product?.category || ""), String(product?.description || ""), String(product?.sku || "")]
        .join(" ")
        .toLowerCase()
        .includes(query);
    return base.filter((product) => {
      if (matches(product)) return true;
      // Searching for a format's name ("Gita Web Version") finds its main product
      return (Array.isArray(product?.options) ? product.options : []).some((o) =>
        matches(productsById.get(String(o?.product?._id || o?.product || "")))
      );
    });
  }, [products, productsById, searchQuery]);

  const formSummary = useMemo(() => {
    const normalizedName = name.trim();
    const effectiveType = productType;
    const numericPrice = effectiveType === "bundle"
      ? bundlePriceManual
        ? Number(price || 0)
        : Number(calculatedBundlePrice || price || 0)
      : Number(price || 0);
    const numericStock = Number(stock ?? 1);
    const primaryImage = image.trim();
    // A blank price box must not count as ₹0. For a bundle the price comes from its items.
    const hasPriceInput = effectiveType === "bundle" && !bundlePriceManual
      ? String(calculatedBundlePrice ?? "").trim() !== "" || String(price ?? "").trim() !== ""
      : String(price ?? "").trim() !== "";
    // With formats, each format has its own price and stock; the product's own are not used.
    const isPriceValid = hasSingleFormats || (hasPriceInput && !Number.isNaN(numericPrice) && numericPrice >= 0);
    const isStockValid = hasSingleFormats || hidePhysicalFields || (!Number.isNaN(numericStock) && numericStock >= 0);

    return {
      isNameValid: normalizedName.length > 0,
      isPriceValid,
      isStockValid,
      hasPrimaryImage: primaryImage.length > 0,
      isValid:
        normalizedName.length > 0 &&
        isPriceValid &&
        isStockValid,
      normalizedName,
      numericPrice: hasSingleFormats && Number.isNaN(numericPrice) ? 0 : numericPrice,
      numericStock: hasSingleFormats && Number.isNaN(numericStock) ? 0 : numericStock
    };
  }, [bundleItems, bundlePriceManual, calculatedBundlePrice, hasSingleFormats, hidePhysicalFields, image, name, price, productType, stock]);

  const isLikelyDigital = useMemo(() => {
    if (isDigital) return false;
    const keywords = ["web", "kindle", "flipbook", "course", "pdf", "e-book"];
    const target = `${name || ""} ${category || ""}`.toLowerCase();
    return keywords.some((kw) => target.includes(kw));
  }, [isDigital, name, category]);

  const productComposerStats = useMemo(() => {
    const extraImageCount = imagesInput
      .split(/\r?\n/)
      .map((item) => item.trim())
      .filter(Boolean).length;

    const aboutPointCount = aboutProduct
      .split(/\r?\n/)
      .map((item) => item.trim())
      .filter(Boolean).length;

    const countryOverrideCount = internationalCountryPrices.filter(
      (item) => String(item?.country || "").trim() && String(item?.price || "").trim()
    ).length;
    const marketPriceCount = marketPrices.filter(
      (item) => String(item?.market || "").trim() && String(item?.regularPrice || "").trim()
    ).length;

    const relatedCount = relatedProductItems.filter((item) => String(item?.productId || "").trim()).length;

    return {
      extraImageCount,
      aboutPointCount,
      countryOverrideCount,
      marketPriceCount,
      relatedCount
    };
  }, [aboutProduct, imagesInput, internationalCountryPrices, marketPrices, relatedProductItems]);

  const scrollToSection = (id) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const resetForm = () => {
    setName("");
    setPrice("");
    setInternationalPrice("");
    setInternationalCountryPrices([]);
    setMarketPrices([]);
    setImage("");
    setImagesInput("");
    setTrailerVideoUrl("");
    setDescription("");
    setAboutProduct("");
    setResetContentFields([]);
    setDiscountType("none");
    setFestiveOffer(false);
    setFestiveDiscountPercent("0");
    setProductType("single");
    setIsDigital(false);
    setSkipOwnershipRules(false);
    setBundlePriceManual(false);
    setHsnSac("");
    setSku("");
    setSlug("");
    setGstRate("");
    setDigitalType("Web Version");
    setEditingDigitalTypeName("");
    setNewDigitalType("");
    setDigitalTypeMessage("");
    setDigitalDelivery("onsite");
    setExternalAccessLink("");
    setExternalAccessLabel("");
    setExternalAccessManual(false);
    setEdmingleBundleId("");
    setBundleItemErrors({});
    setExternalLinkError("");
    setWebReaderLink("");
    setKindleLink("");
    setKindleAsin("");
    setDigitalInstructions("");
    setCourseLink("");
    setBundleItems([createEmptyBundleItem()]);
    setBundleFormats([]);
    setSingleFormats([]);
    setFormatNotes({});
    setHideFromListings(false);
    setMrp("");
    setRelatedProductItems([createEmptyRelatedProduct()]);
    setCategory("General");
    setExtraCategories([]);
    setStock("1");
    setWeight("0");
    setHeight("0");
    setWidth("0");
    setLength("0");
    setEditingProduct(null);
    setFormMessage("");
    initialSnapshotRef.current = null;
  };

  const initialSnapshotRef = useRef(null);

  const getFormSnapshot = () =>
    JSON.stringify({
      name,
      price,
      internationalPrice,
      internationalCountryPrices,
      marketPrices,
      image,
      imagesInput,
      trailerVideoUrl,
      description,
      aboutProduct,
      discountType,
      festiveOffer,
      festiveDiscountPercent,
      productType,
      isDigital,
      skipOwnershipRules,
      bundlePriceManual,
      hsnSac,
      gstRate,
      sku,
      slug,
      digitalType,
      digitalDelivery,
      externalAccessLink,
      externalAccessLabel,
      externalAccessManual,
      webReaderLink,
      kindleLink,
      kindleAsin,
      digitalInstructions,
      courseLink,
      bundleItems,
      bundleFormats,
      relatedProductItems,
      category,
      extraCategories,
      stock,
      weight,
      height,
      width,
      length
    });

  const getFormSnapshotRef = useRef(getFormSnapshot);
  getFormSnapshotRef.current = getFormSnapshot;

  const isFormDirty = () =>
    Boolean(
      isFormOpen &&
        initialSnapshotRef.current !== null &&
        getFormSnapshotRef.current() !== initialSnapshotRef.current
    );

  const requestCloseForm = async () => {
    if (!isFormDirty()) {
      initialSnapshotRef.current = null;
      resetForm();
      setIsFormOpen(false);
      return;
    }

    const confirmed = await confirm({
      title: "Discard Changes?",
      message: "You have unsaved changes. Discard them?",
      tone: "danger",
      confirmText: "Discard"
    });
    if (confirmed) {
      initialSnapshotRef.current = null;
      resetForm();
      setIsFormOpen(false);
    }
  };

  useEffect(() => {
    if (isFormOpen) {
      initialSnapshotRef.current = getFormSnapshot();
    } else {
      initialSnapshotRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFormOpen, editingProduct]);

  useEffect(() => {
    if (!isFormOpen) return;

    const handleBeforeUnload = (e) => {
      if (isFormDirty()) {
        e.preventDefault();
        e.returnValue = "";
      }
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFormOpen]);

  const saveHeroBanner = async () => {
    setIsSavingHeroBanner(true);
    setHeroBannerMessage("");

    try {
      const nextHeroBanners = heroBanners
        .map((item) => ({
          image: String(item?.image || "").trim(),
          mobileImage: String(item?.mobileImage || "").trim(),
          productId: String(item?.productId || "").trim()
        }))
        .filter((item) => item.image);

      const res = await axios.put(
        "/api/settings",
        { heroBanners: nextHeroBanners },
        { headers: { Authorization: `Bearer ${token}` } }
      );

      const savedHeroBanners =
        Array.isArray(res.data?.heroBanners) && res.data.heroBanners.length > 0
          ? res.data.heroBanners.map((item) => ({
              image: String(item?.image || "").trim(),
              mobileImage: String(item?.mobileImage || "").trim(),
              productId: String(item?.productId || "").trim()
            }))
          : [createEmptyHeroBanner()];
      setHeroBanners(savedHeroBanners);
      setActiveHeroBannerIndex((current) => Math.min(current, savedHeroBanners.length - 1));
      setHeroBannerMessage("Hero banners updated.");
    } catch (err) {
      setHeroBannerMessage(err?.response?.data?.message || "Could not save hero banners.");
    } finally {
      setIsSavingHeroBanner(false);
    }
  };

  const updateHeroBanner = (index, field, value) => {
    setHeroBanners((current) =>
      current.map((item, itemIndex) => (itemIndex === index ? { ...item, [field]: value } : item))
    );
  };

  const addHeroBanner = () => {
    setHeroBanners((current) => {
      const next = [...current, createEmptyHeroBanner()];
      setActiveHeroBannerIndex(next.length - 1);
      return next;
    });
    setHeroBannerMessage("");
  };

  const removeHeroBanner = (index) => {
    setHeroBanners((current) => {
      if (current.length === 1) return [createEmptyHeroBanner()];
      return current.filter((_, itemIndex) => itemIndex !== index);
    });
    setActiveHeroBannerIndex((current) => (current > index ? current - 1 : Math.max(0, current === index ? current - 1 : current)));
    setHeroBannerMessage("");
  };

  const handleHeroBannerFileUpload = async (event) => {
    const files = Array.from(event.target.files || []);
    if (files.length === 0) return;

    setIsUploadingHeroBanners(true);
    setHeroBannerMessage("");

    try {
      const imageFiles = files.filter((file) => String(file.type || "").startsWith("image/"));
      if (imageFiles.length === 0) {
        setHeroBannerMessage("Please choose image files only.");
        return;
      }

      let addedCount = 0;
      for (const file of imageFiles.slice(0, 10)) {
        const optimized = await optimizeHeroBannerFile(file);
        const publicUrl = await uploadImageDataUrl(optimized, { kind: "banner", token });
        setHeroBanners((current) => {
          const existingConfigured = current.filter((item) => String(item?.image || "").trim());
          const next = [...existingConfigured, { image: publicUrl, productId: "" }].slice(0, 10);
          const finalList = next.length > 0 ? next : [createEmptyHeroBanner()];
          setActiveHeroBannerIndex(Math.max(0, finalList.length - 1));
          return finalList;
        });
        addedCount++;
      }

      if (addedCount > 0) {
        setHeroBannerMessage(`${addedCount} banner image${addedCount === 1 ? "" : "s"} added. Save hero banners to publish them.`);
      }
    } catch (err) {
      setHeroBannerMessage(err?.message || "Could not upload banner images.");
    } finally {
      setIsUploadingHeroBanners(false);
      event.target.value = "";
    }
  };

  const handleDesktopHeroBannerFileUpload = async (event, index) => {
    const [file] = Array.from(event.target.files || []);
    if (!file) return;

    setIsUploadingDesktopHeroBanners(true);
    setHeroBannerMessage("");

    try {
      if (!String(file.type || "").startsWith("image/")) {
        setHeroBannerMessage("Please choose an image file for the desktop banner.");
        return;
      }

      const optimized = await optimizeHeroBannerFile(file);
      const publicUrl = await uploadImageDataUrl(optimized, { kind: "banner", token });
      updateHeroBanner(index, "image", publicUrl);
      setHeroBannerMessage("Desktop banner image attached. Save hero banners to publish.");
    } catch (err) {
      setHeroBannerMessage(err?.message || "Could not upload desktop banner image.");
    } finally {
      setIsUploadingDesktopHeroBanners(false);
      event.target.value = "";
    }
  };

  const handleMobileHeroBannerFileUpload = async (event, index) => {
    const [file] = Array.from(event.target.files || []);
    if (!file) return;

    setIsUploadingMobileHeroBanners(true);
    setHeroBannerMessage("");

    try {
      if (!String(file.type || "").startsWith("image/")) {
        setHeroBannerMessage("Please choose an image file for the mobile banner.");
        return;
      }

      const optimized = await optimizeImageFile(file, {
        maxWidth: 800,
        maxHeight: 1200,
        quality: 0.95
      });
      const publicUrl = await uploadImageDataUrl(optimized, { kind: "banner", token });
      updateHeroBanner(index, "mobileImage", publicUrl);
      setHeroBannerMessage("Mobile banner image optimized and attached. Save hero banners to publish.");
    } catch (err) {
      setHeroBannerMessage(err?.message || "Could not upload mobile banner image.");
    } finally {
      setIsUploadingMobileHeroBanners(false);
      event.target.value = "";
    }
  };

  const handlePrimaryImageFileUpload = async (event) => {
    const [file] = Array.from(event.target.files || []);
    if (!file) return;

    setIsUploadingProductImages(true);
    setFormMessage("");

    try {
      if (!String(file.type || "").startsWith("image/")) {
        setFormMessage("Please choose an image file for the primary product image.");
        return;
      }

      const optimizedImage = await optimizeImageFile(file, {
        maxWidth: 1200,
        maxHeight: 1200,
        quality: 0.8
      });
      const publicUrl = await uploadImageDataUrl(optimizedImage, { kind: "product", token });
      setImage(publicUrl);
      setFormMessage("Primary product image optimized and attached.");
    } catch (err) {
      setFormMessage(err?.message || "Could not process the primary product image.");
    } finally {
      setIsUploadingProductImages(false);
      event.target.value = "";
    }
  };

  const handleGalleryImageFileUpload = async (event) => {
    const files = Array.from(event.target.files || []);
    if (files.length === 0) return;

    setIsUploadingProductImages(true);
    setFormMessage("");

    try {
      const imageFiles = files.filter((file) => String(file.type || "").startsWith("image/"));
      if (imageFiles.length === 0) {
        setFormMessage("Please choose image files only for the gallery.");
        return;
      }

      let addedCount = 0;
      for (const file of imageFiles.slice(0, 8)) {
        const optimizedImage = await optimizeImageFile(file, {
          maxWidth: 1200,
          maxHeight: 1200,
          quality: 0.78
        });
        const publicUrl = await uploadImageDataUrl(optimizedImage, { kind: "product", token });
        setImagesInput((current) => {
          const existing = current
            .split(/\r?\n/)
            .map((item) => item.trim())
            .filter(Boolean);
          return [...existing, publicUrl].slice(0, 8).join("\n");
        });
        addedCount++;
      }

      if (addedCount > 0) {
        setFormMessage(
          `${addedCount} gallery image${addedCount === 1 ? "" : "s"} optimized and added.`
        );
      }
    } catch (err) {
      setFormMessage(err?.message || "Could not process the gallery images.");
    } finally {
      setIsUploadingProductImages(false);
      event.target.value = "";
    }
  };

  const handleOptimizeStoredImages = async () => {
    if (isOptimizingStoredImages) return;

    setIsOptimizingStoredImages(true);
    setFormMessage("");
    setHeroBannerMessage("");

    let updatedProductsCount = 0;
    let updatedBannerCount = 0;
    let skippedCount = 0;

    try {
      const optimizedHeroBanners = [];

      for (const banner of heroBanners) {
        optimizedHeroBanners.push({
          ...banner,
          image: String(banner?.image || "").trim(),
          mobileImage: String(banner?.mobileImage || "").trim()
        });
      }

      if (updatedBannerCount > 0) {
        const { data } = await axios.put(
          "/api/settings",
          {
            heroBanners: optimizedHeroBanners.map((item) => ({
              image: String(item?.image || "").trim(),
              mobileImage: String(item?.mobileImage || "").trim(),
              productId: String(item?.productId || "").trim()
            }))
          },
          { headers: { Authorization: `Bearer ${token}` } }
        );

        const savedHeroBanners =
          Array.isArray(data?.heroBanners) && data.heroBanners.length > 0
            ? data.heroBanners.map((item) => ({
                image: String(item?.image || "").trim(),
                mobileImage: String(item?.mobileImage || "").trim(),
                productId: String(item?.productId || "").trim()
              }))
            : [createEmptyHeroBanner()];
        setHeroBanners(savedHeroBanners);
      }

      for (const product of products) {
        const primaryImage = String(product?.image || "").trim();
        const existingImages = Array.isArray(product?.images)
          ? product.images.map((item) => String(item || "").trim()).filter(Boolean)
          : primaryImage
            ? [primaryImage]
            : [];

        if (existingImages.length === 0) continue;

        const optimizedImages = [];
        let productChanged = false;

        for (const imageSource of existingImages) {
          try {
            const optimizedImage = await optimizeImageSource(imageSource, {
              maxWidth: 1200,
              maxHeight: 1200,
              quality: 0.8
            });
            optimizedImages.push(optimizedImage);
            if (optimizedImage !== imageSource) {
              productChanged = true;
            }
          } catch {
            skippedCount += 1;
            optimizedImages.push(imageSource);
          }
        }

        if (!productChanged) continue;

        await axios.put(
          `/api/products/${product._id}`,
          {
            image: optimizedImages[0] || primaryImage,
            images: optimizedImages
          },
          { headers: { Authorization: `Bearer ${token}` } }
        );
        updatedProductsCount += 1;
      }

      if (updatedProductsCount > 0) {
        await loadProducts();
      }

      const messageParts = [];
      if (updatedProductsCount > 0) {
        messageParts.push(`${updatedProductsCount} product${updatedProductsCount === 1 ? "" : "s"} optimized`);
      }
      if (updatedBannerCount > 0) {
        messageParts.push(`${updatedBannerCount} banner${updatedBannerCount === 1 ? "" : "s"} optimized`);
      }
      if (skippedCount > 0) {
        messageParts.push(`${skippedCount} image${skippedCount === 1 ? "" : "s"} skipped`);
      }

      const summary = messageParts.length > 0
        ? `${messageParts.join(", ")}.`
        : "No existing images needed optimization.";
      setFormMessage(summary);
      setHeroBannerMessage(summary);
    } catch (err) {
      const message = err?.response?.data?.message || "Could not optimize existing stored images.";
      setFormMessage(message);
      setHeroBannerMessage(message);
    } finally {
      setIsOptimizingStoredImages(false);
    }
  };

  const handleAddCategory = async () => {
    const value = newCategory.trim();
    if (!value) {
      setCategoryMessage("Enter a category name first.");
      return;
    }

    // Spacing and capital letters don't make a new category ("Book-Paperback" = "Book - Paperback")
    const existing = categoryOptions.find(
      (option) => categoryKey(option) === categoryKey(value) && categoryKey(option) !== categoryKey(editingCategoryName)
    );
    if (existing) {
      setCategoryMessage(`That category already exists as "${existing}".`);
      return;
    }

    try {
      if (editingCategoryName) {
        const updated = await saveCategoryOptions(
          categoryOptions.map((option) => (option === editingCategoryName ? value : option))
        );

        const impactedProducts = products.filter(
          (product) => String(product?.category || "").trim().toLowerCase() === editingCategoryName.toLowerCase()
        );

        await Promise.all(
          impactedProducts.map((product) =>
            axios.put(
              `/api/products/${product._id}`,
              { category: value },
              { headers: { Authorization: `Bearer ${token}` } }
            )
          )
        );

        // Products that list it under "Also show in" get the new name there too
        const oldKey = editingCategoryName.toLowerCase();
        const renameExtras = (list) =>
          (Array.isArray(list) ? list : []).map((extra) => (String(extra).toLowerCase() === oldKey ? value : extra));
        await Promise.all(
          products
            .filter((product) => (product?.extraCategories || []).some((extra) => String(extra).toLowerCase() === oldKey))
            .map((product) =>
              axios.put(
                `/api/products/${product._id}`,
                { extraCategories: renameExtras(product.extraCategories) },
                { headers: { Authorization: `Bearer ${token}` } }
              )
            )
        );
        setExtraCategories((current) => renameExtras(current));

        await loadProducts();
        if (category.toLowerCase() === editingCategoryName.toLowerCase()) {
          setCategory(updated.find((option) => option.toLowerCase() === value.toLowerCase()) || value);
        }
        setEditingCategoryName("");
        setCategoryMessage("Category updated successfully.");
      } else {
        const updated = await saveCategoryOptions([...categoryOptions, value]);
        setCategory(updated.find((option) => option.toLowerCase() === value.toLowerCase()) || value);
        setCategoryMessage("Category added successfully.");
      }

      setNewCategory("");
    } catch (err) {
      setCategoryMessage(err?.response?.data?.message || `Could not ${editingCategoryName ? "update" : "add"} category.`);
    }
  };

  const handleStartCategoryEdit = (option) => {
    setEditingCategoryName(option);
    setNewCategory(option);
    setCategory(option);
    setCategoryMessage("");
  };

  const handleCancelCategoryEdit = () => {
    setEditingCategoryName("");
    setNewCategory("");
    setCategoryMessage("");
  };

  const handleDeleteCategory = async () => {
    if (!editingCategoryName) return;

    const confirmed = await confirm({
      title: "Delete Category?",
      message: `Delete the category "${editingCategoryName}"?\n\nAll products currently in this category will be moved to "General".`,
      tone: "danger",
      confirmText: "Delete Category"
    });
    if (!confirmed) return;

    try {
      // Remove from list; keep all others
      const nextCategories = categoryOptions.filter((opt) => opt !== editingCategoryName);
      // Ensure "General" always exists as fallback
      if (!nextCategories.includes("General")) nextCategories.unshift("General");

      await saveCategoryOptions(nextCategories);

      // Move affected products to "General"
      const affected = products.filter(
        (p) => String(p?.category || "").trim().toLowerCase() === editingCategoryName.toLowerCase()
      );
      await Promise.all(
        affected.map((p) =>
          axios.put(`/api/products/${p._id}`, { category: "General" }, {
            headers: { Authorization: `Bearer ${token}` }
          })
        )
      );

      if (affected.length > 0) await loadProducts();

      // If current form was using deleted category, reset to General
      if (category.toLowerCase() === editingCategoryName.toLowerCase()) {
        setCategory("General");
      }

      setEditingCategoryName("");
      setNewCategory("");
      setCategoryMessage(
        `Category "${editingCategoryName}" deleted.${affected.length > 0 ? ` ${affected.length} product${affected.length === 1 ? "" : "s"} moved to "General".` : ""}`
      );
    } catch (err) {
      setCategoryMessage(err?.response?.data?.message || "Could not delete category.");
    }
  };

  const displayedDigitalTypeOptions = useMemo(() => {
    const current = String(digitalType || "").trim();
    if (
      current &&
      !digitalFormatTypeOptions.some(
        (opt) => opt.toLowerCase() === current.toLowerCase()
      )
    ) {
      return [current, ...digitalFormatTypeOptions];
    }
    return digitalFormatTypeOptions;
  }, [digitalType, digitalFormatTypeOptions]);

  const handleAddDigitalType = async () => {
    const value = newDigitalType.trim();
    if (!value) {
      setDigitalTypeMessage("Enter a format type name first.");
      return;
    }

    if (value.toLowerCase().includes("kindle")) {
      setDigitalTypeMessage("Format type name cannot contain 'kindle'.");
      return;
    }

    if (value.toLowerCase().includes("flipbook")) {
      setDigitalTypeMessage("Format type name cannot contain 'flipbook'.");
      return;
    }

    const exists = digitalFormatTypeOptions.some(
      (option) =>
        option.toLowerCase() === value.toLowerCase() &&
        option.toLowerCase() !== editingDigitalTypeName.toLowerCase()
    );
    if (exists) {
      setDigitalTypeMessage("That format type already exists.");
      return;
    }

    try {
      if (editingDigitalTypeName) {
        if (
          BUILT_IN_DIGITAL_FORMAT_TYPES.some(
            (b) => b.toLowerCase() === editingDigitalTypeName.toLowerCase()
          )
        ) {
          setDigitalTypeMessage("Built-in format types cannot be renamed.");
          return;
        }

        const impactedProducts = products.filter(
          (product) =>
            String(product?.digitalType || "").trim().toLowerCase() ===
            editingDigitalTypeName.toLowerCase()
        );

        if (impactedProducts.length > 0) {
          const confirmed = await confirm({
            title: "Rename Format Type?",
            message: `Rename "${editingDigitalTypeName}" to "${value}"?\n\nThis will update ${impactedProducts.length} product${
              impactedProducts.length === 1 ? "" : "s"
            } using this format type.`,
            confirmText: "Rename Format Type"
          });
          if (!confirmed) return;
        }

        const updated = await saveDigitalFormatTypeOptions(
          digitalFormatTypeOptions.map((option) =>
            option.toLowerCase() === editingDigitalTypeName.toLowerCase() ? value : option
          )
        );

        if (impactedProducts.length > 0) {
          await Promise.all(
            impactedProducts.map((product) =>
              axios.put(
                `/api/products/${product._id}`,
                { digitalType: value },
                { headers: { Authorization: `Bearer ${token}` } }
              )
            )
          );
          await loadProducts();
        }

        if (digitalType.toLowerCase() === editingDigitalTypeName.toLowerCase()) {
          setDigitalType(
            updated.find((option) => option.toLowerCase() === value.toLowerCase()) || value
          );
        }
        setEditingDigitalTypeName("");
        setDigitalTypeMessage(
          `Format type updated successfully.${
            impactedProducts.length > 0
              ? ` ${impactedProducts.length} product${
                  impactedProducts.length === 1 ? "" : "s"
                } updated.`
              : ""
          }`
        );
      } else {
        const updated = await saveDigitalFormatTypeOptions([...digitalFormatTypeOptions, value]);
        setDigitalType(
          updated.find((option) => option.toLowerCase() === value.toLowerCase()) || value
        );
        setDigitalTypeMessage("Format type added successfully.");
      }

      setNewDigitalType("");
    } catch (err) {
      setDigitalTypeMessage(
        err?.response?.data?.message ||
          `Could not ${editingDigitalTypeName ? "update" : "add"} format type.`
      );
    }
  };

  const handleStartDigitalTypeEdit = (option) => {
    if (
      BUILT_IN_DIGITAL_FORMAT_TYPES.some(
        (b) => b.toLowerCase() === option.toLowerCase()
      )
    ) {
      setDigitalTypeMessage("Built-in format types cannot be edited.");
      return;
    }
    setEditingDigitalTypeName(option);
    setNewDigitalType(option);
    setDigitalType(option);
    setDigitalTypeMessage("");
  };

  const handleCancelDigitalTypeEdit = () => {
    setEditingDigitalTypeName("");
    setNewDigitalType("");
    setDigitalTypeMessage("");
  };

  const handleDeleteDigitalType = async () => {
    if (!editingDigitalTypeName) return;

    if (
      BUILT_IN_DIGITAL_FORMAT_TYPES.some(
        (b) => b.toLowerCase() === editingDigitalTypeName.toLowerCase()
      )
    ) {
      setDigitalTypeMessage("Built-in format types cannot be deleted.");
      return;
    }

    const fallbackType =
      editingDigitalTypeName.toLowerCase() === "other" ? "Web Version" : "Other";

    const affected = products.filter(
      (p) =>
        String(p?.digitalType || "").trim().toLowerCase() ===
        editingDigitalTypeName.toLowerCase()
    );

    const confirmed = await confirm({
      title: "Delete Format Type?",
      message: `Delete the format type "${editingDigitalTypeName}"?\n\n${affected.length} product${
        affected.length === 1 ? "" : "s"
      } currently using this format type will be moved to "${fallbackType}".`,
      tone: "danger",
      confirmText: "Delete Format Type"
    });
    if (!confirmed) return;

    try {
      const nextOptions = digitalFormatTypeOptions.filter(
        (opt) => opt.toLowerCase() !== editingDigitalTypeName.toLowerCase()
      );
      if (!nextOptions.some((opt) => opt.toLowerCase() === fallbackType.toLowerCase())) {
        nextOptions.push(fallbackType);
      }

      await saveDigitalFormatTypeOptions(nextOptions);

      if (affected.length > 0) {
        await Promise.all(
          affected.map((p) =>
            axios.put(
              `/api/products/${p._id}`,
              { digitalType: fallbackType },
              { headers: { Authorization: `Bearer ${token}` } }
            )
          )
        );
        await loadProducts();
      }

      if (digitalType.toLowerCase() === editingDigitalTypeName.toLowerCase()) {
        setDigitalType(fallbackType);
      }

      setEditingDigitalTypeName("");
      setNewDigitalType("");
      setDigitalTypeMessage(
        `Format type "${editingDigitalTypeName}" deleted.${
          affected.length > 0
            ? ` ${affected.length} product${affected.length === 1 ? "" : "s"} moved to "${fallbackType}".`
            : ""
        }`
      );
    } catch (err) {
      setDigitalTypeMessage(
        err?.response?.data?.message || "Could not delete format type."
      );
    }
  };

  const saveProduct = async () => {
    if (!formSummary.isValid) {
      if (!formSummary.isNameValid) {
        setFormMessage("Please enter a Product Name.");
      } else if (!formSummary.isPriceValid) {
        setFormMessage("Please enter a valid Product Price.");
      } else {
        setFormMessage("Please complete product name and price before saving.");
      }
      return;
    }

    if (productType === "bundle" && bundleFormats.length > 0) {
      if (bundleFormats.length > 8) {
        setFormMessage("At most 8 formats.");
        return;
      }
      const seenLabels = new Set();
      for (let i = 0; i < bundleFormats.length; i += 1) {
        const format = bundleFormats[i];
        const n = i + 1;
        const label = String(format.label || "").trim();
        if (!label) {
          setFormMessage(`Format ${n}: add a name (for example USB or Web Version).`);
          return;
        }
        if (seenLabels.has(label.toLowerCase())) {
          setFormMessage(`Format ${n}: "${label}" is already listed.`);
          return;
        }
        seenLabels.add(label.toLowerCase());
        if (format.type !== "physical" && format.type !== "digital") {
          setFormMessage(`Format "${label}": choose its Type (Physical or Digital).`);
          return;
        }
        for (const [field, text] of [
          ["price", "price"],
          ["stock", "stock"],
          ["internationalPrice", "international price"],
          ["weight", "weight"],
          ["length", "length"],
          ["width", "width"],
          ["height", "height"]
        ]) {
          const raw = String(format[field] ?? "").trim();
          if (raw !== "" && (Number.isNaN(Number(raw)) || Number(raw) < 0)) {
            setFormMessage(`Format "${label}": ${text} must be 0 or more.`);
            return;
          }
        }
        const hasItem = bundleItems.some((item) => {
          const filled = String(item?.productId || "").trim() || String(item?.name || "").trim();
          return filled && Array.isArray(item?.formats) && item.formats.includes(format.rowKey);
        });
        if (!hasItem) {
          setFormMessage(`Format "${label}": tick at least one item for it.`);
          return;
        }
        // A physical format needs a stock (otherwise it shows "Out of stock").
        if (format.type === "physical" && String(format.stock ?? "").trim() === "") {
          setFormMessage(`Format "${label}": enter how many sets you have (Stock).`);
          return;
        }
        // Shipped formats need a package weight, otherwise delivery is charged on a guessed 250 g.
        if (format.type === "physical" && !(Number(format.weight) > 0)) {
          setFormMessage(`Format "${label}": enter the package weight in grams, so delivery is charged correctly.`);
          return;
        }
      }
    }

    if (hasSingleFormats) {
      if (singleFormats.length > 8) {
        setFormMessage("At most 8 formats.");
        return;
      }
      const seenLabels = new Set();
      const seenProducts = new Set();
      for (let i = 0; i < singleFormats.length; i += 1) {
        const row = singleFormats[i];
        const n = i + 1;
        const label = String(row.label || "").trim();
        if (!label) {
          setFormMessage(`Format ${n}: add a name (for example Print or Web Version).`);
          return;
        }
        // The same name can be used once per language (Paperback in Kannada and in Tamil)
        const rowLanguage = String(row.language || "").trim();
        const labelKey = `${rowLanguage.toLowerCase()}|${label.toLowerCase()}`;
        if (seenLabels.has(labelKey)) {
          setFormMessage(`Format ${n}: "${rowLanguage ? `${rowLanguage} · ` : ""}${label}" is already listed.`);
          return;
        }
        seenLabels.add(labelKey);
        if (row.kind === "linked") {
          const productId = String(row.productId || "").trim();
          if (!productId) {
            setFormMessage(`Format "${label}": choose the existing product to link.`);
            return;
          }
          if (seenProducts.has(productId)) {
            setFormMessage(`Format "${label}": that product is already linked.`);
            return;
          }
          seenProducts.add(productId);
          continue;
        }
        if (row.type !== "physical" && row.type !== "digital") {
          setFormMessage(`Format "${label}": choose its Type (Physical or Digital).`);
          return;
        }
        if (String(row.price ?? "").trim() === "") {
          setFormMessage(`Format "${label}": enter a price.`);
          return;
        }
        if (String(row.mrp ?? "").trim() !== "" && Number(row.mrp) < Number(row.price)) {
          setFormMessage(`Format "${label}": M.R.P. can't be lower than its price.`);
          return;
        }
        const rowKind = rowKindOf(row);
        const isHttps = (value) => /^https:\/\//i.test(String(value || "").trim());
        if (String(row.image || "").trim() && !isHttps(row.image)) {
          setFormMessage(`Format "${label}": the image must be an https:// address (or upload one).`);
          return;
        }
        if (String(row.internationalPrice ?? "").trim() !== "" && (Number.isNaN(Number(row.internationalPrice)) || Number(row.internationalPrice) < 0)) {
          setFormMessage(`Format "${label}": the international price must be 0 or more (or left blank).`);
          return;
        }
        if (row.typeKey && rowKind === "kindle" && !isHttps(row.kindleLink)) {
          setFormMessage(`Format "${label}": add the Amazon Kindle link (https://...).`);
          return;
        }
        if (row.typeKey && rowKind === "digital" && row.digitalDelivery === "external" && !/^https?:\/\//i.test(String(row.externalAccessLink || "").trim())) {
          setFormMessage(`Format "${label}": add the link to the other website.`);
          return;
        }
        if (row.typeKey && rowKind === "digital" && String(row.webReaderLink || "").trim() && !isHttps(row.webReaderLink)) {
          setFormMessage(`Format "${label}": the access link must start with https://.`);
          return;
        }
        for (const field of ["price", "stock", "weight", "length", "width", "height", "mrp"]) {
          const raw = String(row[field] ?? "").trim();
          if (raw !== "" && (Number.isNaN(Number(raw)) || Number(raw) < 0)) {
            setFormMessage(`Format "${label}": ${field} must be 0 or more.`);
            return;
          }
        }
        if (row.type === "physical" && String(row.stock ?? "").trim() === "") {
          setFormMessage(`Format "${label}": enter how many you have (Stock).`);
          return;
        }
        if (row.type === "physical" && !(Number(row.weight) > 0)) {
          setFormMessage(`Format "${label}": enter the package weight in grams, so delivery is charged correctly.`);
          return;
        }
        const code = String(row.hsnSac || "").replace(/\s+/g, "");
        if (code && !/^\d{4,8}$/.test(code)) {
          setFormMessage(`Format "${label}": HSN/SAC code must be 4 to 8 digits (or left blank).`);
          return;
        }
      }
    }

    if (!hasAnyFormats && String(mrp).trim() !== "") {
      const mrpValue = Number(mrp);
      if (Number.isNaN(mrpValue) || mrpValue < 0) {
        setFormMessage("M.R.P. must be a number, 0 or more (or left blank).");
        return;
      }
      if (mrpValue < formSummary.numericPrice) {
        setFormMessage("M.R.P. can't be lower than the selling price.");
        return;
      }
    }

    const hasIncompleteMarketPriceRow = marketPrices.some((item) => {
      if (!hasAnyMarketPriceInput(item)) return false;
      return !String(item?.market || "").trim() || !hasNumericInput(item?.regularPrice);
    });

    if (hasIncompleteMarketPriceRow) {
      setFormMessage("Complete each Market Pricing row with both market and regular price, or remove the unfinished row.");
      return;
    }

    const isEligibleForExternal = isDigital || productType === "bundle" || hasDigitalSingleFormat;
    if (isEligibleForExternal && digitalDelivery === "external") {
      const trimmedLink = externalAccessLink.trim();
      if (!trimmedLink || !isValidHttpUrl(trimmedLink)) {
        setExternalLinkError("Please enter a valid access link (http:// or https://) without spaces.");
        setFormMessage("Please enter a valid access link (http:// or https://) for external delivery.");
        return;
      }
    }
    setExternalLinkError("");


    let hasBundleCustomError = false;
    const nextBundleItemErrors = {};
    if (productType === "bundle") {
      bundleItems.forEach((bItem, bIdx) => {
        const cName = String(bItem.name || "").trim();
        const rawPId = String(bItem.productId || bItem.product?._id || bItem.product || "").trim();
        const isCust = bItem.itemType === "custom" || (Boolean(cName) && !rawPId);
        if (isCust && bItem.isDigital === true && bItem.digitalDelivery === "external") {
          const trimmedLink = String(bItem.externalAccessLink || "").trim();
          if (!trimmedLink || !isValidHttpUrl(trimmedLink)) {
            nextBundleItemErrors[bIdx] = "Please enter a valid access link (http:// or https://) without spaces.";
            hasBundleCustomError = true;
          }
        }
      });
    }
    setBundleItemErrors(nextBundleItemErrors);
    if (hasBundleCustomError) {
      setFormMessage("Please enter a valid access link (http:// or https://) for external custom items.");
      return;
    }

    // Item format tags go to the server as the format's saved key, or its name for a new format.
    const formatTagByRow = new Map(
      bundleFormats.map((format) => [format.rowKey, format.key || String(format.label || "").trim()])
    );
    const formatTagsFor = (item) =>
      productType === "bundle" && Array.isArray(item?.formats)
        ? item.formats.map((rowKey) => formatTagByRow.get(rowKey)).filter(Boolean)
        : [];

    const processedBundleItems = bundleItems
      .map((item) => {
        const customName = String(item.name || "").trim();
        const rawProductId = String(item.productId || item.product?._id || item.product || "").trim();
        const isCustomItem = item.itemType === "custom" || (Boolean(customName) && !rawProductId);

        if (isCustomItem) {
          if (!customName) return null;
          return {
            ...(/^[a-f0-9]{24}$/i.test(String(item._id || "")) ? { _id: String(item._id) } : {}),
            itemType: "custom",
            product: null,
            name: customName,
            image: String(item.image || "").trim(),
            description: String(item.description || "").trim(),
            price: Math.max(0, Number(item.price || 0)),
            isDigital: item.isDigital === true,
            webReaderLink: String(item.webReaderLink || "").trim(),
            kindleLink: String(item.kindleLink || "").trim(),
            digitalType: String(item.digitalType || "").trim(),
            digitalDelivery: item.digitalDelivery === "external" ? "external" : "onsite",
            externalAccessLink: String(item.externalAccessLink || "").trim(),
            externalAccessLabel: String(item.externalAccessLabel || "").trim(),
            externalAccessManual: item.externalAccessManual === true,
            weight: Math.max(0, Number(item.weight) || 0),
            length: Math.max(0, Number(item.length) || 0),
            width: Math.max(0, Number(item.width) || 0),
            height: Math.max(0, Number(item.height) || 0),
            quantity: Math.max(1, Number(item.quantity || 1)),
            formats: formatTagsFor(item)
          };
        }

        if (!rawProductId) return null;
        const linkedProduct = products.find(
          (product) => String(product?._id || "") === rawProductId
        );
        return {
          itemType: "existing",
          product: rawProductId,
          name: customName,
          image: String(item.image || "").trim(),
          price: Math.max(0, Number(item.price || 0)),
          isDigital: linkedProduct ? linkedProduct.isDigital === true : item.isDigital === true,
          quantity: Math.max(1, Number(item.quantity || 1)),
          formats: formatTagsFor(item)
        };
      })
      .filter(Boolean);

    // A format or linked product is shown or hidden with its main listing, so it never sends this
    const isManagedFormat = Boolean(editingProduct?.bundleFormatKey || editingProduct?.optionParent);

    // Formats are only sent for single products that have (or had) them, so saving any other
    // product never touches format data.
    const sendSingleFormats = singleFormats.length > 0 || editingProduct?.hasOptions === true;

    const payload = {
      name: formSummary.normalizedName,
      price: formSummary.numericPrice,
      internationalPrice: internationalPrice.trim() === "" ? null : Math.max(0, Number(internationalPrice || 0)),
      internationalCountryPrices: internationalCountryPrices
        .map((item) => ({
          country: String(item?.country || "").trim(),
          price: Math.max(0, Number(item?.price || 0))
        }))
        .filter((item) => item.country && !Number.isNaN(item.price)),
      marketPrices: marketPrices
        .map((item) => ({
          market: String(item?.market || "").trim(),
          regularPrice: hasNumericInput(item?.regularPrice) ? Math.max(0, Number(item.regularPrice)) : null,
          salePrice:
            !hasNumericInput(item?.salePrice)
              ? null
              : Math.max(0, Number(item.salePrice)),
          startDate: String(item?.startDate || "").trim() || null,
          endDate: String(item?.endDate || "").trim() || null
        }))
        .filter((item) => item.market && item.regularPrice !== null && !Number.isNaN(item.regularPrice)),
      image: image.trim(),
      images: imagesInput,
      trailerVideoUrl: trailerVideoUrl.trim(),
      description: description.trim(),
      aboutProduct,
      ...(editingProduct?.bundleFormatKey && resetContentFields.length > 0 ? { resetContentFields } : {}),
      discountType,
      festiveOffer: discountType !== "none",
      festiveDiscountPercent: discountType !== "none" ? Math.min(95, Math.max(0, Number(festiveDiscountPercent || 0))) : 0,
      ...(isManagedFormat ? {} : { hideFromListings }),
      mrp: hasAnyFormats || String(mrp).trim() === "" ? null : Number(mrp),
      productType: productType,
      // With formats the product is digital only when every format is
      isDigital: hasSingleFormats ? singleFormats.every((row) => isSingleFormatDigital(row)) : isDigital,
      skipOwnershipRules: productType === "bundle" ? skipOwnershipRules : false,
      bundlePriceManual: productType === "bundle" && !hasBundleFormats ? bundlePriceManual : false,
      hsnSac: hsnSac.trim(),
      gstRate: gstRate === "" ? null : Number(gstRate),
      sku: sku.trim(),
      slug: slug.trim(),
      digitalType,
      digitalDelivery: isEligibleForExternal ? digitalDelivery : "onsite",
      externalAccessLink: isEligibleForExternal && digitalDelivery === "external" ? externalAccessLink.trim() : "",
      externalAccessLabel: isEligibleForExternal && digitalDelivery === "external" ? externalAccessLabel.trim() : "",
      externalAccessManual: isEligibleForExternal && digitalDelivery === "external" ? externalAccessManual : false,
      edmingleBundleId:
        isEligibleForExternal && digitalDelivery === "external" && externalAccessManual && edmingleBundleId.trim()
          ? edmingleBundleId.trim()
          : null,
      webReaderLink: webReaderLink.trim(),
      kindleLink: kindleLink.trim(),
      kindleAsin: kindleAsin.trim(),
      digitalInstructions: digitalInstructions.trim(),
      courseLink: courseLink.trim(),
      bundleItems: productType === "bundle" ? processedBundleItems : [],
      bundleFormats:
        productType === "bundle"
          ? bundleFormats.map((format) => ({
              key: format.key || "",
              label: String(format.label || "").trim(),
              type: format.type === "physical" || format.type === "digital" ? format.type : "",
              price: String(format.price ?? "").trim() === "" ? null : Number(format.price),
              stock:
                format.type === "digital" || String(format.stock ?? "").trim() === "" ? null : Number(format.stock),
              internationalPrice:
                String(format.internationalPrice ?? "").trim() === "" ? null : Number(format.internationalPrice),
              ...Object.fromEntries(
                ["weight", "length", "width", "height"].map((field) => [
                  field,
                  format.type === "physical" ? Math.max(0, Number(format[field]) || 0) : 0
                ])
              )
            }))
          : productType === "single" && sendSingleFormats
            ? singleFormats
                .map((row, position) => ({ row, position }))
                .filter(({ row }) => row.kind !== "linked")
                .map(({ row, position }) => ({
                  key: row.key || "",
                  label: String(row.label || "").trim(),
                  language: String(row.language || "").trim(),
                  type: row.type,
                  price: Number(row.price),
                  stock: row.type === "digital" || String(row.stock ?? "").trim() === "" ? null : Number(row.stock),
                  ...Object.fromEntries(
                    ["weight", "length", "width", "height"].map((field) => [
                      field,
                      row.type === "physical" ? Math.max(0, Number(row[field]) || 0) : 0
                    ])
                  ),
                  hsnSac: String(row.hsnSac || "").replace(/\s+/g, ""),
                  gstRate: String(row.gstRate ?? "") === "" ? null : Number(row.gstRate),
                  mrp: String(row.mrp ?? "").trim() === "" ? null : Number(row.mrp),
                  typeKey: row.typeKey || "",
                  image: String(row.image || "").trim(),
                  internationalPrice: String(row.internationalPrice ?? "").trim() === "" ? null : Number(row.internationalPrice),
                  ...(row.type === "digital" && row.typeKey
                    ? {
                        // Each typed digital format's own access (Web Version and Audio Book can differ).
                        // Formats without a type keep using this product's Digital Content settings.
                        digital: {
                          digitalType:
                            String(row.digitalType || "").trim() ||
                            (rowKindOf(row) === "kindle" ? "Kindle" : String(row.label || "").trim() || "Web Version"),
                          webReaderLink: String(row.webReaderLink || "").trim(),
                          kindleLink: String(row.kindleLink || "").trim(),
                          digitalInstructions: String(row.digitalInstructions || "").trim(),
                          digitalDelivery: rowKindOf(row) === "kindle" ? "onsite" : row.digitalDelivery === "external" ? "external" : "onsite",
                          externalAccessLink: String(row.externalAccessLink || "").trim(),
                          externalAccessLabel: String(row.externalAccessLabel || "").trim(),
                          externalAccessManual: row.externalAccessManual === true
                        }
                      }
                    : {}),
                  category: String(row.category || "").trim(),
                  position
                }))
            : [],
      ...(productType === "bundle" || (productType === "single" && sendSingleFormats)
        ? {
            formatNotes: formatNoteLabels
              .map((label) => ({ label, note: String(formatNotes[label.toLowerCase()] || "").trim() }))
              .filter((entry) => entry.note)
          }
        : {}),
      ...(productType === "single" && sendSingleFormats
        ? {
            linkedOptions: singleFormats
              .map((row, position) => ({ row, position }))
              .filter(({ row }) => row.kind === "linked")
              .map(({ row, position }) => ({
                product: String(row.productId),
                label: String(row.label || "").trim(),
                language: String(row.language || "").trim(),
                position
              }))
          }
        : {}),
      relatedProducts: relatedProductItems
        .map((item) => ({
          productId: String(item.productId || "").trim()
        }))
        .filter((item) => item.productId),
      category: category.trim() || "General",
      extraCategories: extraCategories.filter(
        (extra) => extra.trim() && extra.trim().toLowerCase() !== (category.trim() || "General").toLowerCase()
      ),
      stock: formSummary.numericStock,
      weight: Math.max(0, Number(weight || 0)),
      height: Math.max(0, Number(height || 0)),
      width: Math.max(0, Number(width || 0)),
      length: Math.max(0, Number(length || 0))
    };

    setIsSavingProduct(true);
    setFormMessage("");

    try {
      const authConfig = { headers: { Authorization: `Bearer ${token}` } };
      // hasOptions / options are not sent: the server keeps them (combo formats set them itself).
      const finalPayload = payload;

      if (editingProduct?._id) {
        const { data } = await axios.put(`/api/products/${editingProduct._id}`, finalPayload, authConfig);
        setFormMessage(
          `Product updated successfully.${Array.isArray(data?.internationalCountryPrices) && data.internationalCountryPrices.length > 0
            ? ` Saved ${data.internationalCountryPrices.length} country override${data.internationalCountryPrices.length === 1 ? "" : "s"}.`
            : ""}`
        );
      } else {
        const { data } = await axios.post("/api/products", finalPayload, authConfig);
        setFormMessage(
          `Product added successfully.${Array.isArray(data?.internationalCountryPrices) && data.internationalCountryPrices.length > 0
            ? ` Saved ${data.internationalCountryPrices.length} country override${data.internationalCountryPrices.length === 1 ? "" : "s"}.`
            : ""}`
        );
      }

      await loadProducts();
      setTimeout(() => {
        resetForm();
        setIsFormOpen(false);
      }, 1500);
    } catch (err) {
      setFormMessage(err?.response?.data?.message || "Could not save product. Try again.");
    } finally {
      setIsSavingProduct(false);
    }
  };

  const startEdit = (product) => {
    setIsFormOpen(true);
    setEditingProduct(product);
    setName(product.name || "");
    setPrice(String(product.price ?? ""));
    setInternationalPrice(
      product.internationalPrice === null || product.internationalPrice === undefined ? "" : String(product.internationalPrice)
    );
    setInternationalCountryPrices(
      Array.isArray(product.internationalCountryPrices) && product.internationalCountryPrices.length > 0
        ? product.internationalCountryPrices.map((item) => ({
            country: String(item?.country || ""),
            price: String(item?.price ?? "")
          }))
        : []
    );
    setMarketPrices(
      Array.isArray(product.marketPrices) && product.marketPrices.length > 0
        ? product.marketPrices.map((item) => ({
            market: String(item?.market || ""),
            regularPrice: String(item?.regularPrice ?? ""),
            salePrice:
              item?.salePrice === null || item?.salePrice === undefined ? "" : String(item?.salePrice ?? ""),
            startDate: item?.startDate ? String(item.startDate).slice(0, 10) : "",
            endDate: item?.endDate ? String(item.endDate).slice(0, 10) : ""
          }))
        : []
    );
    setImage(product.image || "");
    setImagesInput(Array.isArray(product.images) && product.images.length > 0 ? product.images.join("\n") : product.image || "");
    setTrailerVideoUrl(String(product.trailerVideoUrl || ""));
    setDescription(product.description || "");
    setAboutProduct(Array.isArray(product.aboutProduct) ? product.aboutProduct.join("\n") : "");
    setResetContentFields([]);
    const resolvedDiscountType = product.discountType || (product.festiveOffer === true ? "festive" : "none");
    setDiscountType(resolvedDiscountType);
    setFestiveOffer(resolvedDiscountType !== "none");
    setFestiveDiscountPercent(String(Number(product.festiveDiscountPercent || 0)));
    setProductType(product.productType || "single");
    setFormatNotes(
      Object.fromEntries(
        (Array.isArray(product.formatNotes) ? product.formatNotes : [])
          .filter((n) => n?.label && n?.note)
          .map((n) => [String(n.label).trim().toLowerCase(), String(n.note)])
      )
    );
    const savedFormats = Array.isArray(product.bundleFormats) ? product.bundleFormats : [];
    setBundleFormats(
      savedFormats.map((format) => {
        const formatProductId = String(format?.product?._id || format?.product || "");
        const formatProduct = products.find((candidate) => String(candidate?._id || "") === formatProductId);
        return {
          rowKey: String(format?.key || ""),
          key: String(format?.key || ""),
          label: String(format?.label || ""),
          type: format?.type === "physical" || format?.type === "digital" ? format.type : "",
          price: format?.price === null || format?.price === undefined ? "" : String(format.price),
          stock: formatProduct && formatProduct.isDigital !== true ? String(Number(formatProduct.stock || 0)) : "",
          // Kept on the format's product (like stock)
          internationalPrice:
            formatProduct?.internationalPrice === null || formatProduct?.internationalPrice === undefined
              ? ""
              : String(formatProduct.internationalPrice),
          weight: Number(format?.weight) > 0 ? String(format.weight) : "",
          length: Number(format?.length) > 0 ? String(format.length) : "",
          width: Number(format?.width) > 0 ? String(format.width) : "",
          height: Number(format?.height) > 0 ? String(format.height) : ""
        };
      })
    );
    // Single product formats, in the order customers see them: new formats (hidden products kept by
    // the server) and linked existing products.
    if ((product.productType || "single") === "single" && product.hasOptions === true) {
      const formatByProduct = new Map(
        savedFormats.map((format) => [String(format?.product?._id || format?.product || ""), format])
      );
      setSingleFormats(
        (Array.isArray(product.options) ? product.options : []).map((option) => {
          const optionProductId = String(option?.product?._id || option?.product || "");
          const format = formatByProduct.get(optionProductId);
          const optionProduct = products.find((candidate) => String(candidate?._id || "") === optionProductId);
          const row = createEmptySingleFormat(format ? "new" : "linked");
          if (!format) {
            return { ...row, label: String(option?.label || ""), language: String(option?.language || ""), productId: optionProductId };
          }
          return {
            ...row,
            rowKey: `sf-${format.key}`,
            key: String(format.key || ""),
            label: String(format.label || option?.label || ""),
            language: String(option?.language || format.language || ""),
            type: format.type === "physical" || format.type === "digital" ? format.type : "",
            price: format.price === null || format.price === undefined ? "" : String(format.price),
            stock: optionProduct && optionProduct.isDigital !== true ? String(Number(optionProduct.stock || 0)) : "",
            weight: Number(format.weight) > 0 ? String(format.weight) : "",
            length: Number(format.length) > 0 ? String(format.length) : "",
            width: Number(format.width) > 0 ? String(format.width) : "",
            height: Number(format.height) > 0 ? String(format.height) : "",
            // With a product type, the tax shown is the format's own (blank = follows the type)
            hsnSac: String((format.typeKey ? format.hsnSac : optionProduct?.hsnSac) || ""),
            gstRate: (() => {
              const rate = format.typeKey ? format.gstRate : optionProduct?.gstRate;
              return rate === null || rate === undefined ? "" : String(rate);
            })(),
            mrp: optionProduct?.mrp === null || optionProduct?.mrp === undefined ? "" : String(optionProduct.mrp),
            typeKey: String(format.typeKey || ""),
            image: optionProduct?.image && optionProduct.image !== product.image ? String(optionProduct.image) : "",
            internationalPrice:
              optionProduct?.internationalPrice === null || optionProduct?.internationalPrice === undefined
                ? ""
                : String(optionProduct.internationalPrice),
            digitalType: String(optionProduct?.digitalType || ""),
            webReaderLink: String(optionProduct?.webReaderLink || ""),
            digitalDelivery: optionProduct?.digitalDelivery === "external" ? "external" : "onsite",
            externalAccessLink: String(optionProduct?.externalAccessLink || ""),
            externalAccessLabel: String(optionProduct?.externalAccessLabel || ""),
            externalAccessManual: optionProduct?.externalAccessManual === true,
            kindleLink: String(optionProduct?.kindleLink || ""),
            digitalInstructions: String(optionProduct?.digitalInstructions || ""),
            // Show its own category only when it differs from the product's
            category:
              optionProduct?.category &&
              String(optionProduct.category).trim().toLowerCase() !== String(product.category || "").trim().toLowerCase()
                ? String(optionProduct.category)
                : ""
          };
        })
      );
    } else {
      setSingleFormats([]);
    }
    setHideFromListings(product.hideFromListings === true);
    setMrp(product.mrp === null || product.mrp === undefined ? "" : String(product.mrp));
    setIsDigital(product.isDigital === true);
    setSkipOwnershipRules(product.skipOwnershipRules === true);
    setBundlePriceManual(product.productType === "bundle" && product.bundlePriceManual === true);
    setHsnSac(String(product.hsnSac || ""));
    setSku(String(product.sku || ""));
    setSlug(String(product.slug || ""));
    setGstRate(product.gstRate === null || product.gstRate === undefined ? "" : String(product.gstRate));
    setDigitalType(product.digitalType || "Web Version");
    setDigitalDelivery(product.digitalDelivery || "onsite");
    setExternalAccessLink(product.externalAccessLink || "");
    setExternalAccessLabel(product.externalAccessLabel || "");
    setExternalAccessManual(product.externalAccessManual === true);
    setEdmingleBundleId(product.edmingleBundleId ? String(product.edmingleBundleId) : "");
    setBundleItemErrors({});
    setExternalLinkError("");
    setWebReaderLink(product.webReaderLink || "");
    setKindleLink(product.kindleLink || "");
    setKindleAsin(product.kindleAsin || "");
    setDigitalInstructions(product.digitalInstructions || "");
    setCourseLink(product.courseLink || "");
    setBundleItems(
      Array.isArray(product.bundleItems) && product.bundleItems.length > 0
        ? product.bundleItems.map((item) => ({
            _id: item?._id ? String(item._id) : "",
            itemType: item?.itemType || (item?.product ? "existing" : "custom"),
            productId: String(item?.product?._id || item?.product || ""),
            quantity: String(Math.max(1, Number(item?.quantity || 1))),
            name: String(item?.name || item?.product?.name || ""),
            image: String(item?.image || item?.product?.image || ""),
            description: String(item?.description || ""),
            price: String(item?.price || item?.product?.price || ""),
            isDigital: item?.isDigital === true || item?.product?.isDigital === true,
            webReaderLink: String(item?.webReaderLink || item?.product?.webReaderLink || ""),
            kindleLink: String(item?.kindleLink || item?.product?.kindleLink || ""),
            digitalType: String(item?.digitalType || item?.product?.digitalType || ""),
            digitalDelivery: String(item?.digitalDelivery || item?.product?.digitalDelivery || "onsite"),
            externalAccessLink: String(item?.externalAccessLink || item?.product?.externalAccessLink || ""),
            externalAccessLabel: String(item?.externalAccessLabel || item?.product?.externalAccessLabel || ""),
            externalAccessManual: (item?.externalAccessManual ?? item?.product?.externalAccessManual) === true,
            weight: item?.weight !== undefined && item?.weight !== null ? String(item.weight) : "",
            length: item?.length !== undefined && item?.length !== null ? String(item.length) : "",
            width: item?.width !== undefined && item?.width !== null ? String(item.width) : "",
            height: item?.height !== undefined && item?.height !== null ? String(item.height) : "",
            formats: Array.isArray(item?.formats) ? item.formats.map(String) : []
          }))
        : [createEmptyBundleItem()]
    );
    setRelatedProductItems(
      Array.isArray(product.relatedProducts) && product.relatedProducts.length > 0
        ? product.relatedProducts.map((item) => ({
            productId: String(item?._id || item?.productId || item?.id || item || "")
          }))
        : [createEmptyRelatedProduct()]
    );
    setCategory(product.category || "General");
    setExtraCategories(Array.isArray(product.extraCategories) ? product.extraCategories : []);
    setStock(String(product.stock ?? 1));
    setWeight(String(product.weight ?? 0));
    setHeight(String(product.height ?? 0));
    setWidth(String(product.width ?? 0));
    setLength(String(product.length ?? 0));
    setFormMessage("");

    requestAnimationFrame(() => {
      formSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      nameInputRef.current?.focus();
    });
  };

  const toggleProductVisibility = async (product) => {
    const id = String(product?._id || "");
    if (!id || visibilityBusyId) return;
    const hidden = product.hideFromListings !== true;
    setVisibilityBusyId(id);
    setVisibilityMessage("");
    try {
      const { data } = await axios.patch(
        `/api/products/${id}/visibility`,
        { hidden },
        { headers: { Authorization: `Bearer ${token}` } }
      );
      setProducts((current) =>
        current.map((item) =>
          String(item?._id || "") === id ? { ...item, hideFromListings: data?.hideFromListings === true } : item
        )
      );
      if (String(editingProduct?._id || "") === id) setHideFromListings(data?.hideFromListings === true);
      setVisibilityMessage(`${product.name || "Product"} is now ${data?.hideFromListings ? "hidden from" : "shown in"} the shop.`);
    } catch (err) {
      setVisibilityMessage(err?.response?.data?.message || "Could not change the visibility. Please try again.");
    } finally {
      setVisibilityBusyId("");
    }
  };

  const deleteProduct = async (id) => {
    const shouldDelete = await confirm({
      title: "Delete Product?",
      message: "Delete this product? This action cannot be undone.",
      tone: "danger",
      confirmText: "Delete"
    });
    if (!shouldDelete) return;

    await axios.delete(`/api/products/${id}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    loadProducts();
  };

  // Undo a grouping: the grouped (linked) products return to the shop on their own. The main
  // product and the types created inside it stay; a main product left empty goes to the Recycle Bin.
  const revertGrouping = async (parent, linkedCount) => {
    const createdCount = (parent.options || []).length - linkedCount;
    const ok = await confirm({
      title: "Revert grouping?",
      message:
        `The ${linkedCount} grouped product${linkedCount === 1 ? "" : "s"} in "${parent.name}" will show in the shop again on ${linkedCount === 1 ? "its" : "their"} own.` +
        (createdCount > 0
          ? ` "${parent.name}" and the ${createdCount} type${createdCount === 1 ? "" : "s"} created inside it stay as they are.`
          : ` "${parent.name}" has nothing else in it, so it goes to the Recycle Bin.`),
      confirmText: "Revert"
    });
    if (!ok) return;
    try {
      const res = await axios.post(`/api/products/admin/format-groups/${parent._id}/revert`, {}, { headers: { Authorization: `Bearer ${token}` } });
      setVisibilityMessage(res.data?.message || `Reverted "${parent.name}".`);
    } catch (err) {
      setVisibilityMessage(err.response?.data?.message || "Could not revert the grouping.");
    }
    loadProducts();
    loadFormatSales();
  };

  const downloadTextFile = (text, fileName, type) => {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  // Exports every product, formats included, fresh from the server.
  // Under description, About, images and trailer video of a type of another product: whether the
  // field follows the main product or is the type's own (kept when the main product is saved).
  const renderOwnContentNote = (field, label) => {
    if (!editingProduct?.bundleFormatKey) return null;
    const own = Array.isArray(editingProduct.ownContentFields) && editingProduct.ownContentFields.includes(field);
    const resetting = resetContentFields.includes(field);
    if (resetting) {
      return (
        <small className="pf-hint pf-own-content-note">
          Will use the main product&apos;s {label} when you save.{" "}
          <button type="button" className="pf-link-btn" onClick={() => setResetContentFields((list) => list.filter((f) => f !== field))}>
            Undo
          </button>
        </small>
      );
    }
    return own ? (
      <small className="pf-hint pf-own-content-note">
        This type&apos;s own {label}: saving the main product won&apos;t change it.{" "}
        <button type="button" className="pf-link-btn" onClick={() => setResetContentFields((list) => [...list, field])}>
          Use main product&apos;s
        </button>
      </small>
    ) : (
      <small className="pf-hint pf-own-content-note">
        From the main product. Change it here to give this type its own {label}.
      </small>
    );
  };

  const handleExportProducts = async (fileType) => {
    if (exportingProducts) return;
    setExportingProducts(fileType);
    setUploadMessage("");
    try {
      const res = await axios.get("/api/products/admin/all", {
        headers: { Authorization: `Bearer ${token}` }
      });
      const list = Array.isArray(res.data) ? res.data : (res.data?.products || []);
      if (list.length === 0) {
        setUploadMessage("No products to export.");
        return;
      }
      const day = formatDateForFileName(new Date());
      if (fileType === "json") {
        downloadTextFile(buildProductsJson(list), `products-${day}.json`, "application/json;charset=utf-8;");
      } else {
        downloadTextFile(buildProductsCsv(list), `products-${day}.csv`, "text/csv;charset=utf-8;");
      }
      setUploadMessage(`Exported ${list.length} products.`);
    } catch (err) {
      setUploadMessage(err.response?.data?.message || "Export failed. Please try again.");
    } finally {
      setExportingProducts("");
    }
  };

  // Bulk Import step 1: read the file and work out what it would change. Nothing is saved yet.
  const handleFileUpload = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setUploading(true);
    setUploadMessage("");
    setImportPlan(null);
    setImportFailures([]);

    try {
      const { rows, columns, error } = readImportFile(file.name, await file.text());
      if (error) {
        setUploadMessage(`Upload failed. ${error}`);
        return;
      }
      if (rows.length === 0) {
        setUploadMessage("No products found in file.");
        return;
      }
      // Compare against what is saved right now, not the list loaded when the page opened
      const res = await axios.get("/api/products/admin/all", {
        headers: { Authorization: `Bearer ${token}` }
      });
      const current = Array.isArray(res.data) ? res.data : (res.data?.products || []);
      const plan = planProductImport(rows, columns, current);
      if (plan.updates.length === 0 && plan.creates.length === 0 && plan.notFound.length === 0 && plan.problems.length === 0) {
        setUploadMessage(`No changes found. All ${plan.unchanged} products in the file match what is saved.`);
        return;
      }
      setImportPlan({ ...plan, fileName: file.name });
    } catch {
      setUploadMessage("Upload failed. Please use valid CSV/JSON format.");
    } finally {
      setUploading(false);
      event.target.value = "";
    }
  };

  // Bulk Import step 2: save the changes shown in the preview
  const applyImportPlan = async () => {
    if (!importPlan || applyingImport) return;
    const tasks = [
      ...importPlan.updates
        .filter((update) => update.changes.length > 0)
        .map((update) => ({
          name: update.name,
          run: () => axios.put(`/api/products/${update.productId}`, update.payload, { headers: { Authorization: `Bearer ${token}` } })
        })),
      ...importPlan.creates.map((create) => ({
        name: create.payload.name,
        isNew: true,
        run: () => axios.post("/api/products", create.payload, { headers: { Authorization: `Bearer ${token}` } })
      }))
    ];
    if (tasks.length === 0) {
      setImportPlan(null);
      return;
    }

    setApplyingImport(true);
    const failures = [];
    let updated = 0;
    let added = 0;
    // A few at a time, so a big file doesn't flood the server
    for (let i = 0; i < tasks.length; i += 4) {
      const batch = tasks.slice(i, i + 4);
      const results = await Promise.allSettled(batch.map((task) => task.run()));
      results.forEach((result, idx) => {
        const task = batch[idx];
        if (result.status === "fulfilled") {
          if (task.isNew) added += 1;
          else updated += 1;
        } else {
          failures.push({ name: task.name, message: result.reason?.response?.data?.message || "Could not be saved." });
        }
      });
    }
    setApplyingImport(false);
    setImportPlan(null);
    setImportFailures(failures);
    setUploadMessage(
      `Import complete. Updated: ${updated}, Added: ${added}${failures.length ? `, Failed: ${failures.length}` : ""}`
    );
    await loadProducts();
  };

  const updateBundleItem = (index, field, value) => {
    setBundleItems((current) =>
      current.map((item, itemIndex) => {
        if (itemIndex !== index) return item;
        const updated = { ...item, [field]: value };
        if (field === "name" && String(value || "").trim() && !updated.productId) {
          updated.itemType = "custom";
        }
        return updated;
      })
    );
  };

  const addBundleItem = () => {
    setBundleItems((current) => [...current, createEmptyBundleItem()]);
  };

  // Once a product has formats, customers can buy only those formats. So the first time a
  // format is added, the product as it is now is added as a format too (pre-filled, editable),
  // and stays buyable next to the new one. It gets the matching product type (Paper / Web
  // Version) but keeps this product's own tax and online access, so nothing changes for it.
  const currentVersionAsSingleFormat = () => {
    const digital = isDigital === true;
    const positive = (value) => (Number(value) > 0 ? String(value) : "");
    const type = productTypes.find((t) => t.key === (digital ? "web-version" : "paper")) || null;
    return {
      ...createEmptySingleFormat("new", type),
      label: type?.label || (digital ? "Web Version" : "Print"),
      type: digital ? "digital" : "physical",
      price: String(price ?? ""),
      mrp: String(mrp ?? ""),
      stock: digital ? "" : String(stock ?? ""),
      weight: digital ? "" : positive(weight),
      length: digital ? "" : positive(length),
      width: digital ? "" : positive(width),
      height: digital ? "" : positive(height),
      hsnSac: String(hsnSac || ""),
      gstRate: String(gstRate ?? ""),
      internationalPrice: String(internationalPrice ?? ""),
      ...(digital
        ? {
            digitalType: String(digitalType || ""),
            webReaderLink: String(webReaderLink || ""),
            kindleLink: String(kindleLink || ""),
            digitalInstructions: String(digitalInstructions || ""),
            digitalDelivery: digitalDelivery === "external" ? "external" : "onsite",
            externalAccessLink: String(externalAccessLink || ""),
            externalAccessLabel: String(externalAccessLabel || ""),
            externalAccessManual: externalAccessManual === true
          }
        : {}),
      isCurrentVersion: true
    };
  };

  const addSingleFormat = (kind, productType = null) => {
    setSingleFormats((current) => {
      if (current.length >= 8) return current;
      const isFirst = current.length === 0 && editingProduct?.hasOptions !== true;
      const hasCurrentVersion = isFirst && String(price ?? "").trim() !== "";
      if (!hasCurrentVersion) return [...current, createEmptySingleFormat(kind, productType)];
      const currentVersion = currentVersionAsSingleFormat();
      // Adding the same type the product already is: just keep the product as that type
      if (productType && productType.key === currentVersion.typeKey) return [currentVersion];
      return [currentVersion, createEmptySingleFormat(kind, productType)];
    });
  };

  const updateSingleFormat = (rowKey, field, value) => {
    setSingleFormats((current) => current.map((row) => (row.rowKey === rowKey ? { ...row, [field]: value } : row)));
  };

  // Linking an existing product: its category becomes the format name, unless the name was typed
  // by hand. A name filled this way is replaced again if another product is picked.
  const pickLinkedFormatProduct = (rowKey, productId) => {
    const picked = products.find((product) => String(product?._id || "") === String(productId || ""));
    const category = String(picked?.category || "").trim().slice(0, 40);
    setSingleFormats((current) =>
      current.map((row) => {
        if (row.rowKey !== rowKey) return row;
        const label = String(row.label || "").trim();
        const nameIsOurs = !label || label === String(row.autoLabel || "");
        if (!category || category.toLowerCase() === "general" || !nameIsOurs) return { ...row, productId };
        return { ...row, productId, label: category, autoLabel: category };
      })
    );
  };

  const removeSingleFormat = (rowKey) => {
    setSingleFormats((current) => current.filter((row) => row.rowKey !== rowKey));
  };

  const moveSingleFormat = (rowKey, step) => {
    setSingleFormats((current) => {
      const index = current.findIndex((row) => row.rowKey === rowKey);
      const target = index + step;
      if (index < 0 || target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const addBundleFormat = () => {
    // First format of a combo: the combo as it is now (all its items) becomes a format too, so it
    // stays buyable next to the new one (e.g. Web Version and USB)
    const isFirst = bundleFormats.length === 0;
    const hasItem = (item) => Boolean(item && (item.productId || item.product || String(item.name || "").trim()));
    const itemIsDigital = (item) => {
      if (item?.isDigital === true || item?.product?.isDigital === true) return true;
      const id = String(item?.productId || item?.product?._id || item?.product || "");
      return products.some((candidate) => String(candidate?._id) === id && candidate?.isDigital === true);
    };
    const filledItems = bundleItems.filter(hasItem);
    if (isFirst && filledItems.length > 0) {
      const allDigital = filledItems.every(itemIsDigital);
      const anyDigital = filledItems.some(itemIsDigital);
      const current = {
        ...createEmptyBundleFormat(),
        label: allDigital ? "Web Version" : anyDigital ? "Complete" : "Print",
        type: allDigital ? "digital" : anyDigital ? "" : "physical",
        // The combo's own international price moves to this format, so it isn't lost
        internationalPrice: String(internationalPrice ?? ""),
        isCurrentVersion: true
      };
      setBundleFormats([current, createEmptyBundleFormat()]);
      setBundleItems((items) =>
        items.map((item) =>
          hasItem(item)
            ? { ...item, formats: [...new Set([...(Array.isArray(item.formats) ? item.formats : []), current.rowKey])] }
            : item
        )
      );
      return;
    }
    setBundleFormats((current) => (current.length >= 8 ? current : [...current, createEmptyBundleFormat()]));
  };

  const updateBundleFormat = (rowKey, field, value) => {
    setBundleFormats((current) =>
      current.map((format) => (format.rowKey === rowKey ? { ...format, [field]: value } : format))
    );
  };

  const removeBundleFormat = (rowKey) => {
    setBundleFormats((current) => current.filter((format) => format.rowKey !== rowKey));
    setBundleItems((current) =>
      current.map((item) => ({
        ...item,
        formats: (Array.isArray(item.formats) ? item.formats : []).filter((key) => key !== rowKey)
      }))
    );
  };

  const toggleBundleItemFormat = (index, rowKey, checked) => {
    setBundleItems((current) =>
      current.map((item, itemIndex) => {
        if (itemIndex !== index) return item;
        const tags = Array.isArray(item.formats) ? item.formats : [];
        return {
          ...item,
          formats: checked ? [...new Set([...tags, rowKey])] : tags.filter((key) => key !== rowKey)
        };
      })
    );
  };

  const removeBundleItem = (index) => {
    setBundleItems((current) => (current.length === 1 ? [createEmptyBundleItem()] : current.filter((_, itemIndex) => itemIndex !== index)));
  };

  const renderCustomBundleItemFields = (item, index) => {
    const isItemDigital = item.isDigital === true;
    const isItemKindle = String(item.digitalType || "").toLowerCase().includes("kindle");
    const isItemExternal = item.digitalDelivery === "external";

    if (isItemDigital) {
      return (
        <div className="custom-bundle-digital-details">
          <div className="custom-bundle-grid custom-bundle-grid-2">
            <label className="custom-field">
              <span>Format Type</span>
              <select
                value={item.digitalType || ""}
                onChange={(e) => updateBundleItem(index, "digitalType", e.target.value)}
              >
                <option value="">Select format type...</option>
                {digitalFormatTypeOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {getDigitalFormatTypeLabel(opt)}
                  </option>
                ))}
                {item.digitalType && !digitalFormatTypeOptions.includes(item.digitalType) && (
                  <option value={item.digitalType}>{item.digitalType}</option>
                )}
              </select>
            </label>
          </div>

          <div className="custom-bundle-delivery-group">
            <span className="custom-bundle-subheading">Where do customers access this?</span>
            <div className="custom-bundle-radio-group">
              <label className="custom-bundle-radio-label">
                <input
                  type="radio"
                  name={`bundle-delivery-${index}`}
                  value="onsite"
                  checked={!isItemExternal}
                  onChange={() => {
                    updateBundleItem(index, "digitalDelivery", "onsite");
                    setBundleItemErrors((prev) => ({ ...prev, [index]: "" }));
                  }}
                />
                <span>On this website</span>
              </label>
              <label className="custom-bundle-radio-label">
                <input
                  type="radio"
                  name={`bundle-delivery-${index}`}
                  value="external"
                  checked={isItemExternal}
                  onChange={() => updateBundleItem(index, "digitalDelivery", "external")}
                />
                <span>On another website</span>
              </label>
            </div>
          </div>

          {!isItemExternal ? (
            <div className="custom-bundle-fields-block">
              <label className="custom-field">
                <span>Web Reader Link URL</span>
                <input
                  type="text"
                  placeholder="Web Reader Link URL (unlocked in My Library)"
                  value={item.webReaderLink || ""}
                  onChange={(e) => updateBundleItem(index, "webReaderLink", e.target.value)}
                />
              </label>
              {isItemKindle && (
                <label className="custom-field">
                  <span>Kindle Link URL</span>
                  <input
                    type="text"
                    placeholder="Kindle redemption or purchase link"
                    value={item.kindleLink || ""}
                    onChange={(e) => updateBundleItem(index, "kindleLink", e.target.value)}
                  />
                </label>
              )}
            </div>
          ) : (
            <div className="custom-bundle-fields-block">
              <div className="custom-bundle-grid custom-bundle-grid-2">
                <label className="custom-field">
                  <span>Access link (https://...) <strong style={{ color: "#dc2626" }}>*</strong></span>
                  <input
                    type="text"
                    placeholder="https://..."
                    value={item.externalAccessLink || ""}
                    onChange={(e) => {
                      updateBundleItem(index, "externalAccessLink", e.target.value);
                      setBundleItemErrors((prev) => ({ ...prev, [index]: "" }));
                    }}
                  />
                </label>
                <label className="custom-field">
                  <span>Button label (optional, default: View)</span>
                  <input
                    type="text"
                    maxLength={40}
                    placeholder="View"
                    value={item.externalAccessLabel || ""}
                    onChange={(e) => updateBundleItem(index, "externalAccessLabel", e.target.value)}
                  />
                </label>
              </div>
              <label className="custom-bundle-checkbox-label">
                <input
                  type="checkbox"
                  checked={item.externalAccessManual === true}
                  onChange={(e) => updateBundleItem(index, "externalAccessManual", e.target.checked)}
                />
                <div>
                  <span>Our team gives access manually</span>
                  <p className="custom-bundle-hint-text">
                    Customers will not see the link straight away. The order stays Pending until an admin clicks Grant access on the order. Gift purchases are not allowed for this product.
                  </p>
                </div>
              </label>
              <p className="custom-bundle-hint-text">
                {item.externalAccessManual ? (
                  "Customers see this link only after an admin grants access, in My Digital Library."
                ) : (
                  "Customers see this link only after they pay, in My Digital Library. They will not see 'instant access' messages for this product."
                )}
              </p>
              {bundleItemErrors[index] && (
                <div className="custom-bundle-error">
                  {bundleItemErrors[index]}
                </div>
              )}
            </div>
          )}
        </div>
      );
    }

    return (
      <div className="custom-bundle-physical-fields">
        <div className="custom-bundle-grid custom-bundle-grid-4">
          <label className="custom-field">
            <span>Weight (g)</span>
            <input
              type="number"
              min="0"
              placeholder="0"
              value={item.weight || ""}
              onChange={(e) => updateBundleItem(index, "weight", e.target.value)}
            />
          </label>
          <label className="custom-field">
            <span>Length (cm)</span>
            <input
              type="number"
              min="0"
              placeholder="0"
              value={item.length || ""}
              onChange={(e) => updateBundleItem(index, "length", e.target.value)}
            />
          </label>
          <label className="custom-field">
            <span>Width (cm)</span>
            <input
              type="number"
              min="0"
              placeholder="0"
              value={item.width || ""}
              onChange={(e) => updateBundleItem(index, "width", e.target.value)}
            />
          </label>
          <label className="custom-field">
            <span>Height (cm)</span>
            <input
              type="number"
              min="0"
              placeholder="0"
              value={item.height || ""}
              onChange={(e) => updateBundleItem(index, "height", e.target.value)}
            />
          </label>
        </div>
        {Number(item.weight || 0) <= 0 && (
          <div className="custom-bundle-weight-hint">
            Add weight so delivery is charged correctly
          </div>
        )}
      </div>
    );
  };

  const updateRelatedProductItem = (index, value) => {
    setRelatedProductItems((current) =>
      current.map((item, itemIndex) => (itemIndex === index ? { ...item, productId: value } : item))
    );
  };

  const addRelatedProductItem = () => {
    setRelatedProductItems((current) => [...current, createEmptyRelatedProduct()]);
  };

  const removeRelatedProductItem = (index) => {
    setRelatedProductItems((current) =>
      current.length === 1 ? [createEmptyRelatedProduct()] : current.filter((_, itemIndex) => itemIndex !== index)
    );
  };

  const updateInternationalCountryPrice = (index, field, value) => {
    setInternationalCountryPrices((current) =>
      current.map((item, itemIndex) => (itemIndex === index ? { ...item, [field]: value } : item))
    );
  };

  const addInternationalCountryPrice = () => {
    setInternationalCountryPrices((current) => [...current, createEmptyCountryPrice()]);
  };

  const removeInternationalCountryPrice = (index) => {
    setInternationalCountryPrices((current) =>
      current.filter((_, itemIndex) => itemIndex !== index)
    );
  };

  const updateMarketPrice = (index, field, value) => {
    setMarketPrices((current) =>
      current.map((item, itemIndex) => (itemIndex === index ? { ...item, [field]: value } : item))
    );
  };

  const addMarketPrice = () => {
    setMarketPrices((current) => [...current, createEmptyMarketPrice()]);
  };

  const removeMarketPrice = (index) => {
    setMarketPrices((current) =>
      current.filter((_, itemIndex) => itemIndex !== index)
    );
  };

  return (
    <div className="admin-layout">
      <AdminSidebar />

      <div className="admin-main">
        <div className="admin-header admin-header-flex">
          <div>
            <h1>Add Products</h1>
            <p className="admin-header-muted-desc">
              Add one product quickly, or switch into edit mode from the list below.
            </p>
          </div>
          <button
            type="button"
            className="admin-primary-btn"
            onClick={() => {
              if (isFormOpen && !editingProduct) {
                requestCloseForm();
              } else {
                resetForm();
                setIsFormOpen(true);
                requestAnimationFrame(() => {
                  formSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                  nameInputRef.current?.focus();
                });
              }
            }}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              padding: "10px 20px",
              borderRadius: "8px",
              backgroundColor: isFormOpen && !editingProduct ? "#64748b" : "var(--site-button-bg, #0284c7)",
              color: "#ffffff",
              border: "none",
              fontWeight: "600",
              fontSize: "14px",
              cursor: "pointer",
              boxShadow: "0 2px 8px rgba(0, 0, 0, 0.12)",
              transition: "all 0.2s ease"
            }}
          >
            {isFormOpen && !editingProduct ? <><X size={14} className="ui-inline-icon" aria-hidden="true" />Close Form</> : "+ Add New Product"}
          </button>
        </div>

        {isFormOpen && (
          <div
            className="admin-modal-overlay"
            style={{
              position: "fixed",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: "rgba(15, 23, 42, 0.75)",
              backdropFilter: "blur(6px)",
              WebkitBackdropFilter: "blur(6px)",
              zIndex: 99999,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "16px",
              boxSizing: "border-box"
            }}
          >
            <div
              className="admin-modal-card"
              style={{
                width: "95vw",
                maxWidth: "1150px",
                maxHeight: "90vh",
                backgroundColor: "var(--site-card-bg, #ffffff)",
                color: "var(--site-text, #0f172a)",
                borderRadius: "16px",
                boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.4)",
                border: "1px solid var(--site-border, #e2e8f0)",
                display: "flex",
                flexDirection: "column",
                overflow: "hidden",
                animation: "modalPopIn 0.25s cubic-bezier(0.16, 1, 0.3, 1)",
                boxSizing: "border-box"
              }}
            >
              {/* Modal Header */}
              <div
                className="pf-modal-header"
                style={{
                  padding: "16px 20px",
                  borderBottom: "1px solid var(--site-border, #e2e8f0)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  backgroundColor: "var(--site-bg-soft, #f8fafc)",
                  flexShrink: 0,
                  gap: "16px",
                  width: "100%",
                  minWidth: 0,
                  boxSizing: "border-box"
                }}
              >
                <div className="admin-toast-text-wrap">
                  <h3
                    className="admin-toast-text-title"
                    title={editingProduct ? `Edit Product: ${editingProduct.name}` : "Add New Product"}
                  >
                    {editingProduct ? `Edit Product: ${editingProduct.name}` : "Add New Product"}
                  </h3>
                  <p className="admin-toast-text-subtitle">
                    {editingProduct ? "Update product details and save changes." : "Fill in basic product info, media, and pricing overrides."}
                  </p>
                </div>
                <div className="admin-toast-actions">
                  <div className="add-product-status-badges">
                    <span className={formSummary.isNameValid ? "status-badge valid" : "status-badge"}>Name</span>
                    <span className={formSummary.isPriceValid ? "status-badge valid" : "status-badge"}>Price</span>
                    <span className={formSummary.hasPrimaryImage ? "status-badge valid" : "status-badge"}>Image</span>
                  </div>
                  <button
                    type="button"
                    onClick={requestCloseForm}
                    style={{
                      width: "32px",
                      height: "32px",
                      borderRadius: "50%",
                      border: "none",
                      backgroundColor: "rgba(239, 68, 68, 0.12)",
                      color: "#ef4444",
                      fontSize: "15px",
                      fontWeight: "bold",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0
                    }}
                    title="Close Pop-up"
                    aria-label="Close"
                  >
                    <X size={18} aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Modal Quick Nav Tabs */}
              <div className="admin-modal-nav-tabs">
                <button type="button" className="admin-modal-tab-btn" onClick={() => scrollToSection("section-essentials")}>
                  Essentials
                </button>
                <button type="button" className="admin-modal-tab-btn" onClick={() => scrollToSection("section-digital")}>
                  Digital
                </button>
                {hasBundleFormats ? null : (
                  <button type="button" className="admin-modal-tab-btn" onClick={() => scrollToSection("section-pricing")}>
                    Pricing
                  </button>
                )}
                <button type="button" className="admin-modal-tab-btn" onClick={() => scrollToSection("section-related")}>
                  Combo &amp; Related
                </button>
                <button type="button" className="admin-modal-tab-btn" onClick={() => scrollToSection("section-media")}>
                  Media
                </button>
              </div>

              {/* Scrollable Modal Body */}
              <div
                ref={formSectionRef}
                style={{
                  padding: "20px",
                  overflowY: "auto",
                  overflowX: "hidden",
                  flex: 1,
                  width: "100%",
                  boxSizing: "border-box"
                }}
              >
                {formMessage && formMessage.includes("successfully") && (
                  <div className="admin-toast-banner">
                    <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                      <CheckCircle2 size={18} aria-hidden="true" />
                      <span>{formMessage}</span>
                    </div>
                    <span style={{ fontSize: "11.5px", opacity: 0.85, fontWeight: 500 }}>Closing pop-up...</span>
                    <div className="admin-toast-banner-progress" />
                  </div>
                )}
          {editingProduct && (
            <div className="edit-mode-banner">
              <strong>Edit mode</strong>
              <span>You are editing an existing product. Cancel to start a fresh product form.</span>
            </div>
          )}

          <div className="product-composer-layout">
            <div className="product-composer-main">
              <section id="section-essentials" className="product-composer-panel">
                <div className="product-composer-panel-head">
                  <div>
                    <h4>Essentials</h4>
                    <p>Set the core product information customers will see first.</p>
                  </div>
                </div>
                <div className="form-grid">
                  <label className="admin-field">
                    <span>Product Name</span>
                    <input
                      ref={nameInputRef}
                      placeholder="e.g. Bhagavad Gita Deluxe Edition"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </label>
                  <label className="admin-field">
                    <span>Product Link</span>
                    <input
                      placeholder={slugPreview(name) || "made from the product name"}
                      value={slug}
                      onChange={(e) => setSlug(e.target.value)}
                      spellCheck={false}
                    />
                    <small>
                      /product/{slugPreview(slug) || slugPreview(name) || "…"} · Leave blank to make it from the name.
                      If you change it, the old link still opens this product.
                    </small>
                  </label>
                  <label className="admin-field">
                    <span>Product Type</span>
                    <select value={productType} onChange={(e) => setProductType(e.target.value)}>
                      <option value="single">Single Product</option>
                      <option value="bundle">Bundle</option>
                      <option value="bulk">Bulk Product</option>
                    </select>
                  </label>
                  <div className="admin-field admin-field-wide pf-visibility">
                    <span>Visibility</span>
                    {editingProduct?.bundleFormatKey || editingProduct?.optionParent ? (
                      <p className="pf-empty-note">
                        This product is a format of another product, so it is shown or hidden together with that product.
                      </p>
                    ) : (
                      <div className="pf-visibility-options" role="radiogroup" aria-label="Visibility">
                        <label className={`pf-visibility-option ${hideFromListings ? "" : "active"}`}>
                          <input
                            type="radio"
                            name="product-visibility"
                            checked={!hideFromListings}
                            onChange={() => setHideFromListings(false)}
                          />
                          <Eye size={16} aria-hidden="true" />
                          <span>
                            <strong>Visible in the shop</strong>
                            <small>Listed in the shop, search and recommendations.</small>
                          </span>
                        </label>
                        <label className={`pf-visibility-option ${hideFromListings ? "active" : ""}`}>
                          <input
                            type="radio"
                            name="product-visibility"
                            checked={hideFromListings}
                            onChange={() => setHideFromListings(true)}
                          />
                          <EyeOff size={16} aria-hidden="true" />
                          <span>
                            <strong>Hidden</strong>
                            <small>Not listed anywhere or shown to search engines; the page still opens for anyone with the link.</small>
                          </span>
                        </label>
                      </div>
                    )}
                  </div>
                  <>
                      {hasAnyFormats ? (
                        <div className="admin-field admin-field-wide">
                          <p className="pf-empty-note">
                            {hasBundleFormats
                              ? <>This combo is sold in formats. Each format&apos;s price and stock are set in the
                                  Bundle Products section below; customers see &quot;from&quot; the cheapest one.</>
                              : <>This product is sold in formats. Each format&apos;s price, stock and package are set in
                                  the Formats section below; customers see &quot;from&quot; the cheapest one.</>}
                          </p>
                        </div>
                      ) : (
                        <>
                          <div className="admin-field pf-price-field">
                            <label className="pf-price-label">
                              <span>{productType === "bundle" ? "Combo price" : "Price"}</span>
                              <input
                                type="number"
                                min="1"
                                placeholder="e.g. 999"
                                value={productType === "bundle" && !bundlePriceManual ? String(calculatedBundlePrice || "") : price}
                                onChange={(e) => setPrice(e.target.value)}
                                readOnly={productType === "bundle" && !bundlePriceManual}
                              />
                            </label>
                            {productType === "bundle" && (
                              <>
                                <label className="pf-combo-price-toggle">
                                  <input
                                    type="checkbox"
                                    checked={bundlePriceManual}
                                    onChange={(e) => {
                                      const manual = e.target.checked;
                                      setBundlePriceManual(manual);
                                      // Start from the items' total, so the box is never empty
                                      if (manual && !String(price ?? "").trim()) setPrice(String(calculatedBundlePrice || ""));
                                    }}
                                  />
                                  Set my own price
                                </label>
                                <small className="pf-hint">
                                  {bundlePriceManual
                                    ? `Items total ₹${Number(calculatedBundlePrice || 0).toLocaleString("en-IN")}. Customers pay the price above; GST is split over the items by their value.`
                                    : "The total of the items' prices. Tick to set your own price instead."}
                                </small>
                              </>
                            )}
                          </div>
                          {hidePhysicalFields ? (
                            <div className="admin-field">
                              <span>Stock</span>
                              <p className="pf-hint">Not needed: digital products never run out.</p>
                            </div>
                          ) : (
                            <label className="admin-field">
                              <span>Stock</span>
                              <input
                                type="number"
                                min="0"
                                placeholder="e.g. 25"
                                value={stock}
                                onChange={(e) => setStock(e.target.value)}
                              />
                            </label>
                          )}
                          <label className="admin-field">
                            <span>M.R.P. (optional)</span>
                            <input
                              type="number"
                              min="0"
                              placeholder="e.g. 250 (printed price)"
                              value={mrp}
                              onChange={(e) => setMrp(e.target.value)}
                            />
                            <small className="pf-hint">
                              Shown crossed out next to the price for customers in India. Leave blank if there is none.
                            </small>
                          </label>
                        </>
                      )}
                      {hidePhysicalFields || hasAnyFormats ? null : (
                        <div className="admin-field admin-field-wide pf-dimensions">
                          <div className="pf-dimensions-grid">
                            <label className="admin-field">
                              <span>Weight (in Grams)</span>
                              <input
                                type="number"
                                min="0"
                                placeholder="e.g. 450"
                                value={weight}
                                onChange={(e) => setWeight(e.target.value)}
                              />
                              {productType === "bundle" && (
                                <small style={{ color: "var(--admin-muted, #64748b)", fontSize: "12px", marginTop: "4px" }}>
                                  Leave at 0 to use the combined weight of the physical items inside this combo. Enter a value to override it.
                                </small>
                              )}
                            </label>
                            <label className="admin-field">
                              <span>Length (in cm)</span>
                              <input
                                type="number"
                                min="0"
                                placeholder="e.g. 21"
                                value={length}
                                onChange={(e) => setLength(e.target.value)}
                              />
                            </label>
                            <label className="admin-field">
                              <span>Width (in cm)</span>
                              <input
                                type="number"
                                min="0"
                                placeholder="e.g. 14"
                                value={width}
                                onChange={(e) => setWidth(e.target.value)}
                              />
                            </label>
                            <label className="admin-field">
                              <span>Height (in cm)</span>
                              <input
                                type="number"
                                min="0"
                                placeholder="e.g. 3"
                                value={height}
                                onChange={(e) => setHeight(e.target.value)}
                              />
                            </label>
                          </div>
                        </div>
                      )}
                      <label className="admin-field">
                        <span>Discount / Offer Type</span>
                        <select
                          value={discountType}
                          onChange={(e) => {
                            const val = e.target.value;
                            setDiscountType(val);
                            setFestiveOffer(val !== "none");
                          }}
                        >
                          <option value="none">Regular Product (No Special Discount)</option>
                          <option value="new_launch">New Launch Offer</option>
                          <option value="weekly">Weekly Discount</option>
                          <option value="monthly">Monthly Discount</option>
                          <option value="combo">Combo Discount</option>
                          <option value="festive">Festive Offer</option>
                        </select>
                      </label>
                      {discountType !== "none" ? (
                        <label className="admin-field">
                          <span>Discount %</span>
                          <input
                            type="number"
                            min="0"
                            max="95"
                            step="1"
                            placeholder="e.g. 20"
                            value={festiveDiscountPercent}
                            onChange={(e) => setFestiveDiscountPercent(e.target.value)}
                          />
                        </label>
                      ) : null}
                    </>
                  
                  <label className="admin-field">
                    <span>Tax category</span>
                    <select
                      value={TAX_CATEGORIES.find((c) => c.code === hsnSac && String(c.rate) === gstRate)?.key || (hsnSac || gstRate ? "custom" : "")}
                      onChange={(e) => {
                        const picked = TAX_CATEGORIES.find((c) => c.key === e.target.value);
                        if (picked) {
                          setHsnSac(picked.code);
                          setGstRate(String(picked.rate));
                        } else if (e.target.value === "") {
                          setHsnSac("");
                          setGstRate("");
                        }
                      }}
                    >
                      <option value="">Automatic (guess from the product)</option>
                      {TAX_CATEGORIES.map((c) => (
                        <option key={c.key} value={c.key}>{`${c.label} – ${c.code}, ${c.rate === 0 ? "nil" : `${c.rate}%`}`}</option>
                      ))}
                      <option value="custom" disabled>Custom code or rate (set below)</option>
                    </select>
                    <small>Sets the code and rate below. For a combo, set them on each component product instead.</small>
                  </label>
                  <label className="admin-field">
                    <span>HSN/SAC code</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={8}
                      placeholder="Automatic"
                      value={hsnSac}
                      onChange={(e) => setHsnSac(e.target.value.replace(/\D/g, "").slice(0, 8))}
                    />
                    <small>Blank: guessed from the product (4901 printed book, 998433 digital, 8523 USB, 8518 audio device).</small>
                  </label>
                  <label className="admin-field">
                    <span>GST rate</span>
                    <select value={gstRate} onChange={(e) => setGstRate(e.target.value)}>
                      <option value="">Automatic (the rate for its code)</option>
                      {[0, 5, 12, 18, 28].map((rate) => (
                        <option key={rate} value={String(rate)}>{rate}%</option>
                      ))}
                    </select>
                    <small>Prices already include this GST.</small>
                  </label>
                  <label className="admin-field">
                    <span>SKU code</span>
                    <input
                      type="text"
                      maxLength={64}
                      placeholder="e.g. VL-LAG-B-003"
                      value={sku}
                      onChange={(e) => setSku(e.target.value.replace(/\s+/g, "").toUpperCase())}
                    />
                    <small>Optional. Each type (Paperback, Web Version…) has its own; set those through Bulk Import.</small>
                  </label>

                  <div className="admin-field admin-field-wide">
                    <span>Select Product Category</span>
                    <div className="admin-category-manager">
                      <div className="admin-category-select-row">
                        <select value={category} onChange={(e) => setCategory(e.target.value)} className="admin-category-select-dropdown">
                          {category && !categoryOptions.includes(category) ? (
                            <option value={category}>{category}</option>
                          ) : null}
                          {categoryOptions.map((option) => (
                            <option key={option} value={option}>
                              {option}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="admin-category-inline-edit"
                          onClick={() => handleStartCategoryEdit(category || "General")}
                        >
                          Edit Selected
                        </button>
                      </div>
                      <div className="admin-category-compact-meta">
                        <small>
                          {categoryOptions.length} categories available. Selected: <strong>{category || "General"}</strong>
                        </small>
                      </div>

                      <div className="admin-category-manager-actions">
                        <div className="theme-form-row">
                          <input
                            placeholder="e.g. Mobile App Access"
                            value={newCategory}
                            onChange={(e) => {
                              setNewCategory(e.target.value);
                              setCategoryMessage("");
                            }}
                          />
                          <button type="button" onClick={handleAddCategory}>
                            {editingCategoryName ? "Save" : "Add"}
                          </button>
                          {editingCategoryName ? (
                            <>
                              <button type="button" onClick={handleCancelCategoryEdit}>
                                Cancel
                              </button>
                              <button
                                type="button"
                                className="admin-category-delete-btn"
                                onClick={handleDeleteCategory}
                                title={`Delete "${editingCategoryName}" category`}
                              >
                                <Trash2 size={13} className="ui-inline-icon" aria-hidden="true" />Delete
                              </button>
                            </>
                          ) : null}
                        </div>
                        <small className="admin-category-helper">
                          {editingCategoryName
                            ? `Editing "${editingCategoryName}". Saving will rename it everywhere it is used.`
                            : "Need a new category? Add it here and select it immediately."}
                        </small>
                        {categoryMessage ? (
                          <small
                                  className={`admin-category-feedback${categoryMessage.includes("successfully") ? " success" : " error"
                            }`}
                          >
                            {categoryMessage}
                          </small>
                        ) : null}
                      </div>
                    </div>
                  </div>
                  <fieldset className="admin-field admin-field-wide admin-extra-categories">
                    <legend>Also show in these categories</legend>
                    <small>
                      Optional. Also list this product on these category pages in the shop. Tax, invoices and reports
                      still use the category above.
                      {extraCategories.length > 0 ? (
                        <span className="admin-extra-categories-count"> {extraCategories.length} selected.</span>
                      ) : null}
                    </small>
                    <div className="admin-extra-categories-list">
                      {categoryOptions
                        .filter(
                          (option) =>
                            option.toLowerCase() !== (category || "General").toLowerCase() && option.toLowerCase() !== "general"
                        )
                        .map((option) => {
                          const checked = extraCategories.some((extra) => extra.toLowerCase() === option.toLowerCase());
                          return (
                            <label key={option} className={`admin-extra-category-chip${checked ? " is-checked" : ""}`}>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setExtraCategories((current) =>
                                    checked
                                      ? current.filter((extra) => extra.toLowerCase() !== option.toLowerCase())
                                      : [...current, option]
                                  )
                                }
                              />
                              <span className="admin-extra-category-check" aria-hidden="true">
                                <Check size={11} strokeWidth={3} />
                              </span>
                              {option}
                            </label>
                          );
                        })}
                    </div>
                  </fieldset>
                  <label className="admin-field admin-field-wide">
                    <span>Description</span>
                    <textarea
                      placeholder="Add a short, clear product description"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      rows={2}
                    />
                    {renderOwnContentNote("description", "description")}
                  </label>
                  <label className="admin-field admin-field-wide">
                    <span>Trailer Video URL</span>
                    <input
                      placeholder="YouTube, Vimeo, or direct MP4 link"
                      value={trailerVideoUrl}
                      onChange={(e) => setTrailerVideoUrl(e.target.value)}
                    />
                    {renderOwnContentNote("trailerVideoUrl", "trailer video")}
                  </label>
                  <label className="admin-field admin-field-wide">
                    <span>About This Product</span>
                    <textarea
                      placeholder={"Add one point per line\nExample: Published in Sanskrit\nExample: 848 page edition"}
                      value={aboutProduct}
                      onChange={(e) => setAboutProduct(e.target.value)}
                      rows={3}
                    />
                    {renderOwnContentNote("aboutProduct", "About points")}
                  </label>
                </div>
              </section>

              <section id="section-digital" className="product-composer-panel">
                <div className="product-composer-panel-head">
                  <div>
                    {productType === "bundle" ? (
                      <>
                        <h4>Digital Access</h4>
                        <p>
                          How customers get the digital items of this combo. Each item&apos;s own reader link is used; set
                          here only whether access is on this website or given by your team on another website.
                        </p>
                      </>
                    ) : (
                      <>
                        <h4>Digital Content &amp; Kindle Settings</h4>
                        <p>Configure Web Reader links, Amazon Kindle redemption URLs, and access instructions for digital buyers.</p>
                      </>
                    )}
                  </div>
                </div>
                <div className="product-composer-panel-body">
                  {/* A product with formats gets digital / physical from each format's Type. */}
                  {hasSingleFormats ? (
                    <p className="pf-empty-note" style={{ margin: "0 0 12px" }}>
                      {hasDigitalSingleFormat
                        ? "These settings are used by this product's Digital formats. Physical formats are shipped and never give online access."
                        : "This product's formats are all physical or linked products, so these settings are not used."}
                    </p>
                  ) : null}
                  {hasAnyFormats ? null : (
                    <label className="admin-digital-toggle-label">
                      <input
                        type="checkbox"
                        checked={isDigital}
                        onChange={(e) => setIsDigital(e.target.checked)}
                      />
                      <span>
                        {productType === "bundle"
                          ? <><Laptop size={14} className="ui-inline-icon" aria-hidden="true" />Everything in this combo is digital (nothing is shipped)</>
                          : <><Laptop size={14} className="ui-inline-icon" aria-hidden="true" />Digital / Online Product (E-book, Flipbook, Course, Kindle)</>}
                      </span>
                    </label>
                  )}

                  {isLikelyDigital && productType !== "bundle" && !hasSingleFormats && (
                    <div
                      className="admin-digital-hint"
                      style={{
                        margin: "-4px 0 14px",
                        padding: "8px 12px",
                        borderRadius: "8px",
                        backgroundColor: "#fffbeb",
                        border: "1px solid #fde68a",
                        color: "#b45309",
                        fontSize: "12.5px",
                        lineHeight: "1.4"
                      }}
                    >
                      {"This looks like a digital product but 'Is Digital' is not ticked. Stock and delivery rules will treat it as a physical book."}
                    </div>
                  )}

                  {(productType === "bundle" || (hasSingleFormats ? hasDigitalSingleFormat : isDigital)) && (
                    <div
                      className="admin-digital-delivery-group"
                      style={{
                        margin: "12px 0 16px",
                        padding: "14px 16px",
                        borderRadius: "8px",
                        backgroundColor: "#f8fafc",
                        border: "1px solid #e2e8f0"
                      }}
                    >
                      <label style={{ display: "block", fontWeight: 600, fontSize: "13.5px", marginBottom: "8px", color: "#1e293b" }}>
                        Where do customers access this?
                      </label>
                      <div style={{ display: "flex", gap: "20px", alignItems: "center", marginBottom: digitalDelivery === "external" ? "12px" : "0" }}>
                        <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", cursor: "pointer", fontSize: "13.5px", fontWeight: 500 }}>
                          <input
                            type="radio"
                            name="digitalDelivery"
                            value="onsite"
                            checked={digitalDelivery === "onsite"}
                            onChange={() => {
                              setDigitalDelivery("onsite");
                              if (externalLinkError) setExternalLinkError("");
                            }}
                          />
                          <span>On this website</span>
                        </label>
                        <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", cursor: "pointer", fontSize: "13.5px", fontWeight: 500 }}>
                          <input
                            type="radio"
                            name="digitalDelivery"
                            value="external"
                            checked={digitalDelivery === "external"}
                            onChange={() => {
                              setDigitalDelivery("external");
                            }}
                          />
                          <span>On another website</span>
                        </label>
                      </div>

                      {digitalDelivery === "external" && (
                        <div style={{ marginTop: "12px", display: "flex", flexDirection: "column", gap: "10px" }}>
                          <div className="admin-field-grid">
                            <label className="admin-field admin-field-wide">
                              <span>Access link (https://...) <strong style={{ color: "#dc2626" }}>*</strong></span>
                              <input
                                placeholder="https://..."
                                value={externalAccessLink}
                                onChange={(e) => {
                                  setExternalAccessLink(e.target.value);
                                  if (externalLinkError) setExternalLinkError("");
                                }}
                              />
                            </label>
                            <label className="admin-field">
                              <span>Button label (optional, default: View)</span>
                              <input
                                placeholder="View"
                                value={externalAccessLabel}
                                onChange={(e) => setExternalAccessLabel(e.target.value)}
                              />
                            </label>
                          </div>
                          <label style={{ display: "inline-flex", alignItems: "flex-start", gap: "8px", cursor: "pointer", fontSize: "13.5px", fontWeight: 500, marginTop: "4px" }}>
                            <input
                              type="checkbox"
                              checked={externalAccessManual}
                              onChange={(e) => setExternalAccessManual(e.target.checked)}
                              style={{ marginTop: "2px" }}
                            />
                            <div>
                              <span>Our team gives access manually</span>
                              <p style={{ margin: "2px 0 0", fontSize: "12px", color: "var(--admin-muted, #64748b)", fontWeight: "normal", lineHeight: "1.4" }}>
                                Customers will not see the link straight away. The order stays Pending until an admin clicks Grant access on the order. Gift purchases are not allowed for this product.
                              </p>
                            </div>
                          </label>
                          {externalAccessManual && (
                            <label className="admin-field">
                              <span>Sanskrit From Home course ID (optional)</span>
                              <input
                                inputMode="numeric"
                                placeholder="e.g. 12511"
                                value={edmingleBundleId}
                                onChange={(e) => setEdmingleBundleId(e.target.value.replace(/[^\d]/g, "").slice(0, 12))}
                              />
                              <small className="pf-hint">
                                The course on sanskritfromhome.org that this product opens. When it is set (and automatic access is switched on), buyers are enrolled there as soon as they pay and the order completes by itself. If that fails, the order waits for Grant access as usual.
                              </small>
                            </label>
                          )}
                          <p style={{ margin: "2px 0 0", fontSize: "12.5px", color: "var(--admin-muted, #64748b)", lineHeight: "1.4" }}>
                            {externalAccessManual ? (
                              "Customers see this link only after an admin grants access, in My Digital Library."
                            ) : (
                              <>
                                Customers see this link only after they pay, in My Digital Library. They will not see &apos;instant access&apos; messages for this product.
                              </>
                            )}
                          </p>
                          {externalLinkError && (
                            <div style={{ color: "#dc2626", fontSize: "12.5px", fontWeight: 500, marginTop: "2px" }}>
                              {externalLinkError}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {(hasSingleFormats ? hasDigitalSingleFormat : isDigital) && productType !== "bundle" && (
                    <div className="admin-digital-fields-box">
                      <div className="admin-field admin-field-wide">
                        <span>Digital Format Type</span>
                        <div className="admin-category-manager">
                          <div className="admin-category-select-row">
                            <select
                              value={digitalType}
                              onChange={(e) => setDigitalType(e.target.value)}
                              className="admin-category-select-dropdown"
                            >
                              {displayedDigitalTypeOptions.map((option) => {
                                const isBuiltIn = BUILT_IN_DIGITAL_FORMAT_TYPES.some(
                                  (b) => b.toLowerCase() === option.toLowerCase()
                                );
                                return (
                                  <option key={option} value={option}>
                                    {getDigitalFormatTypeLabel(option)}{isBuiltIn ? " (built-in)" : ""}
                                  </option>
                                );
                              })}
                            </select>
                            {BUILT_IN_DIGITAL_FORMAT_TYPES.some(
                              (b) => b.toLowerCase() === (digitalType || "Web Version").toLowerCase()
                            ) ? (
                              <span
                                className="admin-category-locked-badge"
                                style={{
                                  fontSize: "12px",
                                  color: "var(--site-text-soft, #64748b)",
                                  display: "inline-flex",
                                  alignItems: "center",
                                  padding: "6px 10px",
                                  background: "var(--site-surface-2, #f1f5f9)",
                                  borderRadius: "6px",
                                  fontWeight: 500
                                }}
                              >
                                <Lock size={12} className="ui-inline-icon" aria-hidden="true" />Built-in
                              </span>
                            ) : (
                              <button
                                type="button"
                                className="admin-category-inline-edit"
                                onClick={() => handleStartDigitalTypeEdit(digitalType || "E-Book")}
                              >
                                Edit Selected
                              </button>
                            )}
                          </div>
                          <div className="admin-category-compact-meta">
                            <small>
                              {digitalFormatTypeOptions.length} format types available. Selected: <strong>{getDigitalFormatTypeLabel(digitalType || "Web Version")}</strong>
                            </small>
                          </div>

                          <div className="admin-category-manager-actions">
                            <div className="theme-form-row">
                              <input
                                placeholder="e.g. Audio Book"
                                maxLength={40}
                                value={newDigitalType}
                                onChange={(e) => {
                                  setNewDigitalType(e.target.value);
                                  setDigitalTypeMessage("");
                                }}
                              />
                              <button type="button" onClick={handleAddDigitalType}>
                                {editingDigitalTypeName ? "Save" : "Add"}
                              </button>
                              {editingDigitalTypeName ? (
                                <>
                                  <button type="button" onClick={handleCancelDigitalTypeEdit}>
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    className="admin-category-delete-btn"
                                    onClick={handleDeleteDigitalType}
                                    title={`Delete "${editingDigitalTypeName}" format type`}
                                  >
                                    <Trash2 size={13} className="ui-inline-icon" aria-hidden="true" />Delete
                                  </button>
                                </>
                              ) : null}
                            </div>
                            <small className="admin-category-helper">
                              {editingDigitalTypeName
                                ? `Editing "${editingDigitalTypeName}". Saving will rename it everywhere it is used.`
                                : "Need a new digital format? Add it here and select it immediately."}
                            </small>
                            {digitalTypeMessage ? (
                              <small
                                className={`admin-category-feedback${
                                  digitalTypeMessage.includes("successfully") ? " success" : " error"
                                }`}
                              >
                                {digitalTypeMessage}
                              </small>
                            ) : null}
                          </div>
                        </div>
                      </div>

                      {!(productType !== "bundle" && digitalDelivery === "external") && (
                        <div className="admin-field-grid">
                          <label className="admin-field">
                            <span>Kindle ASIN / Redeem Code</span>
                            <input
                              placeholder="e.g. B08XXXXXX or REDEEM-CODE-123"
                              value={kindleAsin}
                              onChange={(e) => setKindleAsin(e.target.value)}
                            />
                          </label>
                        </div>
                      )}

                      {!(productType !== "bundle" && digitalDelivery === "external") && (
                        <>
                          <label className="admin-field admin-field-wide">
                            <span>Web Reader Access URL</span>
                            <input
                              placeholder="https://... (Direct link to Web Reader or Flipbook viewer)"
                              value={webReaderLink}
                              onChange={(e) => setWebReaderLink(e.target.value)}
                            />
                          </label>

                          <label className="admin-field admin-field-wide">
                            <span>Amazon Kindle Store / Redeem URL</span>
                            <input
                              placeholder="https://www.amazon.in/dp/... (Direct link to Amazon Kindle edition)"
                              value={kindleLink}
                              onChange={(e) => setKindleLink(e.target.value)}
                            />
                          </label>
                        </>
                      )}

                      <label className="admin-field admin-field-wide">
                        <span>Customer Access Instructions</span>
                        <textarea
                          placeholder="e.g. Access your Web Reader anytime from My Orders page. To read on Kindle, click 'Open on Kindle' or send the EPUB/PDF to your Amazon Send-to-Kindle email address."
                          value={digitalInstructions}
                          onChange={(e) => setDigitalInstructions(e.target.value)}
                          rows={3}
                        />
                      </label>
                    </div>
                  )}

                  {productType !== "bundle" && (
                    <div className="admin-course-link-box">
                      <label className="admin-field admin-field-wide">
                        <span style={{ fontWeight: 600 }}><GraduationCap size={15} className="ui-inline-icon" aria-hidden="true" />SFH Sanskrit Platform Course Link</span>
                        <input
                          placeholder="https://…"
                          value={courseLink}
                          onChange={(e) => setCourseLink(e.target.value)}
                        />
                        <small className="pf-hint">
                          Direct link to the course on the SFH platform; shows a View Course button on the product page.
                        </small>
                      </label>
                    </div>
                  )}
                  </div>
                
              </section>

              {/* Format products are priced in the Formats box; this section is not used for them. */}
              {hasBundleFormats ? null : (
              <section id="section-pricing" className="product-composer-panel">
                <div className="product-composer-panel-head">
                  <div>
                    <h4>Pricing</h4>
                    <p>Control domestic pricing, fallback international pricing, country overrides, and market-based pricing.</p>
                  </div>
                </div>
                <div className="form-grid">
                  <label className="admin-field">
                    <span>International Price</span>
                    <input
                      type="number"
                      min="0"
                      placeholder="Used for all countries except India"
                      value={internationalPrice}
                      onChange={(e) => setInternationalPrice(e.target.value)}
                    />
                  </label>
                  <div className="admin-field admin-field-wide">
                    <span>Country Specific International Prices</span>
                    <div className="admin-bundle-builder">
                      <div className="admin-bundle-builder-head">
                        <strong>Override the international price for selected countries</strong>
                        <button type="button" onClick={addInternationalCountryPrice}>
                          Add Country Price
                        </button>
                      </div>
                      <div className="admin-bundle-builder-list">
                        {internationalCountryPrices.length === 0 ? (
                          <p className="pf-empty-note">No country overrides yet.</p>
                        ) : null}
                        {internationalCountryPrices.map((item, index) => (
                          <div key={`intl-country-price-${index}`} className="admin-bundle-builder-row">
                            <select
                              value={item.country}
                              onChange={(e) => updateInternationalCountryPrice(index, "country", e.target.value)}
                            >
                              <option value="">Select country</option>
                              {COUNTRY_OPTIONS.filter((country) => country !== "India").map((country) => (
                                <option key={country} value={country}>
                                  {country}
                                </option>
                              ))}
                            </select>
                            <input
                              type="number"
                              min="0"
                              placeholder="Price"
                              value={item.price}
                              onChange={(e) => updateInternationalCountryPrice(index, "price", e.target.value)}
                            />
                            <button type="button" className="danger" onClick={() => removeInternationalCountryPrice(index)}>
                              Remove
                            </button>
                          </div>
                        ))}
                      </div>
                      <div className="admin-bundle-preview">
                        <span>How it works</span>
                        <p>India uses the base price. Matching countries use their own override. All other countries use the fallback international price.</p>
                      </div>
                    </div>
                  </div>
                  <div className="admin-field admin-field-wide">
                    <span>Market Pricing</span>
                    <div className="admin-bundle-builder">
                      <div className="admin-bundle-builder-head">
                        <strong>Set reusable region pricing like North America, Europe, or GCC</strong>
                        <button type="button" onClick={addMarketPrice}>
                          Add Market Price
                        </button>
                      </div>
                      <div className="admin-bundle-builder-list">
                        {marketPrices.length === 0 ? (
                          <p className="pf-empty-note">No market prices yet.</p>
                        ) : null}
                        {marketPrices.map((item, index) => (
                          <div key={`market-price-${index}`} className="admin-bundle-builder-row admin-bundle-builder-row-wrap pf-market-row">
                            <select
                              value={item.market}
                              onChange={(e) => updateMarketPrice(index, "market", e.target.value)}
                            >
                              <option value="">Select pricing market</option>
                              {pricingMarkets.map((market) => (
                                <option key={market.name} value={market.name}>
                                  {market.name}
                                </option>
                              ))}
                            </select>
                            <input
                              type="number"
                              min="0"
                              placeholder="Regular price"
                              value={item.regularPrice}
                              onChange={(e) => updateMarketPrice(index, "regularPrice", e.target.value)}
                            />
                            <input
                              type="number"
                              min="0"
                              placeholder="Sale price (optional)"
                              value={item.salePrice}
                              onChange={(e) => updateMarketPrice(index, "salePrice", e.target.value)}
                            />
                            <input
                              type="date"
                              value={item.startDate}
                              onChange={(e) => updateMarketPrice(index, "startDate", e.target.value)}
                            />
                            <input
                              type="date"
                              value={item.endDate}
                              onChange={(e) => updateMarketPrice(index, "endDate", e.target.value)}
                            />
                            <button type="button" className="danger" onClick={() => removeMarketPrice(index)}>
                              Remove
                            </button>
                          </div>
                        ))}
                      </div>
                      <div className="admin-bundle-preview">
                        <span>Market priority</span>
                        <p>India base price wins first, then country override, then matched market price, then fallback international price.</p>
                      </div>
                    </div>
                  </div>
                </div>
                
              </section>
              )}

              <section id="section-related" className="product-composer-panel">
                <div className="product-composer-panel-head">
                  <div>
                    <h4>Relationships</h4>
                    <p>Build bundles and curate cross-links that help product discovery.</p>
                  </div>
                </div>
                <div className="form-grid">
                  {productType === "bundle" ? (
                    <div className="admin-field admin-field-wide">
                            <label className="admin-digital-toggle-label" style={{ marginBottom: "4px" }}>
                              <input
                                type="checkbox"
                                checked={skipOwnershipRules}
                                onChange={(e) => setSkipOwnershipRules(e.target.checked)}
                              />
                              <span>{"Allow customers to buy this again (skip the 'already owned' checks and price reduction)"}</span>
                            </label>
                            <p style={{ margin: "0 0 16px 26px", fontSize: "12px", color: "var(--admin-muted)" }}>
                              Use this for combos where customers choose a format, such as USB or books. Normal combos should keep this off.
                            </p>

                      <span>Bundle Products</span>
                      <div className="admin-bundle-builder">
                        <div className="admin-bundle-builder-head">
                          <div>
                            <strong>Build your bundle with catalog products or custom items</strong>
                            <p style={{ margin: "2px 0 0", fontSize: "12px", color: "var(--admin-muted)" }}>
                              Add existing products from store or create custom items directly inside this bundle.
                            </p>
                          </div>
                          <button type="button" onClick={addBundleItem}>
                            ＋ Add Bundle Item
                          </button>
                        </div>

                        <div className="pf-formats-box">
                          <div className="pf-formats-head">
                            <div>
                              <strong>Formats (optional)</strong>
                              <p>
                                Sell this combo in formats such as USB or Web Version. Add the formats here, then tick
                                which items each format includes. Customers pick one format and see only its items and price.
                              </p>
                            </div>
                            {bundleFormats.length < 8 ? (
                              <button type="button" onClick={addBundleFormat}>＋ Add format</button>
                            ) : null}
                          </div>
                          {bundleFormats.some((format) => format.isCurrentVersion) ? (
                            <p className="pf-hint pf-hint-current">
                              <strong>Customers can buy only the formats listed here.</strong> So the combo as it is
                              now (all its items) was added as the first format: rename it, set its price, or remove it
                              if it should no longer be sold. Then tick the items of each new format below.
                            </p>
                          ) : null}
                          {bundleFormats.length > 0 ? (
                            <div className="pf-formats-table">
                              <div className="pf-formats-row pf-formats-row--head">
                                <span>Format name</span>
                                <span>Type</span>
                                <span>Items total</span>
                                <span>Price (optional)</span>
                                <span>Stock</span>
                                <span />
                              </div>
                              {bundleFormats.map((format) => {
                                const total = bundleFormatTotals[format.rowKey] || 0;
                                return (
                                  <div key={format.rowKey} className="pf-formats-row">
                                    <input
                                      type="text"
                                      maxLength={40}
                                      placeholder="e.g. USB"
                                      value={format.label}
                                      onChange={(e) => updateBundleFormat(format.rowKey, "label", e.target.value)}
                                      aria-label="Format name"
                                    />
                                    <select
                                      value={format.type || ""}
                                      onChange={(e) => updateBundleFormat(format.rowKey, "type", e.target.value)}
                                      aria-label="Format type"
                                    >
                                      <option value="" disabled>Choose…</option>
                                      <option value="physical">Physical</option>
                                      <option value="digital">Digital</option>
                                    </select>
                                    <span className="pf-formats-total">Rs {total}</span>
                                    <input
                                      type="number"
                                      min="0"
                                      placeholder={`Auto: ${total}`}
                                      value={format.price}
                                      onChange={(e) => updateBundleFormat(format.rowKey, "price", e.target.value)}
                                      aria-label="Format price"
                                    />
                                    {format.type === "digital" ? (
                                      <span className="pf-formats-total" title="Digital formats never run out">Unlimited</span>
                                    ) : (
                                      <input
                                        type="number"
                                        min="0"
                                        placeholder="e.g. 10"
                                        value={format.stock}
                                        onChange={(e) => updateBundleFormat(format.rowKey, "stock", e.target.value)}
                                        aria-label="Format stock"
                                      />
                                    )}
                                    <button type="button" className="danger" onClick={() => removeBundleFormat(format.rowKey)}>
                                      Remove
                                    </button>
                                    <label className="pf-formats-intl">
                                      <span>International price (₹, for customers outside India; blank = India price)</span>
                                      <input
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        placeholder="e.g. 7885"
                                        value={format.internationalPrice ?? ""}
                                        onChange={(e) => updateBundleFormat(format.rowKey, "internationalPrice", e.target.value)}
                                        aria-label={`${format.label || "Format"} international price`}
                                      />
                                    </label>
                                    {format.type === "physical" ? (
                                      <div className="pf-formats-pack">
                                        <span className="pf-formats-pack-title"><Package size={14} className="ui-inline-icon" aria-hidden="true" />{format.label || "This format"} package (for delivery charges)</span>
                                        {[
                                          ["weight", "Weight (g)", "e.g. 250"],
                                          ["length", "Length (cm)", "e.g. 20"],
                                          ["width", "Width (cm)", "e.g. 15"],
                                          ["height", "Height (cm)", "e.g. 5"]
                                        ].map(([field, text, hint]) => (
                                          <label key={field} className="pf-formats-pack-field">
                                            <span>{text}</span>
                                            <input
                                              type="number"
                                              min="0"
                                              placeholder={hint}
                                              value={format[field]}
                                              onChange={(e) => updateBundleFormat(format.rowKey, field, e.target.value)}
                                            />
                                          </label>
                                        ))}
                                      </div>
                                    ) : null}
                                  </div>
                                );
                              })}
                              <p className="pf-hint">
                                Type: <strong>Physical</strong> (USB, CD, printed set) is delivered to the customer&apos;s
                                address and never gives online access; <strong>Digital</strong> gives the web/reader access.
                                Leave Price empty to use the items total. Stock is how many sets of a physical format you can sell;
                                the package size of a physical format (the box it ships in) sets its delivery charge.
                              </p>
                            </div>
                          ) : null}
                          {formatNoteLabels.length > 0 ? (
                            <div className="pf-format-notes">
                              <strong>One-line description for each format (optional)</strong>
                              <p className="pf-hint">
                                Shown under &quot;Choose format&quot; when a customer picks that format. Leave blank to use
                                the automatic line (for example Flipbook: &quot;A digital book with real page-turns, read
                                online from your Digital Library.&quot;). Up to 140 characters.
                              </p>
                              {formatNoteLabels.map((label) => (
                                <label key={label} className="pf-format-note-row">
                                  <span>{label}</span>
                                  <input
                                    type="text"
                                    maxLength={140}
                                    placeholder="Automatic line"
                                    value={formatNotes[label.toLowerCase()] || ""}
                                    onChange={(e) =>
                                      setFormatNotes((current) => ({ ...current, [label.toLowerCase()]: e.target.value }))
                                    }
                                  />
                                </label>
                              ))}
                            </div>
                          ) : null}
                        </div>

                        <div className="admin-bundle-builder-list">
                          {bundleItems.map((item, index) => (
                            <div key={`bundle-item-${index}`} className="bundle-builder-card">
                              <div className="bundle-builder-type-bar">
                                <div className="bundle-type-tabs">
                                  <button
                                    type="button"
                                    className={`bundle-type-tab ${item.itemType !== "custom" ? "active" : ""}`}
                                    onClick={() => updateBundleItem(index, "itemType", "existing")}
                                  >
                                    <Package size={14} className="ui-inline-icon" aria-hidden="true" />Store Catalog Product
                                  </button>
                                  <button
                                    type="button"
                                    className={`bundle-type-tab ${item.itemType === "custom" ? "active" : ""}`}
                                    onClick={() => updateBundleItem(index, "itemType", "custom")}
                                  >
                                    <PenLine size={14} className="ui-inline-icon" aria-hidden="true" />Create Custom Item
                                  </button>
                                </div>
                                <button type="button" className="danger bundle-remove-btn" onClick={() => removeBundleItem(index)}>
                                  <X size={13} className="ui-inline-icon" aria-hidden="true" />Remove
                                </button>
                              </div>

                              {bundleFormats.length > 0 ? (
                                <div className="pf-item-formats" role="group" aria-label="Formats this item is in">
                                  <span>In formats:</span>
                                  {bundleFormats.map((format) => (
                                    <label key={format.rowKey} className="pf-item-format-check">
                                      <input
                                        type="checkbox"
                                        checked={Array.isArray(item.formats) && item.formats.includes(format.rowKey)}
                                        onChange={(e) => toggleBundleItemFormat(index, format.rowKey, e.target.checked)}
                                      />
                                      {String(format.label || "").trim() || "(unnamed)"}
                                    </label>
                                  ))}
                                </div>
                              ) : null}

                              {item.itemType === "custom" ? (
                                <div className="custom-bundle-fields">
                                  <div className="custom-bundle-grid">
                                    <label className="custom-field">
                                      <span>Item Title *</span>
                                      <input
                                        type="text"
                                        placeholder="e.g. Bhagavad Gita Audio Guide"
                                        value={item.name || ""}
                                        onChange={(e) => updateBundleItem(index, "name", e.target.value)}
                                      />
                                    </label>
                                    <label className="custom-field">
                                      <span>Item Value (Rs)</span>
                                      <input
                                        type="number"
                                        min="0"
                                        placeholder="e.g. 299"
                                        value={item.price || ""}
                                        onChange={(e) => updateBundleItem(index, "price", e.target.value)}
                                      />
                                    </label>
                                    <label className="custom-field custom-field-sm">
                                      <span>Quantity</span>
                                      <input
                                        type="number"
                                        min="1"
                                        value={item.quantity || "1"}
                                        onChange={(e) => updateBundleItem(index, "quantity", e.target.value)}
                                      />
                                    </label>
                                  </div>

                                  <div className="custom-bundle-grid">
                                    <label className="custom-field">
                                      <span>Thumbnail Image URL (optional)</span>
                                      <input
                                        type="text"
                                        placeholder="https://example.com/item.jpg"
                                        value={item.image || ""}
                                        onChange={(e) => updateBundleItem(index, "image", e.target.value)}
                                      />
                                    </label>
                                    <label className="custom-field">
                                      <span>Short Description</span>
                                      <input
                                        type="text"
                                        placeholder="Brief details about what is included"
                                        value={item.description || ""}
                                        onChange={(e) => updateBundleItem(index, "description", e.target.value)}
                                      />
                                    </label>
                                  </div>

                                  <div className="custom-bundle-digital-row">
                                    <label className="checkbox-label">
                                      <input
                                        type="checkbox"
                                        checked={item.isDigital === true}
                                        onChange={(e) => updateBundleItem(index, "isDigital", e.target.checked)}
                                      />
                                      <span>Is Digital Item (Web Reader / Downloadable)</span>
                                    </label>
                                    {renderCustomBundleItemFields(item, index)}
                                  </div>
                                </div>
                              ) : (
                                <div className="admin-bundle-builder-row">
                                  <SearchableProductSelect
                                    products={bundleItemProducts}
                                    value={item.productId}
                                    onChange={(val) => updateBundleItem(index, "productId", val)}
                                    placeholder="Search & select bundle product..."
                                  />
                                  <input
                                    type="number"
                                    min="1"
                                    value={item.quantity}
                                    onChange={(e) => updateBundleItem(index, "quantity", e.target.value)}
                                    placeholder="Qty"
                                  />
                                </div>
                              )}
                            </div>
                          ))}
                        </div>

                        <div className="admin-bundle-preview">
                          <span>Bundle preview</span>
                          {selectedBundleProducts.length > 0 ? (
                            <>
                              <ul>
                                {selectedBundleProducts.map((product) => (
                                  <li key={`${product._id}-${product.quantity}`}>
                                    {product.name} x {product.quantity}
                                  </li>
                                ))}
                              </ul>
                              {hasBundleFormats ? (
                                <p>
                                  <strong>Formats:</strong>{" "}
                                  {bundleFormats
                                    .map((format) => {
                                      const label = String(format.label || "").trim() || "(unnamed)";
                                      const manual = String(format.price ?? "").trim();
                                      return `${label} Rs ${manual !== "" ? Number(manual) : bundleFormatTotals[format.rowKey] || 0}`;
                                    })
                                    .join(" · ")}
                                </p>
                              ) : (
                                <p><strong>Calculated bundle price:</strong> Rs {calculatedBundlePrice}</p>
                              )}
                            </>
                          ) : (
                            <p>No products selected for this bundle yet.</p>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : null}
                  {productType === "single" && (editingProduct?.optionParent || editingProduct?.bundleFormatKey) ? (
                    <div className="admin-field admin-field-wide">
                      <span>Formats</span>
                      <p className="pf-hint">
                        This product is one of the types of{" "}
                        <strong>
                          {products.find((p) => String(p._id) === String(editingProduct.optionParent?._id || editingProduct.optionParent))?.name ||
                            "another product"}
                        </strong>
                        . Its types are managed in that main product.
                      </p>
                    </div>
                  ) : productType === "single" ? (
                    <div className="admin-field admin-field-wide">
                      <span>Formats (optional)</span>
                      <div className="pf-formats-box pf-single-formats">
                        <div className="pf-formats-head">
                          <div>
                            <strong>Types this product comes in (Paper, Pendrive, Web Version, Audio Book...)</strong>
                            <p>
                              Customers see one product and choose a type. Add only the types this product has. Each type
                              fills in its HSN/SAC and GST and asks only for what it needs. You can also{" "}
                              <strong>link a product you already have</strong>: it keeps its own orders and stock, and is
                              hidden from the shop while it is linked here.
                            </p>
                          </div>
                          <button type="button" className="secondary" onClick={() => setShowProductTypes((v) => !v)}>
                            {showProductTypes ? "Hide product types" : "Manage product types"}
                          </button>
                        </div>

                        {showProductTypes ? (
                          <ProductTypesManager
                            types={productTypes}
                            onSave={saveProductTypes}
                            onClose={() => setShowProductTypes(false)}
                          />
                        ) : null}

                        {singleFormats.length < 8 ? (
                          <div className="pf-single-formats-add pf-type-picker">
                            {productTypes
                              .filter((t) => !singleFormats.some((row) => row.typeKey === t.key))
                              .map((t) => (
                                <button key={t.key} type="button" onClick={() => addSingleFormat("new", t)}>
                                  ＋ {t.label}
                                </button>
                              ))}
                            <button type="button" className="secondary" onClick={() => addSingleFormat("new")}>＋ Other format</button>
                            <button type="button" className="secondary" onClick={() => addSingleFormat("linked")}>
                              <Link2 size={14} className="ui-inline-icon" aria-hidden="true" />Link existing product
                            </button>
                          </div>
                        ) : null}

                        {singleFormats.some((row) => row.isCurrentVersion) ? (
                          <p className="pf-hint pf-hint-current">
                            <strong>Customers can buy only the formats listed here.</strong> So the product as it
                            is now was added as the first format (pre-filled with its type, price and stock): rename
                            or change it if needed, or remove it if it should no longer be sold.
                          </p>
                        ) : null}
                        {/* Suggestions for each type's Language field (any language can be typed) */}
                        <datalist id="dsg-format-languages">
                          {["English", "Sanskrit", "Kannada", "Tamil", "Telugu", "Malayalam", "Hindi", "Marathi", "Gujarati", "Bengali", "Odia"].map((lang) => (
                            <option key={lang} value={lang} />
                          ))}
                        </datalist>
                        {singleFormats.length > 0 ? (
                          <div className="pf-single-formats-list">
                            {singleFormats.map((row, index) => {
                              const linkedProduct = row.kind === "linked" ? singleFormatProduct(row) : null;
                              return (
                                <div key={row.rowKey} className="pf-single-format-card">
                                  <div className="pf-single-format-top">
                                    <span className={`pf-single-format-kind ${row.kind}`}>
                                      {row.kind === "linked"
                                        ? "Linked product"
                                        : `${row.isCurrentVersion ? "This product as it is now · " : ""}${
                                            productTypeOf(row)
                                              ? `${productTypeOf(row).label} · ${
                                                  rowKindOf(row) === "kindle" ? "sold on Amazon" : rowKindOf(row) === "digital" ? "digital" : "shipped"
                                                }`
                                              : "Other format"
                                          }`}
                                    </span>
                                    <div className="pf-single-format-tools">
                                      <button
                                        type="button"
                                        className="secondary icon"
                                        onClick={() => moveSingleFormat(row.rowKey, -1)}
                                        disabled={index === 0}
                                        aria-label="Move up"
                                        title="Move up"
                                      >
                                        <ChevronUp size={15} aria-hidden="true" />
                                      </button>
                                      <button
                                        type="button"
                                        className="secondary icon"
                                        onClick={() => moveSingleFormat(row.rowKey, 1)}
                                        disabled={index === singleFormats.length - 1}
                                        aria-label="Move down"
                                        title="Move down"
                                      >
                                        <ChevronDown size={15} aria-hidden="true" />
                                      </button>
                                      <button type="button" className="danger" onClick={() => removeSingleFormat(row.rowKey)}>
                                        Remove
                                      </button>
                                    </div>
                                  </div>

                                  {row.kind === "linked" ? (
                                    <div className="pf-single-format-grid linked">
                                      <label className="pf-formats-pack-field">
                                        <span>Format name</span>
                                        <input
                                          type="text"
                                          maxLength={40}
                                          placeholder="Filled from the product's category"
                                          value={row.label}
                                          onChange={(e) => updateSingleFormat(row.rowKey, "label", e.target.value)}
                                        />
                                      </label>
                                      <label className="pf-formats-pack-field">
                                        <span>Language (optional)</span>
                                        <input
                                          type="text"
                                          maxLength={30}
                                          list="dsg-format-languages"
                                          placeholder="e.g. Kannada"
                                          value={row.language || ""}
                                          onChange={(e) => updateSingleFormat(row.rowKey, "language", e.target.value)}
                                        />
                                      </label>
                                      <div className="pf-formats-pack-field">
                                        <span>Existing product</span>
                                        <SearchableProductSelect
                                          products={linkableFormatProducts}
                                          value={row.productId}
                                          onChange={(val) => pickLinkedFormatProduct(row.rowKey, val)}
                                          placeholder="Search & select the product to link..."
                                        />
                                      </div>
                                      {linkedProduct ? (
                                        <p className="pf-hint pf-single-format-linked-info">
                                          Rs {Number(linkedProduct.price || 0)} ·{" "}
                                          {linkedProduct.isDigital === true
                                            ? "Digital"
                                            : `Physical · stock ${Number(linkedProduct.stock || 0)}`}{" "}
                                          · price, stock and tax come from that product
                                        </p>
                                      ) : null}
                                    </div>
                                  ) : (
                                    <>
                                      <div className="pf-single-format-grid">
                                        <label className="pf-formats-pack-field">
                                          <span>Format name</span>
                                          <input
                                            type="text"
                                            maxLength={40}
                                            placeholder="e.g. Print"
                                            value={row.label}
                                            onChange={(e) => updateSingleFormat(row.rowKey, "label", e.target.value)}
                                          />
                                        </label>
                                        <label className="pf-formats-pack-field">
                                          <span>Language (optional)</span>
                                          <input
                                            type="text"
                                            maxLength={30}
                                            list="dsg-format-languages"
                                            placeholder="e.g. Kannada"
                                            value={row.language || ""}
                                            onChange={(e) => updateSingleFormat(row.rowKey, "language", e.target.value)}
                                          />
                                        </label>
                                        {productTypeOf(row) ? null : (
                                          <label className="pf-formats-pack-field">
                                            <span>Type</span>
                                            <select
                                              value={row.type || ""}
                                              onChange={(e) => updateSingleFormat(row.rowKey, "type", e.target.value)}
                                            >
                                              <option value="" disabled>Choose…</option>
                                              <option value="physical">Physical</option>
                                              <option value="digital">Digital</option>
                                            </select>
                                          </label>
                                        )}
                                        <label className="pf-formats-pack-field pf-format-category-field">
                                          <span>Category</span>
                                          <select
                                            value={row.category || ""}
                                            title={row.category || `Same as product (${category || "General"})`}
                                            onChange={(e) => updateSingleFormat(row.rowKey, "category", e.target.value)}
                                          >
                                            <option value="">Same as product ({category || "General"})</option>
                                            {row.category && !categoryOptions.includes(row.category) ? (
                                              <option value={row.category}>{row.category}</option>
                                            ) : null}
                                            {categoryOptions
                                              .filter((option) => option !== category)
                                              .map((option) => (
                                                <option key={option} value={option}>
                                                  {option}
                                                </option>
                                              ))}
                                          </select>
                                        </label>
                                        <label className="pf-formats-pack-field">
                                          <span>Price (Rs)</span>
                                          <input
                                            type="number"
                                            min="0"
                                            placeholder="e.g. 499"
                                            value={row.price}
                                            onChange={(e) => updateSingleFormat(row.rowKey, "price", e.target.value)}
                                          />
                                        </label>
                                        <label className="pf-formats-pack-field">
                                          <span>M.R.P. (optional)</span>
                                          <input
                                            type="number"
                                            min="0"
                                            placeholder="e.g. 550"
                                            value={row.mrp}
                                            onChange={(e) => updateSingleFormat(row.rowKey, "mrp", e.target.value)}
                                          />
                                        </label>
                                        {row.type === "digital" ? (
                                          <div className="pf-formats-pack-field">
                                            <span>Stock</span>
                                            <span className="pf-formats-total" title="Digital formats never run out">Unlimited</span>
                                          </div>
                                        ) : (
                                          <label className="pf-formats-pack-field">
                                            <span>Stock</span>
                                            <input
                                              type="number"
                                              min="0"
                                              placeholder="e.g. 25"
                                              value={row.stock}
                                              onChange={(e) => updateSingleFormat(row.rowKey, "stock", e.target.value)}
                                            />
                                          </label>
                                        )}
                                      </div>

                                      {row.type === "physical" ? (
                                        <div className="pf-formats-pack">
                                          <span className="pf-formats-pack-title">
                                            <Package size={14} className="ui-inline-icon" aria-hidden="true" />
                                            {row.label || "This format"} package (for delivery charges)
                                          </span>
                                          {[
                                            ["weight", "Weight (g)", "e.g. 450"],
                                            ["length", "Length (cm)", "e.g. 21"],
                                            ["width", "Width (cm)", "e.g. 14"],
                                            ["height", "Height (cm)", "e.g. 3"]
                                          ].map(([field, text, hint]) => (
                                            <label key={field} className="pf-formats-pack-field">
                                              <span>{text}</span>
                                              <input
                                                type="number"
                                                min="0"
                                                placeholder={hint}
                                                value={row[field]}
                                                onChange={(e) => updateSingleFormat(row.rowKey, field, e.target.value)}
                                              />
                                            </label>
                                          ))}
                                        </div>
                                      ) : null}

                                      {rowKindOf(row) === "kindle" ? (
                                        <div className="pf-formats-pack">
                                          <span className="pf-formats-pack-title">
                                            <Link2 size={14} className="ui-inline-icon" aria-hidden="true" />
                                            Amazon Kindle link (customers buy it on Amazon)
                                          </span>
                                          <label className="pf-formats-pack-field pf-field-wide">
                                            <span>Amazon link</span>
                                            <input
                                              type="url"
                                              placeholder="https://www.amazon.in/dp/..."
                                              value={row.kindleLink}
                                              onChange={(e) => updateSingleFormat(row.rowKey, "kindleLink", e.target.value)}
                                            />
                                          </label>
                                        </div>
                                      ) : row.type === "digital" && !row.typeKey ? (
                                        <p className="pf-hint">
                                          This format uses this product&apos;s Digital Content settings for online access.
                                        </p>
                                      ) : row.type === "digital" ? (
                                        <div className="pf-formats-pack">
                                          <span className="pf-formats-pack-title">
                                            <Laptop size={14} className="ui-inline-icon" aria-hidden="true" />
                                            {row.label || "This format"}: online access
                                          </span>
                                          <label className="pf-formats-pack-field">
                                            <span>Access</span>
                                            <select
                                              value={row.digitalDelivery}
                                              onChange={(e) => updateSingleFormat(row.rowKey, "digitalDelivery", e.target.value)}
                                            >
                                              <option value="onsite">On our site (Digital Library)</option>
                                              <option value="external">On another website</option>
                                            </select>
                                          </label>
                                          {row.digitalDelivery === "external" ? (
                                            <>
                                              <label className="pf-formats-pack-field pf-field-wide">
                                                <span>Link on the other website</span>
                                                <input
                                                  type="url"
                                                  placeholder="https://..."
                                                  value={row.externalAccessLink}
                                                  onChange={(e) => updateSingleFormat(row.rowKey, "externalAccessLink", e.target.value)}
                                                />
                                              </label>
                                              <label className="pf-formats-pack-field">
                                                <span>Button text (optional)</span>
                                                <input
                                                  type="text"
                                                  maxLength={40}
                                                  placeholder="e.g. Open course"
                                                  value={row.externalAccessLabel}
                                                  onChange={(e) => updateSingleFormat(row.rowKey, "externalAccessLabel", e.target.value)}
                                                />
                                              </label>
                                              <label className="pf-formats-pack-field pf-check-field">
                                                <input
                                                  type="checkbox"
                                                  checked={row.externalAccessManual === true}
                                                  onChange={(e) => updateSingleFormat(row.rowKey, "externalAccessManual", e.target.checked)}
                                                />
                                                <span>Our team sets up access by hand (24-48h)</span>
                                              </label>
                                            </>
                                          ) : (
                                            <label className="pf-formats-pack-field pf-field-wide">
                                              <span>Access link (web reader, flipbook or audio file)</span>
                                              <input
                                                type="url"
                                                placeholder="https://... (an .mp3 link plays as audio in the Digital Library)"
                                                value={row.webReaderLink}
                                                onChange={(e) => updateSingleFormat(row.rowKey, "webReaderLink", e.target.value)}
                                              />
                                            </label>
                                          )}
                                        </div>
                                      ) : null}

                                      <div className="pf-formats-pack">
                                        <span className="pf-formats-pack-title">
                                          <Package size={14} className="ui-inline-icon" aria-hidden="true" />
                                          {row.label || "This format"}: picture and overseas price (optional)
                                        </span>
                                        <label className="pf-formats-pack-field pf-field-wide">
                                          <span>Image (blank = the product&apos;s main image)</span>
                                          <input
                                            type="url"
                                            placeholder="https://..."
                                            value={row.image}
                                            onChange={(e) => updateSingleFormat(row.rowKey, "image", e.target.value)}
                                          />
                                        </label>
                                        <label className="pf-formats-pack-field">
                                          <span>International price (Rs, blank = same as India)</span>
                                          <input
                                            type="number"
                                            min="0"
                                            placeholder="e.g. 999"
                                            value={row.internationalPrice}
                                            onChange={(e) => updateSingleFormat(row.rowKey, "internationalPrice", e.target.value)}
                                          />
                                        </label>
                                      </div>

                                      <div className="pf-formats-pack pf-single-format-tax">
                                        <span className="pf-formats-pack-title">
                                          <FileText size={14} className="ui-inline-icon" aria-hidden="true" />
                                          {productTypeOf(row)
                                            ? `Tax: follows ${productTypeOf(row).label}${
                                                productTypeOf(row).hsnSac ? ` (${productTypeOf(row).hsnSac}` : " ("
                                              }${
                                                productTypeOf(row).gstRate !== null && productTypeOf(row).gstRate !== undefined
                                                  ? `${productTypeOf(row).hsnSac ? ", " : ""}${productTypeOf(row).gstRate}%)`
                                                  : productTypeOf(row).hsnSac ? ")" : "automatic)"
                                              }. Change only if this product is different.`
                                            : "Tax for this format (optional)"}
                                        </span>
                                        <label className="pf-formats-pack-field">
                                          <span>HSN/SAC</span>
                                          <input
                                            type="text"
                                            inputMode="numeric"
                                            maxLength={8}
                                            placeholder="Auto"
                                            value={row.hsnSac}
                                            onChange={(e) => updateSingleFormat(row.rowKey, "hsnSac", e.target.value)}
                                          />
                                        </label>
                                        <label className="pf-formats-pack-field">
                                          <span>GST %</span>
                                          <select
                                            value={row.gstRate}
                                            onChange={(e) => updateSingleFormat(row.rowKey, "gstRate", e.target.value)}
                                          >
                                            <option value="">Auto</option>
                                            {[0, 0.25, 3, 5, 12, 18, 28].map((rate) => (
                                              <option key={rate} value={String(rate)}>{rate}%</option>
                                            ))}
                                          </select>
                                        </label>
                                      </div>
                                    </>
                                  )}
                                </div>
                              );
                            })}
                            <p className="pf-hint">
                              The order here is the order customers see. <strong>Physical</strong> formats are delivered
                              and never give online access; <strong>Digital</strong> formats use this product&apos;s Digital
                              Content settings. Tax left on Auto follows the standard rule: printed books 4901 at 0%,
                              digital products 998433 at 18%. This product&apos;s own HSN/SAC and GST are not copied to its formats.
                            </p>
                          </div>
                        ) : null}
                        {formatNoteLabels.length > 0 ? (
                          <div className="pf-format-notes">
                            <strong>One-line description for each format (optional)</strong>
                            <p className="pf-hint">
                              Shown under &quot;Choose format&quot; when a customer picks that format. Leave blank to use
                              the automatic line (for example Flipbook: &quot;A digital book with real page-turns, read
                              online from your Digital Library.&quot;). Up to 140 characters.
                            </p>
                            {formatNoteLabels.map((label) => (
                              <label key={label} className="pf-format-note-row">
                                <span>{label}</span>
                                <input
                                  type="text"
                                  maxLength={140}
                                  placeholder="Automatic line"
                                  value={formatNotes[label.toLowerCase()] || ""}
                                  onChange={(e) =>
                                    setFormatNotes((current) => ({ ...current, [label.toLowerCase()]: e.target.value }))
                                  }
                                />
                              </label>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                  <div className="admin-field admin-field-wide">
                    <span>Related Products</span>
                    <div className="admin-bundle-builder">
                      <div className="admin-bundle-builder-head">
                        <strong>Choose products to show in the Related Products section</strong>
                        <button type="button" onClick={addRelatedProductItem}>
                          Add Related Product
                        </button>
                      </div>

                      <div className="admin-bundle-builder-list">
                        {relatedProductItems.map((item, index) => (
                          <div key={`related-product-${index}`} className="admin-bundle-builder-row related-product-row">
                            <SearchableProductSelect
                              products={availableBundleProducts}
                              value={item.productId}
                              onChange={(val) => updateRelatedProductItem(index, val)}
                              placeholder="Search & select related product..."
                            />

                            <button type="button" className="danger" onClick={() => removeRelatedProductItem(index)}>
                              Remove
                            </button>
                          </div>
                        ))}
                      </div>

                      <div className="admin-bundle-preview">
                        <span>Related products preview</span>
                        {selectedRelatedProducts.length > 0 ? (
                          <ul>
                            {selectedRelatedProducts.map((relatedProduct) => (
                              <li key={relatedProduct._id}>
                                {relatedProduct.name}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p>No related products selected yet.</p>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              <section id="section-media" className="product-composer-panel">
                <div className="product-composer-panel-head">
                  <div>
                    <h4>Media</h4>
                    <p>Add a strong product thumbnail and extra images for the gallery.</p>
                  </div>
                </div>
                <div className="form-grid">
                  <label className="admin-field">
                    <span>Primary Image URL</span>
                    <input placeholder="Paste the main image URL" value={image} onChange={(e) => setImage(e.target.value)} />
                  </label>
                  <div className="admin-field">
                    <span>Upload Primary Image</span>
                    <label className="hero-banner-admin-upload-btn">
                      {isUploadingProductImages ? "Optimizing..." : "Choose Image"}
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handlePrimaryImageFileUpload}
                        disabled={isUploadingProductImages}
                      />
                    </label>
                  </div>
                  <label className="admin-field admin-field-wide">
                    <span>Additional Image URLs</span>
                    <textarea
                      className="admin-images-textarea"
                      placeholder="Add more image URLs separated by commas or new lines"
                      value={imagesInput}
                      onChange={(e) => setImagesInput(e.target.value)}
                      rows={4}
                    />
                    {renderOwnContentNote("images", "images")}
                  </label>
                  <div className="admin-field admin-field-wide">
                    <span>Upload Gallery Images</span>
                    <label className="hero-banner-admin-upload-btn">
                      {isUploadingProductImages ? "Optimizing..." : "Choose Multiple Images"}
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={handleGalleryImageFileUpload}
                        disabled={isUploadingProductImages}
                      />
                    </label>
                  </div>
                </div>
              </section>
            </div>

            <aside className="product-composer-side">
              <div className="product-composer-side-card">
                <span className="product-composer-side-kicker">Live Preview</span>
                <h4 style={{ wordBreak: "break-word", overflowWrap: "anywhere", fontSize: "14.5px" }}>{name.trim() || "New product preview"}</h4>
                <div
                  className="product-composer-preview-description"
                  style={{ wordBreak: "break-word", overflowWrap: "anywhere", fontSize: "12px", color: "#555", lineHeight: "1.5" }}
                  dangerouslySetInnerHTML={{
                    __html: DOMPurify.sanitize(description.trim() || "Your description, pricing, and image choices will show here as you build the product.")
                  }}
                />
                <div className="product-composer-price-line">
                  <strong>
                    {hasBundleFormats
                        ? `From ₹${bundleFormatsFromPrice ?? 0}`
                        : hasSingleFormats
                          ? `From ₹${singleFormatsFromPrice ?? 0}`
                          : `Rs ${formSummary.numericPrice || 0}`}
                  </strong>
                  <small>
                    {hasBundleFormats
                        ? `${bundleFormats.length} format${bundleFormats.length === 1 ? "" : "s"}`
                        : hasSingleFormats
                          ? `${singleFormats.length} format${singleFormats.length === 1 ? "" : "s"}`
                          : productType === "bundle"
                          ? "Bundle pricing"
                          : "Base pricing"}
                  </small>
                </div>
                <div className="product-composer-side-list">
                  <div>
                    <span>Type</span>
                    <strong>
                      {productType === "bundle"
                          ? "Bundle"
                          : "Single"}
                    </strong>
                  </div>
                  <div><span>Category</span><strong>{category || "General"}</strong></div>
                  <div><span>Stock</span><strong>{formSummary.numericStock || 0}</strong></div>
                </div>
              </div>

              <div className="admin-thumbnail-preview product-composer-preview-card">
                <img
                  src={imagePreview}
                  alt={name.trim() || "Product thumbnail preview"}
                  onError={(e) => {
                    e.currentTarget.src = "https://picsum.photos/120";
                  }}
                />
                <div>
                  <strong>Thumbnail Preview</strong>
                  <span>{image.trim() ? "Using current image URL" : "Showing fallback preview image"}</span>
                </div>
              </div>
            </aside>
          </div>
          {imagePreviews.length > 0 && (
            <div className="admin-thumbnail-strip">
              {imagePreviews.map((previewImage, index) => (
                <img
                  key={`${previewImage}-${index}`}
                  src={previewImage}
                  alt={`Product preview ${index + 1}`}
                  onError={(e) => {
                    e.currentTarget.src = "https://picsum.photos/72";
                  }}
                />
              ))}
            </div>
          )}
              </div>

              {/* Sticky Modal Footer */}
              <div
                style={{
                  padding: "16px 24px",
                  borderTop: "1px solid var(--site-border, #e2e8f0)",
                  backgroundColor: "var(--site-bg-soft, #f8fafc)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "16px",
                  flexShrink: 0
                }}
              >
                <div>
                  {formMessage && !formMessage.includes("successfully") && (
                    <p className="admin-form-message error" style={{ margin: 0 }}>
                      {formMessage}
                    </p>
                  )}
                </div>
                <div style={{ display: "flex", gap: "10px" }}>
                  <button
                    type="button"
                    className="danger"
                    onClick={requestCloseForm}
                    style={{
                      padding: "9px 18px",
                      borderRadius: "8px",
                      border: "1px solid var(--site-border, #cbd5e1)",
                      backgroundColor: "transparent",
                      color: "var(--site-text, #334155)",
                      fontWeight: 600,
                      cursor: "pointer"
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={saveProduct}
                    disabled={isSavingProduct}
                    style={{
                      padding: "9px 24px",
                      borderRadius: "8px",
                      backgroundColor: "var(--site-button-bg, #0284c7)",
                      color: "#ffffff",
                      border: "none",
                      fontWeight: 600,
                      cursor: "pointer"
                    }}
                  >
                    {isSavingProduct ? "Saving..." : editingProduct ? "Update Product" : "Add Product"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        <section className="card upload-card-compact admin-upload-compact-section">
          <div className="admin-upload-compact-row">
            <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
              <div className="admin-upload-icon-wrap">
                <Upload size={20} aria-hidden="true" />
              </div>
              <div>
                <h4 className="admin-upload-text-title">Bulk Import / Export Products</h4>
                <p className="admin-upload-text-desc">
                  Export, edit the file, and upload it back: rows with an <code>id</code> update that product, rows
                  without one are added as new products. You see every change before it is saved.
                  In Excel, save as <strong>CSV UTF-8</strong>.
                </p>
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
              <button
                type="button"
                className="admin-upload-template-btn"
                onClick={() => handleExportProducts("csv")}
                disabled={Boolean(exportingProducts) || uploading}
              >
                <Download size={14} className="ui-inline-icon" aria-hidden="true" />
                {exportingProducts === "csv" ? "Exporting..." : "Export CSV"}
              </button>
              <button
                type="button"
                className="admin-upload-template-btn"
                onClick={() => handleExportProducts("json")}
                disabled={Boolean(exportingProducts) || uploading}
                title="Every field as stored, for a full backup"
              >
                <Download size={14} className="ui-inline-icon" aria-hidden="true" />
                {exportingProducts === "json" ? "Exporting..." : "Export JSON"}
              </button>
              <label className="admin-upload-template-btn">
                <span>{uploading ? "Reading..." : <><FileText size={14} className="ui-inline-icon" aria-hidden="true" />Choose CSV / JSON File</>}</span>
                <input
                  type="file"
                  accept=".csv,.json,application/json,text/csv"
                  onChange={handleFileUpload}
                  disabled={uploading || applyingImport}
                  className="admin-file-hidden-input"
                />
              </label>
            </div>
          </div>
          {uploadMessage && (
            <p className={`upload-message ${/fail|^no /i.test(uploadMessage) ? "error" : "success"} admin-upload-message-pad`}>
              {uploadMessage}
            </p>
          )}
          {importFailures.length > 0 && (
            <ul className="pimport-list pimport-failures">
              {importFailures.map((f, idx) => (
                <li key={`${f.name}-${idx}`}><strong>{f.name}</strong>: {f.message}</li>
              ))}
            </ul>
          )}
          {importPlan && (() => {
            const toUpdate = importPlan.updates.filter((u) => u.changes.length > 0);
            const saveCount = toUpdate.length + importPlan.creates.length;
            return (
              <div className="pimport" role="region" aria-label="Import preview">
                <div className="pimport-head">
                  <h4>Check the changes in {importPlan.fileName}</h4>
                  <p className="pimport-summary">
                    <span className="pimport-chip update">{toUpdate.length} to update</span>
                    <span className="pimport-chip add">{importPlan.creates.length} to add</span>
                    <span className="pimport-chip">{importPlan.unchanged} unchanged</span>
                    {importPlan.notFound.length > 0 && <span className="pimport-chip warn">{importPlan.notFound.length} not found</span>}
                  </p>
                </div>

                {importPlan.garbled && (
                  <p className="pimport-warn">
                    Some Sanskrit or ₹ characters in this file turned into "?" (Excel's plain CSV save does this). Those cells
                    are skipped. Save the file as <strong>CSV UTF-8 (Comma delimited)</strong> and upload it again.
                  </p>
                )}

                {importPlan.updates.length > 0 && (
                  <div className="pimport-block">
                    <h5>Updates</h5>
                    {importPlan.updates.map((u) => (
                      <details key={u.productId} className="pimport-product" open={importPlan.updates.length <= 5}>
                        <summary>
                          <strong>{u.name}</strong>
                          {u.mainName ? <span className="pimport-muted"> (format of {u.mainName})</span> : null}
                          <span className="pimport-muted"> · row {u.rowNo} · {u.changes.length} change{u.changes.length === 1 ? "" : "s"}</span>
                          {u.skipped.length > 0 && <span className="pimport-chip warn">{u.skipped.length} skipped</span>}
                        </summary>
                        {u.changes.length > 0 && (
                          <table className="pimport-table">
                            <tbody>
                              {u.changes.map((c) => (
                                <tr key={c.field}>
                                  <th scope="row">{c.label}</th>
                                  <td className="pimport-from">{showValue(c.from)}</td>
                                  <td aria-hidden="true">→</td>
                                  <td className="pimport-to">{showValue(c.to)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                        {u.skipped.map((sk) => (
                          <p key={sk.field} className="pimport-skip">{sk.label} not changed: {sk.reason}.</p>
                        ))}
                      </details>
                    ))}
                  </div>
                )}

                {importPlan.creates.length > 0 && (
                  <div className="pimport-block">
                    <h5>New products</h5>
                    <ul className="pimport-list">
                      {importPlan.creates.map((c) => (
                        <li key={`new-${c.rowNo}`}>{c.payload.name} <span className="pimport-muted">· ₹{c.payload.price} · row {c.rowNo}</span></li>
                      ))}
                    </ul>
                  </div>
                )}

                {(importPlan.notFound.length > 0 || importPlan.problems.length > 0) && (
                  <div className="pimport-block">
                    <h5>Not used</h5>
                    <ul className="pimport-list">
                      {importPlan.notFound.map((n) => (
                        <li key={`nf-${n.rowNo}`}>
                          Row {n.rowNo}, {n.name}: no product with this id (it may have been deleted). Clear the id to add it as new.
                        </li>
                      ))}
                      {importPlan.problems.map((pr) => (
                        <li key={`pr-${pr.rowNo}`}>Row {pr.rowNo}, {pr.name}: {pr.message}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="pimport-actions">
                  <button type="button" className="admin-upload-template-btn" onClick={() => setImportPlan(null)} disabled={applyingImport}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="pimport-apply"
                    onClick={applyImportPlan}
                    disabled={applyingImport || saveCount === 0}
                  >
                    {applyingImport ? "Saving..." : saveCount === 0 ? "Nothing to save" : `Save ${saveCount} change${saveCount === 1 ? "" : "s"}`}
                  </button>
                </div>
              </div>
            );
          })()}
        </section>

        <section className="card agp-link-card">
          <div>
            <h3><Layers size={17} className="ui-inline-icon" aria-hidden="true" />Group existing products into types</h3>
            <p className="pf-hint">
              Find products that are one title in several types (Paperback, Web Version, Bulk...) and group them under one main product.
            </p>
          </div>
          <Link to="/admin/add-products/group" className="admin-upload-template-btn">
            Open Group Products
          </Link>
        </section>

        <section className="card">
          <h3 style={{ marginBottom: "14px" }}>All Products</h3>
          {visibilityMessage ? (
            <p className="pf-visibility-message" role="status">{visibilityMessage}</p>
          ) : null}
          <div className="products-tools">
            <input
              className="product-search"
              placeholder="Search product by name, category, description, SKU..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            <p>
              Showing {filteredProducts.length} of {products.length}
            </p>
          </div>
          <div className="table">
            {isLoadingProducts
              ? Array.from({ length: 5 }).map((_, idx) => (
                  <div key={`products-skeleton-${idx}`} className="table-row skeleton-row">
                    <span className="skeleton-block" />
                    <span className="skeleton-block" />
                    <span className="skeleton-block" />
                    <span className="skeleton-block" />
                  </div>
                ))
              : filteredProducts.map((product) => (
                  <div key={product._id} className="table-row">
                    <div className="admin-product-thumb-cell">
                      <img
                        className="admin-product-thumb"
                        src={product.image || "https://picsum.photos/64"}
                        alt={product.name}
                        onError={(e) => {
                          e.currentTarget.src = "https://picsum.photos/64";
                        }}
                      />
                      <span>
                        <strong>
                          {product.name}
                          {product.hasOptions === true && Array.isArray(product.options) && product.options.length > 0 ? (
                            <span className="pf-badge pf-badge--options">Types ({product.options.length})</span>
                          ) : null}
                          {product.optionParent && !product.bundleFormatKey ? (
                            <span className="pf-badge pf-badge--options" title="Sold as a format of another product">Linked format</span>
                          ) : null}
                          {product.hideFromListings ? (
                            <span className="pf-badge pf-badge--hidden">Hidden</span>
                          ) : null}
                        </strong>
                        <small>{product.category || "General"}</small>
                        {product.lastUpdatedAt ? (
                          <small>
                            Last updated by {product.lastUpdatedByName || product.lastUpdatedByEmail || "Admin"} on{" "}
                            {formatDate(product.lastUpdatedAt)} {formatTime(product.lastUpdatedAt)}
                          </small>
                        ) : null}
                      </span>
                    </div>
                      <span>
                        Rs {product.price}
                        {product.internationalPrice !== null && product.internationalPrice !== undefined
                          ? ` / Intl Rs ${product.internationalPrice}`
                          : ""}
                      {Array.isArray(product.internationalCountryPrices) && product.internationalCountryPrices.length > 0
                      ? ` / ${product.internationalCountryPrices.length} country override${product.internationalCountryPrices.length === 1 ? "" : "s"
                          }`
                        : ""}
                      {Array.isArray(product.marketPrices) && product.marketPrices.length > 0
                      ? ` / ${product.marketPrices.length} market price${product.marketPrices.length === 1 ? "" : "s"
                          }`
                        : ""}
                        {Array.isArray(product.internationalCountryPrices) && product.internationalCountryPrices.length > 0
                          ? ` (${product.internationalCountryPrices
                              .map((item) => `${item.country}: Rs ${item.price}`)
                              .join(", ")})`
                          : ""}
                        {Array.isArray(product.marketPrices) && product.marketPrices.length > 0
                          ? ` ${product.marketPrices
                              .map((item) => {
                                const regular = `Rs ${item.regularPrice}`;
                                const sale = item.salePrice !== null && item.salePrice !== undefined ? ` / Sale Rs ${item.salePrice}` : "";
                                return `[${item.market}: ${regular}${sale}]`;
                              })
                              .join(" ")}`
                          : ""}
                      </span>
                    <span>
                      <span
                        className={
                          Number(product.stock || 0) === 0
                            ? "stock-pill stock-pill-critical"
                            : Number(product.stock || 0) <= 5
                              ? "stock-pill stock-pill-warning"
                              : "stock-pill stock-pill-ok"
                        }
                      >
                        {Number(product.stock || 0) === 0 ? "Out of stock" : `Stock: ${product.stock ?? 0}`}
                      </span>
                    </span>
                    <div className="actions">
                      <button onClick={() => startEdit(product)}>Edit</button>
                      {product.bundleFormatKey || product.optionParent ? null : (
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => toggleProductVisibility(product)}
                          disabled={visibilityBusyId === String(product._id)}
                          title={product.hideFromListings ? "Show this product in the shop" : "Hide this product from the shop"}
                        >
                          {product.hideFromListings
                            ? <><Eye size={13} className="ui-inline-icon" aria-hidden="true" />Show</>
                            : <><EyeOff size={13} className="ui-inline-icon" aria-hidden="true" />Hide</>}
                        </button>
                      )}
                      <button 
                        style={{ background: "var(--admin-primary, #d97706)", color: "#fff", border: "none" }}
                        onClick={() => copyBuyLink(product._id)}
                      >
                        {copiedProductId === product._id ? "Copied!" : <><Link2 size={13} className="ui-inline-icon" aria-hidden="true" />Link</>}
                      </button>
                      <button className="danger" onClick={() => deleteProduct(product._id)}>
                        Delete
                      </button>
                    </div>
                    {product.hasOptions === true && Array.isArray(product.options) && product.options.length > 0 ? (
                      <ProductTypesTable
                        parent={product}
                        productsById={productsById}
                        sales={formatSales}
                        productTypes={productTypes}
                        onEdit={startEdit}
                        onRevert={revertGrouping}
                      />
                    ) : null}
                  </div>
                ))}
          </div>
          {!isLoadingProducts && filteredProducts.length === 0 && (
            <p style={{ marginTop: "10px" }}>No matching products found.</p>
          )}
        </section>
      </div>
    </div>
  );
}

export default AdminAddProducts;

