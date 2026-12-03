import { expect, test } from "@playwright/test";
import type { RunDetail } from "../src/lib/runs-types";

const id = "99999999-9999-4999-8999-999999999999";
const run: RunDetail = {
  id, startTime: "2026-12-01T23:30:00Z", endTime: null, sourceUnavailable: false, revisionId: "revision-one",
  summary: { distanceMeters: 5000, timerTimeSeconds: 1500, elapsedTimeSeconds: 1560, movingTimeSeconds: null, averageSpeedMps: 3.3, averagePaceSecondsPerKm: 300, averageHeartRateBpm: 148, averagePowerWatts: null, averageCadenceStepsPerMinute: null },
  processing: { status: "processing", stale: false, updateFailed: false, errorCode: null },
  localDate: "2026-12-02", matchedWorkout: null, routeShape: null,
  view: { laps: [], timerEvents: [], series: { gapSeconds: 5, originalCount: 0, lines: [] }, deviceReportedThresholds: [], warnings: [] },
};

test.use({ viewport: { width: 390, height: 844 } });

test("Replay plays over an animated style, replays on demand, remembers autoplay and stays clear of the card", async ({ page }) => {
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route(`**/api/v2/runs/${id}`, (route) => route.fulfill({ json: run }));
  await page.goto(`/extractions/${id}/share`);
  await expect(page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" })).toBeVisible();

  const replay = page.locator(".share-replay");
  await page.getByRole("radiogroup", { name: "กลุ่มสไตล์" }).getByRole("radio", { name: "ดีไซน์" }).click();
  await page.getByRole("radiogroup", { name: "สไตล์ภาพ" }).getByRole("radio", { name: /Trail/ }).click();
  await expect(replay).toBeVisible();
  await expect(replay).toBeHidden({ timeout: 10_000 });

  await page.getByRole("button", { name: "▶ เล่นอีกครั้ง" }).click();
  await expect(replay).toBeVisible();
  await expect(replay).toBeHidden({ timeout: 10_000 });

  const controls = await page.locator(".share-replay-controls").boundingBox();
  const preview = await page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" }).boundingBox();
  expect(controls!.y).toBeGreaterThanOrEqual(preview!.y + preview!.height);

  const autoplay = page.getByRole("checkbox", { name: "เล่นอัตโนมัติ" });
  await expect(autoplay).toBeChecked();
  await autoplay.uncheck();
  await page.reload();
  await page.getByRole("radiogroup", { name: "กลุ่มสไตล์" }).getByRole("radio", { name: "ดีไซน์" }).click();
  await page.getByRole("radiogroup", { name: "สไตล์ภาพ" }).getByRole("radio", { name: /Trail/ }).click();
  await expect(page.getByRole("checkbox", { name: "เล่นอัตโนมัติ" })).not.toBeChecked();
  await expect(replay).toBeHidden();
});
