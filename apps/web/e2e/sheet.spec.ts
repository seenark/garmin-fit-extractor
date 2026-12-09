import { expect, test, type Locator, type Page } from "@playwright/test";

import { prodBaseUrl } from "./cls";

test.use({ viewport: { width: 390, height: 844 } });

async function mockShell(page: Page) {
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: {
    user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false,
  } }));
  await page.route("**/api/v2/runs?*", route => route.fulfill({ json: { items: [], total: 0, limit: 50, offset: 0 } }));
  await page.route("**/api/v2/settings/hr-zones", route => route.fulfill({ json: { boundariesBpm: null } }));
  await page.route("**/api/v2/garmin/sync/latest", route => route.fulfill({ json: { lastSuccessSyncAt: null, job: null, nextIncrementalAt: null } }));
  await page.route("**/api/v2/garmin/connection", route => route.fulfill({ json: { status: "none", keyExpiresOn: null, daysLeft: null } }));
  await page.goto("/history");
}

async function settled(sheet: Locator) {
  // The sheet springs on requestAnimationFrame, not CSS animations: wait until its top edge stops moving.
  let previous = Number.NaN;
  await expect.poll(async () => { const y = (await sheet.boundingBox())!.y; const still = y === previous; previous = y; await sheet.page().waitForTimeout(80); return still; }).toBe(true);
}

async function dragGrabber(page: Page, sheet: Locator, distance: number, steps: number) {
  await settled(sheet);
  const grabber = (await sheet.locator(".sheet-grabber").boundingBox())!;
  const x = grabber.x + grabber.width / 2;
  const y = grabber.y + grabber.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + distance, { steps });
  await page.mouse.up();
}

const sheets = [
  { name: "add files", dialog: (page: Page) => page.getByRole("dialog", { name: "เพิ่มไฟล์" }), opener: (page: Page) => page.getByRole("button", { name: "เพิ่มไฟล์" }) },
  { name: "Garmin", dialog: (page: Page) => page.getByTestId("garmin-sheet"), opener: (page: Page) => page.getByTestId("runs-sync") },
];

for (const { name, dialog, opener } of sheets) {
  test.describe(`${name} sheet`, () => {
    test.beforeEach(async ({ page }) => {
      await mockShell(page);
      await opener(page).focus();
      await opener(page).click();
      await expect(dialog(page)).toBeVisible();
    });

    test("a long drag down closes it and focus returns to the opener", async ({ page }) => {
      await dragGrabber(page, dialog(page), 300, 6);
      await expect(dialog(page)).toHaveCount(0);
      await expect(opener(page)).toBeFocused();
    });

    test("a short slow drag springs back and keeps it open", async ({ page }) => {
      const sheet = dialog(page);
      await settled(sheet);
      const before = (await sheet.boundingBox())!;
      const grabber = (await sheet.locator(".sheet-grabber").boundingBox())!;
      const x = grabber.x + grabber.width / 2;
      await page.mouse.move(x, grabber.y);
      await page.mouse.down();
      for (let i = 1; i <= 5; i++) { await page.mouse.move(x, grabber.y + i * 4); await page.waitForTimeout(60); }
      await page.waitForTimeout(150);
      await page.mouse.up();
      await expect(sheet).toBeVisible();
      await expect.poll(async () => (await sheet.boundingBox())!.y).toBeCloseTo(before.y, 0);
    });

    test("the เสร็จ-style close button closes it and focus returns to the opener", async ({ page }) => {
      await dialog(page).getByRole("button", { name: "ปิด" }).click();
      await expect(dialog(page)).toHaveCount(0);
      await expect(opener(page)).toBeFocused();
    });

    test("dragging past half the height closes it", async ({ page }) => {
      const sheet = dialog(page);
      await settled(sheet);
      const box = (await sheet.boundingBox())!;
      const grabber = (await sheet.locator(".sheet-grabber").boundingBox())!;
      const x = grabber.x + grabber.width / 2;
      await page.mouse.move(x, grabber.y);
      await page.mouse.down();
      const steps = 6;
      for (let i = 1; i <= steps; i++) { await page.mouse.move(x, grabber.y + (box.height * 0.6 * i) / steps); await page.waitForTimeout(60); }
      await page.waitForTimeout(150);
      await page.mouse.up();
      await expect(sheet).toHaveCount(0);
    });

    test("a quick flick closes it even when short", async ({ page }) => {
      await dragGrabber(page, dialog(page), 60, 2);
      await expect(dialog(page)).toHaveCount(0);
    });

    test("tapping the backdrop closes it and focus returns to the opener", async ({ page }) => {
      await page.mouse.click(195, 8);
      await expect(dialog(page)).toHaveCount(0);
      await expect(opener(page)).toBeFocused();
    });

    test("Escape closes it and focus returns to the opener", async ({ page }) => {
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toHaveCount(0);
      await expect(opener(page)).toBeFocused();
    });

    test("the page behind is inert while it is open and live again after", async ({ page }) => {
      expect(await page.evaluate(() => [...document.body.children].filter(el => !el.querySelector("[role=dialog]") && el.getAttribute("role") !== "dialog").every(el => (el as HTMLElement).inert))).toBe(true);
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toHaveCount(0);
      expect(await page.evaluate(() => [...document.body.children].some(el => (el as HTMLElement).inert))).toBe(false);
    });
  });
}

// Computed styles only match what users get on the production build: Vite links its CSS chunks in a different order there.
test.describe("production build", () => {
  test.skip(!prodBaseUrl, "PLAYWRIGHT_PROD_URL is unset; run through scripts/e2e.ts so the production build is served.");
  test.use({ baseURL: prodBaseUrl });

  for (const { name, dialog, opener } of sheets) {
    test(`the ${name} sheet docks at the bottom edge of the phone`, async ({ page }) => {
      await mockShell(page);
      await opener(page).click();
      const sheet = dialog(page);
      await expect(sheet).toBeVisible();
      await settled(sheet);
      const box = (await sheet.boundingBox())!;
      expect(box.x).toBe(0);
      expect(box.width).toBe(390);
      expect(box.y + box.height).toBe(844);
      const backdrop = await page.locator(".sheet-backdrop").evaluate(el => {
        const style = getComputedStyle(el);
        return { padding: style.padding, alignItems: style.alignItems };
      });
      expect(backdrop).toEqual({ padding: "0px", alignItems: "end" });
    });
  }
});
