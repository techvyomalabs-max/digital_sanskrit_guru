import { Suspense, lazy, useEffect, useState } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import axios from "axios";
import Navbar from "./components/layout/Navbar";
import Breadcrumb from "./components/layout/Breadcrumb";
import Footer from "./components/layout/Footer";
import WhatsAppButton from "./components/layout/WhatsAppButton";
import { BackToTop, NetworkNotice, PageContent } from "./components/layout/SiteHelpers";
import ErrorBoundary from "./components/common/ErrorBoundary";
import SeoTags from "./components/common/SeoTags";
import LoadingSpinner from "./components/common/LoadingSpinner";
import CookieConsent from "./components/layout/CookieConsent";
import ProtectedRoute from "./components/ProtectedRoute";
import CartPopup from "./components/ui/CartPopup";
import AdminRoute from "./components/AdminRoute";
import FestiveBanner from "./components/FestiveBanner";
import { requestLocationPermissionForCurrency } from "./utils/currency";
import { applySiteTheme, DEFAULT_SITE_THEME, readStoredSiteTheme, applySiteBackground } from "./utils/siteTheme";
import { storePricingConfig } from "./utils/productPricing";
import { useAuth } from "./hooks/useAuth";
import { pushUnsupportedReason, syncPushSubscription } from "./utils/pushSubscription";
import { isChatbotEnabled } from "./utils/chatbotEnabled";
// Home is bundled with the app (not lazy) so the banner can render without waiting
// for a second JS file to download first (PageSpeed: LCP "element render delay").
import Home from "./pages/Home";
import { isOnDemandEnabled } from "./utils/onDemandEnabled";

// Extras that no page needs in order to show: each loads as its own small file after
// the page is up. If one fails to load (say, mid-deploy) it is simply left out.
const lazyExtra = (load) => lazy(() => load().catch(() => ({ default: () => null })));
const ChatWidget = lazyExtra(() => import("./components/layout/ChatWidget"));
const PageTour = lazyExtra(() => import("./components/layout/PageTour"));
const FestiveAnimation = lazyExtra(() => import("./components/FestiveAnimation"));

