import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import type { RunDetail } from "../src/lib/runs-types";

// Lets context.route() see requests made by the service worker, so the API can be mocked and then cut off.
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = "1";
test.use({ serviceWorkers: "allow" });

const id = "33333333-3333-4333-8333-333333333333";
const summary = { distanceMeters: 5000, timerTimeSeconds: 1500, elapsedTimeSeconds: 1500, movingTimeSeconds: null, averageSpeedMps: 3.3, averagePaceSecondsPerKm: 300, averageHeartRateBpm: 140, averagePowerWatts: null, averageCadenceStepsPerMinute: null };
const detail: RunDetail = {
  id, startTime: "2026-12-02T06:00:00Z", endTime: "2026-12-02T06:25:00Z", summary, sourceUnavailable: false,
  processing: { status: "ready", stale: false, updateFailed: false, errorCode: null }, revisionId: "rev",
  normalized: { schemaVersion: "2.0.0", session: {}, startTime: "2026-12-02T06:00:00Z", endTime: "2026-12-02T06:25:00Z", sport: "running", subtype: null, summary, samples: [], laps: [], timerEvents: [], rr: { intervals: [], alignmentEligible: false, reasons: [] }, sensors: [], zones: [], deviceReportedThresholds: [], extensions: {}, warnings: [] },
  analysis: { schemaVersion: "2.0.0", quality: {}, segments: [], thresholds: {}, transformations: [] }, historicalThresholds: null, hrZones: null,
};
const workout = { id: "w1", date: "2026-12-02", kind: "Run", slot: null, title: "Easy ออฟไลน์", targetDurationSeconds: null, targetDistanceMeters: null, intensity: null, notes: null, author: "User", completedManually: false, matchedRunActivityId: null, matchSource: "None", matchedActivity: null };

/** Mocks the API; once `network.up` is false every API call fails like a dead network. */
async function mockApi(context: BrowserContext, userId = "runner") {
  const network = { up: true };
  await context.route("**/api/**", route => {
    if (!network.up) return route.abort("internetdisconnected");
    const { pathname } = new URL(route.request().url());
    const json = (body: unknown) => route.fulfill({ json: body });
    if (pathname === "/api/v1/auth/me") return json({ user: { id: userId, email: "r@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false });
    if (pathname === `/api/v2/runs/${id}`) return json(detail);
    if (pathname === "/api/v2/plan") return json({ workouts: [workout], phases: [], weeks: [], runs: [] });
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

test("manifest is installable and scoped away from the Admin PWA", async ({ page, request }) => {
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest).toMatchObject({ id: "/", scope: "/", start_url: "/", name: "Runner’s Garage", display: "standalone", background_color: "#eff1f5", theme_color: "#1e66f5" });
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
  await expect(page.getByRole("button", { name: "ประมวลผลใหม่" })).toBeEnabled();
  await expect(page.getByTestId("offline-banner")).toHaveCount(0);
  await page.goto("/calendar?month=2026-12");
  await expect(page.getByRole("button", { name: /Easy ออฟไลน์/ })).toBeEnabled();

  network.up = false;
  await context.setOffline(true);

  await page.reload();
  await expect(page.getByRole("heading", { name: /ปฏิทินซ้อม/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Easy ออฟไลน์/ })).toBeVisible();
  await expect(page.getByTestId("offline-banner")).toHaveText("ออฟไลน์ — กำลังแสดงข้อมูลที่เก็บไว้");
  await expect(page.getByRole("button", { name: "เพิ่มรายการ", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "เพิ่มรายการ", exact: true })).toHaveAttribute("title", "ใช้ไม่ได้ขณะออฟไลน์");

  await page.goto(`/extractions/${id}`);
  await expect(page.getByRole("button", { name: "ประมวลผลใหม่" })).toBeDisabled();
  await expect(page.getByTestId("offline-banner")).toBeVisible();
});

test("a different signed-in user never sees the previous user's cached answers", async ({ page, context }) => {
  await mockApi(context, "alice");
  await controlled(page);
  await page.goto("/calendar?month=2026-12");
  await expect(page.getByRole("button", { name: /Easy ออฟไลน์/ })).toBeVisible();
  const cached = () => page.evaluate(async () => (await (await caches.open("rg-api")).keys()).map(r => new URL(r.url).pathname));
  expect(await cached()).toContain("/api/v2/plan");

  // Same browser, new user: /auth/me answers with a different id, so alice's plan must be dropped.
  await context.unroute("**/api/**");
  await mockApi(context, "bob");
  await page.goto("/history");
  await expect.poll(cached).not.toContain("/api/v2/plan");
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

  // Offline, /admin/ must hit the network (and fail) instead of getting the main app shell.
  network.up = false;
  await context.setOffline(true);
  await expect(page.goto("/admin/")).rejects.toThrow(/ERR_INTERNET_DISCONNECTED/);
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
