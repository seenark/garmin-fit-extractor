import { expect, test, type Page } from "@playwright/test";

type Connection = { status: string; keyExpiresOn: string | null; daysLeft: number | null };
const none: Connection = { status: "none", keyExpiresOn: null, daysLeft: null };

async function mockShell(page: Page) {
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: {
    user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false,
  } }));
  await page.route("**/api/v2/runs?*", route => route.fulfill({ json: { items: [], total: 0, limit: 50, offset: 0 } }));
  await page.route("**/api/v2/settings/hr-zones", route => route.fulfill({ json: { boundariesBpm: null } }));
  await page.route("**/api/v2/garmin/sync/latest", route => route.fulfill({ json: { lastSuccessSyncAt: null, job: null, nextIncrementalAt: null } }));
}

// Stateful stand-in for the Garmin connection API; its contract is covered by apps/api/tests/garmin_http.rs.
test("connect step by step, get the expiry banner that opens the sheet, replace and delete the key", async ({ page }) => {
  await mockShell(page);
  let connection: Connection = none;
  let saved: { apiKey: string; keyExpiresOn: string } | null = null;
  await page.route("**/api/v2/garmin/connection", async route => {
    const method = route.request().method();
    if (method === "PUT") {
      saved = route.request().postDataJSON();
      if (saved!.apiKey === "bad-key") {
        saved = null;
        return route.fulfill({ status: 400, json: { error: { code: "GARMIN_KEY_REJECTED", message: "Garmin rejected this API key." } } });
      }
      connection = { status: "expiring", keyExpiresOn: saved!.keyExpiresOn, daysLeft: 5 };
    } else if (method === "DELETE") {
      connection = none;
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: connection });
  });

  await page.goto("/history");
  await expect(page.getByTestId("garmin-banner")).toHaveCount(0);
  await page.getByTestId("runs-sync").click();
  const sheet = page.getByTestId("garmin-sheet");
  await expect(sheet.getByTestId("garmin-status")).toContainText("ยังไม่เชื่อมต่อ");
  await expect(sheet.getByRole("link", { name: /Personal API Key/ })).toHaveAttribute("href", "https://connect.garmin.com/app/settings/personalApiToken");
  await expect(sheet.getByLabel("ช่วงอายุ key")).toHaveValue("90");

  const key = sheet.getByLabel("Personal API key");
  await expect(key).toHaveAttribute("type", "password");
  await key.fill("bad-key");
  await sheet.getByRole("button", { name: "เชื่อมต่อ", exact: true }).click();
  await expect(sheet.getByRole("alert")).toContainText("Garmin ไม่ยอมรับ key นี้");

  await key.fill("good-key");
  await sheet.getByLabel("วันหมดอายุ").fill("2099-01-01");
  await sheet.getByRole("button", { name: "เชื่อมต่อ", exact: true }).click();
  await expect(sheet.getByTestId("garmin-status")).toContainText("ใกล้หมดอายุ");
  await expect(sheet.getByTestId("garmin-status")).toContainText("2099-01-01");
  expect(saved).toEqual({ apiKey: "good-key", keyExpiresOn: "2099-01-01" });
  await expect(page.getByText("good-key")).toHaveCount(0);
  // Connected: the invite is gone and the last sync status appears in the same sheet, without sync or backfill controls.
  await expect(page.getByTestId("garmin-invite")).toHaveCount(0);
  await expect(sheet.getByTestId("garmin-sync")).toBeVisible();
  await expect(sheet.getByRole("button", { name: /ดึง|ซิงก์/ })).toHaveCount(0);
  await expect(sheet.locator("input[type=date]")).toHaveCount(0);

  await sheet.getByRole("button", { name: "ปิด" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId("garmin-banner")).toContainText("อีก 5 วัน");
  await page.getByTestId("garmin-banner").getByRole("button").click();
  await expect(sheet).toBeVisible();

  await sheet.getByRole("button", { name: "เปลี่ยน key" }).click();
  await expect(sheet.getByLabel("Personal API key")).toHaveValue("");
  await sheet.getByRole("button", { name: "ยกเลิก" }).click();

  page.once("dialog", dialog => dialog.accept());
  await sheet.getByRole("button", { name: "ลบ key" }).click();
  await expect(sheet.getByTestId("garmin-status")).toContainText("ยังไม่เชื่อมต่อ");
  await expect(page.getByTestId("garmin-banner")).toHaveCount(0);
});

