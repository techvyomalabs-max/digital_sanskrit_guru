import { useEffect, useMemo, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import axios from "axios";
import { BookOpen, Check, Printer, Search, X } from "lucide-react";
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
  printedPrice,
  readSelection,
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

// Step 2: the device is already chosen on the course page; add the other courses that fit.
// With hundreds of products: chosen ones sit on top, the rest can be searched, filtered by
// category, sorted, and are shown 30 at a time.
function OnDemandCourses() {
  useDocumentMetadata("Choose products | OnDemand | Digital Sanskrit Guru");
  const navigate = useNavigate();
  const [saved] = useState(readSelection);
  const [catalog, setCatalog] = useState(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState(() => Object.fromEntries((saved?.courses || []).map((c) => [c.product, c.printable || ""])));
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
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
    document.body.classList.add("od-mobile-bar-on");
    return () => document.body.classList.remove("od-mobile-bar-on");
  }, []);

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
  const q = query.trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  const browse = useMemo(() => {
    let list = fitting;
    if (category) list = list.filter((p) => String(p.category || "").trim() === category);
    if (words.length) {
      list = list.filter((p) => {
        const hay = `${p.name} ${p.category || ""} ${p.teacherName || ""} ${p.level || ""}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      });
    }
    if (fitsOnly && device) {
      list = list.filter((p) => Object.prototype.hasOwnProperty.call(picked, p._id) || usedGb + courseSize(p, device) <= capacity);
    }
    const by = {
      name: (a, b) => String(a.name).localeCompare(String(b.name)),
      "price-low": (a, b) => Number(a.price) - Number(b.price),
      "price-high": (a, b) => Number(b.price) - Number(a.price),
      size: (a, b) => courseSize(a, device) - courseSize(b, device)
    }[sort];
    return by ? [...list].sort(by) : list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitting, picked, category, q, fitsOnly, sort, device, usedGb, capacity]);
  const visible = browse.slice(0, shown);
  const resetPaging = () => setShown(PAGE_SIZE);
  const usedPercent = capacity > 0 ? Math.min(100, Math.round((usedGb / capacity) * 100)) : 0;
  const printAllowed = settings?.printable?.enabled !== false && device?.key === "audio-device";
  const chosenCount = est.courses.length;

  if (!saved || saved.mode === PRINTABLE_ONLY) return <Navigate to="/ondemand" replace />;
  if (failed) return <div className="od-page"><p className="od-empty" role="alert">We couldn't load the products. Please try again.</p></div>;
  if (!catalog) return <div className="od-page"><p className="od-empty">Loading…</p></div>;
  if (!device || !type || !size) return <Navigate to="/ondemand" replace />;

  const renderCourse = (p) => {
    const isPicked = Object.prototype.hasOwnProperty.call(picked, p._id);
    const sizeGb = courseSize(p, device);
    const fits = isPicked || usedGb + sizeGb <= capacity;
    return (
      <li key={p._id} className={`od-course${isPicked ? " is-picked" : ""}${fits ? "" : " is-too-big"}`}>
        <button type="button" className="od-course-main" onClick={() => toggle(p)} aria-pressed={isPicked}>
          {p.image ? <img src={p.image} alt="" loading="lazy" /> : <span className="od-course-ph" aria-hidden="true"><BookOpen size={22} /></span>}
          <span className="od-course-text">
            <strong>{p.name}</strong>
            <small>{[p.category, formatSize(sizeGb)].filter(Boolean).join(" · ")}</small>
            <span className="od-course-price">{formatRupees(p.price)}</span>
          </span>
          <span className={`od-check${isPicked ? " is-on" : ""}`} aria-hidden="true">{isPicked ? <Check size={16} /> : null}</span>
        </button>
        {isPicked && printAllowed && p.printableAvailable ? (
          <div className="od-print" role="radiogroup" aria-label={`Printed book for ${p.name}`}>
            <span className="od-print-label"><Printer size={15} aria-hidden="true" />Add the printed book?</span>
            {[
              ["", "No"],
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
      setNote(`That won't fit on ${size.label}. Remove a product, or go back and choose a bigger size.`);
      return;
    }
    setPicked((prev) => ({ ...prev, [p._id]: "" }));
  };

  const review = () => {
    if (!chosenCount) {
      setNote("Choose at least one product.");
      return;
    }
    saveSelection(selection);
    navigate("/ondemand/review");
  };

  const backTo = saved.sourceProduct ? onDemandProductPath(saved.sourceProduct) : "/ondemand";

  return (
    <div className="od-page has-mobile-bar">
      <OnDemandSteps current={2} />
      <header className="od-flow-head">
        <div>
          <h1 className="od-title">Choose products for your device</h1>
          <p className="od-intro">
            {device.label} · {type.label} · <strong>{size.label}</strong>
          </p>
        </div>
        <Link to={backTo} className="od-btn">Change device</Link>
      </header>

      <div className="od-layout">
        <div className="od-steps">
          <section className="od-card" aria-label="Products">
            <div className="od-capacity" aria-live="polite">
              <div className="od-capacity-head">
                <span>{formatSize(usedGb)} of {formatSize(capacity)} used</span>
                <strong>{chosenCount} product{chosenCount === 1 ? "" : "s"}</strong>
              </div>
              <div className="od-capacity-track"><div className={`od-capacity-fill${usedPercent >= 100 ? " is-full" : ""}`} style={{ width: `${usedPercent}%` }} /></div>
            </div>

            <label className="od-search">
              <Search size={16} aria-hidden="true" />
              <input type="search" value={query} onChange={(e) => { setQuery(e.target.value); resetPaging(); }} placeholder="Search by name, teacher or category" aria-label="Search products" />
            </label>

            <div className="od-filters">
              {categories.length > 1 ? (
                <label>
                  <select value={category} onChange={(e) => { setCategory(e.target.value); resetPaging(); }} aria-label="Category">
                    <option value="">All categories</option>
                    {categories.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </label>
              ) : null}
              <label>
                <select value={sort} onChange={(e) => { setSort(e.target.value); resetPaging(); }} aria-label="Sort">
                  {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>
              <label className="od-fits-only">
                <input type="checkbox" checked={fitsOnly} onChange={(e) => { setFitsOnly(e.target.checked); resetPaging(); }} />
                Only what still fits
              </label>
            </div>

            {note ? <p className="od-note" role="alert">{note}</p> : null}

            {chosenProducts.length ? (
              <div className="od-chosen">
                <h2 className="od-list-title">In your bundle ({chosenProducts.length})</h2>
                <ul className="od-chosen-list">
                  {chosenProducts.map((p) => (
                    <li key={p._id}>
                      <span className="od-chosen-name">{p.name}</span>
                      <span className="od-chosen-size">{formatSize(courseSize(p, device))}</span>
                      <button type="button" className="od-chosen-remove" onClick={() => toggle(p)} aria-label={`Remove ${p.name}`}>
                        <X size={14} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {browse.length === 0 ? (
              <p className="od-empty">
                {!fitting.length
                  ? "No products are available for this device yet."
                  : "No products match. Try another search or category."}
              </p>
            ) : (
              <>
              <p className="od-list-count">Showing {visible.length} of {browse.length}</p>
              <ul className="od-course-list">
                {visible.map((p) => renderCourse(p))}
              </ul>
              {browse.length > visible.length ? (
                <button type="button" className="od-btn od-show-more" onClick={() => setShown((n) => n + PAGE_SIZE)}>
                  Show {Math.min(PAGE_SIZE, browse.length - visible.length)} more ({browse.length - visible.length} left)
                </button>
              ) : null}
              </>
            )}
          </section>
        </div>


        <aside className="od-summary" aria-label="Your bundle">
          <h2>Your bundle</h2>
          <dl>
            <div><dt>{type.label} {size.label}</dt><dd>{est.devicePrice > 0 ? formatRupees(est.devicePrice) : "Included"}</dd></div>
            <div><dt>{chosenCount} product{chosenCount === 1 ? "" : "s"}</dt><dd>{formatRupees(est.coursesTotal)}</dd></div>
            {est.printTotal > 0 ? <div><dt>Printed books</dt><dd>{formatRupees(est.printTotal)}</dd></div> : null}
          </dl>
          <p className="od-summary-total"><span>Total (incl. GST)</span><strong>{formatRupees(total)}</strong></p>
          <p className="od-summary-hint">Delivery is added at checkout. Delivered within India.</p>
          <button type="button" className="od-btn od-btn-primary" onClick={review} disabled={!chosenCount}>Review bundle</button>
        </aside>
      </div>

      <div className="od-mobile-bar">
        <p className="od-mobile-bar-total">
          <span>{chosenCount} product{chosenCount === 1 ? "" : "s"} · incl. GST</span>
          <strong>{formatRupees(total)}</strong>
        </p>
        <button type="button" className="od-btn od-btn-primary" onClick={review} disabled={!chosenCount}>Review</button>
      </div>
    </div>
  );
}

export default OnDemandCourses;
