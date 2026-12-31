import { expect, test, type Page } from "@playwright/test";

const ltCurrent = { current: null, average: null };

async function mock(page: Page, control: { runsDelayMs: number; ltPutDelayMs: number }) {
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/runs?*", async route => {
    if (control.runsDelayMs) await new Promise(resolve => setTimeout(resolve, control.runsDelayMs));
    await route.fulfill({ json: { items: [], total: 0, limit: 50, offset: 0 } });
  });
  await page.route("**/api/v2/plan?*", route => route.fulfill({ json: { workouts: [], phases: [], weeks: [], runs: [] } }));
  await page.route("**/api/v2/race-entries", route => route.fulfill({ json: { entries: [] } }));
  await page.route("**/api/v2/race-events/next", route => route.fulfill({ json: { next: null } }));
  await page.route("**/api/v2/garmin/connection", route => route.fulfill({ json: { status: "none", keyExpiresOn: null, daysLeft: null } }));
  await page.route("**/api/v2/garmin/sync/latest", route => route.fulfill({ json: { lastSuccessSyncAt: null, job: null, nextIncrementalAt: null } }));
  await page.route("**/api/v2/lt/tests", route => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/v2/lt/current", async route => {
    if (route.request().method() === "PUT") await new Promise(resolve => setTimeout(resolve, control.ltPutDelayMs));
    await route.fulfill({ json: ltCurrent });
  });
}

test("a slow navigation shows the progress bar and a busy, dimmed page, then clears", async ({ page }) => {
  const control = { runsDelayMs: 0, ltPutDelayMs: 0 };
  await mock(page, control);
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "เมนูหลัก" })).toBeVisible();
  control.runsDelayMs = 1200;
  const bar = page.getByTestId("nav-progress");
  await expect(bar).toBeHidden();
  await page.getByRole("navigation", { name: "เมนูหลัก" }).getByRole("link", { name: "Runs" }).click();
  await expect(bar).toBeVisible({ timeout: 300 });
  await expect(page.locator("main")).toHaveAttribute("aria-busy", "true", { timeout: 300 });
  await expect(page.getByRole("heading", { level: 1, name: "Runs" })).toBeVisible();
  await expect(bar).toBeHidden();
  await expect(page.locator("main")).toHaveAttribute("aria-busy", "false");
});

test("a fast navigation never shows the progress bar", async ({ page }) => {
  await mock(page, { runsDelayMs: 0, ltPutDelayMs: 0 });
  await page.goto("/lt");
  await expect(page.getByRole("heading", { level: 1, name: "LT" })).toBeVisible();
  const nav = page.getByRole("navigation", { name: "เมนูหลัก" });
  await nav.getByRole("link", { name: "Runs" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Runs" })).toBeVisible();
  await page.evaluate(() => {
    const seen = { visible: false };
    (window as unknown as { __barSeen: typeof seen }).__barSeen = seen;
    setInterval(() => { const el = document.querySelector<HTMLElement>("[data-testid=nav-progress]"); if (el && !el.hidden) seen.visible = true; }, 10);
  });
  for (const [name, heading] of [["LT", "LT"], ["Runs", "Runs"], ["LT", "LT"]] as const) {
    await nav.getByRole("link", { name }).click();
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    await page.waitForTimeout(400);
  }
  expect(await page.evaluate(() => (window as unknown as { __barSeen: { visible: boolean } }).__barSeen.visible)).toBe(false);
});

test("a command button is busy and disabled while its request is in flight", async ({ page }) => {
  await mock(page, { runsDelayMs: 0, ltPutDelayMs: 1000 });
  await page.goto("/lt");
  await page.getByRole("button", { name: /กรอกค่าเอง/ }).click();
  await page.getByLabel("LTHR (ครั้งต่อนาที)").fill("165");
  const save = page.getByRole("button", { name: "บันทึกค่าที่กรอก" });
  await save.click();
  await expect(save).toHaveAttribute("aria-busy", "true");
  await expect(save).toBeDisabled();
  // Once the request lands the sheet closes; the busy button never stays stuck.
  await expect(save).toHaveCount(0, { timeout: 3000 });
});
