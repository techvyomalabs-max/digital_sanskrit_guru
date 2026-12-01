// Indian prices for digital products are only for customers in India.
//
// A digital order has no delivery address to check, so the country the customer picks is the
// only thing deciding the price. Before payment, the country of the visitor's internet address
// (IP) is checked: an Indian-priced digital order from outside India is refused, with a message
// asking the customer to choose their own country. After payment, Razorpay says whether the card
// was issued abroad; an Indian-priced digital order paid that way (someone using a VPN, say) is
// flagged for an admin. Both countries are kept on the order as evidence.
//
// Only the visitor's IP is used, never the country headers in the request, because a visitor can
// set those themselves.

const { countryFromIp } = require("./visitorCountry");
const { isDigitalItem } = require("./deliveryPricing");

let regionNames = null;
try {
  regionNames = new Intl.DisplayNames(["en"], { type: "region" });
} catch {
  regionNames = null;
}

/** "US" -> "United States"; unknown codes come back as they are. */
function countryName(code) {
  const value = String(code || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(value) || !regionNames) return value;
  try {
    return regionNames.of(value) || value;
  } catch {
    return value;
  }
}

function isDigitalOnly(items) {
  const list = Array.isArray(items) ? items : [];
  return list.length > 0 && list.every((item) => isDigitalItem(item));
}

/** The two-letter country of the visitor's IP, or "" when it can't be told (local or unknown). */
function ipCountryOf(req) {
  return countryFromIp(req?.ip);
}

/**
 * Before payment. Refuses an Indian-priced digital-only order from an IP outside India.
 * `totals` is what computeOrderTotals returned for the order.
 */
function checkIndianPriceRegion(totals, ipCountry) {
  const code = String(ipCountry || "").trim().toUpperCase();
  if (!totals || totals.isInternational || !code || code === "IN") return { ok: true };
  if (!isDigitalOnly(totals.normalizedItems)) return { ok: true };

  const name = countryName(code);
  return {
    ok: false,
    status: 409,
    code: "INDIA_PRICE_OUTSIDE_INDIA",
    ipCountry: code,
    message:
      `Prices for India are only for customers in India, and you seem to be connecting from ${name}. ` +
      `Please choose ${name} as your country to see the price for your region. ` +
      "If you are in India and using a VPN, please turn it off and try again."
  };
}

/**
 * After payment. What to keep on the order: the IP country, whether Razorpay says the card was
 * issued abroad, and a flag when an Indian-priced digital order was paid with such a card.
 */
function buildPricingCheck({ totals, ipCountry, payment }) {
  const paidAbroad = payment && typeof payment.international === "boolean" ? payment.international : null;
  const flagged = Boolean(totals && !totals.isInternational && isDigitalOnly(totals.normalizedItems) && paidAbroad === true);
  return {
    ipCountry: String(ipCountry || "").trim().toUpperCase(),
    paidWithInternationalCard: paidAbroad,
    flagged,
    reason: flagged ? "Indian price for a digital order, paid with a card issued outside India." : ""
  };
}

module.exports = { checkIndianPriceRegion, buildPricingCheck, ipCountryOf, countryName, isDigitalOnly };
