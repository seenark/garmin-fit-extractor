import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { newThrottledMobilePage, observeLayoutShifts, layoutShiftSources, settledCls, signIn, useProductionBuild } from "./cls";

useProductionBuild();

const activityArchive = fileURLToPath(new URL("../../api/tests/fixtures/runs/garmin_mixed.zip", import.meta.url));
const BUDGET = 0.05;

// Seeds one Run for a fresh user and keeps the session, so both profiles load a home with real card content.
async function seededSession(browser: import("@playwright/test").Browser) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  await signIn(page, `cls-home-${Date.now()}`);
  await page.goto("/history");
  await page.getByRole("button", { name: "เพิ่มไฟล์" }).click();
  const sheet = page.getByRole("dialog", { name: "เพิ่มไฟล์" });
  await sheet.getByLabel("เลือกไฟล์ FIT หรือ ZIP").setInputFiles([{ name: "activity.zip", mimeType: "application/zip", buffer: await readFile(activityArchive) }]);
  await sheet.getByTestId("add-files-submit").click();
  await expect(page.getByTestId("batch-result").first()).toBeVisible();
  const state = await context.storageState();
  await context.close();
  return state;
}

test("home does not shift on a throttled phone", async ({ browser }) => {
  const state = await seededSession(browser);
  const { context, page } = await newThrottledMobilePage(browser, state);
  await page.goto("/");
  await expect(page.getByTestId("dash-run-link")).toBeVisible({ timeout: 30_000 });
  const cls = await settledCls(page);
  expect(cls, JSON.stringify(await layoutShiftSources(page))).toBeLessThanOrEqual(BUDGET);

  await context.close();
});

test("home does not shift on desktop", async ({ browser }) => {
  const state = await seededSession(browser);
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block", storageState: state });
  const page = await context.newPage();
  await observeLayoutShifts(page);
  await page.goto("/");
  await expect(page.getByTestId("dash-run-link")).toBeVisible();
  const cls = await settledCls(page);
  expect(cls, JSON.stringify(await layoutShiftSources(page))).toBeLessThanOrEqual(BUDGET);

  await context.close();
});
