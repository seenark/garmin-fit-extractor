import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { signIn } from "./cls";

const activityArchive = fileURLToPath(new URL("../../api/tests/fixtures/runs/garmin_mixed.zip", import.meta.url));

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

async function seed(page: Page, user: string) {
  await signIn(page, `${user}-${Date.now()}`);
  await page.goto("/history");
  await page.getByRole("button", { name: "เพิ่มไฟล์" }).click();
  const sheet = page.getByRole("dialog", { name: "เพิ่มไฟล์" });
  await sheet.getByLabel("เลือกไฟล์ FIT หรือ ZIP").setInputFiles([{ name: "activity.zip", mimeType: "application/zip", buffer: await readFile(activityArchive) }]);
  await sheet.getByTestId("add-files-submit").click();
  await expect(page.getByTestId("batch-result").first()).toBeVisible();
  await page.goto("/history");
  const href = (await page.locator('a[href*="/extractions/"]').first().getAttribute("href"))!;
  return new URL(href, "http://x").pathname;
}

/** Opens the run from History so the entry before it is its parent. */
async function openRun(page: Page, runPath: string) {
  await page.goto("/history");
  await page.locator(`a[href^="${runPath}"]`).click();
  await expect(page).toHaveURL(new RegExp(`${runPath}(\\?|$)`));
  await expect(page.locator(".nav-bar .navbar-back")).toBeVisible();
  // While a view transition runs its overlay takes the hits.
  await expect.poll(() => page.evaluate(() => document.documentElement.matches(":active-view-transition"))).toBe(false);
}

/** A pointer drag from the left edge: `steps` is [x, ms-before-move] pairs. */
async function drag(page: Page, steps: Array<[number, number]>, release = true) {
  await page.mouse.move(8, 400);
  await page.mouse.down();
  for (const [x, wait] of steps) {
    await page.waitForTimeout(wait);
    await page.mouse.move(x, 402);
  }
  if (release) await page.mouse.up();
}

const shellX = (page: Page) => page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector(".shell")!).transform).m41);
const longDrag: Array<[number, number]> = [[30, 20], [90, 20], [160, 20], [230, 20], [260, 20], [262, 120]];

test("a long drag from the left edge follows the finger and goes back", async ({ page }) => {
  const runPath = await seed(page, "swipe-long");
  await openRun(page, runPath);
  await drag(page, longDrag.slice(0, 4), false);
  expect(await shellX(page)).toBeGreaterThan(200);
  expect(await page.locator(".swipe-ghost").textContent()).toBe("Runs");
  await page.mouse.up();
  await expect(page).toHaveURL(/\/history/);
  await expect.poll(() => shellX(page)).toBe(0);
});

test("a short fast flick goes back", async ({ page }) => {
  const runPath = await seed(page, "swipe-flick");
  await openRun(page, runPath);
  await drag(page, [[40, 8], [70, 8], [100, 8]]);
  await expect(page).toHaveURL(/\/history/);
});

test("a short slow drag springs back", async ({ page }) => {
  const runPath = await seed(page, "swipe-slow");
  await openRun(page, runPath);
  await drag(page, [[30, 150], [60, 150], [90, 150], [100, 400]]);
  await expect.poll(() => shellX(page)).toBe(0);
  await expect(page).toHaveURL(new RegExp(`${runPath}(\\?|$)`));
  await expect(page.locator(".swipe-ghost")).toHaveCount(0);
});

test("reduced motion goes back at once with no slide", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const runPath = await seed(page, "swipe-reduced");
  await openRun(page, runPath);
  await drag(page, longDrag);
  await expect(page).toHaveURL(/\/history/, { timeout: 600 });
  expect(await shellX(page)).toBe(0);
});

test("tab roots ignore the swipe", async ({ page }) => {
  await seed(page, "swipe-root");
  await page.goto("/history");
  await expect(page.getByTestId("edge-swipe")).toHaveCount(0);
  await drag(page, longDrag);
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/history/);
  expect(await shellX(page)).toBe(0);
});

test("the Share editor ignores the swipe", async ({ page }) => {
  const runPath = await seed(page, "swipe-share");
  await page.goto(`${runPath}/share`);
  await expect(page.getByTestId("share-screen").or(page.getByTestId("share-unavailable")).first()).toBeVisible();
  await expect(page.getByTestId("edge-swipe")).toHaveCount(0);
  await drag(page, longDrag);
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(new RegExp(`${runPath}/share(\\?|$)`));
});

test("an open sheet or dialog ignores the swipe", async ({ page }) => {
  const runPath = await seed(page, "swipe-sheet");
  await openRun(page, runPath);
  await page.getByRole("button", { name: "เมนูเพิ่มเติม" }).click();
  await page.getByRole("menuitem", { name: "ลบ" }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await drag(page, longDrag);
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(new RegExp(`${runPath}(\\?|$)`));
  expect(await shellX(page)).toBe(0);
});

test("a vertical drag from the edge still scrolls the page", async ({ page }) => {
  const runPath = await seed(page, "swipe-vertical");
  await openRun(page, runPath);
  await page.evaluate(() => { document.body.style.minHeight = "4000px"; });
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: string, y: number) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: 10, y }] });
  await touch("touchStart", 600);
  for (let y = 600; y >= 200; y -= 40) await touch("touchMove", y);
  await touch("touchEnd", 200);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  await expect(page).toHaveURL(new RegExp(`${runPath}(\\?|$)`));
  expect(await shellX(page)).toBe(0);
});
