import { expect, test, type Page } from "@playwright/test";
import type { RunDetail } from "../src/lib/runs-types";

const id = "99999999-9999-4999-8999-999999999999";
const run: RunDetail = {
  id, startTime: "2026-12-01T23:30:00Z", endTime: null, sourceUnavailable: false, revisionId: "revision-one",
  summary: { distanceMeters: 5000, timerTimeSeconds: 1500, elapsedTimeSeconds: 1560, movingTimeSeconds: null, averageSpeedMps: 3.3, averagePaceSecondsPerKm: 300, averageHeartRateBpm: 148, averagePowerWatts: null, averageCadenceStepsPerMinute: null },
  processing: { status: "processing", stale: false, updateFailed: false, errorCode: null },
  localDate: "2026-12-02", matchedWorkout: null, routeShape: null,
  view: { laps: [], timerEvents: [], series: { gapSeconds: 5, originalCount: 0, lines: [] }, deviceReportedThresholds: [], warnings: [] },
};
const onRun = new RegExp(`/extractions/${id}(\\?.*)?$`);
const TOOLS = ["สไตล์", "ธีม", "พื้นหลัง", "ขนาด", "ตัวเลข", "ชื่อ", "แผนที่", "แสดง"];

test.use({ viewport: { width: 390, height: 844 } });

async function mock(page: Page) {
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route(`**/api/v2/runs/${id}`, (route) => route.fulfill({ json: run }));
}
const editor = (page: Page) => page.getByTestId("share-screen");

test("opens from the run page, offers all eight tools, and ยกเลิก returns to the run", async ({ page }) => {
  await mock(page);
  await page.goto(`/extractions/${id}`);
  await page.getByRole("button", { name: "แชร์โซเชียล" }).click();
  await expect(page).toHaveURL(new RegExp(`/extractions/${id}/share`));
  await expect(editor(page)).toBeVisible();
  await expect(page.getByRole("navigation", { name: "เมนูหลัก" })).toHaveCount(0);
  // The spring slide settles at rest: no transform left behind.
  await expect.poll(() => editor(page).evaluate((el) => getComputedStyle(el).transform)).toBe("none");

  const tablist = page.getByRole("tablist", { name: "เครื่องมือ" });
  await expect(tablist.getByRole("tab")).toHaveText(TOOLS);
  for (const tool of TOOLS) {
    const tab = page.getByRole("tab", { name: tool });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tabpanel")).toBeVisible();
    expect((await tab.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await page.getByRole("tab", { name: "สไตล์" }).click();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "ธีม" })).toBeFocused();
  await expect(page.getByRole("tab", { name: "ธีม" })).toHaveAttribute("aria-selected", "true");

  await page.getByRole("button", { name: "ยกเลิก", exact: true }).click();
  await expect(page).toHaveURL(onRun);
  await expect(page.getByTestId("share-screen")).toHaveCount(0);
});

test("a direct link shows the editor at once, and ยกเลิก goes to the run", async ({ page }) => {
  await mock(page);
  await page.goto(`/extractions/${id}/share`);
  await expect(editor(page)).toBeVisible();
  expect(await editor(page).evaluate((el) => getComputedStyle(el).transform)).toBe("none");
  await page.getByRole("button", { name: "ยกเลิก", exact: true }).click();
  await expect(page).toHaveURL(onRun);
});

test("pulling the top bar down closes the editor; a short pull springs back", async ({ page }) => {
  await mock(page);
  await page.goto(`/extractions/${id}/share`);
  await expect(editor(page)).toBeVisible();
  const bar = (await page.locator(".share-topbar").boundingBox())!;
  const x = bar.x + bar.width / 2 + 60;
  const y = bar.y + bar.height / 2;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 80, { steps: 6 });
  await page.waitForTimeout(250); // a resting finger carries no flick
  await page.mouse.up();
  await expect.poll(() => editor(page).evaluate((el) => getComputedStyle(el).transform)).toBe("none");
  await expect(page).toHaveURL(/\/share/);

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 600, { steps: 10 });
  await page.mouse.up();
  await expect(page).toHaveURL(onRun);
});

test("with reduced motion the editor leaves without sliding", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mock(page);
  await page.goto(`/extractions/${id}`);
  await page.getByRole("button", { name: "แชร์โซเชียล" }).click();
  await expect(editor(page)).toBeVisible();
  expect(await editor(page).evaluate((el) => getComputedStyle(el).transform)).toBe("none");
  await page.getByRole("button", { name: "ยกเลิก", exact: true }).click();
  await expect(page).toHaveURL(onRun);
});

test("the save sheet offers แชร์ only when the browser can share the PNG file", async ({ page }) => {
  await mock(page);
  await page.goto(`/extractions/${id}/share`);
  await expect(page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" })).toBeVisible();
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "บันทึก" });
  await expect(sheet.getByRole("button", { name: "บันทึกภาพ PNG" })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "แชร์", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);

  await page.addInitScript(() => {
    (window as unknown as { shared: string[] }).shared = [];
    navigator.canShare = (data?: ShareData) => (data?.files?.length ?? 0) > 0;
    navigator.share = async (data?: ShareData) => { (window as unknown as { shared: string[] }).shared.push(data!.files![0]!.name); };
  });
  await page.reload();
  await expect(page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" })).toBeVisible();
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  const share = sheet.getByRole("button", { name: "แชร์", exact: true });
  await expect(share).toBeEnabled();
  await share.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { shared: string[] }).shared)).toEqual(["run-card.png"]);
  await expect(sheet).toHaveCount(0);
});
