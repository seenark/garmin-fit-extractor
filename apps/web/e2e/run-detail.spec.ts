import { expect, test, type Page } from "@playwright/test";
import { layoutShiftSources, observeLayoutShifts, settledCls } from "./cls";
import type { RunDetail, RunHrZones } from "../src/lib/runs-types";

const id = "44444444-4444-4444-8444-444444444444";
const summary = { distanceMeters: 5000, timerTimeSeconds: 1500, elapsedTimeSeconds: 1560, movingTimeSeconds: null, averageSpeedMps: 3.3, averagePaceSecondsPerKm: 300, averageHeartRateBpm: 148, averagePowerWatts: null, averageCadenceStepsPerMinute: null };
const lap = (index: number, pace: number, hr: number, trigger = "distance") => ({ index, startTime: null, endTime: null, startElapsedSeconds: index * 300, endElapsedSeconds: index * 300 + 300, trigger, summary: { ...summary, distanceMeters: 1000, timerTimeSeconds: pace, averagePaceSecondsPerKm: pace, averageHeartRateBpm: hr } });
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

let current: RunDetail = detail;
const withLaps = (laps: NonNullable<RunDetail["view"]>["laps"]): RunDetail => ({ ...detail, view: { ...detail.view!, laps } });
const manyLaps = (count: number) => Array.from({ length: count }, (_, i) => lap(i, 280 + ((i * 17) % 60), 140 + (i % 20)));

async function open(page: Page, calls: string[] = [], run: RunDetail = detail) {
  current = run;
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/**", (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === `/api/v2/runs/${id}/reprocess`) { calls.push("reprocess"); return route.fulfill({ status: 202, json: { activityId: id, status: "queued" } }); }
    if (pathname === `/api/v2/runs/${id}` && request.method() === "DELETE") { calls.push("delete"); return route.fulfill({ status: 204 }); }
    if (pathname === `/api/v2/runs/${id}`) return route.fulfill({ json: current });
    if (pathname === "/api/v2/runs") return route.fulfill({ json: { items: [], total: 0, limit: 50, offset: 0 } });
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: "no" } } });
  });
  await page.goto(`/extractions/${id}?offset=0&order=asc`);
}

const openMenu = async (page: Page) => { await page.getByRole("button", { name: "เมนูเพิ่มเติม" }).click(); };

test("header, huge distance, two-column stat grid, chart, laps, one zone strip, limitations; no segments, LT or JSON", async ({ page }) => {
  await open(page);
  await expect(page.locator(".eyebrow")).toContainText("2569");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("กิจกรรมวิ่ง");
  await expect(page.locator(".titlewrap").getByTestId("run-icon")).toHaveCount(1);
  await expect(page.getByTestId("run-distance")).toContainText("5");
  const stats = page.locator(".rd-stats > .rd-stat");
  await expect(stats).toHaveCount(7);
  await expect(page.locator(".rd-stats")).toContainText("Timer Time");
  await expect(page.locator(".rd-stats")).toContainText("0:25:00");
  await expect(page.locator(".rd-stats")).toContainText("148");
  await expect(page.locator(".rd-stats")).toContainText("35");
  await expect(page.getByTestId("run-shoe-cell")).toContainText("เลือกรองเท้า");
  await expect(page.locator(".rd-lap")).toHaveCount(3);
  await expect(page.locator("table")).toHaveCount(0);
  await expect(page.locator(".runs-hr-zones .zone-bar")).toHaveCount(1);
  await expect(page.locator(".runs-hr-zones .zone-bar-segment")).toHaveCount(4);
  await expect(page.locator(".run-limitations li")).toHaveCount(2);
  await expect(page.locator(".run-limitations")).not.toContainText(/SESSION_DISTANCE_MISMATCH|SOMETHING_NEW/);
  await expect(page.getByText(/Detected Segment|LT1|LT2/)).toHaveCount(0);
  await expect(page.locator("pre, .raw-json")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "AI-coach JSON" })).toHaveCount(0);
});

test("the Run Type names the page and a shoe split reads 'name +N'", async ({ page }) => {
  const usage = (shoeId: string, displayName: string) => ({ shoeId, displayName, distanceMeters: 2500, source: "Manual" as const });
  await open(page, [], { ...detail, runType: "Tempo", shoeUsages: [usage("a", "Nike Alpha"), usage("b", "Asics Beta")] });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Tempo");
  await expect(page.getByTestId("run-shoe-cell")).toContainText("Nike Alpha +1");
});

test("the shoe cell opens the Shoe Usage editor in a sheet", async ({ page }) => {
  await page.route("**/api/v2/shoes", (route) => route.fulfill({ json: { shoes: [{ id: "s1", displayName: "Nike Alpha", retired: false }] } }));
  await open(page);
  await page.getByTestId("run-shoe-cell").click();
  const sheet = page.getByTestId("run-shoes");
  await expect(sheet.getByRole("radio", { name: "คู่เดียว" })).toBeChecked();
  await expect(sheet.getByRole("combobox")).toBeVisible();
});

