import { expect, test } from "@playwright/test";

const viewports = [{ name: "mobile", width: 390, height: 844 }, { name: "desktop", width: 1280, height: 900 }];
const themes = ["latte", "mocha"] as const;

test.beforeEach(async ({ page }) => {
  await page.route("**/api/v1/auth/me", route => route.fulfill({ status: 401, json: { error: { code: "AUTH_REQUIRED", message: "x" } } }));
});

test("visitor landing: CTAs, five features, three steps, no authenticated API calls", async ({ page }) => {
  const failed: string[] = [];
  const apiCalls: string[] = [];
  page.on("request", req => { const u = new URL(req.url()); if (u.pathname.startsWith("/api/")) apiCalls.push(u.pathname); });
  page.on("response", res => { if (res.url().includes("/api/") && res.status() >= 400 && !res.url().includes("/auth/me")) failed.push(res.url()); });
  await page.goto("/");

  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByTestId("landing-feature")).toHaveCount(5);
  // Hero: one value-proposition sentence and the CTA, nothing between them.
  await expect(page.locator(".lp-hero p")).toHaveCount(1);
  const lt = page.getByTestId("landing-feature").filter({ hasText: "LT Test Run" });
  await expect(lt).toContainText("นาทีที่ 15");
  await expect(lt).toContainText("25 และ 45");
  await expect(lt).toContainText("ระหว่าง Lap ที่ 2 กับ Lap ที่ 3");
  await expect(lt).not.toContainText("นาทีที่ 10");
  await expect(page.getByTestId("landing-step")).toHaveText(["เข้าสู่ระบบ", "เชื่อม Garmin", "ดูข้อมูล"]);
  await expect(page.getByTestId("landing-cta-top")).toBeVisible();
  await expect(page.getByTestId("landing-cta-bottom")).toBeVisible();
  expect(failed).toEqual([]);
  expect(apiCalls.filter(p => p !== "/api/v1/auth/me")).toEqual([]);

  await page.route("**/api/v1/auth/login", route => route.fulfill({ status: 200, body: "" }));
  const login = page.waitForRequest("**/api/v1/auth/login");
  await page.getByTestId("landing-cta-bottom").click();
  await login;
});

for (const theme of themes) {
  for (const vp of viewports) {
    test(`landing renders in ${theme} at ${vp.width}px without horizontal overflow`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.addInitScript(t => localStorage.setItem("rg-theme", t), theme);
      await page.goto("/");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(page.getByTestId("landing-feature").first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: `test-results/landing-${theme}-${vp.width}.png`, fullPage: true });
    });
  }
}
