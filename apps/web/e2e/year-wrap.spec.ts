import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { frameOf, serveTiles } from "./map-tiles";

test.use({ viewport: { width: 390, height: 844 } });

// "Today" is Wednesday 2026-12-02: the current year is 2026, so its wrap is "up to today" and 2025 is a finished year.
const NOW = new Date("2026-12-02T10:00:00");

type Run = { id: string; localDate: string; distanceMeters: number; timerTimeSeconds: number; shoes?: { id: string; distanceMeters: number }[]; drawable?: boolean; frame?: { north: number; south: number; west: number; east: number } };
let seq = 0;
const run = (localDate: string, distanceMeters: number, timerTimeSeconds: number, extra: Partial<Run> = {}): Run => ({ id: `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`, localDate, distanceMeters, timerTimeSeconds, ...extra });
const RUNS = [
  run("2024-05-05", 10000, 3000),
  run("2025-03-01", 20000, 6000),
  run("2026-01-10", 10000, 3000), run("2026-02-14", 21100, 6330), run("2026-02-20", 5000, 1500),
];

// Stand-in for the plan, run list, years and summary APIs; their contracts are covered by the API's own HTTP tests.
async function mock(page: Page, runs: Run[] = RUNS, now: Date = NOW) {
  const summaryCalls: string[] = [];
  // A fake clock: tests move time with runFor, and a held press or the 5 s auto-advance never depends on real waiting.
  await page.clock.install({ time: now });
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: { user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/garmin/sync/latest", route => route.fulfill({ json: { lastSuccessSyncAt: null, job: null, nextIncrementalAt: null } }));
  await page.route("**/api/v2/plan**", route => route.fulfill({ json: { workouts: [], phases: [], weeks: [], runs: [], hrZones: { source: "device", boundariesBpm: [120, 136, 151, 166, 181, 202] } } }));
  await page.route(/\/api\/v2\/runs\?/, route => route.fulfill({ json: { items: [], total: 0, limit: 3, offset: 0 } }));
  await page.route("**/api/v2/runs/years", route => route.fulfill({ json: { years: [...new Set(runs.map(r => Number(r.localDate.slice(0, 4))))].sort((a, b) => b - a) } }));
  await page.route("**/api/v2/runs/summary**", route => {
    const url = new URL(route.request().url());
    const [from, to] = [url.searchParams.get("from")!, url.searchParams.get("to")!];
    summaryCalls.push(from);
    const items = runs.filter(r => from <= r.localDate && r.localDate <= to).map(r => ({
      id: r.id, localDate: r.localDate, legacy: false, distanceMeters: r.distanceMeters, timerTimeSeconds: r.timerTimeSeconds,
      elevationGainMeters: null, runType: null, shoes: r.shoes ?? [],
      routeShape: r.drawable ? { points: [[0, 0], [.5, .8], [1, .2]] } : null,
      mapFrame: r.drawable ? { status: "available", frame: r.frame ?? { north: 14, south: 13, west: 100, east: 101 }, tilesUrl: "/map/tiles.pmtiles" } : { status: "unavailable", reason: "no_gps" },
    }));
    return route.fulfill({ json: { from, to, items } });
  });
  // The runner's shoe list; photos and map tiles are not available here, so the emblem and a map-less routes slide are drawn.
  await page.route("**/api/v2/shoes", route => route.fulfill({ json: { shoes: [
    { id: SHOE_A, displayName: "Nike Pegasus", brand: "Nike", model: "Pegasus", nickname: null, size: null, startingDistanceMeters: 0, retired: false, retiredAt: null, totalDistanceMeters: 0, activityCount: 0, lastUsedDate: null, photoUrl: null },
    { id: SHOE_B, displayName: "Old Saucony", brand: "Saucony", model: "Ride", nickname: null, size: null, startingDistanceMeters: 0, retired: true, retiredAt: "2026-06-01T00:00:00.000Z", totalDistanceMeters: 0, activityCount: 0, lastUsedDate: null, photoUrl: null },
  ] } }));
  await page.route("**/map/tiles.pmtiles", route => route.fulfill({ status: 404 }));
  return summaryCalls;
}
const SHOE_A = "10000000-0000-4000-8000-000000000001";
const SHOE_B = "10000000-0000-4000-8000-000000000002";

const story = (page: Page) => page.getByTestId("wrap-story");
const cardId = (page: Page) => story(page).getAttribute("data-card");
const segments = (page: Page) => page.getByTestId("wrap-segment");
const tapNext = (page: Page) => page.getByTestId("wrap-tap-next").click();
const tapPrev = (page: Page) => page.getByTestId("wrap-tap-prev").click();
const settings = (page: Page) => page.getByRole("dialog", { name: "ตั้งค่า" });
const drawable = (runs: Run[]) => runs.map((r, i) => i >= 2 ? { ...r, drawable: true } : r);

/** Opens the story and waits for its first frame. */
async function openStory(page: Page, year = 2026) {
  await page.goto(`/wrap/${year}`);
  await expect(story(page)).toBeVisible();
  await expect(segments(page).first()).toBeVisible();
}

test("the Calendar offers only years with runs; opening one plays the story with its cover first", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar");
  await page.getByRole("button", { name: "สรุปทั้งปี" }).click();
  const picker = page.getByRole("dialog", { name: "สรุปทั้งปี" });
  await expect(picker.getByRole("button", { name: /^\d{4}$/ })).toHaveText(["2026", "2025", "2024"]);
  await picker.getByRole("button", { name: "2026" }).click();
  await expect(page).toHaveURL(/\/wrap\/2026$/);

  await expect(story(page)).toHaveAttribute("data-card", "cover");
  await expect(segments(page)).toHaveCount(6);
  await expect(segments(page).first()).toHaveAttribute("data-state", "active");
  // The year's distance (10 + 21.1 + 5 km), labelled as up to today, once the draw-in has finished.
  await page.clock.runFor(2500);
  await expect(story(page)).toContainText("36.1");
  await expect(story(page)).toContainText("ถึงวันนี้");

  await page.reload();
  await expect(page).toHaveURL(/\/wrap\/2026$/);
  await expect(story(page)).toHaveAttribute("data-card", "cover");
});

