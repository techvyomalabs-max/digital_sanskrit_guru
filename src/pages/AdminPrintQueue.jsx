import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import axios from "axios";
import { CheckCircle2, FileText, Printer, RefreshCw, Send, Truck } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { useToast } from "../hooks/useToast";
import AdminSidebar from "../components/admin/AdminSidebar";
import { formatDate } from "../utils/date";
import { printerDeviceHeaders } from "../utils/printerDevice";
import "./AdminShared.css";
import "./AdminDashboard.css";
import "./AdminOnDemand.css";
import "./AdminPrintQueue.css";

// The OnDemand Print queue for print-shop staff (the "Printer" admin role).
// Shows only what is needed to print and ship printed books: no prices, payments or
// invoices (the server never sends them). Books print from page images through the
// Print button only; there is no file to download.

const VIEWS = [
  { key: "to-print", label: "To print" },
  { key: "printed", label: "Printed, not shipped" },
  { key: "shipped", label: "Shipped (30 days)" }
];

const blockKeys = (e) => {
  const key = String(e.key || "").toLowerCase();
  if ((e.ctrlKey || e.metaKey) && (key === "s" || key === "p" || key === "c" || key === "u")) {
    e.preventDefault();
    e.stopPropagation();
  }
  if (key === "printscreen") e.preventDefault();
};
const stop = (e) => e.preventDefault();

// Full-screen layer holding exactly what goes to the printer (book pages or an order
// sheet). Print styles hide everything else on the page.
function PrintLayer({ children, title, ready, onDone, protect = true }) {
  const printed = useRef(false);
  useEffect(() => {
    document.body.classList.add("pq-printing");
    return () => document.body.classList.remove("pq-printing");
  }, []);
  useEffect(() => {
    if (!ready || printed.current) return undefined;
    const after = () => onDone();
    window.addEventListener("afterprint", after, { once: true });
    // Marked as printed only when the print actually starts (React may run this twice)
    const t = window.setTimeout(() => {
      printed.current = true;
      window.print();
    }, 150);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("afterprint", after);
    };
  }, [ready, onDone]);

  return createPortal(
    <div className="pq-print-layer" onContextMenu={protect ? stop : undefined} onDragStart={protect ? stop : undefined} onCopy={protect ? stop : undefined} role="dialog" aria-label={title}>
      <div className="pq-print-status" aria-live="polite">
        {ready ? "Sending to the printer…" : "Preparing pages…"}
        <button type="button" className="aod-btn" onClick={onDone}>Close</button>
      </div>
      <div className="pq-print-pages">{children}</div>
    </div>,
    document.body
  );
}

function BookPrint({ job, auth, onDone, onError, protect }) {
  const [urls, setUrls] = useState([]);
  const urlsRef = useRef([]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const list = [];
        for (let n = 1; n <= job.pages; n += 1) {
          const { data } = await axios.get(`/api/printer/pages/${encodeURIComponent(job.token)}/${n}`, { ...auth(), responseType: "blob" });
          const url = URL.createObjectURL(data);
          urlsRef.current.push(url);
          list.push(url);
          if (!active) return;
          setUrls([...list]);
        }
      } catch {
        if (active) onError("Some pages could not load, so nothing was printed. This copy was still counted; if that leaves you short, request a reprint.");
      }
    })();
    return () => {
      active = false;
      urlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      urlsRef.current = [];
    };
  }, [job, auth, onError]);

  return (
    <PrintLayer title={`Printing ${job.book}`} ready={urls.length === job.pages && job.pages > 0} onDone={onDone} protect={protect}>
      {urls.map((u, i) => (
        <img key={u} src={u} alt={`Page ${i + 1}`} className="pq-page" draggable="false" />
      ))}
    </PrintLayer>
  );
}

function OrderSheet({ sheet, onDone }) {
  const o = sheet.order;
  const s = o.shipping;
  return (
    <PrintLayer title={`Order sheet ${o.code}`} ready onDone={onDone}>
      <section className="pq-sheet">
        <h1>Order sheet · {o.code}</h1>
        <p className="pq-sheet-meta">Placed {formatDate(o.placedAt)} · printed by {sheet.printerName} on {sheet.printedAt}</p>
        <table>
          <thead>
            <tr><th>Book</th><th>Binding</th><th className="num">Copies</th></tr>
          </thead>
          <tbody>
            {o.lines.map((l) => (
              <tr key={l._id}><td>{l.name}</td><td>{l.binding}</td><td className="num">{l.copies}</td></tr>
            ))}
          </tbody>
        </table>
        <h2>Ship to</h2>
        <address>
          <strong>{s.name}</strong><br />
          {s.address}{s.landmark ? `, ${s.landmark}` : ""}<br />
          {s.city}, {s.state} {s.pincode}<br />
          {s.country && s.country !== "India" ? <>{s.country}<br /></> : null}
          Phone: {s.phone}
        </address>
      </section>
    </PrintLayer>
  );
}