test("share icon opens the share screen and the ••• sheet has no share entry", async ({ page }) => {
  await open(page);
  await openMenu(page);
  await expect(page.getByRole("menuitem", { name: "แชร์โซเชียล" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "แชร์โซเชียล" }).click();
  await expect(page).toHaveURL(new RegExp(`/extractions/${id}/share\\?.*order=asc`));
});

test("share icon is disabled with a reason while processing is unfinished", async ({ page }) => {
  await open(page, [], { ...detail, revisionId: null });
  const share = page.getByRole("button", { name: "แชร์โซเชียล" });
  await expect(share).toBeDisabled();
  await expect(share).toHaveAttribute("title", "สร้างภาพได้เมื่อประมวลผลเสร็จ");
});

test("••• sheet reprocesses the run", async ({ page }) => {
  const calls: string[] = [];
  await open(page, calls);
  await openMenu(page);
  await page.getByRole("menuitem", { name: "ประมวลผลใหม่" }).click();
  await expect.poll(() => calls).toEqual(["reprocess"]);
});

test("••• sheet deletes after an alert confirmation and returns to Runs keeping the order", async ({ page }) => {
  const calls: string[] = [];
  await open(page, calls);
  await openMenu(page);
  await page.getByRole("menuitem", { name: "ลบกิจกรรม", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await page.getByTestId("confirm-delete").getByRole("button", { name: "ยกเลิก" }).click();
  expect(calls).toEqual([]);
  await openMenu(page);
  await page.getByRole("menuitem", { name: "ลบกิจกรรม", exact: true }).click();
  await page.getByTestId("confirm-delete").getByRole("button", { name: "ลบกิจกรรม" }).click();
  await expect(page).toHaveURL(/\/history\?.*order=asc/);
  expect(calls).toEqual(["delete"]);
});

for (const [item, sheetTitle, heading] of [["AI-coach JSON", "AI-coach JSON", "Coach JSON"], ["Full-data JSON", "Full-data JSON", "Full JSON"]] as const) {
  test(`••• sheet opens ${item} with the privacy options and only that export`, async ({ page }) => {
    await open(page);
    await openMenu(page);
    await page.getByRole("menuitem", { name: item }).click();
    const sheet = page.getByRole("dialog", { name: sheetTitle });
    await expect(sheet.getByRole("group", { name: "ข้อมูลส่วนตัวใน JSON" })).toBeVisible();
    await expect(sheet.getByRole("checkbox", { name: "รวมข้อมูลตำแหน่ง" })).not.toBeChecked();
    await expect(sheet.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    await expect(sheet.getByRole("heading", { level: 3 })).toHaveCount(1);
  });
}

test("each lap is a row with pace, heart rate and a speed bar; the fastest is marked", async ({ page }) => {
  await open(page);
  const rows = page.locator(".rd-lap");
  await expect(rows.nth(0)).toContainText("5:10");
  await expect(rows.nth(0)).toContainText("HR 140");
  await expect(rows.nth(0)).toContainText("ช้ากว่าเฉลี่ย");
  await expect(rows.nth(1)).toContainText("เร็วที่สุด");
  await expect(rows.nth(1)).toContainText("เร็วกว่าเฉลี่ย");
  const width = (row: number) => rows.nth(row).locator(".rd-lap-bar i").evaluate((el) => el.getBoundingClientRect().width);
  expect(await width(1)).toBeGreaterThan(await width(0));
});

test("the strip says where a manual lap came from", async ({ page }) => {
  await open(page, [], withLaps([lap(0, 300, 140, "manual"), lap(1, 290, 150, "distance")]));
  await expect(page.locator(".rd-lap").nth(0)).toContainText("คุณกดปุ่ม Lap เอง");
});

test("no laps shows a short message instead of rows", async ({ page }) => {
  await open(page, [], withLaps([]));
  await expect(page.locator(".rd-laps")).toContainText("ไม่มี Lap ที่บันทึกไว้");
  await expect(page.locator(".rd-lap")).toHaveCount(0);
});

test("22 laps list as 22 rows at 390px without overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await open(page, [], withLaps(manyLaps(22)));
  await expect(page.locator(".rd-lap")).toHaveCount(22);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test("the page does not shift while it loads (CLS ≤ 0.05)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await observeLayoutShifts(page);
  await open(page, [], withLaps(manyLaps(9)));
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const cls = await settledCls(page);
  expect(cls, JSON.stringify(await layoutShiftSources(page))).toBeLessThanOrEqual(0.05);
});

for (const theme of ["light", "dark"]) {
  for (const width of [390]) {
    test(`screenshot: run page in ${theme} at ${width}px`, async ({ page }) => {
      await page.addInitScript((value) => localStorage.setItem("rg-theme", value), theme);
      await page.setViewportSize({ width, height: 900 });
      await open(page, [], withLaps(manyLaps(22)));
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(page.locator(".rd-lap")).toHaveCount(22);
      await page.screenshot({ path: `test-results/run-page-${theme}-${width}.png`, fullPage: true });
    });
  }
}

for (const width of [390]) {
  test(`layout fits a ${width}px viewport`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    await expect(page.locator(".rd-lap")).toHaveCount(3);
    await expect(page.locator(".runs-hr-zones .zone-bar")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await expect(page.getByRole("button", { name: "เมนูเพิ่มเติม" })).toBeInViewport();
  });
}
