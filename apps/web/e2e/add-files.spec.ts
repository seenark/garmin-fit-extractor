import { expect, test, type Page } from "@playwright/test";

const failedBatch = {
  batchId: "batch-1",
  counts: { imported: 0, duplicate: 0, unsupported: 0, failed: 1 },
  items: [{ index: 0, name: "broken.fit", status: "failed", reason: "INVALID_FIT", activityId: null, warnings: [] }],
};

async function mockRunsPage(page: Page) {
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: {
    user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false,
  } }));
  await page.route("**/api/v2/runs?*", route => route.fulfill({ json: { items: [], total: 0, limit: 50, offset: 0 } }));
  await page.route("**/api/v2/runs/imports", route => route.fulfill({ json: failedBatch }));
  await page.goto("/history");
}

test("sheet from the empty state shows a Thai reason for a failed file", async ({ page }) => {
  await mockRunsPage(page);
  await page.getByRole("button", { name: "เพิ่มไฟล์" }).click();
  const sheet = page.getByRole("dialog", { name: "เพิ่มไฟล์" });
  await sheet.getByLabel("เลือกไฟล์ FIT หรือ ZIP").setInputFiles({ name: "broken.fit", mimeType: "application/octet-stream", buffer: Buffer.from("x") });
  await sheet.getByTestId("add-files-submit").click();
  // The summary lives on the Runs page, so it stays after the sheet closes.
  await expect(sheet).toHaveCount(0);
  const row = page.getByTestId("batch-result");
  await expect(row).toHaveAttribute("data-status", "failed");
  await expect(row).toContainText("ไฟล์ FIT เสียหายหรืออ่านไม่ได้");
  await expect(row).not.toContainText("INVALID_FIT");
});

test("sheet is a labelled dialog: focus moves in and is trapped, Escape closes and focus returns to the opener", async ({ page }) => {
  await mockRunsPage(page);
  const opener = page.getByRole("button", { name: "เพิ่มไฟล์" });
  await opener.focus();
  await opener.click();
  const sheet = page.getByRole("dialog", { name: "เพิ่มไฟล์" });
  await expect(sheet).toBeFocused();
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    expect(await sheet.evaluate(node => node.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(opener).toBeFocused();
  await opener.click();
  await page.mouse.click(5, 5);
  await expect(sheet).toHaveCount(0);
});

test("sheet keeps client validation", async ({ page }) => {
  await mockRunsPage(page);
  await page.getByRole("button", { name: "เพิ่มไฟล์" }).click();
  const sheet = page.getByRole("dialog", { name: "เพิ่มไฟล์" });
  await sheet.getByLabel("เลือกไฟล์ FIT หรือ ZIP").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
  await expect(sheet.getByRole("alert")).toContainText("notes.txt ต้องลงท้ายด้วย .fit หรือ .zip");
  await expect(sheet.getByTestId("add-files-submit")).toBeDisabled();
});

test("dropping a file on Runs shows the overlay, imports it and lists the Thai reason", async ({ page }) => {
  await mockRunsPage(page);
  const target = page.locator(".runs-drop-zone");
  const transfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(["x"], "broken.fit"));
    return data;
  });
  await target.dispatchEvent("dragenter", { dataTransfer: transfer });
  await expect(page.getByTestId("runs-drop-overlay")).toBeVisible();
  await target.dispatchEvent("drop", { dataTransfer: transfer });
  await expect(page.getByTestId("runs-drop-overlay")).toHaveCount(0);
  await expect(page.getByTestId("batch-result")).toContainText("ไฟล์ FIT เสียหายหรืออ่านไม่ได้");
});

test("the old upload page is gone", async ({ page }) => {
  await mockRunsPage(page);
  await page.goto("/upload");
  await expect(page.getByTestId("upload-dropzone")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /อัปโหลดไฟล์ FIT/ })).toHaveCount(0);
});

test("the file picker and remove button are at least 44px tall on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockRunsPage(page);
  await page.getByRole("button", { name: "เพิ่มไฟล์" }).click();
  const sheet = page.getByRole("dialog", { name: "เพิ่มไฟล์" });
  const input = sheet.getByLabel("เลือกไฟล์ FIT หรือ ZIP");
  expect((await sheet.locator(".file-picker").boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await input.setInputFiles({ name: "run.fit", mimeType: "application/octet-stream", buffer: Buffer.from("x") });
  expect((await sheet.getByRole("button", { name: /เอาไฟล์ run.fit ออก/ }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
});
