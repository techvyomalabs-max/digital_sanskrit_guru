import { Link } from "react-router-dom";
import { Trash2, ShoppingCart, ArrowLeft, ExternalLink, Heart } from "lucide-react";
import { useWishlist } from "../hooks/useWishlist";
import { useDeliveryLocation } from "../hooks/useDeliveryLocation";
import { useCart } from "../hooks/useCart";
import { useToast } from "../hooks/useToast";
import { formatCurrencyExact, formatResolvedPrice } from "../utils/currency";
import { getProductPriceDetails } from "../utils/productPricing";
import { isKindleProduct } from "../utils/kindle";
import { isOptionsParent } from "../utils/productOptions";
import LoadingSpinner from "../components/common/LoadingSpinner";
import "./Wishlist.css";
import { productPath } from "../utils/productLink";
import { useOnDemandWishlist } from "../utils/onDemandWishlist";
import { onDemandProductPath } from "../utils/onDemand";
import { getShownMrp } from "../utils/productMrp";

function Wishlist() {
  const { wishlist, isLoadingWishlist, removeFromWishlist } = useWishlist();
  const { selectedAddress } = useDeliveryLocation();
  const { addToCart } = useCart();
  const { showToast } = useToast();
  // OnDemand products are kept in their own list; shown here in their own section
  const onDemand = useOnDemandWishlist();
  const onDemandItems = onDemand.products;
  const totalCount = wishlist.length + onDemandItems.length;
  const removeOnDemand = async (product) => {
    try {
      await onDemand.toggle(product);
      showToast("Removed from wishlist");
    } catch {
      showToast("Couldn't update your wishlist. Please try again.", "error");
    }
  };

  const handleRemove = (productId) => {
    removeFromWishlist(productId);
    showToast("Removed from wishlist");
  };

  const handleAddToCart = async (product) => {
    try {
      await addToCart(product, 1);
      // useCart already displays the toast notification
    } catch (err) {
      showToast(err?.message || "Failed to add to cart", "error");
    }
  };

  return (
    <div className="wishlist-page">
      <section className="wishlist-shell">
        <div className="wishlist-header-row">
          <div className="wishlist-title-area">
            <h1>My Wishlist</h1>
            <p>
              {isLoadingWishlist
                ? "Loading your wishlist..."
                : `You have ${totalCount} item${totalCount !== 1 ? "s" : ""} saved in your wishlist.`}
            </p>
          </div>
          <Link to="/collection" className="wishlist-back-link">
            <ArrowLeft size={16} /> Continue Shopping
          </Link>
        </div>

        {isLoadingWishlist ? (
          <LoadingSpinner text="Loading saved items..." minHeight="260px" />
        ) : totalCount > 0 ? (
          <>
          {wishlist.length > 0 ? (
          <div className="wishlist-list-container">
            {/* Header row (Desktop only) */}
            <div className="wishlist-list-header">
              <div className="col-product">Product</div>
              <div className="col-price">Price</div>
              <div className="col-stock">Stock Status</div>
              <div className="col-actions"></div>
            </div>

            {/* List items */}
            <div className="wishlist-list-items">
              {wishlist.map((product) => {
                const pricing = getProductPriceDetails(product, selectedAddress?.country);
                const displayPrice = Number(pricing.price || 0);
                const displayCurrency = pricing.currency || "INR";
                const isBundle =
                  String(product?.productType || "single") === "bundle" ||
                  (Array.isArray(product?.bundleItems) && product.bundleItems.length > 0);
                const isOutOfStock = product?.isDigital !== true && product?.stock !== undefined && Number(product.stock) <= 0;

                // Original/list price calculation matching ProductCard
                const festiveDiscountPercent = Math.min(95, Math.max(0, Number(product?.festiveDiscountPercent || 0)));
                const hasActiveMarketSale = pricing.priceType === "international-market-sale" && Number(pricing.marketRegularPrice || 0) > displayPrice;
                const festiveOriginalPrice = product?.festiveOffer === true && festiveDiscountPercent > 0
                  ? Math.round(displayPrice / (1 - festiveDiscountPercent / 100))
                  : displayPrice;
                // Crossed-out price only when there is a real one (no made-up price x 1.1)
                const shownMrp = getShownMrp(product, pricing, displayPrice);
                const listPrice = shownMrp
                  ? shownMrp
                  : hasActiveMarketSale
                  ? Number(pricing.marketRegularPrice)
                  : festiveOriginalPrice > displayPrice
                    ? festiveOriginalPrice
                    : displayPrice;

                return (
                  <div key={product._id} className="wishlist-item-row">
                    {/* Column 1: Image & Details */}
                    <div className="wishlist-item-cell col-product">
                      <div className="wishlist-item-product-info">
                        <Link to={productPath(product)} className="wishlist-item-image-wrap">
                          <img
                            src={product.image || "https://picsum.photos/120"}
                            alt={product.name}
                            loading="lazy"
                            decoding="async"
                          />
                        </Link>
                        <div className="wishlist-item-details">
                          <span className="wishlist-item-category">
                            {product?.category || "Sanskrit Item"}
                          </span>
                          <Link to={productPath(product)} className="wishlist-item-title">
                            {product.name}
                          </Link>
                          {isBundle && <span className="wishlist-bundle-badge">Bundle</span>}
                        </div>
                      </div>
                    </div>

                    {/* Column 2: Price */}
                    <div className="wishlist-item-cell col-price" data-label="Price">
                      <div className="wishlist-price-wrap">
                        <span className="wishlist-current-price">
                          {formatResolvedPrice(pricing)}
                        </span>
                        {listPrice > displayPrice && (
                          <span className="wishlist-original-price">
                            {formatCurrencyExact(listPrice, displayCurrency)}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Column 3: Stock Status */}
                    <div className="wishlist-item-cell col-stock" data-label="Stock">
                      <span className={`wishlist-stock-badge ${isOutOfStock ? "out-of-stock" : "in-stock"}`}>
                        {product?.isDigital === true
                          ? (product.externalAccessManual === true
                              ? "Access within 24–48 hours"
                              : isKindleProduct(product)
                              ? "Sold on Amazon Kindle"
                              : "Instant digital access")
                          : isOutOfStock
                          ? "Out of Stock"
                          : "In Stock"}
                      </span>
                    </div>

                    {/* Column 4: Action Buttons */}
                    <div className="wishlist-item-cell col-actions" data-label="">
                      <div className="wishlist-action-buttons">
                        {isOptionsParent(product) ? (
                          <Link
                            to={productPath(product)}
                            className="wishlist-add-to-cart-btn"
                          >
                            Choose format
                          </Link>
                        ) : isKindleProduct(product) ? (
                          <a
                            href={product.kindleLink || "https://www.amazon.in/s?k=kindle+digital+sanskrit+guru"}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="wishlist-add-to-cart-btn wishlist-kindle-btn"
                            aria-label="Buy on Amazon"
                          >
                            Buy on Amazon <ExternalLink size={14} className="ui-inline-icon-end" aria-hidden="true" />
                          </a>
                        ) : (
                          <button
                            type="button"
                            className="wishlist-add-to-cart-btn"
                            disabled={isOutOfStock}
                            onClick={() => handleAddToCart(product)}
                            aria-label="Add to cart"
                          >
                            <ShoppingCart size={16} /> Add to Cart
                          </button>
                        )}
                        <button
                          type="button"
                          className="wishlist-remove-btn"
                          onClick={() => handleRemove(product._id)}
                          aria-label="Remove from wishlist"
                          title="Remove item"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          ) : null}

          {onDemandItems.length > 0 ? (
            <div className="wishlist-list-container od-wishlist">
              <div className="wishlist-list-header">
                <div className="col-product">OnDemand</div>
                <div className="col-price">Price</div>
                <div className="col-stock">Delivery</div>
                <div className="col-actions"></div>
              </div>
              <div className="wishlist-list-items">
                {onDemandItems.map((product) => {
                  const mrp = Number(product.mrp) > Number(product.price) ? Number(product.mrp) : 0;
                  return (
                    <div key={product._id} className="wishlist-item-row">
                      <div className="wishlist-item-cell col-product">
                        <div className="wishlist-item-product-info">
                          <Link to={onDemandProductPath(product)} className="wishlist-item-image-wrap">
                            <img src={product.image || "/no-image.webp"} alt={product.name} loading="lazy" decoding="async" />
                          </Link>
                          <div className="wishlist-item-details">
                            <span className="wishlist-item-category">{product.category || "OnDemand"}</span>
                            <Link to={onDemandProductPath(product)} className="wishlist-item-title">{product.name}</Link>
                            <span className="wishlist-bundle-badge">OnDemand</span>
                          </div>
                        </div>
                      </div>
                      <div className="wishlist-item-cell col-price" data-label="Price">
                        <div className="wishlist-price-wrap">
                          <span className="wishlist-current-price">{formatCurrencyExact(product.price, "INR")}</span>
                          {mrp ? <span className="wishlist-original-price">{formatCurrencyExact(mrp, "INR")}</span> : null}
                        </div>
                      </div>
                      <div className="wishlist-item-cell col-stock" data-label="Delivery">
                        <span className="wishlist-stock-badge in-stock">On a device or as a printed book</span>
                      </div>
                      <div className="wishlist-item-cell col-actions" data-label="">
                        <div className="wishlist-action-buttons">
                          <Link to={onDemandProductPath(product)} className="wishlist-add-to-cart-btn">
                            Choose device
                          </Link>
                          <button type="button" className="wishlist-remove-btn" onClick={() => removeOnDemand(product)} aria-label="Remove from wishlist" title="Remove item">
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
          </>
        ) : (
          <div className="wishlist-empty-state">
            <div className="wishlist-empty-icon"><Heart size={44} aria-hidden="true" /></div>
            <h2>Your wishlist is empty</h2>
            <p>Save products from the catalog to compare and buy them later.</p>
            <Link to="/collection" className="wishlist-shop-btn">
              Explore Store
            </Link>
          </div>
        )}
      </section>
    </div>
  );
}

export default Wishlist;
