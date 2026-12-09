import { expect, test, type Page } from "@playwright/test";

import { prodBaseUrl } from "./cls";

// A real session against the real API: the shell must hold for every tab's actual page, not for mocked shapes.
const mockApp = (page: Page) => page.goto("/api/v1/auth/test-login?user=shell");

const tabs = [
  { name: "Home", path: "/", url: /\/$/ },
  { name: "Runs", path: "/history", url: /\/history/ },
  { name: "แผนซ้อม", path: "/calendar", url: /\/calendar/ },
  { name: "LT", path: "/lt", url: /\/lt$/ },
  { name: "รองเท้า", path: "/shoes", url: /\/shoes$/ },
] as const;

test.describe("phone shell", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the five tabs navigate and exactly the current one is marked; Settings is not a tab", async ({ page }) => {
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

  test("the gear on a tab page is 44pt, sits at the top right and opens Settings", async ({ page }) => {
    await mockApp(page);
    for (const tab of tabs) {
      await page.goto(tab.path);
      const gear = page.getByRole("link", { name: "ตั้งค่า" });
      await expect(gear).toBeVisible();
      const box = (await gear.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width).toBeGreaterThan(390 - 24);
      expect(box.y).toBeLessThan(24);
    }
    await page.goto("/");
    await page.getByRole("link", { name: "ตั้งค่า" }).click();
    await expect(page).toHaveURL(/\/settings/);
  });

  for (const scheme of ["light", "dark"] as const) {
    test(`sign-in and account status screens show exactly one scene (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/history");
      await expect(page.locator(".scene")).toHaveCount(1);
      await expect(page.locator(".auth-shell > .scene")).toBeVisible();

      await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Pending" }, isAdmin: false } }));
      await page.goto("/");
      await expect(page.getByTestId("account-status")).toBeVisible();
      await expect(page.locator(".scene")).toHaveCount(1);
      await expect(page.locator(".auth-shell > .scene")).toBeVisible();
    });
  }

  test("the share screen wears no shell scene", async ({ page }) => {
    await mockApp(page);
    await page.goto("/extractions/00000000-0000-0000-0000-000000000000/share");
    await expect(page.locator(".app-shell > .scene")).toHaveCount(0);
  });

  test("the scene is decorative, reserves its height and the title sits fully below it", async ({ page }) => {
    await mockApp(page);
    await page.goto("/");
    const scene = page.locator(".scene");
    await expect(scene).toHaveAttribute("aria-hidden", "true");
    const sceneBox = (await scene.boundingBox())!;
    expect(sceneBox.height).toBeGreaterThan(100);
    const title = (await page.getByRole("heading", { level: 1, name: "Runner’s Garage" }).boundingBox())!;
    expect(title.y).toBeGreaterThanOrEqual(sceneBox.y + sceneBox.height);
  });

  test("the large title collapses into a compact bar on scroll and returns at the top", async ({ page }) => {
    await mockApp(page);
    await page.goto("/");
    const bar = page.locator(".navbar");
    await expect(bar).not.toHaveAttribute("data-collapsed", "");
    await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }));
    await expect(bar).toHaveAttribute("data-collapsed", "");
    expect((await bar.boundingBox())!.y).toBe(0);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await expect(bar).not.toHaveAttribute("data-collapsed", "");
  });

  test("banners sit under the scene and above the title", async ({ page }) => {
    await mockApp(page);
    await page.route("**/api/v2/garmin/connection", (route) => route.fulfill({ json: { status: "expiring", keyExpiresOn: "2099-01-01", daysLeft: 5 } }));
    await page.goto("/");
    const banner = (await page.getByTestId("garmin-banner").boundingBox())!;
    const scene = (await page.locator(".scene").boundingBox())!;
    const title = (await page.getByRole("heading", { level: 1 }).boundingBox())!;
    expect(banner.y).toBeGreaterThanOrEqual(scene.y + scene.height - 1);
    expect(banner.y + banner.height).toBeLessThanOrEqual(title.y);
  });
});

test.describe("phone shell for signed-out and waiting accounts", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("a signed-out visitor gets neither tabs nor gear", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("header.site-header")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "เมนูหลัก" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "ตั้งค่า" })).toHaveCount(0);
  });

  test("a waiting account gets neither tabs nor gear, and its scene meets the header", async ({ page }) => {
    await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Pending" }, isAdmin: false } }));
    await page.goto("/");
    await expect(page.getByTestId("account-status")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "เมนูหลัก" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "ตั้งค่า" })).toHaveCount(0);
    const header = (await page.locator("header.site-header").boundingBox())!;
    const scene = (await page.locator(".scene").boundingBox())!;
    expect(scene.y).toBeLessThanOrEqual(header.y + header.height + 1);
  });

  test("the Home title takes the place of the empty bar row instead of sitting under it", async ({ page }) => {
    await mockApp(page);
    await page.goto("/");
    const scene = (await page.locator(".scene").boundingBox())!;
    const title = (await page.getByRole("heading", { level: 1, name: "Runner’s Garage" }).boundingBox())!;
    expect(title.y - (scene.y + scene.height)).toBeLessThan(40);
  });
});

// Computed styles only match what users get on the production build: Vite links its CSS chunks in a different order there.
test.describe("production build cascade", () => {
  test.skip(!prodBaseUrl, "PLAYWRIGHT_PROD_URL is unset; run through scripts/e2e.ts so the production build is served.");
  test.use({ baseURL: prodBaseUrl, viewport: { width: 390, height: 844 } });

  test("a card is paper: no border and the two hard offset layers", async ({ page }) => {
    await mockApp(page);
    await page.goto("/");
    const style = await page.locator(".card").first().evaluate((el) => {
      const s = getComputedStyle(el);
      return { border: s.borderTopWidth, shadow: s.boxShadow };
    });
    expect(style.border).toBe("0px");
    expect(style.shadow).toMatch(/^[^,]+ 0px 3px 0px 0px, [^,]+ 0px 6px 0px 0px$/);
  });
});

test.describe("desktop shell", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("a top bar carries the five destinations and the gear at the right; no tab bar, content within ~1100px", async ({ page }) => {
    await mockApp(page);
    await page.goto("/");
    const header = page.locator("header.site-header");
    const nav = header.getByRole("navigation", { name: "เมนูหลัก" });
    await expect(nav.getByRole("link")).toHaveText(tabs.map((t) => t.name));
    const bar = (await nav.boundingBox())!;
    expect(bar.y).toBeLessThan(80); // in the top bar, not pinned to the bottom
    const gear = header.getByRole("link", { name: "ตั้งค่า" });
    const gearBox = (await gear.boundingBox())!;
    expect(gearBox.x).toBeGreaterThan(bar.x + bar.width);
    expect(gearBox.height).toBeGreaterThanOrEqual(44);
    expect((await page.locator(".shell").boundingBox())!.width).toBeLessThanOrEqual(1100);
    await gear.click();
    await expect(page).toHaveURL(/\/settings/);
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(0);
  });
  test("the scene is a low band and the page background is one colour from top to bottom", async ({ page }) => {
    await mockApp(page);
    await page.goto("/");
    const sceneBox = (await page.locator(".scene").boundingBox())!;
    expect(sceneBox.height).toBeLessThanOrEqual(200);
    // Effective background of whatever sits in the left gutter at a given viewport y, walking up past transparent layers.
    const gutter = (y: number) =>
      page.evaluate((py) => {
        for (let el = document.elementFromPoint(4, py); el; el = el.parentElement) {
          const c = getComputedStyle(el).backgroundColor;
          if (c !== "rgba(0, 0, 0, 0)" && c !== "transparent") return c;
        }
        return "none";
      }, y);
    const top = await gutter(sceneBox.y + sceneBox.height + 40);
    expect(top).not.toBe("none");
    expect(await gutter(790)).toBe(top);
    await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }));
    expect(await gutter(790)).toBe(top);
    expect(await gutter(400)).toBe(top);
  });
});

test.describe("desktop page header on the production build", () => {
  test.skip(!prodBaseUrl, "PLAYWRIGHT_PROD_URL is unset; run through scripts/e2e.ts so the production build is served.");
  test.use({ baseURL: prodBaseUrl, viewport: { width: 1365, height: 800 } });

  test("Runs: the select button shares the large title's line and the order select is a 44pt field", async ({ page }) => {
    await mockApp(page);
    await page.goto("/history");
    const title = (await page.getByRole("heading", { level: 1, name: "Runs" }).boundingBox())!;
    const button = (await page.getByRole("button", { name: "เลือก", exact: true }).boundingBox())!;
    expect(button.y).toBeLessThan(title.y + title.height);
    expect(button.y + button.height).toBeGreaterThan(title.y);
    expect((await page.getByLabel("เรียงลำดับ").boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });
});
