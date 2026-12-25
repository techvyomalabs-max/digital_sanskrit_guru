import "../../pages/OnDemand.css";

// Store / OnDemand tabs on the Cart page, like the Sales Dashboard's. Shown only when the
// customer has OnDemand bundles; each tab has its own items and its own checkout.
function CartSourceTabs({ tab, onChange, storeCount, onDemandCount }) {
  const tabs = [
    { id: "store", label: "Store", count: storeCount },
    { id: "ondemand", label: "OnDemand", count: onDemandCount }
  ];
  return (
    <div className="od-cart-tabs" role="tablist" aria-label="Cart">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          id={`cart-tab-${t.id}`}
          aria-selected={tab === t.id}
          className={`od-cart-tab${tab === t.id ? " is-active" : ""}`}
          onClick={() => onChange(t.id)}
        >
          {t.label}
          <span className="od-cart-tab-count">{t.count}</span>
        </button>
      ))}
    </div>
  );
}

export default CartSourceTabs;
