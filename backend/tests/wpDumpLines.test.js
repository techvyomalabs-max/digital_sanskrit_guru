const test = require("node:test");
const assert = require("node:assert/strict");
const { createDumpLineCleaner } = require("../utils/wpDumpLines");

const run = (lines, onSkip) => {
  const clean = createDumpLineCleaner(onSkip);
  return lines.map((l) => clean(l)).filter((l) => l !== null);
};

test("leaves out Wordfence tables and keeps the tables around them", () => {
  const skipped = [];
  const out = run([
    "-- Table structure for table `wp_wc_orders`", "CREATE TABLE `wp_wc_orders` (", ");", "INSERT INTO `wp_wc_orders` VALUES", "(1);",
    "-- Table structure for table `wp_wfblockediplog`", "CREATE TABLE `wp_wfblockediplog` (", "  `IP` binary(16) NOT NULL DEFAULT x AS `00`,", ");", "INSERT INTO `wp_wfblockediplog` VALUES", "('a');",
    "-- Table structure for table `wp_woocommerce_order_items`", "CREATE TABLE `wp_woocommerce_order_items` (", ");",
    "-- Dump completed on 2026-12-31"
  ], (t) => skipped.push(t));
  assert.deepEqual(skipped, ["wp_wfblockediplog"]);
  assert.ok(!out.some((l) => l.includes("wfblocked") || l === "('a');"));
  assert.equal(out.length, 9);
});

test("fixes binary defaults in column definitions but never in data rows", () => {
  const data = "(1,'DEFAULT x AS `00`');";
  assert.deepEqual(run(["  `IP` binary(2) NOT NULL DEFAULT x AS `0000`,", data]), ["  `IP` binary(2) NOT NULL DEFAULT x'0000',", data]);
});

test("removes the sandbox line and replaces MariaDB-only collations", () => {
  assert.deepEqual(run(["/*M!999999\\- enable the sandbox mode */ ", ") COLLATE=utf8mb4_uca1400_ai_ci;"]), [") COLLATE=utf8mb4_unicode_ci;"]);
});
