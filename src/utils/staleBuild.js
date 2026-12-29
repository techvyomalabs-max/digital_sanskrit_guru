// After a new release, a tab that was already open (or a cached index page) can ask for
// page files that the release deleted. Reloading once fetches the new page and its files.
const CHUNK_RELOAD_KEY = "dsg-chunk-reload-at";

export function isStaleBuildError(error) {
  return /dynamically imported module|Importing a module script failed|Loading chunk|ChunkLoadError|Unable to preload CSS|error loading dynamically/i.test(
    String(error?.message || error)
  );
}

// Reloads at most once every 30 seconds, so a real outage can't cause a reload loop.
export function reloadOnceForNewBuild() {
  try {
    const lastReload = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
    if (Date.now() - lastReload < 30000) return false;
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}
