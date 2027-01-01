import { useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";
import { useNavigate } from "react-router-dom";
import { BookOpen, Check, ChevronLeft, ChevronRight, ImagePlus, Pencil, Plus, Trash2, X } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { useDialog } from "../hooks/useDialog";
import AdminSidebar from "../components/admin/AdminSidebar";
import OnDemandBulkImport from "../components/admin/OnDemandBulkImport";
import { formatRupees, formatSize } from "../utils/onDemand";
import { uploadImageDataUrl } from "../utils/mediaUpload";
import "./AdminShared.css";
import "./AdminDashboard.css";
import "./AdminOnDemand.css";

const LEVELS = ["", "Beginner", "Intermediate", "Advanced", "All levels"];
const MAX_GALLERY = 8;
const ADMIN_PAGE_SIZE = 25;

// The product form, one step at a time (every field is still there)
const STEPS = [
  { title: "Basic details", hint: "Name, teacher, category", intro: "What the product is called and who teaches it. Only the name is required." },
  { title: "Price and size", hint: "Price, M.R.P., space needed", intro: "What customers pay, and how much space the product takes on a device." },
  { title: "Pictures and description", hint: "Photos, trailer, about points", intro: "What customers see on the product page." },
  { title: "Devices and printed book", hint: "Where customers can get it", intro: "Which devices it can go on, and whether a printed book is sold too." },
  { title: "Review and save", hint: "Check, then save", intro: "Check the details, choose whether customers can see it, then save." }
];

const EMPTY = {
  name: "",
  category: "",
  teacherName: "",
  level: "",
  genre: "",
  price: "",
  mrp: "",
  sizeValue: "",
  sizeUnit: "GB",
  deviceSizes: {}, // device key -> { value, unit }
  sku: "",
  salePrice: "",
  saleStart: "",
  saleEnd: "",
  sortOrder: 0,
  image: "",
  imagesText: "",
  description: "",
  aboutText: "",
  trailerUrl: "",
  allowedDevices: [],
  printableAvailable: false,
  softbind: "",
  hardbind: "",
  printWeight: "",
  active: true
};

// GB -> { value, unit } for the form (under 1 GB in MB; 1 GB = 1024 MB)
const sizeToForm = (gb) => {
  const n = Number(gb) || 0;
  if (n <= 0) return { value: "", unit: "GB" };
  return n < 1 ? { value: String(Math.round(n * 1024)), unit: "MB" } : { value: String(n), unit: "GB" };
};
const formToGb = (v) => (Number(v?.value) || 0) / (v?.unit === "MB" ? 1024 : 1);

// A saved course as the form holds it (lists as one item per line)
function toForm(p) {
  return {
    ...EMPTY,
    ...p,
    price: String(p.price ?? ""),
    mrp: Number(p.mrp) > 0 ? String(p.mrp) : "",
    // Under 1 GB is shown in MB (1 GB = 1024 MB)
    sizeValue: Number(p.sizeGb) > 0 ? String(Number(p.sizeGb) < 1 ? Math.round(Number(p.sizeGb) * 1024) : Number(p.sizeGb)) : "",
    sizeUnit: Number(p.sizeGb) > 0 && Number(p.sizeGb) < 1 ? "MB" : "GB",
    deviceSizes: Object.fromEntries((p.deviceSizes || []).map((d) => [d.device, sizeToForm(d.sizeGb)])),
    sku: p.sku || "",
    salePrice: Number(p.salePrice) > 0 ? String(p.salePrice) : "",
    // Sale dates as India dates (YYYY-MM-DD) for the date boxes
    saleStart: p.saleStart ? new Date(p.saleStart).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) : "",
    saleEnd: p.saleEnd ? new Date(p.saleEnd).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) : "",
    imagesText: (p.images || []).join("\n"),
    aboutText: (p.aboutPoints || []).join("\n"),
    softbind: Number(p.printablePrices?.softbind) > 0 ? String(p.printablePrices.softbind) : "",
    hardbind: Number(p.printablePrices?.hardbind) > 0 ? String(p.printablePrices.hardbind) : "",
    printWeight: Number(p.printWeightGrams) > 0 ? String(p.printWeightGrams) : ""
  };
}

// Posts a file to S3 with a presigned form (no auth header: the form is the permission)
function postToS3(plan, file, onProgress) {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    Object.entries(plan.fields || {}).forEach(([k, v]) => form.append(k, v));
    form.append("file", file, "book.pdf");
    const xhr = new XMLHttpRequest();
    xhr.open("POST", plan.url);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error("The upload to storage failed. Please try again.")));
    xhr.onerror = () => reject(new Error("The upload to storage failed. Check your connection and try again."));
    xhr.send(form);
  });
}

