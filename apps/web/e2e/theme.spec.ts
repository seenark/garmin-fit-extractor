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

test("theme follows the OS, toggles, persists across reload and is set before React mounts", async ({ page }) => {
  await page.addInitScript(recordThemeAtMount);
  await page.goto("/");
  const toggle = page.getByTestId("theme-toggle");
  await expect(toggle).toBeVisible();

  // OS dark, nothing stored: Mocha from the first paint.
  await expect(page.locator("html")).toHaveAttribute("data-theme", "mocha");
  expect(await page.evaluate(() => (window as unknown as { __themeAtMount?: string }).__themeAtMount)).toBe("mocha");
  expect(await page.evaluate(() => localStorage.getItem("rg-theme"))).toBeNull();

  await toggle.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "latte");
  await expect(page.locator("html")).toHaveCSS("color-scheme", "light");

  // Stored Latte beats the OS preference, and is already applied when React mounts.
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "latte");
  expect(await page.evaluate(() => (window as unknown as { __themeAtMount?: string }).__themeAtMount)).toBe("latte");
  expect(await page.evaluate(() => localStorage.getItem("rg-theme"))).toBe("latte");
});

test("favicon and app icons are served", async ({ page, request }) => {
  await page.goto("/");
  for (const href of ["/favicon.svg", "/icon-192.png", "/icon-512.png", "/apple-touch-icon.png"]) {
    await expect(page.locator(`head link[href="${href}"]`)).toHaveCount(1);
    expect((await request.get(href)).ok()).toBe(true);
  }
});

test("sign-in and error screens keep the shell and theme toggle", async ({ page }) => {
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: { user: { id: "r", email: "r@example.test", displayName: "R", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/runs/thresholds/**", route => route.fulfill({ json: { items: [] } }));
  // A session that expires mid-navigation makes the history loader throw AUTH_REQUIRED into the root error screen.
  await page.route("**/api/v2/runs?*", route => route.fulfill({ status: 401, json: { error: { code: "AUTH_REQUIRED", message: "x" } } }));
  await page.goto("/history");
  await expect(page.getByRole("button", { name: "เข้าสู่ระบบด้วย Google" })).toBeVisible();
  await expect(page.getByTestId("theme-toggle")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "เมนูหลัก" })).toBeVisible();
});
