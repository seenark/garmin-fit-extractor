import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { RunDetail } from "../src/lib/runs-types";

const id = "77777777-7777-4777-8777-777777777777";
const run: RunDetail = {
  id, startTime: "2026-12-01T23:30:00Z", endTime: null, sourceUnavailable: false, revisionId: "revision-one",
  summary: { distanceMeters: 5000, timerTimeSeconds: 1500, elapsedTimeSeconds: 1560, movingTimeSeconds: null, averageSpeedMps: 3.3, averagePaceSecondsPerKm: 300, averageHeartRateBpm: 148, averagePowerWatts: null, averageCadenceStepsPerMinute: null },
  processing: { status: "processing", stale: false, updateFailed: false, errorCode: null },
  localDate: "2026-12-02", matchedWorkout: null, routeShape: null,
  view: { laps: [], timerEvents: [], series: { gapSeconds: 5, originalCount: 0, lines: [] }, deviceReportedThresholds: [], warnings: [] },
};

test.use({ viewport: { width: 390, height: 844 } });

for (const theme of ["latte", "mocha"] as const) {
  test(`customize drawer is a bottom sheet over a live preview (${theme})`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem("rg-theme", value), theme);
    await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
    await page.route(`**/api/v2/runs/${id}`, (route) => route.fulfill({ json: run }));
    await page.goto(`/extractions/${id}/share`);
    const preview = page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" });
    await expect(preview).toBeVisible();
    await expect.poll(() => preview.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);

    await page.getByRole("button", { name: "ปรับแต่ง", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "ปรับแต่ง" });
    await expect(dialog).toBeVisible();

    const box = (await dialog.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y + box.height).toBeGreaterThanOrEqual(843);
    expect(box.height).toBeLessThanOrEqual(844 * 0.6 + 1);
    const overflow = await dialog.evaluate((sheet) => {
      const root = sheet.getBoundingClientRect();
      return [...sheet.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().right > root.right + 0.5).map((el) => el.tagName + "." + el.className);
    });
    expect(overflow).toEqual([]);
    expect(await dialog.locator(".share-sheet-body").evaluate((body) => body.scrollWidth <= body.clientWidth)).toBe(true);

    const preBox = (await preview.boundingBox())!;
    expect(preBox.y).toBeLessThan(box.y - 40);

    const before = await preview.getAttribute("src");
    await dialog.getByRole("checkbox", { name: /Runner/ }).uncheck();
    await expect.poll(() => preview.getAttribute("src")).not.toBe(before);
    await expect(dialog).toBeVisible();

    await page.screenshot({ path: `/tmp/share-drawer-${theme}.png` });
    await dialog.getByRole("button", { name: "เสร็จ" }).click();
    await expect(dialog).toBeHidden();
  });
}
