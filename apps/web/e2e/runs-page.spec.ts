import { expect, test, type Page } from "@playwright/test";

const id = "10000000-0000-4000-8000-000000000001";
const run = {
  id,
  startTime: "2026-09-01T00:00:00.000Z",
  endTime: "2026-09-01T00:25:00.000Z",
  summary: {
    distanceMeters: 5000, timerTimeSeconds: 1500, elapsedTimeSeconds: 1510, movingTimeSeconds: null, averageSpeedMps: 10 / 3,
    averagePaceSecondsPerKm: 300, averageHeartRateBpm: 150, averagePowerWatts: null, averageCadenceStepsPerMinute: 170,
  },
  processing: { status: "ready", stale: false, updateFailed: false, errorCode: null },
  sourceUnavailable: false, revisionId: "revision-1", possibleDuplicate: false,
};

async function mockRuns(page: Page) {
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: {
    user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false,
  } }));
  await page.route("**/api/v2/runs?*", route => route.fulfill({ json: { items: [run], total: 1, limit: 50, offset: 0 } }));
  await page.route("**/api/v2/garmin/sync/latest", route => route.fulfill({ json: { lastSuccessSyncAt: null, job: null, nextIncrementalAt: null } }));
  await page.route("**/api/v2/garmin/connection", route => route.fulfill({ json: { status: "connected", keyExpiresOn: "2099-01-01", daysLeft: 400 } }));
  await page.goto("/history");
  await expect(page.getByTestId("history-table")).toBeVisible();
}

test.use({ viewport: { width: 390, height: 844 } });

test("select mode swaps the tab bar for the export bar and Done brings it back", async ({ page }) => {
  await mockRuns(page);
  const tabBar = page.getByRole("navigation", { name: "เมนูหลัก" });
  const exportBar = page.getByRole("region", { name: "ส่งออกกิจกรรมที่เลือก" });
  await expect(tabBar).toBeVisible();
  await expect(exportBar).toHaveCount(0);

  await page.getByRole("button", { name: "เลือก", exact: true }).click();
  await expect(tabBar).toBeHidden();
  await expect(exportBar).toBeVisible();
  const box = await exportBar.boundingBox();
  expect(box!.y + box!.height).toBeGreaterThan(844 - 2);

  await page.getByRole("button", { name: "เสร็จ", exact: true }).click();
  await expect(exportBar).toHaveCount(0);
  await expect(tabBar).toBeVisible();
});

test("leaving Runs in select mode restores the tab bar", async ({ page }) => {
  await mockRuns(page);
  await page.getByRole("button", { name: "เลือก", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "เมนูหลัก" })).toBeHidden();
  await page.goto("/settings");
  await expect(page.getByRole("navigation", { name: "เมนูหลัก" })).toBeVisible();
});

test("the + menu offers add files and Garmin backfill", async ({ page }) => {
  await mockRuns(page);
  await page.getByRole("button", { name: "เพิ่ม", exact: true }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["เพิ่มไฟล์", "ดึงย้อนหลังจาก Garmin"]);
  await page.getByRole("menuitem", { name: "เพิ่มไฟล์" }).click();
  await expect(page.getByRole("dialog", { name: "เพิ่มไฟล์" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "เพิ่ม", exact: true }).click();
  await page.getByRole("menuitem", { name: "ดึงย้อนหลังจาก Garmin" }).click();
  await expect(page.getByTestId("backfill-sheet")).toBeVisible();
  await expect(page.getByTestId("garmin-sheet")).toHaveCount(0);
});
