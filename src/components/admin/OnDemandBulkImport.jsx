import { useState } from "react";
import axios from "axios";
import { Download, FileText, Upload } from "lucide-react";
import { buildOnDemandCsv, buildOnDemandTemplate, planOnDemandImport, readOnDemandFile } from "../../utils/onDemandImport";
import { formatDateForFileName } from "../../utils/date";

function downloadText(content, fileName) {
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8;" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const showValue = (v) => (v === "" || v === null || v === undefined ? "—" : String(v));

/**
 * Bulk import / export for OnDemand products, like Admin → Add Products:
 * export, edit in Excel, upload back, check every change, then save.
 */
function OnDemandBulkImport({ products, devices, auth, onDone }) {
  const [reading, setReading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);
  const [plan, setPlan] = useState(null);
  const [failures, setFailures] = useState([]);

  const say = (text, error = false) => {
    setMessage(text);
    setIsError(error);
  };

  const exportCsv = () => {
    if (!products.length) {
      say("No products to export yet. Download the template instead.", true);
      return;
    }
    downloadText(buildOnDemandCsv(products), `ondemand-products-${formatDateForFileName(new Date())}.csv`);
    say(`Exported ${products.length} products.`);
  };

  const chooseFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setReading(true);
    setPlan(null);
    setFailures([]);
    say("");
    try {
      const { rows, columns, garbled, error } = readOnDemandFile(file.name, await file.text());
      if (error) return say(error, true);
      if (!rows.length) return say("No products found in the file.", true);
      // Compare with what is saved right now
      const { data } = await axios.get("/api/ondemand/admin/products", auth());
      const current = Array.isArray(data?.products) ? data.products : [];
      const next = planOnDemandImport(rows, columns, current, devices);
      if (!next.updates.length && !next.creates.length && !next.notFound.length && !next.problems.length) {
        return say(`No changes found. All ${next.unchanged} products in the file match what is saved.`);
      }
      setPlan({ ...next, fileName: file.name, garbled });
    } catch {
      say("The file could not be read. Save it as CSV UTF-8 and try again.", true);
    } finally {
      setReading(false);
    }
  };

  const apply = async () => {
    if (!plan || applying) return;
    const tasks = [
      ...plan.updates.map((u) => ({ name: u.name, run: () => axios.put(`/api/ondemand/admin/products/${u.productId}`, u.payload, auth()) })),
      ...plan.creates.map((c) => ({ name: c.payload.name, isNew: true, run: () => axios.post("/api/ondemand/admin/products", c.payload, auth()) }))
    ];
    setApplying(true);
    const failed = [];
    let updated = 0;
    let added = 0;
    // A few at a time, so 500 rows don't flood the server
    for (let i = 0; i < tasks.length; i += 4) {
      const batch = tasks.slice(i, i + 4);
      const results = await Promise.allSettled(batch.map((t) => t.run()));
      results.forEach((r, j) => {
        if (r.status === "fulfilled") batch[j].isNew ? (added += 1) : (updated += 1);
        else failed.push({ name: batch[j].name, message: r.reason?.response?.data?.message || "Could not be saved." });
      });
      say(`Saving… ${Math.min(i + 4, tasks.length)} of ${tasks.length}`);
    }
    setApplying(false);
    setPlan(null);
    setFailures(failed);
    say(`Import complete. Updated: ${updated}, added: ${added}${failed.length ? `, failed: ${failed.length}` : ""}.`, failed.length > 0);
    onDone();
  };

  const saveCount = plan ? plan.updates.length + plan.creates.length : 0;
  const newHidden = plan ? plan.creates.filter((c) => !c.payload.active).length : 0;

  return (
    <section className="aod-panel aod-import" aria-labelledby="aod-import-title">
      <div className="aod-import-head">
        <span className="aod-import-icon" aria-hidden="true"><Upload size={20} /></span>
        <div>
          <h2 id="aod-import-title">Bulk Import / Export Products</h2>
          <p className="aod-muted">
            Export, edit the file, and upload it back: rows with an <code>id</code> update that product, rows without one are
            added as new products. You see every change before it is saved. In Excel, save as <strong>CSV UTF-8</strong>.
          </p>
        </div>
        <div className="aod-import-actions">
          <button type="button" className="aod-btn" onClick={exportCsv} disabled={reading || applying}>
            <Download size={15} aria-hidden="true" />Export CSV
          </button>
          <button type="button" className="aod-btn" onClick={() => downloadText(buildOnDemandTemplate(devices), "ondemand-products-template.csv")} disabled={reading || applying}>
            <Download size={15} aria-hidden="true" />Template
          </button>
          <label className="aod-btn aod-btn-primary aod-upload-btn">
            <FileText size={15} aria-hidden="true" />
            {reading ? "Reading…" : "Choose CSV file"}
            <input type="file" accept=".csv,text/csv" hidden disabled={reading || applying} onChange={chooseFile} />
          </label>
        </div>
      </div>

      <details className="aod-import-help">
        <summary>How to fill in the file</summary>
        <ul>
          <li><strong>size</strong>: like <code>300 MB</code> or <code>2 GB</code>. Empty uses the device's usual size.</li>
          <li><strong>devices</strong>: {devices.length ? devices.map((d) => <code key={d.key}>{d.key}</code>).reduce((a, b) => [a, ", ", b]) : "the device keys"}, separated by <code>|</code>. Empty means every device.</li>
          <li><strong>size per device</strong>: like <code>{devices[0]?.key || "pendrive"}=1 GB | {devices[1]?.key || "ebook"}=200 MB</code>, only where a device differs.</li>
          <li><strong>gallery images</strong> and <strong>about points</strong>: several, separated by <code>|</code>. Images must be https:// links.</li>
          <li><strong>printed book</strong> and <strong>shown</strong>: <code>yes</code> or <code>no</code>. New products stay hidden unless shown is <code>yes</code>.</li>
          <li>The book PDF for the print shop is uploaded on each product, not through the file.</li>
        </ul>
      </details>

      {message ? <p className={isError ? "aod-error" : "aod-success"} role="status">{message}</p> : null}
      {failures.length ? (
        <ul className="aod-import-list aod-import-failed">
          {failures.map((f, i) => <li key={`${f.name}-${i}`}><strong>{f.name}</strong>: {f.message}</li>)}
        </ul>
      ) : null}

      {plan ? (
        <div className="aod-import-plan" role="region" aria-label="Import preview">
          <h3>Check the changes in {plan.fileName}</h3>
          <p className="aod-import-chips">
            <span className="aod-badge aod-badge-warn">{plan.updates.length} to update</span>
            <span className="aod-badge aod-badge-ok">{plan.creates.length} to add</span>
            <span className="aod-badge">{plan.unchanged} unchanged</span>
            {plan.notFound.length + plan.problems.length ? <span className="aod-badge aod-badge-bad">{plan.notFound.length + plan.problems.length} not used</span> : null}
          </p>
          {plan.garbled ? (
            <p className="aod-error">Some Sanskrit or ₹ characters turned into "?" (Excel's plain CSV save does this). Save the file as <strong>CSV UTF-8 (Comma delimited)</strong> and upload it again.</p>
          ) : null}

          {plan.updates.length ? (
            <div className="aod-import-block">
              <h4>Updates</h4>
              {plan.updates.map((u) => (
                <details key={u.productId} className="aod-import-item" open={plan.updates.length <= 5}>
                  <summary><strong>{u.name}</strong> <span className="aod-muted">· row {u.rowNo} · {u.changes.length} change{u.changes.length === 1 ? "" : "s"}</span></summary>
                  <table className="aod-import-table">
                    <tbody>
                      {u.changes.map((c) => (
                        <tr key={c.field}>
                          <th scope="row">{c.label}</th>
                          <td className="aod-import-from">{showValue(c.from)}</td>
                          <td aria-hidden="true">→</td>
                          <td className="aod-import-to">{showValue(c.to)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              ))}
            </div>
          ) : null}

          {plan.creates.length ? (
            <div className="aod-import-block">
              <h4>New products{newHidden ? ` (${newHidden} hidden until you show them)` : ""}</h4>
              <ul className="aod-import-list">
                {plan.creates.map((c) => (
                  <li key={`new-${c.rowNo}`}>
                    {c.payload.name} <span className="aod-muted">· ₹{c.payload.price} · row {c.rowNo}{c.payload.active ? "" : " · hidden"}</span>
                    {c.sameNameAs ? <span className="aod-import-warn"> A product named "{c.sameNameAs}" already exists: add its id to update it instead.</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {plan.notFound.length || plan.problems.length ? (
            <div className="aod-import-block">
              <h4>Not used</h4>
              <ul className="aod-import-list">
                {plan.notFound.map((n) => <li key={`nf-${n.rowNo}`}>Row {n.rowNo}, {n.name}: no product with this id (it may have been removed). Clear the id to add it as new.</li>)}
                {plan.problems.map((p) => <li key={`pr-${p.rowNo}`}>Row {p.rowNo}, {p.name}: {p.message}.</li>)}
              </ul>
            </div>
          ) : null}

          <div className="aod-row-actions">
            <button type="button" className="aod-btn" onClick={() => setPlan(null)} disabled={applying}>Cancel</button>
            <button type="button" className="aod-btn aod-btn-primary" onClick={apply} disabled={applying || saveCount === 0}>
              {applying ? "Saving…" : saveCount === 0 ? "Nothing to save" : `Save ${saveCount} change${saveCount === 1 ? "" : "s"}`}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

export default OnDemandBulkImport;
