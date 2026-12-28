import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import { Check, ChevronLeft, ChevronRight, Download, ScrollText, X } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { useToast } from "../hooks/useToast";
import { useDialog } from "../hooks/useDialog";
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
  ["print-file-removed", "Print file removed"],
  ["device-blocked", "Blocked: computer not approved"],
  ["device-approved", "Computer approved"],
  ["device-revoked", "Computer removed"],
  ["settings-changed", "Protection settings changed"]
];

const WARN_EVENTS = new Set(["login-failed", "reprint-requested", "print-file-removed", "device-blocked", "device-revoked"]);
const SWITCHES = [
  ["deviceLock", "Approved computers only", "Printer accounts can sign in only from computers approved below. Off: any computer."],
  ["printLimit", "Print limit", "Each book can be printed its copies + 1; more needs your approval. Off: no limit (every print is still logged)."],
  ["loginEmails", "Login emails", "Email super admins on every Printer login and after repeated wrong passwords. Off: no emails (logins are still logged)."],
  ["blockShortcuts", "Block save/copy keys", "Ctrl+S, Ctrl+P, copy and right-click don't work on the Print queue. Off: they work as normal."]
];

const DEVICE_STATUS = { pending: "Waiting for approval", approved: "Approved", revoked: "Removed" };

function AdminPrinterActivity() {
  const { token } = useAuth();
  const { showToast } = useToast();
  const { confirm } = useDialog();
  const auth = useCallback(() => ({ headers: { Authorization: `Bearer ${token}` } }), [token]);

  const [printers, setPrinters] = useState([]);
  const [requests, setRequests] = useState([]);
  const [devices, setDevices] = useState([]);
  const [switches, setSwitches] = useState(null);
  const [savingSwitch, setSavingSwitch] = useState("");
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

  const loadDevices = useCallback(async () => {
    try {
      const { data } = await axios.get("/api/printer/admin/devices", auth());
      setDevices(Array.isArray(data?.devices) ? data.devices : []);
    } catch {
      setDevices([]);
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
    loadDevices();
    axios.get("/api/printer/admin/settings", auth()).then(({ data }) => setSwitches(data?.settings || null)).catch(() => {});
  }, [auth, loadRequests, loadDevices]);

  const toggleSwitch = async (key, label, value) => {
    if (!value) {
      const ok = await confirm({
        title: `Turn off "${label}"?`,
        message: "This protection stops for every Printer account until you turn it on again. The change is recorded in the activity log.",
        confirmText: "Turn off",
        tone: "danger"
      });
      if (!ok) return;
    }
    setSavingSwitch(key);
    try {
      const { data } = await axios.put("/api/printer/admin/settings", { [key]: value }, auth());
      setSwitches(data?.settings || null);
      showToast(`${label} turned ${value ? "on" : "off"}`);
      loadLog();
    } catch (err) {
      showToast(err?.response?.data?.message || "Could not save the setting.", "error");
    } finally {
      setSavingSwitch("");
    }
  };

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

  const decideDevice = async (d, decision) => {
    const who = d.printerName || d.printerEmail;
    if (decision === "approve" && d.otherApproved > 0) {
      const ok = await confirm({
        title: `Approve another computer for ${who}?`,
        message: `${who} already has ${d.otherApproved} approved computer${d.otherApproved === 1 ? "" : "s"}. A new request from the same Printer is often a different browser, window or Windows user on the same PC. Only approve ${d.code} if it's really a new computer, and check the Printer sees "${d.code}" on their screen.`,
        confirmText: `Approve ${d.code}`
      });
      if (!ok) return;
    }
    setDeciding(d._id);
    try {
      await axios.post(`/api/printer/admin/devices/${d._id}`, { decision }, auth());
      showToast(decision === "approve" ? `Approved ${d.code}: ${who} can use it` : `Removed ${d.code} for ${who}`);
      loadDevices();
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
          <h2>Protection settings</h2>
          <p className="aod-muted">All on by default. Changes apply to every Printer account within a minute.</p>
          {switches ? (
            <div className="pa-switches">
              {SWITCHES.map(([key, label, help]) => (
                <label key={key} className="pa-switch">
                  <input
                    type="checkbox"
                    checked={switches[key] !== false}
                    disabled={savingSwitch === key}
                    onChange={(e) => toggleSwitch(key, label, e.target.checked)}
                  />
                  <span>
                    <strong>{label}</strong> <span className={`aod-badge ${switches[key] !== false ? "" : "aod-badge-warn"}`}>{switches[key] !== false ? "On" : "Off"}</span>
                    <span className="aod-muted pa-switch-help">{help}</span>
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <p className="aod-muted">Loading…</p>
          )}
          {switches?.updatedBy ? <p className="aod-muted">Last changed by {switches.updatedBy}.</p> : null}
        </section>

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

        <section className="aod-panel">
          <h2>Printer computers</h2>
          <p className="aod-muted">A Printer account works only from computers approved here. A new computer is refused until you approve it; you get an email when one asks. The Printer sees their computer's code (e.g. PC-3F9A) at the top of the Print queue: check it matches before approving.</p>
          {devices.length === 0 ? (
            <p className="aod-muted">No computers yet. When a Printer signs in for the first time, their computer shows up here to approve.</p>
          ) : (
            <div className="aod-table-wrap">
              <table className="aod-table">
                <thead>
                  <tr><th>Printer</th><th>Computer</th><th>Status</th><th>Last used</th><th>IP</th><th /></tr>
                </thead>
                <tbody>
                  {devices.map((d) => (
                    <tr key={d._id}>
                      <td>{d.printerName}<div className="aod-muted">{d.printerEmail}</div></td>
                      <td><strong>{d.code}</strong> · {d.device}<div className="aod-muted">First seen {formatDate(d.requestedAt)}</div></td>
                      <td>
                        <span className={`aod-badge ${d.status === "approved" ? "" : "aod-badge-warn"}`}>{DEVICE_STATUS[d.status] || d.status}</span>
                        {d.decidedBy ? <div className="aod-muted">by {d.decidedBy}</div> : null}
                        {d.status === "pending" && d.otherApproved > 0 ? (
                          <div className="aod-error-inline">Already has {d.otherApproved} approved computer{d.otherApproved === 1 ? "" : "s"}. Approve only if this is a new one.</div>
                        ) : null}
                      </td>
                      <td>{d.lastSeen}</td>
                      <td>{d.lastIp}</td>
                      <td className="aod-row-actions">
                        {d.status !== "approved" ? (
                          <button type="button" className="aod-btn aod-btn-primary" disabled={deciding === d._id} onClick={() => decideDevice(d, "approve")}>
                            <Check size={15} aria-hidden="true" />Approve
                          </button>
                        ) : null}
                        {d.status !== "revoked" ? (
                          <button type="button" className="aod-btn aod-btn-danger" disabled={deciding === d._id} onClick={() => decideDevice(d, "remove")}>
                            <X size={15} aria-hidden="true" />Remove
                          </button>
                        ) : null}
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
