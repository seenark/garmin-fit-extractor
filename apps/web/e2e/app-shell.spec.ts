import { expect, test, type Page } from "@playwright/test";

import { prodBaseUrl } from "./cls";

// A real session against the real API: the shell must hold for every tab's actual page, not for mocked shapes.
const mockApp = (page: Page) => page.goto("/api/v1/auth/test-login?user=shell");

const tabs = [
  { name: "Home", path: "/", url: /\/$/ },
  { name: "Runs", path: "/history", url: /\/history/ },
  { name: "แผนซ้อม", path: "/calendar", url: /\/calendar/ },
  { name: "งานวิ่ง", path: "/races", url: /\/races$/ },
  { name: "LT", path: "/lt", url: /\/lt$/ },
  { name: "รองเท้า", path: "/shoes", url: /\/shoes$/ },
] as const;

test.describe("phone shell", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the six tabs navigate and exactly the current one is marked; Settings is not a tab", async ({ page }) => {
    await mockApp(page);
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "เมนูหลัก" });
    await expect(nav.getByRole("link")).toHaveText(tabs.map((t) => t.name));
    for (const tab of tabs) {
      await nav.getByRole("link", { name: tab.name, exact: true }).click();
      await expect(page).toHaveURL(tab.url);
      await expect(nav.locator('[aria-current="page"]')).toHaveText(tab.name);
      await expect(nav.getByRole("link", { name: "ตั้งค่า" })).toHaveCount(0);
    }
  });

  test("the tab bar is 49pt plus the safe area, pinned to the bottom, with 44pt targets", async ({ page }) => {
    await mockApp(page);
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "เมนูหลัก" });
    const bar = (await nav.boundingBox())!;
    expect(bar.height).toBe(49);
    expect(bar.y + bar.height).toBe(844);
    for (const link of await nav.getByRole("link").all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });

  test("the account button on every tab root is 44pt, sits beside the large title at the top right, shows the initial and opens Settings", async ({ page }) => {
    await mockApp(page);
    for (const tab of tabs) {
      await page.goto(tab.path);
      const gear = page.getByRole("link", { name: "ตั้งค่า" });
      await expect(gear).toBeVisible();
      const box = (await gear.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width).toBeGreaterThan(390 - 24);
      expect(box.y).toBeLessThan(110);
      await expect(gear).toHaveText(/^\S$/u);
      expect(box.y).toBeGreaterThan((await page.locator("header.nav-bar").boundingBox())!.height - 1);
    }
    await page.goto("/");
    await page.getByRole("link", { name: "ตั้งค่า" }).click();
    await expect(page).toHaveURL(/\/settings/);
  });

  for (const scheme of ["light", "dark"] as const) {
    test(`sign-in and account status screens show exactly one landscape (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/history");
      await expect(page.locator(".landscape")).toHaveCount(1);
      await expect(page.locator(".auth-shell > .landscape")).toBeVisible();

      await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Pending" }, isAdmin: false } }));
      await page.goto("/");
      await expect(page.getByTestId("account-status")).toBeVisible();
      await expect(page.locator(".landscape")).toHaveCount(1);
      await expect(page.locator(".auth-shell > .landscape")).toBeVisible();
    });
  }

  test("the share screen wears no landscape", async ({ page }) => {
    await mockApp(page);
    await page.goto("/extractions/00000000-0000-0000-0000-000000000000/share");
    await expect(page.locator(".landscape")).toHaveCount(0);
  });

  test("signed-in pages carry no stick-figure art; only Home wears the paper-cut landscape, inside its week card", async ({ page }) => {
    await mockApp(page);
    for (const path of ["/", "/history", "/calendar", "/lt", "/settings"]) {
      await page.goto(path);
      await expect(page.locator(".app-shell")).toBeVisible();
      await expect(page.locator(".scene, [data-scene], .runner, .stick-figure")).toHaveCount(0);
      if (path === "/") {
        await expect(page.locator(".landscape")).toHaveCount(1);
        await expect(page.locator(".dash-hero > .landscape")).toHaveCount(1);
      } else await expect(page.locator(".landscape")).toHaveCount(0);
    }
  });

  test("the landing landscape is decorative and reserves its height", async ({ page }) => {
    await page.goto("/");
    const landscape = page.locator(".landscape");
    await expect(landscape).toHaveAttribute("aria-hidden", "true");
    expect((await landscape.boundingBox())!.height).toBeGreaterThan(100);
  });

  test("the large title collapses into a compact bar on scroll and returns at the top", async ({ page }) => {
    await mockApp(page);
    await page.goto("/");
    const bar = page.locator(".nav-bar");
    await expect(bar).not.toHaveAttribute("data-collapsed", "");
    await expect(bar).not.toHaveAttribute("data-scrolled", "");
    await expect(bar.locator(".navbar-title")).toHaveCSS("opacity", "0");
    await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }));
    await expect(bar).toHaveAttribute("data-collapsed", "");
    await expect(bar).toHaveAttribute("data-scrolled", "");
    await expect(bar.locator(".navbar-title")).toHaveCSS("opacity", "1");
    expect((await bar.boundingBox())!.y).toBe(0);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await expect(bar).not.toHaveAttribute("data-collapsed", "");
  });

  test("banners sit above the title", async ({ page }) => {
    await mockApp(page);
    await page.route("**/api/v2/garmin/connection", (route) => route.fulfill({ json: { status: "expiring", keyExpiresOn: "2099-01-01", daysLeft: 5 } }));
    await page.goto("/");
    const banner = (await page.getByTestId("garmin-banner").boundingBox())!;
    const title = (await page.getByRole("heading", { level: 1 }).boundingBox())!;
    expect(banner.y + banner.height).toBeLessThanOrEqual(title.y);
  });
});

test.describe("phone shell for signed-out and waiting accounts", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("a signed-out visitor gets neither tabs nor gear", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("header.nav-bar")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "เมนูหลัก" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "ตั้งค่า" })).toHaveCount(0);
  });

  test("a waiting account gets neither tabs nor gear, and its landscape meets the header", async ({ page }) => {
    await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Pending" }, isAdmin: false } }));
    await page.goto("/");
    await expect(page.getByTestId("account-status")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "เมนูหลัก" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "ตั้งค่า" })).toHaveCount(0);
    const header = (await page.locator("header.nav-bar").boundingBox())!;
    const landscape = (await page.locator(".landscape").boundingBox())!;
    expect(landscape.y).toBeLessThanOrEqual(header.y + header.height + 1);
  });

  test("the Home title takes the place of the empty bar row instead of sitting under it", async ({ page }) => {
    await mockApp(page);
    await page.goto("/");
    const header = (await page.locator("header.nav-bar").boundingBox())!;
    const title = (await page.getByRole("heading", { level: 1, name: "วันนี้" }).boundingBox())!;
    expect(title.y - (header.y + header.height)).toBeLessThan(40);
  });
});

// Computed styles only match what users get on the production build: Vite links its CSS chunks in a different order there.
test.describe("production build cascade", () => {
  test.skip(!prodBaseUrl, "PLAYWRIGHT_PROD_URL is unset; run through scripts/e2e.ts so the production build is served.");
  test.use({ baseURL: prodBaseUrl, viewport: { width: 390, height: 844 } });

  test("paper is lifted softly: no border and one soft lift, no hard offset layers", async ({ page }) => {
    await mockApp(page);
    await page.goto("/");
    const style = await page.locator(".dash-hero").evaluate((el) => {
      const s = getComputedStyle(el);
      return { border: s.borderTopWidth, shadow: s.boxShadow };
    });
    expect(style.border).toBe("0px");
    expect(style.shadow).not.toBe("none");
    expect(style.shadow).not.toMatch(/ 0px [1-9][\d.]*px 0px 0px(?! inset)/);
  });
});

test.describe("wide screen", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("the phone layout is a centred column; tab bar, account button and sheet sit inside it and nothing overflows", async ({ page }) => {
    await mockApp(page);
    await page.goto("/");
    const frame = (await page.locator(".app-shell").boundingBox())!;
    expect(frame.width).toBeLessThanOrEqual(431);
    expect(Math.abs(frame.x + frame.width / 2 - 640)).toBeLessThanOrEqual(1);
    const nav = (await page.getByRole("navigation", { name: "เมนูหลัก" }).boundingBox())!;
    expect(nav.x).toBeGreaterThanOrEqual(frame.x - 1);
    expect(nav.x + nav.width).toBeLessThanOrEqual(frame.x + frame.width + 1);
    expect(nav.y + nav.height).toBeCloseTo(800, 0);
    const gear = (await page.getByRole("link", { name: "ตั้งค่า" }).boundingBox())!;
    expect(gear.x).toBeGreaterThanOrEqual(frame.x);
    expect(gear.x + gear.width).toBeLessThanOrEqual(frame.x + frame.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole("link", { name: "ตั้งค่า" }).click();
    const sheet = (await page.getByTestId("settings-sheet").boundingBox())!;
    expect(sheet.x).toBeGreaterThanOrEqual(frame.x - 1);
    expect(sheet.x + sheet.width).toBeLessThanOrEqual(frame.x + frame.width + 1);
  });
});
