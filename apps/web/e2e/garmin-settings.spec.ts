import { expect, test } from "@playwright/test";

// Stateful stand-in for the Garmin connection API; its contract is covered by apps/api/tests/garmin_http.rs.
test("connect, see status, get the expiry banner, replace and delete the Garmin key", async ({ page }) => {
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: {
    user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false,
  } }));
  await page.route("**/api/v2/settings/hr-zones", route => route.fulfill({ json: { boundariesBpm: null } }));
  await page.route("**/api/v2/garmin/sync/latest", route => route.fulfill({ json: { lastSuccessSyncAt: null, job: null } }));
  let connection: { status: string; keyExpiresOn: string | null; daysLeft: number | null } = { status: "none", keyExpiresOn: null, daysLeft: null };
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
      connection = { status: "none", keyExpiresOn: null, daysLeft: null };
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: connection });
  });

  await page.goto("/settings");
  await expect(page.getByTestId("garmin-status")).toContainText("ยังไม่เชื่อมต่อ");
  await expect(page.getByRole("link", { name: /Personal API token/ })).toHaveAttribute("href", "https://connect.garmin.com/app/settings/personalApiToken");
  await expect(page.getByTestId("garmin-banner")).toHaveCount(0);

  const key = page.getByLabel("Personal API key");
  await expect(key).toHaveAttribute("type", "password");
  await key.fill("bad-key");
  await page.getByRole("button", { name: "เชื่อมต่อ", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Garmin ไม่ยอมรับ key นี้");

  await key.fill("good-key");
  await page.getByLabel("วันหมดอายุ").fill("2099-01-01");
  await page.getByRole("button", { name: "เชื่อมต่อ", exact: true }).click();
  await expect(page.getByTestId("garmin-status")).toContainText("ใกล้หมดอายุ");
  await expect(page.getByTestId("garmin-status")).toContainText("2099-01-01");
  expect(saved).toEqual({ apiKey: "good-key", keyExpiresOn: "2099-01-01" });
  await expect(page.getByTestId("garmin-banner")).toContainText("อีก 5 วัน");
  await expect(page.getByText("good-key")).toHaveCount(0);

  await page.getByRole("button", { name: "เปลี่ยน key" }).click();
  await expect(page.getByLabel("Personal API key")).toHaveValue("");
  await page.getByRole("button", { name: "ยกเลิก" }).click();

  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "ลบ key" }).click();
  await expect(page.getByTestId("garmin-status")).toContainText("ยังไม่เชื่อมต่อ");
  await expect(page.getByTestId("garmin-banner")).toHaveCount(0);
});
