// OnDemand on/off switch, set at build time. OnDemand is on unless VITE_ONDEMAND_ENABLED is
// "false" in .env, so production can carry the code while it stays hidden until launch.
// Pair it with ONDEMAND_ENABLED in backend/.env, which turns off the OnDemand API.
export const isOnDemandEnabled = String(import.meta.env.VITE_ONDEMAND_ENABLED ?? "").trim().toLowerCase() !== "false";
