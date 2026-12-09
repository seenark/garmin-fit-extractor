import { expect, test } from "@playwright/test";
import { signIn } from "./cls";

// API contract and Auto assignment: apps/api/tests/shoe_auto_http.rs.
test("defaults are set per Run Type and generally on /shoes and survive a reload", async ({ page }) => {
  await signIn(page, `shoe-defaults-${Date.now()}`);
  await page.goto("/shoes");
  await page.getByRole("button", { name: "เพิ่มรองเท้า" }).click();
  const sheet = page.getByTestId("shoe-sheet");
  await sheet.getByLabel("ยี่ห้อ").fill("Asics");
  await sheet.getByLabel("รุ่น").fill("Novablast 4");
  await sheet.getByRole("button", { name: "บันทึก" }).click();
  await expect(page.getByTestId("shoe-card")).toContainText("Asics Novablast 4");

  const rows = page.getByTestId("shoe-default-row");
  await expect(rows.first()).toContainText("ทั่วไป");
  await expect(rows.nth(1)).toContainText("Easy");
  await rows.first().locator("select").selectOption({ label: "Asics Novablast 4" });
  await rows.nth(1).locator("select").selectOption({ label: "Asics Novablast 4" });
  await page.reload();
  await expect(rows.first().locator("select option:checked")).toHaveText("Asics Novablast 4");
  await expect(rows.nth(1).locator("select option:checked")).toHaveText("Asics Novablast 4");
  await rows.nth(1).locator("select").selectOption({ label: "ไม่ตั้ง" });
  await page.reload();
  await expect(rows.nth(1).locator("select option:checked")).toHaveText("ไม่ตั้ง");
});

test("one tap on an Auto chip confirms the same shoe as Manual", async ({ page }) => {
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: { user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/garmin/sync/latest", route => route.fulfill({ json: { lastSuccessSyncAt: null, job: null, nextIncrementalAt: null } }));
  const shoe = { id: "s1", displayName: "Asics Novablast 4", brand: "Asics", model: "Novablast 4", nickname: null, size: null, startingDistanceMeters: 0, retired: false, totalDistanceMeters: 0, activityCount: 1, lastUsedDate: null, photoUrl: null };
  let source: "Auto" | "Manual" = "Auto";
  const puts: unknown[] = [];
  await page.route("**/api/v2/shoes", route => route.fulfill({ json: { shoes: [shoe] } }));
  await page.route("**/api/v2/run-types", route => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/v2/shoe-defaults", route => route.fulfill({ json: { general: null, runTypes: {} } }));
  await page.route("**/api/v2/shoes/unassigned**", route => route.fulfill({ json: { items: [{ id: "a1", startTime: "2026-12-01T06:00:00.000Z", summary: { distanceMeters: 5000 }, shoeUsages: [{ shoeId: "s1", displayName: shoe.displayName, distanceMeters: null, source }] }], total: 1, limit: 20, offset: 0 } }));
  await page.route("**/api/v2/runs/a1/shoes", route => { puts.push(route.request().postDataJSON()); source = "Manual"; return route.fulfill({ json: { shoeUsages: [] } }); });

  await page.goto("/shoes");
  const chip = page.getByTestId("shoe-chip");
  await expect(page.getByTestId("shoe-chip-auto")).toBeVisible();
  await chip.click();
  await page.getByTestId("shoe-confirm").click();
  expect(puts).toEqual([{ usages: [{ shoeId: "s1" }] }]);
  await expect(page.getByTestId("shoe-chip-auto")).toHaveCount(0);
});
