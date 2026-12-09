import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { signIn } from "./cls";

const activityArchive = fileURLToPath(new URL("../../api/tests/fixtures/runs/garmin_mixed.zip", import.meta.url));

test("shoe chip sets a shoe from Runs; the unassigned filter lists then drops the activity", async ({ page }) => {
  await signIn(page, `shoes-chip-${Date.now()}`);
  await page.goto("/history");
  await page.getByRole("button", { name: "เพิ่มไฟล์" }).click();
  const files = page.getByRole("dialog", { name: "เพิ่มไฟล์" });
  await files.getByLabel("เลือกไฟล์ FIT หรือ ZIP").setInputFiles([{ name: "activity.zip", mimeType: "application/zip", buffer: await readFile(activityArchive) }]);
  await files.getByTestId("add-files-submit").click();
  await expect(page.getByTestId("batch-result").first()).toBeVisible();

  await page.goto("/shoes");
  await page.getByRole("button", { name: "เพิ่มรองเท้า" }).click();
  const sheet = page.getByTestId("shoe-sheet");
  await sheet.getByLabel("ยี่ห้อ").fill("Asics");
  await sheet.getByLabel("รุ่น").fill("Novablast 4");
  await sheet.getByRole("button", { name: "บันทึก" }).click();
  await expect(page.getByTestId("shoe-card")).toContainText("Asics Novablast 4");

  // The "ยังไม่ระบุรองเท้า" row carries the count and opens the pushed list; back returns to "รองเท้า".
  const badge = page.getByTestId("shoes-unassigned-count");
  const before = Number(await badge.innerText());
  expect(before).toBeGreaterThan(0);
  await page.getByTestId("shoes-unassigned-link").click();
  await expect(page).toHaveURL(/\/shoes\/unassigned/);
  const rows = page.getByTestId("unassigned-row");
  await expect(rows).toHaveCount(before);
  await page.getByRole("link", { name: "กลับไปรองเท้า" }).click();
  await expect(page).toHaveURL(/\/shoes$/);

  // Chip on the Runs list: empty state, then one shoe for the whole activity.
  await page.goto("/history");
  const chip = page.getByTestId("shoe-chip").first();
  await expect(chip).toHaveText("ยังไม่ระบุรองเท้า");
  await chip.click();
  await page.getByTestId("shoe-picker").getByRole("button", { name: "Asics Novablast 4" }).click();
  await expect(chip).toHaveText("Asics Novablast 4");

  // The assigned activity left the filter.
  await page.goto("/shoes");
  await expect(badge).toHaveText(String(before - 1));

  // Picking a shoe for a run on the list drops the row and the count.
  if (before - 1 > 0) {
    await page.getByTestId("shoes-unassigned-link").click();
    await page.getByTestId("unassigned-row").first().getByTestId("shoe-chip").click();
    await page.getByTestId("shoe-picker").getByRole("button", { name: "Asics Novablast 4" }).click();
    await expect(page.getByTestId("unassigned-row")).toHaveCount(before - 2);
    await page.getByRole("link", { name: "กลับไปรองเท้า" }).click();
    await expect(badge).toHaveText(String(before - 2));
  }
});
