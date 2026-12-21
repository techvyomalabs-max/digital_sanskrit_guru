// Pure rules shared by the browser and the proxy. Never import server configuration here.
const PRIVATE = /\b(?:account|profile|password|passcode|otp|log\s*in|sign\s*in|my\s+(?:digital\s+)?(?:library|products?|purchases?|web version|e-?books?|parcel|package|delivery)|access my|orders?|track(?:ing)?|invoices?|payments?|paid|charged|transaction|deducted|upi|refund|address|phone|email)\b/i;
const PRIVATE_INDIC = /पासवर्ड|ओटीपी|ऑर्डर|भुगतान|मेरा खाता|ಪಾಸ್ವರ್ಡ್|ಒಟಿಪಿ|ಆರ್ಡರ್|ಪಾವತಿ|ನನ್ನ ಖಾತೆ|கடவுச்சொல்|ஓடிபி|ஆர்டர்|பணம்|என் கணக்கு|పాస్వర్డ్|ఓటీపీ|ఆర్డర్|చెల్లింపు|నా ఖాతా/u;

export function overviewQuery(value) {
  if (typeof value !== "string") return "";
  const query = value.trim();
  if (query.length < 2 || query.length > 200 || !/\p{L}/u.test(query)) return "";
  const check = query.normalize("NFKC").replace(/[\u200b-\u200d\ufeff]/gu, "");
  if (/[@<>]|https?:|www\.|\p{Cc}|\p{Nd}(?:[\s.()+-]*\p{Nd}){5}/iu.test(check)
    || PRIVATE.test(check) || PRIVATE_INDIC.test(check)) return "";
  return query;
}

const sites = new Map([
  ["digitalsanskritguru.com", "dsg"],
  ["sanskritfromhome.org", "sfh"],
  ["vyoma.org", "vyoma"],
  ["digitalsanskrit.com", "digitalsanskrit"]
]);
const storeRoute = /^\/(?:(?:collection|about|faq|contact|support-us|shipping-refund-policy|refund-policy|privacy-policy|terms-and-conditions|product\/[^/]+)\/?)?$/;
const privatePath = /\/(?:api|admin|account|my-account|my-learning|my-courses|login|logout|sign-in|register|profile|dashboard|cart|checkout|payment|orders?|wp-login|wp-admin|wp-json)(?:[./_-]|$)/i;

function publicReference(item) {
  const title = typeof item?.title === "string" && item.title.trim();
  const raw = item?.url;
  if (!title || title.length > 300 || typeof raw !== "string" || raw.length > 1500
    || !raw.startsWith("https://") || /[\\\s?#@]|\/\.{1,2}(?:\/|$)|%(?:2f|5c|2e|25)/i.test(raw)) return null;

  try {
    const url = new URL(raw);
    const host = url.hostname.replace(/^www\./, "");
    const platform = sites.get(host);
    if (!platform || url.port || url.username || url.password
      || (item.platform_id && item.platform_id !== platform)) return null;
    const path = decodeURIComponent(url.pathname);
    if (/[\p{Cc}\\?#]|\/\//u.test(path) || privatePath.test(path)) return null;
    if (platform === "dsg" && !storeRoute.test(path)) return null;
    return { title, url: url.href, platform_id: platform };
  } catch {
    return null;
  }
}

export function publicReferences(items) {
  const unique = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    const ref = publicReference(item);
    if (ref && !unique.has(ref.url)) unique.set(ref.url, ref);
  }
  return [...unique.values()].sort((a, b) => Number(b.platform_id === "dsg") - Number(a.platform_id === "dsg"));
}

// Only the two partner catalogues belong here. A related hit never counts
// as evidence for a generated answer.
export function relatedReferences(items, sources = []) {
  return publicReferences(items)
    .filter(ref => ref.platform_id === "sfh" || ref.platform_id === "vyoma")
    .filter(ref => !sources.some(source => source.url === ref.url))
    .slice(0, 2);
}
