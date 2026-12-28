import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import { AlertTriangle, ChevronLeft, ChevronRight, Clock, Download, Usb } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import AdminSidebar from "../components/admin/AdminSidebar";
import { formatDate } from "../utils/date";
import { formatRupees, statusBadgeClass } from "../utils/onDemand";
import "./AdminShared.css";
import "./AdminDashboard.css";
import "./AdminOnDemand.css";

const STATUS_TABS = ["", "Placed", "Preparing device", "Shipped", "Delivered", "Cancelled"];

function AdminOnDemandOrders() {
  const { token } = useAuth();
  const [orders, setOrders] = useState([]);
  const [counts, setCounts] = useState({});
  const [status, setStatus] = useState("");
  const [payment, setPayment] = useState("");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [sla, setSla] = useState(""); // "", "late", "due", "open": paid orders not shipped, by days waiting
  const [slaCounts, setSlaCounts] = useState({ late: 0, due: 0 });
  const [slaDays, setSlaDays] = useState({ amberDays: 2, redDays: 4 });
  const [pendingBusy, setPendingBusy] = useState(false);

  const auth = useCallback(() => ({ headers: { Authorization: `Bearer ${token}` } }), [token]);
  const params = useCallback(
    () => ({ status: status || undefined, payment: payment || undefined, q: search || undefined, from: from || undefined, to: to || undefined, sla: sla || undefined }),
    [from, payment, search, sla, status, to]
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data } = await axios.get("/api/ondemand/admin/orders", { ...auth(), params: { ...params(), page, limit: 25 } });
      setOrders(Array.isArray(data?.orders) ? data.orders : []);
      setCounts(data?.counts || {});
      setSlaCounts(data?.slaCounts || { late: 0, due: 0 });
      if (data?.sla) setSlaDays(data.sla);
      setTotalPages(Math.max(1, Number(data?.totalPages) || 1));
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load OnDemand orders.");
    } finally {
      setLoading(false);
    }
  }, [auth, page, params]);

  useEffect(() => {
    load();
  }, [load]);

  const exportCsv = async () => {
    setExporting(true);
    try {
      const res = await axios.get("/api/ondemand/admin/orders/export", { ...auth(), params: params(), responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = `ondemand-sales-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError("The export failed. Please try again.");
    } finally {
      setExporting(false);
    }
  };

  const downloadPending = async () => {
    setPendingBusy(true);
    try {
      const res = await axios.get("/api/ondemand/admin/orders/pending/export", { ...auth(), responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = `ondemand-pending-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError("The download failed. Please try again.");
    } finally {
      setPendingBusy(false);
    }
  };

  const chooseSla = (next) => {
    setSla((prev) => (prev === next ? "" : next));
    setPage(1);
  };

  const paidTotal = STATUS_TABS.filter(Boolean).reduce((s, k) => s + (counts[k] || 0), 0);

  return (
    <div className="admin-layout">
      <AdminSidebar />
      <div className="admin-main">
        <div className="admin-header">
          <div>
            <h1><Usb size={24} className="ui-inline-icon" aria-hidden="true" />OnDemand Orders</h1>
            <p className="admin-header-subtitle">Device bundles ordered from the OnDemand section. Kept apart from store orders, with their own OD invoice series.</p>
          </div>
        </div>

        <div className="aod-sla-bar" role="group" aria-label="Orders waiting to ship">
          <button type="button" className={`aod-sla-card is-late${sla === "late" ? " is-active" : ""}`} aria-pressed={sla === "late"} onClick={() => chooseSla("late")}>
            <AlertTriangle size={18} aria-hidden="true" />
            <strong>{slaCounts.late}</strong>
            <span>Late: paid {slaDays.redDays}+ days ago, not shipped</span>
          </button>
          <button type="button" className={`aod-sla-card is-due${sla === "due" ? " is-active" : ""}`} aria-pressed={sla === "due"} onClick={() => chooseSla("due")}>
            <Clock size={18} aria-hidden="true" />
            <strong>{slaCounts.due}</strong>
            <span>Due soon: paid {slaDays.amberDays}–{slaDays.redDays - 1} days ago</span>
          </button>
          <button type="button" className={`aod-sla-card${sla === "open" ? " is-active" : ""}`} aria-pressed={sla === "open"} onClick={() => chooseSla("open")}>
            <span>All waiting to ship, oldest first</span>
          </button>
          <button type="button" className="aod-btn aod-sla-download" onClick={downloadPending} disabled={pendingBusy}>
            <Download size={15} aria-hidden="true" />{pendingBusy ? "Preparing…" : "Pending orders (CSV)"}
          </button>
        </div>

        <div className="aod-tabs" role="tablist" aria-label="Filter by status">
          {STATUS_TABS.map((s) => (
            <button key={s || "all"} type="button" role="tab" aria-selected={status === s} className={`aod-tab${status === s ? " is-active" : ""}`} onClick={() => { setStatus(s); setPage(1); }}>
              {s || "All"} ({s ? counts[s] || 0 : paidTotal})
            </button>
          ))}
        </div>

        <form className="aod-toolbar" onSubmit={(e) => { e.preventDefault(); setSearch(query.trim()); setPage(1); }}>
          <label>Search<input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Order ID, invoice, name, phone" /></label>
          <label>
            Payment
            <select value={payment} onChange={(e) => { setPayment(e.target.value); setPage(1); }}>
              <option value="">Paid & refunded</option>
              <option value="Pending">Not paid yet</option>
              <option value="all">All</option>
            </select>
          </label>
          <label>From<input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} /></label>
          <label>To<input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} /></label>
          <button type="submit" className="aod-btn">Search</button>
          <button type="button" className="aod-btn" onClick={exportCsv} disabled={exporting}>
            <Download size={15} aria-hidden="true" />{exporting ? "Exporting…" : "Export for finance (CSV)"}
          </button>
        </form>

        {error && <p className="aod-error" role="alert">{error}</p>}

        <div className="aod-table-wrap">
          <table className="aod-table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Customer</th>
                <th>Device</th>
                <th className="num">Products</th>
                <th className="num">Total</th>
                <th>Status</th>
                <th>Invoice</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} className="aod-muted">Loading…</td></tr>
              ) : orders.length === 0 ? (
                <tr><td colSpan={7} className="aod-muted">No orders here.</td></tr>
              ) : (
                orders.map((o) => (
                  <tr key={o._id}>
                    <td>
                      <Link to={`/admin/ondemand/orders/${o._id}`}><strong>OD-{String(o._id).slice(-8).toUpperCase()}</strong></Link>
                      <div className="aod-muted">{formatDate(o.createdAt)}</div>
                    </td>
                    <td>
                      {o.shipping?.name || o.user?.name}
                      <div className="aod-muted">{o.shipping?.city}{o.shipping?.state ? `, ${o.shipping.state}` : ""}</div>
                    </td>
                    <td>
                      {o.mode === "printable-only" ? "Printed book only" : `${o.device?.typeLabel || ""} ${o.device?.storage || ""}`}
                      {o.device?.backorder ? <span className="aod-badge aod-badge-warn" title="Out of stock when ordered">Waiting for stock</span> : null}
                    </td>
                    <td className="num">{(o.items || []).filter((l) => l.kind === "course").length}</td>
                    <td className="num">{formatRupees(o.total)}</td>
                    <td>
                      <span className={statusBadgeClass(o.status)}>{o.status}</span>
                      {o.paymentStatus !== "Paid" && <div className="aod-muted">Payment: {o.paymentStatus}</div>}
                      {o.sla ? (
                        <div className={`aod-sla-tag is-${o.sla.level}`} title="Days since payment, not shipped yet">
                          {o.sla.level === "late" ? "Late" : o.sla.level === "due" ? "Due soon" : "On time"} · {o.sla.days} day{o.sla.days === 1 ? "" : "s"}
                        </div>
                      ) : null}
                    </td>
                    <td>{o.invoiceNumber || <span className="aod-muted">At dispatch</span>}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <nav className="aod-pager" aria-label="Pages">
            <button type="button" className="aod-btn" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}><ChevronLeft size={16} aria-hidden="true" />Previous</button>
            <span>Page {page} of {totalPages}</span>
            <button type="button" className="aod-btn" disabled={page >= totalPages || loading} onClick={() => setPage((p) => p + 1)}>Next<ChevronRight size={16} aria-hidden="true" /></button>
          </nav>
        )}
      </div>
    </div>
  );
}

export default AdminOnDemandOrders;
