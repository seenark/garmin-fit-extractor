import { expect, test, type Browser, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { newThrottledMobilePage, layoutShiftSources, settledCls, signIn, useProductionBuild } from "./cls";

useProductionBuild();

const activityArchive = fileURLToPath(new URL("../../api/tests/fixtures/runs/garmin_mixed.zip", import.meta.url));
const BUDGET = 0.05;

// Seeds one Run and one planned workout for a fresh user and keeps the session, so every page loads real content.
async function seededSession(browser: Browser) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  await signIn(page, `cls-pages-${Date.now()}`);
  await page.goto("/history");
  await page.getByRole("button", { name: "เพิ่มไฟล์" }).click();
  const sheet = page.getByRole("dialog", { name: "เพิ่มไฟล์" });
  await sheet.getByLabel("เลือกไฟล์ FIT หรือ ZIP").setInputFiles([{ name: "activity.zip", mimeType: "application/zip", buffer: await readFile(activityArchive) }]);
  await sheet.getByTestId("add-files-submit").click();
  await expect(page.getByTestId("batch-result").first()).toBeVisible();
  await page.goto("/history");
  const href = await page.locator("a.runs-row-link").first().getAttribute("href");
  const today = new Date();
  const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const saved = await page.request.post("/api/v2/plan/workouts", {
    data: { date, kind: "Run", slot: null, title: "Easy 6 กม.", purpose: "สร้างฐานแอโรบิก", targetDurationSeconds: null, targetDistanceMeters: 6000, intensity: "Z2", notes: "วิ่งสบาย ๆ", completedManually: false },
  });
  expect(saved.ok()).toBe(true);
  const state = await context.storageState();
  await context.close();
  return { state, runPath: href! };
}

async function measure(page: Page, path: string, ready: () => Promise<void>) {
  await page.goto(path);
  await ready();
  const cls = await settledCls(page);
  expect(cls, JSON.stringify(await layoutShiftSources(page))).toBeLessThanOrEqual(BUDGET);
}

test("runs, run detail, calendar, LT and shoes do not shift on a throttled phone", async ({ browser }) => {
  const { state, runPath } = await seededSession(browser);
  const pages: [string, string, (page: Page) => Promise<void>][] = [
    ["/history", "runs", (page) => expect(page.getByTestId("history-table")).toBeVisible({ timeout: 30_000 })],
    [runPath, "run detail", (page) => expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 30_000 })],
    ["/calendar", "calendar", (page) => expect(page.getByRole("article").first()).toBeVisible({ timeout: 30_000 })],
    ["/lt", "lt", (page) => expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 30_000 })],
    ["/shoes", "shoes", (page) => expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 30_000 })],
  ];
  for (const [path, label, ready] of pages) {
    await test.step(label, async () => {
      const { context, page } = await newThrottledMobilePage(browser, state);
      await measure(page, path, () => ready(page));
      await context.close();
    });
  }
});