function OrderCard({ order, view, busy, onPrintBook, onSheet, onPrinted, onShip, onReprint }) {
  const [courier, setCourier] = useState("");
  const [tracking, setTracking] = useState("");
  const [reason, setReason] = useState({});
  const s = order.shipping;
  const allCopiesPrinted = order.lines.every((l) => l.printed >= l.copies);

  return (
    <article className="aod-panel pq-order">
      <header className="pq-order-head">
        <div>
          <h2>{order.code}</h2>
          <p className="aod-muted">Placed {formatDate(order.placedAt)}{order.printedAt ? ` · printed by ${order.printedBy}` : ""}{order.shippedAt ? ` · shipped ${formatDate(order.shippedAt)}` : ""}</p>
        </div>
        <button type="button" className="aod-btn" onClick={() => onSheet(order)} disabled={busy}>
          <FileText size={15} aria-hidden="true" />Print order sheet
        </button>
      </header>

      <table className="aod-table pq-lines">
        <thead>
          <tr><th>Book</th><th>Binding</th><th className="num">Copies</th><th>Printed</th><th /></tr>
        </thead>
        <tbody>
          {order.lines.map((l) => {
            const limited = l.limit != null; // null: the print limit is switched off
            const atLimit = limited && l.printed >= l.limit;
            return (
              <tr key={l._id}>
                <td><strong>{l.name}</strong>{l.hasFile ? <div className="aod-muted">{l.pages} pages</div> : <div className="aod-error-inline">Print file missing: ask an admin to upload it</div>}</td>
                <td>{l.binding}</td>
                <td className="num">{l.copies}</td>
                <td>
                  {l.printed} of {l.copies}
                  {view === "shipped" || !limited ? null : <div className="aod-muted">{l.limit - l.printed > 0 ? `${l.limit - l.printed} print${l.limit - l.printed === 1 ? "" : "s"} left` : "No prints left"}</div>}
                </td>
                <td className="pq-line-actions">
                  {view === "shipped" ? null : !atLimit ? (
                    <button type="button" className="aod-btn aod-btn-primary" disabled={busy || !l.hasFile} onClick={() => onPrintBook(order, l)}>
                      <Printer size={15} aria-hidden="true" />Print 1 copy
                    </button>
                  ) : l.reprintPending ? (
                    <span className="aod-badge aod-badge-warn">Reprint asked, waiting for approval</span>
                  ) : (
                    <form className="pq-reprint" onSubmit={(e) => { e.preventDefault(); onReprint(order, l, reason[l._id] || ""); }}>
                      <input value={reason[l._id] || ""} onChange={(e) => setReason((r) => ({ ...r, [l._id]: e.target.value }))} placeholder="Why print again? e.g. paper jam" maxLength={300} aria-label="Reason for reprint" />
                      <button type="submit" className="aod-btn" disabled={busy}><Send size={15} aria-hidden="true" />Request reprint</button>
                    </form>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div className="pq-ship-to">
        <h3>Ship to</h3>
        <p>
          <strong>{s.name}</strong> · {s.phone}<br />
          {s.address}{s.landmark ? `, ${s.landmark}` : ""}, {s.city}, {s.state} {s.pincode}
        </p>
        {order.trackingNumber ? <p className="aod-muted">{order.courier}: {order.trackingNumber}</p> : null}
      </div>

      {view === "to-print" ? (
        <div className="aod-row-actions">
          <button type="button" className="aod-btn aod-btn-primary" disabled={busy || !allCopiesPrinted} onClick={() => onPrinted(order)} title={allCopiesPrinted ? "" : "Print every copy first"}>
            <CheckCircle2 size={15} aria-hidden="true" />Mark as printed
          </button>
        </div>
      ) : null}

      {view === "printed" ? (
        <form className="pq-ship" onSubmit={(e) => { e.preventDefault(); onShip(order, courier, tracking); }}>
          <label className="aod-field">Courier<input value={courier} onChange={(e) => setCourier(e.target.value)} placeholder="e.g. India Post" maxLength={80} required /></label>
          <label className="aod-field">Tracking number<input value={tracking} onChange={(e) => setTracking(e.target.value)} maxLength={80} required /></label>
          <button type="submit" className="aod-btn aod-btn-primary" disabled={busy}><Truck size={15} aria-hidden="true" />Mark as shipped</button>
        </form>
      ) : null}
    </article>
  );
}

function AdminPrintQueue() {
  const { token } = useAuth();
  const { showToast } = useToast();
  const [view, setView] = useState("to-print");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [job, setJob] = useState(null);
  const [sheet, setSheet] = useState(null);
  const [computer, setComputer] = useState("");
  const [blockShortcuts, setBlockShortcuts] = useState(true);
  const auth = useCallback(() => ({ headers: { Authorization: `Bearer ${token}`, ...printerDeviceHeaders() } }), [token]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await axios.get("/api/printer/queue", { ...auth(), params: { view, q: search || undefined } });
      setOrders(Array.isArray(data?.orders) ? data.orders : []);
      setError("");
    } catch (err) {
      setError(err?.response?.data?.message || "Could not load the print queue.");
    } finally {
      setLoading(false);
    }
  }, [auth, view, search]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    axios
      .get("/api/printer/me", auth())
      .then(({ data }) => {
        setComputer(data?.computer || "");
        setBlockShortcuts(data?.blockShortcuts !== false);
      })
      .catch(() => {});
  }, [auth]);

  // No saving, copying or browser printing on this page; printing goes through our buttons
  // (unless a super admin switched this off)
  useEffect(() => {
    if (!blockShortcuts) return undefined;
    document.addEventListener("keydown", blockKeys, true);
    document.body.classList.add("pq-no-select");
    return () => {
      document.removeEventListener("keydown", blockKeys, true);
      document.body.classList.remove("pq-no-select");
    };
  }, [blockShortcuts]);

  const fail = (err, fallback) => showToast(err?.response?.data?.message || fallback, "error");

  const printBook = async (order, line) => {
    setBusy(true);
    try {
      const { data } = await axios.post(`/api/printer/orders/${order._id}/lines/${line._id}/print`, {}, auth());
      setJob({ ...data, key: `${order._id}-${line._id}-${data.printNo}` });
    } catch (err) {
      fail(err, "Could not start printing.");
      load();
    } finally {
      setBusy(false);
    }
  };

  const printSheet = async (order) => {
    setBusy(true);
    try {
      const { data } = await axios.get(`/api/printer/orders/${order._id}`, { ...auth(), params: { print: 1 } });
      setSheet(data);
    } catch (err) {
      fail(err, "Could not load the order sheet.");
    } finally {
      setBusy(false);
    }
  };

  const act = async (fn, okText) => {
    setBusy(true);
    try {
      await fn();
      showToast(okText);
      load();
    } catch (err) {
      fail(err, "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const doneJob = useCallback(() => {
    setJob(null);
    load();
  }, [load]);
  const jobError = useCallback((msg) => {
    showToast(msg, "error");
    setJob(null);
    load();
  }, [showToast, load]);
  const doneSheet = useCallback(() => setSheet(null), []);

  return (
    <div className="admin-layout pq-page-root">
      <AdminSidebar />
      <div className="admin-main">
        <div className="admin-header">
          <div>
            <h1><Printer size={24} className="ui-inline-icon" aria-hidden="true" />Print queue</h1>
            <p className="admin-header-subtitle">
              OnDemand printed books to print and ship. Every print is recorded with your name.
              {computer ? <> This computer: <strong>{computer}</strong></> : null}
            </p>
          </div>
          <button type="button" className="aod-btn" onClick={load} disabled={loading}><RefreshCw size={15} aria-hidden="true" />Refresh</button>
        </div>

        <div className="aod-tabs" role="tablist" aria-label="Print queue views">
          {VIEWS.map((v) => (
            <button key={v.key} type="button" role="tab" aria-selected={view === v.key} className={`aod-tab${view === v.key ? " is-active" : ""}`} onClick={() => setView(v.key)}>
              {v.label}
            </button>
          ))}
        </div>

        <form className="aod-toolbar" onSubmit={(e) => { e.preventDefault(); setSearch(query.trim()); }}>
          <label>Order number<input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="OD-1A2B3C4D" /></label>
          <button type="submit" className="aod-btn">Search</button>
          {search ? <button type="button" className="aod-btn" onClick={() => { setQuery(""); setSearch(""); }}>Clear</button> : null}
        </form>

        {error ? <p className="aod-error" role="alert">{error}</p> : null}
        {loading ? <p className="aod-muted">Loading…</p> : orders.length === 0 ? <p className="aod-muted pq-empty">Nothing here right now.</p> : null}

        <div className="pq-list">
          {orders.map((o) => (
            <OrderCard
              key={o._id}
              order={o}
              view={view}
              busy={busy || Boolean(job) || Boolean(sheet)}
              onPrintBook={printBook}
              onSheet={printSheet}
              onPrinted={(order) => act(() => axios.post(`/api/printer/orders/${order._id}/printed`, {}, auth()), `${order.code} marked printed`)}
              onShip={(order, courier, trackingNumber) => act(() => axios.post(`/api/printer/orders/${order._id}/shipped`, { courier, trackingNumber }, auth()), `${order.code} marked shipped; the customer has been told`)}
              onReprint={(order, line, reason) => act(() => axios.post(`/api/printer/orders/${order._id}/lines/${line._id}/reprint`, { reason }, auth()), "Reprint requested; a super admin will review it")}
            />
          ))}
        </div>
      </div>

      {job ? <BookPrint key={job.key} job={job} auth={auth} onDone={doneJob} onError={jobError} protect={blockShortcuts} /> : null}
      {sheet ? <OrderSheet sheet={sheet} onDone={doneSheet} /> : null}
    </div>
  );
}

export default AdminPrintQueue;
