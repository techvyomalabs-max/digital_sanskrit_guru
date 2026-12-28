const MAX_RELATED = 4;

/** "You may also like": same category first, then the same teacher, then the same genre. */
export function relatedOnDemand(product, products, max = MAX_RELATED) {
  const others = (products || []).filter((p) => p._id !== product._id);
  const score = (p) =>
    (product.category && p.category === product.category ? 4 : 0) +
    (product.teacherName && p.teacherName === product.teacherName ? 2 : 0) +
    (product.genre && p.genre === product.genre ? 1 : 0);
  return others
    .map((p) => ({ p, s: score(p) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || (Number(b.p.rating) || 0) - (Number(a.p.rating) || 0))
    .slice(0, max)
    .map((x) => x.p);
}
