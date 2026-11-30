// Runner’s Garage service worker. Offline = installable shell + read-only cached API answers; never writes offline.
// The build (vite.config.ts) replaces the two markers below; in dev they stay empty and the shell is cached lazily.
const PRECACHE = /*__PRECACHE__*/[];
const SHELL = "rg-shell-" + /*__BUILD__*/"dev";
const API = "rg-api";
const PAGE = "/index.html";
const USER_KEY = "/__rg_user";

// Never intercept the Admin PWA (own scope, own cookie path) or anything that is not a cacheable read.
const isAdmin = path => path === "/admin" || path.startsWith("/admin/") || path.startsWith("/api/admin/");
// Server-rendered or protocol routes (OAuth consent carries one-time tokens): never cache, never serve the shell for them.
const isServerRoute = path => /^\/(oauth|\.well-known|mcp)(\/|$)/.test(path);
const isCachedApi = path => path === "/api/v1/auth/me"
  || (/^\/api\/v2\/(runs|plan)(\/|$)/.test(path) && !path.includes("/exports"))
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
    if (isCachedApi(url.pathname)) event.respondWith(fromApi(request, url.pathname));
    return;
  }
  if (url.pathname === "/sw.js") return;
  event.respondWith(request.mode === "navigate" ? fromNavigation(request) : fromShell(request, url.pathname));
});

async function clear(cache) {
  for (const key of await cache.keys()) await cache.delete(key);
}

// A different (or no) signed-in user must never see the previous user's cached answers.
async function trackUser(cache, response) {
  const id = response.ok ? (await response.clone().json().catch(() => null))?.user?.id : undefined;
  const previous = await cache.match(USER_KEY).then(hit => hit?.text());
  if (id === undefined || id !== previous) await clear(cache);
  if (id !== undefined) await cache.put(USER_KEY, new Response(id));
}

async function fromApi(request, path) {
  const cache = await caches.open(API);
  const response = await fetch(request).catch(() => undefined);
  if (response && response.status < 502) {
    if (path === "/api/v1/auth/me") await trackUser(cache, response);
    if (response.ok) await cache.put(request, response.clone());
    void tell(false);
    return response;
  }
  const hit = await cache.match(request);
  if (hit) void tell(true);
  return hit ?? response ?? Response.error();
}

async function fromNavigation(request) {
  try {
    const response = await fetch(request);
    if (response.ok && response.headers.get("content-type")?.includes("text/html")) {
      await (await caches.open(SHELL)).put(PAGE, response.clone());
    }
    return response;
  } catch {
    return (await caches.match(PAGE, { cacheName: SHELL })) ?? Response.error();
  }
}

async function fromShell(request, path) {
  const cache = await caches.open(SHELL);
  // Hashed build assets never change, so the cache wins; everything else (and all of dev) prefers the network.
  if (path.startsWith("/assets/")) {
    const hit = await cache.match(request);
    if (hit) return hit;
  }
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch {
    return (await cache.match(request)) ?? Response.error();
  }
}
