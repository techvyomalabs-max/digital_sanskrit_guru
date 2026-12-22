// In its own small file so the app can check this without loading the chat code.
// The widget is shown in local development, and on a deployed site only when
// VITE_CHATBOT_ENABLED is "true".
export const isChatbotEnabled =
  Boolean(import.meta.env.DEV) || String(import.meta.env.VITE_CHATBOT_ENABLED || "") === "true";

// Search has a separate rollout and uses the store backend, even in development.
export const isSearchOverviewEnabled = import.meta.env.VITE_SEARCH_OVERVIEW_ENABLED === "true";

// Existing overview deployments get related results too. A site can also
// enable catalogue links alone, with no chat requests or chat credential.
export const isRelatedSearchEnabled = isSearchOverviewEnabled || import.meta.env.VITE_RELATED_SEARCH_ENABLED === "true";