// The book PDF the print shop prints from. Kept private: customers never get it, and the
// print shop only sees page images through the Print queue.
function PrintFileField({ productId, printFile, auth, onChange }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const { confirm } = useDialog();
  const has = Boolean(printFile?.pages);

  if (!productId) {
    return <p className="aod-muted">Save the product first, then upload the book PDF for the print shop.</p>;
  }

  const upload = async (file) => {
    if (!file) return;
    if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
      setMessage("Choose a PDF file.");
      return;
    }
    if (file.size > 80 * 1024 * 1024) {
      setMessage("The PDF is larger than 80 MB.");
      return;
    }
    setBusy(true);
    setMessage("Uploading…");
    try {
      const base = `/api/ondemand/admin/products/${productId}/print-file`;
      const { data: plan } = await axios.post(`${base}/presign`, {}, auth());
      let data;
      if (plan?.mode === "s3") {
        // Straight to S3 with a signed form, like product images (never through our server)
        await postToS3(plan, file, (pct) => setMessage(`Uploading… ${pct}%`));
        setMessage("Checking the PDF…");
        ({ data } = await axios.post(`${base}/confirm`, { key: plan.key, fileName: file.name }, auth()));
      } else {
        // No S3 (e.g. a laptop): send it to the server
        ({ data } = await axios.post(base, file, {
          headers: { ...auth().headers, "Content-Type": "application/pdf", "X-File-Name": encodeURIComponent(file.name) },
          onUploadProgress: (e) => e.total && setMessage(`Uploading… ${Math.round((e.loaded / e.total) * 100)}%`)
        }));
      }
      onChange(data.printFile);
      setMessage("");
    } catch (err) {
      setMessage(err?.response?.data?.message || err?.message || "Could not upload the PDF.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const ok = await confirm({ title: "Remove the print file?", message: "The print shop won't be able to print this book until a new PDF is uploaded.", confirmText: "Remove", tone: "danger" });
    if (!ok) return;
    setBusy(true);
    try {
      await axios.delete(`/api/ondemand/admin/products/${productId}/print-file`, auth());
      onChange({ fileName: "", pages: 0, size: 0, uploadedAt: null, uploadedBy: "" });
    } catch (err) {
      setMessage(err?.response?.data?.message || "Could not remove the PDF.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="aod-field aod-span-all">
      <span>Print file for the print shop (PDF, up to 80 MB)</span>
      {has ? (
        <p className="aod-muted">
          {printFile.fileName} · {printFile.pages} pages · {(printFile.size / 1024 / 1024).toFixed(1)} MB
          {printFile.uploadedBy ? ` · uploaded by ${printFile.uploadedBy}` : ""}
        </p>
      ) : (
        <p className="aod-error-inline">No print file yet: the print shop can't print this book.</p>
      )}
      <div className="aod-row-actions">
        <label className="aod-btn aod-upload-btn">
          {busy ? "Working…" : has ? "Replace PDF" : "Upload PDF"}
          <input type="file" accept="application/pdf,.pdf" hidden disabled={busy} onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        {has ? <button type="button" className="aod-btn aod-btn-danger" disabled={busy} onClick={remove}>Remove</button> : null}
      </div>
      {message ? <p className="aod-muted" role="status">{message}</p> : null}
    </div>
  );
}

const splitLines = (text) => String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read the image file."));
    reader.readAsDataURL(file);
  });
}

// Shrinks a picture to at most 1200 px, like the store's product images
async function optimizeImage(file) {
  const source = await readFileAsDataUrl(file);
  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Could not open the image."));
    el.src = source;
  });
  const scale = Math.min(1200 / img.width, 1200 / img.height, 1);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return source;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const type = /^data:image\/png/.test(source) ? "image/png" : "image/jpeg";
  return canvas.toDataURL(type, 0.8);
}

