import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import OnDemandProductExtras from "../components/ondemand/OnDemandProductExtras";
import { goToCheckout } from "../components/ondemand/goToCheckout";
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
  estimateSelection,
  formatRupees,
  loadOnDemandCatalog,
  printedPrice,
  readSelection,
  saveBundleToCart,
  saveSelection,
  largestStorage,
  pickStorage,
  storageGb,
  trailerEmbed,
  setPendingAction,
  takePendingAction
} from "../utils/onDemand";
import { OnDemandCoursesPicker } from "./OnDemandCourses";
import "./Product.css";
import "./OnDemand.css";

const DEVICE_ICONS = { "audio-device": Headphones, pendrive: Usb, ebook: BookOpen };
const NO_IMAGE = "/no-image.webp";
const HELP_PATH = "/faq";
const BINDINGS = ["softbind", "hardbind"];

// The words beside the price, and the price note when every device is free for this product
const PRICE_LABEL = "course content";
const PRICE_LABEL_DEVICE_FREE = "device included";
const PRICE_LABEL_BOOK_ONLY = "printed book"; // sold only as a book: the price is the book's
const deviceFreeNote = (names) =>
  `Inclusive of all taxes. The device (${names}) is included with this product on its own; a bigger size for more products may cost extra. Delivery is added at checkout.`;

/** A type can take this product when its biggest storage size holds it. */
const typeHolds = (type, needGb) => storageGb(largestStorage(type)?.label) >= needGb;

/** The type a device opens with: the one already chosen, else the cheapest one that holds this product. */
const startType = (device, product, preferredKey) => {
  const need = courseSize(product, device);
  const fitting = device.types.filter((t) => typeHolds(t, need));
  const priceOf = (t) => Number(pickStorage(t, need)?.price || 0);
  return fitting.find((t) => t.key === preferredKey) || fitting.reduce((low, t) => (!low || priceOf(t) < priceOf(low) ? t : low), null);
};

/** What a device costs with only this product on it: "₹500", "From ₹500" or "Included"; "" when no type holds it. */
const devicePriceText = (device, product) => {
  const prices = device.types
    .map((t) => pickStorage(t, courseSize(product, device)))
    .filter(Boolean)
    .map((s) => Number(s.price || 0));
  if (!prices.length) return "";
  const lowest = Math.min(...prices);
  if (Math.max(...prices) !== lowest) return `From ${formatRupees(lowest)}`;
  return lowest > 0 ? formatRupees(lowest) : "Included";
};

