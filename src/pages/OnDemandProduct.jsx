import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import axios from "axios";
import { BookOpen, Headphones, HardDrive, Minus, Package, Plus, Printer, ShieldCheck, Truck, Usb, X } from "lucide-react";
import { useDocumentMetadata } from "../hooks/useDocumentMetadata";
import {
  BINDING_LABELS,
  MAX_PRINT_COPIES,
  PRINTABLE_ONLY,
  courseFitsDevice,
  courseSize,
  formatRupees,
  loadOnDemandCatalog,
  readSelection,
  saveSelection,
  storageGb
} from "../utils/onDemand";
import OnDemandSteps from "../components/ondemand/OnDemandSteps";
import "./OnDemand.css";

const DEVICE_ICONS = { "audio-device": Headphones, pendrive: Usb, ebook: BookOpen };
const NO_IMAGE = "/no-image.webp";

/** The smallest storage with room for this course and one more, else the smallest that fits. */
function defaultStorage(type, device, product) {
  const need = courseSize(product, device);
  const list = type?.storages || [];
  return (
    list.find((s) => storageGb(s.label) >= need + (Number(device?.courseSizeGb) || 1)) ||
    list.find((s) => storageGb(s.label) >= need) ||
    list[0]
  );
}

function OnDemandProduct() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [catalog, setCatalog] = useState(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState("device");
  const [deviceKey, setDeviceKey] = useState("");
  const [typeKey, setTypeKey] = useState("");
  const [storage, setStorage] = useState("");
  const [addPrint, setAddPrint] = useState(false);
  const [binding, setBinding] = useState("softbind");
  const [copies, setCopies] = useState(1);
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

  const settings = catalog?.settings;
  const product = useMemo(() => (catalog?.products || []).find((p) => p._id === id) || null, [catalog, id]);
  useDocumentMetadata(product ? `${product.name} | OnDemand | Digital Sanskrit Guru` : "OnDemand | Digital Sanskrit Guru");

  const devices = useMemo(() => (settings?.devices || []).filter((d) => product && courseFitsDevice(product, d.key)), [settings, product]);
  const printEnabled = settings?.printable?.enabled !== false && product?.printableAvailable === true;
  const device = devices.find((d) => d.key === deviceKey);
  const type = device?.types.find((t) => t.key === typeKey);
  const size = type?.storages.find((s) => s.label === storage);
  const capacity = storageGb(size?.label);
  const thisSize = device ? courseSize(product, device) : 0;
  const leftGb = Math.max(0, Math.round((capacity - thisSize) * 100) / 100);
  const roomFor = device && Number(device.courseSizeGb) > 0 ? Math.floor(leftGb / Number(device.courseSizeGb)) : 0;
  const fits = Boolean(size) && thisSize <= capacity;
  const showPrintAddOn = printEnabled && device?.key === "audio-device";
  const cheapestDevice = useMemo(() => {
    const prices = devices.flatMap((d) => d.types.flatMap((t) => t.storages.map((s) => Number(s.price || 0))));
    return prices.length ? Math.min(...prices) : 0;
  }, [devices]);

  const chooseDevice = (key) => {
    const d = devices.find((x) => x.key === key);
    if (!d) return;
    setDeviceKey(d.key);
    setTypeKey(d.types[0]?.key || "");
    setStorage(defaultStorage(d.types[0], d, product)?.label || "");
    if (d.key !== "audio-device") setAddPrint(false);
    setNote("");
  };

  const chooseType = (key) => {
    const t = device?.types.find((x) => x.key === key);
    if (!t) return;
    setTypeKey(t.key);
    setStorage(defaultStorage(t, device, product)?.label || "");
    setNote("");
  };

  const openPurchase = () => {
    // Start from the last choice made for this course, if any
    const saved = readSelection();
    const start = devices.find((d) => d.key === saved?.deviceKey) || devices[0];
    if (start && !deviceKey) {
      const t = start.types.find((x) => x.key === saved?.typeKey) || start.types[0];
      setDeviceKey(start.key);
      setTypeKey(t?.key || "");
      const s = t?.storages.find((x) => x.label === saved?.storage && courseSize(product, start) <= storageGb(x.label)) || defaultStorage(t, start, product);
      setStorage(s?.label || "");
    }
    if (!devices.length && printEnabled) setMode(PRINTABLE_ONLY);
    setNote("");
    setOpen(true);
  };

  useEffect(() => {
    document.body.classList.add("od-mobile-bar-on");
    return () => document.body.classList.remove("od-mobile-bar-on");
  }, []);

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

  const continueFlow = () => {
    if (mode === PRINTABLE_ONLY) {
      saveSelection({ mode: PRINTABLE_ONLY, sourceProduct: product._id, courses: [{ product: product._id, printable: binding, quantity: copies }] });
      navigate("/ondemand/checkout");
      return;
    }
    if (!device || !type || !size) {
      setNote("Please choose the device, type and storage.");
      return;
    }
    if (!fits) {
      setNote(`This course needs ${thisSize} GB. Choose a bigger storage size.`);
      return;
    }
    // Keep other courses already picked for the same device and size
    const saved = readSelection();
    const sameDevice = saved && saved.mode !== PRINTABLE_ONLY && saved.deviceKey === device.key && saved.typeKey === type.key && saved.storage === size.label;
    const others = sameDevice ? saved.courses.filter((c) => c.product !== product._id) : [];
    saveSelection({
      mode: "device",
      deviceKey: device.key,
      typeKey: type.key,
      storage: size.label,
      sourceProduct: product._id,
      courses: [{ product: product._id, printable: showPrintAddOn && addPrint ? binding : "" }, ...others]
    });
    navigate("/ondemand/courses");
  };

  if (failed) {
    return <div className="od-page"><p className="od-empty" role="alert">We couldn't load this course. Please try again.</p></div>;
  }
  if (!catalog) {
    return <div className="od-page"><p className="od-empty">Loading…</p></div>;
  }
  if (!product) {
    return (
      <div className="od-page od-narrow">
        <div className="od-card">
          <h1 className="od-title">Course not found</h1>
          <p className="od-empty">It may have been removed from OnDemand.</p>
          <Link className="od-btn od-btn-primary" to="/ondemand">See all OnDemand courses</Link>
        </div>
      </div>
    );
  }

  const canBuy = devices.length > 0 || printEnabled;
  const bindingCards = (
    <div className="od-binding-cards" role="radiogroup" aria-label="Binding">
      {["softbind", "hardbind"].map((b) => (
        <button key={b} type="button" role="radio" aria-checked={binding === b} className={`od-binding${binding === b ? " is-active" : ""}`} onClick={() => setBinding(b)}>
          <Printer size={18} aria-hidden="true" />
          <strong>{BINDING_LABELS[b]}</strong>
          <span>{b === "hardbind" ? "Durable hard cover" : "Flexible paperback"}</span>
          <em>{formatRupees(settings?.printable?.[b])}</em>
        </button>
      ))}
    </div>
  );

  return (
    <div className="od-page has-mobile-bar">
      <OnDemandSteps current={1} />
      <div className="od-product">
        <div className="od-product-media">
          <img src={product.image || NO_IMAGE} alt={product.name} />
        </div>

        <div className="od-product-info">
          <p className="od-eyebrow">{product.category || "OnDemand course"}</p>
          <h1 className="od-product-title">{product.name}</h1>
          <p className="od-product-price">{formatRupees(product.price)} <span>course price, incl. GST</span></p>
          {cheapestDevice > 0 ? <p className="od-product-sub">Device from {formatRupees(cheapestDevice)}, chosen in the next step</p> : null}
          {product.description ? <p className="od-product-desc">{product.description}</p> : null}

          <ul className="od-product-points">
            <li><Package size={16} aria-hidden="true" />Loaded on {devices.length ? devices.map((d) => d.label).join(", ") : "a device"}</li>
            <li><HardDrive size={16} aria-hidden="true" />Uses about {devices[0] ? courseSize(product, devices[0]) : 1} GB of storage</li>
            {printEnabled ? <li><Printer size={16} aria-hidden="true" />Printed book available (softbound or hardbound)</li> : null}
            <li><Truck size={16} aria-hidden="true" />Delivered within India</li>
          </ul>
        </div>

        <aside className="od-buy-box" aria-label="Buy">
          <p className="od-label">How it works</p>
          <ol className="od-how">
            <li>Choose the device, type and storage</li>
            <li>Add more courses that fit</li>
            <li>Review and pay</li>
          </ol>
          <p className="od-buy-price">{formatRupees(product.price)}</p>
          <p className="od-summary-hint">Device and delivery are added in the next steps.</p>
          <button type="button" className="od-btn od-btn-primary" onClick={openPurchase} disabled={!canBuy}>
            {canBuy ? "Continue to purchase" : "Not available right now"}
          </button>
          <p className="od-secure"><ShieldCheck size={14} aria-hidden="true" /> Secure payment by Razorpay</p>
        </aside>
      </div>

      <div className="od-mobile-bar">
        <p className="od-mobile-bar-total">
          <span>Course price · incl. GST</span>
          <strong>{formatRupees(product.price)}</strong>
        </p>
        <button type="button" className="od-btn od-btn-primary" onClick={openPurchase} disabled={!canBuy}>
          {canBuy ? "Continue" : "Not available"}
        </button>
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
                  <p className="od-modal-note">The printed book of this course, no device.</p>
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
                  <p className="od-modal-total"><span>Total (incl. GST)</span><strong>{formatRupees(Number(settings?.printable?.[binding] || 0) * copies)}</strong></p>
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
                        {device.types.map((t) => (
                          <button key={t.key} type="button" role="radio" aria-checked={t.key === typeKey} className={`od-pill${t.key === typeKey ? " is-active" : ""}`} onClick={() => chooseType(t.key)}>
                            {t.label}
                          </button>
                        ))}
                      </div>

                      <p className="od-label"><span className="od-step-no">3</span>Storage</p>
                      <div className="od-pills" role="radiogroup" aria-label="Storage size">
                        {type?.storages.map((s) => {
                          const tooSmall = thisSize > storageGb(s.label);
                          return (
                            <button key={s.label} type="button" role="radio" aria-checked={s.label === storage} disabled={tooSmall} title={tooSmall ? "Too small for this course" : undefined} className={`od-pill od-pill-storage${s.label === storage ? " is-active" : ""}`} onClick={() => { setStorage(s.label); setNote(""); }}>
                              <strong>{s.label}</strong>
                              <small>{Number(s.price) > 0 ? formatRupees(s.price) : "Included"}</small>
                            </button>
                          );
                        })}
                      </div>

                      {size ? (
                        <div className="od-capacity-info">
                          <p><span>This course</span><strong>{thisSize} GB</strong></p>
                          <p><span>Space left</span><strong>{leftGb} GB</strong></p>
                          <p><span>Room for</span><strong>about {roomFor} more course{roomFor === 1 ? "" : "s"}</strong></p>
                        </div>
                      ) : null}

                      {showPrintAddOn ? (
                        <div className="od-addon">
                          <label className="od-checkline">
                            <input type="checkbox" checked={addPrint} onChange={(e) => setAddPrint(e.target.checked)} />
                            <span>Add the printed book of this course</span>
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

            <div className="od-modal-actions">
              <button type="button" className="od-btn" onClick={() => setOpen(false)}>Cancel</button>
              <button type="button" className="od-btn od-btn-primary" onClick={continueFlow} disabled={mode !== PRINTABLE_ONLY && !fits}>
                {mode === PRINTABLE_ONLY ? "Buy printed book" : "Choose courses"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default OnDemandProduct;
