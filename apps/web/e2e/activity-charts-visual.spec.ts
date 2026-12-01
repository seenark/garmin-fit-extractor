import { expect, test, type Page } from "@playwright/test";
import type { RunDetail, RunMetrics, RunSeriesPoint, RunView } from "../src/lib/runs-types";

const activityId = "11111111-1111-4111-8111-111111111111";
const summary: RunMetrics = { distanceMeters: 6000, timerTimeSeconds: 1599, elapsedTimeSeconds: 1629, movingTimeSeconds: null, averageSpeedMps: 4, averagePaceSecondsPerKm: 250, averageHeartRateBpm: 150, averagePowerWatts: 300.125, averageCadenceStepsPerMinute: null };
const startTime = "2026-08-31T06:00:00Z";
const endTime = "2026-08-31T06:27:09Z";
// The server sends continuous lines; the 60 s to 90 s timer pause is the break between the two lines.
const point = (elapsedSeconds: number, overrides: Partial<RunSeriesPoint> = {}): RunSeriesPoint => ({
  elapsedSeconds, distanceMeters: elapsedSeconds * 40, paceSecondsPerKm: elapsedSeconds === 40 ? null : 250,
  heartRateBpm: elapsedSeconds === 30 ? null : 150, powerWatts: 300.125,
  cadenceStepsPerMinute: 170, altitudeMeters: 100 + (elapsedSeconds % 7), ...overrides,
});
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => from + index);
const view: RunView = {
  laps: [{ index: 0, startTime, endTime: null, startElapsedSeconds: 0, endElapsedSeconds: 37.5, trigger: "distance", summary: { ...summary, distanceMeters: 150, timerTimeSeconds: 37.5 } }],
  timerEvents: [],
  series: { gapSeconds: 5, originalCount: 120, lines: [range(0, 60).map((t) => point(t)), range(90, 150).map((t) => point(t))] },
  deviceReportedThresholds: [], warnings: [],
};
const withLines = (lines: RunSeriesPoint[][], laps = view.laps): RunView => ({ ...view, laps, series: { ...view.series, lines } });
const detail: RunDetail = {
  id: activityId, startTime, endTime, summary, sourceUnavailable: false,
  processing: { status: "ready", stale: false, updateFailed: false, errorCode: null }, revisionId: "chart-revision",
  view,
};
async function openRun(page: Page, run: RunDetail = detail, theme?: string) {
  if (theme) await page.addInitScript((t) => localStorage.setItem("rg-theme", t), theme);
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "chart-user", email: "chart@example.test", displayName: "Chart test", status: "Approved" } } }));
  await page.route(`**/api/v2/runs/${activityId}`, (route) => route.fulfill({ json: run }));
  await page.goto(`/extractions/${activityId}`);
  await expect(page.locator(".runs-charts")).toBeVisible();
}

const paths = (page: Page) => page.locator(".runs-charts svg .ts-chart__line path");
const metricButton = (page: Page, name: string) => page.locator(".runs-chart-switch").getByRole("button", { name, exact: true });

test("one chart switches metric; pauses and missing values stay breaks", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openRun(page);
  await expect(page.locator(".runs-charts svg")).toHaveCount(1);
  await expect(page.locator(".runs-chart-switch button")).toHaveText(["Pace", "HR", "Cadence", "Elevation"]);
  await expect(page.getByRole("button", { name: /ซูม|คืนช่วง/ })).toHaveCount(0);
  await expect(page.locator('.runs-charts input[type="range"]')).toHaveCount(0);
  await expect(metricButton(page, "Pace")).toHaveAttribute("aria-pressed", "true");
  await expect(paths(page)).toHaveCount(3); // pace gap at 40 s and the pause between lines
  await metricButton(page, "HR").click();
  await expect(metricButton(page, "HR")).toHaveAttribute("aria-pressed", "true");
  await expect(paths(page)).toHaveCount(3); // HR gap at 30 s
  await metricButton(page, "Cadence").click();
  await expect(paths(page)).toHaveCount(2);
  await metricButton(page, "Elevation").click();
  await expect(paths(page)).toHaveCount(2);
  expect(errors).toEqual([]);
});

