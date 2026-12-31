import { expect, test } from "@playwright/test";

// Records <html data-theme> at the moment React first renders into #app.
const recordThemeAtMount = () => {
  const observer = new MutationObserver(() => {
    const app = document.getElementById("app");
    if (app?.firstChild) {
      (window as unknown as { __themeAtMount: string | undefined }).__themeAtMount =
        document.documentElement.dataset.theme;
      observer.disconnect();
    }
  });
  observer.observe(document, { childList: true, subtree: true });
};

test.use({ colorScheme: "dark" });

const mockSettings = async (page: import("@playwright/test").Page) => {
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: { user: { id: "r", email: "r@example.test", displayName: "R", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/**", route => route.fulfill({ json: { boundariesBpm: null, source: "device", lthrBpm: null } }));
};
// The pre-paint script sets data-theme long before React mounts, so wait for the probe to record before reading it.
const themeAtMount = async (page: import("@playwright/test").Page) => {
  const recorded = () => (window as unknown as { __themeAtMount?: string }).__themeAtMount;
  await page.waitForFunction(() => (window as unknown as { __themeAtMount?: string }).__themeAtMount !== undefined);
  return page.evaluate(recorded);
};
const themeColor = (page: import("@playwright/test").Page) => page.locator('meta[name="theme-color"]').getAttribute("content");

test("auto follows the OS, a choice persists across reload and is set before React mounts", async ({ page }) => {
  await page.addInitScript(recordThemeAtMount);
  await mockSettings(page);
  await page.goto("/settings");
  const control = page.getByTestId("theme-control");
  await expect(control).toBeVisible();

  // OS dark, nothing stored: auto resolves to dark from the first paint.
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await themeAtMount(page)).toBe("dark");
  expect(await themeColor(page)).toBe("#1e1c19");
  await expect(control.getByRole("radio", { name: "อัตโนมัติ" })).toHaveAttribute("aria-checked", "true");
  expect(await page.evaluate(() => localStorage.getItem("rg-theme"))).toBeNull();

  await control.getByRole("radio", { name: "สว่าง" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.locator("html")).toHaveCSS("color-scheme", "light");
  expect(await themeColor(page)).toBe("#f4efe4");

  // A stored choice beats the OS preference, and is already applied when React mounts.
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(await themeAtMount(page)).toBe("light");
  expect(await page.evaluate(() => localStorage.getItem("rg-theme"))).toBe("light");
  await expect(page.getByTestId("theme-control").getByRole("radio", { name: "สว่าง" })).toHaveAttribute("aria-checked", "true");
});

test("auto follows a live change of the OS colour scheme, a fixed choice does not", async ({ page }) => {
  await mockSettings(page);
  await page.goto("/settings");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(await themeColor(page)).toBe("#f4efe4");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await themeColor(page)).toBe("#1e1c19");

  await page.getByTestId("theme-control").getByRole("radio", { name: "สว่าง" }).click();
  await page.emulateMedia({ colorScheme: "dark" });
  await page.emulateMedia({ colorScheme: "light" });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

for (const [stored, expected, label] of [["latte", "light", "สว่าง"], ["mocha", "dark", "มืด"]] as const) {
  test(`an old stored ${stored} value becomes ${expected} before first paint`, async ({ page }) => {
    await page.addInitScript(recordThemeAtMount);
    await page.addInitScript((value) => localStorage.setItem("rg-theme", value), stored);
    await page.emulateMedia({ colorScheme: stored === "latte" ? "dark" : "light" });
    await mockSettings(page);
    await page.goto("/settings");
    await expect(page.locator("html")).toHaveAttribute("data-theme", expected);
    expect(await themeAtMount(page)).toBe(expected);
    await expect(page.getByTestId("theme-control").getByRole("radio", { name: label })).toHaveAttribute("aria-checked", "true");
  });
}

test("the paper texture is one fixed overlay that never takes a pointer event", async ({ page }) => {
  await mockSettings(page);
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/settings");
    const grain = page.locator(".paper-grain");
    await expect(grain).toHaveCount(1);
    await expect(grain).toHaveAttribute("aria-hidden", "true");
    await expect(grain).toHaveCSS("pointer-events", "none");
    await expect(grain).toHaveCSS("position", "fixed");
    await expect(grain).toHaveCSS("mix-blend-mode", scheme === "light" ? "multiply" : "overlay");
    expect(await page.evaluate(() => document.elementFromPoint(195, 400)?.classList.contains("paper-grain"))).toBe(false);
  }
});

test("favicon and app icons are served", async ({ page, request }) => {
  await page.goto("/");
  for (const href of ["/favicon.png", "/favicon-32.png", "/icon-192.png", "/icon-512.png", "/apple-touch-icon.png"]) {
    await expect(page.locator(`head link[href="${href}"]`)).toHaveCount(1);
    expect((await request.get(href)).ok()).toBe(true);
  }
});

test("sign-in and error screens keep the shell", async ({ page }) => {
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: { user: { id: "r", email: "r@example.test", displayName: "R", status: "Approved" }, isAdmin: false } }));
  // A session that expires mid-navigation makes the history loader throw AUTH_REQUIRED into the root error screen.
  await page.route("**/api/v2/runs?*", route => route.fulfill({ status: 401, json: { error: { code: "AUTH_REQUIRED", message: "x" } } }));
  await page.goto("/history");
  await expect(page.getByRole("button", { name: "เข้าสู่ระบบด้วย Google" })).toBeVisible();
  await expect(page.locator("header.nav-bar")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "เมนูหลัก" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "ตั้งค่า" })).toHaveCount(0);
});

