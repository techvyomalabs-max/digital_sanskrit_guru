/*
 * Correct dates on WordPress data that was added to DSG before wp-catchup.js kept them:
 *   1. Archive orders (WpOrder): the paid and delivered dates were the order date. They become
 *      WordPress's own paid and completed dates. All archive orders are checked.
 *   2. Customers (User) registered on WordPress since --since: DSG reads the join date from the
 *      account's _id, so the account is saved again with an _id from its registration day.
 *   3. With --order-dates only: the order date itself. The first migration (August 2026) read
 *      WordPress's UTC times as Indian time, so its orders are 5½ hours early.
 *
 * SAFE BY DESIGN
 * - Dry run by default: it only counts and prints. Nothing is written without --apply.
 * - Orders: only wpPaidAt, wpDeliveredAt and (with --order-dates) wpCreatedAt change. Never status, amounts or DSG orders.
 * - Customers: only accounts nobody has used (still on the imported password, never signed in,
 *   no Google login, no addresses, not an admin) and that nothing but archive orders points to.
 *   Each one is done in a transaction, so it is either fully changed or not touched.
 * - Running it again changes nothing more.
 *
 * RUN (PowerShell), with the WordPress backup loaded by import-sql.js
 *   $env:MYSQL_PASSWORD = Read-Host "Local MySQL password"
 *   $env:MONGO_URI = Read-Host "STAGING connection string"
 *   node backend/scripts/wp-fix-dates.js --since=2026-08-01             # dry run
 *   node backend/scripts/wp-fix-dates.js --since=2026-08-01 --apply     # really changes them
 *
 * OPTIONS
 *   --order-dates      also correct the order dates
 *   --prefix=wp_       WordPress table prefix
 *   --skip-customers   only correct the orders
 */
const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true });
const mysql = require("mysql2/promise");
const mongoose = require("mongoose");
// Only reading and correcting data: never create collections or indexes from here
mongoose.set("autoIndex", false);
mongoose.set("autoCreate", false);
const MODELS_DIR = path.join(__dirname, "../models");
for (const file of fs.readdirSync(MODELS_DIR)) if (file.endsWith(".js")) require(path.join(MODELS_DIR, file));
const User = require("../models/User");
const WpOrder = require("../models/WpOrder");
const { LEGACY_PASSWORD_HASH, toDate, fromUnix, idForJoinDate, calendarShift } = require("../utils/wpCatchup");

const chunked = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));
const sameTime = (a, b) => (a ? new Date(a).getTime() : 0) === (b ? new Date(b).getTime() : 0);

function readArgs(argv) {
  const args = { apply: false, skipCustomers: false, orderDates: false, since: "", prefix: process.env.WP_TABLE_PREFIX || "wp_" };
  for (const raw of argv) {
    if (raw === "--apply") args.apply = true;
    else if (raw === "--skip-customers") args.skipCustomers = true;
    else if (raw === "--order-dates") args.orderDates = true;
    else if (raw.startsWith("--since=")) args.since = raw.slice(8).trim();
    else if (raw.startsWith("--prefix=")) args.prefix = raw.slice(9).trim();
    else throw new Error(`Unknown option: ${raw}`);
  }
  if (!args.skipCustomers && !/^\d{4}-\d{2}-\d{2}$/.test(args.since)) throw new Error("Give the start date for customers: --since=YYYY-MM-DD");
  if (!/^[A-Za-z0-9_]+$/.test(args.prefix)) throw new Error("The table prefix may only contain letters, digits and _");
  if (!process.env.MYSQL_PASSWORD) throw new Error("Set MYSQL_PASSWORD (the local MySQL password) first.");
  if (!process.env.MONGO_URI) throw new Error("Set MONGO_URI to the database to correct.");
  return args;
}

// Every place in the database that points to a customer, except archive orders
function userReferences() {
  const found = [];
  const walk = (model, schema, prefix) => {
    schema.eachPath((name, type) => {
      const full = prefix + name;
      const inner = type.embeddedSchemaType || type.caster;
      if (type.options?.ref === "User" || inner?.options?.ref === "User") found.push({ model, path: full });
      if (type.schema) walk(model, type.schema, `${full}.`);
    });
  };
  for (const model of Object.values(mongoose.models)) walk(model, model.schema, "");
  return found.filter((r) => !(r.model.modelName === "WpOrder" && r.path === "user"));
}

