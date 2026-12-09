import { expect, test, type Page } from "@playwright/test";

async function mockApp(page: Page, status = "Approved") {
  await page.route("**/api/v2/**", route => route.fulfill({ json: { items: [], total: 0, limit: 50, offset: 0, workouts: [], phases: [], weeks: [], runs: [], boundariesBpm: null, source: "device", lthrBpm: null, lastSuccessSyncAt: null, job: null, status: "none", keyExpiresOn: null, daysLeft: null } }));
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: { user: { id: "r", email: "r@example.test", displayName: "Runner", status }, isAdmin: false } }));
}

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the gear opens the sheet; เสร็จ closes it back to the tab it came from", async ({ page }) => {
    await mockApp(page);
    await page.goto("/history");
    await page.getByRole("link", { name: "ตั้งค่า" }).click();
    const sheet = page.getByTestId("settings-sheet");
    await expect(sheet).toBeVisible();
    await expect(page).toHaveURL(/\/settings/);
    await expect(sheet.locator(".scene, .landscape")).toHaveCount(0);
    await sheet.getByRole("button", { name: "เสร็จ" }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page).toHaveURL(/\/history/);
  });

  test("dragging the sheet down closes it back to the previous tab", async ({ page }) => {
    await mockApp(page);
    await page.goto("/calendar");
    await page.getByRole("link", { name: "ตั้งค่า" }).click();
    const sheet = page.getByTestId("settings-sheet");
    await expect(sheet).toBeVisible();
    // The sheet rises for 0.38s; drag only once the grabber has stopped.
    const grabberBox = () => sheet.locator(".sheet-grabber").boundingBox().then(box => box!.y);
    await expect.poll(async () => { const first = await grabberBox(); await page.waitForTimeout(100); return (await grabberBox()) === first; }).toBe(true);
    const grabber = (await sheet.locator(".sheet-grabber").boundingBox())!;
    const x = grabber.x + grabber.width / 2;
    await page.mouse.move(x, grabber.y + 2);
    await page.mouse.down();
    await page.mouse.move(x, grabber.y + 200, { steps: 8 });
    await page.mouse.move(x, grabber.y + 500, { steps: 8 });
    await page.mouse.up();
    await expect(sheet).toHaveCount(0);
    await expect(page).toHaveURL(/\/calendar/);
  });

  test("browser back closes it", async ({ page }) => {
    await mockApp(page);
    await page.goto("/history");
    await page.getByRole("link", { name: "ตั้งค่า" }).click();
    await expect(page.getByTestId("settings-sheet")).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId("settings-sheet")).toHaveCount(0);
    await expect(page).toHaveURL(/\/history/);
  });

  test("a direct load works and เสร็จ goes Home", async ({ page }) => {
    await mockApp(page);
    await page.goto("/settings");
    const sheet = page.getByTestId("settings-sheet");
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("heading", { name: "ขอบเขต HR Zone" })).toBeVisible();
    await sheet.getByRole("button", { name: "เสร็จ" }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
  });

  test("theme and sign-out are in settings, not in the header", async ({ page }) => {
    await mockApp(page);
    await page.goto("/");
    const header = page.locator("header.site-header");
    await expect(header.getByTestId("theme-control")).toHaveCount(0);
    await expect(header.getByRole("button", { name: "ออกจากระบบ" })).toHaveCount(0);
    await page.getByRole("link", { name: "ตั้งค่า" }).click();
    const sheet = page.getByTestId("settings-sheet");
    await expect(sheet.getByTestId("theme-control")).toBeVisible();
    await expect(sheet.getByRole("button", { name: "ออกจากระบบ" })).toBeVisible();
    for (const control of [sheet.getByRole("radio", { name: "สว่าง" }), sheet.getByRole("button", { name: "ออกจากระบบ" }), sheet.getByRole("button", { name: "เสร็จ" })]) {
      // The sheet may still be mid-rise, which scales boxes by a sub-pixel.
      expect(Math.round((await control.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
    }
  });
});

test("a waiting account can still sign out from the header", async ({ page }) => {
  await mockApp(page, "Pending");
  await page.goto("/");
  await expect(page.locator("header.site-header").getByRole("button", { name: "ออกจากระบบ" })).toBeVisible();
  await expect(page.locator("header.site-header").getByRole("link", { name: "ตั้งค่า" })).toHaveCount(0);
});

test.describe("phone forms", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the HR boundaries input is at least 44px tall and the theme control is as wide as the other rows", async ({ page }) => {
    await mockApp(page);
    await page.goto("/settings");
    const sheet = page.getByTestId("settings-sheet");
    expect((await sheet.getByRole("textbox", { name: /ขอบเขต/ }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const theme = (await sheet.getByTestId("theme-control").boundingBox())!;
    const garmin = (await sheet.getByTestId("settings-garmin").boundingBox())!;
    expect(theme.width).toBeCloseTo(garmin.width, 0);
    expect(theme.x + theme.width).toBeLessThanOrEqual(390);
  });
});
