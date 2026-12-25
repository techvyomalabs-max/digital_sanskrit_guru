import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import OnDemandProductExtras from "../components/ondemand/OnDemandProductExtras";
import axios from "axios";
import { BookOpen, HardDrive, Headphones, Heart, Minus, Package, PlayCircle, Plus, Printer, Star, Usb, X } from "lucide-react";
import { useDocumentMetadata } from "../hooks/useDocumentMetadata";
import { useAuth } from "../hooks/useAuth";
import { useToast } from "../hooks/useToast";
import { useOnDemandWishlist } from "../utils/onDemandWishlist";
import {
  BINDING_LABELS,
  MAX_PRINT_COPIES,
  PRINTABLE_ONLY,
  courseFitsDevice,
  courseSize,
  formatRupees,
  loadOnDemandCatalog,
  printedPrice,
  estimateSelection,
  readSelection,
  saveBundleToCart,
  saveSelection,
  largestStorage,
  pickStorage,
  storageGb,
  trailerEmbed, setPendingAction, takePendingAction } from "../utils/onDemand";
import OnDemandSteps from "../components/ondemand/OnDemandSteps";
import { OnDemandCoursesPicker } from "./OnDemandCourses";
import "./Product.css";
import "./OnDemand.css";

const DEVICE_ICONS = { "audio-device": Headphones, pendrive: Usb, ebook: BookOpen };
const NO_IMAGE = "/no-image.webp";
const HELP_PATH = "/faq";

/** A type can take this product when its biggest storage size holds it. */
const typeHolds = (type, needGb) => storageGb(largestStorage(type)?.label) >= needGb;