async function readWpOrderDates(conn, p) {
  const dates = new Map();
  const [posts] = await conn.query(`SELECT ID, post_date_gmt FROM \`${p}posts\` WHERE post_type = 'shop_order'`);
  for (const r of posts) dates.set(Number(r.ID), { created: toDate(r.post_date_gmt), paid: null, completed: null });
  const [metas] = await conn.query(
    `SELECT m.post_id, m.meta_key, m.meta_value FROM \`${p}postmeta\` m JOIN \`${p}posts\` o ON o.ID = m.post_id
     WHERE o.post_type = 'shop_order' AND m.meta_key IN ('_date_paid', '_date_completed')`
  );
  for (const m of metas) dates.get(Number(m.post_id))[m.meta_key === "_date_paid" ? "paid" : "completed"] = fromUnix(m.meta_value);

  // HPOS storage, when the shop uses it, is the authoritative one
  const [tables] = await conn.query(
    "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN (?, ?)",
    [`${p}wc_orders`, `${p}wc_order_operational_data`]
  );
  if (tables.length === 2) {
    const [rows] = await conn.query(
      `SELECT o.id, o.date_created_gmt, d.date_paid_gmt, d.date_completed_gmt FROM \`${p}wc_orders\` o
       JOIN \`${p}wc_order_operational_data\` d ON d.order_id = o.id WHERE o.type = 'shop_order'`
    );
    for (const r of rows) {
      const old = dates.get(Number(r.id)) || {};
      dates.set(Number(r.id), {
        created: toDate(r.date_created_gmt) || old.created || null,
        paid: toDate(r.date_paid_gmt) || old.paid || null,
        completed: toDate(r.date_completed_gmt) || old.completed || null
      });
    }
  }
  return dates;
}

async function fixOrders(conn, args) {
  const wp = await readWpOrderDates(conn, args.prefix);
  const orders = await WpOrder.find({}).select("wpOrderId status paymentStatus wpCreatedAt wpPaidAt wpDeliveredAt").lean();
  const ops = [];
  let delivered = 0;
  let paid = 0;
  let noDate = 0;
  let createdDiffers = 0;
  const gaps = new Map();
  const moved = { day: 0, month: 0, financialYear: 0 };
  for (const o of orders) {
    const d = wp.get(Number(o.wpOrderId));
    if (!d) continue;
    const set = {};
    if (d.created && !sameTime(d.created, o.wpCreatedAt)) {
      createdDiffers += 1;
      if (o.wpCreatedAt) {
        const minutes = Math.round((d.created.getTime() - new Date(o.wpCreatedAt).getTime()) / 60000);
        gaps.set(minutes, (gaps.get(minutes) || 0) + 1);
        const shift = calendarShift(o.wpCreatedAt, d.created);
        for (const key of Object.keys(moved)) if (shift[key]) moved[key] += 1;
      }
      if (args.orderDates) {
        set.wpCreatedAt = d.created;
        // Without a date of their own on WordPress, these were filled from the order date
        if (!d.completed && o.wpDeliveredAt && sameTime(o.wpDeliveredAt, o.wpCreatedAt)) set.wpDeliveredAt = d.created;
        if (!d.paid && o.wpPaidAt && sameTime(o.wpPaidAt, o.wpCreatedAt)) set.wpPaidAt = d.created;
      }
    }
    if (o.status === "Delivered") {
      if (!d.completed) noDate += 1;
      else if (!sameTime(d.completed, o.wpDeliveredAt)) {
        set.wpDeliveredAt = d.completed;
        delivered += 1;
      }
    }
    if (o.paymentStatus === "Paid" && d.paid && !sameTime(d.paid, o.wpPaidAt)) {
      set.wpPaidAt = d.paid;
      paid += 1;
    }
    if (Object.keys(set).length) ops.push({ updateOne: { filter: { _id: o._id }, update: { $set: set }, timestamps: false } });
  }
  console.log(`Archive orders checked: ${orders.length}`);
  console.log(`  Delivered dates to correct: ${delivered}`);
  console.log(`  Paid dates to correct: ${paid}`);
  console.log(`  Delivered orders with no completed date on WordPress (left as they are): ${noDate}`);
  if (args.orderDates) console.log(`  Order dates to correct: ${createdDiffers}`);
  else console.log(`  For information, order dates that differ from WordPress (not changed without --order-dates): ${createdDiffers}`);
  if (createdDiffers) {
    const top = [...gaps].sort((a, b) => b[1] - a[1]);
    const label = (m) => `${Math.floor(Math.abs(m) / 60)}h ${Math.abs(m) % 60}m ${m > 0 ? "too early" : "too late"}`;
    console.log(`    Now ${top.slice(0, 5).map(([m, n]) => `${label(m)}: ${n}`).join(", ")}${top.length > 5 ? `, other gaps: ${top.slice(5).reduce((s, [, n]) => s + n, 0)}` : ""}`);
    console.log(`    Correcting them moves ${moved.day} to another day (India), of which ${moved.month} to another month and ${moved.financialYear} to another financial year`);
  }
  if (args.apply && ops.length) {
    for (const part of chunked(ops, 1000)) await WpOrder.bulkWrite(part, { ordered: false });
    console.log(`✅ Corrected ${ops.length} orders`);
  }
}

