import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import { Check, ChevronLeft, ChevronRight, Download, ScrollText, X } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { useToast } from "../hooks/useToast";
import AdminSidebar from "../components/admin/AdminSidebar";
import { formatDate } from "../utils/date";
import "./AdminShared.css";
import "./AdminDashboard.css";
import "./AdminOnDemand.css";

// Super admins: what Printer accounts did (logins, prints, shipping) and their reprint requests

const EVENTS = [
  ["", "All events"],
  ["login", "Logged in"],
  ["login-failed", "Wrong password"],
  ["logout", "Logged out"],
  ["print-book", "Printed book"],
  ["print-sheet", "Printed order sheet"],
  ["mark-printed", "Marked printed"],
  ["mark-shipped", "Marked shipped"],
  ["reprint-requested", "Asked for reprint"],
  ["reprint-approved", "Reprint approved"],
  ["reprint-rejected", "Reprint rejected"],
  ["print-file-uploaded", "Print file uploaded"],
  ["print-file-removed", "Print file removed"]
];

const WARN_EVENTS = new Set(["login-failed", "reprint-requested", "print-file-removed"]);

function AdminPrinterActivity() {
  const { token } = useAuth();
  const { showToast } = useToast();
  const auth = useCallback(() => ({ headers: { Authorization: `Bearer ${token}` } }), [token]);

  const [printers, setPrinters] = useState([]);
  const [requests, setRequests] = useState([]);
  const [deciding, setDeciding] = useState("");
  const [filters, setFilters] = useState({ user: "", type: "", order: "", from: "", to: "" });
  const [applied, setApplied] = useState(filters);
  const [page, setPage] = useState(1);
  const [log, setLog] = useState({ rows: [], pages: 1, total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);

  const loadRequests = useCallback(async () => {
    try {
      const { data } = await axios.get("/api/printer/admin/reprints", { ...auth(), params: { status: "pending" } });
      setRequests(Array.isArray(data?.requests) ? data.requests : []);
    } catch {
      setRequests([]);
    }
  }, [auth]);

  const loadLog = useCallback(async () => {
    setLoading(true);
    try {
      const params = { page };
      for (const [k, v] of Object.entries(applied)) if (v) params[k] = v;
      const { data } = await axios.get("/api/printer/admin/activity", { ...auth(), params });
      setLog({ rows: data?.rows || [], pages: data?.pages || 1, total: data?.total || 0 });
      setError("");
    } catch (err) {
      setError(err?.response?.data?.message || "Could not load the activity log.");
    } finally {
      setLoading(false);
    }
  }, [auth, page, applied]);

  useEffect(() => {
    axios.get("/api/printer/admin/printers", auth()).then(({ data }) => setPrinters(data?.printers || [])).catch(() => {});
    loadRequests();
  }, [auth, loadRequests]);

  useEffect(() => {
    loadLog();
  }, [loadLog]);

  const decide = async (request, decision) => {
    setDeciding(request._id);
    try {
      await axios.post(`/api/printer/admin/reprints/${request._id}`, { decision }, auth());
      showToast(decision === "approve" ? `Approved: one more print of ${request.productName}` : "Reprint rejected");
      loadRequests();
      loadLog();
    } catch (err) {
      showToast(err?.response?.data?.message || "Could not save the decision.", "error");
    } finally {
      setDeciding("");
    }
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      const params = { format: "csv" };
      for (const [k, v] of Object.entries(applied)) if (v) params[k] = v;
      const { data } = await axios.get("/api/printer/admin/activity", { ...auth(), params, responseType: "blob" });
      const url = URL.createObjectURL(data);
      const a = document.createElement("a");
      a.href = url;
      a.download = `printer-activity-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      showToast("Could not export the log.", "error");
    } finally {
      setExporting(false);
    }
  };

  const set = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="admin-layout">
      <AdminSidebar />
      <div className="admin-main">
        <div className="admin-header">
          <div>
            <h1><ScrollText size={24} className="ui-inline-icon" aria-hidden="true" />Printer activity</h1>
            <p className="admin-header-subtitle">
              Every login and print by Printer accounts. Add or remove Printer accounts in <Link to="/admin/admin-access">Admin Roles</Link> (role: Printer).
            </p>
          </div>
        </div>

        <section className="aod-panel">
          <h2>Reprint requests waiting ({requests.length})</h2>
          {requests.length === 0 ? (
            <p className="aod-muted">No requests waiting.</p>
          ) : (
            <div className="aod-table-wrap">
              <table className="aod-table">
                <thead>
                  <tr><th>Asked</th><th>Printer</th><th>Order</th><th>Book</th><th>Reason</th><th /></tr>
                </thead>
                <tbody>
                  {requests.map((r) => (
                    <tr key={r._id}>
                      <td>{formatDate(r.createdAt)}</td>
                      <td>{r.requestedByName}</td>
                      <td><Link to={`/admin/ondemand/orders/${r.order}`}>{r.orderCode}</Link></td>
                      <td>{r.productName}</td>
                      <td>{r.reason}</td>
                      <td className="aod-row-actions">
                        <button type="button" className="aod-btn aod-btn-primary" disabled={deciding === r._id} onClick={() => decide(r, "approve")}>
                          <Check size={15} aria-hidden="true" />Allow 1 more print
                        </button>
                        <button type="button" className="aod-btn aod-btn-danger" disabled={deciding === r._id} onClick={() => decide(r, "reject")}>
                          <X size={15} aria-hidden="true" />Reject
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <form className="aod-toolbar" onSubmit={(e) => { e.preventDefault(); setApplied(filters); setPage(1); }}>
          <label>
            Printer
            <select value={filters.user} onChange={set("user")}>
              <option value="">All Printer accounts</option>
              {printers.map((p) => <option key={p._id} value={p._id}>{p.name || p.email}</option>)}
            </select>
          </label>
          <label>
            Event
            <select value={filters.type} onChange={set("type")}>
              {EVENTS.map(([v, l]) => <option key={v || "all"} value={v}>{l}</option>)}
            </select>
          </label>
          <label>Order<input value={filters.order} onChange={set("order")} placeholder="OD-1A2B3C4D" /></label>
          <label>From<input type="date" value={filters.from} onChange={set("from")} /></label>
          <label>To<input type="date" value={filters.to} onChange={set("to")} /></label>
          <button type="submit" className="aod-btn">Filter</button>
          <button type="button" className="aod-btn" onClick={exportCsv} disabled={exporting}>
            <Download size={15} aria-hidden="true" />{exporting ? "Exporting…" : "Export CSV"}
          </button>
        </form>

        {error ? <p className="aod-error" role="alert">{error}</p> : null}

        <div className="aod-table-wrap">
          <table className="aod-table">
            <thead>
              <tr><th>Time (IST)</th><th>Event</th><th>Who</th><th>Order</th><th>Book</th><th>Details</th><th>IP · device</th></tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} className="aod-muted">Loading…</td></tr>
              ) : log.rows.length === 0 ? (
                <tr><td colSpan={7} className="aod-muted">No activity matches.</td></tr>
              ) : (
                log.rows.map((r) => (
                  <tr key={r._id}>
                    <td>{r.time}</td>
                    <td><span className={`aod-badge ${WARN_EVENTS.has(r.type) ? "aod-badge-warn" : ""}`}>{r.label}</span></td>
                    <td>{r.userName}<div className="aod-muted">{r.userEmail}</div></td>
                    <td>{r.orderCode ? <Link to={`/admin/ondemand/orders/${r.order}`}>{r.orderCode}</Link> : ""}</td>
                    <td>{r.productName}</td>
                    <td>{r.printNo ? `Copy ${r.printNo} of ${r.printLimit} allowed` : ""}{r.detail ? <div className="aod-muted">{r.detail}</div> : null}</td>
                    <td>{r.ip}<div className="aod-muted">{r.device}</div></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="aod-pager">
          <button type="button" className="aod-btn" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}><ChevronLeft size={15} aria-hidden="true" />Newer</button>
          <span>Page {page} of {log.pages} · {log.total} events</span>
          <button type="button" className="aod-btn" disabled={page >= log.pages} onClick={() => setPage((p) => p + 1)}>Older<ChevronRight size={15} aria-hidden="true" /></button>
        </div>
      </div>
    </div>
  );
}

export default AdminPrinterActivity;