const Collection = lazy(() => import("./pages/Collection"));
const SearchResults = lazy(() => import("./pages/SearchResults"));
const Product = lazy(() => import("./pages/Product"));
const Wishlist = lazy(() => import("./pages/Wishlist"));
const Cart = lazy(() => import("./pages/Cart"));
const Checkout = lazy(() => import("./pages/Checkout"));
const MyAccount = lazy(() => import("./pages/MyAccount"));
const MyOrders = lazy(() => import("./pages/MyOrders"));
const Register = lazy(() => import("./pages/Register"));
const Login = lazy(() => import("./pages/Login"));
const NotFound = lazy(() => import("./pages/NotFound"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const RedeemGift = lazy(() => import("./pages/RedeemGift"));
const MyLibrary = lazy(() => import("./pages/MyLibrary"));
const AdminDashboard = lazy(() => import("./pages/AdminDashboard"));
const AdminSalesDashboard = lazy(() => import("./pages/AdminSalesDashboard"));
const AdminFinancialDashboard = lazy(() => import("./pages/AdminFinancialDashboard"));
const AdminOrders = lazy(() => import("./pages/AdminOrders"));
const AdminOrderDetails = lazy(() => import("./pages/AdminOrderDetails"));
const AdminProducts = lazy(() => import("./pages/AdminProducts"));
const AdminAddProducts = lazy(() => import("./pages/AdminAddProducts"));
const AdminGroupProducts = lazy(() => import("./pages/admin/AdminGroupProducts"));
const AdminCoupons = lazy(() => import("./pages/AdminCoupons"));
const AdminUsers = lazy(() => import("./pages/AdminUsers"));
const AdminAccessControl = lazy(() => import("./pages/AdminAccessControl"));
const AdminThemeSettings = lazy(() => import("./pages/AdminThemeSettings"));
const AdminMarketing = lazy(() => import("./pages/AdminMarketing"));
const AdminSecurityLogs = lazy(() => import("./pages/AdminSecurityLogs"));
const AdminTrash = lazy(() => import("./pages/AdminTrash"));
const AdminSupportRequests = lazy(() => import("./pages/AdminSupportRequests"));
const AdminUnmatchedPayments = lazy(() => import("./pages/AdminUnmatchedPayments"));
const AdminReviews = lazy(() => import("./pages/AdminReviews"));
const WpArchiveDashboard = lazy(() => import("./pages/admin/WpArchiveDashboard"));
const GuestBuy = lazy(() => import("./pages/GuestBuy"));
const About = lazy(() => import("./pages/About"));
const FAQ = lazy(() => import("./pages/FAQ"));
const Contact = lazy(() => import("./pages/Contact"));
const SupportUs = lazy(() => import("./pages/SupportUs"));
const OnDemand = lazy(() => import("./pages/OnDemand"));
const OnDemandCheckout = lazy(() => import("./pages/OnDemandCheckout"));
const OnDemandProduct = lazy(() => import("./pages/OnDemandProduct"));
const OnDemandCourses = lazy(() => import("./pages/OnDemandCourses"));
const AdminOnDemandOrders = lazy(() => import("./pages/AdminOnDemandOrders"));
const AdminPrintQueue = lazy(() => import("./pages/AdminPrintQueue"));
const AdminPrinterActivity = lazy(() => import("./pages/AdminPrinterActivity"));
const AdminOnDemandOrderDetails = lazy(() => import("./pages/AdminOnDemandOrderDetails"));
const AdminOnDemandProducts = lazy(() => import("./pages/AdminOnDemandProducts"));
const AdminOnDemandSettings = lazy(() => import("./pages/AdminOnDemandSettings"));
const ShippingPolicy = lazy(() => import("./pages/ShippingPolicy"));
const PrivacyPolicy = lazy(() => import("./pages/PrivacyPolicy"));
const TermsAndConditions = lazy(() => import("./pages/TermsAndConditions"));

function RouteLoadingFallback() {
  return <LoadingSpinner text="Loading page..." minHeight="50vh" />;
}

function RouteBoundary({ children }) {
  const { pathname } = useLocation();
  return <ErrorBoundary resetKey={pathname}>{children}</ErrorBoundary>;
}

function AnalyticsTracker() {
  const location = useLocation();

  useEffect(() => {
    // 1. PageView for GTM / Google Analytics
    if (window.dataLayer) {
      window.dataLayer.push({
        event: "pageview",
        page_path: location.pathname + location.search,
        page_title: document.title
      });
    }

    // 2. PageView for Meta Pixel
    if (window.fbq && window.fbqInitialized) {
      window.fbq("track", "PageView");
    }
  }, [location]);

  return null;
}

function ScrollToTop() {
  const location = useLocation();
  const { pathname, search, hash } = location;
  const keepScroll = location.state?.keepScroll === true;

  useEffect(() => {
    // Typing in the OnDemand header search updates the address on every keystroke
    if (keepScroll) {
      return;
    }

    // If navigating to home with a specific scrollTo query param (e.g. ?scrollTo=top-rated), don't force top scroll
    const params = new URLSearchParams(search);
    if (pathname === "/" && params.has("scrollTo")) {
      return;
    }

    // If navigating with a specific section hash (e.g. #manage-address), don't force top scroll
    if (hash) {
      return;
    }

    // Reset window scroll position back to top (0, 0) on route change
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [pathname, search, hash, keepScroll]);

  return null;
}

function App() {
  const [festiveAnimation, setFestiveAnimation] = useState({
    enabled: false, type: "diwali", intensity: "subtle", customColors: []
  });
  const [festiveBanner, setFestiveBanner] = useState({
    enabled: false, text: "", bgFrom: "#FF6B00", bgTo: "#FFD700",
    textColor: "#ffffff", linkUrl: "", linkText: "Shop Now"
  });
  const [isBannerDismissed, setIsBannerDismissed] = useState(() => {
    try {
      return sessionStorage.getItem("festiveBannerDismissed") === "1";
    } catch {
      return false;
    }
  });
  const [lastBannerText, setLastBannerText] = useState("");

  useEffect(() => {
    if (festiveBanner.text && festiveBanner.text !== lastBannerText) {
      if (lastBannerText !== "") {
        try {
          sessionStorage.removeItem("festiveBannerDismissed");
        } catch {}
        setIsBannerDismissed(false);
      }
      setLastBannerText(festiveBanner.text);
    }
  }, [festiveBanner.text, lastBannerText]);

  const isBannerActive = festiveBanner.enabled && !isBannerDismissed;

  useEffect(() => {
    requestLocationPermissionForCurrency();
  }, []);

  // Strip legacy query parameter ?v= from WooCommerce/plugins to prevent double pageviews in analytics
  useEffect(() => {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      if (urlParams.has("v")) {
        urlParams.delete("v");
        const newSearch = urlParams.toString();
        const hash = window.location.hash;
        const anchor = hash && !hash.startsWith("#/") ? hash : "";
        const newPath =
          window.location.pathname +
          (newSearch ? `?${newSearch}` : "") +
          anchor;
        window.history.replaceState({}, document.title, newPath);
      }
    } catch {
      // Fail-silent
    }
  }, []);

  // Apply/remove html.banner-active so CSS can push navbar + content down by 40px
  useEffect(() => {
    if (isBannerActive) {
      document.documentElement.classList.add("banner-active");
    } else {
      document.documentElement.classList.remove("banner-active");
    }
    return () => document.documentElement.classList.remove("banner-active");
  }, [isBannerActive]);

  // Register the service worker once, and whenever someone is signed in on a device that has
  // already allowed notifications, make sure that device is saved under their account
  // (also right after they log in, not only on the first page load).
  const { token: authToken } = useAuth();
  useEffect(() => {
    if (pushUnsupportedReason()) return;
    navigator.serviceWorker.register("/sw.js").catch((err) => console.warn("[Push] Service worker:", err?.message));
  }, []);
  useEffect(() => {
    if (!authToken || pushUnsupportedReason() || Notification.permission !== "granted") return;
    syncPushSubscription(authToken).catch((err) => console.warn("[Push] Could not sync this device:", err?.message));
  }, [authToken]);

  useEffect(() => {
    let active = true;
    const storedThemeSettings = readStoredSiteTheme();

    const fetchSettings = () => {
      axios
        .get("/api/settings/public")
        .then((res) => {
          if (!active) return;
          applySiteTheme(res.data?.siteTheme || DEFAULT_SITE_THEME, res.data?.customThemes || []);
          applySiteBackground(
            res.data?.siteBackground === "sky" ? "sky" : "plain",
            true,
            res.data?.siteBackgroundImage || "",
            res.data?.siteBackgroundAdmin === true,
            res.data?.siteBackgroundOpacity
          );
          storePricingConfig({
            pricingMarkets: res.data?.pricingMarkets || [],
            internationalPricingDefaults: res.data?.internationalPricingDefaults || {},
            currencyConversionRates: res.data?.currencyConversionRates || {}
          });
          if (res.data?.festiveAnimation) {
            setFestiveAnimation({
              enabled:          Boolean(res.data.festiveAnimation.enabled),
              type:             String(res.data.festiveAnimation.type      || "diwali"),
              intensity:        String(res.data.festiveAnimation.intensity || "subtle"),
              customColors:     Array.isArray(res.data.festiveAnimation.customColors)     ? res.data.festiveAnimation.customColors     : [],
              customAnimations: Array.isArray(res.data.festiveAnimation.customAnimations) ? res.data.festiveAnimation.customAnimations : []
            });
          }
          if (res.data?.festiveBanner) {
            setFestiveBanner({
              enabled:   Boolean(res.data.festiveBanner.enabled),
              text:      String(res.data.festiveBanner.text      || ""),
              bgFrom:    String(res.data.festiveBanner.bgFrom    || "#FF6B00"),
              bgTo:      String(res.data.festiveBanner.bgTo      || "#FFD700"),
              textColor: String(res.data.festiveBanner.textColor || "#ffffff"),
              linkUrl:   String(res.data.festiveBanner.linkUrl   || ""),
              linkText:  String(res.data.festiveBanner.linkText  || "Shop Now")
            });
          }
        })
        .catch(() => {
          if (!active) return;
          if (storedThemeSettings) {
            applySiteTheme(
              storedThemeSettings.siteTheme || DEFAULT_SITE_THEME,
              storedThemeSettings.customThemes || []
            );
          }
        });
    };

    fetchSettings();

    const handleSettingsUpdate = () => {
      try {
        sessionStorage.removeItem("festiveBannerDismissed");
      } catch {}
      setIsBannerDismissed(false);
      fetchSettings();
    };

    window.addEventListener("siteSettingsUpdated", handleSettingsUpdate);

    return () => {
      active = false;
      window.removeEventListener("siteSettingsUpdated", handleSettingsUpdate);
    };
  }, []);

  return (
    <BrowserRouter>
      <SeoTags />
      <AnalyticsTracker />
      <ScrollToTop />
      {isBannerActive && (
        <FestiveBanner
          text={festiveBanner.text}
          bgFrom={festiveBanner.bgFrom}
          bgTo={festiveBanner.bgTo}
          textColor={festiveBanner.textColor}
          linkUrl={festiveBanner.linkUrl}
          linkText={festiveBanner.linkText}
          onDismiss={() => {
            try {
              sessionStorage.setItem("festiveBannerDismissed", "1");
            } catch {}
            setIsBannerDismissed(true);
          }}
        />
      )}
      {festiveAnimation.enabled && (
        <Suspense fallback={null}>
          <FestiveAnimation
            enabled={festiveAnimation.enabled}
            type={festiveAnimation.type}
            intensity={festiveAnimation.intensity}
            customColors={festiveAnimation.customColors}
            customAnimations={festiveAnimation.customAnimations || []}
          />
        </Suspense>
      )}
      <a className="ux-skip-link" href="#main-content">Skip to content</a>
      <Navbar bannerActive={isBannerActive} />
      <Breadcrumb />

      <PageContent>
        <RouteBoundary>
          <Suspense fallback={<RouteLoadingFallback />}>
            <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/collection" element={<Collection />} />
          <Route path="/search" element={<SearchResults />} />
          <Route path="/product/:id" element={<Product />} />
          <Route path="/wishlist" element={<Wishlist />} />
          <Route path="/about" element={<About />} />
          <Route path="/cart" element={<Cart />} />
          <Route path="/redeem-gift" element={<RedeemGift />} />
          <Route
            path="/checkout"
            element={
              <ProtectedRoute>
                <Checkout />
              </ProtectedRoute>
            }
          />
          <Route
            path="/account"
            element={
              <ProtectedRoute>
                <MyAccount />
              </ProtectedRoute>
            }
          />
          <Route
            path="/my-orders"
            element={
              <ProtectedRoute>
                <MyOrders />
              </ProtectedRoute>
            }
          />
          <Route
            path="/my-library"
            element={
              <ProtectedRoute>
                <MyLibrary />
              </ProtectedRoute>
            }
          />
          <Route
            path="/my-library/pack/:orderId/:itemIndex"
            element={
              <ProtectedRoute>
                <MyLibrary />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin"
            element={
              <AdminRoute requiredPage="dashboard">
                <AdminDashboard />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/sales-dashboard"
            element={
              <AdminRoute requiredPage="sales-dashboard">
                <AdminSalesDashboard />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/sales"
            element={
              <AdminRoute requiredPage="sales-dashboard">
                <AdminSalesDashboard />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/financial-dashboard"
            element={
              <AdminRoute requiredPage="financial-dashboard">
                <AdminFinancialDashboard />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/orders"
            element={
              <AdminRoute requiredPage="orders">
                <AdminOrders />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/orders/:id"
            element={
              <AdminRoute requiredPage="orders">
                <AdminOrderDetails />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/unmatched-payments"
            element={
              <AdminRoute requiredPage="orders">
                <AdminUnmatchedPayments />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/reviews"
            element={
              <AdminRoute requiredPage="products">
                <AdminReviews />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/products"
            element={
              <AdminRoute requiredPage="products">
                <AdminProducts />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/add-products"
            element={
              <AdminRoute requiredPage="add-products">
                <AdminAddProducts />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/add-products/group"
            element={
              <AdminRoute requiredPage="add-products">
                <AdminGroupProducts />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/coupons"
            element={
              <AdminRoute requiredPage="coupons">
                <AdminCoupons />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/users"
            element={
              <AdminRoute requiredPage="users">
                <AdminUsers />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/admin-access"
            element={
              <AdminRoute requiredPage="admin-access">
                <AdminAccessControl />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/theme"
            element={
              <AdminRoute requiredPage="theme">
                <AdminThemeSettings />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/marketing"
            element={
              <AdminRoute requiredPage="marketing">
                <AdminMarketing />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/support-requests"
            element={
              <AdminRoute requiredPage="marketing">
                <AdminSupportRequests />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/security-logs"
            element={
              <AdminRoute requiredPage="security-logs">
                <AdminSecurityLogs />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/trash"
            element={
              <AdminRoute requiredPage="always">
                <AdminTrash />
              </AdminRoute>
            }
          />
          {isOnDemandEnabled && (
            <>
              <Route
                path="/admin/print-queue"
                element={
                  <AdminRoute requiredPage="print-queue">
                    <AdminPrintQueue />
                  </AdminRoute>
                }
              />
              <Route
                path="/admin/printer-activity"
                element={
                  <AdminRoute requiredPage="super-admin">
                    <AdminPrinterActivity />
                  </AdminRoute>
                }
              />
              <Route
                path="/admin/ondemand/orders"
                element={
                  <AdminRoute requiredPage="ondemand">
                    <AdminOnDemandOrders />
                  </AdminRoute>
                }
              />
              <Route
                path="/admin/ondemand/orders/:id"
                element={
                  <AdminRoute requiredPage="ondemand">
                    <AdminOnDemandOrderDetails />
                  </AdminRoute>
                }
              />
              <Route
                path="/admin/ondemand/products"
                element={
                  <AdminRoute requiredPage="ondemand">
                    <AdminOnDemandProducts />
                  </AdminRoute>
                }
              />
              <Route
                path="/admin/ondemand/settings"
                element={
                  <AdminRoute requiredPage="ondemand">
                    <AdminOnDemandSettings />
                  </AdminRoute>
                }
              />
            </>
          )}
          <Route
            path="/admin/wp-archive"
            element={
              <AdminRoute requiredPage="orders">
                <WpArchiveDashboard />
              </AdminRoute>
            }
          />
          <Route path="/register" element={<Register />} />
          <Route path="/login" element={<Login />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/faq" element={<FAQ />} />
          <Route path="/contact" element={<Contact />} />
          <Route path="/support-us" element={<SupportUs />} />
          {isOnDemandEnabled && (
            <>
              <Route path="/ondemand" element={<OnDemand />} />
              <Route path="/ondemand/courses" element={<OnDemandCourses />} />
              <Route path="/ondemand/review" element={<Navigate to="/ondemand/courses" replace />} />
              <Route path="/ondemand/:id" element={<OnDemandProduct />} />
              <Route
                path="/ondemand/checkout"
                element={
                  <ProtectedRoute>
                    <OnDemandCheckout />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/ondemand/orders"
                element={<Navigate to="/my-orders?tab=ondemand" replace />}
              />
            </>
          )}
          <Route path="/shipping-refund-policy" element={<ShippingPolicy />} />
          <Route path="/refund-policy" element={<ShippingPolicy />} />
          <Route path="/privacy-policy" element={<PrivacyPolicy />} />
          <Route path="/privacy" element={<PrivacyPolicy />} />
          <Route path="/terms-and-conditions" element={<TermsAndConditions />} />
          <Route path="/terms-conditions" element={<TermsAndConditions />} />
          <Route path="/terms" element={<TermsAndConditions />} />
          <Route path="/buy/:id" element={<GuestBuy />} />
          <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </RouteBoundary>
      </PageContent>

      <Footer />
      <WhatsAppButton />
      {isChatbotEnabled && (
        <Suspense fallback={null}>
          <ChatWidget />
        </Suspense>
      )}
      <BackToTop />
      <NetworkNotice />
      <CookieConsent />
      <CartPopup />
      <Suspense fallback={null}>
        <PageTour />
      </Suspense>
    </BrowserRouter>
  );
}

export default App;
