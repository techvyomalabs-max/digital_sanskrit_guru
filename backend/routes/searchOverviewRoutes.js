const express = require("express");
const rateLimit = require("express-rate-limit");
const { perWorker } = require("../utils/workerCount");
const { overviewQuery, publicReferences, relatedReferences } = require("../utils/searchOverview.mjs");

const router = express.Router();

// Each lookup has its own quota and deadline. A slow or unavailable answer
// must never delay catalogue navigation.
function lookup(path, upstream, timeout, getToken, payload, project) {
  const limit = rateLimit({
    windowMs: 60_000,
    max: perWorker(12),
    standardHeaders: true,
    legacyHeaders: false
  });
  router.post(path, limit, async (req, res) => {
    res.set("Cache-Control", "no-store");
    const token = getToken();
    const query = overviewQuery(req.body?.query);
    if (!token || !req.is("application/json") || !query) return res.status(204).end();

    const controller = new AbortController();
    res.on("close", () => controller.abort());
    try {
      const response = await fetch("https://cross-platform-chatbot.ai.vyoma.org/v1/" + upstream, {
        method: "POST",
        redirect: "error",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
        body: JSON.stringify({ platform_id: "dsg", ...payload(query) }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)])
      });
      const result = response.ok && project(await response.json());
      return result ? res.json(result) : res.status(204).end();
    } catch {
      // Never expose provider errors, secrets or visitors' search terms.
      if (!res.destroyed) return res.status(204).end();
    } finally {
      controller.abort();
    }
  });
}

const overviewToken = () => process.env.VYOMA_SEARCH_OVERVIEW_TOKEN?.trim();

lookup("/related", "search", 4000,
  () => process.env.VYOMA_RELATED_SEARCH_TOKEN?.trim() || overviewToken(),
  query => ({ query, mode: "related" }),
  hits => {
    const related = relatedReferences(hits);
    return related.length ? { related } : null;
  });

// The search service decides which titles are navigation. Never retry a
// missing overview through chat or promote related hits to citations.
lookup("/overview", "search/overview", 12000, overviewToken, query => ({ query }), answer => {
  const message = typeof answer?.overview === "string" && answer.overview.trim();
  if (answer?.status !== "ready" || !message || message.length > 4000) return null;
  const sources = publicReferences(answer.sources).slice(0, 5);
  return sources.length ? { message, sources } : null;
});

module.exports = router;
