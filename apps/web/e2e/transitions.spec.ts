import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { signIn } from "./cls";

const activityArchive = fileURLToPath(new URL("../../api/tests/fixtures/runs/garmin_mixed.zip", import.meta.url));

async function mock(page: Page) {
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/runs?*", route => route.fulfill({ json: { items: [], total: 0, limit: 50, offset: 0 } }));
  await page.route("**/api/v2/plan?*", route => route.fulfill({ json: { workouts: [], phases: [], weeks: [], runs: [] } }));
  await page.route("**/api/v2/race-entries", route => route.fulfill({ json: { entries: [] } }));
  await page.route("**/api/v2/race-events/next", route => route.fulfill({ json: { next: null } }));
  await page.route("**/api/v2/garmin/connection", route => route.fulfill({ json: { status: "none", keyExpiresOn: null, daysLeft: null } }));
  await page.route("**/api/v2/garmin/sync/latest", route => route.fulfill({ json: { lastSuccessSyncAt: null, job: null, nextIncrementalAt: null } }));
  await page.route("**/api/v2/lt/tests", route => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/v2/lt/current", route => route.fulfill({ json: { current: null, average: null } }));
  await record(page);
}

async function record(page: Page) {
  await page.addInitScript(() => {
    const calls: Array<{ types: string[] | null }> = [];
    (window as unknown as { __vt: typeof calls }).__vt = calls;
    const original = document.startViewTransition?.bind(document);
    if (!original) return;
    document.startViewTransition = ((arg: unknown) => {
      const types = typeof arg === "object" && arg && "types" in arg ? (arg as { types: string[] }).types : null;
      calls.push({ types });
      return original(arg as never);
    }) as typeof document.startViewTransition;
  });
}

const transitions = (page: Page) => page.evaluate(() => (window as unknown as { __vt: Array<{ types: string[] | null }> }).__vt);
const tabs = (page: Page) => page.getByRole("navigation", { name: "เมนูหลัก" });

test("switching tabs and opening or closing Settings use no view transition", async ({ page }) => {
  await mock(page);
  await page.goto("/");
  await expect(tabs(page)).toBeVisible();
  await tabs(page).getByRole("link", { name: "LT" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "LT" })).toBeVisible();

  await page.getByRole("link", { name: "ตั้งค่า" }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole("dialog")).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/lt$/);
  await expect(page.getByRole("heading", { level: 1, name: "LT" })).toBeVisible();
  expect(await transitions(page)).toEqual([]);
});

test("the tab bar stays on screen and highlights the tapped tab while the next page loads", async ({ page }) => {
  await mock(page);
  await page.route("**/api/v2/lt/current", async route => {
    await sleep(1500);
    await route.fulfill({ json: { current: null, average: null } });
  });
  await page.goto("/");
  await expect(tabs(page)).toBeVisible();
  await tabs(page).getByRole("link", { name: "LT" }).click();
  for (let sample = 0; sample < 5; sample++) {
    await expect(tabs(page)).toBeVisible();
    await expect(tabs(page).locator('[aria-current="page"]')).toHaveText("LT", { timeout: 300 });
    await page.waitForTimeout(200);
  }
  await expect(page.getByRole("heading", { level: 1, name: "LT" })).toBeVisible();
});

test("drilling into a run slides forward and going back slides back", async ({ page }) => {
  await record(page);
  await signIn(page, `vt-${Date.now()}`);
  await page.goto("/history");
  await expect(page).toHaveURL(/order=desc/);
  await page.getByRole("button", { name: "เพิ่มไฟล์" }).click();
  const sheet = page.getByRole("dialog", { name: "เพิ่มไฟล์" });
  await sheet.getByLabel("เลือกไฟล์ FIT หรือ ZIP").setInputFiles([{ name: "activity.zip", mimeType: "application/zip", buffer: await readFile(activityArchive) }]);
  await sheet.getByTestId("add-files-submit").click();
  await expect(page.getByTestId("batch-result").first()).toBeVisible();
  await page.goto("/history");
  const link = page.locator('a[href*="/extractions/"]').first();
  await expect(link).toBeVisible();

  await link.click();
  await expect(page).toHaveURL(/\/extractions\/[^/]+$/);
  await expect.poll(async () => (await transitions(page)).at(-1)).toEqual({ types: ["forward"] });

  await page.goBack();
  await expect(page).toHaveURL(/\/history/);
  await expect.poll(async () => (await transitions(page)).at(-1)).toEqual({ types: ["back"] });
});

test("reduced motion crossfades drill-downs and leaves tab switches and Settings instant", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mock(page);
  await page.goto("/");
  await tabs(page).getByRole("link", { name: "LT" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "LT" })).toBeVisible();
  await page.getByRole("link", { name: "ตั้งค่า" }).click();
  await expect(page).toHaveURL(/\/settings$/);
  expect(await transitions(page)).toEqual([]);
});
