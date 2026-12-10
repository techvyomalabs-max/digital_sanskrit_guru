import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { Plus, Settings2, X } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import AdminSidebar from "../components/admin/AdminSidebar";
import "./AdminShared.css";
import "./AdminDashboard.css";
import "./AdminOnDemand.css";

const slug = (v) => String(v || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

function AdminOnDemandSettings() {
  const { token } = useAuth();
  const [settings, setSettings] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [newStorage, setNewStorage] = useState({});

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
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const { data } = await axios.put("/api/ondemand/admin/settings", { settings }, auth());
      setSettings(data.settings);
      setSuccess("OnDemand settings saved.");
    } catch (err) {
      setError(err?.response?.data?.message || "Could not save the settings.");
    } finally {
      setSaving(false);
    }
  };

  const addStorage = (di, ti) => {
    const key = `${di}-${ti}`;
    const label = String(newStorage[key] || "").trim().toUpperCase().replace(/^(\d+(?:\.\d+)?)\s*(GB|MB)$/, "$1 $2");
    if (!/^\d+(\.\d+)?\s(GB|MB)$/.test(label)) {
      setError('Enter a size like "16 GB".');
      return;
    }
    setError("");
    update((s) => {
      const list = s.devices[di].types[ti].storages;
      if (!list.some((x) => x.label === label)) list.push({ label, price: 0 });
    });
    setNewStorage((prev) => ({ ...prev, [key]: "" }));
  };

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
                  <span className="aod-muted">Storage sizes and their price (₹, 0 = included)</span>
                  <div className="aod-storages">
                    {t.storages.map((st, si) => (
                      <span key={st.label} className="aod-storage">
                        <strong>{st.label}</strong>
                        <input type="number" min="0" step="1" aria-label={`Price for ${st.label}`} value={st.price} onChange={(e) => update((s) => { s.devices[di].types[ti].storages[si].price = Number(e.target.value); })} />
                        {t.storages.length > 1 && (
                          <button type="button" className="aod-icon-btn" aria-label={`Remove ${st.label}`} onClick={() => update((s) => { s.devices[di].types[ti].storages.splice(si, 1); })}><X size={14} /></button>
                        )}
                      </span>
                    ))}
                    <span className="aod-storage">
                      <input placeholder="64 GB" aria-label="New storage size" value={newStorage[`${di}-${ti}`] || ""} onChange={(e) => setNewStorage((prev) => ({ ...prev, [`${di}-${ti}`]: e.target.value }))} />
                      <button type="button" className="aod-icon-btn" aria-label="Add storage size" onClick={() => addStorage(di, ti)}><Plus size={16} /></button>
                    </span>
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
