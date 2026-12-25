import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import { Star } from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { OnDemandCard } from "../../pages/OnDemand";
import "../../pages/OnDemand.css";
import "./OnDemandProductExtras.css";
import { relatedOnDemand } from "../../utils/onDemandRelated";

const dateText = (d) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

function Stars({ value, size = 16 }) {
  return (
    <span className="od-stars" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} size={size} fill={n <= Math.round(value) ? "currentColor" : "none"} />
      ))}
    </span>
  );
}

/** Ratings and reviews, then related products, under an OnDemand product page. */
function OnDemandProductExtras({ product, products, printable }) {
  const { token } = useAuth();
  const key = product.slug || product._id;
  const [data, setData] = useState({ rating: product.rating || 0, reviewsCount: product.reviewsCount || 0, reviews: [] });
  const [mine, setMine] = useState({ canReview: false, review: null });
  const [form, setForm] = useState({ rating: 0, comment: "" });
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const related = useMemo(() => relatedOnDemand(product, products), [product, products]);

  useEffect(() => {
    let live = true;
    axios.get(`/api/ondemand/products/${encodeURIComponent(key)}/reviews`)
      .then(({ data: d }) => live && setData(d))
      .catch(() => {});
    return () => { live = false; };
  }, [key]);

  useEffect(() => {
    if (!token) return undefined;
    let live = true;
    axios.get(`/api/ondemand/products/${encodeURIComponent(key)}/my-review`, { headers: { Authorization: `Bearer ${token}` } })
      .then(({ data: d }) => {
        if (!live) return;
        setMine(d);
        if (d.review) setForm({ rating: d.review.rating, comment: d.review.comment });
      })
      .catch(() => {});
    return () => { live = false; };
  }, [key, token]);

  const submit = async (event) => {
    event.preventDefault();
    if (!form.rating) {
      setNote("Choose 1 to 5 stars.");
      return;
    }
    setSaving(true);
    setNote("");
    try {
      const { data: d } = await axios.post(`/api/ondemand/products/${encodeURIComponent(key)}/reviews`, form, { headers: { Authorization: `Bearer ${token}` } });
      setMine({ canReview: true, review: d.review });
      setEditing(false);
      const { data: list } = await axios.get(`/api/ondemand/products/${encodeURIComponent(key)}/reviews`);
      setData(list);
      setNote("Thank you for your review.");
    } catch (err) {
      setNote(err?.response?.data?.message || "Could not save your review. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const showForm = token && mine.canReview && (!mine.review || editing);

  return (
    <>
      <section className="product-details-description od-reviews" id="reviews" aria-labelledby="od-reviews-title">
        <h4 id="od-reviews-title">Ratings &amp; reviews</h4>
        {data.reviewsCount > 0 ? (
          <p className="od-reviews-summary">
            <Stars value={data.rating} size={18} />
            <strong>{Number(data.rating).toFixed(1)} out of 5</strong>
            <span>· {data.reviewsCount} {data.reviewsCount === 1 ? "review" : "reviews"}</span>
          </p>
        ) : (
          <p className="od-reviews-empty">No reviews yet.</p>
        )}

        {showForm ? (
          <form className="od-review-form" onSubmit={submit}>
            <fieldset className="od-review-stars">
              <legend>Your rating</legend>
              {[1, 2, 3, 4, 5].map((n) => (
                <label key={n} className={n <= form.rating ? "is-on" : ""}>
                  <input type="radio" name="od-rating" value={n} checked={form.rating === n} onChange={() => setForm((f) => ({ ...f, rating: n }))} />
                  <Star size={24} fill={n <= form.rating ? "currentColor" : "none"} aria-hidden="true" />
                  <span className="od-sr-only">{n} {n === 1 ? "star" : "stars"}</span>
                </label>
              ))}
            </fieldset>
            <label className="od-review-comment">
              Your review (optional)
              <textarea rows={3} maxLength={1000} value={form.comment} onChange={(e) => setForm((f) => ({ ...f, comment: e.target.value }))} placeholder="What did you like? How is the device and the content?" />
            </label>
            <div className="od-review-actions">
              <button type="submit" className="od-btn od-btn-primary" disabled={saving}>{saving ? "Saving…" : mine.review ? "Update review" : "Post review"}</button>
              {editing ? <button type="button" className="od-btn" onClick={() => setEditing(false)}>Cancel</button> : null}
            </div>
          </form>
        ) : null}
        {token && mine.review && !editing ? (
          <p className="od-review-mine">You rated this {mine.review.rating} {mine.review.rating === 1 ? "star" : "stars"}. <button type="button" className="od-text-btn" onClick={() => setEditing(true)}>Edit your review</button></p>
        ) : null}
        {!token ? <p className="od-review-hint"><Link to={`/login?redirect=${encodeURIComponent(`/ondemand/${key}`)}`}>Log in</Link> to review a product you've bought.</p> : null}
        {token && !mine.canReview ? <p className="od-review-hint">You can review this once you've bought it.</p> : null}
        {note ? <p className="od-review-note" role="status">{note}</p> : null}

        {data.reviews.length ? (
          <ul className="od-review-list">
            {data.reviews.map((r, i) => (
              <li key={i}>
                <p className="od-review-head"><Stars value={r.rating} size={14} /> <strong>{r.name}</strong> <span>{dateText(r.createdAt)}</span></p>
                {r.comment ? <p className="od-review-text">{r.comment}</p> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      {related.length ? (
        <section className="od-related" aria-labelledby="od-related-title">
          <h2 id="od-related-title">You may also like</h2>
          <div className="od-related-grid">
            {related.map((p) => <OnDemandCard key={p._id} product={p} printable={printable} />)}
          </div>
        </section>
      ) : null}
    </>
  );
}

export default OnDemandProductExtras;
