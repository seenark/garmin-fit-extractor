import { expect, test, type Page } from "@playwright/test";

// Fully mocked: no page may show a <pre>, JSON text or an internal CODE_LIKE_THIS string.
const id = "44444444-4444-4444-8444-444444444444";
const summary = { distanceMeters: 5000, timerTimeSeconds: 1500, elapsedTimeSeconds: 1560, movingTimeSeconds: null, averageSpeedMps: 3.3, averagePaceSecondsPerKm: 300, averageHeartRateBpm: 148, averagePowerWatts: null, averageCadenceStepsPerMinute: null };
const processing = { status: "ready", stale: false, updateFailed: false, errorCode: null };
const run = { id, startTime: "2026-11-30T06:00:00Z", endTime: "2026-11-30T06:26:00Z", summary, sourceUnavailable: false, processing, revisionId: "r1" };
const point = (t: number) => ({ elapsedSeconds: t, distanceMeters: t * 3, paceSecondsPerKm: 300, heartRateBpm: 148, powerWatts: null, cadenceStepsPerMinute: null, altitudeMeters: 100 + t / 10 });
const lap = (index: number) => ({ index, startTime: null, endTime: null, startElapsedSeconds: index * 300, endElapsedSeconds: index * 300 + 300, trigger: "distance", summary: { ...summary, distanceMeters: 1000 } });
const detail = {
  ...run, hrZones: null,
  view: { laps: [lap(0), lap(1)], timerEvents: [], series: { gapSeconds: 5, originalCount: 3, lines: [[point(0), point(60), point(120)]] }, deviceReportedThresholds: [], warnings: [{ code: "SESSION_DISTANCE_MISMATCH" }, { code: "SOMETHING_NEW" }] },
};
const test30 = { id: "t1", activityId: id, testedAt: "2026-11-28T06:00:00Z", lthrBpm: 165, ltPaceSecondsPerKm: 312.5, window: { method: "manual-lap-20", startSeconds: 600, endSeconds: 1800 }, movingSeconds: 1200, status: "ok", checks: [], note: null, confirmed: false };
const ltCurrent = { source: "latest-test", lthrBpm: 165, ltPaceSecondsPerKm: 312.5, testedAt: test30.testedAt, updatedAt: null, reason: null, activityIds: [id] };
const workout = { id: "w1", date: "2026-12-02", kind: "Run", slot: null, title: "วิ่งเบา", targetDurationSeconds: null, targetDistanceMeters: 8000, intensity: null, notes: null, author: "User", completedManually: false, matchedRunActivityId: null, matchSource: "None", matchedActivity: null };

async function mockSignedIn(page: Page) {
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/**", (route) => {
    const { pathname } = new URL(route.request().url());
    const json = (body: unknown) => route.fulfill({ json: body });
    if (pathname === "/api/v2/runs") return json({ items: [run], total: 1, limit: 50, offset: 0 });
    if (pathname === `/api/v2/runs/${id}`) return json(detail);
    if (pathname === "/api/v2/plan") return json({ workouts: [workout], phases: [], weeks: [], runs: [] });
    if (pathname === "/api/v2/race-events") return json({ events: [] });
    if (pathname === "/api/v2/race-entries") return json({ entries: [] });
    if (pathname === "/api/v2/race-events/next") return json({ next: null });
    if (pathname === "/api/v2/lt/current") return json({ current: ltCurrent, average: null });
    if (pathname === "/api/v2/lt/tests") return json({ items: [test30] });
    if (pathname === "/api/v2/garmin/connection") return json({ status: "connected", keyExpiresOn: "2099-01-01", daysLeft: 400 });
    if (pathname === "/api/v2/garmin/sync/latest") return json({ lastSuccessSyncAt: null, job: null, nextIncrementalAt: null });
    if (pathname === "/api/v2/settings/hr-zones") return json({ boundariesBpm: null });
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: "no" } } });
  });
}

const signedIn = [["dashboard", "/"], ["Runs", "/history"], ["run detail", `/extractions/${id}`], ["calendar", "/calendar?date=2026-12-02"], ["LT", "/lt"], ["settings", "/settings"]] as const;

async function expectNoRawData(page: Page) {
  await page.waitForLoadState("networkidle");
  // The AI guide's copy blocks are instructional text (config snippet, URL), not user data.
  await expect(page.locator("pre:not([data-copy-block] pre)")).toHaveCount(0);
  const text = await page.locator("body").evaluate((body) => {
    const clone = body.cloneNode(true) as HTMLElement;
    clone.querySelectorAll("[data-copy-block]").forEach((node) => node.remove());
    return clone.innerText;
  });
  expect(text).not.toContain('{"');
  expect(text.match(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g) ?? []).toEqual([]);
}

test("landing shows no raw data", async ({ page }) => {
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ status: 401, json: { error: { code: "AUTH_REQUIRED", message: "x" } } }));
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expectNoRawData(page);
});

for (const [name, path] of signedIn) {
  test(`${name} shows no raw data`, async ({ page }) => {
    await mockSignedIn(page);
    await page.goto(path);
    await expect(page.locator("main")).toBeVisible();
    await expectNoRawData(page);
  });
}
