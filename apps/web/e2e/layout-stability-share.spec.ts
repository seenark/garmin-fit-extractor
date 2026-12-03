import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { newThrottledMobilePage, layoutShiftSources, settledCls, signIn, useProductionBuild } from "./cls";

useProductionBuild();

const activityArchive = fileURLToPath(new URL("../../api/tests/fixtures/runs/garmin_mixed.zip", import.meta.url));
const BUDGET = 0.05;

async function seededSession(browser: import("@playwright/test").Browser) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  await signIn(page, `cls-share-${Date.now()}`);
  await page.goto("/history");
  await page.getByRole("button", { name: "เพิ่มไฟล์" }).click();
  const sheet = page.getByRole("dialog", { name: "เพิ่มไฟล์" });
  await sheet.getByLabel("เลือกไฟล์ FIT หรือ ZIP").setInputFiles([{ name: "activity.zip", mimeType: "application/zip", buffer: await readFile(activityArchive) }]);
  await sheet.getByTestId("add-files-submit").click();
  await expect(page.getByTestId("batch-result").first()).toBeVisible();
  await page.goto("/history");
  const href = await page.locator('a[href*="/extractions/"]').first().getAttribute("href");
  const id = /\/extractions\/([^/?]+)/.exec(href ?? "")?.[1];
  if (!id) throw new Error(`no run link: ${href}`);
  const state = await context.storageState();
  await context.close();
  return { state, id };
}

test("share screen does not shift while it loads, switches style and changes size", async ({ browser }) => {
  const { state, id } = await seededSession(browser);
  const { context, page } = await newThrottledMobilePage(browser, state);
  await page.goto(`/extractions/${id}/share`);
  const preview = page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" });
  await expect(preview).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(".share-style img").first()).toBeVisible({ timeout: 60_000 });

  const stage = page.locator(".share-stage");
  const controls = page.getByRole("radiogroup", { name: "ธีมสี" });
  // Distance from the stage to the strip does not depend on how far the screen is scrolled.
  const gap = async () => ((await controls.boundingBox())?.y ?? 0) - ((await stage.boundingBox())?.y ?? 0);
  const before = await stage.boundingBox();
  const gapBefore = await gap();

  await page.getByRole("radio", { name: "Paper", exact: true }).click();
  await expect(page.locator(".share-stage")).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
  expect(await gap()).toBe(gapBefore);
  expect((await stage.boundingBox())?.height).toBe(before?.height);

  await page.getByRole("radio", { name: "4:5" }).click();
  await expect(page.locator(".share-stage")).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
  expect(await gap()).toBe(gapBefore);

  const cls = await settledCls(page);
  expect(cls, JSON.stringify(await layoutShiftSources(page))).toBeLessThanOrEqual(BUDGET);
  await context.close();
});
