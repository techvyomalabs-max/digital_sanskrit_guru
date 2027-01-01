const { buildSitemapXml } = require("./seo");
const { isOnDemandEnabled } = require("./onDemandEnabled");

// Read only the link fields. Storefront writes can come from several workers,
// bulk imports and admin tools, so process-local invalidation is insufficient.
async function liveSitemap({ Product, OnDemandProduct, loadSettings }) {
  const products = await Product.find({
    isDeleted: { $ne: true }, hideFromListings: { $ne: true }, optionParent: null
  }).select("_id slug updatedAt").lean();
  const onDemandAvailable = isOnDemandEnabled() && (await loadSettings()).settings.enabled;
  const onDemandProducts = onDemandAvailable
    ? await OnDemandProduct.find({ isDeleted: { $ne: true }, active: true, slug: { $type: "string" } })
      .select("slug updatedAt").lean()
    : [];
  return buildSitemapXml({ products, onDemandProducts, onDemandAvailable });
}

module.exports = { liveSitemap };
