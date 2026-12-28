/**
 * OnDemand on/off switch. OnDemand is on unless ONDEMAND_ENABLED is "false" in backend/.env,
 * so production can carry the OnDemand code while it stays hidden until launch.
 * Read on every call, so tests can change it.
 */
function isOnDemandEnabled() {
  return String(process.env.ONDEMAND_ENABLED ?? "").trim().toLowerCase() !== "false";
}

// Pages that belong to OnDemand: the shop, its admin pages and the print shop
const ONDEMAND_PAGE_PATH = /^\/(?:ondemand(?:\/|$)|admin\/ondemand(?:\/|$)|admin\/print-queue$|admin\/printer-activity$)/;

const isOnDemandPagePath = (path) => ONDEMAND_PAGE_PATH.test(String(path || ""));

module.exports = { isOnDemandEnabled, isOnDemandPagePath };
