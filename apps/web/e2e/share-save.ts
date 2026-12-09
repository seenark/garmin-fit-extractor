import { expect, type Download, type Page } from "@playwright/test";

/** Saves the PNG through the "บันทึก" action sheet and returns the browser download. */
export async function saveAsPng(page: Page): Promise<Download> {
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  const item = page.getByRole("dialog", { name: "บันทึก" }).getByRole("button", { name: "บันทึกภาพ PNG" });
  await expect(item).toBeEnabled();
  const pending = page.waitForEvent("download");
  await item.click();
  const download = await pending;
  await expect(page.getByRole("dialog", { name: "บันทึก" })).toHaveCount(0);
  return download;
}