test("tapping the right zone goes forward and the left zone goes back", async ({ page }) => {
  await mock(page);
  await openStory(page);
  expect(await cardId(page)).toBe("cover");
  await tapNext(page);
  await expect(story(page)).toHaveAttribute("data-card", "totals");
  await expect(segments(page).first()).toHaveAttribute("data-state", "done");
  await expect(segments(page).nth(1)).toHaveAttribute("data-state", "active");
  await tapNext(page);
  await expect(story(page)).toHaveAttribute("data-card", "monthly");
  await tapPrev(page);
  await expect(story(page)).toHaveAttribute("data-card", "totals");
  await tapPrev(page);
  await tapPrev(page);
  await expect(story(page)).toHaveAttribute("data-card", "cover");
});

test("an ordinary card advances by itself after 5 s", async ({ page }) => {
  await mock(page);
  await openStory(page);
  await page.clock.runFor(4000);
  await expect(story(page)).toHaveAttribute("data-card", "cover");
  await page.clock.runFor(1500);
  await expect(story(page)).toHaveAttribute("data-card", "totals");
});

test("pressing and holding pauses the story, and letting go resumes it without a tap", async ({ page }) => {
  await mock(page);
  await openStory(page);
  const zone = page.getByTestId("wrap-tap-next");
  const box = (await zone.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.clock.runFor(300);
  await expect(story(page)).toHaveAttribute("data-paused", "true");
  await page.clock.runFor(8000);
  await expect(story(page)).toHaveAttribute("data-card", "cover");
  await page.mouse.up();
  await expect(story(page)).toHaveAttribute("data-paused", "false");
  // Releasing a hold is not a tap, and the story carries on from where it stopped.
  await expect(story(page)).toHaveAttribute("data-card", "cover");
  await page.clock.runFor(5500);
  await expect(story(page)).toHaveAttribute("data-card", "totals");
});

test("the settings button pauses the story and turns the routes card off", async ({ page }) => {
  await mock(page, drawable(RUNS));
  await openStory(page);
  await expect(segments(page)).toHaveCount(7);
  await page.getByTestId("wrap-settings").click();
  await expect(settings(page)).toBeVisible();
  await expect(story(page)).toHaveAttribute("data-paused", "true");
  await expect(settings(page).getByLabel("เส้นทางวิ่ง")).toBeChecked();
  await expect(settings(page).getByLabel("ระยะรวมทั้งปี")).toHaveCount(0);
  await expect(settings(page).getByLabel("สรุปทั้งปี")).toHaveCount(0);
  await settings(page).getByLabel("เส้นทางวิ่ง").uncheck();
  await expect(segments(page)).toHaveCount(6);
  await settings(page).getByRole("button", { name: "ปิด" }).click();
  await expect(settings(page)).toHaveCount(0);
  await expect(story(page)).toHaveAttribute("data-paused", "false");

  await page.reload();
  await expect(segments(page)).toHaveCount(6);
});

test("a size stored by the old editor is ignored", async ({ page }) => {
  await mock(page);
  await page.addInitScript(() => localStorage.setItem("runner-garage.year-wrap-options.v1", JSON.stringify({ size: "square", show: { monthly: false } })));
  await openStory(page);
  await expect(segments(page)).toHaveCount(5);
  const box = (await page.locator(".wrap-stage").boundingBox())!;
  expect(box.width / box.height).toBeCloseTo(9 / 16, 2);
});

test("the close button leaves the story for the calendar", async ({ page }) => {
  await mock(page);
  await page.goto("/wrap/2026");
  await page.getByTestId("wrap-close").click();
  await expect(page).toHaveURL(/\/calendar$/);
});

test("the share button saves the current card as a 1080x1920 PNG", async ({ page }) => {
  test.setTimeout(60_000);
  await mock(page);
  await page.addInitScript(() => { navigator.canShare = () => false; });
  await openStory(page);
  await tapNext(page);
  await expect(story(page)).toHaveAttribute("data-card", "totals");
  const pending = page.waitForEvent("download");
  await page.getByTestId("wrap-share").click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("year-wrap-2026-totals.png");
  const png = await readFile((await download.path())!);
  expect(png.subarray(1, 4).toString()).toBe("PNG");
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1080, 1920]);
});