function OnDemandProduct() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [catalog, setCatalog] = useState(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState("device"); // the buying pop-up's step: "device" or "products"
  const [mode, setMode] = useState("device");
  const [deviceKey, setDeviceKey] = useState("");
  const [typeKey, setTypeKey] = useState("");
  const [addPrint, setAddPrint] = useState(false);
  const [binding, setBinding] = useState("softbind");
  const [copies, setCopies] = useState(1);
  const [note, setNote] = useState("");
  const [mediaIndex, setMediaIndex] = useState(0);
  const { token } = useAuth();
  const [addingToCart, setAddingToCart] = useState(false);
  const { showToast } = useToast();
  const wishlist = useOnDemandWishlist();

  useEffect(() => {
    let active = true;
    loadOnDemandCatalog(axios)
      .then((data) => active && setCatalog(data))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, []);

  const settings = catalog?.settings;
  const deliveryText = settings?.delivery?.minDays
    ? settings.delivery.minDays === settings.delivery.maxDays ? `${settings.delivery.minDays}` : `${settings.delivery.minDays}–${settings.delivery.maxDays}`
    : "";
  // The link may carry the readable name or the id (older links)
  const product = useMemo(() => (catalog?.products || []).find((p) => p._id === id || (p.slug && p.slug === decodeURIComponent(id))) || null, [catalog, id]);
  useDocumentMetadata(product ? `${product.name} | OnDemand | Digital Sanskrit Guru` : "OnDemand | Digital Sanskrit Guru");

  const devices = useMemo(() => (settings?.devices || []).filter((d) => product && courseFitsDevice(product, d.key)), [settings, product]);
  const printEnabled = settings?.printable?.enabled !== false && product?.printableAvailable === true;
  const device = devices.find((d) => d.key === deviceKey);
  const type = device?.types.find((t) => t.key === typeKey);
  // The storage size isn't chosen here: it's the smallest that holds the products picked
  const thisSize = device ? courseSize(product, device) : 0;
  const size = pickStorage(type, thisSize);
  // Step 1's summary: this product on the chosen device (and its printed book, if added)
  const deviceEstimate = product && device && type
    ? estimateSelection(settings, catalog?.products || [], {
      mode: "device",
      deviceKey: device.key,
      typeKey: type.key,
      courses: [{ product: product._id, printable: printEnabled && product.printableAvailable && addPrint ? binding : "" }]
    })
    : null;
  const fits = Boolean(size);
  const showPrintAddOn = printEnabled && device?.key === "audio-device";
  const cheapestDevice = useMemo(() => {
    const prices = devices.flatMap((d) => d.types.flatMap((t) => t.storages.map((s) => Number(s.price || 0))));
    return prices.length ? Math.min(...prices) : 0;
  }, [devices]);

  const chooseDevice = (key) => {
    const d = devices.find((x) => x.key === key);
    if (!d) return;
    setDeviceKey(d.key);
    setTypeKey((d.types.find((t) => typeHolds(t, courseSize(product, d))) || d.types[0])?.key || "");
    if (d.key !== "audio-device") setAddPrint(false);
    setNote("");
  };

  const chooseType = (key) => {
    const t = device?.types.find((x) => x.key === key);
    if (!t) return;
    setTypeKey(t.key);
    setNote("");
  };

  const openPurchase = () => {
    // Start from the last choice made for this course, if any
    const saved = readSelection();
    const start = devices.find((d) => d.key === saved?.deviceKey) || devices[0];
    if (start && !deviceKey) {
      const need = courseSize(product, start);
      const t = start.types.find((x) => x.key === saved?.typeKey && typeHolds(x, need)) || start.types.find((x) => typeHolds(x, need)) || start.types[0];
      setDeviceKey(start.key);
      setTypeKey(t?.key || "");
    }
    if (!devices.length && printEnabled) setMode(PRINTABLE_ONLY);
    setNote("");
    setStep("device");
    setOpen(true);
  };

  // The slim buy bar shows while the buy box is off screen, as on the store's product page
  const [buyBoxEl, setBuyBoxEl] = useState(null);
  const [showBuyBar, setShowBuyBar] = useState(false);
  useEffect(() => {
    if (!buyBoxEl || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(([entry]) => setShowBuyBar(!entry.isIntersecting), { threshold: 0, rootMargin: "-110px 0px 0px 0px" });
    observer.observe(buyBoxEl);
    return () => observer.disconnect();
  }, [buyBoxEl]);
  useEffect(() => {
    document.body.classList.toggle("product-buybar-open", showBuyBar);
    return () => document.body.classList.remove("product-buybar-open");
  }, [showBuyBar]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => event.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    document.body.classList.add("od-modal-open");
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.classList.remove("od-modal-open");
    };
  }, [open]);

  // Printed books can go to the cart (paid later, on their own checkout)
  // Adds to the account's cart: the printed book, or this product on the chosen device
  const addPrintedToCart = async () => {
    let selection = { mode: PRINTABLE_ONLY, sourceProduct: product._id, courses: [{ product: product._id, printable: binding, quantity: copies }] };
    if (mode !== PRINTABLE_ONLY) {
      if (!device || !type) {
        setNote("Please choose the device and its type.");
        return;
      }
      if (!fits) {
        setNote(`This product doesn't fit on a ${type.label}. Choose another type.`);
        return;
      }
      selection = { mode: "device", deviceKey: device.key, typeKey: type.key, sourceProduct: product._id, courses: [{ product: product._id, printable: showPrintAddOn && addPrint ? binding : "" }] };
    }
    if (!token) {
      setPendingAction({ type: "cart", from: "product", productId: product._id, binding, copies, selection });
      navigate(`/login?redirect=${encodeURIComponent(`/ondemand/${product._id}`)}`);
      return;
    }
    setAddingToCart(true);
    setNote("");
    try {
      await saveBundleToCart(axios, token, selection);
      navigate("/cart?tab=ondemand");
    } catch (err) {
      setNote(err?.response?.data?.message || "Could not add it to the cart. Please try again.");
      setAddingToCart(false);
    }
  };

  // next: "checkout" (this product only) or "more" (the pop-up to add other products)
  const continueFlow = (next = "more") => {
    if (mode === PRINTABLE_ONLY) {
      saveSelection({ mode: PRINTABLE_ONLY, sourceProduct: product._id, courses: [{ product: product._id, printable: binding, quantity: copies }] });
      navigate("/ondemand/checkout");
      return;
    }
    if (!device || !type) {
      setNote("Please choose the device and its type.");
      return;
    }
    if (!fits) {
      setNote(`This product doesn't fit on a ${type.label}. Choose another type.`);
      return;
    }
    const thisCourse = { product: product._id, printable: showPrintAddOn && addPrint ? binding : "" };
    if (next === "checkout") {
      saveSelection({ mode: "device", deviceKey: device.key, typeKey: type.key, sourceProduct: product._id, courses: [thisCourse] });
      navigate("/ondemand/checkout");
      return;
    }
    // Keep other products already picked for the same device and type
    const saved = readSelection();
    const sameDevice = saved && saved.mode !== PRINTABLE_ONLY && saved.deviceKey === device.key && saved.typeKey === type.key;
    const others = sameDevice ? saved.courses.filter((c) => c.product !== product._id) : [];
    saveSelection({ mode: "device", deviceKey: device.key, typeKey: type.key, sourceProduct: product._id, courses: [thisCourse, ...others] });
    setNote("");
    setStep("products");
  };

  // Back from logging in after "Add to cart" as a guest: finish adding it
  useEffect(() => {
    if (!token || !product) return;
    const pending = takePendingAction("cart", (a) => a.from === "product" && a.productId === product._id);
    if (!pending) return;
    const quantity = Math.min(Math.max(Number(pending.copies) || 1, 1), 10);
    // A device bundle saved before logging in, else the printed book
    const saved = pending.selection?.mode === "device" && pending.selection.courses?.[0]?.product === product._id ? pending.selection : null;
    saveBundleToCart(axios, token, saved || {
      mode: PRINTABLE_ONLY,
      sourceProduct: product._id,
      courses: [{ product: product._id, printable: pending.binding === "hardbind" ? "hardbind" : "softbind", quantity }]
    })
      .then(() => {
        showToast("Added to your cart");
        navigate("/cart?tab=ondemand");
      })
      .catch((err) => showToast(err?.response?.data?.message || "Could not add it to the cart. Please try again.", "error"));
  }, [token, product, navigate, showToast]);

  if (failed) {
    return <div className="od-page"><p className="od-empty" role="alert">We couldn't load this product. Please try again.</p></div>;
  }
  if (!catalog) {
    return <div className="od-page"><p className="od-empty">Loading…</p></div>;
  }
  if (!product) {
    return (
      <div className="od-page od-narrow">
        <div className="od-card">
          <h1 className="od-title">Product not found</h1>
          <p className="od-empty">It may have been removed from OnDemand.</p>
          <Link className="od-btn od-btn-primary" to="/ondemand">See all OnDemand products</Link>
        </div>
      </div>
    );
  }

  const canBuy = devices.length > 0 || printEnabled;
  const trailer = trailerEmbed(product.trailerUrl);
  const media = [
    ...[product.image, ...(product.images || [])].filter(Boolean).map((src) => ({ kind: "image", src })),
    ...(trailer ? [{ kind: "trailer", ...trailer }] : [])
  ];
  if (!media.length) media.push({ kind: "image", src: NO_IMAGE });
  const active = media[Math.min(mediaIndex, media.length - 1)];
  const mrp = Number(product.mrp) > Number(product.price) ? Number(product.mrp) : 0;
  const offPercent = mrp ? Math.round(((mrp - product.price) / mrp) * 100) : 0;
  const isWishlisted = wishlist.has(product._id);
  const toggleWishlist = async () => {
    try {
      const result = await wishlist.toggle(product);
      if (result === "login") navigate(`/login?redirect=${encodeURIComponent(`/ondemand/${product._id}`)}`);
      else showToast(result === "added" ? "Added to wishlist" : "Removed from wishlist");
    } catch {
      showToast("Couldn't update your wishlist. Please try again.", "error");
    }
  };
  const about = Array.isArray(product.aboutPoints) ? product.aboutPoints.filter(Boolean) : [];
  const bindingCards = (
    <div className="od-binding-cards" role="radiogroup" aria-label="Binding">
      {["softbind", "hardbind"].map((b) => (
        <button key={b} type="button" role="radio" aria-checked={binding === b} className={`od-binding${binding === b ? " is-active" : ""}`} onClick={() => setBinding(b)}>
          <Printer size={18} aria-hidden="true" />
          <strong>{BINDING_LABELS[b]}</strong>
          <span>{b === "hardbind" ? "Durable hard cover" : "Flexible paperback"}</span>
          <em>{formatRupees(printedPrice(settings, product, b))}</em>
        </button>
      ))}
    </div>
  );

  const openMode = (next) => {
    setMode(next);
    openPurchase();
  };
  const devicePrice = cheapestDevice > 0 ? ` · device from ${formatRupees(cheapestDevice)}` : "";

  return (
    <>
      <div className="product-container od-product-page">
        <div className="product-left">
          <div className={`image-gallery${media.length <= 1 ? " single-media" : ""}`}>
            {media.length > 1 ? (
              <div className="thumbnail-column-wrapper">
                <div className="thumbnail-column">
                  {media.map((m, i) =>
                    m.kind === "image" ? (
                      <img key={`${m.src}-${i}`} src={m.src} className={`thumbnail ${i === mediaIndex ? "active" : ""}`} onClick={() => setMediaIndex(i)} alt={`${product.name} picture ${i + 1}`} width="120" height="120" loading="lazy" decoding="async" />
                    ) : (
                      <button key="trailer" type="button" className={`thumbnail thumbnail-video ${i === mediaIndex ? "active" : ""}`} onClick={() => setMediaIndex(i)} aria-label="Play the product trailer">
                        {m.thumb ? <img src={m.thumb} alt="" width="120" height="120" loading="lazy" decoding="async" /> : <PlayCircle size={28} aria-hidden="true" />}
                        <span>Trailer</span>
                      </button>
                    )
                  )}
                </div>
              </div>
            ) : null}
            <div className="main-image-container">
              <div className="product-image-actions">
                <button
                  type="button"
                  className={`product-image-action-btn fav-btn ${isWishlisted ? "active" : ""}`}
                  onClick={toggleWishlist}
                  aria-label={isWishlisted ? "Remove from wishlist" : "Add to wishlist"}
                >
                  <Heart size={20} strokeWidth={2} fill={isWishlisted ? "currentColor" : "none"} aria-hidden="true" />
                </button>
              </div>
              {active.kind === "trailer" ? (
                active.type === "iframe" ? (
                  <iframe src={active.src} title={`${product.name} trailer`} className="product-main-video" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowFullScreen />
                ) : active.type === "video" ? (
                  <video className="product-main-video" controls preload="metadata"><source src={active.src} /></video>
                ) : (
                  <a className="product-main-video-link" href={active.src} target="_blank" rel="noreferrer">Open the trailer</a>
                )
              ) : (
                <>
                  {active.src !== NO_IMAGE ? (
                    <div className="product-main-ambient-bg" style={{ backgroundImage: `url("${String(active.src).replace(/"/g, "%22")}")` }} aria-hidden="true" />
                  ) : null}
                  <img src={active.src} alt={product.name} className="product-main-image" width="800" height="800" loading="eager" decoding="async" />
                </>
              )}
            </div>
          </div>
        </div>

        <div className="product-center">
          <h1 className="product-title product-detail-title">{product.name}</h1>
          <p className="product-category-line">
            Category: <Link to="/ondemand">{product.category || "OnDemand product"}</Link>
          </p>
          {product.teacherName || product.level || product.genre ? (
            <p className="product-category-line od-course-meta">
              {product.teacherName ? <span>Teacher: <strong>{product.teacherName}</strong></span> : null}
              {product.level ? <span>Level: <strong>{product.level}</strong></span> : null}
              {product.genre ? <span>Genre: <strong>{product.genre}</strong></span> : null}
            </p>
          ) : null}
          {Number(product.reviewsCount) > 0 ? (
            <a href="#reviews" className="od-title-rating">
              <Star size={15} fill="currentColor" aria-hidden="true" />
              <strong>{Number(product.rating).toFixed(1)}</strong>
              <span>({product.reviewsCount} {product.reviewsCount === 1 ? "review" : "reviews"})</span>
            </a>
          ) : null}
          <OnDemandSteps current={1} />
          <hr />
          <div className="price-block">
            <p className="price">{formatRupees(product.price)}</p>
            {mrp ? (
              <p className="price-meta">{product.onSale && Number(product.regularPrice) === mrp ? "Regular price" : "M.R.P."}: <span>{formatRupees(mrp)}</span> ({offPercent}% off)</p>
            ) : null}
            {product.onSale && product.saleEnd ? (
              <p className="od-sale-ends">Sale price until {new Date(product.saleEnd).toLocaleDateString("en-IN", { day: "numeric", month: "long" })}</p>
            ) : null}
            <p className="tax-note">Inclusive of all taxes. Product price{devicePrice}; delivery is added at checkout.</p>
          </div>
          <p className="stock">
            {canBuy ? <span className="in-stock">Available on {devices.map((d) => d.label).join(", ") || "printed book"}</span> : <span className="out-stock">Not available right now</span>}
          </p>
        </div>

        <div className="product-right">
          <div className="buy-box" ref={setBuyBoxEl}>
            <p className="buy-price">{formatRupees(product.price)}</p>
            <p className="buy-box-note">Choose the device next, then add more products. We pick the right device size for you.</p>
            {devices.length ? (
              <button type="button" className="add-cart-btn" onClick={() => openMode("device")}>
                Buy on a device
              </button>
            ) : null}
            {printEnabled ? (
              <button type="button" className="buy-now-btn" onClick={() => openMode(PRINTABLE_ONLY)}>
                Printed book only
              </button>
            ) : null}
            {!canBuy ? <button type="button" className="add-cart-btn" disabled>Not available</button> : null}
          </div>
          {product.description ? <div className="description product-right-description">{product.description}</div> : null}
        </div>
      </div>

      <div className="product-details-section" id="product-details">
        <div className="product-details-head">
          <h3>Product Details</h3>
          <p>Key information about this product before you place your order.</p>
        </div>

        <div className="product-details-description">
          <h4>About this product</h4>
          <ul className="product-about-list">
            {about.map((point) => <li key={point}>{point.replace(/^[\s•·\u2022\-–]+/, "")}</li>)}
            {product.teacherName ? <li>Taught by {product.teacherName}{product.level ? ` · ${product.level}` : ""}</li> : null}
            <li>Loaded on: {devices.length ? devices.map((d) => d.label).join(", ") : "not offered on a device"}</li>
            {printEnabled ? <li>Printed book available: softbound {formatRupees(printedPrice(settings, product, "softbind"))}, hardbound {formatRupees(printedPrice(settings, product, "hardbind"))}</li> : null}
            <li>We prepare the device with your products and deliver it within India</li>
          </ul>
        </div>

        <div className="product-details-description od-how" id="how-it-works">
          <h4>How OnDemand works</h4>
          <ol className="od-how-steps">
            <li><strong>Choose a device</strong><span>An audio player, pendrive or e-book device, and its type.</span></li>
            <li><strong>Add more products</strong><span>They all go on one device, and we pick the right size for you.</span></li>
            <li><strong>Review and pay</strong><span>See the full price with GST before you pay securely with Razorpay.</span></li>
            <li><strong>We load and deliver it</strong><span>{deliveryText ? `Usually arrives in ${deliveryText} days, anywhere in India.` : "Delivered anywhere in India."} Track it in My Orders.</span></li>
          </ol>
          <p className="od-how-help">Questions? See <Link to={HELP_PATH}>Help &amp; FAQs</Link>.</p>
        </div>

        <div className="product-details-description product-seller-info">
          <h4>Seller &amp; policies</h4>
          <dl className="product-seller-list">
            <dt>Price</dt>
            <dd>Prices include all taxes (GST). Delivery is charged by weight and shown before you pay.</dd>
            <dt>Delivery</dt>
            <dd>Within India. We email you when your order is on its way.</dd>
            <dt>Returns &amp; refunds</dt>
            <dd><Link to="/shipping-refund-policy">Read the shipping, cancellation, returns and refund policy</Link></dd>
            <dt>Customer care</dt>
            <dd><Link to="/contact">Contact us</Link> · <Link to="/faq">Frequently asked questions</Link></dd>
          </dl>
        </div>

        <OnDemandProductExtras product={product} products={catalog.products} printable={printEnabled} />
      </div>

      {/* Slim buy bar, like the store's product page */}
      {canBuy ? (
        <div className={`product-buybar${showBuyBar ? " is-visible" : ""}`} aria-hidden={!showBuyBar} role="region" aria-label="Quick buy">
          <div className="product-buybar-inner">
            {product.image ? <img src={product.image} alt="" className="product-buybar-img" /> : null}
            <div className="product-buybar-info">
              <strong className="product-buybar-name">{product.name}</strong>
              <span className="product-buybar-meta">
                <span className="product-buybar-price">{formatRupees(product.price)}</span>
              </span>
            </div>
            <div className="product-buybar-actions">
              {devices.length ? (
                <button type="button" className="add-cart-btn" tabIndex={showBuyBar ? 0 : -1} onClick={() => openMode("device")}>Buy on a device</button>
              ) : null}
              {printEnabled ? (
                <button type="button" className="buy-now-btn" tabIndex={showBuyBar ? 0 : -1} onClick={() => openMode(PRINTABLE_ONLY)}>Printed book</button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {open ? (
        <div className="od-modal-backdrop" role="presentation" onClick={() => setOpen(false)}>
          <div className="od-modal od-buy-dialog" role="dialog" aria-modal="true" aria-labelledby="od-modal-title" onClick={(e) => e.stopPropagation()}>
            <div className="od-modal-head">
              <h2 id="od-modal-title">{mode === PRINTABLE_ONLY ? "Printed book" : step === "products" ? "Add more products" : "Set up your device"}</h2>
              {mode !== PRINTABLE_ONLY ? (
                <div className="od-buy-steps" role="tablist" aria-label="Steps">
                  <button type="button" role="tab" aria-selected={step === "device"} className={step === "device" ? "is-on" : ""} onClick={() => setStep("device")}>
                    <span aria-hidden="true">1</span> Device
                  </button>
                  <button type="button" role="tab" aria-selected={step === "products"} className={step === "products" ? "is-on" : ""} onClick={() => continueFlow("more")} disabled={!fits}>
                    <span aria-hidden="true">2</span> Add products
                  </button>
                </div>
              ) : null}
              <button type="button" className="od-icon-btn" onClick={() => setOpen(false)} aria-label="Close"><X size={20} /></button>
            </div>

            {mode !== PRINTABLE_ONLY && step === "products" ? (
              <div className="od-buy-products">
                <OnDemandCoursesPicker embedded onClose={() => setOpen(false)} onChangeDevice={() => setStep("device")} />
              </div>
            ) : (
            <>
            <div className="od-modal-body od-buy-device">
              <div className="od-buy-device-grid">
              <div className="od-buy-device-main">
              {printEnabled && devices.length ? (
                <div className="od-mode-tabs" role="tablist" aria-label="What to buy">
                  <button type="button" role="tab" aria-selected={mode === "device"} className={`od-mode-tab${mode === "device" ? " is-active" : ""}`} onClick={() => { setMode("device"); setNote(""); }}>
                    <Package size={16} aria-hidden="true" /> Device bundle
                  </button>
                  <button type="button" role="tab" aria-selected={mode === PRINTABLE_ONLY} className={`od-mode-tab${mode === PRINTABLE_ONLY ? " is-active" : ""}`} onClick={() => { setMode(PRINTABLE_ONLY); setNote(""); }}>
                    <Printer size={16} aria-hidden="true" /> Printed book only
                  </button>
                </div>
              ) : null}

              {mode === PRINTABLE_ONLY ? (
                <>
                  <p className="od-modal-note">The printed book of this product, no device.</p>
                  <p className="od-label">Binding</p>
                  {bindingCards}
                  <div className="od-qty-row">
                    <span className="od-label">Copies</span>
                    <div className="od-qty">
                      <button type="button" onClick={() => setCopies((n) => Math.max(1, n - 1))} disabled={copies <= 1} aria-label="One copy less"><Minus size={16} /></button>
                      <strong aria-live="polite">{copies}</strong>
                      <button type="button" onClick={() => setCopies((n) => Math.min(MAX_PRINT_COPIES, n + 1))} disabled={copies >= MAX_PRINT_COPIES} aria-label="One copy more"><Plus size={16} /></button>
                    </div>
                  </div>
                  <p className="od-modal-total"><span>Total (incl. GST)</span><strong>{formatRupees(printedPrice(settings, product, binding) * copies)}</strong></p>
                </>
              ) : (
                <>
                  <p className="od-label"><span className="od-step-no">1</span>Device</p>
                  <div className="od-device-grid" role="radiogroup" aria-label="Device">
                    {devices.map((d) => {
                      const Icon = DEVICE_ICONS[d.key] || HardDrive;
                      const active = d.key === deviceKey;
                      return (
                        <button key={d.key} type="button" role="radio" aria-checked={active} className={`od-device${active ? " is-active" : ""}`} onClick={() => chooseDevice(d.key)}>
                          <Icon size={24} aria-hidden="true" />
                          <span>{d.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {device ? (
                    <>
                      <p className="od-label"><span className="od-step-no">2</span>Type</p>
                      <div className="od-pills" role="radiogroup" aria-label="Device type">
                        {device.types.map((t) => {
                          const tooSmall = !typeHolds(t, thisSize);
                          return (
                            <button key={t.key} type="button" role="radio" aria-checked={t.key === typeKey} disabled={tooSmall} title={tooSmall ? "Too small for this product" : undefined} className={`od-pill${t.key === typeKey ? " is-active" : ""}`} onClick={() => chooseType(t.key)}>
                              {t.label}
                            </button>
                          );
                        })}
                      </div>

                      {size && size.inStock === false && settings?.backorderNote ? <p className="od-backorder">{settings.backorderNote}</p> : null}

                      {showPrintAddOn ? (
                        <div className="od-addon">
                          <label className="od-checkline">
                            <input type="checkbox" checked={addPrint} onChange={(e) => setAddPrint(e.target.checked)} />
                            <span>Add the printed book of this product</span>
                          </label>
                          {addPrint ? bindingCards : null}
                        </div>
                      ) : null}
                    </>
                  ) : null}
                </>
              )}

              {note ? <p className="od-note" role="alert">{note}</p> : null}
              </div>
              <aside className="od-buy-summary" aria-label="Your order">
                <h3>Your order</h3>
                <div className="od-buy-summary-item">
                  {product.image ? <img src={product.image} alt="" loading="lazy" /> : <span className="od-buy-summary-thumb" aria-hidden="true" />}
                  <div>
                    <strong>{product.name}</strong>
                    <span>{mode === PRINTABLE_ONLY ? `Printed book · ${binding === "hardbind" ? "Hardbound" : "Softbound"} × ${copies}` : device && type ? `${device.label} · ${type.label}` : "Choose a device"}</span>
                  </div>
                </div>
                {mode === PRINTABLE_ONLY ? (
                  <dl className="od-buy-summary-rows">
                    <div><dt>Printed book × {copies}</dt><dd>{formatRupees(printedPrice(settings, product, binding) * copies)}</dd></div>
                    <div className="is-total"><dt>Total (incl. GST)</dt><dd>{formatRupees(printedPrice(settings, product, binding) * copies)}</dd></div>
                  </dl>
                ) : deviceEstimate && fits ? (
                  <dl className="od-buy-summary-rows">
                    <div><dt>This product</dt><dd>{formatRupees(deviceEstimate.coursesTotal)}</dd></div>
                    <div><dt>{device.label}</dt><dd>{deviceEstimate.devicePrice > 0 ? formatRupees(deviceEstimate.devicePrice) : "Included"}</dd></div>
                    {deviceEstimate.printTotal > 0 ? <div><dt>Printed book</dt><dd>{formatRupees(deviceEstimate.printTotal)}</dd></div> : null}
                    <div className="is-total"><dt>Total (incl. GST)</dt><dd>{formatRupees(deviceEstimate.total)}</dd></div>
                  </dl>
                ) : (
                  <p className="od-buy-summary-hint">Choose a device and its type to see the price.</p>
                )}
                <p className="od-buy-summary-note">Delivery is added at checkout. Delivered within India.</p>
                {mode !== PRINTABLE_ONLY ? <p className="od-buy-summary-next">Want more on the same device? Press <strong>Add more products</strong>.</p> : null}
              </aside>
              </div>
            </div>

            <div className="od-modal-actions">
              {mode === PRINTABLE_ONLY ? (
                <>
                  <button type="button" className="od-btn" onClick={addPrintedToCart} disabled={addingToCart}>{addingToCart ? "Adding…" : "Add to cart"}</button>
                  <button type="button" className="od-btn od-btn-primary" onClick={() => continueFlow()}>Buy printed book</button>
                </>
              ) : (
                <>
                  <button type="button" className="od-btn" onClick={addPrintedToCart} disabled={!fits || addingToCart}>{addingToCart ? "Adding…" : "Add to cart"}</button>
                  <button type="button" className="od-btn" onClick={() => continueFlow("more")} disabled={!fits}>Add more products</button>
                  <button type="button" className="od-btn od-btn-primary" onClick={() => continueFlow("checkout")} disabled={!fits}>Buy now</button>
                </>
              )}
            </div>
            </>
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}

export default OnDemandProduct;
