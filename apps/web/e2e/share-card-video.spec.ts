import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { ALL_FORMATS, FilePathSource, Input } from "mediabunny";

const activityArchive = fileURLToPath(new URL("../../api/tests/fixtures/runs/garmin_mixed.zip", import.meta.url));

test.use({ viewport: { width: 390, height: 844 } });

test("the share page downloads an 8 s 1080×1920 H.264 MP4 and explains the transparent background", async ({ page, context }) => {
  test.setTimeout(180_000);
  await page.goto(`/api/v1/auth/test-login?user=alice-video-${Date.now()}`);
  await expect(page.getByRole("navigation", { name: "เมนูหลัก" })).toBeVisible();
  const imported = await context.request.post("/api/v2/runs/imports", {
    multipart: { files: { name: "activity.zip", mimeType: "application/zip", buffer: await readFile(activityArchive) } },
  });
  expect(imported.ok()).toBe(true);
  const activityId: string = (await imported.json()).items.find((item: { status: string }) => item.status === "imported").activityId;
  await expect.poll(async () => {
    const detail = await (await context.request.get(`/api/v2/runs/${activityId}`)).json();
    return detail.processing.status === "ready" && detail.view !== null;
  }, { timeout: 45_000 }).toBe(true);

  await page.goto(`/extractions/${activityId}/share`);
  const note = page.getByText("วิดีโอใช้พื้นหลังของธีม เพราะวิดีโอโปร่งใสไม่ได้");
  await expect(note).toHaveCount(0);
  await page.getByRole("tab", { name: "พื้นหลัง" }).click();
  await page.getByRole("radio", { name: "โปร่งใส" }).click();
  await expect(note).toBeVisible();
  await page.getByRole("radio", { name: "ธีม", exact: true }).click();
  await expect(note).toHaveCount(0);

  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  const videoItem = page.getByRole("dialog", { name: "บันทึก" }).getByRole("button", { name: "บันทึกวิดีโอ" });
  await expect(videoItem).toBeEnabled({ timeout: 15_000 });
  const download = page.waitForEvent("download", { timeout: 150_000 });
  await videoItem.click();
  await expect(page.getByText(/กำลังสร้างวิดีโอ/)).toBeVisible();
  const file = await download;
  expect(file.suggestedFilename()).toBe("run-card.mp4");

  const input = new Input({ source: new FilePathSource((await file.path())!), formats: ALL_FORMATS });
  try {
    expect(Math.abs((await input.computeDuration()) - 8)).toBeLessThanOrEqual(0.05);
    const track = await input.getPrimaryVideoTrack();
    expect(track).not.toBeNull();
    expect(track!.codedWidth).toBe(1080);
    expect(track!.codedHeight).toBe(1920);
    expect(track!.codec).toBe("avc");
  } finally {
    input.dispose();
  }
});
