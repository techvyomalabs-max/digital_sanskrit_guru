import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { Clock } from "lucide-react";
import { paymentRef } from "./unconfirmedPayment";

// Shown instead of checkout while a payment isn't confirmed, so nobody is charged twice.
// "Try paying again" always works: it checks once more, then brings Pay back.
function UnconfirmedPaymentPanel({ note, checking, result, onCheck, onPayAgain }) {
  const heading = useRef(null);
  useEffect(() => heading.current?.focus(), []);
  const ref = paymentRef(note);

  return (
    <div className="od-page od-narrow">
      <div className="od-card od-unconfirmed">
        <Clock size={44} aria-hidden="true" />
        <h1 ref={heading} tabIndex={-1}>We're checking your payment</h1>
        <p>
          We couldn't confirm your payment yet. Please don't pay again for now. If money was taken, we look for it automatically, usually within 30 minutes.
          Your order will then appear in My OnDemand orders. If it isn't there after an hour, contact us with this {note.paymentId ? "payment ID" : "order number"}.
        </p>
        <p className="od-unconfirmed-ref">{ref.label}: <strong>{ref.value}</strong></p>
        <div className="od-unconfirmed-actions">
          <button type="button" className="od-btn od-btn-primary" onClick={onCheck} disabled={Boolean(checking)}>{checking ? "Checking…" : "Check again"}</button>
          <Link className="od-btn" to="/my-orders?tab=ondemand">View my OnDemand orders</Link>
        </div>
        <p className="od-unconfirmed-result" role="status">{checking ? "Checking your order…" : result}</p>
        <div className="od-unconfirmed-links">
          <button type="button" onClick={onPayAgain} disabled={checking === "last"}>I wasn't charged. Try paying again</button>
          <Link to="/contact">Contact us</Link>
        </div>
      </div>
    </div>
  );
}

export default UnconfirmedPaymentPanel;
