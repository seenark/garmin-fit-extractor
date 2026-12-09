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

test("Replay stays still while editing, plays once from the play button and never covers the controls", async ({ page }) => {
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route(`**/api/v2/runs/${id}`, (route) => route.fulfill({ json: run }));
  await page.goto(`/extractions/${id}/share`);
  await expect(page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "เล่นอัตโนมัติ" })).toHaveCount(0);

  const replay = page.locator(".share-replay");
  await page.getByRole("radiogroup", { name: "กลุ่มสไตล์" }).getByRole("radio", { name: "ดีไซน์" }).click();
  await page.getByRole("radiogroup", { name: "สไตล์ภาพ" }).getByRole("radio", { name: /Trail/ }).click();
  await expect(page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" })).toBeVisible();
  await expect(replay).toBeHidden();

  const play = page.getByRole("button", { name: "Replay", exact: true });
  for (let round = 0; round < 2; round += 1) {
    await play.click();
    await expect(replay).toBeVisible();
    await expect(replay).toBeHidden({ timeout: 10_000 });
  }

  const stage = (await page.locator(".share-stage").boundingBox())!;
  const panel = (await page.getByRole("tabpanel").boundingBox())!;
  expect(panel.y).toBeGreaterThanOrEqual(stage.y + stage.height);
});
