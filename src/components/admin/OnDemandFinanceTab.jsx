import { useEffect, useMemo, useState } from "react";
import axios from "axios";
import { BookOpen, Download, FileText, Landmark, Receipt, Search, Undo2, Users } from "lucide-react";
import { downloadFromApi } from "../../utils/downloadInvoice";

const PAGE_SIZE = 50;
const REPORTS = [
  { value: "sales", label: "Sales register", help: "One row per OnDemand invoice: customer, GSTIN, place of supply, taxable value and CGST/SGST/IGST." },
  { value: "lines", label: "Invoice lines", help: "One row per invoice line and delivery part, with HSN/SAC and GST rate." },
  { value: "gst", label: "GST summary (HSN/SAC)", help: "Taxable value and tax by HSN/SAC and rate, invoices less credit notes, for GSTR-1." },
  { value: "credit-notes", label: "Credit notes", help: "Refunds on invoiced orders (OCN/…), with the tax reversed in proportion." }
];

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

/**
 * The OnDemand tab of Finance & Taxes. OnDemand invoices (OD/…) and credit notes (OCN/…)
 * from their own endpoint; DSG's figures, numbers and code are not touched.
 */
function OnDemandFinanceTab({ period, token }) {
  const [result, setResult] = useState({ key: "", data: null, error: "" });
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [report, setReport] = useState("sales");
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState("");
  const key = `${period.from}|${period.to}`;
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(period.from || "") && /^\d{4}-\d{2}-\d{2}$/.test(period.to || "") && period.from <= period.to;
  const loading = valid && result.key !== key;
  const data = result.key === key ? result.data : null;
  const error = !valid ? "Please select a valid period." : result.key === key ? result.error : "";

  useEffect(() => {
    if (!valid) return undefined;
    let active = true;
    axios
      .get("/api/ondemand/admin/finance", { params: { from: period.from, to: period.to }, headers: { Authorization: `Bearer ${token}` } })
      .then((res) => active && setResult({ key, data: res.data, error: "" }))
      .catch((err) => {
        if (!active) return;
        const denied = err.response?.status === 403;
        setResult({ key, data: null, error: denied ? "You don't have access to OnDemand. A super admin can add the OnDemand page to your role." : err.response?.data?.message || "Could not load the OnDemand finance figures." });
      });
    return () => {
      active = false;
    };
  }, [key, valid, period.from, period.to, token]);

  const invoices = useMemo(() => {
    const list = data?.invoices || [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter((i) => [i.invoiceNumber, i.orderRef, i.customer, i.email, i.gstin, i.placeOfSupply].some((v) => String(v || "").toLowerCase().includes(q)));
  }, [data, search]);
  const pages = Math.max(1, Math.ceil(invoices.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const shown = invoices.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const s = data?.summary;

  const download = async () => {
    setDownloading(true);
    setDownloadError("");
    try {
      const params = new URLSearchParams({ report, from: period.from, to: period.to });
      await downloadFromApi(`/api/ondemand/admin/finance/export?${params}`, token, `OnDemand_${report}.csv`);
    } catch (err) {
      setDownloadError(err?.message || "Could not download the report.");
    } finally {
      setDownloading(false);
    }
  };

  if (error) return <p className="pricing-message error" style={{ margin: "0 0 20px" }}>{error}</p>;
  if (loading || !data) {
    return (
      <div className="admin-dashboard-loading" style={{ display: "flex", flexDirection: "column", alignItems: "center", padding: "40px" }}>
        <div className="admin-dashboard-spinner" />
        <p style={{ marginTop: "12px", color: "var(--admin-muted)" }}>Working out OnDemand registers…</p>
      </div>
    );
  }

  return (
    <>
      <div className="fin-ledger-card od-fin-intro">
        <div className="od-fin-export">
          <p style={{ margin: 0, color: "var(--admin-muted)", fontSize: 13.5 }}>
            OnDemand invoices (<strong>OD/…</strong>) and credit notes (<strong>OCN/…</strong>) have their own series, separate from DSG.
            Invoices are dated by payment and issued when an order ships.
            {data.notInvoiced ? <> <strong>{data.notInvoiced}</strong> order{data.notInvoiced === 1 ? " paid in this period is" : "s paid in this period are"} not shipped yet, so not invoiced.</> : null}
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
              {data.gst.length ? data.gst.map((g) => (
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

      <div className="fin-ledger-card">
        <div className="fin-ledger-header">
          <div className="fin-ledger-title-wrap">
            <h3><BookOpen size={18} className="ui-inline-icon" aria-hidden="true" />OnDemand invoices</h3>
            <span className="fin-ledger-count-badge">{invoices.length} of {data.invoices.length} invoices</span>
          </div>
          <div className="fin-ledger-controls">
            <div className="fin-search-box">
              <span className="fin-search-icon"><Search size={16} aria-hidden="true" /></span>
              <input type="text" placeholder="Search invoice, customer, GSTIN, state..." value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="fin-search-input" />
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
              {shown.length ? shown.map((inv) => (
                <tr key={inv.orderId}>
                  <td style={{ ...cell, whiteSpace: "nowrap" }}><span className="fin-order-code-badge">{inv.invoiceNumber}</span></td>
                  <td style={{ ...cell, whiteSpace: "nowrap" }}>{day(inv.invoiceDate)}</td>
                  <td style={cell}>
                    <div style={{ fontWeight: 600, color: "var(--admin-text)" }}>{inv.customer || "—"}</div>
                    <small style={{ color: "var(--admin-muted)" }}>{inv.gstin ? `GSTIN ${inv.gstin}` : inv.email}</small>
                  </td>
                  <td style={cell}>
                    <div style={{ fontWeight: 600, color: "var(--admin-text)" }}>{inv.placeOfSupply}</div>
                    {inv.taxType === "Not recorded" ? null : (
                      <span className={`fin-pos-pill ${inv.taxType === "IGST" ? "inter" : "intra"}`}>{inv.taxType === "IGST" ? "Inter-state" : "Intra-state"}</span>
                    )}
                  </td>
                  <td style={{ ...num, fontWeight: 600 }}>{rupees(inv.taxable)}</td>
                  <td style={num}>{dash(inv.cgst)}</td>
                  <td style={num}>{dash(inv.sgst)}</td>
                  <td style={num}>{dash(inv.igst)}</td>
                  <td style={{ ...num, fontWeight: 700 }}>{rupees(inv.invoiceTotal)}</td>
                  <td style={{ ...cell, whiteSpace: "nowrap" }}>
                    {inv.orderRef}
                    {inv.paymentStatus === "Refunded" ? <small style={{ display: "block", color: "#b45309" }}>Refunded</small> : null}
                  </td>
                </tr>
              )) : (
                <tr><td colSpan="10" style={{ ...cell, textAlign: "center", padding: 24, color: "var(--admin-muted)" }}>{data.invoices.length ? "No invoices match your search." : "No OnDemand invoices in this period."}</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {pages > 1 ? (
          <div className="fin-pagination" style={{ display: "flex", gap: 8, justifyContent: "center", padding: 12 }}>
            <button type="button" className="fin-page-btn" disabled={current <= 1} onClick={() => setPage(current - 1)}>Previous</button>
            <span style={{ alignSelf: "center", color: "var(--admin-muted)" }}>Page {current} of {pages}</span>
            <button type="button" className="fin-page-btn" disabled={current >= pages} onClick={() => setPage(current + 1)}>Next</button>
          </div>
        ) : null}
      </div>

      <div className="fin-ledger-card">
        <div className="fin-ledger-header">
          <div className="fin-ledger-title-wrap">
            <h3><Undo2 size={18} className="ui-inline-icon" aria-hidden="true" />OnDemand credit notes</h3>
            <span className="fin-ledger-count-badge">{data.creditNotes.length} in this period</span>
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
              {data.creditNotes.length ? data.creditNotes.map((cn) => (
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
      </div>
    </>
  );
}

export default OnDemandFinanceTab;
