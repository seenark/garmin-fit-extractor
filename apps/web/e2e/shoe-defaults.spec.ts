import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { signIn } from "./cls";

const activityArchive = fileURLToPath(new URL("../../api/tests/fixtures/runs/garmin_mixed.zip", import.meta.url));

// API contract and Auto assignment: apps/api/tests/shoe_auto_http.rs.
test("defaults are set per Run Type and generally on /shoes and survive a reload", async ({ page }) => {
  await signIn(page, `shoe-defaults-${Date.now()}`);
  await page.goto("/shoes");
  await page.getByRole("button", { name: "เพิ่มรองเท้า" }).click();
  const sheet = page.getByTestId("shoe-sheet");
  await sheet.getByLabel("ยี่ห้อ").fill("Asics");
  await sheet.getByLabel("รุ่น").fill("Novablast 4");
  await sheet.getByRole("button", { name: "บันทึก" }).click();
  await expect(page.getByTestId("shoe-card")).toContainText("Asics Novablast 4");

  const rows = page.getByTestId("shoe-default-row");
  const picker = page.getByTestId("shoe-default-picker");
  await expect(rows.first()).toContainText("ทั่วไป");
  await expect(rows.nth(1)).toContainText("Easy");
  await expect(rows.first()).toContainText("ไม่ตั้ง");
  for (const index of [0, 1]) {
    await rows.nth(index).click();
    await picker.getByRole("button", { name: "Asics Novablast 4" }).click();
    await expect(picker).toBeHidden();
  }
  await page.reload();
  await expect(rows.first()).toContainText("Asics Novablast 4");
  await expect(rows.nth(1)).toContainText("Asics Novablast 4");
  await rows.nth(1).click();
  await picker.getByRole("button", { name: "ไม่ตั้ง" }).click();
  await expect(picker).toBeHidden();
  await page.reload();
  await expect(rows.nth(1)).toContainText("ไม่ตั้ง");
  await expect(rows.first()).toContainText("Asics Novablast 4");
});

// Auto usages come only from a Garmin Sync, and e2e has no fake Garmin upstream: the Auto source is set in the database after a real Manual assignment.
test("one tap on an Auto chip confirms the same shoe as Manual", async ({ page }) => {
  await signIn(page, `shoe-auto-${Date.now()}`);
  await page.goto("/history");
  await page.getByRole("button", { name: "เพิ่มไฟล์" }).click();
  const files = page.getByRole("dialog", { name: "เพิ่มไฟล์" });
  await files.getByLabel("เลือกไฟล์ FIT หรือ ZIP").setInputFiles([{ name: "activity.zip", mimeType: "application/zip", buffer: await readFile(activityArchive) }]);
  await files.getByTestId("add-files-submit").click();
  await expect(page.getByTestId("batch-result").first()).toBeVisible();

  const created = await page.request.post("/api/v2/shoes", { data: { brand: "Asics", model: "Novablast 4", nickname: null, size: null, startingDistanceMeters: 0 } });
  expect(created.ok()).toBe(true);
  const { id: shoeId } = await created.json() as { id: string };
  await page.goto("/history");
  const chip = page.getByTestId("shoe-chip").first();
  await chip.click();
  await page.getByTestId("shoe-picker").getByRole("button", { name: "Asics Novablast 4" }).click();
  await expect(chip).toHaveText("Asics Novablast 4");
  expect(execFileSync("psql", [process.env.DATABASE_URL!, "-Atc", `UPDATE shoe_usages SET source='Auto' WHERE shoe_id='${shoeId}'`]).toString()).toContain("UPDATE 1");

  await page.goto("/history");
  await expect(page.getByTestId("shoe-chip-auto")).toBeVisible();
  await chip.click();
  await page.getByTestId("shoe-confirm").click();
  await expect(page.getByTestId("shoe-chip-auto")).toHaveCount(0);
  await expect(chip).toHaveText("Asics Novablast 4");
});
