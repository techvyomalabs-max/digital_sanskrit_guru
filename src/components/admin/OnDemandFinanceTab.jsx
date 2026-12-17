import { useEffect, useMemo, useState } from "react";
import axios from "axios";
import { BookOpen, Download, FileText, Filter, Landmark, Receipt, Search, Undo2, Users, X } from "lucide-react";
import { downloadFromApi } from "../../utils/downloadInvoice";
import { OnDemandDailySales, OnDemandRazorpayCheck } from "./OnDemandFinanceExtras";
import "./OnDemandFinance.css";

const REPORTS = [
  { value: "sales", label: "Sales register", help: "One row per OnDemand invoice: customer, GSTIN, place of supply, taxable value and CGST/SGST/IGST." },
  { value: "lines", label: "Invoice lines", help: "One row per invoice line and delivery part, with HSN/SAC and GST rate." },
  { value: "gst", label: "GST summary (HSN/SAC)", help: "Taxable value and tax by HSN/SAC and rate, invoices less credit notes, for GSTR-1." },
  { value: "credit-notes", label: "Credit notes", help: "Refunds on invoiced orders (OCN/…), with the tax reversed in proportion." }
];

const VIEWS = [
  { value: "registers", label: "Registers & GST" },
  { value: "daily", label: "Daily sales" },
  { value: "razorpay", label: "Razorpay check" }
];
const NO_FILTERS = { type: "", supply: "", state: "", refund: "" };
const FILTER_LABELS = {
  type: { b2b: "B2B (with GSTIN)", b2c: "B2C" },
  supply: { intra: "Intra-state", inter: "Inter-state" },
  refund: { none: "Not refunded", refunded: "Refunded" }
};

