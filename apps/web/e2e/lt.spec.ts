import { expect, test, type Page } from "@playwright/test";
import type { RunDetail } from "../src/lib/runs-types";
import type { LtTest } from "../src/lib/lt-api";

const id = "33333333-3333-4333-8333-333333333333";
const summary = { distanceMeters: 10000, timerTimeSeconds: 3300, elapsedTimeSeconds: 3300, movingTimeSeconds: null, averageSpeedMps: 3, averagePaceSecondsPerKm: 330, averageHeartRateBpm: 150, averagePowerWatts: null, averageCadenceStepsPerMinute: null };
const detail: RunDetail = {
  id, startTime: "2026-11-28T06:00:00Z", endTime: "2026-11-28T06:55:00Z", summary, sourceUnavailable: false,
  processing: { status: "ready", stale: false, updateFailed: false, errorCode: null }, revisionId: "lt-revision",
  view: { laps: [], timerEvents: [], series: { gapSeconds: 5, originalCount: 0, lines: [] }, deviceReportedThresholds: [], warnings: [] },
  hrZones: { source: "unknown", boundariesBpm: null, buckets: null },
};
const testWindow = { method: "manual-lap-20" as const, startSeconds: 1500, endSeconds: 2700 };
const preview = { window: testWindow, lthrBpm: 165, ltPaceSecondsPerKm: 312.5, movingSeconds: 1200, checks: [], status: "ok" as const };
const savedTest: LtTest = { id: "t1", activityId: id, testedAt: detail.startTime!, window: testWindow, lthrBpm: 165, ltPaceSecondsPerKm: 312.5, movingSeconds: 1200, status: "ok", checks: [], note: null, confirmed: false };

async function mock(page: Page, saved: { value: boolean }) {
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route(`**/api/v2/runs/${id}`, (route) => route.fulfill({ json: detail }));
  await page.route("**/api/v2/lt/preview", (route) => route.fulfill({ json: { activityId: id, testedAt: detail.startTime, preview } }));
  await page.route("**/api/v2/lt/tests", (route) => {
    if (route.request().method() === "POST") { saved.value = true; return route.fulfill({ status: 201, json: { test: savedTest, current: { ...savedTest, source: "latest-test" } } }); }
    return route.fulfill({ json: { items: saved.value ? [savedTest] : [] } });
  });
  await page.route("**/api/v2/lt/current", (route) => route.fulfill({ json: { current: saved.value ? { ...savedTest, source: "latest-test" } : null } }));
}

test("preview and save from the run menu, then the LT page shows the value and history", async ({ page }) => {
  const saved = { value: false };
  await mock(page, saved);
  await page.goto(`/extractions/${id}`);
  await page.getByRole("button", { name: "เมนูเพิ่มเติม" }).click();
  await page.getByRole("menuitem", { name: "ใช้ run นี้คำนวณ LT" }).click();

  const sheet = page.getByRole("dialog", { name: "ใช้ run นี้คำนวณ LT" });
  await expect(sheet).toContainText("25:00 ถึง 45:00");
  await expect(sheet).toContainText("165");
  await expect(sheet).toContainText("5:13");
  expect(saved.value).toBe(false);

  await sheet.getByRole("button", { name: "บันทึกเป็นค่า LT" }).click();
  await expect(sheet.getByRole("status")).toContainText("บันทึกแล้ว");
  await sheet.getByRole("link", { name: "ไปหน้า LT" }).click();

  await expect(page).toHaveURL(/\/lt$/);
  await expect(page.getByTestId("lt-current")).toContainText("165");
  await expect(page.getByTestId("lt-current")).toContainText("5:13");
  await expect(page.getByText("คำนวณจาก run วันที่")).toBeVisible();
  await expect(page.locator(".lt-history li")).toHaveCount(1);
});

test("LT is in the main navigation and the page invites a first test", async ({ page }) => {
  await mock(page, { value: false });
  await page.goto("/lt");
  await expect(page.getByRole("navigation", { name: "เมนูหลัก" }).getByRole("link", { name: "LT" })).toBeVisible();
  await expect(page.getByText("ยังไม่มีผลเทสต์")).toBeVisible();
});
