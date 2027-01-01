import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { Plus, Settings2, X } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import AdminSidebar from "../components/admin/AdminSidebar";
import OnDemandStockPanel from "../components/admin/OnDemandStockPanel";
import "./AdminShared.css";
import "./AdminDashboard.css";
import "./AdminOnDemand.css";

/** "16 GB" -> { amount: "16", unit: "GB" } for the size editor. */
const splitSize = (label) => {
  const m = String(label || "").trim().toUpperCase().match(/^(\d+(?:\.\d+)?)?\s*(GB|MB)?$/);
  return { amount: m?.[1] || "", unit: m?.[2] || "GB" };
};
const sizeInGb = (label) => {
  const { amount, unit } = splitSize(label);
  const n = Number(amount) || 0;
  return unit === "MB" ? n / 1024 : n;
};

/** A problem with a type's sizes, or "": blank, zero or repeated sizes. */
function sizesProblem(settings) {
  for (const d of settings?.devices || []) {
    for (const t of d.types || []) {
      const labels = t.storages.map((st) => {
        const { amount, unit } = splitSize(st.label);
        return Number(amount) > 0 ? `${Number(amount)} ${unit}` : "";
      });
      if (labels.some((l) => !l)) return `Enter every storage size for ${d.label} · ${t.label}, or remove the empty one.`;
      if (new Set(labels).size !== labels.length) return `${d.label} · ${t.label} has the same storage size twice.`;
    }
  }
  return "";
}