const rupees = (v) => `₹${(Number(v) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (v) => (v ? new Date(v).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "—");
const cell = { borderColor: "var(--admin-border-soft)" };
const num = { ...cell, textAlign: "right", fontFamily: "monospace" };
const head = { borderColor: "var(--admin-border)" };
const headNum = { ...head, textAlign: "right" };
const dash = (v) => (Number(v) > 0 ? rupees(v) : <span style={{ color: "var(--admin-muted)" }}>—</span>);

function Kpi({ label, icon, value, note, tag = "blue" }) {
  return (
    <div className="fin-kpi-card">
      <div className="fin-kpi-top">
        <span className="fin-kpi-label">{label}</span>
        <div className={`fin-kpi-icon-wrap ${tag}`}>{icon}</div>
      </div>
      <div className="fin-kpi-value-row"><span className="fin-kpi-amount">{value}</span></div>
      {note ? <div className="fin-kpi-footer"><span className={`fin-kpi-tag ${tag}`}>{note}</span></div> : null}
    </div>
  );
}

/** Previous / Next for a list the server sends a page at a time. */
function Pager({ list, onPage, busy, label }) {
  if (!list || list.pages <= 1) return null;
  const from = (list.page - 1) * list.size + 1;
  const to = Math.min(list.total, list.page * list.size);
  return (
    <div className="fin-pagination od-fin-pager">
      <button type="button" className="fin-page-btn" disabled={busy || list.page <= 1} onClick={() => onPage(list.page - 1)}>Previous</button>
      <span>{from}–{to} of {list.total} {label} · Page {list.page} of {list.pages}</span>
      <button type="button" className="fin-page-btn" disabled={busy || list.page >= list.pages} onClick={() => onPage(list.page + 1)}>Next</button>
    </div>
  );
}

/**
 * The OnDemand tab of Finance & Taxes. OnDemand invoices (OD/…) and credit notes (OCN/…)
 * from their own endpoint; DSG's figures, numbers and code are not touched.
 */
function OnDemandFinanceTab({ period, token }) {
  const [view, setView] = useState("registers");
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(period.from || "") && /^\d{4}-\d{2}-\d{2}$/.test(period.to || "") && period.from <= period.to;
  const switcher = (
    <div className="od-fin-views fin-period-toggle" role="tablist" aria-label="OnDemand finance view">
      {VIEWS.map((v) => (
        <button key={v.value} type="button" role="tab" aria-selected={view === v.value} className={`fin-toggle-btn ${view === v.value ? "active" : ""}`} onClick={() => setView(v.value)}>{v.label}</button>
      ))}
    </div>
  );
  if (!valid) return <p className="pricing-message error" style={{ margin: "0 0 20px" }}>Please select a valid period.</p>;
  return (
    <div className="od-fin">
      {switcher}
      {view === "daily" ? <OnDemandDailySales period={period} token={token} /> : view === "razorpay" ? <OnDemandRazorpayCheck period={period} token={token} /> : <OnDemandRegisters period={period} token={token} />}
    </div>
  );
}

/** Invoices, credit notes and GST for the period, with filters that also apply to the downloads. */
function OnDemandRegisters({ period, token }) {
  const [result, setResult] = useState({ key: "", data: null, error: "" });
  const [search, setSearch] = useState("");
  const [q, setQ] = useState(""); // the search sent to the server, a moment after typing stops
  const [page, setPage] = useState(1);
  const [cnPage, setCnPage] = useState(1);
  const [report, setReport] = useState("sales");
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState("");
  const [filters, setFilters] = useState(NO_FILTERS);
  const [lastData, setLastData] = useState(null);
  const filterParams = useMemo(() => Object.fromEntries(Object.entries(filters).filter(([, v]) => v)), [filters]);
  // base: what the totals depend on; key: also the list pages and search
  const base = `${period.from}|${period.to}|${JSON.stringify(filterParams)}`;
  const key = `${base}|${q}|${page}|${cnPage}`;
  const loading = result.key !== key;
  const loadingTotals = result.base !== base;
  const data = result.key === key ? result.data : null;
  const error = result.key === key ? result.error : "";
  const activeFilters = Object.keys(filterParams).length;
  const setFilter = (name, value) => {
    setFilters((f) => ({ ...f, [name]: value }));
    setPage(1);
    setCnPage(1);
  };

  useEffect(() => {
    const t = setTimeout(() => {
      setQ(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    let active = true;
    axios
      .get("/api/ondemand/admin/finance", { params: { from: period.from, to: period.to, ...filterParams, ...(q ? { q } : {}), page, cnPage }, headers: { Authorization: `Bearer ${token}` } })
      .then((res) => {
        if (!active) return;
        setResult({ key, base, data: res.data, error: "" });
        setLastData(res.data);
      })
      .catch((err) => {
        if (!active) return;
        const denied = err.response?.status === 403;
        setResult({ key, base, data: null, error: denied ? "You don't have access to OnDemand. A super admin can add the OnDemand page to your role." : err.response?.data?.message || "Could not load the OnDemand finance figures." });
      });
    return () => {
      active = false;
    };
  }, [key, base, period.from, period.to, filterParams, q, page, cnPage, token]);

  const s = (data || lastData)?.summary;

  const download = async () => {
    setDownloading(true);
    setDownloadError("");
    try {
      const params = new URLSearchParams({ report, from: period.from, to: period.to, ...filterParams });
      await downloadFromApi(`/api/ondemand/admin/finance/export?${params}`, token, `OnDemand_${report}.csv`);
    } catch (err) {
      setDownloadError(err?.message || "Could not download the report.");
    } finally {
      setDownloading(false);
    }
  };

  if (error) return <p className="pricing-message error" style={{ margin: "0 0 20px" }}>{error}</p>;
  // While new figures load after a filter change, keep showing the last ones (dimmed)
  if ((loading || !data) && !lastData) {
    return (
      <div className="admin-dashboard-loading" style={{ display: "flex", flexDirection: "column", alignItems: "center", padding: "40px" }}>
        <div className="admin-dashboard-spinner" />
        <p style={{ marginTop: "12px", color: "var(--admin-muted)" }}>Working out OnDemand registers…</p>
      </div>
    );
  }

  const shownData = data || lastData;
  const inv = shownData.invoices; // { rows, total, page, pages, all }
  const cns = shownData.creditNotes; // { rows, total, page, pages }
  const listBusy = loading && !loadingTotals ? " od-fin-list-busy" : "";
  const states = shownData.states || [];
  const filterBar = (
    <div className="od-fin-filters" role="group" aria-label="Filter OnDemand invoices and credit notes">
      <span className="od-fin-filters-label"><Filter size={14} aria-hidden="true" />Filter</span>
      <select value={filters.type} onChange={(e) => setFilter("type", e.target.value)} aria-label="Customer type">
        <option value="">All customers</option>
        {Object.entries(FILTER_LABELS.type).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      <select value={filters.supply} onChange={(e) => setFilter("supply", e.target.value)} aria-label="Supply">
        <option value="">Intra and inter-state</option>
        {Object.entries(FILTER_LABELS.supply).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      <select value={filters.state} onChange={(e) => setFilter("state", e.target.value)} aria-label="Place of supply">
        <option value="">All states</option>
        {filters.state && !states.includes(filters.state) ? <option value={filters.state}>{filters.state}</option> : null}
        {states.map((st) => <option key={st} value={st}>{st}</option>)}
      </select>
      <select value={filters.refund} onChange={(e) => setFilter("refund", e.target.value)} aria-label="Refunds">
        <option value="">Refunded or not</option>
        {Object.entries(FILTER_LABELS.refund).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      {activeFilters ? (
        <button type="button" className="od-fin-clear" onClick={() => { setFilters(NO_FILTERS); setPage(1); setCnPage(1); }}>
          <X size={14} aria-hidden="true" />Clear
        </button>
      ) : null}
      {activeFilters ? <span className="od-fin-filters-note">Figures, GST summary and downloads below use these filters.</span> : null}
    </div>
  );

  return (
    <div className={loading && loadingTotals ? "od-fin-refreshing" : ""} aria-busy={loading}>
      <div className="fin-ledger-card od-fin-intro">
        <div className="od-fin-export">
          <p style={{ margin: 0, color: "var(--admin-muted)", fontSize: 13.5 }}>
            OnDemand invoices (<strong>OD/…</strong>) and credit notes (<strong>OCN/…</strong>) have their own series, separate from DSG.
            Invoices are dated by payment and issued when an order ships.
            {shownData.notInvoiced ? <> <strong>{shownData.notInvoiced}</strong> order{shownData.notInvoiced === 1 ? " paid in this period is" : "s paid in this period are"} not shipped yet, so not invoiced.</> : null}
          </p>
          <div className="fin-export-buttons-row">
            <label className="fin-report-picker">
              <select value={report} onChange={(e) => setReport(e.target.value)} aria-label="OnDemand report to download">
                {REPORTS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </label>
            <button type="button" className="gstr-export-btn" onClick={download} disabled={downloading}>
              <Download size={15} className="ui-inline-icon" aria-hidden="true" />{downloading ? "Preparing…" : "Download CSV"}
            </button>
          </div>
        </div>
        <p className="fin-report-help">{REPORTS.find((r) => r.value === report)?.help}</p>
        {downloadError ? <p className="pricing-message error">{downloadError}</p> : null}
        {filterBar}
        <div className="fin-draft-disclaimer">Draft figures — confirm credit-note and digital-sale treatment with your accountant before filing.</div>
      </div>

      <div className="fin-summary-cards-grid">
        <Kpi label="OnDemand invoices" icon={<FileText size={22} aria-hidden="true" />} value={s.invoices.count} note={`Invoiced ${rupees(s.invoices.total)}`} />
        <Kpi label="Taxable value (INR)" icon={<Receipt size={22} aria-hidden="true" />} value={rupees(s.invoices.taxable)} note="Before GST" />
        <Kpi label="GST on invoices (INR)" icon={<Landmark size={22} aria-hidden="true" />} value={rupees(s.invoices.tax)} note={`CGST ${rupees(s.invoices.cgst)} · SGST ${rupees(s.invoices.sgst)} · IGST ${rupees(s.invoices.igst)}`} tag="amber" />
        <Kpi label="Credit notes (INR)" icon={<Undo2 size={22} aria-hidden="true" />} value={rupees(s.creditNotes.total)} note={`${s.creditNotes.count} note${s.creditNotes.count === 1 ? "" : "s"} · GST ${rupees(s.creditNotes.tax)}`} tag="amber" />
        <Kpi label="Net taxable / GST (INR)" icon={<Landmark size={22} aria-hidden="true" />} value={rupees(s.net.taxable)} note={`Net GST ${rupees(s.net.tax)}`} tag="sky" />
        <Kpi label="B2B / B2C invoices" icon={<Users size={22} aria-hidden="true" />} value={`${s.b2b.count} / ${s.b2c.count}`} note={`B2B taxable ${rupees(s.b2b.taxable)}`} tag="sky" />
      </div>

      <div className="fin-ledger-card">
        <div className="fin-ledger-header">
          <div className="fin-ledger-title-wrap">
            <h3><Landmark size={18} className="ui-inline-icon" aria-hidden="true" />GST summary by HSN/SAC</h3>
            <span className="fin-ledger-count-badge">Invoices less credit notes</span>
          </div>
        </div>
        <div className="admin-table-wrap" style={{ borderColor: "var(--admin-border)" }}>
          <table className="admin-table">
            <thead>
              <tr>
                <th style={head}>HSN/SAC</th>
                <th style={headNum}>GST rate</th>
                <th style={headNum}>Taxable (₹)</th>
                <th style={headNum}>CGST (₹)</th>
                <th style={headNum}>SGST (₹)</th>
                <th style={headNum}>IGST (₹)</th>
                <th style={headNum}>Total (₹)</th>
              </tr>
            </thead>
            <tbody>
              {shownData.gst.length ? shownData.gst.map((g) => (
                <tr key={`${g.hsnSac}-${g.rate}`}>
                  <td style={cell}><span className="fin-order-code-badge">{g.hsnSac}</span></td>
                  <td style={num}>{g.rate}%</td>
                  <td style={{ ...num, fontWeight: 600 }}>{rupees(g.taxable)}</td>
                  <td style={num}>{dash(g.cgst)}</td>
                  <td style={num}>{dash(g.sgst)}</td>
                  <td style={num}>{dash(g.igst)}</td>
                  <td style={num}>{rupees(g.total)}</td>
                </tr>
              )) : (
                <tr><td colSpan="7" style={{ ...cell, textAlign: "center", padding: 24, color: "var(--admin-muted)" }}>No OnDemand invoices in this period.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className={`fin-ledger-card${listBusy}`}>
        <div className="fin-ledger-header">
          <div className="fin-ledger-title-wrap">
            <h3><BookOpen size={18} className="ui-inline-icon" aria-hidden="true" />OnDemand invoices</h3>
            <span className="fin-ledger-count-badge">{inv.total === inv.all ? `${inv.all} invoice${inv.all === 1 ? "" : "s"}` : `${inv.total} of ${inv.all} invoices`}</span>
          </div>
          <div className="fin-ledger-controls">
            <div className="fin-search-box">
              <span className="fin-search-icon"><Search size={16} aria-hidden="true" /></span>
              <input type="text" placeholder="Search invoice, customer, GSTIN, state..." value={search} onChange={(e) => setSearch(e.target.value)} className="fin-search-input" aria-label="Search OnDemand invoices" />
            </div>
          </div>
        </div>
        <div className="admin-table-wrap" style={{ borderColor: "var(--admin-border)" }}>
          <table className="admin-table">
            <thead>
              <tr>
                <th style={head}>Invoice No</th>
                <th style={head}>Date (IST)</th>
                <th style={head}>Customer</th>
                <th style={head}>Place of Supply</th>
                <th style={headNum}>Taxable (₹)</th>
                <th style={headNum}>CGST (₹)</th>
                <th style={headNum}>SGST (₹)</th>
                <th style={headNum}>IGST (₹)</th>
                <th style={headNum}>Total ₹</th>
                <th style={head}>Order</th>
              </tr>
            </thead>
            <tbody>
              {inv.rows.length ? inv.rows.map((row) => (
                <tr key={row.orderId}>
                  <td style={{ ...cell, whiteSpace: "nowrap" }}><span className="fin-order-code-badge">{row.invoiceNumber}</span></td>
                  <td style={{ ...cell, whiteSpace: "nowrap" }}>{day(row.invoiceDate)}</td>
                  <td style={cell}>
                    <div style={{ fontWeight: 600, color: "var(--admin-text)" }}>{row.customer || "—"}</div>
                    <small style={{ color: "var(--admin-muted)" }}>{row.gstin ? `GSTIN ${row.gstin}` : row.email}</small>
                  </td>
                  <td style={cell}>
                    <div style={{ fontWeight: 600, color: "var(--admin-text)" }}>{row.placeOfSupply}</div>
                    {row.taxType === "Not recorded" ? null : (
                      <span className={`fin-pos-pill ${row.taxType === "IGST" ? "inter" : "intra"}`}>{row.taxType === "IGST" ? "Inter-state" : "Intra-state"}</span>
                    )}
                  </td>
                  <td style={{ ...num, fontWeight: 600 }}>{rupees(row.taxable)}</td>
                  <td style={num}>{dash(row.cgst)}</td>
                  <td style={num}>{dash(row.sgst)}</td>
                  <td style={num}>{dash(row.igst)}</td>
                  <td style={{ ...num, fontWeight: 700 }}>{rupees(row.invoiceTotal)}</td>
                  <td style={{ ...cell, whiteSpace: "nowrap" }}>
                    {row.orderRef}
                    {row.paymentStatus === "Refunded" ? <small style={{ display: "block", color: "#b45309" }}>Refunded</small> : null}
                  </td>
                </tr>
              )) : (
                <tr><td colSpan="10" style={{ ...cell, textAlign: "center", padding: 24, color: "var(--admin-muted)" }}>{inv.all ? "No invoices match your search." : "No OnDemand invoices in this period."}</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <Pager list={inv} onPage={setPage} busy={loading} label="invoices" />
      </div>

      <div className={`fin-ledger-card${listBusy}`}>
        <div className="fin-ledger-header">
          <div className="fin-ledger-title-wrap">
            <h3><Undo2 size={18} className="ui-inline-icon" aria-hidden="true" />OnDemand credit notes</h3>
            <span className="fin-ledger-count-badge">{cns.total} in this period</span>
          </div>
        </div>
        <div className="admin-table-wrap" style={{ borderColor: "var(--admin-border)" }}>
          <table className="admin-table">
            <thead>
              <tr>
                <th style={head}>Credit note</th>
                <th style={head}>Date (IST)</th>
                <th style={head}>Against invoice</th>
                <th style={head}>Customer</th>
                <th style={headNum}>Refund (₹)</th>
                <th style={headNum}>Taxable (₹)</th>
                <th style={headNum}>CGST (₹)</th>
                <th style={headNum}>SGST (₹)</th>
                <th style={headNum}>IGST (₹)</th>
                <th style={head}>Reason</th>
              </tr>
            </thead>
            <tbody>
              {cns.rows.length ? cns.rows.map((cn) => (
                <tr key={cn.creditNoteNumber}>
                  <td style={{ ...cell, whiteSpace: "nowrap" }}><span className="fin-order-code-badge">{cn.creditNoteNumber}</span></td>
                  <td style={{ ...cell, whiteSpace: "nowrap" }}>{day(cn.creditNoteDate)}</td>
                  <td style={{ ...cell, whiteSpace: "nowrap" }}>{cn.invoiceNumber}<small style={{ display: "block", color: "var(--admin-muted)" }}>{day(cn.invoiceDate)}</small></td>
                  <td style={cell}>{cn.customer || "—"}</td>
                  <td style={{ ...num, fontWeight: 700 }}>{rupees(cn.refundAmount)}<small style={{ display: "block", color: "var(--admin-muted)", fontFamily: "inherit" }}>{cn.full ? "Full" : "Part"}</small></td>
                  <td style={num}>{rupees(cn.taxable)}</td>
                  <td style={num}>{dash(cn.cgst)}</td>
                  <td style={num}>{dash(cn.sgst)}</td>
                  <td style={num}>{dash(cn.igst)}</td>
                  <td style={cell}>{cn.reason}</td>
                </tr>
              )) : (
                <tr><td colSpan="10" style={{ ...cell, textAlign: "center", padding: 24, color: "var(--admin-muted)" }}>No OnDemand refunds on invoiced orders in this period.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <Pager list={cns} onPage={setCnPage} busy={loading} label="credit notes" />
      </div>
    </div>
  );
}

export default OnDemandFinanceTab;
