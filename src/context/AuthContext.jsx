import { createContext, useEffect, useRef, useState } from "react";
import axios from "axios";
import { printerDeviceKey, printerDeviceHeaders } from "../utils/printerDevice";
import { getAttribution, clearAttribution } from "../utils/attribution";
import { trackSignUp } from "../utils/analytics";

const AuthContext = createContext();

const AUTH_STORAGE_KEY = "authSession";
const SESSION_DURATION_MS = 12 * 60 * 60 * 1000;
const REMEMBER_ME_DURATION_MS = 30 * 24 * 60 * 60 * 1000;

function normalizeUser(value) {
  if (!value) return null;
  const adminLevel = Number(value.adminLevel || 1);
  const defaultPages = [
    "dashboard",
    "orders",
    "products",
    "add-products",
    "coupons",
    "marketing",
    "users",
    "theme"
  ];
  return {
    ...value,
    isAdmin: Boolean(value.isAdmin),
    adminLevel,
    adminRole: String(value.adminRole || (adminLevel === 1 ? "Super Admin" : "Page Level Sub-Admin")).trim(),
    allowedPages: adminLevel === 1
      ? defaultPages
      : (Array.isArray(value.allowedPages) ? value.allowedPages : [])
  };
}

function parseJwtPayload(token) {
  try {
    const payload = String(token || "").split(".")[1];
    if (!payload) return null;
    const normalizedBase64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const decoded = window.atob(normalizedBase64);
    return JSON.parse(decoded);
  } catch {
    return null;
  }
}

function getTokenExpiryMs(token, fallbackMsFromNow) {
  const payload = parseJwtPayload(token);
  const expMs = Number(payload?.exp || 0) * 1000;
  if (Number.isFinite(expMs) && expMs > Date.now()) {
    return expMs;
  }
  return Date.now() + fallbackMsFromNow;
}

function readStoredAuth() {
  if (typeof window === "undefined") {
    return { token: null, user: null, rememberMe: false };
  }

  const storages = [window.sessionStorage, window.localStorage];

  for (const storage of storages) {
    try {
      const raw = storage.getItem(AUTH_STORAGE_KEY);
      if (!raw) continue;

      const parsed = JSON.parse(raw);
      const token = String(parsed?.token || "").trim();
      const expiresAt = Number(parsed?.expiresAt || 0);
      const rememberMe = parsed?.rememberMe === true;
      const user = normalizeUser(parsed?.user || null);

      if (!token || !expiresAt || expiresAt <= Date.now()) {
        storage.removeItem(AUTH_STORAGE_KEY);
        continue;
      }

      return { token, user, rememberMe };
    } catch {
      storage.removeItem(AUTH_STORAGE_KEY);
    }
  }

  return { token: null, user: null, rememberMe: false };
}

function clearStoredAuth() {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(AUTH_STORAGE_KEY);
  window.sessionStorage.removeItem(AUTH_STORAGE_KEY);
  window.localStorage.removeItem("user");
  window.localStorage.removeItem("token");
  window.sessionStorage.removeItem("user");
  window.sessionStorage.removeItem("token");
}

function persistAuth({ token, user, rememberMe }) {
  if (typeof window === "undefined" || !token) return;

  const storage = rememberMe ? window.localStorage : window.sessionStorage;
  const fallbackDuration = rememberMe ? REMEMBER_ME_DURATION_MS : SESSION_DURATION_MS;
  const payload = {
    token,
    user: normalizeUser(user),
    rememberMe,
    expiresAt: getTokenExpiryMs(token, fallbackDuration)
  };

  clearStoredAuth();
  storage.setItem(AUTH_STORAGE_KEY, JSON.stringify(payload));

  if (rememberMe) {
    window.localStorage.setItem("user", JSON.stringify(payload.user));
    window.localStorage.setItem("token", token);
  } else {
    window.sessionStorage.setItem("user", JSON.stringify(payload.user));
    window.sessionStorage.setItem("token", token);
  }
}

