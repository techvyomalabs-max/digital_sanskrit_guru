import { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import { BookOpen, HardDrive, Printer, Truck } from "lucide-react";
import "../../pages/OnDemand.css";
import { useAuth } from "../../hooks/useAuth";
import { formatDate } from "../../utils/date";
import { orderTimeline } from "../../utils/onDemand";

// OnDemand orders, drawn with the store's order cards on My Orders.
// They stay separate orders (own collection and OD invoice series).
const money = (v) => `₹${(Number(v) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const statusClass = (label) => `my-order-status status-${String(label).toLowerCase().replace(/\s+/g, "-")}`;
const LINE_ICON = { device: HardDrive, course: BookOpen, printable: Printer };

const dayTime = (d) =>
  d ? new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "";

function OnDemandOrdersSection({ orders }) {
  const { token } = useAuth();
  const [downloading, setDownloading] = useState("");
  const [error, setError] = useState("");
  const auth = useCallback(() => ({ headers: { Authorization: `Bearer ${token}` } }), [token]);

  const downloadInvoice = async (order) => {
    setDownloading(order._id);
    setError("");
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

  if (!orders.length) {
    return (
      <div className="my-order-card od-orders-empty">
        <div className="my-order-card-body">
          <div className="my-order-items">
            <h3>No OnDemand orders yet</h3>
            <p className="my-order-items-empty">Products loaded on a device, or printed books, appear here once ordered.</p>
            <Link to="/ondemand" className="my-order-continue-btn">Browse OnDemand</Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      {error ? <p className="my-orders-banner" role="alert">{error}</p> : null}
      {orders.map((order) => {
        const paid = order.paymentStatus === "Paid" || order.paymentStatus === "Refunded";
        const statusLabel = order.paymentStatus === "Refunded" ? "Refunded" : order.status === "Awaiting payment" ? "On Hold" : order.status;
        const ref = `OD-${String(order._id).slice(-8).toUpperCase()}`;
        const lines = Array.isArray(order.items) ? order.items : [];
        return (
          <div key={order._id} className="my-order-card">
            <div className="my-order-card-head">
              <div className="order-head-cell">
                <span>ORDER PLACED</span>
                <strong>{formatDate(order.createdAt)}</strong>
              </div>
              <div className="order-head-cell">
                <span>TOTAL</span>
                <strong>{money(order.total)}</strong>
                <small className="my-order-total-note">Includes delivery {money(order.deliveryCharge)}</small>
              </div>
              <div className="order-head-cell">
                <span>ORDER STATUS</span>
                <strong className={statusClass(statusLabel)}>{statusLabel}</strong>
              </div>
              <div className="order-head-cell">
                <span>PAYMENT</span>
                <strong className={`my-order-status status-payment-${String(order.paymentStatus).toLowerCase()}`}>{order.paymentStatus}</strong>
              </div>
              <div className="order-head-cell my-order-id-wrap">
                <span>ORDER #</span>
                <div className="order-id-inner-row" style={{ flexWrap: "wrap", alignItems: "center" }}>
                  <strong>{ref}</strong>
                  {order.invoiceNumber ? <span className="od-order-invoice-no">Invoice: {order.invoiceNumber}</span> : null}
                </div>
                <span className="od-order-tag">OnDemand</span>
              </div>
            </div>

            <div className="my-order-card-body">
              <div className="my-order-items">
                <h3>
                  {order.mode === "printable-only"
                    ? "Printed books"
                    : `${order.device?.typeLabel || "Device"} ${order.device?.storage || ""}`}
                </h3>
                {lines.map((line, i) => {
                  const Icon = LINE_ICON[line.kind] || BookOpen;
                  return (
                    <div key={line._id || i} className="my-order-item">
                      <div className="my-order-item-main">
                        {line.image ? (
                          <img className="my-order-item-thumb" src={line.image} alt="" loading="lazy" />
                        ) : (
                          <span className="my-order-item-thumb od-order-thumb" aria-hidden="true"><Icon size={22} /></span>
                        )}
                        <div className="my-order-item-content">
                          <strong>{line.name}</strong>
                        </div>
                      </div>
                      <div className="my-order-item-side">
                        <span className="my-order-item-price">{line.price > 0 ? money(line.price) : "Included"}</span>
                        <span className="my-order-item-qty">Qty: {line.quantity || 1}</span>
                      </div>
                    </div>
                  );
                })}

                {paid && order.status !== "Cancelled" && order.paymentStatus !== "Refunded" ? (
                  <ol className="od-timeline" aria-label="Order progress">
                    {orderTimeline(order).map((s, i, all) => {
                      const current = s.done && !all[i + 1]?.done;
                      return (
                        <li key={s.label} className={`${s.done ? "is-done" : ""}${current ? " is-current" : ""}`} aria-current={current ? "step" : undefined}>
                          <span className="od-timeline-dot" aria-hidden="true" />
                          <strong>{s.label}</strong>
                          {s.done && s.at ? <small>{dayTime(s.at)}</small> : null}
                          {s.note ? <small className="od-timeline-note">{s.note}</small> : null}
                          <span className="sr-only">{s.done ? " (done)" : " (to come)"}</span>
                        </li>
                      );
                    })}
                  </ol>
                ) : null}
              </div>

              <div className="my-order-actions">
                <button
                  type="button"
                  className="my-order-invoice-btn"
                  disabled={!order.invoiceNumber || downloading === order._id}
                  onClick={() => downloadInvoice(order)}
                >
                  {downloading === order._id ? "Preparing..." : order.invoiceNumber ? "Download invoice" : "Invoice when shipped"}
                </button>
                {order.trackingNumber ? (
                  order.trackingUrl ? (
                    <a className="my-order-track-btn" href={order.trackingUrl} target="_blank" rel="noopener noreferrer">
                      <Truck size={15} className="ui-inline-icon" aria-hidden="true" />Track Package
                    </a>
                  ) : (
                    <p className="my-order-invoice-note">
                      <Truck size={14} className="ui-inline-icon" aria-hidden="true" />
                      {order.courier ? `${order.courier}: ` : ""}{order.trackingNumber}
                    </p>
                  )
                ) : null}
                <p className="my-order-invoice-note">
                  {order.status === "Cancelled"
                    ? "This order was cancelled."
                    : order.invoiceNumber
                    ? "Your invoice is ready to download."
                    : paid
                    ? "We're preparing your order. The invoice is issued when it ships."
                    : "Waiting for payment."}
                </p>
              </div>
            </div>
          </div>
        );
      })}
    </>
  );
}

export default OnDemandOrdersSection;
