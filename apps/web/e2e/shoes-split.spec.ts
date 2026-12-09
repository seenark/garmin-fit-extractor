import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { signIn } from "./cls";

const activityArchive = fileURLToPath(new URL("../../api/tests/fixtures/runs/garmin_mixed.zip", import.meta.url));

test("split a run across two shoes by lap, then over-distance km is rejected", async ({ page }) => {
  await signIn(page, `shoes-split-${Date.now()}`);
  await page.goto("/history");
  await page.getByRole("button", { name: "เพิ่มไฟล์" }).click();
  const files = page.getByRole("dialog", { name: "เพิ่มไฟล์" });
  await files.getByLabel("เลือกไฟล์ FIT หรือ ZIP").setInputFiles([{ name: "activity.zip", mimeType: "application/zip", buffer: await readFile(activityArchive) }]);
  await files.getByTestId("add-files-submit").click();
  await expect(page.getByTestId("batch-result").first()).toBeVisible();
  await page.goto("/history");
  const runPath = (await page.locator("a.runs-row-link").first().getAttribute("href"))!;

  await page.goto("/shoes");
  for (const [brand, model] of [["Nike", "Alpha"], ["Asics", "Beta"]]) {
    await page.getByRole("button", { name: "เพิ่มรองเท้า" }).click();
    const sheet = page.getByTestId("shoe-sheet");
    await sheet.getByLabel("ยี่ห้อ").fill(brand);
    await sheet.getByLabel("รุ่น").fill(model);
    await sheet.getByRole("button", { name: "บันทึก" }).click();
    await expect(page.getByTestId("shoe-card").filter({ hasText: `${brand} ${model}` })).toBeVisible();
  }

  await page.goto(runPath);
  await page.getByTestId("run-shoe-cell").click();
  const section = page.getByTestId("run-shoes");
  await section.getByRole("radio", { name: "ตาม lap" }).click();
  const lapSelects = section.getByTestId("shoe-lap-list").getByRole("combobox");
  expect(await lapSelects.count()).toBeGreaterThan(1);
  await lapSelects.first().selectOption({ label: "Nike Alpha" });
  await lapSelects.nth(1).selectOption({ label: "Asics Beta" });
  await section.getByRole("button", { name: "บันทึกตาม lap" }).click();
  await expect(section.getByTestId("shoe-split-summary")).toContainText("Nike Alpha");
  await expect(section.getByTestId("shoe-split-summary")).toContainText("Asics Beta");
  await section.getByRole("button", { name: "ปิด" }).click();
  await expect(page.getByTestId("run-shoe-cell")).toContainText(/Nike Alpha \+1|Asics Beta \+1/);

  await page.goto("/shoes");
  for (const name of ["Nike Alpha", "Asics Beta"]) {
    const total = page.getByTestId("shoe-card").filter({ hasText: name }).getByTestId("shoe-total");
    expect(Number((await total.innerText()).match(/\d+(?:\.\d+)?/)![0])).toBeGreaterThan(0);
  }

  await page.goto(runPath);
  await page.getByTestId("run-shoe-cell").click();
  await page.getByTestId("run-shoes").getByRole("radio", { name: "พิมพ์ กม." }).click();
  const row = page.getByTestId("shoe-km-row").first();
  await row.getByRole("combobox").selectOption({ label: "Nike Alpha" });
  await row.getByRole("textbox").fill("100000");
  await page.getByRole("button", { name: "บันทึกระยะ" }).click();
  await expect(page.getByTestId("run-shoes").getByRole("alert")).toContainText("เกินระยะกิจกรรม");
});
