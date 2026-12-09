import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const activityArchive = fileURLToPath(
  new URL("../../api/tests/fixtures/runs/garmin_mixed.zip", import.meta.url),
);

// Account name and sign-out live in Settings.
async function signedInAs(page: Page, name: string) {
  await page.goto("/settings");
  await expect(page.getByText(name, { exact: true })).toBeVisible();
  await page.goto("/history");
}
async function signOut(page: Page) {
  await page.goto("/settings");
  await page.getByRole("button", { name: "ออกจากระบบ" }).click();
}

test("authenticates, imports ZIP members, exports pinned Runs v2 snapshots, and isolates history", async ({
  page,
  context,
}, testInfo) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await page.goto("/history");
  await expect(
    page.getByRole("button", { name: "เข้าสู่ระบบด้วย Google" }),
  ).toBeVisible();
  await page.goto("/api/v1/auth/test-login?user=alice");
  await signedInAs(page, "alice");
  await page.goto("/history");
  await page.getByRole("button", { name: "เพิ่ม", exact: true }).click();
  await page.getByRole("dialog", { name: "เพิ่ม", exact: true }).getByRole("button", { name: "เพิ่มไฟล์" }).click();
  const sheet = page.getByRole("dialog", { name: "เพิ่มไฟล์" });
  const activityBytes = await readFile(activityArchive);
  await sheet.getByLabel("เลือกไฟล์ FIT หรือ ZIP").setInputFiles([
    { name: "activity.zip", mimeType: "application/zip", buffer: activityBytes },
    { name: "corrupt.zip", mimeType: "application/zip", buffer: Buffer.from("not a ZIP archive") },
  ]);

  await expect(page.getByTestId("selected-file")).toHaveCount(2);
  const importedResponse = page.waitForResponse(response =>
    new URL(response.url()).pathname === "/api/v2/runs/imports" &&
    response.request().method() === "POST");
  await sheet.getByTestId("add-files-submit").click();
  const batch = await (await importedResponse).json();
  expect(batch.counts).toEqual({ imported: 1, duplicate: 0, unsupported: 2, failed: 2 });
  const imported = batch.items.find((item: { status: string }) => item.status === "imported");
  expect(imported.activityId).toMatch(/^[0-9a-f-]{36}$/i);
  const activityId: string = imported.activityId;
  const batchResults = page.getByTestId("batch-result");
  await expect(batchResults).toHaveCount(5);
  await expect(page.locator('[data-testid="batch-result"][data-status="imported"]')).toHaveCount(1);
  await expect(page.locator('[data-testid="batch-result"][data-status="unsupported"]')).toHaveCount(2);
  await expect(page.locator('[data-testid="batch-result"][data-status="failed"]')).toHaveCount(2);
  await page.locator('[data-testid="batch-result"][data-status="imported"]').getByRole("link", { name: "ดูรายละเอียด" }).click();
  await expect(page).toHaveURL(/\/extractions\/[0-9a-f-]{36}(?:\?.*)?$/i);
  await expect(page.getByRole("region", { name: "กราฟ", exact: true })).toBeVisible({ timeout: 45_000 });
  const detailResponse = await context.request.get(`/api/v2/runs/${activityId}`);
  expect(detailResponse.ok()).toBe(true);
  const detail = await detailResponse.json();
  expect(detail.view.series.lines.length).toBeGreaterThan(0);
  expect(JSON.stringify(detail)).not.toContain("sourceReferences");
  expect(detail.summary).toMatchObject({
    distanceMeters: 1000, timerTimeSeconds: 300, elapsedTimeSeconds: 360, movingTimeSeconds: null,
  });
  for (const [mode, label] of [["coach", "Coach"], ["full", "Full"]] as const) {
    await page.getByRole("button", { name: "เมนูเพิ่มเติม" }).click();
    await page.getByRole("menuitem", { name: mode === "coach" ? "AI-coach JSON" : "Full-data JSON" }).click();
    const section = page.getByRole("dialog", { name: mode === "coach" ? "AI-coach JSON" : "Full-data JSON" });
    const preparedResponse = page.waitForResponse(response =>
      new URL(response.url()).pathname === "/api/v2/runs/exports" &&
      response.request().method() === "POST");
    await section.getByRole("button", { name: `เตรียม ${label} JSON`, exact: true }).click();
    const snapshot = await (await preparedResponse).json();
    const validated = await context.request.head(snapshot.downloadUrl);
    expect(validated.ok()).toBe(true);
    expect(validated.headers()["content-length"]).toBe(String(snapshot.byteLength));
    expect((await validated.body()).byteLength).toBe(0);
    const serverResponse = await context.request.get(snapshot.downloadUrl);
    expect(serverResponse.ok()).toBe(true);
    const serverBytes = await serverResponse.body();
    expect(serverBytes.at(-1)).toBe(10);
    expect(snapshot.privacyOmissions).toEqual(JSON.parse(serverBytes.toString()).privacyOmissions);
    expect(JSON.parse(serverBytes.toString())).toMatchObject({
      schemaVersion: mode === "coach" ? "2.2.0" : "2.0.0", mode, selection: [activityId],
      privacy: { includeLocation: false, includeDeviceIdentifiers: false },
    });
    await section.getByRole("button", { name: "ตรวจ snapshot ก่อน Copy" }).click();
    await section.getByRole("button", { name: `Copy ${label} JSON`, exact: true }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(serverBytes.toString());
    const download = page.waitForEvent("download");
    await section.getByRole("button", { name: `Download ${label} JSON`, exact: true }).click();
    const path = await (await download).path();
    expect(await readFile(path!)).toEqual(serverBytes);
    await section.getByRole("button", { name: "ปิด" }).click();
  }

  await page.getByRole("link", { name: "Runs", exact: true }).click();
  await expect(page).toHaveURL(/\/history(?:\?.*)?$/);
  const historyTable = page.getByTestId("history-table");
  const successfulRow = historyTable.locator("li").filter({
    has: page.locator(`a[href^="/extractions/${activityId}"]`),
  });
  await expect(successfulRow).toBeVisible();
  await page.getByTestId("runs-sort").click();
  await page.getByRole("radio", { name: "เก่าสุดก่อน" }).click();
  await expect(page).toHaveURL(/\/history\?.*order=asc/);
  await successfulRow.getByRole("link").click();
  await expect(page).toHaveURL(/\/extractions\/[0-9a-f-]{36}\?order=asc$/i);
  await page.getByRole("link", { name: "กลับไปประวัติ", exact: true }).click();
  await expect(page).toHaveURL(/\/history\?order=asc$/);
  await page.getByTestId("runs-sort").click();
  await expect(page.getByRole("radio", { name: "เก่าสุดก่อน" })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  await signOut(page);
  await expect(page.getByRole("button", { name: "เข้าสู่ระบบด้วย Google" })).toBeVisible();
  await page.goto("/api/v1/auth/test-login?user=bob");
  await signedInAs(page, "bob");
  await page.getByRole("link", { name: "Runs", exact: true }).click();
  await expect(historyTable).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "ยังไม่มีกิจกรรมวิ่ง" })).toBeVisible();
  const denied = await context.request.get(`/api/v2/runs/${activityId}`);
  expect(denied.status()).toBe(404);
  await signOut(page);
  await page.goto("/api/v1/auth/test-login?user=alice");
  await signedInAs(page, "alice");
  await page.getByRole("link", { name: "Runs", exact: true }).click();
  await expect(successfulRow).toBeVisible();
  // Row delete moved to the run detail page; the API contract stays covered here.
  expect((await context.request.delete(`/api/v2/runs/${activityId}`)).status()).toBe(204);
  await page.reload();
  await expect(successfulRow).toHaveCount(0);
  expect((await context.request.get(`/api/v2/runs/${activityId}`)).status()).toBe(404);
  await testInfo.attach("final-url", {
    body: page.url(),
    contentType: "text/plain",
  });
});

test("pending user sees the pending page and can sign out", async ({ page }) => {
  await page.goto("/api/v1/auth/test-login?user=pending-user&status=Pending");
  await expect(page.getByRole("heading", { name: "รออนุมัติ" })).toBeVisible();
  await page.getByRole("button", { name: "ออกจากระบบ" }).click();
  await expect(page.getByRole("heading", { name: "รออนุมัติ" })).toHaveCount(0);
});
