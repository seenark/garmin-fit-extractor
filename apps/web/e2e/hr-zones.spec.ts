import { expect, test, type Page } from "@playwright/test";
import type { RunDetail, RunHrZones } from "../src/lib/runs-types";

const id = "22222222-2222-4222-8222-222222222222";
const summary = { distanceMeters: 2000, timerTimeSeconds: 600, elapsedTimeSeconds: 600, movingTimeSeconds: null, averageSpeedMps: 3.3, averagePaceSecondsPerKm: 300, averageHeartRateBpm: 140, averagePowerWatts: null, averageCadenceStepsPerMinute: null };
const lap = (index: number, pace: number) => ({ index, startTime: null, endTime: null, startElapsedSeconds: index * 300, endElapsedSeconds: index * 300 + 300, trigger: "distance", summary: { ...summary, averagePaceSecondsPerKm: pace } });
const detail = (hrZones: RunHrZones): RunDetail => ({
  id, startTime: "2026-08-31T06:00:00Z", endTime: "2026-08-31T06:10:00Z", summary, sourceUnavailable: false,
  processing: { status: "ready", stale: false, updateFailed: false, errorCode: null }, revisionId: "zone-revision",
  view: { laps: [lap(0, 310), lap(1, 290)], timerEvents: [], series: { gapSeconds: 5, originalCount: 0, lines: [] }, deviceReportedThresholds: [], warnings: [] },
  hrZones,
});

const deviceZones: RunHrZones = { source: "device", boundariesBpm: [120, 140, 160], basis: "derivedFromRecords", buckets: [
  { index: 0, lowerBpm: null, upperBpmExclusive: 120, seconds: 60, deviceSeconds: 60 },
  { index: 1, lowerBpm: 120, upperBpmExclusive: 140, seconds: 240, deviceSeconds: 240 },
  { index: 2, lowerBpm: 140, upperBpmExclusive: 160, seconds: 300, deviceSeconds: 300 },
  { index: 3, lowerBpm: 160, upperBpmExclusive: null, seconds: 0, deviceSeconds: 0 }] };

async function open(page: Page, hrZones: RunHrZones) {
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route(`**/api/v2/runs/${id}`, (route) => route.fulfill({ json: detail(hrZones) }));
  await page.goto(`/extractions/${id}`);
}

test("one stacked bar shows device zones with time per zone, beside the lap rows", async ({ page }) => {
  await open(page, deviceZones);
  const zones = page.locator(".runs-hr-zones");
  await expect(zones.locator(".zone-bar-segment")).toHaveCount(3);
  await expect(zones).toContainText("ขอบเขตจากนาฬิกา");
  await expect(zones.getByRole("listitem").filter({ hasText: /^Z1/ })).toContainText(/120–140 bpm.*4 นาที/);
  await expect(page.locator(".rd-lap")).toHaveCount(2);
  await expect(page.locator(".rd-laps")).toContainText("4:50");
});

test("without device or user zones the page says unknown and shows no zone numbers", async ({ page }) => {
  await open(page, { source: "unknown", boundariesBpm: null, buckets: null });
  const zones = page.locator(".runs-hr-zones");
  await expect(zones.getByTestId("hr-zones-unknown")).toContainText("ไม่ทราบ");
  await expect(zones.locator("svg, table")).toHaveCount(0);
});

const fiveZones: RunHrZones = { source: "device", boundariesBpm: [120, 140, 160, 180], basis: "derivedFromRecords", buckets: [
  { index: 0, lowerBpm: null, upperBpmExclusive: 120, seconds: 60, deviceSeconds: 60 },
  { index: 1, lowerBpm: 120, upperBpmExclusive: 140, seconds: 240, deviceSeconds: 240 },
  { index: 2, lowerBpm: 140, upperBpmExclusive: 160, seconds: 300, deviceSeconds: 300 },
  { index: 3, lowerBpm: 160, upperBpmExclusive: 180, seconds: 120, deviceSeconds: 120 },
  { index: 4, lowerBpm: 180, upperBpmExclusive: null, seconds: 60, deviceSeconds: 60 }] };

for (const scheme of ["light", "dark"] as const) {
  test(`${scheme}: every zone segment has its own colour, the same as its LT chip`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.route("**/api/v2/lt/tests", (route) => route.fulfill({ json: { items: [] } }));
    await page.route("**/api/v2/lt/current", (route) => route.fulfill({ json: { current: null } }));
    await page.route("**/api/v2/lt/zone-time", (route) => route.fulfill({ json: { lthrBpm: 160, windowDays: 28, runCount: 1, zones: [
      { zone: 1, lowerBpm: null, upperBpmExclusive: 136, seconds: 10 }, { zone: 2, lowerBpm: 136, upperBpmExclusive: 144, seconds: 10 },
      { zone: 3, lowerBpm: 144, upperBpmExclusive: 152, seconds: 10 }, { zone: 4, lowerBpm: 152, upperBpmExclusive: 160, seconds: 10 },
      { zone: 5, lowerBpm: 160, upperBpmExclusive: null, seconds: 10 }] } }));
    await open(page, fiveZones);
    const segments = page.locator(".runs-hr-zones .zone-bar-segment");
    await expect(segments).toHaveCount(5);
    const colours = (locator: typeof segments) => locator.evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundColor));
    const bar = await colours(segments);
    expect(new Set(bar).size).toBe(5);
    await page.goto("/lt");
    const chips = page.locator(".lt-zone-chip");
    await expect(chips).toHaveCount(5);
    expect(await colours(chips)).toEqual(bar);
  });
}
