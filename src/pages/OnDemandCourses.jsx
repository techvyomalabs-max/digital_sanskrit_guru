import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../hooks/useAuth";
import { Link, Navigate, useNavigate } from "react-router-dom";
import axios from "axios";
import { BookOpen, Check, ChevronDown, ChevronUp, HardDrive, Plus, Search, X } from "lucide-react";
import { searchOnDemand, suggestOnDemand } from "../utils/onDemandSearch";
import { useDocumentMetadata } from "../hooks/useDocumentMetadata";
import {
  BINDING_LABELS,
  PRINTABLE_ONLY,
  courseFitsDevice,
  courseSize,
  estimateSelection,
  formatRupees,
  loadOnDemandCatalog,
  onDemandProductPath,
  pickStorage,
  printedPrice,
  readSelection,
  saveBundleToCart,
  setPendingAction,
  takePendingAction,
  deliveryWindow,
  formatWindow,
  saveSelection } from "../utils/onDemand";
import OnDemandSteps from "../components/ondemand/OnDemandSteps";
import { goToCheckout } from "../components/ondemand/goToCheckout";
import "./OnDemand.css";

const NO_IMAGE = "/no-image.webp";
const PAGE_SIZE = 30;
const SHEET_WIDTH = "(max-width: 900px)"; // same as in OnDemand.css: here the bundle is a sheet, not a side panel
const SORTS = [
  ["recommended", "Recommended"],
  ["name", "Name A–Z"],
  ["price-low", "Price: low to high"],
  ["price-high", "Price: high to low"],
  ["size", "Smallest first"]
];