test("the Settings Garmin row opens the sheet, offline disables key changes, and Escape returns focus", async ({ page, context }) => {
  await mockShell(page);
  await page.route("**/api/v2/garmin/connection", route => route.fulfill({ json: { status: "connected", keyExpiresOn: "2099-01-01", daysLeft: 400 } }));
  await page.goto("/settings");
  await page.getByTestId("settings-garmin").click();
  const sheet = page.getByTestId("garmin-sheet");
  await expect(sheet.getByTestId("garmin-status")).toContainText("เชื่อมต่อแล้ว");
  await context.setOffline(true);
  await expect(sheet.getByRole("button", { name: "เปลี่ยน key" })).toBeDisabled();
  await expect(sheet.getByRole("button", { name: "ลบ key" })).toBeDisabled();
  await expect(sheet).toHaveAttribute("role", "dialog");
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId("settings-garmin")).toBeFocused();
});

test("settings: Garmin row opens the Garmin sheet; theme and sign-out live there next to HR zones", async ({ page }) => {
  let signedIn = true;
  let signOuts = 0;
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: signedIn
    ? { user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false }
    : { user: null, isAdmin: false } }));
  await page.route("**/api/v1/auth/logout", route => { signedIn = false; signOuts += 1; return route.fulfill({ status: 204 }); });
  await page.route("**/api/v2/settings/hr-zones", route => route.fulfill({ json: { boundariesBpm: null } }));
  await page.route("**/api/v2/garmin/connection", route => route.fulfill({ json: { status: "connected", keyExpiresOn: "2099-01-01", daysLeft: 400 } }));
  await page.route("**/api/v2/garmin/sync/latest", route => route.fulfill({ json: { lastSuccessSyncAt: null, job: null, nextIncrementalAt: null } }));
  await page.goto("/settings");
  const settings = page.getByTestId("settings-sheet");
  await expect(settings.getByRole("heading", { name: "ขอบเขต HR Zone" })).toBeVisible();
  await expect(page.getByTestId("garmin-settings")).toHaveCount(0);
  await expect(page.getByTestId("garmin-sync")).toHaveCount(0);
  await expect(page.getByTestId("account-name")).toHaveText("Runner");

  await settings.getByTestId("settings-garmin").click();
  const garmin = page.getByTestId("garmin-sheet");
  await expect(garmin.getByTestId("garmin-status")).toContainText("เชื่อมต่อแล้ว");
  await garmin.getByRole("button", { name: "ปิด" }).click();
  await expect(garmin).toHaveCount(0);
  await expect(settings).toBeVisible();

  const toggle = page.getByTestId("theme-toggle");
  const before = await page.locator("html").getAttribute("data-theme");
  const other = before === "mocha" ? "latte" : "mocha";
  await toggle.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", other);
  await toggle.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", before!);

  await settings.getByRole("button", { name: "ออกจากระบบ" }).click();
  await expect.poll(() => signOuts).toBe(1);
});

test.describe("phone forms", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("Garmin key form fields and links are at least 44px tall, and the guide keeps numbered steps", async ({ page }) => {
    await mockShell(page);
    await page.route("**/api/v2/garmin/connection", route => route.fulfill({ json: none }));
    await page.goto("/history");
    await page.getByTestId("runs-sync").click();
    const sheet = page.getByTestId("garmin-sheet");
    for (const field of [sheet.getByLabel("Personal API key"), sheet.getByLabel("วันหมดอายุ"), sheet.getByRole("link", { name: /หน้าทางการของ Garmin/ })]) {
      expect((await field.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    const steps = sheet.getByTestId("garmin-key-steps").getByRole("listitem");
    await expect(steps).toHaveCount(7);
    expect(await steps.evaluateAll(items => items.map(item => getComputedStyle(item).display))).toEqual(Array(7).fill("list-item"));
    // Step 1 is one flowing line of text with its link inline, not three stacked rows.
    const first = steps.first();
    const link = first.getByRole("link");
    expect((await link.boundingBox())!.height).toBeLessThan(40);
    const [li, a] = [(await first.boundingBox())!, (await link.boundingBox())!];
    expect(li.height).toBeLessThan(a.height * 3);
  });
});
