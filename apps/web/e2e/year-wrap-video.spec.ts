import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 } });

// "Today" is Wednesday 2026-12-02, so 2026 is the current year.
const NOW = new Date("2026-12-02T10:00:00");

const RUNS = [
  { id: "00000000-0000-4000-8000-000000000001", localDate: "2026-01-10", distanceMeters: 10000, timerTimeSeconds: 3000 },
  { id: "00000000-0000-4000-8000-000000000002", localDate: "2026-02-14", distanceMeters: 21100, timerTimeSeconds: 6330 },
  { id: "00000000-0000-4000-8000-000000000003", localDate: "2026-02-20", distanceMeters: 5000, timerTimeSeconds: 1500 },
];

// Stand-in for the plan, run list, years, summary and shoe APIs; their contracts are covered by the API's own HTTP tests.
async function mock(page: Page) {
  await page.clock.install({ time: NOW });
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: { user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/garmin/sync/latest", route => route.fulfill({ json: { lastSuccessSyncAt: null, job: null, nextIncrementalAt: null } }));
  await page.route("**/api/v2/plan**", route => route.fulfill({ json: { workouts: [], phases: [], weeks: [], runs: [], hrZones: { source: "device", boundariesBpm: [120, 136, 151, 166, 181, 202] } } }));
  await page.route(/\/api\/v2\/runs\?/, route => route.fulfill({ json: { items: [], total: 0, limit: 3, offset: 0 } }));
  await page.route("**/api/v2/runs/years", route => route.fulfill({ json: { years: [2026] } }));
  await page.route("**/api/v2/runs/summary**", route => {
    const url = new URL(route.request().url());
    const [from, to] = [url.searchParams.get("from")!, url.searchParams.get("to")!];
    const items = RUNS.filter(r => from <= r.localDate && r.localDate <= to).map(r => ({
      ...r, legacy: false, elevationGainMeters: null, runType: null, shoes: [], routeShape: null, mapFrame: { status: "unavailable", reason: "no_gps" },
    }));
    return route.fulfill({ json: { from, to, items } });
  });
  await page.route("**/api/v2/shoes", route => route.fulfill({ json: { shoes: [] } }));
  await page.route("**/map/tiles.pmtiles", route => route.fulfill({ status: 404 }));
}

const story = (page: Page) => page.getByTestId("wrap-story");

test("the video button renders every card into one MP4 download", async ({ page }) => {
  test.setTimeout(480_000);
  await mock(page);
  await page.goto("/wrap/2026?format=story");
  await expect(story(page)).toBeVisible();
  await expect(page.getByTestId("wrap-video-unsupported")).toHaveCount(0);
  const button = page.getByTestId("wrap-video");
  await expect(button).toBeEnabled();
  const pending = page.waitForEvent("download", { timeout: 460_000 });
  await button.click();
  await expect(button).toBeDisabled();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("year-wrap-2026.mp4");
  const mp4 = await readFile((await download.path())!);
  expect(mp4.subarray(4, 8).toString()).toBe("ftyp");
  // Several 6 s cards at 1080x1920: far more than a header and one frame.
  expect(mp4.length).toBeGreaterThan(100_000);
  await expect(button).toBeEnabled();
});

test("without WebCodecs the video button is hidden, the reason is shown and the PNG still saves", async ({ page }) => {
  test.setTimeout(60_000);
  await mock(page);
  await page.addInitScript(() => {
    delete (window as { VideoEncoder?: unknown }).VideoEncoder;
    navigator.canShare = () => false;
  });
  await page.goto("/wrap/2026?format=story");
  await expect(story(page)).toBeVisible();
  await expect(page.getByTestId("wrap-video-unsupported")).toContainText("สร้างวิดีโอไม่ได้");
  await expect(page.getByTestId("wrap-video")).toHaveCount(0);
  const pending = page.waitForEvent("download");
  await page.getByTestId("wrap-share").click();
  expect((await pending).suggestedFilename()).toBe("year-wrap-2026-opening.png");
});