test("keyboard arrows inspect points and the readout shows km and the value", async ({ page }) => {
  await openRun(page);
  const readout = page.locator(".runs-chart-readout");
  await page.locator(".runs-chart-interaction").focus();
  await page.keyboard.press("ArrowRight");
  await expect(readout).toContainText("0.00 กม.");
  await expect(readout).toContainText("4:10");
  await page.keyboard.press("ArrowRight");
  await expect(readout).toContainText("0.04 กม.");
  await page.keyboard.press("ArrowLeft");
  await expect(readout).toContainText("0.00 กม.");
  await metricButton(page, "HR").click();
  await page.locator(".runs-chart-interaction").focus();
  await page.keyboard.press("End");
  await expect(readout).toContainText("5.96 กม.");
  await expect(readout).toContainText("150 bpm");
  await expect(readout).not.toContainText("sourceReferences");
});

test("a gap point reads as no data, not zero", async ({ page }) => {
  await openRun(page);
  await metricButton(page, "HR").click();
  await page.locator(".runs-chart-interaction").focus();
  await page.keyboard.press("Home");
  for (let i = 0; i < 30; i++) await page.keyboard.press("ArrowRight");
  await expect(page.locator(".runs-chart-readout")).toContainText("1.20 กม. · ไม่มีข้อมูล");
});

test("390px: tap inspects, chart is 220px tall, page does not overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await openRun(page);
  const plot = page.locator(".runs-chart-interaction");
  await plot.scrollIntoViewIfNeeded();
  await expect(plot).toHaveCSS("touch-action", "pan-y");
  const svg = plot.locator("svg");
  const box = await svg.boundingBox();
  expect(box!.height).toBeCloseTo(220, 0);
  expect(box!.width).toBeGreaterThan(300);
  await svg.dispatchEvent("pointerdown", { clientX: box!.x + box!.width / 2, clientY: box!.y + box!.height / 2, pointerType: "touch", bubbles: true });
  await expect(page.locator(".runs-chart-readout strong")).toContainText("กม.");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test("a metric with no data shows an empty message, never zeros", async ({ page }) => {
  await openRun(page, { ...detail, view: withLines(view.series.lines.map((line) => line.map((p) => ({ ...p, cadenceStepsPerMinute: null })))) });
  await metricButton(page, "Cadence").click();
  await expect(page.locator(".runs-chart-empty")).toContainText("ไม่มีข้อมูล Cadence");
  await expect(page.locator(".runs-charts svg")).toHaveCount(0);
  await metricButton(page, "HR").click();
  await expect(page.locator(".runs-charts svg")).toHaveCount(1);
});

test("a stop spike does not flatten the pace line", async ({ page }) => {
  const lines = [range(0, 100).map((t) => point(t, { paceSecondsPerKm: t === 50 ? 2400 : 300 + (t % 10) }))];
  await openRun(page, { ...detail, view: withLines(lines) });
  const tick = page.locator(".runs-charts svg text").filter({ hasText: /^\d+:\d\d$/ });
  await expect(tick.first()).toBeVisible();
  const labels = await tick.allTextContents();
  expect(labels.length).toBeGreaterThan(0);
  for (const label of labels) expect(Number(label.split(":")[0])).toBeLessThan(10);
});

test("no distance series means no chart", async ({ page }) => {
  await openRun(page, { ...detail, view: withLines([]) });
  await expect(page.locator(".runs-charts svg")).toHaveCount(0);
  await expect(page.locator(".runs-chart-switch")).toHaveCount(0);
});

test("points that share a distance across a break stay separately selectable by arrows", async ({ page }) => {
  const at = (elapsedSeconds: number, heartRateBpm: number) => point(elapsedSeconds, { heartRateBpm, distanceMeters: 100 });
  await openRun(page, { ...detail, view: withLines([[at(0, 120), at(4, 140)], [at(4, 175), at(8, 150)]], []) });
  await metricButton(page, "HR").click();
  await page.locator(".runs-chart-interaction").focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".runs-chart-readout")).toContainText("175 bpm");
});

for (const theme of ["latte", "mocha"]) {
  for (const width of [390, 1280]) {
    test(`visual: chart in ${theme} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openRun(page, detail, theme);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await page.locator(".runs-chart-interaction").focus();
      await page.keyboard.press("Home");
      await page.keyboard.press("ArrowRight");
      await page.locator(".runs-charts").screenshot({ path: `test-results/run-chart-${theme}-${width}.png` });
    });
  }
}
