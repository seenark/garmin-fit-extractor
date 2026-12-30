import { expect, test, type Locator, type Page } from "@playwright/test";

async function mockApp(page: Page, status = "Approved") {
  await page.route("**/api/v2/**", route => route.fulfill({ json: { items: [], total: 0, limit: 50, offset: 0, workouts: [], phases: [], weeks: [], runs: [], events: [], entries: [], boundariesBpm: null, source: "device", lthrBpm: null, lastSuccessSyncAt: null, job: null, status: "none", keyExpiresOn: null, daysLeft: null } }));
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: { user: { id: "r", email: "r@example.test", displayName: "Runner", status }, isAdmin: false } }));
}

async function settledSheet(sheet: Locator) {
  let previous = Number.NaN;
  await expect.poll(async () => { const y = (await sheet.boundingBox())!.y; const still = y === previous; previous = y; await sheet.page().waitForTimeout(80); return still; }).toBe(true);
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
    // The sheet springs up; drag only once the grabber has stopped.
    await settledSheet(sheet);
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

  test("tapping outside closes it; a short drag keeps it open", async ({ page }) => {
    await mockApp(page);
    await page.goto("/history");
    const gear = page.getByRole("link", { name: "ตั้งค่า" });
    await gear.click();
    const sheet = page.getByTestId("settings-sheet");
    await expect(sheet).toBeVisible();
    await settledSheet(sheet);
    const top = (await sheet.boundingBox())!.y;
    const grabber = (await sheet.locator(".sheet-grabber").boundingBox())!;
    const x = grabber.x + grabber.width / 2;
    await page.mouse.move(x, grabber.y);
    await page.mouse.down();
    for (let i = 1; i <= 4; i++) { await page.mouse.move(x, grabber.y + i * 8); await page.waitForTimeout(60); }
    await page.waitForTimeout(150);
    await page.mouse.up();
    await expect.poll(async () => (await sheet.boundingBox())!.y).toBeCloseTo(top, 0);
    await page.mouse.click(195, 8);
    await expect(sheet).toHaveCount(0);
    await expect(page).toHaveURL(/\/history/);
  });

  test("the body scrolls without closing the sheet; pulled down from its top it closes", async ({ page }) => {
    await mockApp(page);
    await page.goto("/history");
    await page.getByRole("link", { name: "ตั้งค่า" }).click();
    const sheet = page.getByTestId("settings-sheet");
    await expect(sheet).toBeVisible();
    await settledSheet(sheet);
    const body = sheet.locator(".sheet-body");
    expect(await body.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    const box = (await body.boundingBox())!;
    const x = box.x + 24;
    const y = box.y + 40;
    const top = (await sheet.boundingBox())!.y;
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, 400);
    await expect.poll(() => body.evaluate(el => el.scrollTop)).toBeGreaterThan(100);
    // Pulling down while the body is scrolled scrolls it back; it must not move the sheet.
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) { await page.mouse.move(x, y + i * 60); await page.waitForTimeout(30); }
    await page.mouse.up();
    await expect(sheet).toBeVisible();
    expect((await sheet.boundingBox())!.y).toBeCloseTo(top, 0);
    await body.evaluate(el => { el.scrollTop = 0; });
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) { await page.mouse.move(x, y + i * 60); await page.waitForTimeout(30); }
    await page.mouse.up();
    await expect(sheet).toHaveCount(0);
    await expect(page).toHaveURL(/\/history/);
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
    const header = page.locator("header.nav-bar");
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
  await expect(page.locator("header.nav-bar").getByRole("button", { name: "ออกจากระบบ" })).toBeVisible();
  await expect(page.locator("header.nav-bar").getByRole("link", { name: "ตั้งค่า" })).toHaveCount(0);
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
