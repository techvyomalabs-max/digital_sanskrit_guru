import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import axios from "axios";
import { ArrowLeft, Download, RefreshCw, Usb } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import AdminSidebar from "../components/admin/AdminSidebar";
import { formatDate, formatDateTime } from "../utils/date";
import { formatRupees, statusBadgeClass } from "../utils/onDemand";
import "./AdminShared.css";
import "./AdminDashboard.css";
import "./AdminOnDemand.css";

const NEXT_STATUSES = ["Placed", "Preparing device", "Shipped", "Delivered", "Cancelled"];

function AdminOnDemandOrderDetails() {
  const { id } = useParams();
  const { token } = useAuth();
  const [order, setOrder] = useState(null);
  const [form, setForm] = useState({ status: "", courier: "", trackingNumber: "", trackingUrl: "", adminNote: "" });
  const [refund, setRefund] = useState({ open: false, amount: "", note: "" });
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [busy, setBusy] = useState("");

  const auth = useCallback(() => ({ headers: { Authorization: `Bearer ${token}` } }), [token]);

  const applyOrder = (next) => {
    setOrder(next);
    setForm({
      status: next.status,
      courier: next.courier || "",
      trackingNumber: next.trackingNumber || "",
      trackingUrl: next.trackingUrl || "",
      adminNote: next.adminNote || ""
    });
  };

  useEffect(() => {
    axios
      .get(`/api/ondemand/admin/orders/${id}`, auth())
      .then(({ data }) => applyOrder(data.order))
      .catch((err) => setError(err?.response?.data?.message || "Failed to load the order."));
  }, [auth, id]);

  const run = async (key, request, okMessage) => {
    setBusy(key);
    setError("");
    setSuccess("");
    try {
      const { data } = await request();
      if (data?.order) applyOrder(data.order);
      setSuccess(data?.message || okMessage);
      return true;
    } catch (err) {
      setError(err?.response?.data?.message || "That didn't work. Please try again.");
      return false;
    } finally {
      setBusy("");
    }
  };

  const save = () => run("save", () => axios.patch(`/api/ondemand/admin/orders/${id}`, form, auth()), "Saved.");
  const checkPayment = () => run("payment", () => axios.post(`/api/ondemand/admin/orders/${id}/check-payment`, {}, auth()), "Payment recorded.");
  const markRefunded = async () => {
    const ok = await run(
      "refund",
      () => axios.patch(`/api/ondemand/admin/orders/${id}`, { markRefunded: true, refundedAmount: Number(refund.amount), refundNote: refund.note }, auth()),
      "Marked as refunded."
    );
    if (ok) setRefund({ open: false, amount: "", note: "" });
  };

  const downloadInvoice = async () => {
    setBusy("invoice");
    try {
      const res = await axios.get(`/api/ondemand/admin/orders/${id}/invoice`, { ...auth(), responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = `Invoice-${String(order.invoiceNumber).replace(/\//g, "-")}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError("The invoice couldn't be downloaded.");
    } finally {
      setBusy("");
    }
  };

  const field = (key) => (e) => setForm((prev) => ({ ...prev, [key]: e.target.value }));

  if (!order) {
    return (
      <div className="admin-layout">
        <AdminSidebar />
        <div className="admin-main">{error ? <p className="aod-error" role="alert">{error}</p> : <p className="aod-muted">Loading…</p>}</div>
      </div>
    );
  }

  const ref = `OD-${String(order._id).slice(-8).toUpperCase()}`;
  const ship = order.shipping || {};
  const isPaid = order.paymentStatus === "Paid";
  const delivery = order.taxDetails?.delivery;

  return (
    <div className="admin-layout">
      <AdminSidebar />
      <div className="admin-main">
        <Link to="/admin/ondemand/orders" className="aod-btn" style={{ marginBottom: 12 }}><ArrowLeft size={15} aria-hidden="true" />All OnDemand orders</Link>
        <div className="admin-header">
          <div>
            <h1><Usb size={24} className="ui-inline-icon" aria-hidden="true" />Order {ref}</h1>
            <p className="admin-header-subtitle">
              Placed {formatDateTime(order.createdAt)} · <span className={statusBadgeClass(order.status)}>{order.status}</span> · Payment: {order.paymentStatus}
            </p>
          </div>
        </div>

        {error && <p className="aod-error" role="alert">{error}</p>}
        {success && <p className="aod-success" role="status">{success}</p>}

        <div className="aod-grid">
          <div>
            <section className="aod-panel">
              {order.mode === "printable-only" ? (
                <h2>Printed book only</h2>
              ) : (
                <h2>{order.device?.typeLabel} {order.device?.storage} <span className="aod-muted">({order.device?.label}, {order.device?.usedGb} of {order.device?.storageGb} GB used)</span></h2>
              )}
              <div className="aod-table-wrap">
                <table className="aod-table">
                  <thead>
                    <tr><th>Item</th><th>HSN/SAC</th><th className="num">GST</th><th className="num">Taxable</th><th className="num">Tax</th><th className="num">Amount</th></tr>
                  </thead>
                  <tbody>
                    {order.items.map((l) => (
                      <tr key={l._id}>
                        <td>{l.name}</td>
                        <td>{l.hsnSac}</td>
                        <td className="num">{l.tax?.rate ?? l.gstRate}%</td>
                        <td className="num">{formatRupees(l.tax?.taxable)}</td>
                        <td className="num">{formatRupees(l.tax?.tax)}</td>
                        <td className="num">{formatRupees(l.price)}</td>
                      </tr>
                    ))}
                    <tr>
                      <td>Delivery charges</td>
                      <td />
                      <td className="num">{delivery?.parts?.length > 1 ? "Mixed" : delivery?.parts?.[0] ? `${delivery.parts[0].rate}%` : ""}</td>
                      <td className="num">{formatRupees(delivery?.taxable)}</td>
                      <td className="num">{formatRupees(delivery?.tax)}</td>
                      <td className="num">{formatRupees(order.deliveryCharge)}</td>
                    </tr>
                    <tr>
                      <td colSpan={4}><strong>Total</strong> <span className="aod-muted">({order.taxDetails?.isLocal ? "CGST + SGST" : "IGST"})</span></td>
                      <td className="num"><strong>{formatRupees(order.gstAmount)}</strong></td>
                      <td className="num"><strong>{formatRupees(order.total)}</strong></td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>

            <section className="aod-panel">
              <h2>Fulfilment</h2>
              <div className="aod-form-grid">
                <label className="aod-field">
                  Status
                  <select value={form.status} onChange={field("status")} disabled={!isPaid && order.status !== "Awaiting payment"}>
                    {order.status === "Awaiting payment" && <option value="Awaiting payment">Awaiting payment</option>}
                    {NEXT_STATUSES.map((s) => <option key={s} value={s} disabled={!isPaid && s !== "Cancelled"}>{s}</option>)}
                  </select>
                </label>
                <label className="aod-field">Courier<input value={form.courier} onChange={field("courier")} maxLength={80} placeholder="India Post" /></label>
                <label className="aod-field">Tracking number<input value={form.trackingNumber} onChange={field("trackingNumber")} maxLength={80} /></label>
                <label className="aod-field">Tracking link<input value={form.trackingUrl} onChange={field("trackingUrl")} maxLength={500} placeholder="https://" /></label>
                <label className="aod-field aod-span-all">Internal note<textarea rows={2} value={form.adminNote} onChange={field("adminNote")} maxLength={1000} placeholder="Only admins see this" /></label>
              </div>
              <p className="aod-muted">The tax invoice ({order.invoiceNumber || "OD series"}) is issued when a paid order is marked Shipped.</p>
              <div className="aod-row-actions">
                <button type="button" className="aod-btn aod-btn-primary" onClick={save} disabled={busy === "save"}>{busy === "save" ? "Saving…" : "Save"}</button>
              </div>
            </section>

            {order.statusHistory?.length > 0 && (
              <section className="aod-panel">
                <h2>History</h2>
                <ul className="aod-muted" style={{ margin: 0, paddingLeft: 18 }}>
                  {order.statusHistory.map((h, i) => (
                    <li key={i}>{formatDateTime(h.at)}: {h.status}{h.by ? ` (${h.by})` : ""}{h.note ? `: ${h.note}` : ""}</li>
                  ))}
                </ul>
              </section>
            )}
          </div>

          <div>
            <section className="aod-panel">
              <h2>Customer</h2>
              <dl className="aod-kv">
                <dt>Name</dt><dd>{ship.name || order.user?.name}</dd>
                <dt>Phone</dt><dd>{ship.phone}</dd>
                <dt>Email</dt><dd>{ship.email || order.user?.email}</dd>
                <dt>Address</dt><dd>{[ship.address, ship.landmark, ship.city, ship.state, ship.pincode].filter(Boolean).join(", ")}</dd>
                {order.billing?.gstin && (<><dt>GSTIN</dt><dd>{order.billing.gstin}{order.billing.businessName ? ` (${order.billing.businessName})` : ""}</dd></>)}
              </dl>
            </section>

            <section className="aod-panel">
              <h2>Payment & invoice</h2>
              <dl className="aod-kv">
                <dt>Status</dt><dd>{order.paymentStatus}</dd>
                {order.paymentMeta?.paidAt && (<><dt>Paid</dt><dd>{formatDate(order.paymentMeta.paidAt)}</dd></>)}
                {order.paymentMeta?.razorpayPaymentId && (<><dt>Payment ID</dt><dd>{order.paymentMeta.razorpayPaymentId}</dd></>)}
                {order.paymentStatus === "Refunded" && (<><dt>Refunded</dt><dd>{formatRupees(order.paymentMeta.refundedAmount)}{order.paymentMeta.refundNote ? `: ${order.paymentMeta.refundNote}` : ""}</dd></>)}
                <dt>Invoice</dt><dd>{order.invoiceNumber || "Issued at dispatch"}</dd>
              </dl>
              <div className="aod-row-actions">
                {!isPaid && order.paymentStatus !== "Refunded" && (
                  <button type="button" className="aod-btn" onClick={checkPayment} disabled={busy === "payment"}>
                    <RefreshCw size={15} aria-hidden="true" />{busy === "payment" ? "Checking…" : "Check payment with Razorpay"}
                  </button>
                )}
                {order.invoiceNumber && (
                  <button type="button" className="aod-btn" onClick={downloadInvoice} disabled={busy === "invoice"}>
                    <Download size={15} aria-hidden="true" />Invoice PDF
                  </button>
                )}
                {isPaid && !refund.open && (
                  <button type="button" className="aod-btn aod-btn-danger" onClick={() => setRefund({ open: true, amount: String(order.total), note: "" })}>Mark as refunded…</button>
                )}
              </div>
              {refund.open && (
                <div className="aod-form-grid" style={{ marginTop: 12 }}>
                  <p className="aod-muted aod-span-all">Refund the payment in the Razorpay dashboard first, then record it here.</p>
                  <label className="aod-field">Amount refunded (₹)<input type="number" min="0" step="0.01" value={refund.amount} onChange={(e) => setRefund((r) => ({ ...r, amount: e.target.value }))} /></label>
                  <label className="aod-field">Note<input value={refund.note} onChange={(e) => setRefund((r) => ({ ...r, note: e.target.value }))} maxLength={300} /></label>
                  <div className="aod-row-actions aod-span-all" style={{ marginTop: 0 }}>
                    <button type="button" className="aod-btn aod-btn-danger" onClick={markRefunded} disabled={busy === "refund"}>Record refund</button>
                    <button type="button" className="aod-btn" onClick={() => setRefund({ open: false, amount: "", note: "" })}>Cancel</button>
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}

export default AdminOnDemandOrderDetails;
