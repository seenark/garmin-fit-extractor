import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { signIn } from "./cls";

const activityArchive = fileURLToPath(new URL("../../api/tests/fixtures/runs/garmin_mixed.zip", import.meta.url));

test("add a shoe, pick it for a run, see its total on the Shoes tab", async ({ page }) => {
  await signIn(page, `shoes-${Date.now()}`);
  await page.goto("/history");
  await page.getByRole("button", { name: "เพิ่มไฟล์" }).click();
  const files = page.getByRole("dialog", { name: "เพิ่มไฟล์" });
  await files.getByLabel("เลือกไฟล์ FIT หรือ ZIP").setInputFiles([{ name: "activity.zip", mimeType: "application/zip", buffer: await readFile(activityArchive) }]);
  await files.getByTestId("add-files-submit").click();
  await expect(page.getByTestId("batch-result").first()).toBeVisible();
  await page.goto("/history");
  const runPath = (await page.locator("a.runs-row-link").first().getAttribute("href"))!;

  // The fifth tab leads to /shoes.
  await page.getByRole("navigation", { name: "เมนูหลัก" }).getByRole("link", { name: "รองเท้า", exact: true }).click();
  await expect(page).toHaveURL(/\/shoes$/);
  await expect(page.getByTestId("shoe-card")).toHaveCount(0);

  await page.getByRole("button", { name: "เพิ่มรองเท้า" }).click();
  const sheet = page.getByTestId("shoe-sheet");
  await sheet.getByLabel("ยี่ห้อ").fill("Nike");
  await sheet.getByLabel("รุ่น").fill("Pegasus 41");
  await sheet.getByLabel("ระยะเริ่มต้น (กม.)").fill("10");
  await sheet.getByRole("button", { name: "บันทึก" }).click();
  const card = page.getByTestId("shoe-card");
  await expect(card).toContainText("Nike Pegasus 41");
  await expect(card.getByTestId("shoe-total")).toHaveText("10 กม.");

  // Nickname replaces "brand model" as the display name.
  await card.click();
  await page.getByRole("button", { name: "เพิ่มเติม" }).click();
  await page.getByTestId("shoe-actions").getByRole("button", { name: "แก้ไข" }).click();
  await page.getByTestId("shoe-sheet").getByLabel("ชื่อเล่น (ไม่บังคับ)").fill("คู่ซ้อม");
  await page.getByTestId("shoe-sheet").getByRole("button", { name: "บันทึก" }).click();
  await page.goto("/shoes");
  await expect(card.getByTestId("shoe-card-title")).toHaveText("คู่ซ้อม");

  await page.goto(runPath);
  await page.getByTestId("run-shoe-cell").click();
  const section = page.getByTestId("run-shoes");
  await section.getByRole("combobox").selectOption({ label: "คู่ซ้อม" });
  await expect(section.getByRole("combobox")).toHaveValue(/.+/);
  await page.reload();
  await expect(page.getByTestId("run-shoe-cell")).toContainText("คู่ซ้อม");
  await page.getByTestId("run-shoe-cell").click();
  await expect(page.getByTestId("run-shoes").getByRole("combobox")).not.toHaveValue("");

  // Total = starting distance + the run's distance.
  await page.goto("/shoes");
  const km = Number((await page.getByTestId("shoe-total").innerText()).replace(/[^\d.]/g, ""));
  expect(km).toBeGreaterThan(10);
});
