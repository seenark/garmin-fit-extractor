import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { RunDetail } from "../src/lib/runs-types";

const id = "99999999-9999-4999-8999-999999999999";
const run: RunDetail = {
  id, startTime: "2026-12-01T23:30:00Z", endTime: null, sourceUnavailable: false, revisionId: "revision-one",
  summary: { distanceMeters: 10240, timerTimeSeconds: 3735, elapsedTimeSeconds: 3800, movingTimeSeconds: null, averageSpeedMps: 2.74, averagePaceSecondsPerKm: 365, averageHeartRateBpm: 148, averagePowerWatts: null, averageCadenceStepsPerMinute: 172 },
  processing: { status: "processing", stale: false, updateFailed: false, errorCode: null },
  localDate: "2026-12-02", matchedWorkout: { title: "Training Run", kind: "Run" },
  routeShape: { points: [[0, .25], [.5, 0], [1, .5], [.8, .75]] },
  view: { laps: [], timerEvents: [], series: { gapSeconds: 5, originalCount: 0, lines: [] }, deviceReportedThresholds: [], warnings: [] },
};

test.use({ viewport: { width: 390, height: 844 } });

test("Glass downloads a PNG at every size", async ({ page }) => {
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route(`**/api/v2/runs/${id}`, (route) => route.fulfill({ json: run }));
  await page.goto(`/extractions/${id}/share`);

  await page.getByRole("radiogroup", { name: "สไตล์ภาพ" }).getByRole("radio", { name: "Glass", exact: true }).click();
  await expect(page.getByRole("radiogroup", { name: "สไตล์ภาพ" }).getByRole("radio", { name: "Glass", exact: true })).toBeChecked();

  for (const [label, width, height] of [[/9:16 Story/, 1080, 1920], [/4:5/, 1080, 1350], [/1:1/, 1080, 1080]] as const) {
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
