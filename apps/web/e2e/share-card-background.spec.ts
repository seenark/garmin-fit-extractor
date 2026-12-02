import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { RunDetail } from "../src/lib/runs-types";

const id = "77777777-7777-4777-8777-777777777777";
const preview = (page: Page) => page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" });

const run: RunDetail = {
  id, startTime: "2026-12-01T23:30:00Z", endTime: null, sourceUnavailable: false, revisionId: "revision-one",
  summary: { distanceMeters: 5000, timerTimeSeconds: 1500, elapsedTimeSeconds: 1560, movingTimeSeconds: null, averageSpeedMps: 3.3, averagePaceSecondsPerKm: 300, averageHeartRateBpm: 148, averagePowerWatts: null, averageCadenceStepsPerMinute: null },
  processing: { status: "ready", stale: false, updateFailed: false, errorCode: null },
  localDate: "2026-12-02", matchedWorkout: null, routeShape: null,
  view: { laps: [], timerEvents: [], series: { gapSeconds: 5, originalCount: 0, lines: [] }, deviceReportedThresholds: [], warnings: [] },
};

async function open(page: Page) {
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/runs/" + id, (route) => route.fulfill({ json: run }));
  await page.goto(`/extractions/${id}/share`);
  await expect(preview(page)).toBeVisible();
}

async function download(page: Page): Promise<Buffer> {
  const button = page.getByRole("button", { name: "ดาวน์โหลด PNG", exact: true });
  await expect(button).toBeEnabled();
  const pending = page.waitForEvent("download");
  await button.click();
  return readFile((await (await pending).path())!);
}

/** A small landscape JPEG from the browser's own encoder, with an EXIF APP1 segment (orientation 6) spliced in after SOI. */
async function jpegWithExifOrientation(page: Page): Promise<Buffer> {
  const plain = Buffer.from(await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 200;
    canvas.height = 100;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#c33";
    context.fillRect(0, 0, 200, 100);
    context.fillStyle = "#3c3";
    context.fillRect(0, 0, 40, 40);
    const blob: Blob = await new Promise((resolve) => canvas.toBlob((value) => resolve(value!), "image/jpeg", 0.9));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  }));
  const exif = Buffer.from([
    0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08,
    0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x06, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
  ]);
  return Buffer.concat([plain.subarray(0, 2), exif, plain.subarray(2)]);
}

test.describe("share card background on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("transparent leaves real alpha in the downloaded PNG", async ({ page }) => {
    await open(page);
    const before = await preview(page).getAttribute("src");
    await page.getByRole("radio", { name: "โปร่งใส" }).click();
    await expect(preview(page)).not.toHaveAttribute("src", before!);
    const bytes = await download(page);
    const alpha = await page.evaluate(async (data) => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(data)], { type: "image/png" }));
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      const pixelAlpha = (x: number, y: number) => context.getImageData(x, y, 1, 1).data[3]!;
      return [pixelAlpha(0, 0), pixelAlpha(bitmap.width - 1, bitmap.height - 1)];
    }, Array.from(bytes));
    expect(alpha).toEqual([0, 0]);
  });

  test("a photo with EXIF orientation is redrawn without EXIF, and a corrupt file keeps the previous photo", async ({ page }) => {
    await open(page);
    await page.getByRole("radio", { name: "ภาพถ่าย" }).click();
    const input = page.getByLabel("ไฟล์ภาพถ่าย");
    const themed = await preview(page).getAttribute("src");

    await input.setInputFiles({ name: "photo.jpg", mimeType: "image/jpeg", buffer: await jpegWithExifOrientation(page) });
    await expect(preview(page)).not.toHaveAttribute("src", themed!);
    await expect(page.getByRole("alert").filter({ hasText: "ภาพ" })).toHaveCount(0);
    const withPhoto = await preview(page).getAttribute("src");

    await page.getByRole("button", { name: "ปรับแต่ง", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "ปรับแต่ง" });
    await dialog.getByRole("slider", { name: "ตำแหน่งภาพแนวนอน" }).fill("10");
    await expect(preview(page)).not.toHaveAttribute("src", withPhoto!);
    await dialog.getByRole("button", { name: "เสร็จ" }).click();
    const cropped = await preview(page).getAttribute("src");

    await input.setInputFiles({ name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 1, 2, 3]) });
    await expect(page.getByRole("alert").filter({ hasText: "ไฟล์ภาพไม่สมบูรณ์" })).toBeVisible();
    await expect(preview(page)).toHaveAttribute("src", cropped!);

    const bytes = await download(page);
    expect(bytes.includes(Buffer.from("Exif"))).toBe(false);
    expect(Array.from(bytes.subarray(1, 4))).toEqual([80, 78, 71]);
  });

  test("the background mode is remembered but the photo is not", async ({ page }) => {
    await open(page);
    await page.getByRole("radio", { name: "โปร่งใส" }).click();
    await page.reload();
    await expect(page.getByRole("radio", { name: "โปร่งใส" })).toBeChecked();
    await page.getByRole("radio", { name: "ภาพถ่าย" }).click();
    await page.getByLabel("ไฟล์ภาพถ่าย").setInputFiles({ name: "photo.jpg", mimeType: "image/jpeg", buffer: await jpegWithExifOrientation(page) });
    await page.reload();
    await expect(page.getByRole("radio", { name: "ภาพถ่าย" })).toBeChecked();
    await page.getByRole("button", { name: "ปรับแต่ง", exact: true }).click();
    await expect(page.getByRole("slider")).toHaveCount(0);
  });
});
