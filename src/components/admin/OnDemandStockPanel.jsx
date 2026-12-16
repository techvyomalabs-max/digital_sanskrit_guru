import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { PackageCheck, PackagePlus } from "lucide-react";
import { useDialog } from "../../hooks/useDialog";

const when = (d) =>
  new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

const REASONS = {
  order: "Order paid",
  cancelled: "Order cancelled",
  refunded: "Order refunded",
  received: "Received",
  counted: "Counted",
  "tracking-started": "Tracking started",
  "tracking-stopped": "Tracking stopped"
};

/**
 * Device stock per type and storage size, on OnDemand Settings.
 * Each paid order takes one device; a cancelled or refunded order puts it back.
 * Out of stock still sells, with the "ships later" message.
 */
function OnDemandStockPanel({ auth, lowAt }) {
  const { confirm } = useDialog();
  const [rows, setRows] = useState([]);
  const [log, setLog] = useState([]);
  const [inputs, setInputs] = useState({}); // row key -> { count, add }
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState({ text: "", error: false });
  const [showLog, setShowLog] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data } = await axios.get("/api/ondemand/admin/stock", auth());
      setRows(data.rows || []);
      setLog(data.log || []);
    } catch (err) {
      setMessage({ text: err?.response?.data?.message || "Could not load the stock.", error: true });
    }
  }, [auth]);

  useEffect(() => {
    load();
  }, [load]);

  const keyOf = (r) => `${r.deviceKey}|${r.typeKey}|${r.storage}`;
  const input = (r, field) => inputs[keyOf(r)]?.[field] ?? "";
  const setInput = (r, field, value) => setInputs((prev) => ({ ...prev, [keyOf(r)]: { ...prev[keyOf(r)], [field]: value } }));

  const send = async (r, body, done) => {
    setBusy(keyOf(r));
    setMessage({ text: "", error: false });
    try {
      const { data } = await axios.post("/api/ondemand/admin/stock", { deviceKey: r.deviceKey, typeKey: r.typeKey, storage: r.storage, ...body }, auth());
      setRows(data.rows || []);
      setInputs((prev) => ({ ...prev, [keyOf(r)]: {} }));
      setMessage({ text: done, error: false });
      load();
    } catch (err) {
      setMessage({ text: err?.response?.data?.message || "Could not update the stock.", error: true });
    } finally {
      setBusy("");
    }
  };

  const count = (r) => {
    const n = input(r, "count");
    if (n === "" || !Number.isInteger(Number(n)) || Number(n) < 0) return setMessage({ text: "Enter how many are on the shelf, 0 or more.", error: true });
    return send(r, { set: Number(n) }, `${r.typeLabel} ${r.storage}: ${n} on the shelf.`);
  };
  const receive = (r) => {
    const n = input(r, "add");
    if (!Number.isInteger(Number(n)) || Number(n) <= 0) return setMessage({ text: "Enter how many arrived.", error: true });
    return send(r, { add: Number(n) }, `${r.typeLabel} ${r.storage}: ${n} added.`);
  };
  const stopTracking = async (r) => {
    const ok = await confirm({
      title: `Stop tracking ${r.typeLabel} ${r.storage}?`,
      message: "Its count is removed and orders no longer change it. You can start again any time.",
      confirmText: "Stop tracking"
    });
    if (ok) send(r, { track: false }, `${r.typeLabel} ${r.storage}: no longer tracked.`);
  };

  const status = (r) => {
    if (!r.tracked) return <span className="aod-badge">Not tracked</span>;
    if (r.qty < 0) return <span className="aod-badge aod-badge-bad">{-r.qty} waiting</span>;
    if (r.qty === 0) return <span className="aod-badge aod-badge-bad">Out of stock</span>;
    if (r.qty <= lowAt) return <span className="aod-badge aod-badge-warn">Low</span>;
    return <span className="aod-badge aod-badge-ok">In stock</span>;
  };

  return (
    <div className="aod-stock">
      {message.text ? <p className={message.error ? "aod-error" : "aod-success"} role="status">{message.text}</p> : null}
      <div className="aod-table-wrap">
        <table className="aod-table aod-stock-table">
          <thead>
            <tr>
              <th scope="col">Device size</th>
              <th scope="col">Status</th>
              <th scope="col">Free to sell</th>
              <th scope="col">For orders not shipped</th>
              <th scope="col">Count on the shelf</th>
              <th scope="col">Received</th>
              <th scope="col" aria-label="Tracking" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const k = keyOf(r);
              return (
                <tr key={k} className={r.tracked && r.qty <= 0 ? "aod-stock-out" : ""}>
                  <th scope="row">
                    <strong>{r.typeLabel} {r.storage}</strong>
                    <small className="aod-muted">{r.deviceLabel}</small>
                  </th>
                  <td>{status(r)}</td>
                  <td className="aod-stock-num">{r.tracked ? Math.max(0, r.qty) : "—"}</td>
                  <td className="aod-stock-num">{r.held || 0}</td>
                  <td>
                    <span className="aod-stock-input">
                      <input
                        type="number"
                        min="0"
                        step="1"
                        aria-label={`Count on the shelf for ${r.typeLabel} ${r.storage}`}
                        placeholder={r.tracked ? String(r.shelf) : "e.g. 20"}
                        value={input(r, "count")}
                        onChange={(e) => setInput(r, "count", e.target.value)}
                      />
                      <button type="button" className="aod-btn" disabled={busy === k} onClick={() => count(r)}>
                        <PackageCheck size={15} aria-hidden="true" />{r.tracked ? "Save" : "Start"}
                      </button>
                    </span>
                  </td>
                  <td>
                    {r.tracked ? (
                      <span className="aod-stock-input">
                        <input
                          type="number"
                          min="1"
                          step="1"
                          aria-label={`Devices received for ${r.typeLabel} ${r.storage}`}
                          placeholder="+"
                          value={input(r, "add")}
                          onChange={(e) => setInput(r, "add", e.target.value)}
                        />
                        <button type="button" className="aod-btn" disabled={busy === k} onClick={() => receive(r)}>
                          <PackagePlus size={15} aria-hidden="true" />Add
                        </button>
                      </span>
                    ) : null}
                  </td>
                  <td>
                    {r.tracked ? (
                      <button type="button" className="aod-link-btn" disabled={busy === k} onClick={() => stopTracking(r)}>Stop tracking</button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <button type="button" className="aod-link-btn" onClick={() => setShowLog((v) => !v)} aria-expanded={showLog}>
        {showLog ? "Hide stock history" : `Show stock history (${log.length})`}
      </button>
      {showLog ? (
        log.length ? (
          <ul className="aod-stock-log">
            {log.map((l) => (
              <li key={l._id}>
                <span className="aod-muted">{when(l.createdAt)}</span>
                <strong>{l.label || `${l.typeKey} ${l.storage}`}</strong>
                <span>{REASONS[l.reason] || l.reason}{l.orderRef ? ` ${l.orderRef}` : ""}</span>
                <span className={l.change > 0 ? "aod-stock-up" : l.change < 0 ? "aod-stock-down" : ""}>{l.change > 0 ? `+${l.change}` : l.change}</span>
                <span className="aod-muted">now {Math.max(0, l.qtyAfter)}{l.qtyAfter < 0 ? ` (${-l.qtyAfter} waiting)` : ""}{l.by ? ` · ${l.by}` : ""}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="aod-muted">No stock changes yet.</p>
        )
      ) : null}
    </div>
  );
}

export default OnDemandStockPanel;
