import { expect, test, type Page } from "@playwright/test";
import type { RunDetail, RunHrZones } from "../src/lib/runs-types";

const id = "44444444-4444-4444-8444-444444444444";
const summary = { distanceMeters: 5000, timerTimeSeconds: 1500, elapsedTimeSeconds: 1560, movingTimeSeconds: null, averageSpeedMps: 3.3, averagePaceSecondsPerKm: 300, averageHeartRateBpm: 148, averagePowerWatts: null, averageCadenceStepsPerMinute: null };
const lap = (index: number, pace: number, hr: number) => ({ index, startTime: null, endTime: null, startElapsedSeconds: index * 300, endElapsedSeconds: index * 300 + 300, summary: { ...summary, distanceMeters: 1000, averagePaceSecondsPerKm: pace, averageHeartRateBpm: hr } });
const point = (elapsedSeconds: number, altitudeMeters: number) => ({ elapsedSeconds, distanceMeters: elapsedSeconds * 3, paceSecondsPerKm: 300, heartRateBpm: 148, powerWatts: null, cadenceStepsPerMinute: null, altitudeMeters });
const zones: RunHrZones = { source: "device", boundariesBpm: [120, 140, 160], basis: "derivedFromRecords", buckets: [
  { index: 0, lowerBpm: null, upperBpmExclusive: 120, seconds: 60, deviceSeconds: 60 },
  { index: 1, lowerBpm: 120, upperBpmExclusive: 140, seconds: 240, deviceSeconds: 240 },
  { index: 2, lowerBpm: 140, upperBpmExclusive: 160, seconds: 900, deviceSeconds: 900 },
  { index: 3, lowerBpm: 160, upperBpmExclusive: null, seconds: 300, deviceSeconds: 300 }] };
const detail: RunDetail = {
  id, startTime: "2026-08-31T06:00:00Z", endTime: "2026-08-31T06:26:00Z", summary, sourceUnavailable: false,
  processing: { status: "ready", stale: false, updateFailed: false, errorCode: null }, revisionId: "detail-revision", hrZones: zones,
  view: { laps: [lap(0, 310, 140), lap(1, 290, 150), lap(2, 300, 155)], timerEvents: [], series: { gapSeconds: 5, originalCount: 4, lines: [[point(0, 100), point(60, 130), point(120, 120), point(180, 125)]] }, deviceReportedThresholds: [], warnings: [{ code: "SESSION_DISTANCE_MISMATCH" }, { code: "SOMETHING_NEW" }] },
};

async function open(page: Page, calls: string[] = []) {
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/**", (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === `/api/v2/runs/${id}/reprocess`) { calls.push("reprocess"); return route.fulfill({ status: 202, json: { activityId: id, status: "queued" } }); }
    if (pathname === `/api/v2/runs/${id}` && request.method() === "DELETE") { calls.push("delete"); return route.fulfill({ status: 204 }); }
    if (pathname === `/api/v2/runs/${id}`) return route.fulfill({ json: detail });
    if (pathname === "/api/v2/runs") return route.fulfill({ json: { items: [], total: 0, limit: 50, offset: 0 } });
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: "no" } } });
  });
  await page.goto(`/extractions/${id}?offset=0&order=asc`);
}

test("page is summary, chart, laps with pace bars, one zone bar, limitations; no segments, LT or JSON", async ({ page }) => {
  await open(page);
  await expect(page.locator(".runs-metrics > div")).toHaveCount(5);
  await expect(page.locator(".runs-metrics")).toContainText("35");
  await expect(page.locator(".run-laps tbody tr")).toHaveCount(3);
  await expect(page.locator(".run-laps .lap-pace-bar")).toHaveCount(3);
  await expect(page.locator(".runs-hr-zones .zone-bar")).toHaveCount(1);
  await expect(page.locator(".runs-hr-zones .zone-bar-segment")).toHaveCount(4);
  await expect(page.locator(".run-limitations li")).toHaveCount(2);
  await expect(page.locator(".run-limitations")).not.toContainText(/SESSION_DISTANCE_MISMATCH|SOMETHING_NEW/);
  await expect(page.getByText(/Detected Segment|LT1|LT2/)).toHaveCount(0);
  await expect(page.locator("pre, .raw-json")).toHaveCount(0);
});

test("⋯ menu reprocesses the run", async ({ page }) => {
  const calls: string[] = [];
  await open(page, calls);
  await page.getByRole("button", { name: "เมนูเพิ่มเติม" }).click();
  await page.getByRole("menuitem", { name: "ประมวลผลใหม่" }).click();
  await expect.poll(() => calls).toEqual(["reprocess"]);
});

test("⋯ menu deletes after confirmation and returns to Runs keeping the order", async ({ page }) => {
  const calls: string[] = [];
  await open(page, calls);
  await page.getByRole("button", { name: "เมนูเพิ่มเติม" }).click();
  await page.getByRole("menuitem", { name: "ลบ", exact: true }).click();
  await page.getByTestId("confirm-delete").getByRole("button", { name: "ยกเลิก" }).click();
  expect(calls).toEqual([]);
  await page.getByRole("button", { name: "เมนูเพิ่มเติม" }).click();
  await page.getByRole("menuitem", { name: "ลบ", exact: true }).click();
  await page.getByTestId("confirm-delete").getByRole("button", { name: "ลบรายการ" }).click();
  await expect(page).toHaveURL(/\/history\?.*order=asc/);
  expect(calls).toEqual(["delete"]);
});

for (const width of [390, 1280]) {
  test(`layout fits a ${width}px viewport`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    await expect(page.locator(".run-laps tbody tr")).toHaveCount(3);
    await expect(page.locator(".runs-hr-zones .zone-bar")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await expect(page.getByRole("button", { name: "เมนูเพิ่มเติม" })).toBeInViewport();
  });
}
