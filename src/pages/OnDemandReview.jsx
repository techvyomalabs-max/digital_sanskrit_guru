import { useEffect, useMemo, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import axios from "axios";
import { BookOpen, HardDrive, Printer, ShieldCheck } from "lucide-react";
import { useDocumentMetadata } from "../hooks/useDocumentMetadata";
import { BINDING_LABELS, PRINTABLE_ONLY, estimateSelection, formatRupees, loadOnDemandCatalog, printedPrice, readSelection, saveBundleToCart, setPendingAction, takePendingAction, formatSize, deliveryWindow, formatWindow } from "../utils/onDemand";
import { useAuth } from "../hooks/useAuth";
import OnDemandSteps from "../components/ondemand/OnDemandSteps";
import "./OnDemand.css";

// Step 3: check the bundle before checkout. Prices here are an estimate; the server
// works out the final price, with delivery, at checkout.
function OnDemandReview() {
  useDocumentMetadata("Review your bundle | OnDemand | Digital Sanskrit Guru");
  const navigate = useNavigate();
  const [selection] = useState(readSelection);
  const [catalog, setCatalog] = useState(null);
  const [failed, setFailed] = useState(false);
  const { token } = useAuth();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  // Saved to the account's cart; paid later on its own checkout
  const saveToCart = async () => {
    if (!token) {
      setPendingAction({ type: "cart", from: "review" });
      navigate("/login?redirect=/ondemand/review");
      return;
    }
    setSaving(true);
    setSaveError("");
    try {
      await saveBundleToCart(axios, token, selection);
      navigate("/cart");
    } catch (err) {
      setSaveError(err?.response?.data?.message || "Could not save the bundle. Please try again.");
      setSaving(false);
    }
  };

  useEffect(() => {
    document.body.classList.add("od-mobile-bar-on");
    return () => document.body.classList.remove("od-mobile-bar-on");
  }, []);

  useEffect(() => {
    let active = true;
    loadOnDemandCatalog(axios)
      .then((data) => active && setCatalog(data))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, []);

  // Back from logging in after "Save bundle to cart" as a guest: save it now
  useEffect(() => {
    if (!token || !selection || selection.mode === PRINTABLE_ONLY) return;
    if (!takePendingAction("cart", (a) => a.from === "review")) return;
    saveBundleToCart(axios, token, selection)
      .then(() => navigate("/cart"))
      .catch((err) => {
        setSaveError(err?.response?.data?.message || "Could not save the bundle. Please try again.");
        setSaving(false);
      });
  }, [token, selection, navigate]);

  const settings = catalog?.settings;
  const est = useMemo(() => estimateSelection(settings, catalog?.products, selection), [settings, catalog, selection]);

  if (!selection || selection.mode === PRINTABLE_ONLY) return <Navigate to="/ondemand" replace />;
  if (failed) return <div className="od-page"><p className="od-empty" role="alert">We couldn't load your bundle. Please try again.</p></div>;
  if (!catalog) return <div className="od-page"><p className="od-empty">Loading…</p></div>;
  if (!est.device || !est.size || !est.courses.length) return <Navigate to="/ondemand/courses" replace />;

  const { device, type, size } = est;

  return (
    <div className="od-page has-mobile-bar">
      <OnDemandSteps current={3} />
      <header className="od-flow-head">
        <div>
          <h1 className="od-title">Review your bundle</h1>
          <p className="od-intro">Check the device and products, then continue to checkout.</p>
        </div>
        <Link to="/ondemand/courses" className="od-btn">Back to products</Link>
      </header>

      <div className="od-layout">
        <section className="od-card" aria-label="Bundle items">
          <ul className="od-review-list">
            <li className="od-review-item">
              <span className="od-course-ph" aria-hidden="true"><HardDrive size={22} /></span>
              <div>
                <strong>{type.label} {size.label}</strong>
                <small>{device.label} · storage picked to fit your products · {formatSize(est.usedGb)} of {size.label} used</small>
                {size.inStock === false && settings?.backorderNote ? <small className="od-backorder">{settings.backorderNote}</small> : null}
              </div>
              <span className="od-review-price">{est.devicePrice > 0 ? formatRupees(est.devicePrice) : "Included"}</span>
            </li>
            {est.courses.map((c) => (
              <li key={c.product._id} className="od-review-item">
                {c.product.image ? <img src={c.product.image} alt="" loading="lazy" /> : <span className="od-course-ph" aria-hidden="true"><BookOpen size={22} /></span>}
                <div>
                  <strong>{c.product.name}</strong>
                  <small>
                    Loaded on the device
                    {c.printable ? (
                      <>
                        {" · "}
                        <Printer size={12} aria-hidden="true" /> {BINDING_LABELS[c.printable]} printed book +{formatRupees(printedPrice(settings, c.product, c.printable))}
                      </>
                    ) : null}
                  </small>
                </div>
                <span className="od-review-price">{formatRupees(c.product.price)}</span>
              </li>
            ))}
          </ul>
        </section>

        <aside className="od-summary" aria-label="Bundle summary">
          <h2>Bundle summary</h2>
          <dl>
            <div><dt>Device</dt><dd>{est.devicePrice > 0 ? formatRupees(est.devicePrice) : "Included"}</dd></div>
            <div><dt>{est.courses.length} product{est.courses.length === 1 ? "" : "s"}</dt><dd>{formatRupees(est.coursesTotal)}</dd></div>
            {est.printTotal > 0 ? <div><dt>Printed books</dt><dd>{formatRupees(est.printTotal)}</dd></div> : null}
          </dl>
          <p className="od-summary-total"><span>Total (incl. GST)</span><strong>{formatRupees(est.total)}</strong></p>
          {formatWindow(deliveryWindow(settings, { backorder: est.size?.inStock === false })) ? (
            <p className="od-eta">
              Arrives about <strong>{formatWindow(deliveryWindow(settings, { backorder: est.size?.inStock === false }))}</strong> if you order today
            </p>
          ) : null}
          <p className="od-summary-hint">Delivery is added at checkout, once you enter the address.</p>
          <button type="button" className="od-btn od-btn-primary" onClick={() => navigate("/ondemand/checkout")}>Continue to checkout</button>
          <button type="button" className="od-btn od-btn-secondary-full" onClick={saveToCart} disabled={saving}>{saving ? "Saving…" : "Save bundle to cart"}</button>
          {saveError ? <p className="od-note" role="alert">{saveError}</p> : null}
          <p className="od-secure"><ShieldCheck size={14} aria-hidden="true" /> Secure payment by Razorpay</p>
        </aside>
      </div>

      <div className="od-mobile-bar">
        <p className="od-mobile-bar-total">
          <span>Bundle · incl. GST</span>
          <strong>{formatRupees(est.total)}</strong>
        </p>
        <button type="button" className="od-btn od-btn-primary" onClick={() => navigate("/ondemand/checkout")}>Checkout</button>
      </div>
    </div>
  );
}

export default OnDemandReview;
