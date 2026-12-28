import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AlertTriangle, ArrowRight, HardDrive, Info, Lock, Printer, Trash2 } from "lucide-react";
import "../../pages/OnDemand.css";
import { useOnDemandCart } from "../../utils/onDemandCart";
import { BINDING_LABELS, PRINTABLE_ONLY, onDemandProductPath, saveSelection } from "../../utils/onDemand";

// OnDemand bundles saved to the cart. Each is paid on its own checkout (it becomes an
// OnDemand order with the OD invoice series), never together with the store items.
const money = (v) => `₹${(Number(v) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// alone: nothing else is in the cart, so the note doesn't mention "the items above"
function OnDemandCartSection({ onCount = null, alone = false }) {
  const navigate = useNavigate();
  const { bundles, remove: removeBundle, refresh } = useOnDemandCart();
  const [removing, setRemoving] = useState("");

  // Up to date whenever the Cart page opens
  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (onCount) onCount(bundles.length);
  }, [bundles.length, onCount]);

  if (!bundles.length) return null;

  const remove = async (bundle) => {
    setRemoving(bundle._id);
    try {
      await removeBundle(bundle._id);
    } catch {
      // keep it listed; the next visit tries again
    } finally {
      setRemoving("");
    }
  };

  const checkout = (bundle) => {
    saveSelection({ ...bundle.selection, savedBundleId: bundle._id });
    navigate("/ondemand/checkout");
  };

  const items = (
    <div className="cart-items">
      {bundles.map((bundle) => {
        const quote = bundle.quote;
        const printOnly = bundle.selection?.mode === PRINTABLE_ONLY;
        const lines = quote?.lines || [];
        const device = lines.find((l) => l.kind === "device");
        const others = lines.filter((l) => l.kind !== "device");
        const source = bundle.selection?.sourceProduct;
        const image = lines.find((l) => l.image)?.image || "";
        // Printed books: name the book, not just "Printed books"
        const bookNames = printOnly ? others.map((l) => String(l.name || "").replace(/:\s*printed book.*$/i, "")).filter(Boolean) : [];
        const printTitle = bookNames.length ? `${bookNames[0]}${bookNames.length > 1 ? ` + ${bookNames.length - 1} more` : ""}` : "Printed book";
        return (
          <div key={bundle._id} className="cart-item">
            <div className="cart-item-top-row">
              <Link to={source ? onDemandProductPath(source) : "/ondemand"} className="cart-image-wrap">
                {image ? <img src={image} alt="" className="cart-image" /> : <span className="cart-image od-cart-ph" aria-hidden="true">{printOnly ? <Printer size={28} /> : <HardDrive size={28} />}</span>}
              </Link>
              <div className="cart-info">
                <div className="cart-item-meta-top">
                  <span className="cart-item-category-pill">{printOnly ? <Printer size={11} /> : <HardDrive size={11} />}{printOnly ? "Printed book" : "OnDemand device"}</span>
                </div>
                <h3 className="cart-item-title">
                  {printOnly ? printTitle : device ? device.name : `${bundle.selection?.storage || ""} device`}
                </h3>
                {quote ? (
                  <ul className="od-cart-lines">
                    {others.map((l, i) => (
                      <li key={i}>
                        {l.name}
                        {Number(l.quantity) > 1 ? ` × ${l.quantity}` : ""}
                        {l.binding && !printOnly ? ` (${BINDING_LABELS[l.binding]})` : ""}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="od-cart-problem"><AlertTriangle size={14} aria-hidden="true" /> {bundle.problem}</p>
                )}
              </div>
              <div className="cart-item-price-col">
                <strong className="cart-item-total-price">{quote ? money(quote.total) : "—"}</strong>
                <span className="cart-item-unit-price">incl. GST, delivery at checkout</span>
              </div>
            </div>
            <div className="cart-item-actions-row">
              <div className="cart-item-quick-actions">
                <button type="button" className="cart-action-btn cart-remove-btn" onClick={() => remove(bundle)} disabled={removing === bundle._id}>
                  <Trash2 size={14} />
                  <span>{removing === bundle._id ? "Removing..." : "Remove"}</span>
                </button>
              </div>
              <button type="button" className="od-cart-checkout-btn" onClick={() => checkout(bundle)} disabled={!quote}>
                <span>Checkout this {printOnly ? "order" : "bundle"}</span>
                <ArrowRight size={15} />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );

  // In the cart's OnDemand tab: the same layout as the Store tab, items left, summary right
  if (alone) {
    const priced = bundles.filter((b) => b.quote);
    const total = priced.reduce((sum, b) => sum + Number(b.quote.total || 0), 0);
    const gst = priced.reduce((sum, b) => sum + Number(b.quote.gstAmount || 0), 0);
    const count = bundles.length;
    const countText = `${count} ${count === 1 ? "bundle" : "bundles"}`;
    const only = count === 1 ? bundles[0] : null;
    return (
      <div className="cart-container od-cart-alone">
        <div className="cart-items-panel">
          {items}
          <div className="cart-subtotal-inline-bar">
            <span className="cart-subtotal-label">Subtotal ({countText}, incl. GST):</span>
            <strong className="cart-subtotal-value">{money(total)}</strong>
          </div>
        </div>
        <aside className="cart-summary" aria-label="OnDemand summary">
          <div className="cart-summary-head">
            <HardDrive size={20} className="summary-shield-icon" />
            <h3>OnDemand Summary</h3>
          </div>
          <div className="cart-summary-breakdown">
            <div className="cart-summary-row">
              <span className="summary-row-label">Items (incl. GST)</span>
              <span className="summary-row-val">{money(total)}</span>
            </div>
            <div className="cart-summary-row">
              <span className="summary-row-label">Delivery</span>
              <span className="summary-row-val">At checkout</span>
            </div>
          </div>
          <div className="cart-summary-grand-total">
            <div className="grand-total-left">
              <span className="grand-total-label">Total (before delivery)</span>
              <span className="grand-total-tax-note">{gst > 0 ? `Includes GST of ${money(gst)}` : "Delivered within India"}</span>
            </div>
            <span className="grand-total-val">{money(total)}</span>
          </div>
          {only ? (
            <button type="button" className="checkout-btn" onClick={() => checkout(only)} disabled={!only.quote}>
              <Lock size={16} />
              <span>Proceed to Checkout</span>
              <ArrowRight size={16} />
            </button>
          ) : (
            <p className="cart-summary-note od-cart-alone-note">
              <Info size={14} aria-hidden="true" />
              <span>Each bundle has its own checkout: press "Checkout this bundle" on the one you want to pay for.</span>
            </p>
          )}
        </aside>
      </div>
    );
  }

  return (
    <div className="saved-later-section od-cart-section" aria-labelledby="od-cart-title">
      <div className="saved-later-head">
        <HardDrive size={18} className="saved-later-head-icon" />
        <h3 id="od-cart-title">OnDemand ({bundles.length})</h3>
      </div>
      <p className="od-cart-note">Each OnDemand item is paid separately from the items above, with its own checkout.</p>

      {items}
    </div>
  );
}

export default OnDemandCartSection;
