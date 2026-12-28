// OnDemand shop helpers: readable product links, the price shown while a sale runs,
// and the review summary. Pure functions plus one link helper that reads the database.
const { slugify, isReservedSlug } = require("./productSlug");

/** True while the sale price applies (a positive price below the regular one, within its dates). */
function saleActive(product, now = new Date()) {
  const sale = Number(product?.salePrice);
  const price = Number(product?.price);
  if (!(sale > 0) || !(sale < price)) return false;
  const start = product?.saleStart ? new Date(product.saleStart) : null;
  const end = product?.saleEnd ? new Date(product.saleEnd) : null;
  if (start && !Number.isNaN(start.getTime()) && now < start) return false;
  if (end && !Number.isNaN(end.getTime()) && now > end) return false;
  return true;
}

/** What a customer pays for the product right now. */
function currentPrice(product, now = new Date()) {
  return saleActive(product, now) ? Number(product.salePrice) : Number(product?.price || 0);
}

/**
 * The product as the shop shows it: price is today's price; during a sale the regular price
 * shows struck through (as the M.R.P. when that's lower) and saleEnd says when it ends.
 */
function forShop(product, now = new Date()) {
  const { salePrice, saleStart, ...rest } = product;
  if (!saleActive(product, now)) {
    const { saleEnd: _end, ...plain } = rest;
    return plain;
  }
  const regular = Number(product.price);
  return {
    ...rest,
    price: Number(salePrice),
    regularPrice: regular,
    mrp: Math.max(Number(product.mrp) || 0, regular),
    onSale: true,
    saleEnd: product.saleEnd || null
  };
}

/** Average rating (one decimal) and count from a product's reviews. */
function reviewSummary(reviews = []) {
  const rated = reviews.filter((r) => Number(r.rating) >= 1);
  if (!rated.length) return { rating: 0, reviewsCount: 0 };
  const avg = rated.reduce((s, r) => s + Number(r.rating), 0) / rated.length;
  return { rating: Math.round(avg * 10) / 10, reviewsCount: rated.length };
}

/** A free link name for a product, from its name ("product" when the name gives none). */
async function uniqueOnDemandSlug(Model, name, selfId = null) {
  let base = slugify(name) || "product";
  if (isReservedSlug(base)) base = `${base}-ondemand`;
  const taken = async (s) => Boolean(await Model.exists({ slug: s, ...(selfId ? { _id: { $ne: selfId } } : {}) }));
  if (!(await taken(base))) return base;
  for (let n = 2; n < 500; n += 1) {
    const candidate = `${base}-${n}`;
    if (!(await taken(candidate))) return candidate;
  }
  return `${base}-${Date.now().toString(36)}`;
}

/** Gives every product without a link name one (older products). */
async function fillMissingSlugs(Model, limit = 200) {
  const missing = await Model.find({ $or: [{ slug: { $exists: false } }, { slug: null }, { slug: "" }] }).select("name").limit(limit).lean();
  for (const p of missing) {
    const slug = await uniqueOnDemandSlug(Model, p.name, p._id);
    await Model.updateOne({ _id: p._id, $or: [{ slug: { $exists: false } }, { slug: null }, { slug: "" }] }, { $set: { slug } });
  }
  return missing.length;
}

module.exports = { saleActive, currentPrice, forShop, reviewSummary, uniqueOnDemandSlug, fillMissingSlugs };
