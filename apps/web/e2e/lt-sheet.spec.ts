import { expect, test, type Page } from "@playwright/test";
import type { RunDetail } from "../src/lib/runs-types";
import type { LtCheck, LtPreview } from "../src/lib/lt-api";

const id = "44444444-4444-4444-8444-444444444444";
const summary = { distanceMeters: 10000, timerTimeSeconds: 3300, elapsedTimeSeconds: 3300, movingTimeSeconds: null, averageSpeedMps: 3, averagePaceSecondsPerKm: 330, averageHeartRateBpm: 150, averagePowerWatts: null, averageCadenceStepsPerMinute: null };
const detail: RunDetail = {
  id, startTime: "2026-11-28T06:00:00Z", endTime: "2026-11-28T06:55:00Z", summary, sourceUnavailable: false,
  processing: { status: "ready", stale: false, updateFailed: false, errorCode: null }, revisionId: "lt-sheet-revision",
  view: { laps: [], timerEvents: [], series: { gapSeconds: 5, originalCount: 0, lines: [] }, deviceReportedThresholds: [], warnings: [] },
  hrZones: { source: "unknown", boundariesBpm: null, buckets: null },
};
const base = { lthrBpm: 165, ltPaceSecondsPerKm: 312.5, movingSeconds: 1100 };
const pause: LtCheck = { "pause-in-window": { offsetSeconds: 500, lengthSeconds: 100 } };

async function open(page: Page, respond: (body: { windowStartMinute?: number }) => LtPreview, saves: unknown[]) {
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route(`**/api/v2/runs/${id}`, (route) => route.fulfill({ json: detail }));
  await page.route("**/api/v2/lt/preview", (route) => route.fulfill({ json: { activityId: id, testedAt: detail.startTime, preview: respond(route.request().postDataJSON()) } }));
  await page.route("**/api/v2/lt/tests", (route) => {
    saves.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: { test: {}, current: null } });
  });
  await page.route("**/api/v2/lt/current", (route) => route.fulfill({ json: { current: null } }));
  await page.goto(`/extractions/${id}`);
  await page.getByRole("button", { name: "เมนูเพิ่มเติม" }).click();
  await page.getByRole("menuitem", { name: "ใช้ run นี้คำนวณ LT" }).click();
  return page.getByRole("dialog", { name: "ใช้ run นี้คำนวณ LT" });
}

test("a result that needs confirmation explains why and is kept with 'ใช้ผลนี้ต่อ'", async ({ page }) => {
  const saves: unknown[] = [];
  const sheet = await open(page, () => ({
    ...base, status: "needs-confirmation", checks: [pause],
    window: { method: "manual-lap-30-last-20", startSeconds: 1500, endSeconds: 2700 },
  }), saves);

  await expect(sheet).toContainText("20 นาทีสุดท้ายของ Lap ที่กดเองยาวราว 30 นาที");
  await expect(sheet).toContainText("หยุดพักที่นาที 8:20 ของเทสต์ นาน 100 วินาที");
  await expect(sheet).toContainText("ไม่ต้องรอไฟแดง");
  await expect(sheet).not.toContainText(/pause-in-window|manual-lap|needs-confirmation/);
  expect(saves).toHaveLength(0);

  await sheet.getByRole("button", { name: "ใช้ผลนี้ต่อ" }).click();
  await expect(sheet.getByRole("status")).toContainText("บันทึกแล้ว");
  expect(saves).toEqual([{ activityId: id, confirm: true }]);
});

test("without a window the sheet asks for the start minute and recalculates", async ({ page }) => {
  const saves: unknown[] = [];
  const sheet = await open(page, ({ windowStartMinute }) => windowStartMinute === undefined
    ? { window: null, lthrBpm: null, ltPaceSecondsPerKm: null, movingSeconds: 0, checks: ["no-window"], status: "unusable" }
    : { ...base, movingSeconds: 1200, status: "ok", checks: [], window: { method: "user-start", startSeconds: windowStartMinute * 60, endSeconds: windowStartMinute * 60 + 1200 } }, saves);

  await expect(sheet).toContainText("หาช่วง 20 นาทีของเทสต์ไม่เจอ");
  await expect(sheet).not.toContainText("no-window");
  await expect(sheet.getByRole("button", { name: "บันทึกเป็นค่า LT" })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  expect((await sheet.getByLabel("ช่วงเทสต์เริ่มนาทีที่").boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await sheet.getByLabel("ช่วงเทสต์เริ่มนาทีที่").fill("25");
  await sheet.getByRole("button", { name: "คำนวณจากนาทีนี้" }).click();

  await expect(sheet).toContainText("25:00 ถึง 45:00");
  await expect(sheet).toContainText("ตามนาทีเริ่มที่คุณระบุเอง");
  await sheet.getByRole("button", { name: "บันทึกเป็นค่า LT" }).click();
  await expect(sheet.getByRole("status")).toContainText("บันทึกแล้ว");
  expect(saves).toEqual([{ activityId: id, confirm: false, windowStartMinute: 25 }]);
});
