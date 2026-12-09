import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import axios from "axios";
import { CheckCircle2, ShieldCheck } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { useDocumentMetadata } from "../hooks/useDocumentMetadata";
import { loadRazorpayCheckout } from "../utils/loadRazorpay";
import { getStatesForCountry } from "../utils/locationData";
import { PRINTABLE_ONLY, clearSelection, formatRupees, onDemandProductPath, readSelection } from "../utils/onDemand";
import OnDemandSteps from "../components/ondemand/OnDemandSteps";
import "./OnDemand.css";

const EMPTY_ADDRESS = { name: "", phone: "", address: "", landmark: "", city: "", state: "", pincode: "", country: "India" };
const INDIAN_STATES = getStatesForCountry("India");

function OnDemandCheckout() {
  useDocumentMetadata("OnDemand checkout | Digital Sanskrit Guru");
  const { token, user } = useAuth();
  const navigate = useNavigate();
  const [selection] = useState(readSelection);
  const printOnly = selection?.mode === PRINTABLE_ONLY;
  const changeLink = printOnly && selection?.sourceProduct ? onDemandProductPath(selection.sourceProduct) : printOnly ? "/ondemand" : "/ondemand/review";
  const [addresses, setAddresses] = useState([]);
  const [address, setAddress] = useState(EMPTY_ADDRESS);
  const [wantsGst, setWantsGst] = useState(false);
  const [gstin, setGstin] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [quote, setQuote] = useState(null);
  const [quoting, setQuoting] = useState(false);
  const [paying, setPaying] = useState(false);
  const [message, setMessage] = useState("");
  const [placedId, setPlacedId] = useState("");

  const auth = useCallback(() => ({ headers: { Authorization: `Bearer ${token}` } }), [token]);
  const razorpayKey = import.meta.env.VITE_RAZORPAY_KEY_ID || "";

  useEffect(() => {
    if (!token) return;
    axios
      .get("/api/auth/addresses", auth())
      .then(({ data }) => {
        const list = Array.isArray(data?.addresses) ? data.addresses.filter((a) => !a.country || /^india$/i.test(a.country)) : [];
        setAddresses(list);
        const preferred = list.find((a) => a.isDefault) || list[0];
        if (preferred) setAddress({ ...EMPTY_ADDRESS, ...preferred, country: "India" });
      })
      .catch(() => {});
  }, [auth, token]);

  const addressComplete = ["name", "phone", "address", "city", "state"].every((k) => String(address[k] || "").trim()) && /^\d{6}$/.test(String(address.pincode || "").trim());

  // The price with delivery, worked out again by the server whenever the address is complete
  useEffect(() => {
    if (!selection || !token) return undefined;
    let active = true;
    const timer = setTimeout(() => {
      setQuoting(true);
      axios
        .post("/api/ondemand/quote", { selection, shipping: addressComplete ? address : undefined }, auth())
        .then(({ data }) => active && (setQuote(data), setMessage("")))
        .catch((err) => active && setMessage(err?.response?.data?.message || "We couldn't work out the price."))
        .finally(() => active && setQuoting(false));
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [address, addressComplete, auth, selection, token]);

  const setField = (key) => (event) => setAddress((prev) => ({ ...prev, [key]: event.target.value }));

  const pay = async () => {
    setMessage("");
    if (!addressComplete) {
      setMessage("Please fill in the full delivery address with a 6-digit PIN code.");
      return;
    }
    if (!razorpayKey) {
      setMessage("Online payment isn't set up on this site yet.");
      return;
    }
    setPaying(true);
    try {
      const Razorpay = await loadRazorpayCheckout();
      const { data } = await axios.post(
        "/api/ondemand/checkout",
        { selection, shipping: address, billing: wantsGst ? { gstin, businessName } : {} },
        auth()
      );
      const rzp = new Razorpay({
        key: razorpayKey,
        amount: data.amount,
        currency: data.currency,
        name: "Digital Sanskrit Guru",
        description: "OnDemand device bundle",
        order_id: data.razorpayOrderId,
        prefill: { name: data.customer?.name, email: data.customer?.email || user?.email, contact: data.customer?.phone },
        modal: { ondismiss: () => setPaying(false) },
        handler: async (response) => {
          try {
            await axios.post(
              "/api/ondemand/checkout/confirm",
              {
                orderId: data.orderId,
                razorpayOrderId: response.razorpay_order_id,
                razorpayPaymentId: response.razorpay_payment_id,
                razorpaySignature: response.razorpay_signature
              },
              auth()
            );
            clearSelection();
            setPlacedId(String(data.orderId));
          } catch (err) {
            setMessage(err?.response?.data?.message || "We couldn't confirm the payment. If money was taken, it will be matched to your order shortly.");
          } finally {
            setPaying(false);
          }
        }
      });
      rzp.on("payment.failed", (resp) => {
        setMessage(resp?.error?.description || "The payment didn't go through. Please try again.");
      });
      rzp.open();
    } catch (err) {
      setMessage(err?.response?.data?.message || "Payment could not be started. Please try again.");
      setPaying(false);
    }
  };

  if (placedId) {
    return (
      <div className="od-page od-narrow">
        <div className="od-card od-done">
          <CheckCircle2 size={44} aria-hidden="true" />
          <h1>Thank you! Your order is placed.</h1>
          <p>Order <strong>OD-{placedId.slice(-8).toUpperCase()}</strong>. We'll prepare your device and send the tracking details when it ships.</p>
          <div className="od-done-actions">
            <Link className="od-btn od-btn-primary" to="/ondemand/orders">View my OnDemand orders</Link>
            <Link className="od-btn" to="/">Continue shopping</Link>
          </div>
        </div>
      </div>
    );
  }

  if (!selection) {
    return (
      <div className="od-page od-narrow">
        <div className="od-card">
          <h1 className="od-title">Your bundle is empty</h1>
          <p>Choose a device and courses first.</p>
          <button type="button" className="od-btn od-btn-primary" onClick={() => navigate("/ondemand")}>Browse OnDemand courses</button>
        </div>
      </div>
    );
  }

  return (
    <div className="od-page">
      <OnDemandSteps current={printOnly ? 2 : 4} printOnly={printOnly} />
      <h1 className="od-title">Checkout</h1>
      <div className="od-layout">
        <div className="od-steps">
          <section className="od-card" aria-labelledby="od-address-title">
            <h2 id="od-address-title">Delivery address</h2>
            {addresses.length > 0 && (
              <label className="od-form-field">
                <span>Saved addresses</span>
                <select onChange={(e) => { const a = addresses[Number(e.target.value)]; if (a) setAddress({ ...EMPTY_ADDRESS, ...a, country: "India" }); }} defaultValue="">
                  <option value="" disabled>Choose a saved address</option>
                  {addresses.map((a, i) => (
                    <option key={`${a.address}-${i}`} value={i}>{[a.name, a.address, a.city].filter(Boolean).join(", ")}</option>
                  ))}
                </select>
              </label>
            )}
            <div className="od-form-grid">
              <label className="od-form-field"><span>Full name</span><input value={address.name} onChange={setField("name")} autoComplete="name" maxLength={120} /></label>
              <label className="od-form-field"><span>Phone</span><input value={address.phone} onChange={setField("phone")} autoComplete="tel" inputMode="tel" maxLength={15} /></label>
              <label className="od-form-field od-span-2"><span>Address</span><input value={address.address} onChange={setField("address")} autoComplete="street-address" maxLength={400} /></label>
              <label className="od-form-field"><span>Landmark (optional)</span><input value={address.landmark || ""} onChange={setField("landmark")} maxLength={160} /></label>
              <label className="od-form-field"><span>City</span><input value={address.city} onChange={setField("city")} autoComplete="address-level2" maxLength={80} /></label>
              <label className="od-form-field">
                <span>State</span>
                <select value={address.state} onChange={setField("state")}>
                  <option value="">Choose a state</option>
                  {INDIAN_STATES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
              <label className="od-form-field"><span>PIN code</span><input value={address.pincode} onChange={setField("pincode")} inputMode="numeric" autoComplete="postal-code" maxLength={6} /></label>
            </div>
            <p className="od-hint">OnDemand orders are delivered within India.</p>

            <label className="od-check-row">
              <input type="checkbox" checked={wantsGst} onChange={(e) => setWantsGst(e.target.checked)} />
              <span>I want a GST invoice for my business</span>
            </label>
            {wantsGst && (
              <div className="od-form-grid">
                <label className="od-form-field"><span>GSTIN</span><input value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} maxLength={15} /></label>
                <label className="od-form-field"><span>Business name</span><input value={businessName} onChange={(e) => setBusinessName(e.target.value)} maxLength={160} /></label>
              </div>
            )}
          </section>
        </div>

        <aside className="od-summary" aria-label="Order summary">
          <h2>Order summary</h2>
          {quote ? (
            <>
              <ul className="od-lines">
                {quote.lines.map((line, i) => (
                  <li key={`${line.kind}-${i}`}>
                    <span>{line.name}{Number(line.quantity) > 1 ? ` × ${line.quantity}` : ""}</span>
                    <strong>{line.price > 0 ? formatRupees(line.price * (Number(line.quantity) || 1)) : "Included"}</strong>
                  </li>
                ))}
              </ul>
              <dl>
                <div><dt>Items (incl. GST)</dt><dd>{formatRupees(quote.subtotal)}</dd></div>
                <div><dt>Delivery</dt><dd>{addressComplete ? formatRupees(quote.deliveryCharge) : "Add your address"}</dd></div>
              </dl>
              <p className="od-summary-total"><span>Total</span><strong>{formatRupees(quote.total)}</strong></p>
              <p className="od-summary-hint">Includes GST of {formatRupees(quote.gstAmount)}.</p>
            </>
          ) : (
            <p className="od-summary-hint">{quoting ? "Working out the price…" : "—"}</p>
          )}
          {message && <p className="od-note" role="alert">{message}</p>}
          <button type="button" className="od-btn od-btn-primary" onClick={pay} disabled={paying || quoting || !quote || !addressComplete}>
            {paying ? "Opening payment…" : quote && addressComplete ? `Pay ${formatRupees(quote.total)}` : "Pay"}
          </button>
          <p className="od-secure"><ShieldCheck size={15} aria-hidden="true" />Secure payment by Razorpay</p>
          <Link className="od-back" to={changeLink}>{printOnly ? "Change printed book" : "Change bundle"}</Link>
        </aside>
      </div>
    </div>
  );
}

export default OnDemandCheckout;
