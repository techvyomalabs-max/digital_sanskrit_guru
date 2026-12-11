// Turns what admins paste into an image address the browser can load:
// "www.site.org/logo.png" gets https://, a Google Drive share link becomes Drive's image link.
// Anything else that isn't http(s), a site path or an inline image is ignored.
export function resolveLogoUrl(value) {
  let url = String(value || "").trim();
  if (!url) return "";
  if (/^data:image\//i.test(url)) return url;
  if (/^\/(?!\/)/.test(url)) return url;
  if (url.startsWith("//")) url = `https:${url}`;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url) && /^[\w-]+(\.[\w-]+)+(\/|$)/.test(url)) url = `https://${url}`;
  if (!/^https?:\/\//i.test(url)) return "";

  const driveId =
    url.match(/drive\.google\.com\/file\/d\/([\w-]+)/i)?.[1] ||
    url.match(/drive\.google\.com\/(?:open|uc)\?(?:.*&)?id=([\w-]+)/i)?.[1];
  if (driveId) return `https://drive.google.com/thumbnail?id=${driveId}&sz=w1000`;

  return url;
}

export function resolveWebsiteUrl(value) {
  const url = String(value || "").trim();
  if (/^https?:\/\//i.test(url)) return url;
  if (/^[\w-]+(\.[\w-]+)+(\/|$)/.test(url)) return `https://${url}`;
  return "";
}
