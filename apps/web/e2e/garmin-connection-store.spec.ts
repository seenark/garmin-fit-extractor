import { expect, test, type Page } from "@playwright/test";

async function mockShell(page: Page) {
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: {
    user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false,
  } }));
  await page.route("**/api/v2/runs?*", route => route.fulfill({ json: { items: [], total: 0, limit: 50, offset: 0 } }));
  await page.route("**/api/v2/settings/hr-zones", route => route.fulfill({ json: { boundariesBpm: null } }));
  await page.route("**/api/v2/garmin/sync/latest", route => route.fulfill({ json: { lastSuccessSyncAt: null, job: null, nextIncrementalAt: null } }));
}

async function countConnectionRequests(page: Page) {
  const counter = { gets: 0 };
  await page.route("**/api/v2/garmin/connection", route => {
    if (route.request().method() === "GET") counter.gets += 1;
    return route.fulfill({ json: { status: "none", keyExpiresOn: null, daysLeft: null } });
  });
  return counter;
}

for (const path of ["/", "/history"]) {
  test(`Garmin connection is fetched once on ${path} and opening the sheet reuses it`, async ({ page }) => {
    await mockShell(page);
    const counter = await countConnectionRequests(page);
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    expect(counter.gets).toBe(1);

    await page.getByRole("button", { name: "เชื่อม Garmin" }).first().click();
    await expect(page.getByTestId("garmin-sheet").getByTestId("garmin-status")).toContainText("ยังไม่เชื่อมต่อ");
    await page.waitForLoadState("networkidle");
    expect(counter.gets).toBe(1);
  });
}
