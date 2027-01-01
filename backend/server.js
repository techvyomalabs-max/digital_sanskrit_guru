/**
 * server.js
 *
 * Tier-1 performance improvements applied:
 *  1. Node.js Cluster mode  — uses all CPU cores (one worker per core)
 *  2. gzip/brotli compression via `compression` middleware
 *  3. MongoDB connection pool increased: maxPoolSize 5 → 50
 *  4. JSON body limit reduced globally (2mb) to block memory-exhaustion attacks;
 *     25mb only applied per-route where needed (admin product routes)
 *  5. keepAlive + timeouts already present, verified correct
 */

"use strict";

const cluster = require("cluster");
const os = require("os");
const { checkNodeVersion, rejectBrotliBodies } = require("./utils/nodeSecurity");

// ── Cluster: only in production — nodemon (dev) doesn't support multi-worker ─
const IS_PRODUCTION = process.env.NODE_ENV === "production";

const maxWorkers = Number(process.env.WEB_CONCURRENCY || 0);

if (IS_PRODUCTION && cluster.isPrimary && maxWorkers > 1) {
  console.log(`[Cluster] Primary ${process.pid} running. Forking ${maxWorkers} workers.`);

  for (let i = 0; i < maxWorkers; i++) {
    cluster.fork();
  }

  cluster.on("exit", (worker, code, signal) => {
    console.warn(`[Cluster] Worker ${worker.process.pid} died (code=${code}, signal=${signal}). Restarting…`);
    cluster.fork();
  });

  cluster.on("message", (worker, msg) => {
    if (msg?.type !== "cache:invalidate") return;
    for (const id in cluster.workers) {
      const w = cluster.workers[id];
      if (w && w !== worker) w.send(msg);
    }
  });

} else {
  // ── Worker process ──────────────────────────────────────────────────────────
  const dns = require("dns");
  if (typeof dns.setDefaultResultOrder === "function") {
    dns.setDefaultResultOrder("ipv4first");
  }

  const path = require("path");
  const dotenv = require("dotenv");
  dotenv.config({ path: path.join(__dirname, ".env") });

  const express = require("express");
  const helmet = require("helmet");
  const compression = require("compression");
  const mongoose = require("mongoose");
  const cors = require("cors");
  const authRoutes = require("./routes/authRoutes");
  const orderRoutes = require("./routes/orderRoutes");
  const productRoutes = require("./routes/productRoutes");
  const cartRoutes = require("./routes/cartRoutes");
  const settingsRoutes = require("./routes/settingsRoutes");
  const couponRoutes = require("./routes/couponRoutes");
  const paymentRoutes = require("./routes/paymentRoutes");
  const mapsRoutes = require("./routes/mapsRoutes");
  const pushRoutes = require("./routes/pushRoutes");
  const wishlistRoutes = require("./routes/wishlistRoutes");
  const marketingRoutes = require("./routes/marketingRoutes");
  const supportInterestRoutes = require("./routes/supportInterestRoutes");
  const unsubscribeRoutes = require("./routes/unsubscribeRoutes");
  const mailmodoWebhookRoutes = require("./routes/mailmodoWebhookRoutes");
  const trashRoutes = require("./routes/trashRoutes");
  const mediaRoutes = require("./routes/mediaRoutes");
  const { initVapid } = require("./utils/webPush");
  const { initWishlistScheduler } = require("./services/wishlistScheduler");
  const { initMailmodoScheduler } = require("./services/mailmodoSync");
  const { initFxRateScheduler } = require("./services/fxRateSync");
  const { initPaymentReconciler } = require("./services/paymentReconciler");
  const { paymentWebhookHandler } = require("./routes/paymentWebhook");
  const adminPaymentRoutes = require("./routes/adminPaymentRoutes");
  const reviewAdminRoutes = require("./routes/reviewAdminRoutes");
  const vulnerabilityGuard = require("./middleware/vulnerabilityGuard");
  const { createApiRateLimiter } = require("./utils/apiRateLimit");
  const { buildRedirectMap, createRedirectMiddleware } = require("./utils/legacyRedirects");
  const legacyRedirectsConfig = require("./config/legacyRedirects.json");
  const legacyRedirectMap = buildRedirectMap(legacyRedirectsConfig);

  const app = express();
  app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    // Store pages are served by this app too. Google sign-in and some bank payment
    // pages open a popup that must talk back to the store, which the default
    // "same-origin" blocks.
    crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
    // Send the store's address (never the full page URL) to other sites, so partner
    // sites and analytics still see where a visitor came from. Default is "no-referrer".
    referrerPolicy: { policy: "strict-origin-when-cross-origin" }
  }));
  app.set("trust proxy", 1); // Trust Render's load balancer for rate limiting client IPs

  const PORT = process.env.PORT || 5001;
  const DIST_DIR = path.join(__dirname, "..", "dist");
  let dbConnected = false;
  let isConnecting = false;

  const isValidMongoUri = (uri) => /^mongodb(\+srv)?:\/\//.test(String(uri || "").trim());
  const clientBuildExists = require("fs").existsSync(DIST_DIR);
  const corsOrigin = String(process.env.CORS_ORIGIN || "").trim();
  if (IS_PRODUCTION && !corsOrigin) {
    console.warn("[Security] CORS_ORIGIN is not set, so the API answers browsers on any website. Set it to the store's address in backend/.env.");
  }

  // ── Middleware ──────────────────────────────────────────────────────────────

  // 1. Compression — compresses all JSON/HTML/text responses (gzip/brotli)
  //    Saves 3-6× bandwidth for product listing payloads
  app.use(compression({
    level: 6,                       // balanced speed vs compression ratio
    threshold: 1024,                // only compress responses > 1KB
    filter: (req, res) => {
      if (req.headers["x-no-compression"]) return false;
      return compression.filter(req, res);
    }
  }));

  // Downloads (invoices, finance reports) send their file name in Content-Disposition
  const exposedHeaders = ["Content-Disposition", "X-Report-Rows"];
  app.use(cors(
    corsOrigin
      ? { origin: corsOrigin, credentials: true, exposedHeaders }
      : { exposedHeaders }
  ));

  const requireDatabase = (req, res, next) => {
    if (!dbConnected) {
      return res.status(503).json({
        message: "Database is not connected. Start MongoDB or update MONGO_URI."
      });
    }
    next();
  };

  // Before any body parser: refuse Brotli-compressed request bodies (Node.js CVE-2026-111497)
  app.use(rejectBrotliBodies);

  // ── Razorpay Webhook (Raw body required before JSON parsers & vulnerabilityGuard)
  app.post("/api/payment/webhook", requireDatabase, express.raw({ type: "application/json", limit: "1mb" }), paymentWebhookHandler);

  // 2. Smart JSON body limits: 25mb for authenticated admin media/banner upload routes, 1mb default everywhere else
  const defaultJson = express.json({ limit: "1mb" });
  const largeJson = express.json({ limit: "25mb" });
  const defaultUrlencoded = express.urlencoded({ extended: true, limit: "1mb" });
  const largeUrlencoded = express.urlencoded({ extended: true, limit: "25mb" });

  app.use((req, res, next) => {
    const p = String(req.path || "").toLowerCase();
    const isWriteMethod = req.method === "POST" || req.method === "PUT" || req.method === "PATCH";
    const hasAuth = typeof req.headers.authorization === "string" && req.headers.authorization.startsWith("Bearer ");
    const isPublicSubpath = p.endsWith("/reviews") || p.endsWith("/bulk-enquiry") || p.includes("/reviews") || p.includes("/bulk-enquiry");

    const isLargeAdminRoute =
      isWriteMethod &&
      hasAuth &&
      !isPublicSubpath &&
      (
        p.startsWith("/api/products") ||
        p.startsWith("/api/settings") ||
        p.startsWith("/api/marketing")
      );

    if (isLargeAdminRoute) {
      return largeJson(req, res, (err) => {
        if (err) return next(err);
        largeUrlencoded(req, res, next);
      });
    }

    return defaultJson(req, res, (err) => {
      if (err) return next(err);
      defaultUrlencoded(req, res, next);
    });
  });

  app.use(vulnerabilityGuard);
  // Public browsing per IP (high limit), signed-in users per account, other visitors per IP
  app.use("/api", createApiRateLimiter());

  // ── Health check ────────────────────────────────────────────────────────────
  // Public, so it says only whether the API and database are up (no Node.js
  // version, process id or database name)
  app.get("/api/health", (req, res) => {
    res.json({
      api: "ok",
      db: dbConnected ? "connected" : "disconnected"
    });
  });

  const protect = require("./middleware/authMiddleware");
  const admin = require("./middleware/adminMiddleware");

  // ── Cache stats endpoint (admin only reference) ─────────────────────────────
  app.get("/api/cache/stats", requireDatabase, protect, admin, admin.requireSuperAdmin, (req, res) => {
    try {
      const { appCache } = require("./utils/cache");
      res.json({ keys: appCache.keys().length, stats: appCache.getStats() });
    } catch {
      res.json({ keys: 0 });
    }
  });

  // ── Routes ──────────────────────────────────────────────────────────────────
  const { router: giftRoutes } = require("./routes/giftRoutes");

  app.use("/api/auth", requireDatabase, authRoutes);
  app.use("/api/orders", requireDatabase, orderRoutes);
  app.use("/api/products", requireDatabase, productRoutes);
  app.use("/api/cart", requireDatabase, cartRoutes);
  app.use("/api/settings", requireDatabase, settingsRoutes);
  app.use("/api/coupons", requireDatabase, couponRoutes);
  app.use("/api/payment", requireDatabase, paymentRoutes);
  app.use("/api/gifts", requireDatabase, giftRoutes);
  app.use("/api/maps", mapsRoutes);
  app.use("/api/search", require("./routes/searchOverviewRoutes"));
  app.use("/api/community-stats", require("./routes/communityStatsRoutes"));
  app.use("/api/push", requireDatabase, pushRoutes);
  app.use("/api/wishlist", requireDatabase, wishlistRoutes);
  app.use("/api/marketing", requireDatabase, marketingRoutes);
  app.use("/api/support-interest", requireDatabase, supportInterestRoutes);
  app.use("/api/unsubscribe", requireDatabase, unsubscribeRoutes);
  app.use("/api/mailmodo", requireDatabase, mailmodoWebhookRoutes);
  app.use("/api/trash", requireDatabase, trashRoutes);
  app.use("/api/media", requireDatabase, mediaRoutes);
  app.use("/api/admin/payments", requireDatabase, adminPaymentRoutes);
  app.use("/api/admin/reviews", requireDatabase, reviewAdminRoutes);
  app.use("/api/admin/wp-archive", requireDatabase, require("./routes/wpArchiveRoutes"));
  // OnDemand and its print shop: off when ONDEMAND_ENABLED=false (the API then answers 404)
  const { isOnDemandEnabled } = require("./utils/onDemandEnabled");
  if (isOnDemandEnabled()) {
    app.use("/api/ondemand", requireDatabase, require("./routes/onDemandRoutes"));
    app.use("/api/printer", requireDatabase, require("./routes/printerRoutes"));
  } else {
    app.use(["/api/ondemand", "/api/printer"], (req, res) => res.status(404).json({ message: "Not found" }));
  }

  // ── Legacy URL & trailing-slash redirects ─────────────────────────────────
  app.use(createRedirectMiddleware(legacyRedirectMap));

  // ── robots.txt & sitemap.xml (built from SITE_URL and the live catalog) ────
  const { injectSeoTags, buildRobotsTxt, buildSitemapXml, isKnownPagePath } = require("./utils/seo");
  const SITEMAP_CACHE_KEY = "seo:sitemap";

  app.get("/robots.txt", (req, res) => {
    res.type("text/plain").setHeader("Cache-Control", "public, max-age=3600");
    res.send(buildRobotsTxt({ hostname: req.hostname }));
  });

  app.get("/sitemap.xml", async (req, res) => {
    try {
      const { appCache } = require("./utils/cache");
      let xml = appCache.get(SITEMAP_CACHE_KEY);
      if (!xml) {
        let products = [];
        let onDemandProducts = [];
        if (dbConnected) {
          const Product = require("./models/Product");
          products = await Product.find({
            isDeleted: { $ne: true },
            hideFromListings: { $ne: true },
            optionParent: null
          }).select("_id slug updatedAt").lean();
          if (isOnDemandEnabled()) {
            const OnDemandProduct = require("./models/OnDemandProduct");
            onDemandProducts = await OnDemandProduct.find({ isDeleted: { $ne: true }, active: true, slug: { $type: "string" } })
              .select("slug updatedAt").limit(1000).lean();
          }
        }
        xml = buildSitemapXml({ products, onDemandProducts });
        if (dbConnected) appCache.set(SITEMAP_CACHE_KEY, xml, 3600);
      }
      res.type("application/xml").setHeader("Cache-Control", "public, max-age=3600");
      res.send(xml);
    } catch (error) {
      console.error("Sitemap build failed:", error?.message || error);
      res.status(500).type("text/plain").send("Sitemap unavailable");
    }
  });

  // ── Static files (served after API routes) ─────────────────────────────────
  if (clientBuildExists) {
    const indexHtml = require("fs").readFileSync(path.join(DIST_DIR, "index.html"), "utf8");
    const { findProductForLink, resolveProductLink } = require("./utils/productLinkLookup");
    const PRODUCT_PAGE = /^\/product\/([^/]+)\/?$/;
    const ONDEMAND_PAGE = /^\/ondemand\/([^/]+)\/?$/;
    const ONDEMAND_NOT_PRODUCTS = new Set(["courses", "review", "checkout"]);

    // OnDemand product pages: an old id link moves to the readable link; previews show the product
    const resolveOnDemandPage = async (key) => {
      if (!dbConnected || ONDEMAND_NOT_PRODUCTS.has(key)) return null;
      const cacheKey = `seo:ondemand:${key}`;
      const { appCache } = require("./utils/cache");
      let result = appCache.get(cacheKey);
      if (result === undefined) {
        const OnDemandProduct = require("./models/OnDemandProduct");
        const { productShareInfo } = require("./utils/seo");
        const isObjectId = /^[a-f0-9]{24}$/i.test(key);
        const found = await OnDemandProduct.findOne({ ...(isObjectId ? { _id: key } : { slug: decodeURIComponent(key).toLowerCase() }), isDeleted: { $ne: true }, active: true })
          .select("name slug description aboutPoints image images").lean();
        if (!found) result = { notFound: true };
        else if (isObjectId && found.slug) result = { redirect: `/ondemand/${encodeURIComponent(found.slug)}` };
        else result = { canonicalPath: `/ondemand/${encodeURIComponent(found.slug || key)}`, share: productShareInfo({ ...found, aboutProduct: found.aboutPoints }) };
        appCache.set(cacheKey, result, 120);
      }
      return result;
    };

    // Product pages: old ids, old site numbers and earlier link names get a
    // permanent redirect to the current link name, and the canonical uses it
    const resolveProductPage = async (key) => {
      if (!dbConnected) return null;
      const cacheKey = `seo:product:${key}`;
      const { appCache } = require("./utils/cache");
      let result = appCache.get(cacheKey);
      if (!result) {
        const Product = require("./models/Product");
        result = resolveProductLink(await findProductForLink(Product, key), key);
        appCache.set(cacheKey, result, 120);
      }
      return result;
    };

    const sendIndexHtml = async (req, res) => {
      let seo = {};
      let status = 200;
      const productMatch = req.path.match(PRODUCT_PAGE);
      if (!isKnownPagePath(req.path)) {
        // Missing page: the app still shows "page not found", with a real 404 status
        seo = { noindex: "hard" };
        status = 404;
      } else if (req.path.match(ONDEMAND_PAGE) && !ONDEMAND_NOT_PRODUCTS.has(req.path.match(ONDEMAND_PAGE)[1])) {
        try {
          const resolved = await resolveOnDemandPage(req.path.match(ONDEMAND_PAGE)[1]);
          if (resolved?.redirect) {
            const query = new URLSearchParams(req.query).toString();
            return res.redirect(301, `${resolved.redirect}${query ? `?${query}` : ""}`);
          }
          if (resolved?.notFound) {
            seo = { noindex: "hard" };
            status = 404;
          } else if (resolved) {
            seo = { canonicalPath: resolved.canonicalPath, share: resolved.share };
          }
        } catch (error) {
          console.error("OnDemand link lookup failed:", error?.message || error);
        }
      } else if (productMatch) {
        try {
          const resolved = await resolveProductPage(productMatch[1]);
          if (resolved?.redirect) {
            const params = new URLSearchParams(req.query);
            params.delete("v"); // old site added ?v=... to its links
            const query = params.toString();
            return res.redirect(301, `${resolved.redirect}${query ? `?${query}` : ""}`);
          }
          if (resolved?.notFound) {
            seo = { noindex: "hard" };
            status = 404;
          } else if (resolved) {
            seo = { canonicalPath: resolved.canonicalPath, noindex: resolved.noindex, share: resolved.share };
          }
        } catch (error) {
          console.error("Product link lookup failed:", error?.message || error);
        }
      }
      // Relative image paths are files on this server, so link previews fetch them from here
      const assetOrigin = `${req.protocol}://${req.get("host")}`;
      const { html, indexable } = injectSeoTags(indexHtml, { pathname: req.path, hostname: req.hostname, assetOrigin, ...seo });
      res.setHeader("Cache-Control", "no-cache");
      if (!indexable) res.setHeader("X-Robots-Tag", "noindex, follow");
      res.status(status).type("html").send(html);
    };

    app.use(express.static(DIST_DIR, {
      index: false,            // "/" goes to sendIndexHtml so it gets its SEO tags
      maxAge: "7d",            // cache static assets for 7 days in browser
      etag: true,
      lastModified: true,
      setHeaders: (res, filePath) => {
        if (path.basename(filePath) === "index.html") {
          // Always check for a new build, so a deploy never leaves visitors on an
          // old page that points at deleted assets
          res.setHeader("Cache-Control", "no-cache");
        } else if (filePath.startsWith(path.join(DIST_DIR, "assets") + path.sep)) {
          // Vite names these files by content hash, so they never change in place
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        }
      }
    }));

    app.get(/^\/(?!api).*/, sendIndexHtml);
  } else {
    app.get("/", (req, res) => {
      res.send(`API is running (worker ${process.pid})`);
    });
  }

  // ── Global error handler ────────────────────────────────────────────────────
  app.use((error, req, res, next) => {
    console.error("Unhandled request error:", error?.stack || error?.message || error);
    if (res.headersSent) return next(error);
    const status = Number(error?.status || error?.statusCode || 500);
    return res.status(status >= 100 && status < 600 ? status : 500).json({
      message: status >= 500 ? "Internal server error" : (error?.message || "An error occurred")
    });
  });

  // ── MongoDB connection ──────────────────────────────────────────────────────
  if (!isValidMongoUri(process.env.MONGO_URI)) {
    console.error("Invalid MONGO_URI in backend/.env. Use a full URI starting with mongodb:// or mongodb+srv://");
  }

  async function connectToDatabase() {
    if (!isValidMongoUri(process.env.MONGO_URI)) { dbConnected = false; return; }
    if (isConnecting || dbConnected) return;
    isConnecting = true;

    try {
      await mongoose.connect(process.env.MONGO_URI, {
        serverSelectionTimeoutMS: 8000,
        socketTimeoutMS: 45000,
        // 3. Increased connection pool — default was 5, now 50
        //    Allows 50 parallel DB operations instead of queuing at 5
        maxPoolSize: 50,
        minPoolSize: 5,
        // Heartbeat keeps connections warm and detects stale ones
        heartbeatFrequencyMS: 10000
      });
      dbConnected = true;
      console.log(`[Worker ${process.pid}] MongoDB connected (${mongoose.connection?.name || "unknown-db"})`);
    } catch (error) {
      dbConnected = false;
      console.error(`[Worker ${process.pid}] MongoDB connection failed:`, error.message);
    } finally {
      isConnecting = false;
    }
  }

  connectToDatabase();
  initVapid();
  initWishlistScheduler();
  initPaymentReconciler();
  initMailmodoScheduler();
  initFxRateScheduler();

  // Retry connection if disconnected
  setInterval(() => {
    if (!dbConnected) connectToDatabase();
  }, 10000);

  mongoose.connection.on("disconnected", () => { dbConnected = false; console.warn(`[Worker ${process.pid}] MongoDB disconnected`); });
  mongoose.connection.on("reconnected", () => { dbConnected = true;  console.log(`[Worker ${process.pid}] MongoDB reconnected`); });
  mongoose.connection.on("error", (error) => { dbConnected = false; console.error(`[Worker ${process.pid}] MongoDB error:`, error.message); });

  // ── HTTP server ─────────────────────────────────────────────────────────────
  const server = app.listen(PORT, () => {
    console.log(`[Worker ${process.pid}] Server running on port ${PORT}`);
    const nodeCheck = checkNodeVersion();
    if (!nodeCheck.ok) {
      console.warn(`[Security] ${nodeCheck.message}`);
    }
  });

  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
  server.requestTimeout = 120000;

  server.on("error", (error) => {
    console.error("HTTP server error:", error?.stack || error?.message || error);
  });

  // ── Process guards ──────────────────────────────────────────────────────────
  process.on("unhandledRejection", (reason) => {
    console.error("Unhandled promise rejection:", reason?.stack || reason?.message || reason);
  });

  process.on("uncaughtException", (error) => {
    console.error("Uncaught exception — exiting:", error?.stack || error?.message || error);
    server.close(() => process.exit(1));
    setTimeout(() => process.exit(1), 10000).unref();
  });

  async function shutdown(signal) {
    console.log(`[Worker ${process.pid}] ${signal} received. Shutting down gracefully.`);
    try {
      await mongoose.connection.close();
      await new Promise((resolve) => server.close(resolve));
    } finally {
      process.exit(0);
    }
  }

  process.on("SIGINT",  () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}
