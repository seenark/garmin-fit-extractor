import { expect, test, type Locator } from "@playwright/test";
import type { RunDetail } from "../src/lib/runs-types";

const id = "88888888-8888-4888-8888-888888888888";
const run: RunDetail = {
  id, startTime: "2026-12-01T23:30:00Z", endTime: null, sourceUnavailable: false, revisionId: "revision-one",
  summary: { distanceMeters: 10240, timerTimeSeconds: 3735, elapsedTimeSeconds: 3800, movingTimeSeconds: null, averageSpeedMps: 2.74, averagePaceSecondsPerKm: 365, averageHeartRateBpm: 148, averagePowerWatts: null, averageCadenceStepsPerMinute: 172 },
  processing: { status: "processing", stale: false, updateFailed: false, errorCode: null },
  localDate: "2026-12-02", matchedWorkout: { title: "Training Run", kind: "Run" },
  routeShape: { points: [[0, .25], [.5, 0], [1, .5], [.8, .75]] },
  view: { laps: [], timerEvents: [], series: { gapSeconds: 5, originalCount: 0, lines: [] }, deviceReportedThresholds: [], warnings: [] },
};

test.use({ viewport: { width: 390, height: 844 } });

/** Horizontal distance between the item's centre and its strip's centre. */
async function offCentre(strip: Locator, item: Locator): Promise<number> {
  const [s, i] = [await strip.boundingBox(), await item.boundingBox()];
  return Math.abs(s!.x + s!.width / 2 - (i!.x + i!.width / 2));
}

test("a picked style or theme glides to the middle of its strip, with both neighbours in view", async ({ page }) => {
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route(`**/api/v2/runs/${id}`, (route) => route.fulfill({ json: run }));
  await page.goto(`/extractions/${id}/share`);

  await page.getByRole("radiogroup", { name: "กลุ่มสไตล์" }).getByRole("radio", { name: "ดีไซน์" }).click();
  const styles = page.getByRole("radiogroup", { name: "สไตล์ภาพ" });
  const neon = styles.getByRole("radio", { name: "Neon", exact: true });
  await neon.click();
  await expect(neon).toBeChecked();
  await expect.poll(() => offCentre(styles, neon)).toBeLessThan(2);
  const box = (await styles.boundingBox())!;
  for (const neighbour of ["Poster", "Stack"]) {
    const item = (await styles.getByRole("radio", { name: neighbour, exact: true }).boundingBox())!;
    expect(item.x + item.width).toBeGreaterThan(box.x);
    expect(item.x).toBeLessThan(box.x + box.width);
  }

  await page.getByRole("tab", { name: "ธีม" }).click();
  const themes = page.getByRole("radiogroup", { name: "ธีมสี" });
  const volt = themes.getByRole("radio", { name: "Volt" });
  await volt.scrollIntoViewIfNeeded();
  await volt.click();
  await expect(volt).toBeChecked();
  await expect.poll(() => offCentre(themes, volt)).toBeLessThan(2);
});
