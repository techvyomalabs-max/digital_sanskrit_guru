const express = require("express");
const rateLimit = require("express-rate-limit");
const { perWorker } = require("../utils/workerCount");
const { overviewQuery, publicReferences } = require("../utils/searchOverview.mjs");

const router = express.Router();
const limit = rateLimit({
  windowMs: 60_000,
  max: perWorker(12),
  standardHeaders: true,
  legacyHeaders: false
});

async function request(path, body, token, signal) {
  const response = await fetch("https://cross-platform-chatbot.ai.vyoma.org/v1/" + path, {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify({ platform_id: "dsg", ...body }),
    signal
  });
  if (!response.ok) return null;
  return response.json();
}

router.post("/", limit, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const token = process.env.VYOMA_SEARCH_OVERVIEW_TOKEN?.trim();
  const query = overviewQuery(req.body?.query);
  if (!token || !req.is("application/json") || !query) return res.status(204).end();

  // Keep search independent of the chat widget, visitor identity and order history.
  const controller = new AbortController();
  res.on("close", () => controller.abort());
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
  try {
    // Other sites are optional reading. A catalogue hit never counts as evidence
    // for a generated answer, even if it happens to match the same title.
    const related = request("search", { query, mode: "search" }, token,
      AbortSignal.any([signal, AbortSignal.timeout(1800)])).catch(() => null);
    const answer = await request("chat", { message: query }, token, signal);
    const message = typeof answer?.message === "string" && answer.message.trim();
    if (answer?.status !== "ready" || !message || message.length > 4000) return res.status(204).end();

    const sources = publicReferences([
      ...(Array.isArray(answer.sources) ? answer.sources : []),
      ...(Array.isArray(answer.cards) ? answer.cards : [])
    ]).slice(0, 6);
    if (!sources.length) return res.status(204).end();
    const otherSites = publicReferences(await related)
      .filter(ref => ref.platform_id !== "dsg" && !sources.some(source => source.url === ref.url))
      .slice(0, 2);
    return res.json({ message, sources, related: otherSites });
  } catch {
    // Never expose provider errors, secrets or visitors' search terms.
    if (!res.destroyed) return res.status(204).end();
  } finally {
    controller.abort();
  }
});

module.exports = router;
