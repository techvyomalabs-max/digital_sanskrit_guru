/*
 * Catch up DSG 2.0 with the old WordPress shop: add the WooCommerce orders and customer
 * accounts created since a date that DSG doesn't have yet.
 *
 * SAFE BY DESIGN
 * - Dry run by default: it only counts and prints. Nothing is written without --apply.
 * - Only ever ADDS. An order already in the WP Archive (same WordPress order number) or a
 *   customer already in DSG (same email) is left exactly as it is: no overwrite.
 * - Writes only to the WP Archive (WpOrder) and to customer accounts (User). It never
 *   touches DSG orders, products, reviews or finance.
 * - Reads orders from both WooCommerce storages (classic wp_posts and HPOS wp_wc_orders).
 *
 * BEFORE RUNNING
 *   1. Load the WordPress backup into local MySQL as `wp_old_export`:
 *        node backend/scripts/import-sql.js "C:\path\to\wp-db-2026-12-31.sql.gz"
 *   2. Point MONGO_URI at the database to update (staging first!). It overrides backend/.env.
 *
 * RUN (PowerShell)
 *   $env:MYSQL_PASSWORD="..."            # local MySQL root password
 *   $env:MONGO_URI="mongodb+srv://..."   # staging (DSG2) first; production only on launch day
 *   node backend/scripts/wp-catchup.js --since=2026-08-14             # dry run: shows what it would add
 *   node backend/scripts/wp-catchup.js --since=2026-08-14 --apply     # really adds
 *
 * OPTIONS
 *   --since=YYYY-MM-DD   required; orders and customers created on or after this day (GMT)
 *   --apply              write; without it nothing is written
 *   --prefix=wp_         WordPress table prefix (or env WP_TABLE_PREFIX); default wp_
 *   --skip-customers     don't add customer accounts
 *   MYSQL_HOST / MYSQL_PORT / MYSQL_USER / MYSQL_DB  (defaults 127.0.0.1 / 3306 / root / wp_old_export)
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });
const mysql = require("mysql2/promise");
const mongoose = require("mongoose");
const WpOrder = require("../models/WpOrder");
const Product = require("../models/Product");
const User = require("../models/User");
const {
  isRealOrderStatus,
  orderFromPostMeta,
  orderFromHpos,
  buildWpOrderDoc,
  buildCustomerDoc,
  insertOnly
} = require("../utils/wpCatchup");

function readArgs(argv) {
  const args = { apply: false, skipCustomers: false, since: "", prefix: process.env.WP_TABLE_PREFIX || "wp_" };
  for (const raw of argv) {
    if (raw === "--apply") args.apply = true;
    else if (raw === "--skip-customers") args.skipCustomers = true;
    else if (raw.startsWith("--since=")) args.since = raw.slice(8).trim();
    else if (raw.startsWith("--prefix=")) args.prefix = raw.slice(9).trim();
    else {
      console.error(`Unknown option: ${raw}`);
      process.exit(1);
    }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(args.since)) {
    console.error("Give the start date: --since=YYYY-MM-DD (for example --since=2026-08-14)");
    process.exit(1);
  }
  if (!/^[A-Za-z0-9_]+$/.test(args.prefix)) {
    console.error("The table prefix may only contain letters, digits and _");
    process.exit(1);
  }
  return args;
}

const chunked = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));
const inr = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

async function tableExists(conn, table) {
  const [rows] = await conn.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?", [table]);
  return Number(rows[0]?.n || 0) > 0;
}

async function main() {
  const args = readArgs(process.argv.slice(2));
  const p = args.prefix;
  const since = `${args.since} 00:00:00`;

  if (!process.env.MYSQL_PASSWORD) {
    console.error("Set MYSQL_PASSWORD (the local MySQL password) before running this script.");
    process.exit(1);
  }
  if (!process.env.MONGO_URI) {
    console.error("Set MONGO_URI to the database to update.");
    process.exit(1);
  }

  const mongoHost = (() => {
    try {
      return new URL(process.env.MONGO_URI.replace(/^mongodb(\+srv)?:\/\//, "http://")).host;
    } catch {
      return "(unreadable)";
    }
  })();
  await mongoose.connect(process.env.MONGO_URI);
  const conn = await mysql.createConnection({
    host: process.env.MYSQL_HOST || "127.0.0.1",
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || "root",
    password: process.env.MYSQL_PASSWORD,
    database: process.env.MYSQL_DB || "wp_old_export",
    dateStrings: true
  });

  console.log("==================================================================");
  console.log(args.apply ? "  WordPress catch-up: APPLYING (writes)" : "  WordPress catch-up: DRY RUN (nothing is written)");
  console.log(`  From:  MySQL ${process.env.MYSQL_DB || "wp_old_export"} (tables ${p}*)`);
  console.log(`  To:    MongoDB database "${mongoose.connection.name}" on ${mongoHost}`);
  console.log(`  Since: ${args.since} (GMT)`);
  console.log("==================================================================\n");

  try {
    if (!(await tableExists(conn, `${p}posts`))) {
      throw new Error(`Table ${p}posts not found. Check the table prefix (wp-config.php $table_prefix) with --prefix=`);
    }

    // ── 1. Orders since the date, from both storages ─────────────────────────────
    const [postRows] = await conn.query(
      `SELECT ID, post_status, post_date_gmt, post_date FROM \`${p}posts\`
       WHERE post_type = 'shop_order' AND post_date_gmt >= ?`,
      [since]
    );
    const byId = new Map();
    if (postRows.length) {
      const ids = postRows.map((r) => r.ID);
      const metaById = new Map();
      for (const part of chunked(ids, 1000)) {
        const [metaRows] = await conn.query(`SELECT post_id, meta_key, meta_value FROM \`${p}postmeta\` WHERE post_id IN (?)`, [part]);
        for (const m of metaRows) {
          if (!metaById.has(m.post_id)) metaById.set(m.post_id, {});
          metaById.get(m.post_id)[m.meta_key] = m.meta_value;
        }
      }
      for (const row of postRows) byId.set(Number(row.ID), orderFromPostMeta(row, metaById.get(row.ID)));
    }

    let hposCount = 0;
    if (await tableExists(conn, `${p}wc_orders`)) {
      const [hposRows] = await conn.query(
        `SELECT * FROM \`${p}wc_orders\` WHERE type = 'shop_order' AND date_created_gmt >= ?`,
        [since]
      );
      hposCount = hposRows.length;
      if (hposRows.length) {
        const ids = hposRows.map((r) => r.id);
        const addresses = new Map();
        const operational = new Map();
        for (const part of chunked(ids, 1000)) {
          if (await tableExists(conn, `${p}wc_order_addresses`)) {
            const [rows] = await conn.query(`SELECT * FROM \`${p}wc_order_addresses\` WHERE order_id IN (?)`, [part]);
            for (const r of rows) {
              if (!addresses.has(r.order_id)) addresses.set(r.order_id, []);
              addresses.get(r.order_id).push(r);
            }
          }
          if (await tableExists(conn, `${p}wc_order_operational_data`)) {
            const [rows] = await conn.query(`SELECT * FROM \`${p}wc_order_operational_data\` WHERE order_id IN (?)`, [part]);
            for (const r of rows) operational.set(r.order_id, r);
          }
        }
        // HPOS is WooCommerce's newer, authoritative storage: it wins when an order is in both
        for (const row of hposRows) byId.set(Number(row.id), orderFromHpos(row, addresses.get(row.id), operational.get(row.id)));
      }
    }

    const allSince = [...byId.values()].filter((o) => isRealOrderStatus(o.status));
    console.log(`Orders on WordPress since ${args.since}: ${allSince.length}  (classic storage ${postRows.length}, HPOS ${hposCount})`);

    // ── 2. Leave out orders DSG already has ──────────────────────────────────────
    const existing = new Set();
    for (const part of chunked(allSince.map((o) => o.id), 2000)) {
      const found = await WpOrder.find({ wpOrderId: { $in: part } }).select("wpOrderId").lean();
      for (const f of found) existing.add(Number(f.wpOrderId));
    }
    const toAdd = allSince.filter((o) => !existing.has(o.id));
    console.log(`Already in DSG's WP Archive: ${existing.size}`);
    console.log(`To add: ${toAdd.length}`);

    // ── 3. Customer accounts since the date ──────────────────────────────────────
    let customersToAdd = [];
    if (!args.skipCustomers) {
      const [userRows] = await conn.query(
        `SELECT ID, user_login, user_email, user_registered, display_name FROM \`${p}users\` WHERE user_registered >= ?`,
        [since]
      );
      const metaById = new Map();
      if (userRows.length) {
        for (const part of chunked(userRows.map((u) => u.ID), 1000)) {
          const [rows] = await conn.query(
            `SELECT user_id, meta_key, meta_value FROM \`${p}usermeta\`
             WHERE user_id IN (?) AND meta_key IN ('first_name','last_name','billing_phone')`,
            [part]
          );
          for (const m of rows) {
            if (!metaById.has(m.user_id)) metaById.set(m.user_id, {});
            metaById.get(m.user_id)[m.meta_key] = m.meta_value;
          }
        }
      }
      const docs = userRows.map((u) => buildCustomerDoc(u, metaById.get(u.ID))).filter(Boolean);
      const emails = [...new Set(docs.map((d) => d.email))];
      const known = new Set();
      for (const part of chunked(emails, 2000)) {
        const found = await User.find({ email: { $in: part } }).select("email").lean();
        for (const f of found) known.add(String(f.email).toLowerCase());
      }
      const seen = new Set();
      customersToAdd = docs.filter((d) => !known.has(d.email) && !seen.has(d.email) && seen.add(d.email));
      console.log(`\nCustomers registered on WordPress since ${args.since}: ${userRows.length}`);
      console.log(`Already have a DSG account: ${known.size}`);
      console.log(`Customer accounts to add: ${customersToAdd.length}  (they sign in with "Forgot password")`);
    }

    if (args.apply && customersToAdd.length) {
      for (const part of chunked(customersToAdd, 500)) {
        await User.bulkWrite(part.map((d) => insertOnly({ email: d.email }, d)), { ordered: false });
      }
      console.log(`✅ Added ${customersToAdd.length} customer accounts`);
    }

    // ── 4. Build the archive orders ──────────────────────────────────────────────
    const wpProductIds = new Set();
    const lineItemsById = new Map();
    const couponById = new Map();
    for (const part of chunked(toAdd.map((o) => o.id), 1000)) {
      const [items] = await conn.query(
        `SELECT order_id, product_id, variation_id, product_qty, product_net_revenue, product_gross_revenue
         FROM \`${p}wc_order_product_lookup\` WHERE order_id IN (?)`,
        [part]
      );
      for (const it of items) {
        if (!lineItemsById.has(it.order_id)) lineItemsById.set(it.order_id, []);
        lineItemsById.get(it.order_id).push(it);
        wpProductIds.add(Number(it.product_id));
      }
      if (await tableExists(conn, `${p}woocommerce_order_items`)) {
        const [coupons] = await conn.query(
          `SELECT order_id, order_item_name FROM \`${p}woocommerce_order_items\`
           WHERE order_item_type = 'coupon' AND order_id IN (?)`,
          [part]
        );
        for (const c of coupons) if (!couponById.has(c.order_id)) couponById.set(c.order_id, c.order_item_name);
      }
    }

    const wpTitles = new Map();
    if (wpProductIds.size) {
      const [rows] = await conn.query(`SELECT ID, post_title FROM \`${p}posts\` WHERE ID IN (?)`, [[...wpProductIds]]);
      for (const r of rows) wpTitles.set(Number(r.ID), String(r.post_title || "").trim());
    }
    const dsgProducts = await Product.find({}).select("_id name image isDigital wpProductId").lean();
    const products = { byWpId: new Map(), byTitle: new Map() };
    for (const pr of dsgProducts) {
      if (pr.wpProductId) products.byWpId.set(Number(pr.wpProductId), pr);
      if (pr.name) products.byTitle.set(pr.name.toLowerCase().trim(), pr);
    }

    const users = await User.find({}).select("_id email").lean();
    const usersByEmail = new Map(users.filter((u) => u.email).map((u) => [String(u.email).toLowerCase().trim(), u._id]));
    if (!args.apply) for (const c of customersToAdd) usersByEmail.set(c.email, "(new account)");

    const docs = toAdd.map((o) =>
      buildWpOrderDoc({ ...o, couponCode: couponById.get(o.id) || "" }, lineItemsById.get(o.id), { products, wpTitles, usersByEmail })
    );

    const byStatus = {};
    let total = 0;
    let withAccount = 0;
    let unmatchedItems = 0;
    for (const d of docs) {
      byStatus[d.status] = (byStatus[d.status] || 0) + 1;
      if (d.paymentStatus === "Paid") total += Number(d.total || 0);
      if (d.user) withAccount += 1;
      unmatchedItems += d.items.filter((it) => !it.product).length;
    }
    if (docs.length) {
      const dates = docs.map((d) => d.wpCreatedAt).filter(Boolean).sort((a, b) => a - b);
      console.log(`\nOrders to add: ${docs.length}`);
      console.log(`  Dates: ${dates[0]?.toISOString().slice(0, 10)} to ${dates[dates.length - 1]?.toISOString().slice(0, 10)}`);
      console.log(`  By status: ${Object.entries(byStatus).map(([k, v]) => `${k} ${v}`).join(", ")}`);
      console.log(`  Paid total: ${inr(total)}`);
      console.log(`  Will show in a customer's My Orders: ${withAccount} of ${docs.length}`);
      console.log(`  Items with no matching DSG product (shown by name only): ${unmatchedItems}`);
      console.log(`  First few: ${docs.slice(0, 5).map((d) => `#${d.wpOrderId} ${d.billingEmail || "-"} ${inr(d.total)}`).join(" | ")}`);
    }

    if (args.apply && docs.length) {
      for (const part of chunked(docs, 500)) {
        const plain = part.map((d) => ({ ...d, user: d.user && d.user !== "(new account)" ? d.user : null }));
        await WpOrder.bulkWrite(plain.map((d) => insertOnly({ wpOrderId: d.wpOrderId }, d)), { ordered: false });
      }
      console.log(`✅ Added ${docs.length} orders to the WP Archive`);
    }

    // ── 5. Link archive orders that have no customer yet (never changes an existing link) ─
    const unlinked = await WpOrder.find({ user: null, billingEmail: { $nin: ["", null] } }).select("_id billingEmail").lean();
    const links = unlinked
      .map((o) => ({ id: o._id, user: usersByEmail.get(String(o.billingEmail).toLowerCase().trim()) }))
      .filter((l) => l.user && l.user !== "(new account)");
    console.log(`\nArchive orders without a customer that can now be linked by email: ${links.length}`);
    if (args.apply && links.length) {
      for (const part of chunked(links, 1000)) {
        await WpOrder.bulkWrite(
          part.map((l) => ({ updateOne: { filter: { _id: l.id, user: null }, update: { $set: { user: l.user } } } })),
          { ordered: false }
        );
      }
      console.log(`✅ Linked ${links.length} orders`);
    }

    console.log(args.apply ? "\nDone." : "\nDry run only: nothing was written. Add --apply to make these changes.");
  } finally {
    await conn.end();
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error("❌", err.message);
  process.exit(1);
});
