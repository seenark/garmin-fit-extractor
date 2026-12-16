import { expect, test } from "@playwright/test";
import type { RunDetail } from "../src/lib/runs-types";

const id = "77777777-7777-4777-8777-777777777777";
const run: RunDetail = {
  id, startTime: "2026-12-01T23:30:00Z", endTime: null, sourceUnavailable: false, revisionId: "revision-one",
  summary: { distanceMeters: 5000, timerTimeSeconds: 1500, elapsedTimeSeconds: 1560, movingTimeSeconds: null, averageSpeedMps: 3.3, averagePaceSecondsPerKm: 300, averageHeartRateBpm: 148, averagePowerWatts: null, averageCadenceStepsPerMinute: null },
  processing: { status: "processing", stale: false, updateFailed: false, errorCode: null },
  localDate: "2026-12-02", matchedWorkout: null, routeShape: null,
  view: { laps: [], timerEvents: [], series: { gapSeconds: 5, originalCount: 0, lines: [] }, deviceReportedThresholds: [], warnings: [] },
};
const TOOLS = ["สไตล์", "ธีม", "พื้นหลัง", "ขนาด", "ตัวเลข", "ชื่อ", "แผนที่", "แสดง"];

for (const [name, viewport] of [["phone", { width: 390, height: 844 }]] as const) {
  for (const theme of ["latte", "mocha"] as const) {
    test(`editor keeps the preview large and the tool panel clear of it on a ${name} (${theme})`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.addInitScript((value) => localStorage.setItem("rg-theme", value), theme);
      await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
      await page.route(`**/api/v2/runs/${id}`, (route) => route.fulfill({ json: run }));
      await page.goto(`/extractions/${id}/share`);
      const preview = page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" });
      await expect(preview).toBeVisible();
      await expect.poll(() => preview.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);

      const tablist = page.getByRole("tablist", { name: "เครื่องมือ" });
      await expect(tablist.getByRole("tab")).toHaveText(TOOLS);
      await expect(page.getByRole("tab", { name: "สไตล์" })).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("tabpanel")).toHaveCount(1);

      const stage = (await page.locator(".share-stage").boundingBox())!;
      const panel = (await page.getByRole("tabpanel").boundingBox())!;
      expect(stage.height).toBeGreaterThan(viewport.height * 0.45);
      expect(stage.y + stage.height).toBeLessThanOrEqual(panel.y);
      expect(panel.y + panel.height).toBeLessThanOrEqual((await tablist.boundingBox())!.y + 1);

      // Switching tools swaps the panel's controls and never resizes the preview.
      for (const tool of TOOLS) {
        await page.getByRole("tab", { name: tool }).click();
        await expect(page.getByRole("tab", { name: tool })).toHaveAttribute("aria-selected", "true");
        expect((await page.locator(".share-stage").boundingBox())!.height).toBe(stage.height);
        expect(await page.getByRole("tabpanel").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      }

      const before = await preview.getAttribute("src");
      await page.getByRole("tab", { name: "แสดง" }).click();
      await page.getByRole("checkbox", { name: /Runner/ }).uncheck();
      await expect.poll(() => preview.getAttribute("src")).not.toBe(before);
      await page.screenshot({ path: `/tmp/share-editor-${name}-${theme}.png` });
    });
  }
}

test("the save sheet offers PNG and video, and Replay starts only from the play button", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route(`**/api/v2/runs/${id}`, (route) => route.fulfill({ json: run }));
  await page.goto(`/extractions/${id}/share`);
  await expect(page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" })).toBeVisible();
  await expect(page.getByRole("button", { name: "ยกเลิก", exact: true })).toBeVisible();

  const sheet = page.getByRole("dialog", { name: "บันทึก" });
  await expect(sheet).toHaveCount(0);
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  // Headless Chromium cannot share files, so the sheet offers only the two downloads.
  await expect(sheet.getByRole("button").filter({ hasNotText: "ปิด" })).toHaveText(["บันทึกภาพ PNG", "บันทึกวิดีโอ"]);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);

  const replay = page.locator(".share-replay");
  await expect(replay).toBeHidden();
  await page.getByRole("button", { name: "Replay", exact: true }).click();
  await expect(replay).toBeVisible();
  await expect(replay).toBeHidden({ timeout: 10_000 });
});

test("the save sheet offers แชร์วิดีโอ only when the browser can share an MP4, and reports success only after the share resolves", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route(`**/api/v2/runs/${id}`, (route) => route.fulfill({ json: run }));
  await page.goto(`/extractions/${id}/share`);
  const preview = page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" });
  await expect(preview).toBeVisible();
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "บันทึก" });
  await expect(sheet.getByRole("button", { name: "บันทึกวิดีโอ" })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "แชร์วิดีโอ" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  type Shared = { shared: { name: string; type: string }[]; reject: boolean };
  await page.addInitScript(() => {
    const state = window as unknown as Shared;
    state.shared = [];
    state.reject = true;
    navigator.canShare = (data?: ShareData) => (data?.files ?? []).every(file => file.type === "video/mp4");
    navigator.share = async (data?: ShareData) => {
      if (state.reject) throw new DOMException("denied", "NotAllowedError");
      state.shared.push({ name: data!.files![0]!.name, type: data!.files![0]!.type });
    };
  });
  await page.reload();
  await expect(preview).toBeVisible();
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  const share = sheet.getByRole("button", { name: "แชร์วิดีโอ" });
  await expect(share).toBeEnabled({ timeout: 15_000 });
  await expect(sheet.getByRole("button", { name: "แชร์", exact: true })).toHaveCount(0);

  // A refused share is not a success; the rendered file waits for the next press.
  await share.click();
  await expect(page.getByText("สร้างวิดีโอเสร็จแล้ว กดแชร์วิดีโออีกครั้งเพื่อส่ง")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText("แชร์วิดีโอแล้ว")).toHaveCount(0);

  await page.evaluate(() => { (window as unknown as Shared).reject = false; });
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await sheet.getByRole("button", { name: "แชร์วิดีโอ" }).click();
  await expect(page.getByText("แชร์วิดีโอแล้ว")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as Shared).shared)).toEqual([{ name: "run-card.mp4", type: "video/mp4" }]);
});
