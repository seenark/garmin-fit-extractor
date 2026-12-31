/**
 * Speculative page data. A route loader starts its page's GET requests while `/auth/me` is still in flight by
 * calling the real API functions through `speculate`. The component's own call of the same function reaches
 * `sharedGet`, which hands it that in-flight request instead of starting a second one. Both sides build the URL
 * in the same API function, so they cannot drift apart.
 *
 * The session cookie is httpOnly, so a non-secret localStorage hint (set when `/auth/me` returned a user,
 * cleared when it does not) decides whether to speculate at all. A visitor without the hint triggers no
 * authenticated request. When `/auth/me` reports nobody, or an account that is not Approved, or the user logs
 * out, every speculative response is dropped unread; components only render data for an approved user.
 *
 * This module imports no API module, so each of them can import `sharedGet` without a cycle.
 */

const HINT_KEY = "rg-session-hint";
const FRESH_MS = 15_000;

interface Speculation { at: number; response: Promise<Response> }
const pending = new Map<string, Speculation>();
let speculating = false;

function hasSessionHint(): boolean {
  try { return localStorage.getItem(HINT_KEY) === "1"; } catch { return false; }
}

/** Called with what `/auth/me` answered; an account that cannot use the data endpoints discards the speculation. */
export function settleSession(user: { status: string } | null): void {
  try {
    if (user) localStorage.setItem(HINT_KEY, "1"); else localStorage.removeItem(HINT_KEY);
  } catch { /* storage unavailable: no hint, no speculation */ }
  if (!user || user.status !== "Approved") pending.clear();
}

/** Called after a write: an answer requested before it may no longer be true. */
export const dropSpeculation = (): void => pending.clear();

/**
 * Runs each real API call now so its GET starts early; results and failures are ignored.
 * Each call must start its request synchronously (a plain call to an API function does). Does nothing without the session hint.
 */
export function speculate(...calls: Array<() => Promise<unknown>>): void {
  if (!hasSessionHint()) return;
  for (const call of calls) {
    speculating = true;
    try { call().catch(() => {}); } finally { speculating = false; }
  }
}

/**
 * `fetch` for API GETs. During `speculate` it starts the request and remembers it; otherwise it takes over a
 * fresh remembered request for the same path, once, or fetches. Anything but a GET is a plain `fetch`.
 */
export function sharedGet(path: string, init?: RequestInit): Promise<Response> {
  if (init?.method !== undefined && init.method.toUpperCase() !== "GET") return fetch(path, init);
  const now = Date.now();
  const entry = pending.get(path);
  const fresh = entry !== undefined && now - entry.at <= FRESH_MS;
  if (speculating) {
    // The speculative caller reads a clone; the original stays unread for whoever joins later.
    if (fresh) return entry.response.then((response) => response.clone());
    const response = fetch(path, init);
    response.catch(() => {});
    pending.set(path, { at: now, response });
    return response.then((r) => r.clone());
  }
  if (!fresh) return fetch(path, init);
  pending.delete(path);
  return entry.response.catch(() => fetch(path, init));
}
