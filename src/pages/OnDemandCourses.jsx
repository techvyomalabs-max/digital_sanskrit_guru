import { useEffect, useMemo, useState } from "react";
import { useAuth } from "../hooks/useAuth";
import { Link, Navigate, useNavigate } from "react-router-dom";
import axios from "axios";
import { BookOpen, Check, HardDrive, Plus, Printer, Search, X } from "lucide-react";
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
  storageGb,
  saveSelection, formatSize } from "../utils/onDemand";
import OnDemandSteps from "../components/ondemand/OnDemandSteps";
import "./OnDemand.css";

const PAGE_SIZE = 30;
const SORTS = [
  ["recommended", "Recommended"],
  ["name", "Name A–Z"],
  ["price-low", "Price: low to high"],
  ["price-high", "Price: high to low"],
  ["size", "Smallest first"]
];

// Step 2: the device is already chosen on the product page; add the other products that fit.
// The top strip shows the device and its free space. The list can be searched, filtered by
// category and sorted, and is shown 30 at a time. What's chosen sits in the bundle on the right,
// with Checkout and Save to cart (there is no separate review page).
// Shown as its own page (/ondemand/courses) or, from a product page, as a pop-up (asDialog).
export function OnDemandCoursesPicker({ asDialog = false, onClose, onCheckout, onChangeDevice } = {}) {
  const navigate = useNavigate();
  const { token } = useAuth();
  const [saving, setSaving] = useState(false);
  const [saved] = useState(readSelection);
  const [catalog, setCatalog] = useState(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState(() => Object.fromEntries((saved?.courses || []).map((c) => [c.product, c.printable || ""])));
  const [query, setQuery] = useState("");
  const [cats, setCats] = useState([]); // categories picked; none = all
  const [sort, setSort] = useState("recommended");
  const [fitsOnly, setFitsOnly] = useState(false);
  const [shown, setShown] = useState(PAGE_SIZE);
  const [note, setNote] = useState("");

  useEffect(() => {
    let active = true;
    loadOnDemandCatalog(axios)
      .then((data) => active && setCatalog(data))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (asDialog) return undefined;
    document.body.classList.add("od-mobile-bar-on");
    return () => document.body.classList.remove("od-mobile-bar-on");
  }, [asDialog]);

  // As a pop-up: the page behind doesn't scroll, and Escape closes it
  useEffect(() => {
    if (!asDialog) return undefined;
    const onKey = (event) => event.key === "Escape" && onClose?.();
    document.addEventListener("keydown", onKey);
    document.body.classList.add("od-modal-open");
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.classList.remove("od-modal-open");
    };
  }, [asDialog, onClose]);

  // Back from logging in after "Save to cart" as a guest: save it now
  useEffect(() => {
    if (!token || !saved || saved.mode === PRINTABLE_ONLY) return;
    if (!takePendingAction("cart", (a) => a.from === "courses")) return;
    saveBundleToCart(axios, token, saved)
      .then(() => navigate("/cart"))
      .catch((err) => setNote(err?.response?.data?.message || "Could not save the bundle. Please try again."));
  }, [token, saved, navigate]);

  const settings = catalog?.settings;
  const products = useMemo(() => catalog?.products || [], [catalog]);
  const selection = useMemo(
    () => (saved ? { ...saved, courses: Object.entries(picked).map(([product, printable]) => ({ product, printable })) } : null),
    [saved, picked]
  );
  const est = useMemo(() => estimateSelection(settings, products, selection), [settings, products, selection]);
  const { device, type, size, usedGb, capacity, total } = est;
  const fitting = useMemo(() => (device ? products.filter((p) => courseFitsDevice(p, device.key)) : []), [products, device]);
  const categories = useMemo(
    () => [...new Set(fitting.map((p) => String(p.category || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [fitting]
  );
  const isPickedId = (id) => Object.prototype.hasOwnProperty.call(picked, id);
  const chosenProducts = fitting.filter((p) => isPickedId(p._id));
  // The bar and "free" use the size picked right now; "won't fit" uses the biggest size
  const sizeGb = storageGb(size?.label) || capacity;
  const freeGb = Math.max(0, Math.round((sizeGb - usedGb) * 10000) / 10000);
  // Fits in the free space as it is, without moving to a bigger (dearer) size
  const fitsFree = (p) => device && courseSize(p, device) <= freeGb + 0.00005;
  const freeFits = fitting.filter((p) => !isPickedId(p._id) && fitsFree(p));
  const q = query.trim();
  const browse = useMemo(() => {
    let list = fitting;
    if (cats.length) list = list.filter((p) => cats.includes(String(p.category || "").trim()));
    // DSG's search: typos, spelling variants (Gita / Geeta), Devanagari; best match first
    list = searchOnDemand(list, q);
    if (fitsOnly && device) list = list.filter((p) => Object.prototype.hasOwnProperty.call(picked, p._id) || fitsFree(p));
    const by = {
      name: (a, b) => String(a.name).localeCompare(String(b.name)),
      "price-low": (a, b) => Number(a.price) - Number(b.price),
      "price-high": (a, b) => Number(b.price) - Number(a.price),
      size: (a, b) => courseSize(a, device) - courseSize(b, device)
    }[sort];
    return by ? [...list].sort(by) : list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitting, picked, cats, q, fitsOnly, sort, device, freeGb]);
  const suggestion = useMemo(() => (q && !browse.length ? suggestOnDemand(fitting, q) : null), [fitting, q, browse.length]);
  const visible = browse.slice(0, shown);
  const resetPaging = () => setShown(PAGE_SIZE);
  const usedPercent = sizeGb > 0 ? Math.min(100, Math.round((usedGb / sizeGb) * 100)) : 0;
  const printAllowed = settings?.printable?.enabled !== false && device?.key === "audio-device";
  const chosenCount = est.courses.length;
  const roomGb = Math.max(0, Math.round((capacity - usedGb) * 10000) / 10000);
  const categoryCounts = useMemo(() => {
    const map = {};
    fitting.forEach((p) => {
      const c = String(p.category || "").trim();
      if (c) map[c] = (map[c] || 0) + 1;
    });
    return map;
  }, [fitting]);

  if (!saved || saved.mode === PRINTABLE_ONLY) return <Navigate to="/ondemand" replace />;
  if (failed) return <div className="od-page"><p className="od-empty" role="alert">We couldn't load the products. Please try again.</p></div>;
  if (!catalog) return <div className="od-page"><p className="od-empty">Loading…</p></div>;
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
      setNote(`That won't fit: the biggest ${type.label} holds ${formatSize(capacity)}. Remove a product, or change to a device that holds more.`);
      return;
    }
    setPicked((prev) => ({ ...prev, [p._id]: "" }));
  };

  const checkout = () => {
    if (!chosenCount) {
      setNote("Add at least one product.");
      return;
    }
    saveSelection(selection);
    // Opened from the checkout page: just close, and the checkout picks up the new bundle
    if (onCheckout) {
      onCheckout(selection);
      return;
    }
    navigate("/ondemand/checkout");
  };

  // Saved to the account's cart; paid later on its own checkout
  const saveToCart = async () => {
    if (!chosenCount) {
      setNote("Add at least one product.");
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
      navigate("/cart");
    } catch (err) {
      setNote(err?.response?.data?.message || "Could not save the bundle. Please try again.");
      setSaving(false);
    }
  };

  const toggleCategory = (c) => {
    setCats((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]));
    resetPaging();
  };

  const renderCourse = (p) => {
    const isPicked = isPickedId(p._id);
    const needGb = courseSize(p, device);
    const fits = isPicked || usedGb + needGb <= capacity;
    const byline = [p.category, p.teacherName].filter(Boolean).join(" · ");
    // Adding this would need a bigger storage size: say so, with the extra cost
    const nextSize = !isPicked && fits ? pickStorage(type, usedGb + needGb) : null;
    const bumps = nextSize && size && nextSize.label !== size.label;
    const extra = bumps ? Number(nextSize.price || 0) - Number(size.price || 0) : 0;
    return (
      <li key={p._id} className={`od-pick-item${isPicked ? " is-picked" : ""}${fits ? "" : " is-too-big"}`}>
        <div className="od-pick-row">
          {p.image ? <img className="od-pick-thumb" src={p.image} alt="" loading="lazy" /> : <span className="od-pick-thumb od-course-ph" aria-hidden="true"><BookOpen size={22} /></span>}
          <div className="od-pick-text">
            <strong className="od-pick-name">{p.name}</strong>
            {byline ? <span className="od-pick-byline">{byline}</span> : null}
            <span className="od-pick-facts">
              <span className="od-pick-price">{formatRupees(p.price)}</span>
              <span className="od-pick-size">{formatSize(needGb)}</span>
              {printAllowed && p.printableAvailable ? <span className="od-pick-tag">Printed book available</span> : null}
            </span>
            {!fits ? <span className="od-pick-why">Needs {formatSize(needGb)}; the biggest {type.label} has only {formatSize(roomGb)} left</span> : null}
            {bumps ? <span className="od-pick-bump">Moves your device to {nextSize.label}{extra > 0 ? ` (+${formatRupees(extra)})` : ""}</span> : null}
          </div>
          <button
            type="button"
            className={`od-pick-add${isPicked ? " is-on" : ""}`}
            onClick={() => toggle(p)}
            aria-pressed={isPicked}
            aria-label={isPicked ? `Remove ${p.name}` : `Add ${p.name}`}
            disabled={!fits}
            title={isPicked ? "Remove from bundle" : undefined}
          >
            {isPicked ? <><Check size={16} aria-hidden="true" />Added</> : fits ? <><Plus size={16} aria-hidden="true" />Add</> : "Won't fit"}
          </button>
        </div>
        {isPicked && printAllowed && p.printableAvailable ? (
          <div className="od-print" role="radiogroup" aria-label={`Printed book for ${p.name}`}>
            <span className="od-print-label"><Printer size={15} aria-hidden="true" />Add the printed book?</span>
            {[
              ["", "No thanks"],
              ["softbind", `${BINDING_LABELS.softbind} +${formatRupees(printedPrice(settings, p, "softbind"))}`],
              ["hardbind", `${BINDING_LABELS.hardbind} +${formatRupees(printedPrice(settings, p, "hardbind"))}`]
            ].map(([value, label]) => {
              const on = (picked[p._id] || "") === value;
              return (
                <button
                  key={value || "none"}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  className={`od-print-chip${on ? " is-on" : ""}`}
                  onClick={() => setPicked((prev) => ({ ...prev, [p._id]: value }))}
                >
                  {label}
                </button>
              );
            })}
          </div>
        ) : null}
      </li>
    );
  };

  const eta = formatWindow(deliveryWindow(settings, { backorder: size?.inStock === false }));
  const backTo = saved.sourceProduct ? onDemandProductPath(saved.sourceProduct) : "/ondemand";

  const picker = (
    <div className={asDialog ? "od-page od-pick od-courses-panel" : "od-page od-pick has-mobile-bar"}>
      {asDialog ? (
        <div className="od-courses-panel-head">
          <h2 id="od-courses-dialog-title">Add more products</h2>
          <button type="button" className="od-icon-btn" onClick={onClose} aria-label="Close"><X size={20} /></button>
        </div>
      ) : (
        <OnDemandSteps current={2} />
      )}

      <section className="od-pick-device" aria-label="Your device">
        <span className="od-pick-device-icon" aria-hidden="true"><HardDrive size={22} /></span>
        <div className="od-pick-device-info">
          <span className="od-pick-kicker">Your device</span>
          <h1>{device.label} · {type.label}</h1>
          <span className="od-pick-device-sub">
            {size ? <>Storage <strong>{size.label}</strong>, picked to fit your products</> : "Storage is picked to fit your products"}
          </span>
          {size && size.inStock === false && settings?.backorderNote ? <span className="od-backorder">{settings.backorderNote}</span> : null}
        </div>
        <div className="od-pick-space" aria-live="polite">
          <div className="od-pick-space-head">
            <strong>{formatSize(freeGb)} free</strong>
            <span>{formatSize(usedGb)} of {size?.label || formatSize(capacity)} used</span>
          </div>
          <div className="od-capacity-track"><div className={`od-capacity-fill${usedPercent >= 100 ? " is-full" : ""}`} style={{ width: `${usedPercent}%` }} /></div>
          {sizeGb < capacity ? <p className="od-pick-space-note">Add more and we move you to a bigger size, up to {formatSize(capacity)}.</p> : null}
        </div>
        {asDialog ? (
          <button type="button" className="od-btn od-pick-change" onClick={onChangeDevice || onClose}>Change device</button>
        ) : (
          <Link to={backTo} className="od-btn od-pick-change">Change device</Link>
        )}
      </section>

      <div className="od-layout">
        <section className="od-card od-pick-browse" aria-labelledby="od-pick-title">
          <div className="od-pick-intro">
            <h2 id="od-pick-title">Add products to your device</h2>
            <p>Everything you add is loaded on the same device. We pick the storage size that holds them all, so you only pay for the space you need.</p>
          </div>

          <div className="od-pick-tools">
            <label className="od-search">
              <Search size={16} aria-hidden="true" />
              <input type="search" value={query} onChange={(e) => { setQuery(e.target.value); resetPaging(); }} placeholder="Search by name, teacher or category" aria-label="Search products" />
            </label>
            <select className="od-pick-sort" value={sort} onChange={(e) => { setSort(e.target.value); resetPaging(); }} aria-label="Sort products">
              {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>

          {categories.length > 1 ? (
            <div className="od-pick-cats" role="group" aria-label="Categories">
              {categories.map((c) => {
                const on = cats.includes(c);
                return (
                  <button key={c} type="button" className={`od-pick-cat${on ? " is-on" : ""}`} aria-pressed={on} title={on ? "Remove this category" : undefined} onClick={() => toggleCategory(c)}>
                    {c} {on ? <X size={14} aria-hidden="true" /> : <span>{categoryCounts[c] || 0}</span>}
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="od-pick-meta">
            <span>
              {browse.length > visible.length ? `Showing ${visible.length} of ${browse.length}` : `${browse.length} product${browse.length === 1 ? "" : "s"}`}
              {cats.length ? ` in ${cats.join(", ")}` : ""}
            </span>
            <label className="od-fits-only">
              <input type="checkbox" checked={fitsOnly} onChange={(e) => { setFitsOnly(e.target.checked); resetPaging(); }} />
              Only what fits in the {formatSize(freeGb)} free
            </label>
          </div>

          {note ? <p className="od-note" role="alert">{note}</p> : null}

          {chosenCount > 0 && freeGb > 0 && freeFits.length > 0 && !fitsOnly ? (
            <div className="od-fill">
              <div className="od-fill-head">
                <p>
                  <strong>Fits in your {formatSize(freeGb)} free space</strong>
                  <span>Add these without moving to a bigger {type.label}.</span>
                </p>
                {freeFits.length > 3 ? (
                  <button type="button" className="od-fill-all" onClick={() => { setFitsOnly(true); resetPaging(); }}>
                    See all {freeFits.length}
                  </button>
                ) : null}
              </div>
              <ul className="od-fill-list">
                {[...freeFits]
                  .sort((a, b) => courseSize(b, device) - courseSize(a, device))
                  .slice(0, 3)
                  .map((p) => (
                    <li key={p._id}>
                      <span className="od-fill-name">{p.name}</span>
                      <span className="od-fill-facts">{formatRupees(p.price)} · {formatSize(courseSize(p, device))}</span>
                      <button type="button" className="od-pick-add" onClick={() => toggle(p)} aria-label={`Add ${p.name}`}>
                        <Plus size={16} aria-hidden="true" />Add
                      </button>
                    </li>
                  ))}
              </ul>
            </div>
          ) : null}

          {browse.length === 0 ? (
            <div className="od-pick-none">
              <p>
                {!fitting.length
                  ? "No products are available for this device yet."
                  : fitsOnly && !freeFits.length
                    ? `Nothing else fits in the ${formatSize(freeGb)} free. Untick "Only what fits" to see products that move you to a bigger size.`
                    : suggestion
                      ? <>No products match. Did you mean <button type="button" className="od-suggest-btn" onClick={() => { setQuery(suggestion); resetPaging(); }}>{suggestion}</button>?</>
                      : "No products match your search. Check the spelling or try fewer words."}
              </p>
              {fitting.length ? (
                <button type="button" className="od-btn" onClick={() => { setQuery(""); setFitsOnly(false); setCats([]); resetPaging(); }}>Show all products</button>
              ) : null}
            </div>
          ) : (
            <>
              <ul className="od-pick-list">{visible.map((p) => renderCourse(p))}</ul>
              {browse.length > visible.length ? (
                <button type="button" className="od-btn od-show-more" onClick={() => setShown((n) => n + PAGE_SIZE)}>
                  Show {Math.min(PAGE_SIZE, browse.length - visible.length)} more ({browse.length - visible.length} left)
                </button>
              ) : null}
            </>
          )}
        </section>

        <aside className="od-summary od-pick-summary" aria-label="Your bundle">
          <h2>Your bundle {chosenCount ? <span className="od-pick-count">{chosenCount}</span> : null}</h2>
          <div className="od-pick-line">
            <span>
              {type.label} {size?.label || ""}
              <small>Storage picked to fit your products</small>
              {size && size.inStock === false && settings?.backorderNote ? <small className="od-backorder">{settings.backorderNote}</small> : null}
            </span>
            <strong>{est.devicePrice > 0 ? formatRupees(est.devicePrice) : "Included"}</strong>
          </div>
          {chosenProducts.length ? (
            <ul className="od-pick-chosen">
              {chosenProducts.map((p) => {
                const binding = picked[p._id];
                return (
                  <li key={p._id}>
                    <div className="od-pick-chosen-text">
                      <span className="od-pick-chosen-name">{p.name}</span>
                      <small>
                        {formatSize(courseSize(p, device))}
                        {binding ? ` · ${BINDING_LABELS[binding]} book +${formatRupees(printedPrice(settings, p, binding))}` : ""}
                      </small>
                    </div>
                    <strong>{formatRupees(p.price)}</strong>
                    <button type="button" className="od-pick-remove" onClick={() => toggle(p)} aria-label={`Remove ${p.name}`} title="Remove">
                      <X size={15} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="od-pick-empty">Nothing added yet. Tap <strong>Add</strong> on a product to load it on your device.</p>
          )}
          <p className="od-summary-total"><span>Total (incl. GST)</span><strong>{formatRupees(total)}</strong></p>
          <p className="od-summary-hint">
            {eta ? <>Arrives about <strong>{eta}</strong>. </> : null}
            Delivery charge is added at checkout. Delivered within India.
          </p>
          <button type="button" className="od-btn od-btn-primary" onClick={checkout} disabled={!chosenCount}>
            {chosenCount ? `Checkout (${chosenCount})` : "Add a product to continue"}
          </button>
          <button type="button" className="od-btn od-pick-save" onClick={saveToCart} disabled={!chosenCount || saving}>
            {saving ? "Saving…" : "Save to cart"}
          </button>
        </aside>
      </div>

      <div className={asDialog ? "od-mobile-bar od-mobile-bar-in-dialog" : "od-mobile-bar"}>
        <p className="od-mobile-bar-total">
          <span>{chosenCount} product{chosenCount === 1 ? "" : "s"} · {formatSize(freeGb)} free</span>
          <strong>{formatRupees(total)}</strong>
        </p>
        <button type="button" className="od-btn od-btn-primary" onClick={checkout} disabled={!chosenCount}>Checkout</button>
      </div>
    </div>
  );

  if (!asDialog) return picker;
  return (
    <div className="od-modal-backdrop od-courses-dialog" onClick={(e) => e.target === e.currentTarget && onClose?.()}>
      <div role="dialog" aria-modal="true" aria-labelledby="od-courses-dialog-title" className="od-courses-dialog-box">
        {picker}
      </div>
    </div>
  );
}

function OnDemandCourses() {
  useDocumentMetadata("Choose products | OnDemand | Digital Sanskrit Guru");
  return <OnDemandCoursesPicker />;
}

export default OnDemandCourses;
