import { useEffect, useState } from "react";
import axios from "axios";
import { AlertTriangle, CalendarDays, CheckCircle2, Download, IndianRupee, RefreshCw, ShoppingBag, Undo2, Wallet } from "lucide-react";
import { downloadFromApi } from "../../utils/downloadInvoice";

const rupees = (v) => {
  const n = Number(v) || 0;
  return `${n < 0 ? "−" : ""}₹${Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
const shortDay = (iso) => (iso ? new Date(`${iso}T00:00:00+05:30`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", weekday: "short", timeZone: "Asia/Kolkata" }) : "—");
const when = (v) => (v ? new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "—");
const cell = { borderColor: "var(--admin-border-soft)" };
const num = { ...cell, textAlign: "right", fontFamily: "monospace" };
const head = { borderColor: "var(--admin-border)" };
const headNum = { ...head, textAlign: "right" };
const muted = { color: "var(--admin-muted)" };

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

function useDownload(token) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (url, name) => {
    setBusy(true);
    setError("");
    try {
      await downloadFromApi(url, token, name);
    } catch (err) {
      setError(err?.message || "Could not download the report.");
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

const errorText = (err, fallback) => (err.response?.status === 403 ? "You don't have access to OnDemand. A super admin can add the OnDemand page to your role." : err.response?.data?.message || fallback);

/** Sales, refunds and invoices per day for the period (OnDemand orders only). */
export function OnDemandDailySales({ period, token }) {
  const key = `${period.from}|${period.to}`;
  const [result, setResult] = useState({ key: "", data: null, error: "" });
  const [allDays, setAllDays] = useState(false);
  const dl = useDownload(token);
  const data = result.key === key ? result.data : null;
  const error = result.key === key ? result.error : "";

  useEffect(() => {
    let active = true;
    axios
      .get("/api/ondemand/admin/finance/daily", { params: { from: period.from, to: period.to }, headers: { Authorization: `Bearer ${token}` } })
      .then((res) => active && setResult({ key, data: res.data, error: "" }))
      .catch((err) => active && setResult({ key, data: null, error: errorText(err, "Could not load the daily sales.") }));
    return () => {
      active = false;
    };
  }, [key, period.from, period.to, token]);

  if (error) return <p className="pricing-message error" style={{ margin: "0 0 20px" }}>{error}</p>;
  if (!data) {
    return (
      <div className="admin-dashboard-loading" style={{ display: "flex", flexDirection: "column", alignItems: "center", padding: "40px" }}>
        <div className="admin-dashboard-spinner" />
        <p style={{ marginTop: "12px", ...muted }}>Adding up OnDemand sales by day…</p>
      </div>
    );
  }

  const t = data.totals;
  const max = Math.max(1, ...data.days.map((d) => d.sales));
  const active = (d) => d.orders || d.refunds || d.invoices;
  const quiet = data.days.filter((d) => !active(d)).length;
  const days = allDays ? data.days : data.days.filter(active);
  const download = () => dl.run(`/api/ondemand/admin/finance/daily?${new URLSearchParams({ from: period.from, to: period.to, format: "csv" })}`, "OnDemand_daily_sales.csv");

  return (
    <>
      <div className="fin-summary-cards-grid">
        <Kpi label="Sales (INR)" icon={<IndianRupee size={22} aria-hidden="true" />} value={rupees(t.sales)} note={`${t.orders} order${t.orders === 1 ? "" : "s"} paid`} />
        <Kpi label="Refunds (INR)" icon={<Undo2 size={22} aria-hidden="true" />} value={rupees(t.refunds)} note={`${t.refundCount} refund${t.refundCount === 1 ? "" : "s"}`} tag="amber" />
        <Kpi label="Net sales (INR)" icon={<Wallet size={22} aria-hidden="true" />} value={rupees(t.net)} note="Sales less refunds" tag="sky" />
        <Kpi label="Average order (INR)" icon={<ShoppingBag size={22} aria-hidden="true" />} value={rupees(t.average)} note={`${t.devices} device${t.devices === 1 ? "" : "s"} · ${t.printedBooks} printed book${t.printedBooks === 1 ? "" : "s"}`} tag="sky" />
        <Kpi label="Best day" icon={<CalendarDays size={22} aria-hidden="true" />} value={data.best ? shortDay(data.best.date) : "—"} note={data.best ? `${rupees(data.best.sales)} · ${data.best.orders} order${data.best.orders === 1 ? "" : "s"}` : "No sales yet"} />
      </div>

      <div className="fin-ledger-card">
        <div className="fin-ledger-header">
          <div className="fin-ledger-title-wrap">
            <h3><CalendarDays size={18} className="ui-inline-icon" aria-hidden="true" />OnDemand sales by day</h3>
            <span className="fin-ledger-count-badge">Sales on the day paid, refunds on the day refunded (IST)</span>
          </div>
          <div className="fin-export-buttons-row">
            {quiet ? (
              <button type="button" className="gstr-export-btn od-fin-secondary" onClick={() => setAllDays((v) => !v)} aria-pressed={allDays}>
                {allDays ? "Hide days with no sales" : `Show all days (${quiet} with no sales)`}
              </button>
            ) : null}
            <button type="button" className="gstr-export-btn" onClick={download} disabled={dl.busy}>
              <Download size={15} className="ui-inline-icon" aria-hidden="true" />{dl.busy ? "Preparing…" : "Download CSV"}
            </button>
          </div>
        </div>
        {dl.error ? <p className="pricing-message error">{dl.error}</p> : null}
        <div className="admin-table-wrap" style={{ borderColor: "var(--admin-border)" }}>
          <table className="admin-table od-daily-table">
            <thead>
              <tr>
                <th style={head}>Date</th>
                <th style={headNum}>Orders</th>
                <th style={head} className="od-daily-bar-col">Sales</th>
                <th style={headNum}>Refunds (₹)</th>
                <th style={headNum}>Net (₹)</th>
                <th style={headNum}>Invoiced (₹)</th>
              </tr>
            </thead>
            <tbody>
              {!days.length ? (
                <tr><td colSpan="6" style={{ ...cell, textAlign: "center", padding: 24, ...muted }}>No OnDemand sales, refunds or invoices in this period.</td></tr>
              ) : null}
              {days.map((d) => (
                <tr key={d.date} className={active(d) ? "" : "is-quiet"}>
                  <td style={{ ...cell, whiteSpace: "nowrap" }}>{shortDay(d.date)}</td>
                  <td style={num}>{d.orders || "—"}</td>
                  <td style={cell} className="od-daily-bar-col">
                    <div className="od-daily-bar">
                      <span className="od-daily-bar-fill" style={{ width: `${(d.sales / max) * 100}%` }} />
                      <span className="od-daily-bar-amount">{d.sales ? rupees(d.sales) : "—"}</span>
                    </div>
                  </td>
                  <td style={num}>{d.refunds ? <span style={{ color: "#b45309" }}>{rupees(d.refunds)}</span> : "—"}</td>
                  <td style={{ ...num, fontWeight: 600 }}>{d.sales || d.refunds ? rupees(d.net) : "—"}</td>
                  <td style={num}>{d.invoices ? <>{rupees(d.invoiced)}<small style={{ display: "block", ...muted, fontFamily: "inherit" }}>{d.invoices} invoice{d.invoices === 1 ? "" : "s"}</small></> : "—"}</td>
                </tr>
              ))}
              <tr className="od-daily-total">
                <td style={cell}>Total</td>
                <td style={num}>{t.orders}</td>
                <td style={{ ...num, textAlign: "left", paddingLeft: 24 }}>{rupees(t.sales)}</td>
                <td style={num}>{rupees(t.refunds)}</td>
                <td style={num}>{rupees(t.net)}</td>
                <td style={num}>{rupees(t.invoiced)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

/** OnDemand orders checked against Razorpay. Runs only when asked, as it calls Razorpay. */
export function OnDemandRazorpayCheck({ period, token }) {
  const key = `${period.from}|${period.to}`;
  const [result, setResult] = useState({ key: "", data: null, error: "" });
  const [loading, setLoading] = useState(false);
  const [paging, setPaging] = useState(false);
  const dl = useDownload(token);
  const data = result.key === key ? result.data : null;
  const error = result.key === key ? result.error : "";

  // refresh: check Razorpay again. Otherwise the server pages through its last check.
  const load = async ({ refresh = false, show = data?.show || "issues", page = 1 } = {}) => {
    if (refresh) setLoading(true);
    else setPaging(true);
    try {
      const res = await axios.get("/api/ondemand/admin/finance/reconcile", {
        params: { from: period.from, to: period.to, show, page, ...(refresh ? { refresh: 1 } : {}) },
        headers: { Authorization: `Bearer ${token}` }
      });
      setResult({ key, data: res.data, error: "" });
    } catch (err) {
      setResult({ key, data: refresh ? null : data, error: errorText(err, "Could not check against Razorpay.") });
    } finally {
      setLoading(false);
      setPaging(false);
    }
  };
  const run = () => load({ refresh: true, show: "issues" });
  const download = () => dl.run(`/api/ondemand/admin/finance/reconcile?${new URLSearchParams({ from: period.from, to: period.to, format: "csv" })}`, "OnDemand_razorpay_check.csv");

  const t = data?.totals;
  const rows = data?.rows || [];
  const onlyIssues = data?.show !== "all";

  return (
    <>
      <div className="fin-ledger-card od-fin-intro">
        <div className="od-fin-export">
          <p style={{ margin: 0, ...muted, fontSize: 13.5 }}>
            Compares every OnDemand payment Razorpay captured in this period with the OnDemand orders here: amount, payment status and refunds.
            DSG payments on the same Razorpay account are skipped. This only reads from Razorpay; nothing is changed.
          </p>
          <div className="fin-export-buttons-row">
            <button type="button" className="gstr-export-btn" onClick={run} disabled={loading}>
              <RefreshCw size={15} className={`ui-inline-icon ${loading ? "od-spin" : ""}`} aria-hidden="true" />{loading ? "Checking Razorpay…" : data ? "Check again" : "Check against Razorpay"}
            </button>
            {data ? (
              <button type="button" className="gstr-export-btn od-fin-secondary" onClick={download} disabled={dl.busy}>
                <Download size={15} className="ui-inline-icon" aria-hidden="true" />{dl.busy ? "Preparing…" : "Download CSV"}
              </button>
            ) : null}
          </div>
        </div>
        {data ? <p className="od-fin-checked">Checked {when(data.checkedAt)}.{data.truncated ? " Razorpay returned more payments than can be checked at once; choose a shorter period." : ""}</p> : null}
        {error ? <p className="pricing-message error">{error}</p> : null}
        {dl.error ? <p className="pricing-message error">{dl.error}</p> : null}
      </div>

      {data ? (
        <>
          <div className="fin-summary-cards-grid">
            <Kpi label="Payments" icon={<IndianRupee size={22} aria-hidden="true" />} value={t.payments} note={`Captured ${rupees(t.gross)}`} />
            <Kpi label="Matched" icon={<CheckCircle2 size={22} aria-hidden="true" />} value={t.matched} note="Amount, status and refunds agree" tag="sky" />
            <Kpi label="To check" icon={<AlertTriangle size={22} aria-hidden="true" />} value={t.issues} note={t.issues ? "See the list below" : "Nothing to check"} tag="amber" />
            <Kpi label="Razorpay fees (INR)" icon={<Wallet size={22} aria-hidden="true" />} value={rupees(t.fees)} note={`Includes GST on fees ${rupees(t.feeTax)}`} tag="amber" />
            <Kpi label="Net to bank (INR)" icon={<Wallet size={22} aria-hidden="true" />} value={rupees(t.net)} note={`After fees and ${rupees(t.refunded)} refunded`} tag="sky" />
          </div>

          <div className="fin-ledger-card">
            <div className="fin-ledger-header">
              <div className="fin-ledger-title-wrap">
                <h3><CheckCircle2 size={18} className="ui-inline-icon" aria-hidden="true" />Payments</h3>
                <span className="fin-ledger-count-badge">{data.total} {onlyIssues ? "to check" : "payments"}</span>
              </div>
              <div className="fin-period-toggle" role="group" aria-label="Which payments to show">
                <button type="button" className={`fin-toggle-btn ${onlyIssues ? "active" : ""}`} disabled={paging} onClick={() => load({ show: "issues" })}>To check ({data.counts.issues})</button>
                <button type="button" className={`fin-toggle-btn ${!onlyIssues ? "active" : ""}`} disabled={paging} onClick={() => load({ show: "all" })}>All ({data.counts.all})</button>
              </div>
            </div>
            <div className={`admin-table-wrap${paging ? " od-fin-list-busy" : ""}`} style={{ borderColor: "var(--admin-border)" }} aria-busy={paging}>
              <table className="admin-table">
                <thead>
                  <tr>
                    <th style={head}>Result</th>
                    <th style={head}>Razorpay payment</th>
                    <th style={head}>Order</th>
                    <th style={headNum}>Razorpay (₹)</th>
                    <th style={headNum}>Order (₹)</th>
                    <th style={headNum}>Refunded (₹)</th>
                    <th style={headNum}>Fee (₹)</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length ? rows.map((r) => (
                    <tr key={`${r.paymentId}-${r.orderId}`}>
                      <td style={{ ...cell, minWidth: 200 }}>
                        {r.issues.length ? (
                          <span className="od-recon-tag is-check"><AlertTriangle size={13} aria-hidden="true" />Check</span>
                        ) : (
                          <span className="od-recon-tag is-ok"><CheckCircle2 size={13} aria-hidden="true" />Matched</span>
                        )}
                        {r.issueText.map((m) => <small key={m} className="od-recon-why">{m}</small>)}
                      </td>
                      <td style={{ ...cell, whiteSpace: "nowrap" }}>
                        <span className="fin-order-code-badge">{r.paymentId || "—"}</span>
                        <small style={{ display: "block", ...muted }}>{when(r.paidAt)}{r.method ? ` · ${r.method.toUpperCase()}` : ""} · {r.razorpayStatus}</small>
                      </td>
                      <td style={cell}>
                        <div style={{ fontWeight: 600, color: "var(--admin-text)", whiteSpace: "nowrap" }}>{r.orderRef || "No order"}</div>
                        <small style={muted}>{[r.customer, r.orderPaymentStatus, r.invoiceNumber].filter(Boolean).join(" · ")}</small>
                      </td>
                      <td style={{ ...num, fontWeight: 600 }}>{r.razorpayStatus === "not found" ? "—" : rupees(r.amount)}</td>
                      <td style={num}>{r.orderTotal == null ? "—" : rupees(r.orderTotal)}</td>
                      <td style={num}>
                        {r.refunded || r.recordedRefund ? (
                          <>
                            {rupees(r.refunded)}
                            <small style={{ display: "block", ...muted, fontFamily: "inherit" }}>recorded {rupees(r.recordedRefund)}</small>
                          </>
                        ) : "—"}
                      </td>
                      <td style={num}>{r.fee ? rupees(r.fee) : "—"}</td>
                    </tr>
                  )) : (
                    <tr><td colSpan="7" style={{ ...cell, textAlign: "center", padding: 24, ...muted }}>{data.counts.all ? "Every OnDemand payment in this period matches." : "No OnDemand payments at Razorpay in this period."}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            {data.pages > 1 ? (
              <div className="fin-pagination od-fin-pager">
                <button type="button" className="fin-page-btn" disabled={paging || data.page <= 1} onClick={() => load({ page: data.page - 1 })}>Previous</button>
                <span>{(data.page - 1) * data.size + 1}–{Math.min(data.total, data.page * data.size)} of {data.total} · Page {data.page} of {data.pages}</span>
                <button type="button" className="fin-page-btn" disabled={paging || data.page >= data.pages} onClick={() => load({ page: data.page + 1 })}>Next</button>
              </div>
            ) : null}
          </div>
        </>
      ) : !loading && !error ? (
        <div className="fin-ledger-card od-recon-empty">
          <CheckCircle2 size={28} aria-hidden="true" />
          <p>Choose the period above, then <strong>Check against Razorpay</strong>. Up to three months at a time.</p>
        </div>
      ) : null}
    </>
  );
}
