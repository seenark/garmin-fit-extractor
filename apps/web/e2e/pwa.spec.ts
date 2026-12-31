import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { prodBaseUrl } from "./cls";
import type { RunDetail } from "../src/lib/runs-types";

// Lets context.route() see requests made by the service worker, so the API can be mocked and then cut off.
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = "1";
test.use({ serviceWorkers: "allow" });

const id = "33333333-3333-4333-8333-333333333333";
const summary = { distanceMeters: 5000, timerTimeSeconds: 1500, elapsedTimeSeconds: 1500, movingTimeSeconds: null, averageSpeedMps: 3.3, averagePaceSecondsPerKm: 300, averageHeartRateBpm: 140, averagePowerWatts: null, averageCadenceStepsPerMinute: null };
const detail: RunDetail = {
  id, startTime: "2026-12-02T06:00:00Z", endTime: "2026-12-02T06:25:00Z", summary, sourceUnavailable: false,
  processing: { status: "ready", stale: false, updateFailed: false, errorCode: null }, revisionId: "rev",
  view: { laps: [], timerEvents: [], series: { gapSeconds: 5, originalCount: 0, lines: [] }, deviceReportedThresholds: [], warnings: [] },
  hrZones: null,
};
const workout = { id: "w1", date: "2026-12-02", kind: "Run", slot: null, title: "Easy ออฟไลน์", purpose: null, targetDurationSeconds: null, targetDistanceMeters: null, intensity: null, notes: null, author: "User", completedManually: false, matchedRunActivityId: null, matchSource: "None", matchedActivity: null };
// "Today" is fixed to Wednesday 2026-12-02; the calendar opens on its week (30 Nov – 6 Dec).
const NOW = new Date("2026-12-02T10:00:00");
const CALENDAR = "/calendar?date=2026-12-02";

/** Mocks the API; once `network.up` is false every API call fails like a dead network. */
async function mockApi(context: BrowserContext, userId = "runner") {
  const network = { up: true };
  await context.route("**/api/**", route => {
    if (!network.up) return route.abort("internetdisconnected");
    const { pathname } = new URL(route.request().url());
    const json = (body: unknown) => route.fulfill({ json: body });
    if (pathname === "/api/v1/auth/me") return json({ user: { id: userId, email: "r@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false });
    if (pathname === `/api/v2/runs/${id}`) return json(detail);
    if (pathname === "/api/v2/plan") return json({ workouts: [workout], phases: [], weeks: [], runs: [], hrZones: { source: "device", boundariesBpm: [120, 136, 151, 166, 181, 202] } });
    if (pathname === "/api/v2/race-events") return json({ events: [] });
    if (pathname === "/api/v2/race-entries") return json({ entries: [] });
    if (pathname === "/api/v2/race-events/next") return json({ next: null });
    if (pathname === "/api/v2/garmin/connection") return json({ status: "none" });
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: "no" } } });
  });
  return network;
}

async function controlled(page: Page) {
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

/** Paths the service worker has stored in the API cache; its writes are best-effort and land after the page renders. */
const cachedApi = (page: Page) => page.evaluate(async () => (await (await caches.open("rg-api")).keys()).map(r => new URL(r.url).pathname));

test("manifest is installable and scoped away from the Admin PWA", async ({ page, request }) => {
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest).toMatchObject({ id: "/", scope: "/", start_url: "/", name: "Runner’s Garage", display: "standalone", background_color: "#eff1f5", theme_color: "#013eb5" });
  expect(manifest.icons.map((icon: { src: string; purpose?: string }) => [icon.src, icon.purpose])).toEqual([["/icon-192.png", undefined], ["/icon-512.png", undefined], ["/maskable-512.png", "maskable"]]);
  for (const icon of manifest.icons) expect((await request.get(icon.src)).ok()).toBe(true);
  await page.goto("/");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
  await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveCount(1);
});

test("activity detail and calendar open offline from cache with the banner and locked edit controls", async ({ page, context }) => {
  const network = await mockApi(context);
  await controlled(page);

  await page.goto(`/extractions/${id}`);
  await page.getByRole("button", { name: "เมนูเพิ่มเติม" }).click();
  await expect(page.getByRole("menuitem", { name: "ประมวลผลใหม่" })).toBeEnabled();
  await expect(page.getByTestId("offline-banner")).toHaveCount(0);
  await expect.poll(() => cachedApi(page)).toContain(`/api/v2/runs/${id}`);
  await page.clock.setFixedTime(NOW);
  await page.goto(CALENDAR);
  await page.getByRole("button", { name: /Easy ออฟไลน์/ }).click();
  await expect(page.getByTestId("plan-sheet").getByRole("button", { name: "บันทึก", exact: true })).toBeEnabled();
  await page.getByTestId("plan-sheet").getByRole("button", { name: "ยกเลิก" }).click();
  await expect(page.getByRole("button", { name: "เพิ่ม", exact: true })).toBeEnabled();
  await expect.poll(() => cachedApi(page)).toContain("/api/v2/plan");

  network.up = false;
  await context.setOffline(true);

  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("ธันวาคม 2569");
  const row = page.getByRole("button", { name: /Easy ออฟไลน์/ });
  await expect(row).toBeVisible();
  await expect(page.getByTestId("offline-banner")).toHaveText("ออฟไลน์ — กำลังแสดงข้อมูลที่เก็บไว้");
  for (const locked of [page.getByRole("button", { name: "เพิ่ม", exact: true }), page.getByRole("button", { name: "เพิ่มรายการ", exact: true })]) {
    await expect(locked).toBeDisabled();
    await expect(locked).toHaveAttribute("title", "ใช้ไม่ได้ขณะออฟไลน์");
  }
  // The cached workout still opens to read, but its edit controls are locked.
  await row.click();
  for (const name of ["บันทึก", "ลบ"]) {
    const locked = page.getByTestId("plan-sheet").getByRole("button", { name, exact: true });
    await expect(locked).toBeDisabled();
    await expect(locked).toHaveAttribute("title", "ใช้ไม่ได้ขณะออฟไลน์");
  }

  await page.goto(`/extractions/${id}`);
  await page.getByRole("button", { name: "เมนูเพิ่มเติม" }).click();
  await expect(page.getByRole("menuitem", { name: "ประมวลผลใหม่" })).toBeDisabled();
  await expect(page.getByTestId("offline-banner")).toBeVisible();
});

