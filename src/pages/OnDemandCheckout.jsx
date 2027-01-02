import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import axios from "axios";
import { ArrowLeft, ArrowRight, CheckCircle2, Lock, Phone, Plus, ShieldCheck } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { useDocumentMetadata } from "../hooks/useDocumentMetadata";
import { loadRazorpayCheckout } from "../utils/loadRazorpay";
import { getStatesForCountry } from "../utils/locationData";
import { lookupPincode } from "../utils/pincodeLookup";
import { gstinPayload } from "../utils/gstin";
import GstinFields from "../components/GstinFields";
import { PRINTABLE_ONLY, formatWindow, onDemandProductPath, readSelection } from "../utils/onDemand";
import OnDemandSteps from "../components/ondemand/OnDemandSteps";
import UnconfirmedPaymentPanel from "../components/ondemand/UnconfirmedPaymentPanel";
import { orderCode } from "../components/ondemand/unconfirmedPayment";
import { useUnconfirmedPayment } from "../components/ondemand/useUnconfirmedPayment";
import { OnDemandCoursesPicker } from "./OnDemandCourses";
import "./Checkout.css";
import "./OnDemand.css";

// How long "Processing..." may last after paying before we show the "checking your payment" panel
const CONFIRM_WAIT = 30 * 1000;
// How long "Processing..." may last before Razorpay's window opens until we say it is slow
const SLOW_START = 20 * 1000;
// Pay waits while an address is saved. With no answer by then, the address is used for this order only
const SAVE_ADDRESS_WAIT = 20 * 1000;
const EMPTY_ADDRESS = { name: "", phone: "", address: "", landmark: "", city: "", state: "", pincode: "", country: "India" };
const INDIAN_STATES = getStatesForCountry("India");
// A new address starts with the signed-in customer's own name and phone; both can be changed
const newAddress = (user) => ({ ...EMPTY_ADDRESS, name: user?.name || "", phone: user?.phone || "" });

// Saved states can be typed differently ("karnataka", "Karnataka "); use the list's spelling
const matchState = (raw) => {
  const value = String(raw || "").trim();
  return INDIAN_STATES.find((s) => s.toLowerCase() === value.toLowerCase()) || value;
};
const asShipping = (a) => ({ ...EMPTY_ADDRESS, ...a, state: matchState(a?.state), country: "India" });
const isComplete = (a) =>
  ["name", "phone", "address", "city", "state"].every((k) => String(a?.[k] || "").trim()) && /^\d{6}$/.test(String(a?.pincode || "").trim());
