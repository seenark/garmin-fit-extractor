import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { RunDetail } from "../src/lib/runs-types";

const id = "88888888-8888-4888-8888-888888888888";
const run: RunDetail = {
  id, startTime: "2026-12-01T23:30:00Z", endTime: null, sourceUnavailable: false, revisionId: "revision-one",
  summary: { distanceMeters: 5000, timerTimeSeconds: 1500, elapsedTimeSeconds: 1560, movingTimeSeconds: null, averageSpeedMps: 3.3, averagePaceSecondsPerKm: 300, averageHeartRateBpm: 148, averagePowerWatts: null, averageCadenceStepsPerMinute: null },
  processing: { status: "processing", stale: false, updateFailed: false, errorCode: null },
  localDate: "2026-12-02", matchedWorkout: null,
  routeShape: { points: [[0, .2], [.3, 0], [.7, .5], [1, .4], [.6, 1]] },
  view: { laps: [], timerEvents: [], series: { gapSeconds: 5, originalCount: 0, lines: [] }, deviceReportedThresholds: [], warnings: [] },
};

test.use({ viewport: { width: 390, height: 844 } });

test("Paper downloads a PNG at every size", async ({ page }) => {
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route(`**/api/v2/runs/${id}`, (route) => route.fulfill({ json: run }));
  await page.goto(`/extractions/${id}/share`);

  await page.getByRole("radio", { name: "Paper", exact: true }).click();
  await expect(page.getByRole("radio", { name: "Paper", exact: true })).toBeChecked();

  const sizes = [[/9:16 Story/, 1080, 1920], [/4:5/, 1080, 1350], [/1:1/, 1080, 1080]] as const;
  for (const [label, width, height] of sizes) {
    await page.getByRole("radiogroup", { name: "ขนาดภาพ" }).getByRole("radio", { name: label }).click();
    const preview = page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" });
    await expect.poll(() => preview.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([width, height]);
    const downloadButton = page.getByRole("button", { name: "ดาวน์โหลด PNG", exact: true });
    await expect(downloadButton).toBeEnabled();
    const download = page.waitForEvent("download");
    await downloadButton.click();
    const bytes = await readFile((await (await download).path())!);
    expect(bytes.readUInt32BE(16)).toBe(width);
    expect(bytes.readUInt32BE(20)).toBe(height);
  }
});