function OnDemandProduct() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [catalog, setCatalog] = useState(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [coursesOpen, setCoursesOpen] = useState(false); // "Add more products" pop-up
  const [mode, setMode] = useState("device");
  const [deviceKey, setDeviceKey] = useState("");
  const [typeKey, setTypeKey] = useState("");
  const [typeTouched, setTypeTouched] = useState(false); // the customer chose this type themselves
  const [descOpen, setDescOpen] = useState(false);
  const [descCut, setDescCut] = useState(false);
  const descRef = useRef(null);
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

  // Breadcrumb ends in the product's name (OnDemand / <name>), like store product pages
  useEffect(() => {
    if (!product?.name) return undefined;
    window.dispatchEvent(new CustomEvent("dsg:breadcrumb", { detail: { name: product.name, category: "" } }));
    return () => window.dispatchEvent(new CustomEvent("dsg:breadcrumb", { detail: { name: "", category: "" } }));
  }, [product?.name]);
  useDocumentMetadata(product ? `${product.name} | OnDemand` : "OnDemand");

  const devices = useMemo(() => (settings?.devices || []).filter((d) => product && courseFitsDevice(product, d.key)), [settings, product]);
  // Bindings with a price (0 means not set), and the one the printed book starts with: the cheapest
  const bookPrices = BINDINGS.map((b) => ({ b, price: printedPrice(settings, product, b) })).filter((x) => x.price > 0);
  const cheapestBook = bookPrices.reduce((low, x) => (!low || x.price < low.price ? x : low), null);
  const startBinding = cheapestBook?.b || "softbind";
  const printEnabled = settings?.printable?.enabled !== false && product?.printableAvailable === true && bookPrices.length > 0;
  const device = devices.find((d) => d.key === deviceKey);
  const type = device?.types.find((t) => t.key === typeKey);
  // The storage size isn't chosen here: it's the smallest that holds the products picked
  const thisSize = device ? courseSize(product, device) : 0;
  const size = pickStorage(type, thisSize);
  const fits = Boolean(size);
  const showPrintAddOn = printEnabled && device?.key === "audio-device";
  const thisCourse = { product: product?._id, printable: showPrintAddOn && addPrint ? binding : "" };
  // The pop-up's lines and total, from the same estimate as Add products and the cart
  const estimate = fits ? estimateSelection(settings, [product], { mode: "device", deviceKey: device.key, typeKey: type.key, courses: [thisCourse] }) : null;
  // One tile per device: the same estimate the pop-up, Add products and the cart use
  const options = devices.map((d) => {
    const fitting = d.types.filter((t) => typeHolds(t, courseSize(product, d)));
    const chosenHere = d.key === deviceKey;
    const shown = startType(d, product, chosenHere ? typeKey : "");
    if (!shown) return { device: d, fits: false };
    const book = chosenHere && d.key === "audio-device" && printEnabled && addPrint ? binding : "";
    const of = (t) => estimateSelection(settings, [product], { mode: "device", deviceKey: d.key, typeKey: t.key, courses: [{ product: product._id, printable: book }] });
    const est = of(shown);
    const lowest = fitting.every((t) => of(t).total >= est.total);
    const varies = fitting.some((t) => of(t).total !== est.total);
    return { device: d, fits: true, type: shown, est, from: varies && lowest && !(chosenHere && typeTouched), severalTypes: d.types.length > 1, varies };
  });
  const buyable = options.filter((o) => o.fits);
  const cheapestDevice = buyable.length ? Math.min(...buyable.map((o) => o.est.devicePrice)) : 0;

  // Start from the last choice made in this tab (also after Back or logging in), once the catalogue is here
  // (set while rendering, as React advises for "reset state when something changes", so nothing flashes)
  const [startedFor, setStartedFor] = useState("");
  if (product && startedFor !== product._id) {
    setStartedFor(product._id);
    const saved = readSelection();
    const own = saved?.mode === PRINTABLE_ONLY && printEnabled ? saved.courses.find((c) => c.product === product._id) : null;
    const fitting = devices.filter((d) => startType(d, product));
    const d = fitting.find((x) => x.key === saved?.deviceKey) || fitting[0];
    setDeviceKey(d?.key || "");
    setTypeKey(d ? startType(d, product, d.key === saved?.deviceKey ? saved.typeKey : "").key : "");
    setTypeTouched(Boolean(d && d.key === saved?.deviceKey && typeHolds(d.types.find((t) => t.key === saved.typeKey), courseSize(product, d))));
    setMode(own || !d ? PRINTABLE_ONLY : "device");
    setBinding(bookPrices.some((x) => x.b === own?.printable) ? own.printable : startBinding);
    setCopies(Math.min(Math.max(Number(own?.quantity) || 1, 1), MAX_PRINT_COPIES));
    setAddPrint(false);
    setMediaIndex(0);
    setDescOpen(false);
  }

  const chooseDevice = (key) => {
    const d = devices.find((x) => x.key === key);
    if (!d) return;
    setDeviceKey(d.key);
    if (d.key !== deviceKey) {
      setTypeKey((startType(d, product) || d.types[0])?.key || "");
      setTypeTouched(false);
    }
    if (d.key !== "audio-device") setAddPrint(false);
    setNote("");
  };

  const chooseType = (key) => {
    const t = device?.types.find((x) => x.key === key);
    if (!t) return;
    setTypeKey(t.key);
    setTypeTouched(true);
    setNote("");
  };

  const openPurchase = () => {
    setNote("");
    setOpen(true);
  };

  // The buy bar shows while the main buy button is off screen. At 900px and below CSS hides that
  // button, so the bar is always on there
  const [buyBoxEl, setBuyBoxEl] = useState(null);
  const [showBuyBar, setShowBuyBar] = useState(false);
  useEffect(() => {
    if (!buyBoxEl || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(([entry]) => setShowBuyBar(!entry.isIntersecting), { threshold: 0, rootMargin: "-110px 0px 0px 0px" });
    observer.observe(buyBoxEl);
    return () => observer.disconnect();
  }, [buyBoxEl]);
  const barOn = showBuyBar && Boolean(buyBoxEl); // no button (not available) means no bar
  useEffect(() => {
    document.body.classList.toggle("product-buybar-open", barOn);
    return () => document.body.classList.remove("product-buybar-open");
  }, [barOn]);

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

  // "Read more" only when a paragraph is really cut
  useEffect(() => {
    const el = descRef.current;
    if (!el || descOpen) return undefined;
    const measure = () => setDescCut([...el.children].some((p) => p.scrollHeight > p.clientHeight + 2));
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [product, descOpen]);

  // Lets OnDemand.css move the WhatsApp and chat buttons into the bar on this page only
  useEffect(() => {
    if (!product) return undefined;
    document.body.classList.add("od-pd-on");
    return () => document.body.classList.remove("od-pd-on");
  }, [product]);

  // Printed books can go to the cart (paid later, on their own checkout)
  const addPrintedToCart = async () => {
    if (!token) {
      setPendingAction({ type: "cart", from: "product", productId: product._id, binding, copies });
      navigate(`/login?redirect=${encodeURIComponent(`/ondemand/${product._id}`)}`);
      return;
    }
    setAddingToCart(true);
    setNote("");
    try {
      await saveBundleToCart(axios, token, { mode: PRINTABLE_ONLY, sourceProduct: product._id, courses: [{ product: product._id, printable: binding, quantity: copies }] });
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
      goToCheckout(navigate, token);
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
    if (next === "checkout") {
      saveSelection({ mode: "device", deviceKey: device.key, typeKey: type.key, sourceProduct: product._id, courses: [thisCourse] });
      goToCheckout(navigate, token);
      return;
    }
    // Keep other products already picked for the same device and type
    const saved = readSelection();
    const sameDevice = saved && saved.mode !== PRINTABLE_ONLY && saved.deviceKey === device.key && saved.typeKey === type.key;
    const others = sameDevice ? saved.courses.filter((c) => c.product !== product._id) : [];
    saveSelection({ mode: "device", deviceKey: device.key, typeKey: type.key, sourceProduct: product._id, courses: [thisCourse, ...others] });
    setOpen(false);
    setCoursesOpen(true);
  };

  // Back from logging in after "Add to cart" as a guest: finish adding it
  useEffect(() => {
    if (!token || !product) return;
    const pending = takePendingAction("cart", (a) => a.from === "product" && a.productId === product._id);
    if (!pending) return;
    if (!printEnabled) {
      showToast(`A printed book isn't available for "${product.name}".`, "error");
      return;
    }
    const quantity = Math.min(Math.max(Number(pending.copies) || 1, 1), MAX_PRINT_COPIES);
    // The binding they chose, or the one on sale now if that one no longer has a price
    const chosen = BINDINGS.includes(pending.binding) && printedPrice(settings, product, pending.binding) > 0 ? pending.binding : startBinding;
    saveBundleToCart(axios, token, {
      mode: PRINTABLE_ONLY,
      sourceProduct: product._id,
      courses: [{ product: product._id, printable: chosen, quantity }]
    })
      .then(() => {
        showToast("Added to your cart");
        navigate("/cart?tab=ondemand");
      })
      .catch((err) => showToast(err?.response?.data?.message || "Could not add it to the cart. Please try again.", "error"));
  }, [token, product, settings, printEnabled, startBinding, navigate, showToast]);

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

  const canBuy = buyable.length > 0 || printEnabled;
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
      if (result === "login") showToast("Please sign in to save items to your wishlist.", "info", 3500);
      else showToast(result === "added" ? "Added to wishlist" : "Removed from wishlist");
    } catch {
      showToast("Couldn't update your wishlist. Please try again.", "error");
    }
  };
  const about = Array.isArray(product.aboutPoints) ? product.aboutPoints.filter(Boolean) : [];
  const bindingCards = (
    <div className="od-binding-cards" role="radiogroup" aria-label="Binding">
      {bookPrices.map(({ b, price }) => (
        <button key={b} type="button" role="radio" aria-checked={binding === b} className={`od-binding${binding === b ? " is-active" : ""}`} onClick={() => setBinding(b)}>
          <Printer size={18} aria-hidden="true" />
          <strong>{BINDING_LABELS[b]}</strong>
          <span>{b === "hardbind" ? "Durable hard cover" : "Flexible paperback"}</span>
          <em>{formatRupees(price)}</em>
        </button>
      ))}
    </div>
  );

  // Say plainly that this is the course content only and the device is charged on top
  const deviceNames = buyable.map((o) => o.device.label).filter(Boolean);
  const deviceWord = deviceNames.length > 1 ? `${deviceNames.slice(0, -1).join(", ")} or ${deviceNames[deviceNames.length - 1]}` : deviceNames[0] || "";
  const priceNote = deviceWord
    ? `Inclusive of all taxes. This is the price of the course content; the device (${deviceWord}) is priced separately in the next step${cheapestDevice > 0 ? `, from ${formatRupees(cheapestDevice)}` : ""}. Delivery is added at checkout.`
    : "Inclusive of all taxes. Delivery is added at checkout.";

  // Every device that fits is free for this product: the usual note would say it's priced separately
  const allFree = buyable.length > 0 && buyable.every((o) => !o.varies && o.est.devicePrice === 0);
  const noteText = allFree ? deviceFreeNote(deviceWord) : priceNote;
  // "From" only when the two bindings cost different amounts; the tile and a book-only page's top price share it
  const bookPriceText = cheapestBook ? `${bookPrices.some((x) => x.price !== cheapestBook.price) ? "From " : ""}${formatRupees(cheapestBook.price)}` : "";
  const bookTouched = binding !== startBinding || copies > 1;
  const bookOnly = printEnabled && !buyable.length;

  // The choices: one per device, then the printed book
  const tiles = [
    ...options.map((o) => ({
      key: o.device.key,
      label: o.device.label,
      Icon: DEVICE_ICONS[o.device.key] || HardDrive,
      off: !o.fits,
      price: o.fits ? `${o.from ? "From " : ""}${formatRupees(o.est.total)}` : "",
      line: !o.fits ? "Too small for this product" : o.est.devicePrice > 0 ? `Course + device ${formatRupees(o.est.devicePrice)}` : "Course, device included",
      extra: o.fits && o.est.printTotal > 0 ? `+ ${BINDING_LABELS[binding].toLowerCase()} book ${formatRupees(o.est.printTotal)}` : "",
      type: o.fits && o.severalTypes && typeTouched && o.device.key === deviceKey ? o.type.label : "",
      warn: o.fits && o.est.size.inStock === false ? settings?.backorderNote || "" : "",
      buy: `Buy with ${o.device.label}`
    })),
    ...(printEnabled ? [{
      key: PRINTABLE_ONLY,
      label: "Printed book",
      Icon: BookOpen,
      price: bookTouched ? formatRupees(printedPrice(settings, product, binding) * copies) : bookPriceText,
      line: bookTouched ? `${BINDING_LABELS[binding]}${copies > 1 ? `, ${copies} copies` : ""}` : "Book only, no device",
      buy: "Buy printed book"
    }] : [])
  ];
  const enabledTiles = tiles.filter((t) => !t.off);
  const picked = enabledTiles.find((t) => t.key === (mode === PRINTABLE_ONLY ? PRINTABLE_ONLY : deviceKey)) || enabledTiles[0];
  const choose = (key) => {
    if (key === PRINTABLE_ONLY) { setMode(PRINTABLE_ONLY); setNote(""); return; }
    setMode("device");
    chooseDevice(key);
  };
  // Arrows, Home and End move the choice, as in any radio group
  const onTileKey = (event) => {
    const at = enabledTiles.findIndex((t) => t.key === picked.key);
    const last = enabledTiles.length - 1;
    const next = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: last }[event.key];
    if (next === undefined || last < 1) return;
    event.preventDefault();
    const tile = enabledTiles[next < 0 ? last : next > last ? 0 : next];
    choose(tile.key);
    event.currentTarget.querySelector(`[data-key="${tile.key}"]`)?.focus();
  };
  const buy = () => { choose(picked.key); openPurchase(); };
  const paragraphs = String(product.description || "").split(/\n+/).map((x) => x.trim()).filter(Boolean);
  const filterByCategory = () => {
    try {
      sessionStorage.setItem("dsg_ondemand_filters", JSON.stringify({ picked: { categories: [product.category], levels: [], genres: [] }, sort: "featured" }));
    } catch {
      // Storage blocked: the full list opens
    }
  };
  const arrives = deliveryText ? `Usually arrives in ${deliveryText} days, anywhere in India.` : "Delivered anywhere in India.";

  return (
    <>
      <div className={"od-product-page od-pd" + (canBuy ? " has-bar" : "")}>
        <div className="od-pd-hero">
          <div className="od-pd-gallery">
            <div className="od-pd-frame">
              {active.kind === "trailer" ? (
                active.type === "iframe" ? (
                  <iframe src={active.src} title={`${product.name} trailer`} loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowFullScreen />
                ) : active.type === "video" ? (
                  <video controls preload="metadata"><source src={active.src} /></video>
                ) : (
                  <a className="od-pd-trailer-link" href={active.src} target="_blank" rel="noreferrer"><PlayCircle size={22} aria-hidden="true" /> Open the trailer</a>
                )
              ) : (
                <img src={active.src} alt={product.name} width="800" height="450" loading="eager" decoding="async" onError={(e) => { if (!e.currentTarget.src.endsWith(NO_IMAGE)) e.currentTarget.src = NO_IMAGE; }} />
              )}
            </div>
            {media.length > 1 ? (
              <div className="od-pd-thumbs">
                {media.map((m, i) => (
                  <button key={`${m.src}-${i}`} type="button" className={`od-pd-thumb${m.kind === "trailer" ? " is-trailer" : ""}${i === mediaIndex ? " is-on" : ""}`} aria-pressed={i === mediaIndex} aria-label={m.kind === "trailer" ? "Play the product trailer" : `Show picture ${i + 1}`} onClick={() => setMediaIndex(i)}>
                    {m.kind === "image" || m.thumb ? <img src={m.kind === "image" ? m.src : m.thumb} alt="" loading="lazy" decoding="async" /> : <PlayCircle size={24} aria-hidden="true" />}
                    {m.kind === "trailer" ? <span>Trailer</span> : null}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div className="od-pd-info">
            <div className={"od-pd-titlerow" + (media.length > 1 || active.kind === "trailer" ? " has-media" : "")}>
              <h1>{product.name}</h1>
              <button type="button" className={"od-pd-heart" + (isWishlisted ? " is-on" : "")} onClick={toggleWishlist} aria-label={isWishlisted ? "Remove from wishlist" : "Add to wishlist"}>
                <Heart size={20} fill={isWishlisted ? "currentColor" : "none"} aria-hidden="true" />
              </button>
            </div>
            {product.category || product.teacherName || product.level || product.genre ? (
              <p className="od-pd-meta">
                {product.category ? <Link to="/ondemand" onClick={filterByCategory}>{product.category}</Link> : null}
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

            <div className="od-pd-price">
              <p className="od-pd-amount">
                <strong>{bookOnly ? bookPriceText : formatRupees(product.price)}</strong>
                <span>{allFree ? PRICE_LABEL_DEVICE_FREE : bookOnly ? PRICE_LABEL_BOOK_ONLY : PRICE_LABEL}</span>
                {mrp && !bookOnly ? <em>{product.onSale && Number(product.regularPrice) === mrp ? "Regular price" : "M.R.P."}: <s>{formatRupees(mrp)}</s> ({offPercent}% off)</em> : null}
              </p>
              {product.onSale && product.saleEnd && !bookOnly ? <p className="od-sale-ends">Sale price until {new Date(product.saleEnd).toLocaleDateString("en-IN", { day: "numeric", month: "long" })}</p> : null}
            </div>

            <div className="od-pd-buy">
              {canBuy ? (
                <>
                  {tiles.length > 1 ? <p className="od-pd-choose" id="od-pd-choose">How would you like it?</p> : null}
                  <div className="od-pd-tiles" {...(tiles.length > 1 ? { role: "radiogroup", "aria-labelledby": "od-pd-choose", onKeyDown: onTileKey } : {})}>
                    {tiles.map((t) => {
                      const on = picked.key === t.key;
                      const body = (
                        <>
                          <span className="od-pd-tile-name"><t.Icon size={20} aria-hidden="true" />{t.label}</span>
                          {t.price ? <strong className="od-pd-tile-price">{t.price}</strong> : null}
                          <small>{t.line}</small>
                          {t.extra ? <small>{t.extra}</small> : null}
                          {t.type ? <small>Type: {t.type}</small> : null}
                          {t.warn ? <small className="is-warn">{t.warn}</small> : null}
                        </>
                      );
                      return tiles.length > 1 ? (
                        <button key={t.key} type="button" role="radio" data-key={t.key} aria-checked={on} aria-disabled={t.off || undefined} tabIndex={on ? 0 : -1} className={"od-pd-tile" + (on ? " is-on" : "") + (t.off ? " is-off" : "")} onClick={() => !t.off && choose(t.key)}>{body}</button>
                      ) : <div key={t.key} data-key={t.key} className="od-pd-tile is-only">{body}</div>;
                    })}
                  </div>
                  <button ref={setBuyBoxEl} type="button" className="od-pd-go" onClick={buy}>{picked.buy}</button>
                  <p className="od-pd-hint">{picked.key === PRINTABLE_ONLY ? bookPrices.length > 1 ? "Choose softbound or hardbound next." : "Choose the number of copies next." : "See the total next. You can add more products to the same device."}</p>
                </>
              ) : <button type="button" className="od-pd-go is-shown" disabled>Not available right now</button>}
              <p className="od-pd-note tax-note">{noteText}</p>
              {canBuy && !picked.warn ? <p className="od-pd-arrives"><Package size={18} aria-hidden="true" />{arrives}</p> : null}
            </div>
          </div>

          <section className="od-pd-facts od-pd-get" aria-labelledby="od-pd-get-title">
            <h2 id="od-pd-get-title">What you get</h2>
            <dl>
              <dt>Loaded on</dt><dd>{deviceWord || "Not available on a device"}</dd>
              {printEnabled ? <><dt>Printed book</dt><dd>{bookPrices.map((x, n) => `${n ? BINDING_LABELS[x.b].toLowerCase() : BINDING_LABELS[x.b]} ${formatRupees(x.price)}`).join(", ")}</dd></> : null}
              <dt>Delivery</dt><dd>{deviceWord ? "We prepare the device with your products and deliver it within India" : "Within India"}</dd>
            </dl>
          </section>
        </div>

        {/* Buy bar. 900px and below: always there. Wider: while the main button is off screen */}
        {canBuy ? (
          <div className={"product-buybar od-pd-bar" + (barOn ? " is-visible" : "")} aria-hidden={!barOn} role="region" aria-label="Quick buy">
            <div className="product-buybar-inner">
              {product.image ? <img src={product.image} alt="" className="product-buybar-img" /> : null}
              <div className="product-buybar-info">
                <strong className="product-buybar-name">{product.name}</strong>
                <span className="od-pd-bar-price"><strong>{picked.price}</strong><small>{picked.label}</small></span>
              </div>
              <button type="button" className="od-pd-bar-go" tabIndex={barOn ? 0 : -1} onClick={buy}>{picked.buy}</button>
            </div>
          </div>
        ) : null}

        <div className="od-pd-body">
          {paragraphs.length ? (
            <section className={"od-pd-sec od-pd-wide od-pd-desc" + (paragraphs.length === 2 ? " is-two" : "")} aria-labelledby="od-pd-about-title">
              <h2 id="od-pd-about-title">About this product</h2>
              <div ref={descRef} id="od-pd-about" className={"od-pd-paras" + (descOpen ? "" : " is-cut")}>{paragraphs.map((x, n) => <p key={n}>{x}</p>)}</div>
              {descCut || descOpen ? <button type="button" className="od-pd-more" aria-expanded={descOpen} aria-controls="od-pd-about" onClick={() => setDescOpen((v) => !v)}>{descOpen ? "Show less" : "Read more"}</button> : null}
            </section>
          ) : null}
          {about.length ? (
            <section className="od-pd-sec od-pd-wide" aria-labelledby="od-pd-points-title">
              <h2 id="od-pd-points-title">Product details</h2>
              <ul className="od-pd-points">{about.map((x, n) => <li key={n}>{x.replace(/^[\s•·–-]+/, "")}</li>)}</ul>
            </section>
          ) : null}
          {canBuy ? (
            <section className="od-pd-sec od-pd-wide od-pd-how" id="how-it-works" aria-labelledby="od-pd-how-title">
              <h2 id="od-pd-how-title">How OnDemand works</h2>
              <ol className="od-pd-steps">
                {deviceWord ? (
                  <>
                    <li><strong>Choose a device</strong><span>{deviceWord}.</span></li>
                    <li><strong>Add more products (optional)</strong><span>They all go on one device, and we pick the right size for you.</span></li>
                  </>
                ) : <li><strong>{bookPrices.length > 1 ? "Choose the binding" : "Choose the number of copies"}</strong><span>{bookPrices.map((x, n) => (n ? BINDING_LABELS[x.b].toLowerCase() : BINDING_LABELS[x.b])).join(" or ")}.</span></li>}
                <li><strong>Review and pay</strong><span>See the full price with GST before you pay securely with Razorpay.</span></li>
                <li><strong>{deviceWord ? "We load and deliver it" : "We deliver it"}</strong><span>{arrives} Track it in My Orders.</span></li>
              </ol>
              <p className="od-pd-help">Questions? See <Link to={HELP_PATH}>Help &amp; FAQs</Link>.</p>
            </section>
          ) : null}
          <section className="od-pd-sec od-pd-facts" aria-labelledby="od-pd-policy-title">
            <h2 id="od-pd-policy-title">Seller &amp; policies</h2>
            <dl>
              <dt>Price</dt><dd>Prices include all taxes (GST). Delivery is charged by weight and shown before you pay.</dd>
              <dt>Delivery</dt><dd>Within India. We email you when your order is on its way.</dd>
              <dt>Returns &amp; refunds</dt><dd><Link to="/shipping-refund-policy">Read the shipping, cancellation, returns and refund policy</Link></dd>
              <dt>Customer care</dt><dd><Link to="/contact">Contact us</Link> · <Link to="/faq">Frequently asked questions</Link></dd>
            </dl>
          </section>
          <OnDemandProductExtras product={product} products={catalog.products} printable={printEnabled} />
        </div>
      </div>

      {open ? (
        <div className="od-modal-backdrop" role="presentation" onClick={() => setOpen(false)}>
          <div className="od-modal" role="dialog" aria-modal="true" aria-labelledby="od-modal-title" onClick={(e) => e.stopPropagation()}>
            <div className="od-modal-head">
              <h2 id="od-modal-title">{mode === PRINTABLE_ONLY ? "Printed book" : "Set up your device"}</h2>
              <button type="button" className="od-icon-btn" onClick={() => setOpen(false)} aria-label="Close"><X size={20} /></button>
            </div>

            <div className="od-modal-body">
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
                  <p className="od-label">Device</p>
                  <div className="od-device-grid" role="radiogroup" aria-label="Device">
                    {devices.map((d) => {
                      const Icon = DEVICE_ICONS[d.key] || HardDrive;
                      const active = d.key === deviceKey;
                      const priceText = devicePriceText(d, product);
                      return (
                        <button key={d.key} type="button" role="radio" aria-checked={active} className={`od-device${active ? " is-active" : ""}`} onClick={() => chooseDevice(d.key)}>
                          <Icon size={24} aria-hidden="true" />
                          <span>{d.label}</span>
                          <span className={priceText ? "od-device-price" : "od-device-too-small"}>{priceText || "Too small for this product"}</span>
                        </button>
                      );
                    })}
                  </div>

                  {device ? (
                    <>
                      {device.types.length > 1 ? (
                        <>
                          <p className="od-label">Type</p>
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
                        </>
                      ) : null}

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

                      {estimate ? (
                        <ul className="od-modal-lines" aria-label="What you pay for">
                          <li><span>This product</span><strong>{formatRupees(estimate.coursesTotal)}</strong></li>
                          <li>
                            <span>{device.label} · {type.label} ({size.label})</span>
                            <strong>{estimate.devicePrice > 0 ? formatRupees(estimate.devicePrice) : "Included"}</strong>
                          </li>
                          {thisCourse.printable ? <li><span>Printed book ({BINDING_LABELS[binding]})</span><strong>{formatRupees(estimate.printTotal)}</strong></li> : null}
                        </ul>
                      ) : null}
                    </>
                  ) : null}
                </>
              )}

              {note ? <p className="od-note" role="alert">{note}</p> : null}
            </div>

            {mode !== PRINTABLE_ONLY ? (
              <div className="od-modal-sum" aria-live="polite">
                {estimate ? (
                  <>
                    <p className="od-modal-sum-total"><span>Total (incl. GST)</span><strong>{formatRupees(estimate.total)}</strong></p>
                    <p className="od-modal-sum-note">Delivery is added at checkout.</p>
                  </>
                ) : device ? (
                  <p>This product doesn't fit on this device. Please choose another.</p>
                ) : null}
              </div>
            ) : null}

            <div className="od-modal-actions">
              {mode === PRINTABLE_ONLY ? (
                <>
                  <button type="button" className="od-btn" onClick={addPrintedToCart} disabled={addingToCart}>{addingToCart ? "Adding…" : "Add to cart"}</button>
                  <button type="button" className="od-btn od-btn-primary" onClick={() => continueFlow()}>Buy printed book</button>
                </>
              ) : (
                <>
                  <button type="button" className="od-btn" onClick={() => continueFlow("more")} disabled={!fits}>Add more products</button>
                  <button type="button" className="od-btn od-btn-primary" onClick={() => continueFlow("checkout")} disabled={!fits}>Buy now</button>
                </>
              )}
            </div>
          </div>
        </div>
      ) : null}
      {coursesOpen ? <OnDemandCoursesPicker asDialog onClose={() => setCoursesOpen(false)} /> : null}
    </>
  );
}

export default OnDemandProduct;
