import { useEffect, useState } from "react";
import { apiBaseUrl } from "../lib/api";
import { LEARNERS_WORLDWIDE, SANSKRIT_COURSES } from "../data/communityStats";

// Learner and course counts as Sanskrit From Home shows them (via our backend), with the built-in numbers
// from data/communityStats.js until they arrive, or if they aren't available.
const FALLBACK = { learners: LEARNERS_WORLDWIDE, courses: SANSKRIT_COURSES };
let statsPromise = null;
let loadedStats = null;

const validCount = (value) => (Number.isFinite(value) && value > 0 ? Math.round(value) : null);

function loadCommunityStats() {
  if (!statsPromise) {
    statsPromise = fetch(`${apiBaseUrl || ""}/api/community-stats`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        loadedStats = {
          learners: validCount(data?.learners) ?? FALLBACK.learners,
          courses: validCount(data?.courses) ?? FALLBACK.courses
        };
        return loadedStats;
      })
      .catch(() => {
        statsPromise = null; // try again on the next page that needs it
        return FALLBACK;
      });
  }
  return statsPromise;
}

export function useCommunityStats() {
  const [stats, setStats] = useState(() => loadedStats || FALLBACK);

  useEffect(() => {
    let active = true;
    loadCommunityStats().then((next) => {
      if (active) setStats(next);
    });
    return () => {
      active = false;
    };
  }, []);

  return stats;
}