// Step 2: the device is already chosen on the product page; add the other products that fit.
// The list can be searched, filtered by category and sorted, and is shown 30 at a time: cards on
// computers, rows on phones and tablets (CSS only). The bundle has the device, what's chosen, the
// total, Checkout and Save to cart (there is no separate review page). It sits at the side, or on
// phones and tablets opens as a sheet from the bottom bar.
// Shown as its own page (/ondemand/courses) or, from a product page, as a pop-up (asDialog).
export function OnDemandCoursesPicker({ asDialog = false, onClose, onCheckout, onChangeDevice } = {}) {
  const navigate = useNavigate();
  const { token } = useAuth();
  const [saving, setSaving] = useState(false);
  const [saved] = useState(readSelection);
  const [catalog, setCatalog] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0); // how often "Try again" was pressed
  const [picked, setPicked] = useState(() => Object.fromEntries((saved?.courses || []).map((c) => [c.product, c.printable || ""])));
  const [query, setQuery] = useState("");
  const [cats, setCats] = useState([]); // categories picked; none = all
  const [sort, setSort] = useState("recommended");
  const [shown, setShown] = useState(PAGE_SIZE);
  const [note, setNote] = useState("");
  const [sheetOpen, setSheetOpen] = useState(false); // the bundle, on phones and tablets
  const titleRef = useRef(null);
  const bundleRef = useRef(null);
  const bundleTitleRef = useRef(null);
  const openSheetRef = useRef(null); // the price in the bottom bar
  const sheetWasOpen = useRef(false);
  const removedAt = useRef(-1); // place in the bundle of the product just removed there

  useEffect(() => {
    let active = true;
    loadOnDemandCatalog(axios, { fresh: attempt > 0 })
      .then((data) => active && setCatalog(data))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [attempt]);

  useEffect(() => {
    if (asDialog) return undefined;
    document.body.classList.add("od-mobile-bar-on");
    return () => document.body.classList.remove("od-mobile-bar-on");
  }, [asDialog]);

  // Escape closes the bundle sheet first, then the pop-up. Tab stays inside the open sheet:
  // the store's header and the page behind the pop-up can't be made inert from here.
  useEffect(() => {
    const onKey = (event) => {
      if (event.key === "Tab" && sheetOpen && bundleRef.current) {
        const stops = [...bundleRef.current.querySelectorAll("button:not(:disabled), a[href], select")];
        const at = stops.indexOf(document.activeElement);
        const inside = bundleRef.current.contains(document.activeElement);
        if (event.shiftKey ? at <= 0 : !inside || at === stops.length - 1) {
          event.preventDefault();
          stops[event.shiftKey ? stops.length - 1 : 0]?.focus();
        }
        return;
      }
      if (event.key !== "Escape") return;
      if (sheetOpen) setSheetOpen(false);
      else if (asDialog) onClose?.();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [asDialog, onClose, sheetOpen]);

  // Under a pop-up or the sheet, the page doesn't scroll and the chat buttons are hidden.
  // One effect for both, so closing the sheet inside the pop-up doesn't unlock the page.
  const covered = asDialog || sheetOpen;
  useEffect(() => {
    if (!covered) return undefined;
    document.body.classList.add("od-modal-open", "od-pick-open");
    return () => document.body.classList.remove("od-modal-open", "od-pick-open");
  }, [covered]);

  // The sheet becomes the side panel when the window grows
  useEffect(() => {
    const narrow = window.matchMedia(SHEET_WIDTH);
    const onChange = () => !narrow.matches && setSheetOpen(false);
    narrow.addEventListener("change", onChange);
    return () => narrow.removeEventListener("change", onChange);
  }, []);

  // Keyboard focus: into the sheet when it opens, back to the price when it closes
  const ready = Boolean(catalog);
  useEffect(() => {
    if (sheetOpen) bundleTitleRef.current?.focus();
    else if (sheetWasOpen.current) openSheetRef.current?.focus();
    sheetWasOpen.current = sheetOpen;
  }, [sheetOpen, ready]);

  // After Remove in the bundle: to the next product's Remove, else the one before, else the heading
  useEffect(() => {
    if (removedAt.current < 0) return;
    const buttons = bundleRef.current?.querySelectorAll(".od-pick-remove") || [];
    (buttons[Math.min(removedAt.current, buttons.length - 1)] || bundleTitleRef.current)?.focus();
    removedAt.current = -1;
  }, [picked]);

  const openSheet = useCallback(() => window.matchMedia(SHEET_WIDTH).matches && setSheetOpen(true), []);
  // Messages are shown in the bundle: open it on phones and tablets, or nobody would see them
  const showNote = useCallback((text) => {
    setNote(text);
    openSheet();
  }, [openSheet]);

  // Back from logging in after "Save to cart" as a guest: save it now
  useEffect(() => {
    if (!token || !saved || saved.mode === PRINTABLE_ONLY) return;
    if (!takePendingAction("cart", (a) => a.from === "courses")) return;
    saveBundleToCart(axios, token, saved)
      .then(() => navigate("/cart?tab=ondemand"))
      .catch((err) => showNote(err?.response?.data?.message || "Could not save the bundle. Please try again."));
  }, [token, saved, navigate, showNote]);

  const settings = catalog?.settings;
  const products = useMemo(() => catalog?.products || [], [catalog]);
  const selection = useMemo(
    () => (saved ? { ...saved, courses: Object.entries(picked).map(([product, printable]) => ({ product, printable })) } : null),
    [saved, picked]
  );
  // No bundle yet (a direct link, or Back after paying): an empty one, until the redirect below runs
  const est = useMemo(() => estimateSelection(settings, products, selection || {}), [settings, products, selection]);
  const { device, type, size, usedGb, capacity, total } = est;
  const fitting = useMemo(() => (device ? products.filter((p) => courseFitsDevice(p, device.key)) : []), [products, device]);
  const categories = useMemo(
    () => [...new Set(fitting.map((p) => String(p.category || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [fitting]
  );
  const isPickedId = (id) => Object.prototype.hasOwnProperty.call(picked, id);
  const q = query.trim();
  const browse = useMemo(() => {
    let list = fitting;
    if (cats.length) list = list.filter((p) => cats.includes(String(p.category || "").trim()));
    // DSG's search: typos, spelling variants (Gita / Geeta), Devanagari; best match first
    list = searchOnDemand(list, q);
    const by = {
      name: (a, b) => String(a.name).localeCompare(String(b.name)),
      "price-low": (a, b) => Number(a.price) - Number(b.price),
      "price-high": (a, b) => Number(b.price) - Number(a.price),
      size: (a, b) => courseSize(a, device) - courseSize(b, device)
    }[sort];
    return by ? [...list].sort(by) : list;
  }, [fitting, cats, q, sort, device]);
  const suggestion = useMemo(() => (q && !browse.length ? suggestOnDemand(fitting, q) : null), [fitting, q, browse.length]);
  const visible = browse.slice(0, shown);
  const resetPaging = () => setShown(PAGE_SIZE);
  const printAllowed = settings?.printable?.enabled !== false && device?.key === "audio-device";
  const chosenCount = est.courses.length;
  const categoryCounts = useMemo(() => {
    const map = {};
    fitting.forEach((p) => {
      const c = String(p.category || "").trim();
      if (c) map[c] = (map[c] || 0) + 1;
    });
    return map;
  }, [fitting]);

  if (!saved || saved.mode === PRINTABLE_ONLY) return <Navigate to="/ondemand" replace />;

  const title = asDialog
    ? <h2 id="od-courses-dialog-title" className="od-pick-title" ref={titleRef} tabIndex={-1}>Add more products</h2>
    : <h1 className="od-pick-title" ref={titleRef} tabIndex={-1}>Add more products</h1>;
  const closeButton = asDialog ? <button type="button" className="od-icon-btn" onClick={onClose} aria-label="Close"><X size={22} /></button> : null;
  const headClass = `od-pick-head${asDialog ? " od-courses-panel-head" : ""}`;
  const frame = (content) => (asDialog ? (
    <div className="od-modal-backdrop od-courses-dialog" onClick={(e) => e.target === e.currentTarget && onClose?.()}>
      <div role="dialog" aria-modal="true" aria-labelledby="od-courses-dialog-title" className="od-courses-dialog-box">
        {content}
      </div>
    </div>
  ) : content);

  const tryAgain = () => {
    setFailed(false);
    setAttempt((n) => n + 1);
    titleRef.current?.focus(); // the button goes away
  };

  // Loading, or it failed: the same frame, without search, bundle or bottom bar
  if (!catalog) {
    return frame(
      <div className={`od-page od-pick ${asDialog ? "od-courses-panel" : "od-pick-page"}`}>
        {asDialog ? null : <OnDemandSteps current={2} />}
        <div className="od-pick-shell">
          <header className={headClass}><div>{title}</div>{closeButton}</header>
          <div className="od-pick-cols is-loading">
            <section className="od-pick-browse" aria-label="Products">
              {failed ? (
                <div className="od-pick-none" role="alert">
                  <p>We couldn't load the products. Please check your connection and try again.</p>
                  <button type="button" className="od-pick-soft-btn" onClick={tryAgain}>Try again</button>
                </div>
              ) : (
                <>
                  <p className="od-pick-live" role="status">Loading products…</p>
                  <ul className="od-pick-list" aria-hidden="true">
                    {Array.from({ length: 8 }, (_, i) => <li key={i} className="od-pick-item is-loading"><span className="od-pick-thumb" /></li>)}
                  </ul>
                </>
              )}
            </section>
          </div>
        </div>
      </div>
    );
  }
  if (!device || !type) return <Navigate to="/ondemand" replace />;

  const toggle = (p) => {
    setNote("");
    if (Object.prototype.hasOwnProperty.call(picked, p._id)) {
      setPicked((prev) => {
        const next = { ...prev };
        delete next[p._id];
        return next;
      });
      return;
    }
    if (usedGb + courseSize(p, device) > capacity) {
      showNote("That won't fit on this device with your other products. Remove a product, or change to a device that holds more.");
      return;
    }
    setPicked((prev) => ({ ...prev, [p._id]: "" }));
  };

  const checkout = () => {
    if (!chosenCount) {
      showNote("Add at least one product.");
      return;
    }
    saveSelection(selection);
    // Opened from the checkout page: just close, and the checkout picks up the new bundle
    if (onCheckout) {
      onCheckout(selection);
      return;
    }
    goToCheckout(navigate, token);
  };

  // Saved to the account's cart; paid later on its own checkout
  const saveToCart = async () => {
    if (!chosenCount) {
      showNote("Add at least one product.");
      return;
    }
    saveSelection(selection);
    if (!token) {
      setPendingAction({ type: "cart", from: "courses" });
      navigate("/login?redirect=/ondemand/courses");
      return;
    }
    setSaving(true);
    setNote("");
    try {
      await saveBundleToCart(axios, token, selection);
      navigate("/cart?tab=ondemand");
    } catch (err) {
      showNote(err?.response?.data?.message || "Could not save the bundle. Please try again.");
      setSaving(false);
    }
  };

  const toggleCategory = (c) => {
    setCats((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]));
    resetPaging();
  };
  const allCategories = () => {
    if (!cats.length) return;
    setCats([]);
    resetPaging();
  };

  // The printed books offered for a product: [binding, price]
  const booksFor = (p) => (printAllowed && p.printableAvailable
    ? Object.keys(BINDING_LABELS).map((binding) => [binding, printedPrice(settings, p, binding)]).filter(([, price]) => price > 0)
    : []);
  // Printed book choice of an added product: in its row (phones and tablets) and in the bundle
  const renderBook = (p) => {
    const value = picked[p._id] || "";
    const offered = booksFor(p);
    // A choice saved earlier stays in the list while it is in the total, even if it's no longer offered
    const books = value && !offered.some(([binding]) => binding === value) ? [...offered, [value, printedPrice(settings, p, value)]] : offered;
    if (!books.length) return null;
    const from = offered.length ? ` (${offered.length > 1 ? "from " : ""}${formatRupees(Math.min(...offered.map(([, price]) => price)))})` : "";
    // Dropdown to hide after choosing "none": keep the keyboard focus on this product
    const onChange = (e) => {
      if (!e.target.value && !offered.length) e.target.closest("li")?.querySelector("button")?.focus();
      setPicked((prev) => ({ ...prev, [p._id]: e.target.value }));
    };
    return (
      <select
        className={`od-pick-book${value ? " is-on" : ""}`}
        value={value}
        onChange={onChange}
        aria-label={`Printed book for ${p.name}`}
      >
        <option value="">Printed book: none{from}</option>
        {books.map(([binding, price]) => (
          <option key={binding} value={binding}>Printed book: {BINDING_LABELS[binding].toLowerCase()} +{formatRupees(price)}</option>
        ))}
      </select>
    );
  };

  const bookGone = (p) => Boolean(picked[p._id]) && (settings?.printable?.enabled === false || !p.printableAvailable);
  // A broken picture link: show the "no image" picture, once
  const onImageError = (e) => {
    const img = e.currentTarget;
    if (img.getAttribute("src") !== NO_IMAGE) img.src = NO_IMAGE;
  };

  const renderCourse = (p) => {
    const isPicked = isPickedId(p._id);
    const needGb = courseSize(p, device);
    const fits = isPicked || usedGb + needGb <= capacity;
    const kicker = [p.category, booksFor(p).length ? "Printed book too" : ""].filter(Boolean).join(" · ");
    // Adding this would need a bigger storage size: say so, with the extra cost
    const nextSize = !isPicked && fits ? pickStorage(type, usedGb + needGb) : null;
    const bumps = nextSize && size && nextSize.label !== size.label;
    const extra = bumps ? Number(nextSize.price || 0) - Number(size.price || 0) : 0;
    return (
      <li key={p._id} className={`od-pick-item${isPicked ? " is-picked" : ""}${fits ? "" : " is-too-big"}`}>
        {p.image ? <img className="od-pick-thumb" src={p.image} alt="" loading="lazy" onError={onImageError} /> : <span className="od-pick-thumb" aria-hidden="true"><BookOpen size={28} /></span>}
        <div className="od-pick-text">
          <span className="od-pick-kicker">{isPicked ? <><Check size={15} strokeWidth={3} aria-hidden="true" />Added</> : kicker}</span>
          <strong className="od-pick-name" title={p.name}>{p.name}</strong>
          <span className="od-pick-facts">
            <span className="od-pick-price">{formatRupees(p.price)}</span>
            {p.teacherName ? <span className="od-pick-teacher">{p.teacherName}</span> : null}
          </span>
          {!fits ? <span className="od-pick-warn od-pick-why">Too big to fit on this device with your other products</span> : null}
          {bumps && extra > 0 ? <span className="od-pick-warn od-pick-bump">Needs a bigger device: +{formatRupees(extra)}</span> : null}
        </div>
        <button
          type="button"
          className={`od-pick-add${isPicked ? " is-on" : ""}`}
          onClick={() => toggle(p)}
          aria-label={isPicked ? `Remove ${p.name}` : fits ? `Add ${p.name}` : `Won't fit: ${p.name}`}
          disabled={!fits}
        >
          {isPicked ? <Check size={20} strokeWidth={3} aria-hidden="true" /> : fits ? <Plus size={18} strokeWidth={2.5} aria-hidden="true" /> : null}
          <span className="od-pick-add-label">{isPicked ? "Remove" : fits ? "Add" : "Won't fit"}</span>
        </button>
        {isPicked ? renderBook(p) : null}
      </li>
    );
  };

  const eta = formatWindow(deliveryWindow(settings, { backorder: size?.inStock === false }));
  const backTo = saved.sourceProduct ? onDemandProductPath(saved.sourceProduct) : "/ondemand";

  const deviceName = `${device.label} · ${type.label}`;
  const backorder = size && size.inStock === false && settings?.backorderNote ? <small className="od-backorder">{settings.backorderNote}</small> : null;
  const countText = `${chosenCount} product${chosenCount === 1 ? "" : "s"}`;
  const change = asDialog ? (
    <button type="button" className="od-pick-change" onClick={onChangeDevice || onClose} aria-label="Change device">Change</button>
  ) : (
    <Link to={backTo} className="od-pick-change" aria-label="Change device">Change</Link>
  );

  return frame(
    <div className={asDialog ? "od-page od-pick od-courses-panel" : "od-page od-pick od-pick-page has-mobile-bar"}>
      {asDialog ? null : <OnDemandSteps current={2} />}

      <div className="od-pick-shell">
        <header className={headClass} inert={sheetOpen}>
          <div>
            {title}
            {/* Phones and tablets only: the bundle, which also shows the device, is closed there */}
            <p className="od-pick-device-short"><span>{deviceName}</span>{change}{backorder}</p>
          </div>
          {closeButton}
        </header>

        <div className="od-pick-cols">
          <section className="od-pick-browse" aria-label="Products" inert={sheetOpen}>
            <div className="od-pick-tools">
              <label className="od-search">
                <Search size={18} aria-hidden="true" />
                <input type="search" value={query} onChange={(e) => { setQuery(e.target.value); resetPaging(); }} placeholder="Search by name, teacher or category" aria-label="Search products" />
              </label>
              <p className="od-pick-count-text">
                {browse.length > visible.length ? `Showing ${visible.length} of ${browse.length}` : `${browse.length} product${browse.length === 1 ? "" : "s"}`}
                {cats.length ? ` in ${cats.join(", ")}` : ""}
              </p>
              <select className="od-pick-sort" value={sort} onChange={(e) => { setSort(e.target.value); resetPaging(); }} aria-label="Sort products">
                {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              {categories.length > 1 ? (
                <div className="od-pick-cats" role="group" aria-label="Categories">
                  <button type="button" className={`od-pick-cat od-pick-cat-all${cats.length ? "" : " is-on"}`} aria-pressed={!cats.length} onClick={allCategories}>
                    <span className="od-pick-cat-name">All</span> <span className="od-pick-cat-count">{fitting.length}</span>
                  </button>
                  {categories.map((c) => {
                    const on = cats.includes(c);
                    return (
                      <button key={c} type="button" className={`od-pick-cat${on ? " is-on" : ""}`} aria-pressed={on} title={on ? "Remove this category" : undefined} onClick={() => toggleCategory(c)}>
                        <span className="od-pick-cat-name">{c}</span> {on ? <X size={14} aria-hidden="true" /> : <span className="od-pick-cat-count">{categoryCounts[c] || 0}</span>}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>

            {browse.length === 0 ? (
              <div className="od-pick-none">
                <p>
                  {!fitting.length
                    ? "No products are available for this device yet."
                    : suggestion
                        ? <>No products match. Did you mean <button type="button" className="od-suggest-btn" onClick={() => { setQuery(suggestion); resetPaging(); }}>{suggestion}</button>?</>
                      : "No products match your search. Check the spelling or try fewer words."}
                </p>
                {fitting.length ? (
                  <button type="button" className="od-pick-soft-btn" onClick={() => { setQuery(""); setCats([]); resetPaging(); }}>Show all products</button>
                ) : null}
              </div>
            ) : (
              <>
                <ul className="od-pick-list">{visible.map((p) => renderCourse(p))}</ul>
                {browse.length > visible.length ? (
                  <button type="button" className="od-show-more" onClick={() => setShown((n) => n + PAGE_SIZE)}>
                    Show {Math.min(PAGE_SIZE, browse.length - visible.length)} more ({browse.length - visible.length} left)
                  </button>
                ) : null}
              </>
            )}
          </section>

          {/* A side panel, or a dialog while it is the sheet (an <aside> may not take that role) */}
          <div
            id="od-pick-bundle"
            ref={bundleRef}
            className={`od-pick-bundle${sheetOpen ? " is-open" : ""}`}
            aria-labelledby="od-pick-bundle-title"
            role={sheetOpen ? "dialog" : "complementary"}
            aria-modal={sheetOpen ? "true" : undefined}
          >
            <div className="od-pick-bundle-head">
              <h2 id="od-pick-bundle-title" ref={bundleTitleRef} tabIndex={-1}>Your bundle</h2>
              <button type="button" className="od-icon-btn od-pick-bundle-close" onClick={() => setSheetOpen(false)} aria-label="Close your bundle"><ChevronDown size={22} /></button>
            </div>
            <div className="od-pick-bundle-scroll">
              <div className="od-pick-line">
                <span className="od-pick-device-icon" aria-hidden="true"><HardDrive size={20} /></span>
                <div className="od-pick-line-text">
                  <b>{deviceName}</b>
                  <small>Everything goes on this one device. We pick the right size.</small>
                  {backorder}
                </div>
                <div className="od-pick-line-side">
                  <strong>{est.devicePrice > 0 ? formatRupees(est.devicePrice) : "Included"}</strong>
                  {change}
                </div>
              </div>
              {chosenCount ? (
                <ul className="od-pick-chosen">
                  {est.courses.map(({ product: p }, i) => (
                    <li key={p._id}>
                      <span className="od-pick-chosen-name" title={p.name}>{p.name}</span>
                      <strong>{formatRupees(p.price)}</strong>
                      <button type="button" className="od-pick-remove" onClick={() => { removedAt.current = i; toggle(p); }} aria-label={`Remove ${p.name}`} title="Remove">
                        <X size={16} aria-hidden="true" />
                      </button>
                      {courseFitsDevice(p, device.key) ? null : <span className="od-pick-book-why">This can't go on your device. Please remove it.</span>}
                      {renderBook(p)}
                      {bookGone(p) ? <span className="od-pick-book-why">The printed book isn't available now. Choose "none" to continue.</span> : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="od-pick-empty">Nothing added yet. Press <strong>Add</strong> on a product to load it on your device.</p>
              )}
            </div>
            <div className="od-pick-foot">
              {note ? <p className="od-note" role="alert">{note}</p> : null}
              <p className="od-summary-total"><span>Total (incl. GST)</span><strong>{formatRupees(total)}</strong></p>
              <p className="od-summary-hint">
                {eta ? <>Arrives about <strong>{eta}</strong>. </> : null}
                Delivery is added at checkout. Delivered within India.
              </p>
              <button type="button" className="od-btn od-btn-primary" onClick={checkout} disabled={!chosenCount}>
                {chosenCount ? `Checkout (${chosenCount})` : "Add a product to continue"}
              </button>
              <button type="button" className="od-pick-save" onClick={saveToCart} disabled={!chosenCount || saving}>
                {saving ? "Saving…" : "Save to cart"}
              </button>
            </div>
          </div>
        </div>
      </div>

      {sheetOpen ? <div className="od-pick-veil" onClick={() => setSheetOpen(false)} /> : null}

      <div className={`od-mobile-bar${asDialog ? " od-mobile-bar-in-dialog" : ""}`} inert={sheetOpen}>
        <button
          type="button"
          ref={openSheetRef}
          className="od-pick-see"
          onClick={openSheet}
          aria-haspopup="dialog"
          aria-expanded={sheetOpen}
          aria-controls="od-pick-bundle"
          aria-label={`${formatRupees(total)}, ${countText}. Show your bundle`}
        >
          <strong>{formatRupees(total)}</strong>{" "}
          <span>{countText} <ChevronUp size={15} strokeWidth={2.5} aria-hidden="true" /></span>
        </button>
        <button type="button" className="od-btn od-btn-primary" onClick={checkout} disabled={!chosenCount}>Checkout</button>
      </div>

      {/* For screen readers. Outside the parts that become inert, so every change is read out */}
      <p className="od-pick-live" aria-live="polite">Your bundle: {countText}, total {formatRupees(total)}</p>
    </div>
  );
}

function OnDemandCourses() {
  useDocumentMetadata("Choose products | OnDemand | Digital Sanskrit Guru");
  return <OnDemandCoursesPicker />;
}

export default OnDemandCourses;
