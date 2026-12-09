import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import { Check, HardDrive, Headphones, Usb, BookOpen, Search, Printer } from "lucide-react";
import { useDocumentMetadata } from "../hooks/useDocumentMetadata";
import {
  BINDING_LABELS,
  courseFitsDevice,
  courseSize,
  formatRupees,
  readSelection,
  saveSelection,
  storageGb
} from "../utils/onDemand";
import "./OnDemand.css";

const DEVICE_ICONS = { "audio-device": Headphones, pendrive: Usb, ebook: BookOpen };

function OnDemand() {
  useDocumentMetadata("OnDemand device bundles | Digital Sanskrit Guru", "Choose a device and the courses to load on it.");
  const navigate = useNavigate();
  const [catalog, setCatalog] = useState(null);
  const [error, setError] = useState("");
  const [deviceKey, setDeviceKey] = useState("");
  const [typeKey, setTypeKey] = useState("");
  const [storage, setStorage] = useState("");
  const [picked, setPicked] = useState({}); // productId -> "" | "softbind" | "hardbind"
  const [query, setQuery] = useState("");
  const [note, setNote] = useState("");

  // Lets the page lift the floating chat/WhatsApp buttons above the phone total bar
  useEffect(() => {
    document.body.classList.add("od-mobile-bar-on");
    return () => document.body.classList.remove("od-mobile-bar-on");
  }, []);

  useEffect(() => {
    let active = true;
    axios
      .get("/api/ondemand/catalog")
      .then(({ data }) => {
        if (!active) return;
        setCatalog(data);
        const devices = data?.settings?.devices || [];
        const saved = readSelection();
        const device = devices.find((d) => d.key === saved?.deviceKey) || devices[0];
        if (!device) return;
        const type = device.types.find((t) => t.key === saved?.typeKey) || device.types[0];
        const size = type.storages.find((s) => s.label === saved?.storage) || type.storages[0];
        setDeviceKey(device.key);
        setTypeKey(type.key);
        setStorage(size.label);
        if (saved && saved.deviceKey === device.key) {
          const known = new Set((data.products || []).map((p) => p._id));
          setPicked(Object.fromEntries(saved.courses.filter((c) => known.has(c.product)).map((c) => [c.product, c.printable || ""])));
        }
      })
      .catch(() => active && setError("We couldn't load the OnDemand catalogue. Please try again."));
    return () => {
      active = false;
    };
  }, []);

  const settings = catalog?.settings;
  const devices = settings?.devices || [];
  const device = devices.find((d) => d.key === deviceKey);
  const type = device?.types.find((t) => t.key === typeKey);
  const size = type?.storages.find((s) => s.label === storage);
  const capacity = storageGb(size?.label);

  const products = catalog?.products || [];
  const fitting = device ? products.filter((p) => courseFitsDevice(p, device.key)) : [];
  const q = query.trim().toLowerCase();
  const visible = q ? fitting.filter((p) => `${p.name} ${p.category || ""}`.toLowerCase().includes(q)) : fitting;

  const chosen = fitting.filter((p) => Object.prototype.hasOwnProperty.call(picked, p._id));
  const usedGb = Math.round(chosen.reduce((s, p) => s + courseSize(p, device), 0) * 100) / 100;
  const coursesTotal = chosen.reduce((s, p) => s + Number(p.price || 0), 0);
  const printTotal = chosen.reduce((s, p) => s + (picked[p._id] ? Number(settings?.printable?.[picked[p._id]] || 0) : 0), 0);
  const devicePrice = Number(size?.price || 0);
  const total = devicePrice + coursesTotal + printTotal;
  const usedPercent = capacity > 0 ? Math.min(100, Math.round((usedGb / capacity) * 100)) : 0;

  const chooseDevice = (next) => {
    const d = devices.find((x) => x.key === next);
    if (!d) return;
    setDeviceKey(d.key);
    setTypeKey(d.types[0].key);
    setStorage(d.types[0].storages[0].label);
    setPicked((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => courseFitsDevice(products.find((p) => p._id === id), d.key))));
    setNote("");
  };

  const chooseType = (next) => {
    const t = device?.types.find((x) => x.key === next);
    if (!t) return;
    setTypeKey(t.key);
    setStorage(t.storages[0].label);
    setNote("");
  };

  const toggleCourse = (product) => {
    setNote("");
    if (Object.prototype.hasOwnProperty.call(picked, product._id)) {
      setPicked((prev) => {
        const next = { ...prev };
        delete next[product._id];
        return next;
      });
      return;
    }
    if (usedGb + courseSize(product, device) > capacity) {
      setNote(`That won't fit on ${size?.label}. Choose a bigger size or remove a course.`);
      return;
    }
    setPicked((prev) => ({ ...prev, [product._id]: "" }));
  };

  const continueToCheckout = () => {
    if (!chosen.length) {
      setNote("Choose at least one course.");
      return;
    }
    if (usedGb > capacity) {
      setNote(`These courses need ${usedGb} GB. Choose a bigger size or remove a course.`);
      return;
    }
    saveSelection({
      deviceKey,
      typeKey,
      storage,
      courses: chosen.map((p) => ({ product: p._id, printable: picked[p._id] || "" }))
    });
    navigate("/ondemand/checkout");
  };

  if (error) {
    return <div className="od-page"><p className="od-empty" role="alert">{error}</p></div>;
  }
  if (!catalog) {
    return <div className="od-page"><p className="od-empty">Loading OnDemand bundles…</p></div>;
  }
  if (!settings?.enabled || !devices.length) {
    return (
      <div className="od-page">
        <h1 className="od-title">OnDemand device bundles</h1>
        <p className="od-empty">OnDemand bundles aren't available right now. Please check back soon.</p>
      </div>
    );
  }

  return (
    <div className="od-page has-mobile-bar">
      <header className="od-hero">
        <p className="od-eyebrow">OnDemand</p>
        <h1 className="od-title">Build your own device bundle</h1>
        <p className="od-intro">
          {settings.intro || "Pick a device and the courses to load on it. We prepare the device and deliver it to you."}
        </p>
      </header>

      <div className="od-layout">
        <div className="od-steps">
          <section className="od-card" aria-labelledby="od-step-device">
            <h2 id="od-step-device"><span className="od-step-no">1</span>Choose your device</h2>
            <div className="od-device-grid" role="radiogroup" aria-label="Device">
              {devices.map((d) => {
                const Icon = DEVICE_ICONS[d.key] || HardDrive;
                const active = d.key === deviceKey;
                return (
                  <button key={d.key} type="button" role="radio" aria-checked={active} className={`od-device${active ? " is-active" : ""}`} onClick={() => chooseDevice(d.key)}>
                    <Icon size={26} aria-hidden="true" />
                    <span>{d.label}</span>
                  </button>
                );
              })}
            </div>

            {device && device.types.length > 1 && (
              <div className="od-field">
                <span className="od-label">Type</span>
                <div className="od-pills" role="radiogroup" aria-label="Device type">
                  {device.types.map((t) => (
                    <button key={t.key} type="button" role="radio" aria-checked={t.key === typeKey} className={`od-pill${t.key === typeKey ? " is-active" : ""}`} onClick={() => chooseType(t.key)}>
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {type && (
              <div className="od-field">
                <span className="od-label">Storage</span>
                <div className="od-pills" role="radiogroup" aria-label="Storage size">
                  {type.storages.map((s) => (
                    <button key={s.label} type="button" role="radio" aria-checked={s.label === storage} className={`od-pill od-pill-storage${s.label === storage ? " is-active" : ""}`} onClick={() => { setStorage(s.label); setNote(""); }}>
                      <strong>{s.label}</strong>
                      <small>{Number(s.price) > 0 ? formatRupees(s.price) : "Included"}</small>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className="od-card" aria-labelledby="od-step-courses">
            <h2 id="od-step-courses"><span className="od-step-no">2</span>Choose courses to load</h2>

            <div className="od-capacity" aria-live="polite">
              <div className="od-capacity-head">
                <span>{usedGb} GB of {capacity} GB used</span>
                <strong>{chosen.length} course{chosen.length === 1 ? "" : "s"}</strong>
              </div>
              <div className="od-capacity-track"><div className={`od-capacity-fill${usedPercent >= 100 ? " is-full" : ""}`} style={{ width: `${usedPercent}%` }} /></div>
            </div>

            <label className="od-search">
              <Search size={16} aria-hidden="true" />
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search courses" aria-label="Search courses" />
            </label>

            {note && <p className="od-note" role="alert">{note}</p>}

            {visible.length === 0 ? (
              <p className="od-empty">{fitting.length ? "No courses match your search." : "No courses are available for this device yet."}</p>
            ) : (
              <ul className="od-course-list">
                {visible.map((p) => {
                  const isPicked = Object.prototype.hasOwnProperty.call(picked, p._id);
                  const sizeGb = courseSize(p, device);
                  const fits = isPicked || usedGb + sizeGb <= capacity;
                  return (
                    <li key={p._id} className={`od-course${isPicked ? " is-picked" : ""}${fits ? "" : " is-too-big"}`}>
                      <button type="button" className="od-course-main" onClick={() => toggleCourse(p)} aria-pressed={isPicked}>
                        {p.image ? <img src={p.image} alt="" loading="lazy" /> : <span className="od-course-ph" aria-hidden="true"><BookOpen size={22} /></span>}
                        <span className="od-course-text">
                          <strong>{p.name}</strong>
                          <small>{[p.category, `${sizeGb} GB`].filter(Boolean).join(" · ")}</small>
                          <span className="od-course-price">{formatRupees(p.price)}</span>
                        </span>
                        <span className={`od-check${isPicked ? " is-on" : ""}`} aria-hidden="true">{isPicked ? <Check size={16} /> : null}</span>
                      </button>
                      {isPicked && p.printableAvailable && settings.printable.enabled && (
                        <label className="od-print">
                          <Printer size={15} aria-hidden="true" />
                          <span>Printed book</span>
                          <select value={picked[p._id] || ""} onChange={(e) => setPicked((prev) => ({ ...prev, [p._id]: e.target.value }))}>
                            <option value="">No, thanks</option>
                            <option value="softbind">{BINDING_LABELS.softbind} (+{formatRupees(settings.printable.softbind)})</option>
                            <option value="hardbind">{BINDING_LABELS.hardbind} (+{formatRupees(settings.printable.hardbind)})</option>
                          </select>
                        </label>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        <aside className="od-summary" aria-label="Your bundle">
          <h2>Your bundle</h2>
          <dl>
            <div><dt>{type?.label} {size?.label}</dt><dd>{devicePrice > 0 ? formatRupees(devicePrice) : "Included"}</dd></div>
            <div><dt>{chosen.length} course{chosen.length === 1 ? "" : "s"}</dt><dd>{formatRupees(coursesTotal)}</dd></div>
            {printTotal > 0 && <div><dt>Printed books</dt><dd>{formatRupees(printTotal)}</dd></div>}
          </dl>
          <p className="od-summary-total"><span>Total (incl. GST)</span><strong>{formatRupees(total)}</strong></p>
          <p className="od-summary-hint">Delivery is added at checkout. Delivered within India.</p>
          <button type="button" className="od-btn od-btn-primary" onClick={continueToCheckout} disabled={!chosen.length}>
            Continue to checkout
          </button>
        </aside>
      </div>

      <div className="od-mobile-bar">
        <p className="od-mobile-bar-total">
          <span>{chosen.length} course{chosen.length === 1 ? "" : "s"} · incl. GST</span>
          <strong>{formatRupees(total)}</strong>
        </p>
        <button type="button" className="od-btn od-btn-primary" onClick={continueToCheckout} disabled={!chosen.length}>
          Continue
        </button>
      </div>
    </div>
  );
}

export default OnDemand;
