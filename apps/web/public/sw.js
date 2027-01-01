// Runner’s Garage service worker. Offline = installable shell + read-only cached API answers; never writes offline.
// The build (vite.config.ts) replaces the two markers below; in dev they stay empty and the shell is cached lazily.
const PRECACHE = /*__PRECACHE__*/[];
const SHELL = "rg-shell-" + /*__BUILD__*/"dev";
const API = "rg-api";
const PAGE = "/index.html";
const USER_KEY = "/__rg_user";
// Larger answers are not worth the quota; skipping them keeps the cache from filling and failing writes.
const MAX_CACHED_BYTES = 2 * 1024 * 1024;

// Never intercept the Admin PWA (own scope, own cookie path) or anything that is not a cacheable read.
const isAdmin = path => path === "/admin" || path.startsWith("/admin/") || path.startsWith("/api/admin/");
// Server-rendered or protocol routes (OAuth consent carries one-time tokens): never cache, never serve the shell for them.
const isServerRoute = path => /^\/(oauth|\.well-known|mcp)(\/|$)/.test(path);
// Map frames and race replays carry real coordinates (ADR 0013, ADR 0024): network only, never written to Cache Storage.
const isCachedApi = path => path === "/api/v1/auth/me"
  || (/^\/api\/v2\/(runs|plan)(\/|$)/.test(path) && !path.includes("/exports") && !path.endsWith("/map-frame") && !path.endsWith("/race-replay"))
  || path.startsWith("/api/v2/settings/");

// Pages mount after their first loader ran, so they ask for the current state ("rg-status") as well as hearing changes.
let stale = false;
async function tell(next = stale) {
  stale = next;
  for (const client of await self.clients.matchAll()) client.postMessage({ type: "rg-cache", stale: next });
}

self.addEventListener("install", event => event.waitUntil((async () => {
  const cache = await caches.open(SHELL);
  await cache.put(PAGE, await fetch("/", { cache: "reload" }));
  await cache.addAll(PRECACHE);
})()));

self.addEventListener("activate", event => event.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith("rg-shell-") && name !== SHELL) await caches.delete(name);
  await self.clients.claim();
})()));

self.addEventListener("message", event => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
  if (event.data?.type === "rg-status") void tell();
});

self.addEventListener("fetch", event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin || isAdmin(url.pathname) || isServerRoute(url.pathname)) return;
  if (url.pathname.startsWith("/api/") || url.pathname === "/healthz") {
    if (isCachedApi(url.pathname)) event.respondWith(fromApi(event, url.pathname));
    return;
  }
  // Map tiles are big, public and read by byte range: never answered from the shell cache.
  if (url.pathname === "/sw.js" || url.pathname.startsWith("/map/")) return;
  event.respondWith(request.mode === "navigate" ? fromNavigation(event) : fromShell(event, url.pathname));
});

async function clear(cache) {
  for (const key of await cache.keys()) await cache.delete(key);
}

// A failed cache write never fails the answer. Writes finish before the answer so an immediate offline reload finds them.
async function keep(name, key, response, limit = Infinity) {
  if (Number(response.headers.get("content-length")) > limit) return;
  await caches.open(name).then(cache => cache.put(key, response.clone())).catch(() => {});
}

// A different (or no) signed-in user must never see the previous user's cached answers.
async function trackUser(response) {
  const cache = await caches.open(API);
  const id = response.ok ? (await response.clone().json().catch(() => null))?.user?.id : undefined;
  const previous = await cache.match(USER_KEY).then(hit => hit?.text());
  if (id === undefined || id !== previous) await clear(cache);
  if (id !== undefined) await cache.put(USER_KEY, new Response(id));
}

async function fromApi(event, path) {
  const { request } = event;
  const response = await fetch(request).catch(() => undefined);
  if (response && response.status < 502) {
    // Awaited so a user switch clears before any later cached answer; if clearing fails, drop the whole cache instead.
    if (path === "/api/v1/auth/me") await trackUser(response).catch(() => caches.delete(API).catch(() => {}));
    if (response.ok) await keep(API, request, response, MAX_CACHED_BYTES);
    void tell(false);
    return response;
  }
  const hit = await caches.open(API).then(cache => cache.match(request)).catch(() => undefined);
  if (hit) void tell(true);
  return hit ?? response ?? Response.error();
}

async function fromNavigation(event) {
  try {
    const response = await fetch(event.request);
    if (response.ok && response.headers.get("content-type")?.includes("text/html")) await keep(SHELL, PAGE, response);
    return response;
  } catch {
    return (await caches.match(PAGE, { cacheName: SHELL })) ?? Response.error();
  }
}

async function fromShell(event, path) {
  const { request } = event;
  // Hashed build assets never change, so the cache wins; everything else (and all of dev) prefers the network.
  if (path.startsWith("/assets/")) {
    const hit = await caches.open(SHELL).then(cache => cache.match(request)).catch(() => undefined);
    if (hit) return hit;
  }
  try {
    const response = await fetch(request);
    if (response.ok) await keep(SHELL, request, response);
    return response;
  } catch {
    return (await caches.open(SHELL).then(cache => cache.match(request)).catch(() => undefined)) ?? Response.error();
  }
}