// Shell navigation: fixed bottom tab bar at 390px, in both themes.
const mockApp = async (page: import("@playwright/test").Page) => {
  await page.route("**/api/v2/**", route => route.fulfill({ json: { items: [], workouts: [], phases: [], weeks: [], runs: [], events: [], entries: [], boundariesBpm: null, lastSuccessSyncAt: null, job: null, status: "none", keyExpiresOn: null, daysLeft: null } }));
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: { user: { id: "r", email: "r@example.test", displayName: "R", status: "Approved" }, isAdmin: false } }));
};

const navCases = [
  { path: "/", item: "Home" },
  { path: "/history", item: "Runs" },
  { path: "/calendar", item: "แผนซ้อม" },
  // Settings is the gear, not a tab: no tab is current there.
  { path: "/settings", item: null },
] as const;

for (const [name, viewport] of [["390px", { width: 390, height: 844 }]] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`shell nav at ${name} in ${theme}: six tabs, at most one active, no add-run pill`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.addInitScript(t => localStorage.setItem("rg-theme", t), theme);
      await mockApp(page);
      for (const { path, item } of navCases) {
        await page.goto(path);
        const nav = page.getByRole("navigation", { name: "เมนูหลัก" });
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await expect(nav.getByRole("link")).toHaveText(["Home", "Runs", "แผนซ้อม", "งานวิ่ง", "LT", "รองเท้า"]);
        await expect(nav.locator('[aria-current="page"]')).toHaveText(item ?? []);
        await expect(nav.getByRole("link", { name: "เพิ่มข้อมูลวิ่ง" })).toHaveCount(0);
        await expect(page.locator(".scene, [data-scene], .runner, .stick-figure")).toHaveCount(0);
        await expect(page.locator(".landscape")).toHaveCount(path === "/" ? 1 : 0);
        if (name === "390px") {
          const bar = (await nav.boundingBox())!;
          expect(bar.y + bar.height).toBeCloseTo(844, 0);
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
          // Scrolled to the bottom, the last content must sit above the bar.
          // html has scroll-behavior: smooth; jump instantly so geometry is measured at rest.
          await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }));
          const main = (await page.locator("main.page").boundingBox())!;
          expect(main.y + main.height).toBeLessThanOrEqual(bar.y + 1);
          // Header never covers the page title.
          await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
          const header = (await page.locator("header.nav-bar").boundingBox())!;
          const top = (await page.locator("main.page").boundingBox())!;
          expect(top.y).toBeGreaterThanOrEqual(header.y + header.height - 1);
        }
      }
    });
  }
}

test("รองเท้า is the last tab and carries aria-current on /shoes", async ({ page }) => {
  await mockApp(page);
  await page.goto("/shoes");
  await expect(page.getByRole("navigation", { name: "เมนูหลัก" }).locator('[aria-current="page"]')).toHaveText("รองเท้า");
});

test("Runs stays active on a run detail page", async ({ page }) => {
  await mockApp(page);
  await page.goto("/extractions/does-not-exist");
  await expect(page.getByRole("navigation", { name: "เมนูหลัก" }).locator('[aria-current="page"]')).toHaveText("Runs");
  // The unknown run lands on the root error screen, which carries no landscape.
  await expect(page.locator(".landscape")).toHaveCount(0);
});
