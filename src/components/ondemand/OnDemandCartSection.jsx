import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AlertTriangle, ArrowRight, HardDrive, Printer, Trash2 } from "lucide-react";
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

  return (
    <div className="saved-later-section od-cart-section" aria-labelledby="od-cart-title">
      <div className="saved-later-head">
        <HardDrive size={18} className="saved-later-head-icon" />
        <h3 id="od-cart-title">OnDemand ({bundles.length})</h3>
      </div>
      <p className="od-cart-note">{alone ? "Each OnDemand item has its own checkout." : "Each OnDemand item is paid separately from the items above, with its own checkout."}</p>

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
    </div>
  );
}

export default OnDemandCartSection;