export function AuthProvider({ children }) {
  const initialAuth = readStoredAuth();
  const [user, setUser] = useState(initialAuth.user);
  const [token, setToken] = useState(initialAuth.token);
  const [rememberMe, setRememberMe] = useState(initialAuth.rememberMe);
  const lastActivityTickRef = useRef(Date.now());

  useEffect(() => {
    if (!token) return;
    let active = true;
    let retryTimer = null;
    let hasRetried = false;

    const checkAuth = () => {
      axios
        .get("/api/auth/me", {
          headers: { Authorization: `Bearer ${token}` }
        })
        .then((res) => {
          if (!active) return;
          const profile = normalizeUser(res.data || null);
          setUser(profile);
          persistAuth({ token, user: profile, rememberMe });
        })
        .catch((err) => {
          if (!active) return;
          const status = err?.response?.status;
          if (status === 401 || status === 403) {
            setUser(null);
            setToken(null);
            setRememberMe(false);
            clearStoredAuth();
            return;
          }

          if (!hasRetried) {
            hasRetried = true;
            retryTimer = setTimeout(() => {
              if (active) {
                checkAuth();
              }
            }, 5000);
          }
        });
    };

    checkAuth();

    return () => {
      active = false;
      if (retryTimer) {
        clearTimeout(retryTimer);
      }
    };
  }, [rememberMe, token]);

  useEffect(() => {
    if (!token) return undefined;

    let isMounted = true;
    lastActivityTickRef.current = Date.now();

    const sendActivity = async (timeSpentSec) => {
      if (!isMounted) return;
      try {
        await axios.post(
          "/api/auth/activity",
          { timeSpentSec },
          { headers: { Authorization: `Bearer ${token}` } }
        );
      } catch {
        // Ignore heartbeat errors to avoid interrupting user flow.
      }
    };

    sendActivity(0);

    const intervalId = window.setInterval(() => {
      const now = Date.now();
      const deltaSec = Math.max(0, Math.round((now - lastActivityTickRef.current) / 1000));
      lastActivityTickRef.current = now;

      if (document.visibilityState !== "visible") return;
      if (deltaSec <= 0) return;
      sendActivity(deltaSec);
    }, 30000);

    const handleVisibilityChange = () => {
      lastActivityTickRef.current = Date.now();
      if (document.visibilityState === "visible") {
        sendActivity(0);
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      isMounted = false;
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [token]);

  const register = async (name, email, password, phone = "", nextRememberMe = false, extra = {}) => {
    const attribution = getAttribution();
    const reqBody = {
      name,
      email,
      password,
      phone,
      rememberMe: nextRememberMe,
      honey_pot_field: extra?.honey_pot_field || "",
      turnstileToken: extra?.turnstileToken || "",
      phoneVerificationToken: extra?.phoneVerificationToken || "",
      emailVerificationToken: extra?.emailVerificationToken || ""
    };
    if (attribution) {
      reqBody.attribution = attribution;
    }
    const res = await axios.post("/api/auth/register", reqBody);
    clearAttribution();
    const nextUser = normalizeUser(res.data);

    setUser(nextUser);
    setToken(res.data.token);
    setRememberMe(nextRememberMe);
    persistAuth({ token: res.data.token, user: nextUser, rememberMe: nextRememberMe });
    trackSignUp("email");
  };

  const login = async (email, password, nextRememberMe = false, extra = {}) => {
    const res = await axios.post("/api/auth/login", {
      email,
      password,
      rememberMe: nextRememberMe,
      honey_pot_field: extra?.honey_pot_field || "",
      turnstileToken: extra?.turnstileToken || "",
      // Print-shop accounts only work from approved computers (ignored for everyone else)
      printerDeviceKey: printerDeviceKey()
    });
    const nextUser = normalizeUser(res.data);

    setUser(nextUser);
    setToken(res.data.token);
    setRememberMe(nextRememberMe);
    persistAuth({ token: res.data.token, user: nextUser, rememberMe: nextRememberMe });
    return nextUser;
  };

  const loginWithGoogle = async (idToken, nextRememberMe = false) => {
    const attribution = getAttribution();
    const reqBody = { idToken, rememberMe: nextRememberMe };
    if (attribution) {
      reqBody.attribution = attribution;
    }
    const res = await axios.post("/api/auth/google", reqBody);
    clearAttribution();
    const nextUser = normalizeUser(res.data);
    setUser(nextUser);
    setToken(res.data.token);
    setRememberMe(nextRememberMe);
    persistAuth({ token: res.data.token, user: nextUser, rememberMe: nextRememberMe });
    if (res.data?.isNewUser === true) {
      trackSignUp("google");
    }
    return res.data;
  };

  const logout = () => {
    // Print-shop accounts: record the sign-out in the Printer activity log (best effort)
    if (user?.isAdmin && user?.adminRole === "Printer" && token) {
      axios.post("/api/printer/logout", {}, { headers: { Authorization: `Bearer ${token}`, ...printerDeviceHeaders() } }).catch(() => {});
    }
    setUser(null);
    setToken(null);
    setRememberMe(false);
    clearStoredAuth();
    try {
      sessionStorage.removeItem("festiveBannerDismissed");
      localStorage.removeItem("wishlist");
      localStorage.removeItem("guestCartItems");
      localStorage.removeItem("savedForLaterItems");
    } catch {
      // Ignore storage errors on logout
    }
    window.location.href = "/login";
  };

  const updateProfileState = (updatedData) => {
    const nextUser = normalizeUser(updatedData);
    setUser(nextUser);
    setToken(updatedData.token);
    persistAuth({ token: updatedData.token, user: nextUser, rememberMe });
  };

  return (
    <AuthContext.Provider value={{ user, token, rememberMe, register, login, loginWithGoogle, logout, updateProfileState }}>
      {children}
    </AuthContext.Provider>
  );
}

export { AuthContext };
