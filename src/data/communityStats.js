// DSG's public figures. Learners and courses now come live from Edmingle (see
// hooks/useCommunityStats.js and backend/utils/edmingleStats.js); the two numbers below
// are only shown until that answer arrives, or if Edmingle isn't set up or is down.
export const LEARNERS_WORLDWIDE = 165000;
export const SANSKRIT_COURSES = 500;
// Our Mission on the About Us page
export const MISSION_LEARNERS = 1000000;
export const VYOMA_FOUNDED_YEAR = 2012;

// Indian digit grouping, e.g. 165000 -> "1,65,000"
export const formatCount = (value) => Math.round(value).toLocaleString("en-IN");

// Whole years since Vyoma started, e.g. 14 in 2026
export const yearsSinceFounding = (now = new Date()) => now.getFullYear() - VYOMA_FOUNDED_YEAR;