function AdminOnDemandProducts() {
  const { token } = useAuth();
  const { confirm } = useDialog();
  const navigate = useNavigate();
  const [products, setProducts] = useState([]);
  const [settings, setSettings] = useState(null);
  const [form, setForm] = useState(null); // null: closed
  const [step, setStep] = useState(0); // the form's step (STEPS)
  const [formStart, setFormStart] = useState(""); // the form as opened, to spot unsaved changes
  const [toggling, setToggling] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [query, setQuery] = useState("");
  const [filterCategory, setFilterCategory] = useState("");
  const [filterShown, setFilterShown] = useState("");
  const [page, setPage] = useState(1);

  const auth = useCallback(() => ({ headers: { Authorization: `Bearer ${token}` } }), [token]);
  const devices = settings?.devices || [];

  // ── Fill the form from a Sanskrit From Home course (by course ID, link or name) ──
  const [sfhQuery, setSfhQuery] = useState("");
  const [sfhResults, setSfhResults] = useState([]);
  const [sfhSearching, setSfhSearching] = useState(false);
  const [sfhFilling, setSfhFilling] = useState(0);
  const [sfhMessage, setSfhMessage] = useState("");

  useEffect(() => {
    const q = sfhQuery.trim();
    if (q.length < 2) {
      setSfhResults([]);
      return undefined;
    }
    let active = true;
    const timer = setTimeout(async () => {
      setSfhSearching(true);
      try {
        const { data } = await axios.get("/api/ondemand/admin/sfh-courses", { ...auth(), params: { q } });
        if (active) {
          setSfhResults(Array.isArray(data?.courses) ? data.courses : []);
          setSfhMessage(data?.courses?.length ? "" : "No Sanskrit From Home course matches that.");
        }
      } catch (err) {
        if (active) setSfhMessage(err?.response?.data?.message || "Could not search Sanskrit From Home.");
      } finally {
        if (active) setSfhSearching(false);
      }
    }, 400);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [sfhQuery, auth]);

  const fillFromSfh = async (course) => {
    const hasDetails = Boolean(form?.name?.trim() || form?.description?.trim());
    if (hasDetails) {
      const ok = await confirm({
        title: "Replace the details?",
        message: `The name, description, teacher, level, genre, about points and picture will be replaced with "${course.name}" from Sanskrit From Home. Prices, devices and sizes stay as they are.`,
        confirmText: "Replace"
      });
      if (!ok) return;
    }
    setSfhFilling(course.bundleId);
    setSfhMessage("");
    try {
      const { data: c } = await axios.post(`/api/ondemand/admin/sfh-courses/${course.bundleId}/fill`, {}, auth());
      setForm((prev) => ({
        ...prev,
        name: c.name || prev.name,
        description: c.description || prev.description,
        teacherName: c.teacherName || prev.teacherName,
        level: LEVELS.includes(c.level) && c.level ? c.level : prev.level,
        genre: c.genre || prev.genre,
        aboutText: Array.isArray(c.aboutPoints) && c.aboutPoints.length ? c.aboutPoints.join("\n") : prev.aboutText,
        image: c.image || prev.image
      }));
      const notes = [`Filled from Sanskrit From Home course ${c.bundleId}. Check the details before saving; prices, devices and sizes are yours to set.`];
      if (c.sfhLevel && !c.level) notes.push(`Its level "${c.sfhLevel}" has no match here, so choose one.`);
      if (c.imageNote) notes.push(`Picture not copied: ${c.imageNote}. Upload one in step 3.`);
      if (c.status && /upcoming/i.test(c.status)) notes.push("On Sanskrit From Home this course is marked Upcoming.");
      setSfhMessage(notes.join(" "));
      setSfhResults([]);
      setSfhQuery("");
    } catch (err) {
      setSfhMessage(err?.response?.data?.message || "Could not fill from Sanskrit From Home.");
    } finally {
      setSfhFilling(0);
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [p, s] = await Promise.all([
        axios.get("/api/ondemand/admin/products", auth()),
        axios.get("/api/ondemand/admin/settings", auth())
      ]);
      setProducts(Array.isArray(p.data?.products) ? p.data.products : []);
      setSettings(s.data?.settings || null);
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load OnDemand products.");
    } finally {
      setLoading(false);
    }
  }, [auth]);

  useEffect(() => {
    load();
  }, [load]);

  const categories = useMemo(() => [...new Set(products.map((p) => p.category).filter(Boolean))].sort(), [products]);
  const genres = useMemo(() => [...new Set(products.map((p) => p.genre).filter(Boolean))].sort(), [products]);
  const filtered = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return products.filter((p) => {
      if (filterCategory && p.category !== filterCategory) return false;
      if (filterShown === "shown" && !p.active) return false;
      if (filterShown === "hidden" && p.active) return false;
      if (!words.length) return true;
      const text = [p.name, p.slug, p.category, p.teacherName, p.level, p.genre].filter(Boolean).join(" ").toLowerCase();
      return words.every((w) => text.includes(w));
    });
  }, [products, query, filterCategory, filterShown]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / ADMIN_PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageRows = filtered.slice((currentPage - 1) * ADMIN_PAGE_SIZE, currentPage * ADMIN_PAGE_SIZE);
  const filtering = Boolean(query.trim() || filterCategory || filterShown);
  const deviceLabel = (key) => devices.find((d) => d.key === key)?.label || key;
  const field = (key) => (e) => setForm((prev) => ({ ...prev, [key]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const toggleDevice = (key) =>
    setForm((prev) => ({
      ...prev,
      allowedDevices: prev.allowedDevices.includes(key) ? prev.allowedDevices.filter((k) => k !== key) : [...prev.allowedDevices, key]
    }));

  const gallery = form ? splitLines(form.imagesText) : [];
  // Things worth fixing before saving, each with the step that fixes it
  const reviewNotes = !form
    ? []
    : [
        !form.name.trim() && { text: "Add the product name", step: 0 },
        form.price === "" && { text: "Add the price", step: 1 },
        !form.image.trim() && { text: "Add a main picture", step: 2 },
        form.printableAvailable && !form.printFile?.pages && { text: form._id ? "Upload the book PDF for the printer" : "Save, then upload the book PDF for the printer", step: 3 }
      ].filter(Boolean);

  const upload = async (event, target) => {
    const files = Array.from(event.target.files || []).filter((f) => String(f.type).startsWith("image/"));
    event.target.value = "";
    if (!files.length) {
      setError("Please choose image files.");
      return;
    }
    setUploading(target);
    setError("");
    try {
      if (target === "primary") {
        const url = await uploadImageDataUrl(await optimizeImage(files[0]), { kind: "product", token });
        setForm((prev) => ({ ...prev, image: url }));
      } else {
        const room = MAX_GALLERY - gallery.length;
        const urls = [];
        for (const file of files.slice(0, Math.max(0, room))) {
          urls.push(await uploadImageDataUrl(await optimizeImage(file), { kind: "product", token }));
        }
        setForm((prev) => ({ ...prev, imagesText: [...splitLines(prev.imagesText), ...urls].slice(0, MAX_GALLERY).join("\n") }));
        if (files.length > room) setError(`Only ${MAX_GALLERY} gallery pictures are kept.`);
      }
    } catch (err) {
      setError(err?.message || "Could not upload the image.");
    } finally {
      setUploading("");
    }
  };

  const removeGalleryImage = (url) =>
    setForm((prev) => ({ ...prev, imagesText: splitLines(prev.imagesText).filter((u) => u !== url).join("\n") }));

  const save = async (event) => {
    event.preventDefault();
    // Required fields may be on another step, where the browser can't point at them
    if (!form.name.trim()) {
      setStep(0);
      setError("Please enter the product name (step 1).");
      return;
    }
    if (form.price === "" || !(Number(form.price) >= 0)) {
      setStep(1);
      setError("Please enter the price (step 2).");
      return;
    }
    setSaving(true);
    setError("");
    setSuccess("");
    const body = {
      name: form.name,
      category: form.category,
      teacherName: form.teacherName,
      level: form.level,
      genre: form.genre,
      price: Number(form.price),
      mrp: Number(form.mrp) || 0,
      sizeGb: (Number(form.sizeValue) || 0) / (form.sizeUnit === "MB" ? 1024 : 1),
      sortOrder: Number(form.sortOrder) || 0,
      image: form.image.trim(),
      images: splitLines(form.imagesText),
      description: form.description,
      aboutPoints: splitLines(form.aboutText),
      trailerUrl: form.trailerUrl.trim(),
      allowedDevices: form.allowedDevices,
      sku: form.sku.trim(),
      salePrice: Number(form.salePrice) || 0,
      saleStart: form.saleStart || "",
      saleEnd: form.saleEnd || "",
      deviceSizes: Object.entries(form.deviceSizes || {})
        .map(([device, v]) => ({ device, sizeGb: formToGb(v) }))
        .filter((d) => d.sizeGb > 0),
      printableAvailable: form.printableAvailable,
      printablePrices: { softbind: Number(form.softbind) || 0, hardbind: Number(form.hardbind) || 0 },
      printWeightGrams: Math.round(Number(form.printWeight) || 0),
      active: form.active
    };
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
      setFormStart("");
    } catch (err) {
      setError(err?.response?.data?.message || "Could not save the product.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (product) => {
    const ok = await confirm({ title: "Remove product?", message: `"${product.name}" goes to the Recycle Bin and is no longer offered in OnDemand. Past orders keep it, and you can restore it from the Recycle Bin.`, confirmText: "Remove", tone: "danger" });
    if (!ok) return;
    try {
      await axios.delete(`/api/ondemand/admin/products/${product._id}`, auth());
      setProducts((prev) => prev.filter((p) => p._id !== product._id));
      setSuccess(`"${product.name}" moved to the Recycle Bin. You can restore it from there.`);
    } catch (err) {
      setError(err?.response?.data?.message || "Could not remove the product.");
    }
  };

  // Unsaved changes: the form differs from how it was opened
  const dirty = Boolean(form) && JSON.stringify(form) !== formStart;

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    // Links inside the app (sidebar, top bar) don't reload the page: ask before following them
    const onLink = (e) => {
      const a = e.target.closest?.("a[href]");
      if (!a || a.target === "_blank" || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      e.preventDefault();
      e.stopPropagation();
      confirm({
        title: "Discard your changes?",
        message: "You changed this product but didn't save it.",
        confirmText: "Discard changes",
        cancelText: "Keep editing",
        tone: "danger"
      }).then((ok) => ok && navigate(url.pathname + url.search + url.hash));
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", onLink, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", onLink, true);
    };
  }, [dirty, confirm, navigate]);

  const leaveForm = async () => {
    if (!dirty) return true;
    return confirm({
      title: "Discard your changes?",
      message: `You changed "${form?.name || "this product"}" but didn't save it.`,
      confirmText: "Discard changes",
      cancelText: "Keep editing",
      tone: "danger"
    });
  };

  const openForm = async (value) => {
    if (!(await leaveForm())) return;
    setForm(value);
    setStep(0);
    setFormStart(JSON.stringify(value));
    setSuccess("");
    setError("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const closeForm = async () => {
    if (!(await leaveForm())) return;
    setForm(null);
    setFormStart("");
  };

  const toggleShown = async (product) => {
    setToggling(product._id);
    setError("");
    try {
      const { data } = await axios.patch(`/api/ondemand/admin/products/${product._id}/active`, { active: !product.active }, auth());
      setProducts((prev) => prev.map((p) => (p._id === product._id ? { ...p, active: data.product.active } : p)));
      setSuccess(`"${product.name}" is now ${data.product.active ? "shown to customers" : "hidden from customers"}.`);
    } catch (err) {
      setError(err?.response?.data?.message || "Could not change the product.");
    } finally {
      setToggling("");
    }
  };

  return (
    <div className="admin-layout">
      <AdminSidebar />
      <div className="admin-main">
        <div className="admin-header">
          <div>
            <h1><BookOpen size={24} className="ui-inline-icon" aria-hidden="true" />OnDemand Products</h1>
            <p className="admin-header-subtitle">Products customers can load on an OnDemand device. Separate from the store's products.</p>
          </div>
          {!form && (
            <button type="button" className="aod-btn aod-btn-primary" onClick={() => openForm({ ...EMPTY })}>
              <Plus size={16} aria-hidden="true" />Add product
            </button>
          )}
        </div>

        {error && <p className="aod-error" role="alert">{error}</p>}
        {success && <p className="aod-success" role="status">{success}</p>}

        {form && (
          <form className="aod-panel aod-course-form" onSubmit={save}>
            <h2>{form._id ? `Edit "${form.name}"` : "New product"}</h2>

            <ol className="aod-steps" aria-label="Form steps">
              {STEPS.map((st, i) => (
                <li key={st.title}>
                  <button
                    type="button"
                    className={i === step ? "aod-step aod-step-current" : i < step ? "aod-step aod-step-done" : "aod-step"}
                    aria-current={i === step ? "step" : undefined}
                    onClick={() => setStep(i)}
                  >
                    <span className="aod-step-no" aria-hidden="true">{i < step ? <Check size={14} strokeWidth={3} /> : i + 1}</span>
                    <span className="aod-step-text">
                      <span className="aod-step-title">{st.title}</span>
                      <span className="aod-step-hint">{st.hint}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
            <p className="aod-step-intro"><strong>Step {step + 1} of {STEPS.length}:</strong> {STEPS[step].intro}</p>

            {step === 0 && (
            <fieldset className="aod-section aod-sfh-fill">
              <legend>Fill from Sanskrit From Home (optional)</legend>
              <p className="aod-muted">Type the Sanskrit From Home course ID, paste the course link, or search by name. The name, description, teacher, level, genre, about points and picture are filled in for you to check.</p>
              <label className="aod-field aod-span-all">
                Course ID, link or name
                <input
                  value={sfhQuery}
                  onChange={(e) => setSfhQuery(e.target.value)}
                  placeholder="e.g. 27605"
                  maxLength={300}
                  aria-describedby="aod-sfh-status"
                />
              </label>
              {sfhSearching && <p className="aod-muted" role="status">Searching...</p>}
              {sfhResults.length > 0 && (
                <ul className="aod-sfh-results">
                  {sfhResults.map((c) => (
                    <li key={c.bundleId}>
                      {c.imageUrl ? <img src={c.imageUrl} alt="" loading="lazy" /> : <span className="aod-sfh-noimg" aria-hidden="true" />}
                      <span className="aod-sfh-text">
                        <strong>{c.name}</strong>
                        <span className="aod-muted">
                          {[`ID ${c.bundleId}`, c.teacherName, c.status].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      <button type="button" className="aod-btn" disabled={Boolean(sfhFilling)} onClick={() => fillFromSfh(c)}>
                        {sfhFilling === c.bundleId ? "Filling..." : "Fill the form"}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {sfhMessage && <p className="aod-muted" id="aod-sfh-status" role="status">{sfhMessage}</p>}
            </fieldset>
            )}

            {step === 0 && (
            <fieldset className="aod-section">
              <legend>Basic details</legend>
              <div className="aod-form-grid">
                <label className="aod-field aod-span-all">Product name *<input value={form.name} onChange={field("name")} required maxLength={200} /></label>
                <label className="aod-field">Category
                  <input value={form.category} onChange={field("category")} maxLength={80} list="aod-categories" placeholder="e.g. Chanting" />
                  <datalist id="aod-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
                </label>
                <label className="aod-field">Teacher<input value={form.teacherName} onChange={field("teacherName")} maxLength={120} /></label>
                <label className="aod-field">Level
                  <select value={form.level} onChange={field("level")}>
                    {LEVELS.map((l) => <option key={l} value={l}>{l || "Not set"}</option>)}
                  </select>
                </label>
                <label className="aod-field">Genre
                  <input value={form.genre || ""} onChange={field("genre")} maxLength={60} list="aod-genres" placeholder="e.g. Stotra, Vyakarana, Kavya" />
                  <datalist id="aod-genres">{genres.map((g) => <option key={g} value={g} />)}</datalist>
                </label>
                <label className="aod-field">Sort order<input type="number" value={form.sortOrder} onChange={field("sortOrder")} /><span className="aod-field-hint">Lower numbers show first. Leave 0 if unsure.</span></label>
              </div>
            </fieldset>
            )}

            {step === 1 && (
            <fieldset className="aod-section">
              <legend>Price and size</legend>
              <div className="aod-form-grid">
                <label className="aod-field">Price (₹, incl. GST) *<input type="number" min="0" step="0.01" value={form.price} onChange={field("price")} required /></label>
                <label className="aod-field">M.R.P. (₹, optional)<input type="number" min="0" step="0.01" value={form.mrp} onChange={field("mrp")} placeholder="Shown crossed out" /></label>
                <label className="aod-field">Sale price (₹, optional)
                  <input type="number" min="0" step="0.01" value={form.salePrice} onChange={field("salePrice")} placeholder="Lower than the price" />
                  <span className="aod-field-hint">Customers pay this between the dates below. Empty: no sale.</span>
                </label>
                <label className="aod-field">Sale starts<input type="date" value={form.saleStart} onChange={field("saleStart")} /><span className="aod-field-hint">Empty: starts now</span></label>
                <label className="aod-field">Sale ends<input type="date" value={form.saleEnd} onChange={field("saleEnd")} /><span className="aod-field-hint">Ends at the end of this day. Empty: no end date</span></label>
                <label className="aod-field">SKU (product code, optional)<input value={form.sku} onChange={field("sku")} maxLength={40} placeholder="e.g. OD-GITA-01" /></label>
                <div className="aod-field">
                  <label htmlFor="aod-size">Size (any device)</label>
                  <div className="aod-size-input">
                    <input id="aod-size" type="number" min="0" step={form.sizeUnit === "MB" ? "1" : "0.01"} value={form.sizeValue} onChange={field("sizeValue")} placeholder="Device default" />
                    <select value={form.sizeUnit} onChange={field("sizeUnit")} aria-label="Size unit">
                      <option value="MB">MB</option>
                      <option value="GB">GB</option>
                    </select>
                  </div>
                  <span className="aod-field-hint">How much space it takes on a device. Leave empty if unsure.</span>
                </div>
              </div>
            </fieldset>
            )}

            {step === 2 && (
            <fieldset className="aod-section">
              <legend>Pictures and trailer</legend>
              <div className="aod-form-grid">
                <div className="aod-field aod-span-all">
                  Main picture
                  <div className="aod-upload-row">
                    <input value={form.image} onChange={field("image")} placeholder="https:// link, or upload" maxLength={600} />
                    <label className="aod-btn aod-upload-btn">
                      <ImagePlus size={16} aria-hidden="true" />{uploading === "primary" ? "Uploading…" : "Upload"}
                      <input type="file" accept="image/*" onChange={(e) => upload(e, "primary")} disabled={Boolean(uploading)} hidden />
                    </label>
                  </div>
                  {form.image ? <img className="aod-preview-main" src={form.image} alt="" /> : null}
                </div>
                <div className="aod-field aod-span-all">
                  More pictures (up to {MAX_GALLERY}, one link per line)
                  <div className="aod-upload-row">
                    <textarea rows={3} value={form.imagesText} onChange={field("imagesText")} placeholder="https://…" />
                    <label className="aod-btn aod-upload-btn">
                      <ImagePlus size={16} aria-hidden="true" />{uploading === "gallery" ? "Uploading…" : "Upload"}
                      <input type="file" accept="image/*" multiple onChange={(e) => upload(e, "gallery")} disabled={Boolean(uploading) || gallery.length >= MAX_GALLERY} hidden />
                    </label>
                  </div>
                  {gallery.length ? (
                    <div className="aod-gallery">
                      {gallery.map((url) => (
                        <span key={url} className="aod-gallery-item">
                          <img src={url} alt="" />
                          <button type="button" aria-label="Remove picture" onClick={() => removeGalleryImage(url)}><X size={12} /></button>
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
                <label className="aod-field aod-span-all">Trailer video link (YouTube, Vimeo or .mp4)<input value={form.trailerUrl} onChange={field("trailerUrl")} placeholder="https://www.youtube.com/watch?v=…" maxLength={600} /></label>
              </div>
            </fieldset>
            )}

            {step === 2 && (
            <fieldset className="aod-section">
              <legend>Description</legend>
              <div className="aod-form-grid">
                <label className="aod-field aod-span-all">Description<textarea rows={4} value={form.description} onChange={field("description")} maxLength={4000} /></label>
                <label className="aod-field aod-span-all">About this product (one point per line)<textarea rows={4} value={form.aboutText} onChange={field("aboutText")} placeholder={"108 lessons with audio and text\nRecorded by Vyoma teachers"} /></label>
              </div>
            </fieldset>
            )}

            {step === 3 && (
            <fieldset className="aod-section">
              <legend>Devices and printed book</legend>
              <p className="aod-muted">Devices it can go on (none ticked: all devices), and its size on each where it differs, e.g. audio is smaller than video. An empty size uses "Size (any device)" above.</p>
              <div className="aod-device-sizes">
                {devices.map((d) => {
                  const v = form.deviceSizes?.[d.key] || { value: "", unit: "GB" };
                  const setSize = (patch) => setForm((prev) => ({ ...prev, deviceSizes: { ...prev.deviceSizes, [d.key]: { ...v, ...patch } } }));
                  return (
                    <div key={d.key} className="aod-device-size-row">
                      <label className="aod-check"><input type="checkbox" checked={form.allowedDevices.includes(d.key)} onChange={() => toggleDevice(d.key)} />{d.label}</label>
                      <div className="aod-size-input">
                        <input type="number" min="0" step={v.unit === "MB" ? "1" : "0.01"} value={v.value} onChange={(e) => setSize({ value: e.target.value })} placeholder="Same as above" aria-label={`Size on ${d.label}`} />
                        <select value={v.unit} onChange={(e) => setSize({ unit: e.target.value })} aria-label={`Size unit for ${d.label}`}>
                          <option value="MB">MB</option>
                          <option value="GB">GB</option>
                        </select>
                      </div>
                    </div>
                  );
                })}
              </div>
              <label className="aod-check"><input type="checkbox" checked={form.printableAvailable} onChange={field("printableAvailable")} />Printed book available</label>
              {form.printableAvailable ? (
                <div className="aod-form-grid">
                  <label className="aod-field">Softbound price (₹)<input type="number" min="0" step="0.01" value={form.softbind} onChange={field("softbind")} placeholder={`Default ${formatRupees(settings?.printable?.softbind)}`} /></label>
                  <label className="aod-field">Hardbound price (₹)<input type="number" min="0" step="0.01" value={form.hardbind} onChange={field("hardbind")} placeholder={`Default ${formatRupees(settings?.printable?.hardbind)}`} /></label>
                  <label className="aod-field">Book weight (g)
                    <input type="number" min="0" step="1" value={form.printWeight} onChange={field("printWeight")} placeholder={`Default ${Number(settings?.printable?.weightGrams) || 0} g`} />
                    <span className="aod-field-hint">One printed copy, used for the delivery charge. Leave empty to use the default.</span>
                  </label>
                </div>
              ) : null}
              {form.printableAvailable ? (
                <PrintFileField
                  productId={form._id}
                  printFile={form.printFile}
                  auth={auth}
                  onChange={(printFile) => {
                    setForm((prev) => ({ ...prev, printFile }));
                    // Saved on the server already, so it isn't an unsaved change
                    setFormStart((prev) => (prev ? JSON.stringify({ ...JSON.parse(prev), printFile }) : prev));
                    setProducts((prev) => prev.map((p) => (p._id === form._id ? { ...p, printFile } : p)));
                  }}
                />
              ) : null}
            </fieldset>
            )}

            {step === 4 && (
              <fieldset className="aod-section">
                <legend>Review</legend>
                <dl className="aod-review">
                  <dt>Name</dt><dd>{form.name || <span className="aod-error-inline">Missing</span>}</dd>
                  <dt>Teacher</dt><dd>{form.teacherName || "Not set"}</dd>
                  <dt>Category</dt><dd>{form.category || "Not set"}</dd>
                  <dt>Price</dt><dd>{form.price !== "" ? formatRupees(Number(form.price)) : <span className="aod-error-inline">Missing</span>}{Number(form.mrp) > 0 ? ` (M.R.P. ${formatRupees(Number(form.mrp))})` : ""}</dd>
                  <dt>Size</dt><dd>{Number(form.sizeValue) > 0 ? `${form.sizeValue} ${form.sizeUnit}` : "Device default"}</dd>
                  <dt>Pictures</dt><dd>{form.image ? `Main picture${gallery.length ? ` + ${gallery.length} more` : ""}` : "No main picture"}</dd>
                  <dt>Devices</dt><dd>{form.allowedDevices.length ? form.allowedDevices.map(deviceLabel).join(", ") : "All devices"}</dd>
                  <dt>Printed book</dt><dd>{form.printableAvailable ? (form.printFile?.pages ? `Yes, PDF uploaded (${form.printFile.pages} pages)` : "Yes, but no PDF yet") : "No"}</dd>
                </dl>
                {reviewNotes.length ? (
                  <div className="aod-review-notes" role="status">
                    <strong>Before customers can buy it</strong>
                    <ul>{reviewNotes.map((n) => <li key={n.text}><button type="button" className="aod-link-btn" onClick={() => setStep(n.step)}>{n.text}</button></li>)}</ul>
                  </div>
                ) : null}
                <label className="aod-check"><input type="checkbox" checked={form.active} onChange={field("active")} />Show in OnDemand (customers can see and buy it)</label>
              </fieldset>
            )}

            <div className="aod-row-actions aod-step-actions">
              {step > 0 ? (
                <button type="button" className="aod-btn" onClick={() => setStep((n) => n - 1)}><ChevronLeft size={16} aria-hidden="true" />Back</button>
              ) : null}
              {step < STEPS.length - 1 ? (
                <>
                  <button type="button" className="aod-btn aod-btn-primary" onClick={() => setStep((n) => n + 1)}>Next: {STEPS[step + 1].title}<ChevronRight size={16} aria-hidden="true" /></button>
                  <button type="submit" className="aod-btn" disabled={saving || Boolean(uploading)}>{saving ? "Saving…" : "Save now"}</button>
                </>
              ) : (
                <button type="submit" className="aod-btn aod-btn-primary" disabled={saving || Boolean(uploading)}>{saving ? "Saving…" : "Save product"}</button>
              )}
              <button type="button" className="aod-btn" onClick={closeForm}>Cancel</button>
              {dirty ? <span className="aod-muted aod-unsaved" role="status">Unsaved changes</span> : null}
            </div>
          </form>
        )}

        {!form && settings ? (
          <OnDemandBulkImport products={products} devices={devices} auth={auth} onDone={load} />
        ) : null}

        {!loading && products.length > 0 && (
          <div className="aod-toolbar aod-products-toolbar">
            <label className="aod-grow">Search
              <input type="search" value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} placeholder="Name, teacher, category or slug" />
            </label>
            {categories.length > 1 && (
              <label>Category
                <select value={filterCategory} onChange={(e) => { setFilterCategory(e.target.value); setPage(1); }}>
                  <option value="">All categories</option>
                  {categories.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
            )}
            <label>Shown
              <select value={filterShown} onChange={(e) => { setFilterShown(e.target.value); setPage(1); }}>
                <option value="">All</option>
                <option value="shown">Shown only</option>
                <option value="hidden">Hidden only</option>
              </select>
            </label>
            <span className="aod-muted aod-products-count">
              {filtering ? `${filtered.length} of ${products.length} products` : `${products.length} products`}
            </span>
          </div>
        )}

        <div className="aod-table-wrap">
          <table className="aod-table">
            <thead>
              <tr><th /><th>Product</th><th className="num">Price</th><th className="num">Size</th><th>Devices</th><th>Printed book</th><th>Shown</th><th /></tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} className="aod-muted">Loading…</td></tr>
              ) : products.length === 0 ? (
                <tr><td colSpan={8} className="aod-muted">No products yet. Add the first one.</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={8} className="aod-muted">No products match these filters.</td></tr>
              ) : (
                pageRows.map((p) => (
                  <tr key={p._id}>
                    <td>{p.image ? <img className="aod-thumb" src={p.image} alt="" loading="lazy" /> : null}</td>
                    <td>
                      <strong>{p.name}</strong>
                      <div className="aod-muted">{[p.sku, p.category, p.teacherName, p.level].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td className="num">
                      {formatRupees(p.price)}
                      {Number(p.mrp) > Number(p.price) ? <div className="aod-muted"><s>{formatRupees(p.mrp)}</s></div> : null}
                      {Number(p.salePrice) > 0 ? <div className="aod-sale-tag">Sale {formatRupees(p.salePrice)}{p.saleEnd ? ` until ${new Date(p.saleEnd).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : ""}</div> : null}
                    </td>
                    <td className="num">{p.deviceSizes?.length ? (
                      p.deviceSizes.map((d) => <div key={d.device}>{deviceLabel(d.device)}: {formatSize(d.sizeGb)}</div>)
                    ) : null}
                    {p.sizeGb > 0 ? <div>{p.deviceSizes?.length ? "Others: " : ""}{formatSize(p.sizeGb)}</div> : !p.deviceSizes?.length ? <span className="aod-muted">Default</span> : null}</td>
                    <td>{p.allowedDevices?.length ? p.allowedDevices.map(deviceLabel).join(", ") : <span className="aod-muted">All</span>}</td>
                    <td>{p.printableAvailable ? "Yes" : "No"}</td>
                    <td>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={Boolean(p.active)}
                        aria-label={`${p.active ? "Hide" : "Show"} ${p.name}`}
                        title={p.active ? "Click to hide from customers" : "Click to show to customers"}
                        className={`aod-shown-toggle${p.active ? " is-on" : ""}`}
                        disabled={toggling === p._id}
                        onClick={() => toggleShown(p)}
                      >
                        <span className="aod-shown-knob" aria-hidden="true" />
                        {p.active ? "Shown" : "Hidden"}
                      </button>
                    </td>
                    <td className="num">
                      <button type="button" className="aod-icon-btn" aria-label={`Edit ${p.name}`} onClick={() => openForm(toForm(p))}><Pencil size={16} /></button>
                      <button type="button" className="aod-icon-btn" aria-label={`Remove ${p.name}`} onClick={() => remove(p)}><Trash2 size={16} /></button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <nav className="aod-pager" aria-label="Pages">
            <button type="button" className="aod-btn" disabled={currentPage <= 1} onClick={() => { setPage(currentPage - 1); window.scrollTo({ top: 0 }); }}><ChevronLeft size={16} aria-hidden="true" />Previous</button>
            <span>Page {currentPage} of {totalPages}</span>
            <button type="button" className="aod-btn" disabled={currentPage >= totalPages} onClick={() => { setPage(currentPage + 1); window.scrollTo({ top: 0 }); }}>Next<ChevronRight size={16} aria-hidden="true" /></button>
          </nav>
        )}
      </div>
    </div>
  );
}

export default AdminOnDemandProducts;
