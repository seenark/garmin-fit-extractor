const CHUNK_RELOAD_KEY = "rg-chunk-reload";
export const CHUNK_RELOAD_GUARD_MS = 30_000;

/** A missing chunk after a deploy is fixed by one reload; a second failure inside the guard window means the chunk is truly gone. */
export const shouldReload = (lastReloadAt: number | null, now: number) =>
  lastReloadAt === null || !(now - lastReloadAt < CHUNK_RELOAD_GUARD_MS);

/** Vite's `vite:preloadError` handler: reloads at most once per guard window, otherwise lets the error reach the route error screen. */
export function onPreloadError(event: Event) {
  const stored = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY));
  const now = Date.now();
  if (!shouldReload(stored > 0 ? stored : null, now)) return;
  sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
  event.preventDefault();
  window.location.reload();
}
