/**
 * City and state for an Indian PIN code, from India Post's public lookup (the same one
 * My Account uses). { city, state } or null when it isn't found or the lookup fails.
 */
import { getDistrictsForState, getStatesForCountry, matchBestOption } from "./locationData";

const cache = new Map();

export async function lookupPincode(pincode) {
  const pin = String(pincode || "").replace(/\D/g, "");
  if (!/^\d{6}$/.test(pin)) return null;
  if (cache.has(pin)) return cache.get(pin);
  try {
    const res = await fetch(`https://api.postalpincode.in/pincode/${pin}`);
    const data = await res.json();
    const po = Array.isArray(data) && data[0]?.Status === "Success" ? data[0].PostOffice?.[0] : null;
    if (!po) {
      cache.set(pin, null);
      return null;
    }
    const state = matchBestOption(po.State || "", getStatesForCountry("India")) || po.State || "";
    const city = matchBestOption(po.District || po.Block || "", getDistrictsForState("India", state)) || po.District || "";
    const found = { city, state };
    cache.set(pin, found);
    return found;
  } catch {
    return null; // offline or blocked: the customer types it in
  }
}