test("a different signed-in user never sees the previous user's cached answers", async ({ page, context }) => {
  await mockApi(context, "alice");
  await controlled(page);
  await page.clock.setFixedTime(NOW);
  await page.goto(CALENDAR);
  await expect(page.getByRole("button", { name: /Easy ออฟไลน์/ })).toBeVisible();
  await expect.poll(() => cachedApi(page)).toContain("/api/v2/plan");

  // Same browser, new user: /auth/me answers with a different id, so alice's plan must be dropped.
  await context.unroute("**/api/**");
  await mockApi(context, "bob");
  await page.goto("/history");
  await expect.poll(() => cachedApi(page)).not.toContain("/api/v2/plan");
});

test("the main service worker leaves /admin/ and /api/admin/ alone", async ({ page, context }) => {
  const network = await mockApi(context);
  await controlled(page);
  await page.evaluate(() => Promise.all(["/admin/", "/api/admin/me"].map(path => fetch(path).catch(() => null))));
  const urls = await page.evaluate(async () => {
    const found: string[] = [];
    for (const name of await caches.keys()) for (const request of await (await caches.open(name)).keys()) found.push(new URL(request.url).pathname);
    return found;
  });
  expect(urls.length).toBeGreaterThan(0);
  expect(urls.filter(path => path.startsWith("/admin") || path.startsWith("/api/admin"))).toEqual([]);

  // Offline, /admin/ must hit the network (and fail) instead of getting the main app shell. Chromium reports the
  // failed navigation as either a disconnect or an abort depending on timing; both mean no shell was served.
  network.up = false;
  await context.setOffline(true);
  await expect(page.goto("/admin/")).rejects.toThrow(/ERR_(INTERNET_DISCONNECTED|ABORTED)/);
});

test("an OAuth consent page is never cached as the offline app shell", async ({ page, context }) => {
  const network = await mockApi(context);
  await context.route("**/oauth/authorize*", route => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>consent</title><p id=consent>one-time-token</p>" }));
  await controlled(page);
  await page.goto("/oauth/authorize?resume=x");
  await expect(page.locator("#consent")).toBeVisible();

  network.up = false;
  await context.setOffline(true);
  await page.goto("/");
  await expect(page.locator("#consent")).toHaveCount(0);
  // The cached document is the app shell (its mount point), not the one-time consent HTML.
  await expect(page.locator("#app")).toHaveCount(1);
});

test.describe("production build", () => {
// Without a worker, no precache answers for the vanished chunk, which is the failure a first visit or an evicted cache sees.
test.use({ baseURL: prodBaseUrl, serviceWorkers: "block" });
test.skip(!prodBaseUrl, "PLAYWRIGHT_PROD_URL is unset; run through scripts/e2e.ts so the production build is served.");

test("a lazy route chunk that vanished after a deploy reloads once and never loops", async ({ page, context }) => {
  await mockApi(context);
  await page.goto("/");
  await page.waitForLoadState("load");
  await context.route(/_authenticated\.history[^/]*\.js$/, route => route.request().resourceType() === "script" ? route.abort("failed") : route.fallback());
  let loads = 0;
  page.on("load", () => loads++);
  await page.locator('a[href^="/history"]').first().click();
  await expect.poll(() => loads).toBe(1);
  await page.waitForTimeout(2000);
  expect(loads).toBe(1);
});
});

test("returning to the app checks the service worker for a new version", async ({ page, context }) => {
  await context.addInitScript(() => {
    const w = window as unknown as { __updateChecks: number };
    w.__updateChecks = 0;
    const original = ServiceWorkerRegistration.prototype.update;
    ServiceWorkerRegistration.prototype.update = function () { w.__updateChecks++; return original.call(this); };
  });
  await mockApi(context);
  await controlled(page);
  const checks = () => page.evaluate(() => (window as unknown as { __updateChecks: number }).__updateChecks);
  expect(await checks()).toBe(0);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(checks).toBe(1);
});
