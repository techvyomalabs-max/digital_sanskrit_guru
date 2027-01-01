const express = require("express");
const { getCommunityStats } = require("../utils/edmingleStats");

const router = express.Router();

// Public: learner and course counts for the Home and About Us pages.
// { learners, courses, updatedAt } from Edmingle, or { learners: null, courses: null }
// when it isn't available (the pages then show their built-in numbers).
router.get("/", async (req, res) => {
  try {
    const stats = await getCommunityStats();
    // Real numbers can be kept for an hour; "not available yet" only briefly
    res.setHeader("Cache-Control", stats ? "public, max-age=3600" : "public, max-age=300");
    if (!stats) return res.json({ learners: null, courses: null, updatedAt: null });
    return res.json({ learners: stats.learners, courses: stats.courses, updatedAt: stats.fetchedAt });
  } catch {
    res.setHeader("Cache-Control", "no-store");
    return res.json({ learners: null, courses: null, updatedAt: null });
  }
});

module.exports = router;