// Two decimals, as on the store's checkout (₹1,499.00)
const money = (v) => `₹${(Number(v) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const locationText = (a) => [a?.city, a?.state, a?.pincode].filter(Boolean).join(", ");

function OnDemandCheckout() {
  useDocumentMetadata("OnDemand checkout | Digital Sanskrit Guru");
  const { token, user } = useAuth();
  const navigate = useNavigate();
  const [selection, setSelection] = useState(readSelection);
  const [pickerOpen, setPickerOpen] = useState(false); // "Back to your bundle": the products pop-up
  const printOnly = selection?.mode === PRINTABLE_ONLY;
  const backLink = printOnly && selection?.sourceProduct ? onDemandProductPath(selection.sourceProduct) : printOnly ? "/ondemand" : "/ondemand/courses";
  const productLink = selection?.sourceProduct ? onDemandProductPath(selection.sourceProduct) : "/ondemand";
  // Closing the pop-up (or its Checkout) reloads the bundle, so the quote follows any change
  const closePicker = () => {
    setPickerOpen(false);
    setSelection(readSelection());
  };

  const [addresses, setAddresses] = useState([]);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [choosing, setChoosing] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [draft, setDraft] = useState(() => newAddress(user));
  const [formError, setFormError] = useState("");
  const [savingAddress, setSavingAddress] = useState(false);
  const [gstInfo, setGstInfo] = useState({ enabled: false, gstin: "", businessName: "" });
  const [quote, setQuote] = useState(null);
  const [answeredFor, setAnsweredFor] = useState(null); // what the last price answer (or failure) was for
  const [quoteTry, setQuoteTry] = useState(0); // "Try again" after a failed price request
  const [paying, setPaying] = useState(false); // also locks what can change the order (see `inert` below): what's on screen is what is paid for
  const [message, setMessage] = useState("");
  const [closedPayment, setClosedPayment] = useState(null); // { orderId }: Razorpay's window was closed, and we don't know if it was paid
  const [placedId, setPlacedId] = useState("");
  const [slowStart, setSlowStart] = useState(false); // the payment window is taking long to open
  const slowTimer = useRef(null);
  const bundlePaid = useCallback(() => setSelection(null), []);
  const unconfirmed = useUnconfirmedPayment({ token, userId: String(user?._id || ""), onPlaced: setPlacedId, onBundlePaid: bundlePaid });

  const auth = useCallback(() => ({ headers: { Authorization: `Bearer ${token}` } }), [token]);
  const razorpayKey = import.meta.env.VITE_RAZORPAY_KEY_ID || "";

  useEffect(() => {
    if (!token) return;
    axios
      .get("/api/auth/addresses", auth())
      .then(({ data }) => {
        const list = Array.isArray(data?.addresses) ? data.addresses : [];
        setAddresses(list);
        const indian = list.map((a, i) => ({ a, i })).filter(({ a }) => !a.country || /^india$/i.test(a.country));
        const preferred = indian.find(({ a }) => a.isDefault) || indian[0];
        if (preferred) setSelectedIndex(preferred.i);
        else setShowForm(true);
      })
      .catch(() => setShowForm(true));
  }, [auth, token]);

  const selected = selectedIndex >= 0 ? addresses[selectedIndex] : null;
  const shipping = useMemo(() => (selected ? asShipping(selected) : null), [selected]);
  const abroad = Boolean(selected?.country) && !/^india$/i.test(selected.country);
  const shippingReady = Boolean(shipping) && !abroad && isComplete(shipping);
  const shipTo = shippingReady ? shipping : undefined;
  // From the moment the bundle or address changes until its price arrives, so an old total can't be paid
  const quoting = !(answeredFor && answeredFor.selection === selection && answeredFor.shipTo === shipTo && answeredFor.quoteTry === quoteTry);

  // The price with delivery, worked out again by the server for the chosen address
  useEffect(() => {
    if (!selection || !token) return undefined;
    let active = true;
    const timer = setTimeout(() => {
      axios
        .post("/api/ondemand/quote", { selection, shipping: shipTo }, auth())
        .then(({ data }) => active && (setQuote(data), setMessage("")))
        .catch((err) => {
          if (!active) return;
          setQuote(null); // the last total may be wrong now: don't show it or let it be paid
          setMessage(err?.response?.data?.message || "We couldn't work out the price.");
        })
        .finally(() => active && setAnsweredFor({ selection, shipTo, quoteTry }));
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [auth, selection, shipTo, quoteTry, token]);

  // Pay came back after an unconfirmed payment: bring the message beside it into view and give it
  // the keyboard focus, once, when the page has its final height
  const feedbackBox = useRef(null);
  const checkoutSettled = !selection || (!quoting && (showForm || Boolean(selected)));
  const broughtIntoView = useRef(false);
  useEffect(() => {
    if (!unconfirmed.payIsBack) broughtIntoView.current = false;
    if (!unconfirmed.payIsBack || !checkoutSettled || broughtIntoView.current || !feedbackBox.current) return;
    broughtIntoView.current = true;
    if (document.activeElement && document.activeElement !== document.body) return; // already using the page
    feedbackBox.current.focus({ preventScroll: true });
    feedbackBox.current.scrollIntoView({ block: "center", behavior: "instant" });
  }, [unconfirmed.payIsBack, checkoutSettled]);

  // A message that appeared by itself: bring it into view, since it can land behind a phone's bottom menu
  const [feedbackShown, setFeedbackShown] = useState(0);
  useEffect(() => {
    if (feedbackShown) feedbackBox.current?.scrollIntoView({ block: "center", behavior: "instant" });
  }, [feedbackShown]);

  // Only adds a message: the payment itself carries on
  const startSlowTimer = () => {
    clearTimeout(slowTimer.current);
    slowTimer.current = setTimeout(() => {
      setSlowStart(true);
      setFeedbackShown((n) => n + 1);
    }, SLOW_START);
  };
  const stopSlowTimer = () => {
    clearTimeout(slowTimer.current);
    setSlowStart(false);
  };
  useEffect(() => () => clearTimeout(slowTimer.current), []);

  const retryQuote = () => {
    setMessage("");
    setQuoteTry((n) => n + 1);
  };

  const setDraftField = (key) => (event) => setDraft((prev) => ({ ...prev, [key]: event.target.value }));
  const [pinNote, setPinNote] = useState("");
  const pinSeq = useRef(0);
  // PIN code first: fills the state and city from India Post (the customer can still change them)
  const changePincode = async (event) => {
    const pin = event.target.value.replace(/\D/g, "").slice(0, 6);
    setDraft((prev) => ({ ...prev, pincode: pin }));
    setPinNote("");
    if (pin.length !== 6) return;
    const seq = ++pinSeq.current;
    setPinNote("Looking up…");
    const found = await lookupPincode(pin);
    if (seq !== pinSeq.current) return;
    if (!found) {
      setPinNote("Couldn't find this PIN code. Please check it, or fill in the city and state.");
      return;
    }
    setDraft((prev) => ({ ...prev, state: found.state || prev.state, city: found.city || prev.city }));
    setPinNote(`Filled in: ${[found.city, found.state].filter(Boolean).join(", ")}`);
  };

  const openForm = (from = null) => {
    setDraft(from ? asShipping(from) : newAddress(user));
    setFormError("");
    setShowForm(true);
  };

  // Saves the address to the account, like the store's checkout, and uses it
  const saveAddress = async () => {
    const { __source: source, ...rest } = draft;
    const next = asShipping(rest);
    if (!isComplete(next)) {
      setFormError("Please fill in the name, phone, address, city, state and a 6-digit PIN code.");
      return;
    }
    setSavingAddress(true);
    setFormError("");
    const editing = source ? addresses.indexOf(source) : -1; // completing a saved address
    const list = editing >= 0 ? addresses.map((a, i) => (i === editing ? { ...a, ...next } : a)) : [...addresses, { ...next, label: "Home", isDefault: addresses.length === 0 }];
    try {
      const { data } = await axios.put("/api/auth/addresses", { addresses: list }, { ...auth(), timeout: SAVE_ADDRESS_WAIT });
      const saved = Array.isArray(data?.addresses) ? data.addresses : list;
      setAddresses(saved);
      setSelectedIndex(editing >= 0 ? editing : saved.length - 1);
    } catch {
      // Couldn't save to the account: still use it for this order
      setAddresses(list);
      setSelectedIndex(editing >= 0 ? editing : list.length - 1);
    } finally {
      setSavingAddress(false);
      setShowForm(false);
      setChoosing(false);
    }
  };

  const pay = async () => {
    setMessage("");
    unconfirmed.clearNotice();
    if (!shippingReady) {
      setMessage(abroad ? "OnDemand orders are delivered within India. Please choose an Indian address." : "Please choose a complete delivery address with a 6-digit PIN code.");
      return;
    }
    // Same check as the store checkout: ticked means GSTIN and business name are needed
    const gst = gstinPayload(gstInfo);
    if (gst.error) {
      setMessage(gst.error);
      return;
    }
    if (!razorpayKey) {
      setMessage("Online payment isn't set up on this site yet.");
      return;
    }
    setPaying(true);
    startSlowTimer();
    // An earlier payment may have been found since: say so before taking another one
    if (await unconfirmed.checkEarlier()) {
      stopSlowTimer();
      setPaying(false);
      return;
    }
    let confirming = false; // Razorpay took the payment: closing its window must not bring Pay back
    try {
      const Razorpay = await loadRazorpayCheckout();
      const { data } = await axios.post(
        "/api/ondemand/checkout",
        { selection, shipping, billing: gst.gstin ? { gstin: gst.gstin, businessName: gst.businessName } : {} },
        auth()
      );
      const rzp = new Razorpay({
        key: razorpayKey,
        amount: data.amount,
        currency: data.currency,
        name: "Digital Sanskrit Guru",
        description: printOnly ? "OnDemand printed book" : "OnDemand device bundle",
        order_id: data.razorpayOrderId,
        prefill: { name: data.customer?.name, email: data.customer?.email || user?.email, contact: data.customer?.phone },
        modal: {
          ondismiss: () => {
            if (confirming) return;
            setPaying(false);
            // A UPI request may still be approved in the buyer's own app, so never say "not charged" here
            setClosedPayment({ orderId: String(data.orderId) });
            setFeedbackShown((n) => n + 1);
          }
        },
        handler: async (response) => {
          confirming = true;
          setPaying(true); // in case the window's "closed" event came first
          setMessage("");
          setClosedPayment(null);
          const payment = unconfirmed.remember({
            selection,
            orderId: String(data.orderId),
            paymentId: String(response?.razorpay_payment_id || ""),
            savedBundleId: String(selection?.savedBundleId || "")
          });
          // No answer, or any error, means "not confirmed yet": no reply from here proves that no money was taken
          let panelShown = false;
          const showPanel = () => {
            if (panelShown) return;
            panelShown = true;
            unconfirmed.show(payment);
            setPaying(false);
          };
          const tooSlow = setTimeout(showPanel, CONFIRM_WAIT);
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
            unconfirmed.finish(payment);
            if (!panelShown) setPaying(false);
          } catch {
            showPanel();
          } finally {
            clearTimeout(tooSlow);
          }
        }
      });
      rzp.on("payment.failed", (resp) => {
        setMessage(resp?.error?.description || "The payment didn't go through. Please try again.");
      });
      stopSlowTimer(); // before the window opens: its text says this payment hasn't started
      rzp.open();
    } catch (err) {
      stopSlowTimer();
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
          <p>Order <strong>OD-{placedId.slice(-8).toUpperCase()}</strong>. We'll prepare it and send the tracking details when it ships.</p>
          <div className="od-done-actions">
            <Link className="od-btn od-btn-primary" to="/my-orders?tab=ondemand">View my OnDemand orders</Link>
            <Link className="od-btn" to="/">Continue shopping</Link>
          </div>
        </div>
      </div>
    );
  }

  if (unconfirmed.note) {
    return (
      <UnconfirmedPaymentPanel
        note={unconfirmed.note}
        earlier={unconfirmed.earlier}
        notice={unconfirmed.notice}
        checking={unconfirmed.checking}
        result={unconfirmed.result}
        onCheck={() => unconfirmed.check()}
        onPayAgain={() => unconfirmed.check("last")}
      />
    );
  }

  // One box for everything there is to say next to Pay
  const closedText = closedPayment && !paying ? (
    <>
      The payment window was closed. If you already approved this payment in your UPI or bank app, don't pay again yet. Your order should appear in{" "}
      <Link to="/my-orders?tab=ondemand">My OnDemand orders</Link>, usually within 30 minutes. If it isn't there after an hour,{" "}
      <Link to="/contact">contact us</Link> and quote {orderCode(closedPayment.orderId)}. If you didn't approve it, you can try again.
    </>
  ) : null;
  // With an earlier payment that may have gone through, "try again" alone would be unsafe
  const slowText = !slowStart
    ? ""
    : unconfirmed.warning || closedPayment
      ? "This is taking longer than usual. This new payment hasn't started, so you haven't been charged for it. You can refresh the page, but check My OnDemand orders for your earlier payment before you pay again."
      : "This is taking longer than usual. This payment hasn't started, so you haven't been charged for it. You can refresh the page and try again.";
  const feedback = [
    ["message", message],
    ["closed", closedText],
    ["slow", slowText],
    ["notice", unconfirmed.notice],
    ["warning", unconfirmed.warning]
  ].filter(([, text]) => text);
  const feedbackAlert = feedback.length ? (
    <div className="checkout-feedback" role="alert" ref={feedbackBox} tabIndex={-1}>
      <div>{feedback.map(([key, text]) => <p key={key}>{text}</p>)}</div>
    </div>
  ) : null;

  if (!selection) {
    return (
      <div className="od-page od-narrow">
        <div className="od-card">
          {feedbackAlert}
          <h1 className="od-title">Your bundle is empty</h1>
          <p>Choose a product and a device first.</p>
          <button type="button" className="od-btn od-btn-primary" onClick={() => navigate("/ondemand")}>Browse OnDemand products</button>
        </div>
      </div>
    );
  }

  const lines = quote?.lines || [];
  // Delivery is part of the total only once the price for this address has arrived
  const deliveryKnown = shippingReady && Boolean(quote) && answeredFor?.shipTo === shipTo;
  // Not while the saved addresses are still loading
  const needsAddress = !shippingReady && (showForm || Boolean(selected));
  const itemCount = lines.reduce((n, l) => n + (Number(l.quantity) || 1), 0);
  const payLabel = paying ? "Processing..." : quoting && !quote ? "Calculating Total..." : deliveryKnown ? `Pay ${money(quote.total)}` : "Pay";

  return (
    <div className="checkout-page od-checkout">
      <div inert={paying}>
        <OnDemandSteps current={printOnly ? 2 : 3} printOnly={printOnly} stepActions={printOnly ? {} : { 2: () => setPickerOpen(true) }} />
      </div>
      <div className="checkout-heading-row">
        <div className="checkout-heading-left">
          <div className="checkout-heading-title-wrap">
            <ShieldCheck size={24} className="checkout-heading-icon" />
            <h1>Checkout</h1>
          </div>
          {quote ? <span className="checkout-heading-count">{itemCount} {itemCount === 1 ? "item" : "items"}</span> : null}
        </div>
        <div className="checkout-heading-right" inert={paying}>
          {printOnly ? (
            <Link to={backLink} className="checkout-back-link od-checkout-back">
              <ArrowLeft size={15} />
              <span>Back to the product</span>
            </Link>
          ) : (
            <button type="button" className="checkout-back-link od-checkout-back" onClick={() => setPickerOpen(true)}>
              <ArrowLeft size={15} />
              <span>Add or remove products</span>
            </button>
          )}
        </div>
      </div>

      <div className="checkout-container">
        <section className="checkout-main" inert={paying}>
          {/* Step 1: Delivery address */}
          <div className="checkout-step-card">
            <div className="checkout-step-header">
              <div className="checkout-step-title-wrap">
                <span className="checkout-step-num">1</span>
                <h3>Delivery Address</h3>
              </div>
              {selected && !choosing && !showForm ? (
                <button type="button" className="checkout-step-change-btn" onClick={() => setChoosing(true)}>Change</button>
              ) : null}
            </div>

            {showForm ? (
              <div className="checkout-address-form-container">
                <div className="checkout-address-form-grid">
                  <div className="checkout-form-row two-col">
                    <label className="checkout-form-label">Full name
                      <input className="checkout-form-input" value={draft.name} onChange={setDraftField("name")} autoComplete="name" maxLength={120} placeholder="e.g. Rohan Sharma" />
                    </label>
                    <label className="checkout-form-label">Phone
                      <input className="checkout-form-input" value={draft.phone} onChange={setDraftField("phone")} autoComplete="tel" inputMode="tel" maxLength={15} placeholder="e.g. 9876543210" />
                    </label>
                  </div>
                  <label className="checkout-form-label">Address
                    <input className="checkout-form-input" value={draft.address} onChange={setDraftField("address")} autoComplete="street-address" maxLength={400} placeholder="Flat, house no., building, street, area" />
                  </label>
                  <div className="checkout-form-row two-col">
                    <label className="checkout-form-label">Landmark
                      <input className="checkout-form-input" value={draft.landmark || ""} onChange={setDraftField("landmark")} maxLength={160} placeholder="Optional landmark" />
                    </label>
                    <label className="checkout-form-label">PIN code
                      <input className="checkout-form-input" value={draft.pincode} onChange={changePincode} inputMode="numeric" autoComplete="postal-code" maxLength={6} placeholder="e.g. 560040" aria-describedby="od-pin-note" />
                      {pinNote ? <small id="od-pin-note" className="od-pin-note" role="status">{pinNote}</small> : null}
                    </label>
                  </div>
                  <div className="checkout-form-row two-col">
                    <label className="checkout-form-label">City
                      <input className="checkout-form-input" value={draft.city} onChange={setDraftField("city")} autoComplete="address-level2" maxLength={80} placeholder="e.g. Bengaluru" />
                    </label>
                    <label className="checkout-form-label">State
                      <select className="checkout-form-input" value={draft.state} onChange={setDraftField("state")}>
                        <option value="">Choose a state</option>
                        {INDIAN_STATES.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </label>
                  </div>
                  {formError ? <p className="checkout-form-error">{formError}</p> : null}
                  <p className="checkout-section-note">OnDemand orders are delivered within India.</p>
                </div>
                <div className="checkout-form-btn-row">
                  <button type="button" className="checkout-address-save-btn" onClick={saveAddress} disabled={savingAddress}>
                    {savingAddress ? "Saving..." : "Save and use this address"}
                  </button>
                  {addresses.length ? (
                    <button type="button" className="checkout-cancel-btn" onClick={() => setShowForm(false)}>Cancel</button>
                  ) : null}
                </div>
              </div>
            ) : selected && !choosing ? (
              <div className="checkout-compact-address-box">
                <div className="checkout-compact-address-info">
                  <div className="checkout-compact-name-row">
                    <strong className="checkout-compact-name">{selected.name}</strong>
                    {selected.label ? <span className="checkout-address-label">{selected.label}</span> : null}
                    {selected.isDefault ? <span className="default-badge">Default</span> : null}
                  </div>
                  <p className="checkout-compact-address-detail">{selected.address}</p>
                  {selected.landmark ? <p className="checkout-compact-address-detail">Landmark: {selected.landmark}</p> : null}
                  <p className="checkout-compact-address-detail">{locationText(shipping)}</p>
                  <p className="checkout-compact-phone"><Phone size={13} /> {selected.phone}</p>
                  {abroad ? (
                    <p className="checkout-form-error">OnDemand orders are delivered within India. Please choose an Indian address.</p>
                  ) : !shippingReady ? (
                    <p className="checkout-form-error">
                      This address is missing {!shipping.state ? "the state" : "some details"}.{" "}
                      <button type="button" className="checkout-cancel-link-btn" onClick={() => openForm({ ...selected, __source: selected })}>Complete it</button>
                    </p>
                  ) : null}
                </div>
              </div>
            ) : (
              <>
                <div className="checkout-section-action-bar">
                  <p className="checkout-section-note">Select an existing address or add a new delivery location:</p>
                  <div className="checkout-address-actions">
                    <button type="button" className="checkout-add-address-btn" onClick={() => openForm()}>
                      <Plus size={14} /> Add New Address
                    </button>
                    {selected ? (
                      <button type="button" className="checkout-cancel-link-btn" onClick={() => setChoosing(false)}>Cancel</button>
                    ) : null}
                  </div>
                </div>
                <div className="address-list">
                  {addresses.map((item, index) => (
                    <div
                      key={`${item.address}-${index}`}
                      className={`address-card ${selectedIndex === index ? "selected" : ""}`}
                      onClick={() => { setSelectedIndex(index); setChoosing(false); }}
                    >
                      <input type="radio" checked={selectedIndex === index} onChange={() => { setSelectedIndex(index); setChoosing(false); }} />
                      <div className="address-info">
                        <div className="address-card-topline">
                          <strong>{item.name}</strong>
                          <div className="address-badge-row">
                            {item.label ? <span className="checkout-address-label">{item.label}</span> : null}
                            {item.isDefault ? <span className="default-badge">Default</span> : null}
                          </div>
                        </div>
                        <p className="address-line">{item.address}</p>
                        {item.landmark ? <p className="address-muted">Landmark: {item.landmark}</p> : null}
                        {locationText(item) ? <p className="address-muted">{locationText(item)}</p> : null}
                        <p className="address-phone"><Phone size={12} /> {item.phone}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>

          {/* Step 2: Billing / GST invoice */}
          <div className="checkout-step-card">
            <div className="checkout-step-header">
              <div className="checkout-step-title-wrap">
                <span className="checkout-step-num">2</span>
                <h3>Billing</h3>
              </div>
            </div>
            <p className="checkout-section-note">The invoice is made out to the delivery address.</p>
            <GstinFields value={gstInfo} onChange={setGstInfo} idPrefix="od-checkout" />
          </div>
        </section>

        {/* Order summary */}
        <aside className="order-summary">
          <div className="checkout-summary-head">
            <ShieldCheck size={20} className="summary-shield-icon" />
            <h3>Order Summary</h3>
          </div>

          <div className="summary-products">
            {lines.map((line, i) => {
              const qty = Math.max(1, Number(line.quantity) || 1);
              return (
                <div key={`${line.kind}-${i}`} className="summary-item-wrapper">
                  <div className="summary-item-head">
                    <span className="summary-item-name">{line.name}</span>
                    <strong className="summary-item-total">{line.price > 0 ? money(line.price * qty) : "Included"}</strong>
                  </div>
                  <div className="summary-item-sub">
                    <span>{qty} × {money(line.price)}</span>
                    {line.hsnSac ? <span className="summary-item-hsn">HSN/SAC: {line.hsnSac}</span> : null}
                    <span className="summary-item-gst">GST: {Number(line.gstRate) || 0}%</span>
                  </div>
                  {line.kind === "device" && quote?.device?.storage ? (
                    <p className="od-checkout-storage">
                      {quote.device.storage}, sized to fit your products
                    </p>
                  ) : null}
                  {line.kind === "device" && quote?.device?.backorder && quote?.backorderNote ? (
                    <p className="od-checkout-storage od-backorder">{quote.backorderNote}</p>
                  ) : null}
                </div>
              );
            })}
            {!quote ? <p className="checkout-section-note">{quoting ? "Working out the price…" : "—"}</p> : null}
          </div>

          {quote ? (
            <>
              <div className="checkout-summary-breakdown">
                <div className="summary-item">
                  <span>Items (incl. GST)</span>
                  <strong>{money(quote.subtotal)}</strong>
                </div>
                <div className="summary-item">
                  <span>Delivery</span>
                  <span>
                    {!shippingReady ? (
                      <strong>Choose an address</strong>
                    ) : !deliveryKnown ? (
                      <strong>Working out…</strong>
                    ) : Number(quote.deliveryCharge) === 0 ? (
                      <strong className="delivery-free-badge">FREE</strong>
                    ) : (
                      <strong>{money(quote.deliveryCharge)}</strong>
                    )}
                  </span>
                </div>
                {formatWindow(quote.expectedDelivery) ? (
                  <div className="summary-item od-eta-row">
                    <span>Arrives about</span>
                    <strong>{formatWindow(quote.expectedDelivery)}</strong>
                  </div>
                ) : null}
              </div>
              <div className="checkout-summary-grand-total">
                <div className="grand-total-left">
                  <span className="grand-total-label">{deliveryKnown ? "Order total (inclusive of all taxes)" : "Total before delivery"}</span>
                  {deliveryKnown || !quote.deliveryCharge ? <span className="grand-total-tax-note">Includes GST of {money(quote.gstAmount)}</span> : null}
                </div>
                <span className="grand-total-val">{money(deliveryKnown ? quote.total : quote.subtotal)}</span>
              </div>
            </>
          ) : null}

          {/* Next to Pay, so it's on screen when Pay is pressed on a phone */}
          {feedbackAlert}
          {!quote && answeredFor ? (
            <button type="button" className="od-btn od-checkout-retry" onClick={retryQuote} disabled={quoting}>{quoting ? "Trying again…" : "Try again"}</button>
          ) : null}

          <button type="button" className="pay-now-btn" onClick={pay} disabled={paying || savingAddress || pickerOpen || quoting || !quote || !shippingReady} aria-describedby={needsAddress ? "od-pay-hint" : undefined}>
            <Lock size={16} />
            <span>{payLabel}</span>
            <ArrowRight size={16} />
          </button>
          {needsAddress ? <p id="od-pay-hint" className="od-pay-hint">Save your delivery address to continue.</p> : null}
          <p className="checkout-policy-note">Your payment is processed securely via Razorpay. Order is confirmed immediately upon payment.</p>
        </aside>
      </div>
      {pickerOpen ? (
        <OnDemandCoursesPicker
          asDialog
          onClose={closePicker}
          onCheckout={closePicker}
          onChangeDevice={() => navigate(productLink)}
        />
      ) : null}
    </div>
  );
}

export default OnDemandCheckout;
