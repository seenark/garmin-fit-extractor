import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { RunDetail } from "../src/lib/runs-types";

const id = "77777777-7777-4777-8777-777777777777";
const run: RunDetail = {
  id, startTime: "2026-12-01T23:30:00Z", endTime: null, sourceUnavailable: false, revisionId: "revision-one",
  summary: { distanceMeters: 5000, timerTimeSeconds: 1500, elapsedTimeSeconds: 1560, movingTimeSeconds: null, averageSpeedMps: 3.3, averagePaceSecondsPerKm: 300, averageHeartRateBpm: 148, averagePowerWatts: null, averageCadenceStepsPerMinute: null },
  processing: { status: "processing", stale: false, updateFailed: false, errorCode: null },
  localDate: "2026-12-02", matchedWorkout: null, routeShape: null,
  view: { laps: [], timerEvents: [], series: { gapSeconds: 5, originalCount: 0, lines: [] }, deviceReportedThresholds: [], warnings: [] },
};

test.use({ viewport: { width: 390, height: 844 } });

test("size and Brand Mark choice survive a reload and the PNG has the chosen size", async ({ page }) => {
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route(`**/api/v2/runs/${id}`, (route) => route.fulfill({ json: run }));
  await page.goto(`/extractions/${id}/share`);

  const group = page.getByRole("radiogroup", { name: "ขนาดภาพ" });
  await expect(group.getByRole("radio", { name: /9:16 Story/ })).toBeChecked();
  await group.getByRole("radio", { name: /1:1/ }).click();
  await expect(group.getByRole("radio", { name: /1:1/ })).toBeChecked();
  const preview = page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" });
  await expect.poll(() => preview.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([1080, 1080]);

  await page.getByRole("button", { name: "ปรับแต่ง", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "ปรับแต่ง" });
  await dialog.getByRole("checkbox", { name: /Runner/ }).uncheck();
  await dialog.getByRole("button", { name: "เสร็จ" }).click();

  const downloadButton = page.getByRole("button", { name: "ดาวน์โหลด PNG", exact: true });
  await expect(downloadButton).toBeEnabled();
  const download = page.waitForEvent("download");
  await downloadButton.click();
  const bytes = await readFile((await (await download).path())!);
  expect(bytes.readUInt32BE(16)).toBe(1080);
  expect(bytes.readUInt32BE(20)).toBe(1080);

  await page.reload();
  await expect(page.getByRole("radiogroup", { name: "ขนาดภาพ" }).getByRole("radio", { name: /1:1/ })).toBeChecked();
  await page.getByRole("button", { name: "ปรับแต่ง", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "ปรับแต่ง" }).getByRole("checkbox", { name: /Runner/ })).not.toBeChecked();
});
