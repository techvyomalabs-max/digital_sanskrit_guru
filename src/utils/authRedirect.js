// Where to send the customer after they sign in or sign up: the page that sent them
// to the login page (?redirect=/path). Only paths on this site are allowed.
export function redirectTarget(search, fallback = "/") {
  try {
    const value = new URLSearchParams(search || "").get("redirect") || "";
    if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
    if (/^\/(login|register)\b/.test(value)) return fallback;
    return value;
  } catch {
    return fallback;
  }
}

// Keeps ?redirect= when moving between the login and sign-up pages
export function withRedirect(path, search) {
  const target = redirectTarget(search, "");
  return target ? `${path}?redirect=${encodeURIComponent(target)}` : path;
}
