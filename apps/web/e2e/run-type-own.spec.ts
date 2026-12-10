import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { signIn } from "./cls";

const activityArchive = fileURLToPath(new URL("../../api/tests/fixtures/runs/garmin_mixed.zip", import.meta.url));

test("the runner sets, changes and clears a run's own Run Type from the run detail", async ({ page, context }) => {
  await signIn(page, `run-type-own-${Date.now()}`);
  await page.goto("/history");
  await page.getByRole("button", { name: "เพิ่มไฟล์" }).click();
  const files = page.getByRole("dialog", { name: "เพิ่มไฟล์" });
  await files.getByLabel("เลือกไฟล์ FIT หรือ ZIP").setInputFiles([{ name: "activity.zip", mimeType: "application/zip", buffer: await readFile(activityArchive) }]);
  await files.getByTestId("add-files-submit").click();
  await expect(page.getByTestId("batch-result").first()).toBeVisible();
  await page.goto("/history");
  await page.locator(".runs-row-link").first().click();
  const detail = page.getByRole("heading", { level: 1 });
  await expect(detail).toHaveText("กิจกรรมวิ่ง");
  const cell = page.getByTestId("run-type-cell");
  await expect(cell).toContainText("เลือกประเภท");

  // Pick an existing type: header, cell and source follow.
  await cell.click();
  const picker = page.getByTestId("run-type-picker");
  await picker.getByRole("button", { name: "Tempo" }).click();
  await expect(detail).toHaveText("Tempo");
  await expect(cell).toContainText("คุณตั้งเอง");

  // Create a new type from the same sheet.
  await cell.click();
  await picker.getByLabel("ชื่อประเภทใหม่").fill("Fartlek");
  await picker.getByRole("button", { name: "สร้างและใช้" }).click();
  await expect(detail).toHaveText("Fartlek");

  // The Runs list and Home show the effective type.
  await page.goto("/history");
  await expect(page.getByTestId("run-type-label").first()).toHaveText("Fartlek");
  await page.goto("/");
  await expect(page.getByTestId("dash-run-link").first()).toContainText("Fartlek");

  // Offline disables the control with the usual reason.
  await page.getByTestId("dash-run-link").first().click();
  await cell.click();
  await context.setOffline(true);
  await expect(picker.getByRole("button", { name: "Tempo" })).toBeDisabled();
  await context.setOffline(false);
  await expect(picker.getByRole("button", { name: "Tempo" })).toBeEnabled();

  // Clearing the own choice leaves the run without a type.
  await picker.getByRole("button", { name: "ล้างค่าที่ตั้ง" }).click();
  await expect(detail).toHaveText("กิจกรรมวิ่ง");
  await expect(cell).toContainText("เลือกประเภท");
  await page.goto("/history");
  await expect(page.locator(".runs-row-title").first()).toHaveText("กิจกรรมวิ่ง");
});