test("under reduced motion a card shows its finished picture at once", async ({ page }) => {
  await mock(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.pauseAt(new Date(NOW.getTime() + 1000));
  await page.goto("/wrap/2026");
  await expect(story(page)).toContainText("36.1");
  await expect(story(page)).toContainText("ถึงวันนี้");
});

const SHOE_RUNS = [
  run("2026-01-10", 10000, 3000, { shoes: [{ id: SHOE_A, distanceMeters: 9000 }] }),
  run("2026-02-14", 21100, 6330, { shoes: [{ id: SHOE_B, distanceMeters: 12500 }, { id: SHOE_A, distanceMeters: 8600 }] }),
  run("2026-02-20", 5000, 1500, { shoes: [{ id: SHOE_B, distanceMeters: 6000 }] }),
];

async function goTo(page: Page, id: string) {
  for (let i = 0; i < 12 && (await cardId(page)) !== id; i++) await tapNext(page);
  await expect(story(page)).toHaveAttribute("data-card", id);
}

test("the shoe card names the shoe with the most distance that year, a Retired Shoe included", async ({ page }) => {
  await mock(page, SHOE_RUNS);
  await openStory(page);
  await goTo(page, "shoe");
  await page.clock.runFor(2500);
  // The split run counts by each pair's own distance: Old Saucony (retired) 12.5 + 6.0 = 18.5 km against Nike Pegasus 9.0 + 8.6 = 17.6 km.
  await expect(story(page)).toContainText("Old Saucony");
  await expect(story(page)).toContainText("18.5");
});

test("a year with no Shoe Usage has no shoe card", async ({ page }) => {
  await mock(page);
  await openStory(page);
  const ids: (string | null)[] = [];
  for (let i = 0; i < 6; i++) { ids.push(await cardId(page)); await tapNext(page); }
  expect(ids).not.toContain("shoe");
});

test("a finished year shows the change against the previous year; the current year never asks for it", async ({ page }) => {
  const calls = await mock(page);
  await openStory(page);
  expect(calls).toEqual(["2026-01-01"]);

  await page.goto("/wrap/2025");
  await tapNext(page);
  await expect(story(page)).toHaveAttribute("data-card", "totals");
  await page.clock.runFor(2500);
  await expect(story(page)).toContainText("+100%");
  await expect(story(page)).toContainText("เทียบปี 2024");
  await expect(story(page)).not.toContainText("ถึงวันนี้");
});

test("a year without runs says so", async ({ page }) => {
  await mock(page);
  await page.goto("/wrap/2023");
  await expect(page.getByRole("status").filter({ hasText: "ไม่มีการวิ่งในปี 2023" })).toBeVisible();
  await expect(story(page)).toHaveCount(0);
});

test("the routes card fills the 24-cell grid on the story frame and saves its PNG once the maps have loaded", async ({ page }) => {
  test.setTimeout(120_000);
  const runs = Array.from({ length: 30 }, (_, i) => run(`2026-01-${String(1 + i).padStart(2, "0")}`, 5000 + i * 700, 1800 + i * 60, { drawable: true, frame: frameOf(i) }));
  await mock(page, runs);
  const tiles = await readFile(new URL("./fixtures/map-fixture.pmtiles", import.meta.url));
  await page.route("**/map/tiles.pmtiles", route => serveTiles(route, tiles));
  await page.addInitScript(() => { navigator.canShare = () => false; });
  await openStory(page);
  await goTo(page, "routes");
  await expect(story(page).locator("[data-summary-route]")).toHaveCount(24, { timeout: 60_000 });
  const share = page.getByTestId("wrap-share");
  await expect(share).toBeEnabled({ timeout: 60_000 });
  const pending = page.waitForEvent("download");
  await share.click();
  expect((await pending).suggestedFilename()).toBe("year-wrap-2026-routes.png");
});
