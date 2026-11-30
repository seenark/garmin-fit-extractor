import { expect, test, type Page } from "@playwright/test";
import type { RunDetail, RunHrZones } from "../src/lib/runs-types";

const id = "22222222-2222-4222-8222-222222222222";
const summary = { distanceMeters: 2000, timerTimeSeconds: 600, elapsedTimeSeconds: 600, movingTimeSeconds: null, averageSpeedMps: 3.3, averagePaceSecondsPerKm: 300, averageHeartRateBpm: 140, averagePowerWatts: null, averageCadenceStepsPerMinute: null };
const lap = (index: number, pace: number) => ({ index, startTime: null, endTime: null, startElapsedSeconds: index * 300, endElapsedSeconds: index * 300 + 300, summary: { ...summary, averagePaceSecondsPerKm: pace }, sourceReferences: [] });
const detail = (hrZones: RunHrZones): RunDetail => ({
  id, startTime: "2026-08-31T06:00:00Z", endTime: "2026-08-31T06:10:00Z", summary, sourceUnavailable: false,
  processing: { status: "ready", stale: false, updateFailed: false, errorCode: null }, revisionId: "zone-revision",
  normalized: { schemaVersion: "2.0.0", session: {}, startTime: "2026-08-31T06:00:00Z", endTime: "2026-08-31T06:10:00Z", sport: "running", subtype: null, summary, samples: [], laps: [lap(0, 310), lap(1, 290)], timerEvents: [], rr: { intervals: [], alignmentEligible: false, reasons: [] }, sensors: [], zones: [], deviceReportedThresholds: [], extensions: {}, warnings: [] },
  analysis: { schemaVersion: "2.0.0", quality: {}, segments: [], thresholds: {}, transformations: [] }, historicalThresholds: null, hrZones,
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

test("HR zone bars show device zones, labelled as Derived Analysis, beside pace per lap", async ({ page }) => {
  await open(page, deviceZones);
  const zones = page.locator(".runs-hr-zones");
  await expect(zones.locator("svg .ts-chart__bar, svg rect").first()).toBeVisible();
  await expect(zones).toContainText("Derived Analysis");
  await expect(zones).toContainText("ขอบเขตจากนาฬิกา");
  await expect(zones.getByRole("row", { name: /Z1.*120–140.*4 นาที.*4 นาที/ })).toBeVisible();
  await expect(page.locator(".runs-lap-pace li")).toHaveText(["Lap 1: 5:10 นาทีต่อกิโลเมตร", "Lap 2: 4:50 นาทีต่อกิโลเมตร"]);
});

test("without device or user zones the page says unknown and shows no zone numbers", async ({ page }) => {
  await open(page, { source: "unknown", boundariesBpm: null, buckets: null });
  const zones = page.locator(".runs-hr-zones");
  await expect(zones.getByTestId("hr-zones-unknown")).toContainText("ไม่ทราบ");
  await expect(zones.locator("svg, table")).toHaveCount(0);
});
