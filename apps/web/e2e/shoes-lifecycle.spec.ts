import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { signIn } from "./cls";

const activityArchive = fileURLToPath(new URL("../../api/tests/fixtures/runs/garmin_mixed.zip", import.meta.url));

test("shoe detail shows stats, retire moves the card, delete confirms the usage count", async ({ page }) => {
  await signIn(page, `shoe-life-${Date.now()}`);
  await page.goto("/history");
  await page.getByRole("button", { name: "เพิ่มไฟล์" }).click();
  const files = page.getByRole("dialog", { name: "เพิ่มไฟล์" });
  await files.getByLabel("เลือกไฟล์ FIT หรือ ZIP").setInputFiles([{ name: "activity.zip", mimeType: "application/zip", buffer: await readFile(activityArchive) }]);
  await files.getByTestId("add-files-submit").click();
  await expect(page.getByTestId("batch-result").first()).toBeVisible();
  await page.goto("/history");
  const runPath = (await page.locator("a.runs-row-link").first().getAttribute("href"))!;

  await page.goto("/shoes");
  await page.getByRole("button", { name: "เพิ่มรองเท้า" }).click();
  const sheet = page.getByTestId("shoe-sheet");
  await sheet.getByLabel("ยี่ห้อ").fill("Hoka");
  await sheet.getByLabel("รุ่น").fill("Clifton 9");
  await sheet.getByLabel("ระยะเริ่มต้น (กม.)").fill("10");
  await sheet.getByRole("button", { name: "บันทึก" }).click();
  await expect(page.getByTestId("shoe-card")).toContainText("Hoka Clifton 9");

  await page.goto(runPath);
  await page.getByTestId("run-shoe-cell").click();
  await page.getByTestId("run-shoes").getByRole("combobox").selectOption({ label: "Hoka Clifton 9" });
  await expect(page.getByTestId("run-shoes").getByRole("combobox")).not.toHaveValue("");

  // Detail: stats and the activity list linking back to the run.
  await page.goto("/shoes");
  await page.getByTestId("shoe-card").click();
  await expect(page).toHaveURL(/\/shoes\/.+/);
  await expect(page.getByTestId("shoe-stats")).toContainText("1 กิจกรรม");
  await expect(page.getByTestId("shoe-stats")).toContainText("ล่าสุด");
  expect(Number((await page.getByTestId("shoe-total").innerText()).replace(/[^\d.]/g, ""))).toBeGreaterThan(10);
  const row = page.getByTestId("shoe-activities").getByRole("link");
  await expect(row).toHaveCount(1);
  await row.click();
  await expect(page).toHaveURL(/\/extractions\//);
  await page.goBack();

  // Retire from the ••• sheet: the card leaves the active list for "เลิกใช้แล้ว" and the total stays.
  await page.getByRole("button", { name: "เพิ่มเติม" }).click();
  await page.getByTestId("shoe-actions").getByRole("button", { name: "เลิกใช้", exact: true }).click();
  await expect(page.getByText("เลิกใช้แล้ว")).toBeVisible();
  await page.getByRole("button", { name: "เพิ่มเติม" }).click();
  await expect(page.getByTestId("shoe-actions").getByRole("button", { name: "กลับมาใช้" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "กลับไปรองเท้า" }).click();
  await expect(page.getByTestId("active-shoes").getByTestId("shoe-card")).toHaveCount(0);
  const retired = page.getByTestId("retired-shoes");
  await expect(retired.getByTestId("shoe-card")).toContainText("Hoka Clifton 9");
  expect(Number((await retired.getByTestId("shoe-total").innerText()).replace(/[^\d.]/g, ""))).toBeGreaterThan(10);

  // The run still names the retired shoe it was given.
  await page.goto(runPath);
  await expect(page.getByTestId("run-shoe-cell")).toContainText("Hoka Clifton 9");

  // Delete: the dialog states the usage count, then the shoe is gone.
  await page.goto("/shoes");
  await retired.getByTestId("shoe-card").click();
  await page.getByRole("button", { name: "เพิ่มเติม" }).click();
  await page.getByTestId("shoe-actions").getByRole("button", { name: "ลบรองเท้า" }).click();
  const dialog = page.getByTestId("confirm-delete");
  await expect(dialog).toContainText("การใช้งานรองเท้า 1 รายการ");
  await expect(dialog.getByRole("alertdialog")).toBeVisible();
  await dialog.getByRole("button", { name: "ลบรองเท้า" }).click();
  await expect(page).toHaveURL(/\/shoes$/);
  await expect(page.getByTestId("shoe-card")).toHaveCount(0);
});
