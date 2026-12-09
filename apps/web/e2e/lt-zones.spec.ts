import { expect, test, type Page } from "@playwright/test";

async function auth(page: Page) {
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
}

test("settings: the LTHR choice is blocked with a reason until a current LTHR exists", async ({ page }) => {
  await auth(page);
  await page.route("**/api/v2/settings/hr-zones", (route) => route.fulfill({ json: { boundariesBpm: null } }));
  await page.route("**/api/v2/settings/hr-zone-source", (route) => route.fulfill({ json: { source: "device", lthrBpm: null } }));
  await page.goto("/settings");
  const group = page.getByRole("group", { name: "แหล่งโซนที่ใช้ในหน้า run" });
  await expect(group.getByLabel(/ใช้โซนจาก LTHR/)).toBeDisabled();
  await expect(group).toContainText("ยังไม่มี LTHR จากเทสต์ LT");
  await expect(group.getByLabel(/ค่าจากนาฬิกา/)).toBeChecked();
});

test("settings: choosing LTHR saves the source", async ({ page }) => {
  await auth(page);
  let source = "device";
  let body: unknown = null;
  await page.route("**/api/v2/settings/hr-zones", (route) => route.fulfill({ json: { boundariesBpm: [120, 140] } }));
  await page.route("**/api/v2/settings/hr-zone-source", (route) => {
    if (route.request().method() === "PUT") { body = route.request().postDataJSON(); source = (body as { source: string }).source; }
    return route.fulfill({ json: { source, lthrBpm: 165 } });
  });
  await page.goto("/settings");
  const lthr = page.getByLabel(/ใช้โซนจาก LTHR/);
  await expect(lthr).toBeEnabled();
  await lthr.check();
  await expect(page.getByRole("status")).toHaveText("บันทึกแล้ว");
  expect(body).toEqual({ source: "lthr" });
  await expect(lthr).toBeChecked();
});

test("LT page: zones, guidance and the 4-week share bar", async ({ page }) => {
  await auth(page);
  await page.route("**/api/v2/lt/tests", (route) => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/v2/lt/current", (route) => route.fulfill({ json: { current: null } }));
  await page.route("**/api/v2/lt/zone-time", (route) => route.fulfill({ json: { lthrBpm: 160, windowDays: 28, runCount: 3, zones: [
    { zone: 1, lowerBpm: null, upperBpmExclusive: 136, seconds: 3000 },
    { zone: 2, lowerBpm: 136, upperBpmExclusive: 144, seconds: 600 },
    { zone: 3, lowerBpm: 144, upperBpmExclusive: 152, seconds: 200 },
    { zone: 4, lowerBpm: 152, upperBpmExclusive: 160, seconds: 100 },
    { zone: 5, lowerBpm: 160, upperBpmExclusive: null, seconds: 100 }] } }));
  await page.goto("/lt");
  const zones = page.locator(".lt-zones");
  await expect(zones).toContainText("ค่าประมาณจากสูตร");
  await expect(zones.locator(".lt-zone-rows").getByRole("listitem").nth(1)).toContainText(/Z2.*85–89%.*136–143/);
  await expect(zones.locator(".lt-zone-rows").getByRole("listitem").nth(4)).toContainText(/Z5.*100% ขึ้นไป.*160 ขึ้นไป/);
  await expect(zones).toContainText("80%");
  await expect(zones).toContainText("10–15 นาที");
  await expect(zones).toContainText("6–8 สัปดาห์");
  await expect(zones.locator(".zone-bar-segment")).toHaveCount(5);
  await expect(zones.locator(".lt-zones-share li").filter({ hasText: /^Z1/ })).toContainText("75%");
});

test("LT page: without LTHR the zones say why they are missing", async ({ page }) => {
  await auth(page);
  await page.route("**/api/v2/lt/tests", (route) => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/v2/lt/current", (route) => route.fulfill({ json: { current: null } }));
  await page.route("**/api/v2/lt/zone-time", (route) => route.fulfill({ status: 409, json: { error: { code: "LTHR_UNAVAILABLE", message: "x" } } }));
  await page.goto("/lt");
  await expect(page.locator(".lt-zones")).toContainText("ยังไม่มี LTHR");
});
