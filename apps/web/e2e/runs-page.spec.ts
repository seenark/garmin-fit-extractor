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
  const exportBar = page.getByRole("region", { name: "แถบส่งออก" });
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

test("the + sheet offers add files and Garmin backfill", async ({ page }) => {
  await mockRuns(page);
  await page.getByRole("button", { name: "เพิ่ม", exact: true }).click();
  const plus = page.getByRole("dialog", { name: "เพิ่ม", exact: true });
  await expect(plus.getByRole("button").filter({ hasNotText: "ปิด" })).toHaveText(["เพิ่มไฟล์", "ดึงย้อนหลังจาก Garmin"]);
  await plus.getByRole("button", { name: "เพิ่มไฟล์" }).click();
  await expect(page.getByRole("dialog", { name: "เพิ่มไฟล์" })).toBeVisible();
  await expect(plus).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "เพิ่ม", exact: true }).click();
  await page.getByRole("dialog", { name: "เพิ่ม", exact: true }).getByRole("button", { name: "ดึงย้อนหลังจาก Garmin" }).click();
  await expect(page.getByTestId("backfill-sheet")).toBeVisible();
  await expect(page.getByTestId("garmin-sheet")).toHaveCount(0);
});

test("the nav bar holds เลือก on the left and sort, sync and + on the right, each at least 44px", async ({ page }) => {
  await mockRuns(page);
  const bar = page.locator("header.nav-bar");
  for (const control of [bar.getByRole("button", { name: "เลือก", exact: true }), bar.getByTestId("runs-sort"), bar.getByTestId("runs-sync"), bar.getByRole("button", { name: "เพิ่ม", exact: true })]) {
    const box = (await control.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(43.5);
    expect(box.height).toBeGreaterThanOrEqual(43.5);
  }
  expect((await bar.getByRole("button", { name: "เลือก", exact: true }).boundingBox())!.x).toBeLessThan(120);
  expect((await bar.getByTestId("runs-sort").boundingBox())!.x).toBeGreaterThan(200);
});

test("a row shows its Run Type or กิจกรรมวิ่ง, date, pace and distance", async ({ page }) => {
  await mockRuns(page);
  const row = page.getByTestId("history-table").getByRole("link").first();
  await expect(row).toContainText("กิจกรรมวิ่ง");
  await expect(row).toContainText("5:00 /กม.");
  await expect(row).toContainText("5.00");
  await expect(row.getByTestId("run-icon")).toBeVisible();
});
