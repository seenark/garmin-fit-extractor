import { expect, test } from "@playwright/test";
import type { RunDetail } from "../src/lib/runs-types";

const id = "88888888-8888-4888-8888-888888888888";
const run: RunDetail = {
  id, startTime: "2026-12-01T23:30:00Z", endTime: null, sourceUnavailable: false, revisionId: "revision-one",
  summary: { distanceMeters: 5000, timerTimeSeconds: 1500, elapsedTimeSeconds: 1560, movingTimeSeconds: null, averageSpeedMps: 3.3, averagePaceSecondsPerKm: 300, averageHeartRateBpm: 148, averagePowerWatts: null, averageCadenceStepsPerMinute: null },
  processing: { status: "processing", stale: false, updateFailed: false, errorCode: null },
  localDate: "2026-12-02", matchedWorkout: null, routeShape: null,
  view: { laps: [], timerEvents: [], series: { gapSeconds: 5, originalCount: 0, lines: [] }, deviceReportedThresholds: [], warnings: [] },
};

test.use({ viewport: { width: 390, height: 844 } });

test("on a phone the action bar, preview, styles and themes fit without scrolling and each style shows a thumbnail", async ({ page }) => {
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route(`**/api/v2/runs/${id}`, (route) => route.fulfill({ json: run }));
  await page.goto(`/extractions/${id}/share`);

  const download = page.getByRole("button", { name: "ดาวน์โหลด PNG", exact: true });
  await expect(download).toBeEnabled();
  // The page scrolls, so "fits" means clear of the sticky action bar, not just inside the window.
  const inViewport = (locator: ReturnType<typeof page.locator>) => locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const bar = document.querySelector(".share-actionbar")!.getBoundingClientRect();
    return box.top >= 0 && box.height > 0 && box.bottom <= (element.closest(".share-actionbar") ? window.innerHeight : bar.top);
  });
  expect(await inViewport(download)).toBe(true);
  expect(await inViewport(page.getByRole("button", { name: "ปรับแต่ง", exact: true }))).toBe(true);
  expect(await inViewport(page.getByRole("radiogroup", { name: "สไตล์ภาพ" }))).toBe(true);
  expect(await inViewport(page.getByRole("radiogroup", { name: "ธีมสี" }))).toBe(true);
  const preview = await page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" }).boundingBox();
  expect(preview!.height).toBeGreaterThan(250);

  const styles = page.getByRole("radiogroup", { name: "สไตล์ภาพ" }).getByRole("radio");
  const count = await styles.count();
  expect(count).toBeGreaterThan(0);
  for (let index = 0; index < count; index += 1) {
    await expect.poll(() => styles.nth(index).locator("img").evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
  }
});
