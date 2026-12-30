import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { signIn } from "./cls";

const activityArchive = fileURLToPath(new URL("../../api/tests/fixtures/runs/garmin_mixed.zip", import.meta.url));

test.use({ viewport: { width: 390, height: 844 } });

async function seed(page: Page) {
  await signIn(page, `tab-memory-${Date.now()}`);
  await page.goto("/history");
  await page.getByRole("button", { name: "เพิ่มไฟล์" }).click();
  const sheet = page.getByRole("dialog", { name: "เพิ่มไฟล์" });
  await sheet.getByLabel("เลือกไฟล์ FIT หรือ ZIP").setInputFiles([{ name: "activity.zip", mimeType: "application/zip", buffer: await readFile(activityArchive) }]);
  await sheet.getByTestId("add-files-submit").click();
  await expect(page.getByTestId("batch-result").first()).toBeVisible();
  await page.goto("/history");
}

const tab = (page: Page, name: string) => page.locator("nav.tab-bar").getByRole("link", { name });

test("a tab resumes where it was left; re-tap pops to the root, then scrolls to the top", async ({ page }) => {
  await seed(page);
  await page.locator('a[href*="/extractions/"]').first().click();
  await expect(page).toHaveURL(/\/extractions\//);
  const detailUrl = page.url();

  await tab(page, "LT").click();
  await expect(page).toHaveURL(/\/lt/);
  await expect(tab(page, "LT")).toHaveAttribute("aria-current", "page");

  await tab(page, "Runs").click();
  await expect(page).toHaveURL(detailUrl);
  await expect(tab(page, "Runs")).toHaveAttribute("aria-current", "page");

  await tab(page, "Runs").click();
  await expect(page).toHaveURL(/\/history(\?|$)/);
  // The URL changes before the page does, and a new page starts at the top.
  await expect(page.locator('a[href*="/extractions/"]').first()).toBeVisible();

  await page.evaluate(() => { document.body.style.minHeight = "4000px"; window.scrollTo({ top: 800, behavior: "instant" }); });
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
  await tab(page, "Runs").click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page).toHaveURL(/\/history(\?|$)/);
});

test("re-tapping the plan tab away from today returns to today instead of scrolling", async ({ page }) => {
  await signIn(page, `tab-memory-plan-${Date.now()}`);
  await page.goto("/calendar?date=2020-03-11");
  await expect(page.getByRole("button", { name: "วันนี้", exact: true })).toBeVisible();
  await tab(page, "แผนซ้อม").click();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(page.getByRole("button", { name: "วันนี้", exact: true })).toHaveCount(0);
});