const UNUSED_ACCOUNT = {
  password: LEGACY_PASSWORD_HASH,
  lastLoginAt: null,
  isAdmin: { $ne: true },
  isDeleted: { $ne: true },
  googleSub: { $in: [null, ""] },
  "addresses.0": { $exists: false }
};

async function fixCustomers(conn, args) {
  const [rows] = await conn.query(
    `SELECT user_email, user_registered FROM \`${args.prefix}users\` WHERE user_registered >= ?`,
    [`${args.since} 00:00:00`]
  );
  const registered = new Map();
  for (const r of rows) {
    const email = String(r.user_email || "").trim().toLowerCase();
    const date = toDate(r.user_registered);
    if (email && date) registered.set(email, date);
  }
  const accounts = await User.collection
    .find({ email: { $in: [...registered.keys()] } }, { projection: { _id: 1, email: 1 } })
    .toArray();
  // Join dates only ever move back to the registration day, never forward
  const wrong = accounts.filter((a) => a._id.getTimestamp().getTime() - registered.get(a.email).getTime() >= 1000);
  const unused = await User.collection
    .find({ ...UNUSED_ACCOUNT, _id: { $in: wrong.map((a) => a._id) } }, { projection: { _id: 1, email: 1 } })
    .toArray();

  const inUse = new Set();
  const ids = unused.map((a) => a._id);
  if (ids.length) {
    for (const ref of userReferences()) {
      const found = await ref.model.collection.distinct(ref.path, { [ref.path]: { $in: ids } });
      for (const id of found) if (id) inUse.add(String(id));
    }
  }
  const todo = unused.filter((a) => !inUse.has(String(a._id)));
  console.log(`\nCustomers registered on WordPress since ${args.since} with a DSG account: ${accounts.length}`);
  console.log(`  Join date already right: ${accounts.length - wrong.length}`);
  console.log(`  Left alone because the account has been used on DSG: ${wrong.length - todo.length}`);
  console.log(`  Join dates to correct: ${todo.length}`);
  if (!args.apply || !todo.length) return;

  let done = 0;
  for (const account of todo) {
    const session = await mongoose.startSession();
    try {
      let changed = false;
      await session.withTransaction(async () => {
        changed = false;
        // Checked again here, in case the customer signed in a moment ago
        const old = await User.collection.findOne({ ...UNUSED_ACCOUNT, _id: account._id }, { session });
        if (!old) return;
        const newId = new mongoose.Types.ObjectId(idForJoinDate(registered.get(account.email)));
        await User.collection.deleteOne({ _id: old._id }, { session });
        await User.collection.insertOne({ ...old, _id: newId }, { session });
        await WpOrder.collection.updateMany({ user: old._id }, { $set: { user: newId } }, { session });
        changed = true;
      });
      if (changed) done += 1;
    } finally {
      await session.endSession();
    }
  }
  console.log(`✅ Corrected ${done} join dates`);
}

async function main() {
  const args = readArgs(process.argv.slice(2));
  await mongoose.connect(process.env.MONGO_URI);
  let conn;
  try {
    conn = await mysql.createConnection({
      host: process.env.MYSQL_HOST || "127.0.0.1",
      port: Number(process.env.MYSQL_PORT || 3306),
      user: process.env.MYSQL_USER || "root",
      password: process.env.MYSQL_PASSWORD,
      database: process.env.MYSQL_DB || "wp_old_export",
      dateStrings: true
    });
    console.log("==================================================================");
    console.log(args.apply ? "  Correct WordPress dates: APPLYING (writes)" : "  Correct WordPress dates: DRY RUN (nothing is written)");
    console.log(`  To: MongoDB database "${mongoose.connection.name}" on ${mongoose.connection.host}`);
    console.log("==================================================================\n");
    await fixOrders(conn, args);
    if (!args.skipCustomers) await fixCustomers(conn, args);
    console.log(args.apply ? "\nDone." : "\nDry run only: nothing was written. Add --apply to make these changes.");
  } finally {
    if (conn) await conn.end();
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error("❌", err.message);
  process.exit(1);
});
