import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { signIn } from "./cls";

const activityArchive = fileURLToPath(new URL("../../api/tests/fixtures/runs/garmin_mixed.zip", import.meta.url));

for (const [width, expected] of [[390, 72], [1365, 88]] as const) {
  test(`style buttons keep one fixed width while thumbnails load at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, `style-strip-${width}-${Date.now()}`);
    await page.goto("/history");
    await page.getByRole("button", { name: "เพิ่มไฟล์" }).click();
    const sheet = page.getByRole("dialog", { name: "เพิ่มไฟล์" });
    await sheet.getByLabel("เลือกไฟล์ FIT หรือ ZIP").setInputFiles([{ name: "activity.zip", mimeType: "application/zip", buffer: await readFile(activityArchive) }]);
    await sheet.getByTestId("add-files-submit").click();
    await expect(page.getByTestId("batch-result").first()).toBeVisible();
    await page.goto("/history");
    const href = await page.locator('a[href*="/extractions/"]').first().getAttribute("href");
    await page.goto(`${new URL(href!, "http://x").pathname}/share`);
    await expect(page.locator(".share-style img").first()).toBeVisible({ timeout: 60_000 });

    const widths = () => page.locator(".share-style").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width * 100) / 100));
    const chips = page.locator(".share-groups .share-chip");
    for (let i = 1; i < await chips.count(); i++) {
      await chips.nth(i).click();
      const before = await widths();
      await expect(page.locator(".share-style img")).toHaveCount(before.length, { timeout: 60_000 });
      const after = await widths();
      expect(before.length).toBeGreaterThan(0);
      expect(new Set([...before, ...after])).toEqual(new Set([expected]));
    }
  });
}
