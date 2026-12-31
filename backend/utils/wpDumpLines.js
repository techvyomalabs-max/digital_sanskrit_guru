// Cleans a MariaDB dump line by line so that MySQL 8 can load it (used by scripts/import-sql.js).

// Wordfence (security plugin) logs: not needed by any DSG script
const SKIPPED_TABLE = /_wf[a-z]/i;
const SECTION_START = /^-- (Table structure for table|Temporary table structure for view|Final view structure for view|Dumping routines|Dumping events|Dump completed)(?: `([^`]+)`)?/;

// Returns a function: give it each line in order; it returns the line to load, or null to leave it out
function createDumpLineCleaner(onSkipTable = () => {}) {
  let skipping = false;
  return (input) => {
    const section = SECTION_START.exec(input);
    if (section) {
      skipping = section[1] === "Table structure for table" && SKIPPED_TABLE.test(section[2] || "");
      if (skipping) onSkipTable(section[2]);
    }
    if (skipping) return null;
    // Newer MariaDB dumps start with a "sandbox mode" line that the MySQL client rejects
    if (input.startsWith("/*M!999999\\- enable the sandbox mode")) return null;

    let line = input;
    if (line.includes("_uca1400_ai_ci")) {
      line = line
        .replace(/utf8mb3_uca1400_ai_ci/g, "utf8_general_ci")
        .replace(/utf8mb4_uca1400_ai_ci/g, "utf8mb4_unicode_ci")
        .replace(/_uca1400_ai_ci/g, "_unicode_ci");
    }
    // Column definitions only: MariaDB can write a binary default as  DEFAULT x AS `0000`
    if (/^\s+`/.test(line)) line = line.replace(/\bDEFAULT x AS `([0-9a-f]*)`/i, "DEFAULT x'$1'");
    return line;
  };
}

module.exports = { createDumpLineCleaner };
