import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import { Download, Truck } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { useDocumentMetadata } from "../hooks/useDocumentMetadata";
import { formatDate } from "../utils/date";
import { formatRupees, ONDEMAND_STATUS_STEPS } from "../utils/onDemand";
import "./OnDemand.css";

function OnDemandOrders() {
  useDocumentMetadata("My OnDemand orders | Digital Sanskrit Guru");
  const { token } = useAuth();
  const [orders, setOrders] = useState(null);
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState("");

  const auth = useCallback(() => ({ headers: { Authorization: `Bearer ${token}` } }), [token]);

  useEffect(() => {
    axios
      .get("/api/ondemand/my-orders", auth())
      .then(({ data }) => setOrders(Array.isArray(data?.orders) ? data.orders : []))
      .catch(() => setError("We couldn't load your OnDemand orders."));
  }, [auth]);

  const downloadInvoice = async (order) => {
    setDownloading(order._id);
    try {
      const res = await axios.get(`/api/ondemand/my-orders/${order._id}/invoice`, { ...auth(), responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = `Invoice-${String(order.invoiceNumber).replace(/\//g, "-")}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError("We couldn't download the invoice. Please try again.");
    } finally {
      setDownloading("");
    }
  };

  return (
    <div className="od-page od-narrow">
      <div className="od-orders-head">
        <h1 className="od-title">My OnDemand orders</h1>
        <Link className="od-btn" to="/ondemand">Build another bundle</Link>
      </div>
      <p className="od-hint">Your other orders are in <Link to="/my-orders">My Orders</Link>.</p>
      {error && <p className="od-note" role="alert">{error}</p>}
      {!orders ? (
        <p className="od-empty">Loading…</p>
      ) : orders.length === 0 ? (
        <p className="od-empty">No OnDemand orders yet.</p>
      ) : (
        <ul className="od-order-list">
          {orders.map((order) => {
            const step = ONDEMAND_STATUS_STEPS.indexOf(order.status);
            return (
              <li key={order._id} className="od-card od-order">
                <header>
                  <div>
                    <strong>OD-{String(order._id).slice(-8).toUpperCase()}</strong>
                    <small>Placed {formatDate(order.createdAt)}</small>
                  </div>
                  <span className={`od-status od-status-${order.status.toLowerCase().replace(/\s+/g, "-")}`}>{order.paymentStatus === "Refunded" ? "Refunded" : order.status}</span>
                </header>
                <p className="od-order-device">
                  {order.mode === "printable-only"
                    ? "Printed book only"
                    : `${order.device?.typeLabel || ""} ${order.device?.storage || ""} · ${order.items.filter((l) => l.kind === "course").length} course(s)`}
                </p>
                <ul className="od-order-lines">
                  {order.items.filter((l) => l.kind !== "device").map((l) => <li key={l._id}>{l.name}</li>)}
                </ul>
                {step >= 0 && order.status !== "Cancelled" && (
                  <ol className="od-track" aria-label="Order progress">
                    {ONDEMAND_STATUS_STEPS.map((s, i) => <li key={s} className={i <= step ? "is-done" : ""}>{s}</li>)}
                  </ol>
                )}
                {order.trackingNumber && (
                  <p className="od-tracking">
                    <Truck size={16} aria-hidden="true" />
                    {order.courier ? `${order.courier}: ` : ""}{order.trackingUrl ? <a href={order.trackingUrl} target="_blank" rel="noopener noreferrer">{order.trackingNumber}</a> : order.trackingNumber}
                  </p>
                )}
                <footer>
                  <span>Total <strong>{formatRupees(order.total)}</strong></span>
                  {order.invoiceNumber ? (
                    <button type="button" className="od-btn" onClick={() => downloadInvoice(order)} disabled={downloading === order._id}>
                      <Download size={15} aria-hidden="true" />{downloading === order._id ? "Downloading…" : "Invoice"}
                    </button>
                  ) : (
                    <small>Invoice available once shipped</small>
                  )}
                </footer>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export default OnDemandOrders;
