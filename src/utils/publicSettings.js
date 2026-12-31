import axios from "axios";

// The store's public settings, fetched once and shared. Saving settings in admin fires
// "siteSettingsUpdated", which drops the cached copy so the next read gets fresh values.
let cached = null;

export function getPublicSettings() {
  if (!cached) {
    cached = axios
      .get("/api/settings/public")
      .then((res) => res.data || {})
      .catch(() => {
        cached = null;
        return {};
      });
  }
  return cached;
}

if (typeof window !== "undefined") {
  window.addEventListener("siteSettingsUpdated", () => {
    cached = null;
  });
}

// The footer catalogue: the uploaded PDF, or the file that ships with the site
export const DEFAULT_CATALOGUE_URL = "/downloads/vyoma-product-publication-catalogue-2026-12.pdf";
export function catalogueFromSettings(settings) {
  const c = settings?.catalogue || {};
  return {
    enabled: c.enabled !== false,
    url: String(c.url || "").trim() || DEFAULT_CATALOGUE_URL
  };
}