const slug = (v) => String(v || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

function AdminOnDemandSettings() {
  const { token } = useAuth();
  const [settings, setSettings] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const auth = useCallback(() => ({ headers: { Authorization: `Bearer ${token}` } }), [token]);

  useEffect(() => {
    axios
      .get("/api/ondemand/admin/settings", auth())
      .then(({ data }) => setSettings(data.settings))
      .catch((err) => setError(err?.response?.data?.message || "Failed to load the OnDemand settings."));
  }, [auth]);

  const update = (fn) => {
    setSuccess("");
    setSettings((prev) => {
      const next = structuredClone(prev);
      fn(next);
      return next;
    });
  };

  const save = async () => {
    const problem = sizesProblem(settings);
    if (problem) {
      setError(problem);
      setSuccess("");
      return;
    }
    setSaving(true);
    setError("");
    setSuccess("");
    // Smallest size first, so the list reads in order
    const tidy = structuredClone(settings);
    tidy.devices.forEach((d) => d.types.forEach((t) => {
      t.storages = t.storages
        .map((st) => { const { amount, unit } = splitSize(st.label); return { ...st, label: `${Number(amount)} ${unit}` }; })
        .sort((a, b) => sizeInGb(a.label) - sizeInGb(b.label));
    }));
    try {
      const { data } = await axios.put("/api/ondemand/admin/settings", { settings: tidy }, auth());
      setSettings(data.settings);
      setSuccess("OnDemand settings saved.");
    } catch (err) {
      setError(err?.response?.data?.message || "Could not save the settings.");
    } finally {
      setSaving(false);
    }
  };

  const setSize = (di, ti, si, amount, unit) =>
    update((s) => {
      s.devices[di].types[ti].storages[si].label = `${amount} ${unit}`.trim();
    });

  const addStorage = (di, ti) =>
    update((s) => {
      s.devices[di].types[ti].storages.push({ label: " GB", price: 0 });
    });

  if (!settings) {
    return (
      <div className="admin-layout">
        <AdminSidebar />
        <div className="admin-main">{error ? <p className="aod-error" role="alert">{error}</p> : <p className="aod-muted">Loading…</p>}</div>
      </div>
    );
  }

  return (
    <div className="admin-layout">
      <AdminSidebar />
      <div className="admin-main">
        <div className="admin-header">
          <div>
            <h1><Settings2 size={24} className="ui-inline-icon" aria-hidden="true" />OnDemand Settings</h1>
            <p className="admin-header-subtitle">Devices, storage sizes and prices for OnDemand bundles. Prices include GST.</p>
          </div>
          <button type="button" className="aod-btn aod-btn-primary" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save settings"}</button>
        </div>

        {error && <p className="aod-error" role="alert">{error}</p>}
        {success && <p className="aod-success" role="status">{success}</p>}

        <section className="aod-panel">
          <h2>OnDemand section</h2>
          <label className="aod-check"><input type="checkbox" checked={settings.enabled} onChange={(e) => update((s) => { s.enabled = e.target.checked; })} />Customers can order OnDemand bundles</label>
          <label className="aod-field" style={{ marginTop: 12 }}>
            Intro shown at the top of the OnDemand page
            <textarea rows={2} maxLength={600} value={settings.intro} onChange={(e) => update((s) => { s.intro = e.target.value; })} />
          </label>
        </section>

        <section className="aod-panel">
          <h2>WhatsApp on OnDemand pages</h2>
          <p className="aod-muted">The green WhatsApp button on OnDemand pages. Leave empty to use the site&apos;s own WhatsApp number and message.</p>
          <label className="aod-field" style={{ marginTop: 12 }}>
            WhatsApp number, with country code
            <input
              inputMode="tel"
              maxLength={20}
              placeholder="e.g. 919480865623"
              value={settings.whatsapp?.phoneNumber || ""}
              onChange={(e) => update((s) => { s.whatsapp = { ...(s.whatsapp || {}), phoneNumber: e.target.value.replace(/[^\d+ ]/g, "") }; })}
            />
          </label>
          <label className="aod-field" style={{ marginTop: 12 }}>
            Message the customer starts with
            <textarea
              rows={2}
              maxLength={300}
              placeholder="e.g. Hello! I have a question about OnDemand."
              value={settings.whatsapp?.message || ""}
              onChange={(e) => update((s) => { s.whatsapp = { ...(s.whatsapp || {}), message: e.target.value }; })}
            />
          </label>
        </section>

        <section className="aod-panel">
          <h2>Devices</h2>
          {settings.devices.map((d, di) => (
            <div key={di} className="aod-device">
              <div className="aod-device-head">
                <strong>{d.label || "New device"}</strong>
                <label className="aod-check"><input type="checkbox" checked={d.active !== false} onChange={(e) => update((s) => { s.devices[di].active = e.target.checked; })} />Offered</label>
              </div>
              <div className="aod-form-grid">
                <label className="aod-field">Name<input value={d.label} onChange={(e) => update((s) => { s.devices[di].label = e.target.value; })} maxLength={60} /></label>
                <label className="aod-field">HSN/SAC<input value={d.hsnSac} onChange={(e) => update((s) => { s.devices[di].hsnSac = e.target.value; })} maxLength={8} /></label>
                <label className="aod-field">GST %<input type="number" min="0" max="28" value={d.gstRate} onChange={(e) => update((s) => { s.devices[di].gstRate = Number(e.target.value); })} /></label>
                <label className="aod-field">Weight (g)<input type="number" min="0" value={d.weightGrams} onChange={(e) => update((s) => { s.devices[di].weightGrams = Number(e.target.value); })} /></label>
                <label className="aod-field">Space per product (GB)<input type="number" min="0.1" step="0.1" value={d.courseSizeGb} onChange={(e) => update((s) => { s.devices[di].courseSizeGb = Number(e.target.value); })} /></label>
              </div>
              {d.types.map((t, ti) => (
                <div key={ti} className="aod-type">
                  <div className="aod-device-head">
                    <label className="aod-field" style={{ flex: 1 }}>Type<input value={t.label} onChange={(e) => update((s) => { s.devices[di].types[ti].label = e.target.value; })} maxLength={60} /></label>
                    {d.types.length > 1 && (
                      <button type="button" className="aod-icon-btn" aria-label={`Remove ${t.label}`} onClick={() => update((s) => { s.devices[di].types.splice(ti, 1); })}><X size={16} /></button>
                    )}
                  </div>
                  <span className="aod-muted">Storage sizes and their price (₹, 0 = included). The customer gets the smallest size that holds their products.</span>
                  <div className="aod-storages">
                    {t.storages.map((st, si) => {
                      const { amount, unit } = splitSize(st.label);
                      return (
                        <span key={si} className="aod-storage">
                          <span className="aod-storage-size">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              inputMode="decimal"
                              className="aod-storage-amount"
                              aria-label={`Storage size ${si + 1} for ${t.label}`}
                              placeholder="Size"
                              value={amount}
                              onChange={(e) => setSize(di, ti, si, e.target.value, unit)}
                            />
                            <select aria-label={`Unit for storage size ${si + 1}`} value={unit} onChange={(e) => setSize(di, ti, si, amount, e.target.value)}>
                              <option value="GB">GB</option>
                              <option value="MB">MB</option>
                            </select>
                          </span>
                          <span className="aod-storage-price">
                            ₹
                            <input type="number" min="0" step="1" aria-label={`Price for ${st.label || "this size"}`} value={st.price} onChange={(e) => update((s) => { s.devices[di].types[ti].storages[si].price = Number(e.target.value); })} />
                          </span>
                          {t.storages.length > 1 && (
                            <button type="button" className="aod-icon-btn" aria-label={`Remove ${st.label || "this size"}`} onClick={() => update((s) => { s.devices[di].types[ti].storages.splice(si, 1); })}><X size={14} /></button>
                          )}
                        </span>
                      );
                    })}
                    <button type="button" className="aod-btn aod-storage-add" onClick={() => addStorage(di, ti)}>
                      <Plus size={15} aria-hidden="true" />Add size
                    </button>
                  </div>
                </div>
              ))}
              <div className="aod-row-actions">
                <button type="button" className="aod-btn" onClick={() => update((s) => { s.devices[di].types.push({ key: `${d.key}-type-${Date.now().toString(36)}`, label: "New type", storages: [{ label: "8 GB", price: 0 }] }); })}>
                  <Plus size={15} aria-hidden="true" />Add type
                </button>
              </div>
            </div>
          ))}
          <button
            type="button"
            className="aod-btn"
            onClick={() => update((s) => {
              const id = Date.now().toString(36);
              s.devices.push({ key: slug(`device-${id}`), label: "New device", hsnSac: "8523", gstRate: 18, weightGrams: 50, courseSizeGb: 1, active: false, types: [{ key: `device-${id}-type-1`, label: "Standard", storages: [{ label: "8 GB", price: 0 }] }] });
            })}
          >
            <Plus size={15} aria-hidden="true" />Add device
          </button>
        </section>

        <section className="aod-panel">
          <h2>Delivery date and shipping time</h2>
          <p className="aod-muted">
            Customers see "Arrives about 21–24 Dec" on Add products, Review and Checkout, counted from the day they order: preparing the device plus the courier.
            It's saved on each order and shown in My Orders.
          </p>
          <div className="aod-form-grid" style={{ marginTop: 12 }}>
            <label className="aod-field">Earliest (days after ordering)
              <input type="number" min="1" max="60" step="1" value={settings.delivery?.minDays ?? 5} onChange={(e) => update((s) => { s.delivery = { ...s.delivery, minDays: Number(e.target.value) }; })} />
            </label>
            <label className="aod-field">Latest (days after ordering)
              <input type="number" min="1" max="90" step="1" value={settings.delivery?.maxDays ?? 8} onChange={(e) => update((s) => { s.delivery = { ...s.delivery, maxDays: Number(e.target.value) }; })} />
            </label>
          </div>
          <p className="aod-muted" style={{ marginTop: 14 }}>
            On OnDemand Orders, a paid order not shipped yet turns amber ("Due soon") and then red ("Late") after these many days.
          </p>
          <div className="aod-form-grid" style={{ marginTop: 8 }}>
            <label className="aod-field">Due soon after (days)
              <input type="number" min="1" max="60" step="1" value={settings.sla?.amberDays ?? 2} onChange={(e) => update((s) => { s.sla = { ...s.sla, amberDays: Number(e.target.value) }; })} />
            </label>
            <label className="aod-field">Late after (days)
              <input type="number" min="2" max="90" step="1" value={settings.sla?.redDays ?? 4} onChange={(e) => update((s) => { s.sla = { ...s.sla, redDays: Number(e.target.value) }; })} />
            </label>
          </div>
        </section>

        <section className="aod-panel">
          <h2>Device stock</h2>
          <p className="aod-muted">
            Each paid order takes one device of the size picked for it; a cancelled or refunded order (not yet shipped) puts it back.
            When a size runs out, orders still go through and customers see the message below. Sizes you don't track are never out of stock.
          </p>
          <div className="aod-form-grid" style={{ marginTop: 12 }}>
            <label className="aod-field">Email super admins at this many left
              <input type="number" min="0" step="1" value={settings.stock?.lowAt ?? 5} onChange={(e) => update((s) => { s.stock = { ...s.stock, lowAt: Number(e.target.value) }; })} />
            </label>
            <label className="aod-field">Message when out of stock
              <input maxLength={120} value={settings.stock?.backorderNote ?? ""} placeholder="Ships in 7–10 days" onChange={(e) => update((s) => { s.stock = { ...s.stock, backorderNote: e.target.value }; })} />
            </label>
            <label className="aod-field">Extra days when out of stock
              <input type="number" min="0" max="60" step="1" value={settings.stock?.backorderDays ?? 7} onChange={(e) => update((s) => { s.stock = { ...s.stock, backorderDays: Number(e.target.value) }; })} />
            </label>
          </div>
          <OnDemandStockPanel auth={auth} lowAt={Number(settings.stock?.lowAt ?? 5)} />
        </section>

        <section className="aod-panel">
          <h2>Printed book option</h2>
          <label className="aod-check"><input type="checkbox" checked={settings.printable.enabled} onChange={(e) => update((s) => { s.printable.enabled = e.target.checked; })} />Offer a printed book with products that have one</label>
          <div className="aod-form-grid" style={{ marginTop: 12 }}>
            <label className="aod-field">Softbound (₹)<input type="number" min="0" value={settings.printable.softbind} onChange={(e) => update((s) => { s.printable.softbind = Number(e.target.value); })} /></label>
            <label className="aod-field">Hardbound (₹)<input type="number" min="0" value={settings.printable.hardbind} onChange={(e) => update((s) => { s.printable.hardbind = Number(e.target.value); })} /></label>
            <label className="aod-field">HSN/SAC<input value={settings.printable.hsnSac} onChange={(e) => update((s) => { s.printable.hsnSac = e.target.value; })} maxLength={8} /></label>
            <label className="aod-field">GST %<input type="number" min="0" max="28" value={settings.printable.gstRate} onChange={(e) => update((s) => { s.printable.gstRate = Number(e.target.value); })} /></label>
            <label className="aod-field">Weight per book (g)<input type="number" min="0" value={settings.printable.weightGrams} onChange={(e) => update((s) => { s.printable.weightGrams = Number(e.target.value); })} /></label>
          </div>
        </section>

        <div className="aod-row-actions">
          <button type="button" className="aod-btn aod-btn-primary" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save settings"}</button>
        </div>
      </div>
    </div>
  );
}

export default AdminOnDemandSettings;
