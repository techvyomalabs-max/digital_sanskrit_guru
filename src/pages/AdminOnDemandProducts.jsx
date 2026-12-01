import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { BookOpen, Pencil, Plus, Trash2 } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { useDialog } from "../hooks/useDialog";
import AdminSidebar from "../components/admin/AdminSidebar";
import { formatRupees } from "../utils/onDemand";
import "./AdminShared.css";
import "./AdminDashboard.css";
import "./AdminOnDemand.css";

const EMPTY = { name: "", category: "", price: "", sizeGb: "", image: "", description: "", allowedDevices: [], printableAvailable: false, active: true, sortOrder: 0 };

function AdminOnDemandProducts() {
  const { token } = useAuth();
  const { confirm } = useDialog();
  const [products, setProducts] = useState([]);
  const [devices, setDevices] = useState([]);
  const [form, setForm] = useState(null); // null: closed; { ...EMPTY, _id? }
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const auth = useCallback(() => ({ headers: { Authorization: `Bearer ${token}` } }), [token]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [p, s] = await Promise.all([
        axios.get("/api/ondemand/admin/products", auth()),
        axios.get("/api/ondemand/admin/settings", auth())
      ]);
      setProducts(Array.isArray(p.data?.products) ? p.data.products : []);
      setDevices(Array.isArray(s.data?.settings?.devices) ? s.data.settings.devices : []);
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load OnDemand courses.");
    } finally {
      setLoading(false);
    }
  }, [auth]);

  useEffect(() => {
    load();
  }, [load]);

  const deviceLabel = (key) => devices.find((d) => d.key === key)?.label || key;

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    setSuccess("");
    const body = { ...form, price: Number(form.price), sizeGb: Number(form.sizeGb) || 0, sortOrder: Number(form.sortOrder) || 0 };
    try {
      if (form._id) {
        const { data } = await axios.put(`/api/ondemand/admin/products/${form._id}`, body, auth());
        setProducts((prev) => prev.map((p) => (p._id === form._id ? data.product : p)));
        setSuccess(`Saved "${data.product.name}".`);
      } else {
        const { data } = await axios.post("/api/ondemand/admin/products", body, auth());
        setProducts((prev) => [...prev, data.product]);
        setSuccess(`Added "${data.product.name}".`);
      }
      setForm(null);
    } catch (err) {
      setError(err?.response?.data?.message || "Could not save the course.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (product) => {
    const ok = await confirm({ title: "Remove course?", message: `"${product.name}" will no longer be offered in OnDemand bundles. Past orders keep it.`, confirmText: "Remove", tone: "danger" });
    if (!ok) return;
    try {
      await axios.delete(`/api/ondemand/admin/products/${product._id}`, auth());
      setProducts((prev) => prev.filter((p) => p._id !== product._id));
      setSuccess(`Removed "${product.name}".`);
    } catch (err) {
      setError(err?.response?.data?.message || "Could not remove the course.");
    }
  };

  const field = (key) => (e) => setForm((prev) => ({ ...prev, [key]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const toggleDevice = (key) =>
    setForm((prev) => ({
      ...prev,
      allowedDevices: prev.allowedDevices.includes(key) ? prev.allowedDevices.filter((k) => k !== key) : [...prev.allowedDevices, key]
    }));

  return (
    <div className="admin-layout">
      <AdminSidebar />
      <div className="admin-main">
        <div className="admin-header">
          <div>
            <h1><BookOpen size={24} className="ui-inline-icon" aria-hidden="true" />OnDemand Courses</h1>
            <p className="admin-header-subtitle">Courses customers can load on an OnDemand device. Separate from the store's products.</p>
          </div>
          {!form && (
            <button type="button" className="aod-btn aod-btn-primary" onClick={() => { setForm({ ...EMPTY }); setSuccess(""); }}>
              <Plus size={16} aria-hidden="true" />Add course
            </button>
          )}
        </div>

        {error && <p className="aod-error" role="alert">{error}</p>}
        {success && <p className="aod-success" role="status">{success}</p>}

        {form && (
          <form className="aod-panel" onSubmit={save}>
            <h2>{form._id ? `Edit "${form.name}"` : "New course"}</h2>
            <div className="aod-form-grid">
              <label className="aod-field aod-span-all">Name<input value={form.name} onChange={field("name")} required maxLength={200} /></label>
              <label className="aod-field">Price (₹, incl. GST)<input type="number" min="0" step="0.01" value={form.price} onChange={field("price")} required /></label>
              <label className="aod-field">Size on device (GB)<input type="number" min="0" step="0.1" value={form.sizeGb} onChange={field("sizeGb")} placeholder="Device default" /></label>
              <label className="aod-field">Category<input value={form.category} onChange={field("category")} maxLength={80} /></label>
              <label className="aod-field">Sort order<input type="number" value={form.sortOrder} onChange={field("sortOrder")} /></label>
              <label className="aod-field aod-span-all">Image link<input value={form.image} onChange={field("image")} placeholder="https://" maxLength={600} /></label>
              <label className="aod-field aod-span-all">Description<textarea rows={3} value={form.description} onChange={field("description")} maxLength={4000} /></label>
              <fieldset className="aod-field aod-span-all" style={{ border: 0, padding: 0, margin: 0 }}>
                <legend style={{ marginBottom: 6 }}>Devices it can go on (none ticked: all devices)</legend>
                <div className="aod-devices-check">
                  {devices.map((d) => (
                    <label key={d.key} className="aod-check"><input type="checkbox" checked={form.allowedDevices.includes(d.key)} onChange={() => toggleDevice(d.key)} />{d.label}</label>
                  ))}
                </div>
              </fieldset>
              <label className="aod-check"><input type="checkbox" checked={form.printableAvailable} onChange={field("printableAvailable")} />Printed book available</label>
              <label className="aod-check"><input type="checkbox" checked={form.active} onChange={field("active")} />Show in OnDemand</label>
            </div>
            <div className="aod-row-actions">
              <button type="submit" className="aod-btn aod-btn-primary" disabled={saving}>{saving ? "Saving…" : "Save course"}</button>
              <button type="button" className="aod-btn" onClick={() => setForm(null)}>Cancel</button>
            </div>
          </form>
        )}

        <div className="aod-table-wrap">
          <table className="aod-table">
            <thead>
              <tr><th /><th>Course</th><th className="num">Price</th><th className="num">Size</th><th>Devices</th><th>Printed book</th><th>Shown</th><th /></tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} className="aod-muted">Loading…</td></tr>
              ) : products.length === 0 ? (
                <tr><td colSpan={8} className="aod-muted">No courses yet. Add the first one.</td></tr>
              ) : (
                products.map((p) => (
                  <tr key={p._id}>
                    <td>{p.image ? <img className="aod-thumb" src={p.image} alt="" loading="lazy" /> : null}</td>
                    <td><strong>{p.name}</strong>{p.category ? <div className="aod-muted">{p.category}</div> : null}</td>
                    <td className="num">{formatRupees(p.price)}</td>
                    <td className="num">{p.sizeGb > 0 ? `${p.sizeGb} GB` : <span className="aod-muted">Default</span>}</td>
                    <td>{p.allowedDevices?.length ? p.allowedDevices.map(deviceLabel).join(", ") : <span className="aod-muted">All</span>}</td>
                    <td>{p.printableAvailable ? "Yes" : "No"}</td>
                    <td>{p.active ? <span className="aod-badge aod-badge-ok">Shown</span> : <span className="aod-badge">Hidden</span>}</td>
                    <td className="num">
                      <button type="button" className="aod-icon-btn" aria-label={`Edit ${p.name}`} onClick={() => { setForm({ ...EMPTY, ...p, price: String(p.price), sizeGb: p.sizeGb ? String(p.sizeGb) : "" }); setSuccess(""); window.scrollTo({ top: 0, behavior: "smooth" }); }}><Pencil size={16} /></button>
                      <button type="button" className="aod-icon-btn" aria-label={`Remove ${p.name}`} onClick={() => remove(p)}><Trash2 size={16} /></button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export default AdminOnDemandProducts;
