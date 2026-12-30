import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { frameOf, serveTiles } from "./map-tiles";

test.use({ viewport: { width: 390, height: 844 } });

// "Today" is Wednesday 2026-12-02: the current year is 2026, so its wrap is "up to today" and 2025 is a finished year.
const NOW = new Date("2026-12-02T10:00:00");

type Run = { id: string; localDate: string; distanceMeters: number; timerTimeSeconds: number; shoes?: { id: string; distanceMeters: number }[]; runType?: { id: string; name: string; color: string; pattern: string }; drawable?: boolean; frame?: { north: number; south: number; west: number; east: number } };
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
  await page.route("**/api/v2/race-events?*", route => route.fulfill({ json: { events: [] } }));
  await page.route(/\/api\/v2\/runs\?/, route => route.fulfill({ json: { items: [], total: 0, limit: 3, offset: 0 } }));
  await page.route("**/api/v2/runs/years", route => route.fulfill({ json: { years: [...new Set(runs.map(r => Number(r.localDate.slice(0, 4))))].sort((a, b) => b - a) } }));
  await page.route("**/api/v2/runs/summary**", route => {
    const url = new URL(route.request().url());
    const [from, to] = [url.searchParams.get("from")!, url.searchParams.get("to")!];
    summaryCalls.push(from);
    const items = runs.filter(r => from <= r.localDate && r.localDate <= to).map(r => ({
      id: r.id, localDate: r.localDate, legacy: false, distanceMeters: r.distanceMeters, timerTimeSeconds: r.timerTimeSeconds,
      elevationGainMeters: null, runType: r.runType ?? null, shoes: r.shoes ?? [],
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

const RACE = { id: "20000000-0000-4000-8000-000000000001", name: "Race", color: "#e11d48", pattern: "solid" };

// A year with every kind of data: a Race (also over 30% of the distance, so a persona), Shoe Usage, and an earlier year.
const RICH = [
  run("2025-03-01", 20000, 6000),
  run("2026-01-10", 10000, 3000, { shoes: [{ id: SHOE_A, distanceMeters: 9000 }] }),
  run("2026-02-14", 21100, 6330, { runType: RACE, shoes: [{ id: SHOE_B, distanceMeters: 12500 }, { id: SHOE_A, distanceMeters: 8600 }] }),
  run("2026-02-20", 5000, 1500, { shoes: [{ id: SHOE_B, distanceMeters: 6000 }] }),
];
const RICH_STORY = ["opening", "firstRun", "distance", "rhythm", "persona", "interlude", "topRuns", "races", "shoes", "timeMachine", "summary"];
// Only 2026 runs, no Run Types, no Shoe Usage, no earlier year: persona, races, shoes, routes and timeMachine have no data.
const SPARSE = RUNS.slice(2);
const SPARSE_STORY = ["opening", "firstRun", "distance", "rhythm", "interlude", "topRuns", "summary"];

const story = (page: Page) => page.getByTestId("wrap-story");
const cardId = (page: Page) => story(page).getAttribute("data-card");
const segments = (page: Page) => page.getByTestId("wrap-segment");
const tapNext = (page: Page) => page.getByTestId("wrap-tap-next").click();
const tapPrev = (page: Page) => page.getByTestId("wrap-tap-prev").click();
const settings = (page: Page) => page.getByRole("dialog", { name: "ตั้งค่า" });
const drawable = (runs: Run[]) => runs.map((r, i) => i >= 2 ? { ...r, drawable: true } : r);

/** The card ids the story shows from its opening to its summary, tapping through every step of the interactive ones. */
async function visited(page: Page) {
  const ids: string[] = [];
  for (let i = 0; i < 60; i++) {
    const id = (await cardId(page))!;
    if (ids.at(-1) !== id) ids.push(id);
    if (id === "summary") return ids;
    await tapNext(page);
  }
  throw new Error(`the story never reached its summary: ${ids.join(",")}`);
}

/** Opens the story and waits for its first frame. */
async function openStory(page: Page, year = 2026) {
  await page.goto(`/wrap/${year}?format=story`);
  await expect(story(page)).toBeVisible();
  await expect(segments(page).first()).toBeVisible();
}

test("the Calendar offers only years with runs; opening one asks for the format, and the story starts with its opening", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar");
  await page.getByRole("button", { name: "สรุปทั้งปี" }).click();
  const picker = page.getByRole("dialog", { name: "สรุปทั้งปี" });
  await expect(picker.getByRole("button", { name: /^\d{4}$/ })).toHaveText(["2026", "2025", "2024"]);
  await picker.getByRole("button", { name: "2026" }).click();
  await expect(page).toHaveURL(/\/wrap\/2026$/);
  await page.getByTestId("wrap-chooser").getByRole("link", { name: "สตอรี่" }).click();

  await expect(story(page)).toHaveAttribute("data-card", "opening");
  await expect(segments(page)).toHaveCount(SPARSE_STORY.length + 1);
  await expect(segments(page).first()).toHaveAttribute("data-state", "active");
  // The current year is labelled as up to today, once the draw-in has finished.
  await page.clock.runFor(2500);
  await expect(story(page)).toContainText("ปี 2026 ของคุณ");
  await expect(story(page)).toContainText("ถึง 2 ธ.ค.");

  await page.reload();
  await expect(page).toHaveURL(/\/wrap\/2026\?format=story$/);
  await expect(story(page)).toHaveAttribute("data-card", "opening");
});

test("tapping the right zone goes forward and the left zone goes back", async ({ page }) => {
  await mock(page);
  await openStory(page);
  expect(await cardId(page)).toBe("opening");
  await tapNext(page);
  await expect(story(page)).toHaveAttribute("data-card", "firstRun");
  await expect(segments(page).first()).toHaveAttribute("data-state", "done");
  await expect(segments(page).nth(1)).toHaveAttribute("data-state", "active");
  await tapNext(page);
  await expect(story(page)).toHaveAttribute("data-card", "distance");
  await tapPrev(page);
  await expect(story(page)).toHaveAttribute("data-card", "firstRun");
  await tapPrev(page);
  // The first card has nothing before it.
  await tapPrev(page);
  await expect(story(page)).toHaveAttribute("data-card", "opening");
});

test("an ordinary card advances by itself after 5 s", async ({ page }) => {
  await mock(page);
  await openStory(page);
  await page.clock.runFor(4000);
  await expect(story(page)).toHaveAttribute("data-card", "opening");
  await page.clock.runFor(1500);
  await expect(story(page)).toHaveAttribute("data-card", "firstRun");
});

/** Presses the middle of a tap zone and returns its centre; the press is not released. */
async function press(page: Page, zone = "wrap-tap-next") {
  const box = (await page.getByTestId(zone).boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  return at;
}

test("a press pauses the story at once, before it can be told from a tap", async ({ page }) => {
  await mock(page);
  await openStory(page);
  await press(page);
  await expect(story(page)).toHaveAttribute("data-paused", "true");
  await page.mouse.up();
  await expect(story(page)).toHaveAttribute("data-paused", "false");
});

test("a press released within 200 ms is a tap: one card forward, one step on an interactive card", async ({ page }) => {
  await mock(page, RICH);
  await openStory(page);
  await press(page);
  await page.clock.runFor(100);
  await page.mouse.up();
  await expect(story(page)).toHaveAttribute("data-card", "firstRun");
  await goTo(page, "races");
  await press(page);
  await page.clock.runFor(100);
  await page.mouse.up();
  await expect(story(page)).toHaveAttribute("data-card", "races");
  await expect(story(page)).toHaveAttribute("data-step", "1");
});

test("a long press resumes from the same point: no advance on release, and the 5 s is only used up by running time", async ({ page }) => {
  await mock(page);
  await openStory(page);
  await page.clock.runFor(2000);
  await press(page);
  await page.clock.runFor(3000);
  await expect(story(page)).toHaveAttribute("data-paused", "true");
  await expect(story(page)).toHaveAttribute("data-card", "opening");
  await page.mouse.up();
  await expect(story(page)).toHaveAttribute("data-paused", "false");
  await expect(story(page)).toHaveAttribute("data-card", "opening");
  await page.clock.runFor(2000);
  await expect(story(page)).toHaveAttribute("data-card", "opening");
  await page.clock.runFor(1500);
  await expect(story(page)).toHaveAttribute("data-card", "firstRun");
});

test("a drifting finger keeps the hold, even across the tap zone boundary", async ({ page }) => {
  await mock(page);
  await openStory(page);
  const at = await press(page);
  await page.mouse.move(at.x + 4, at.y + 3);
  await page.clock.runFor(500);
  await expect(story(page)).toHaveAttribute("data-paused", "true");
  // The previous zone is the left 35 %: cross into it.
  await page.mouse.move(40, at.y, { steps: 5 });
  await page.clock.runFor(500);
  await expect(story(page)).toHaveAttribute("data-paused", "true");
  await page.mouse.up();
  await expect(story(page)).toHaveAttribute("data-paused", "false");
  await expect(story(page)).toHaveAttribute("data-card", "opening");
});

test("a long press on an interactive card freezes it and keeps its step on release", async ({ page }) => {
  await mock(page, RICH);
  await openStory(page);
  await goTo(page, "races");
  await tapNext(page);
  await expect(story(page)).toHaveAttribute("data-step", "1");
  await press(page);
  await page.clock.runFor(1000);
  await page.mouse.up();
  await expect(story(page)).toHaveAttribute("data-card", "races");
  await expect(story(page)).toHaveAttribute("data-step", "1");
});

test("a held press fades the progress bar and the controls over 0.2 s and they return on release", async ({ page }) => {
  await mock(page);
  await openStory(page);
  const hidden = [page.getByTestId("wrap-close"), page.getByTestId("wrap-settings"), segments(page).first()];
  for (const control of hidden) await expect(control).toHaveCSS("transition-duration", "0.2s");
  await press(page);
  for (const control of hidden) await expect(control).toHaveCSS("opacity", "0");
  await expect(story(page)).toHaveAttribute("data-holding", "true");
  await page.mouse.up();
  for (const control of hidden) await expect(control).toHaveCSS("opacity", "1");
  await expect(story(page)).toHaveAttribute("data-holding", "false");
});

test("under reduced motion the controls hide and return without a transition", async ({ page }) => {
  await mock(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openStory(page);
  const hidden = [page.getByTestId("wrap-close"), page.getByTestId("wrap-settings"), segments(page).first()];
  await press(page);
  for (const control of hidden) {
    await expect(control).toHaveCSS("opacity", "0");
    // The app's global reduced-motion rule clamps every transition to 0.01 ms: no visible fade.
    expect(await control.evaluate((node) => parseFloat(getComputedStyle(node).transitionDuration))).toBeLessThan(0.001);
  }
  await page.mouse.up();
  for (const control of hidden) await expect(control).toHaveCSS("opacity", "1");
});

test("an interactive card waits for taps: each tap moves its step until the last one leaves the card", async ({ page }) => {
  await mock(page, RICH);
  await openStory(page);
  await goTo(page, "races");
  // One race: step 0 is the empty wall, step 1 its medal, step 2 the best race.
  await expect(story(page)).toHaveAttribute("data-step", "0");
  await page.clock.runFor(12_000);
  await expect(story(page)).toHaveAttribute("data-card", "races");
  await expect(story(page)).toHaveAttribute("data-step", "0");
  await tapNext(page);
  await expect(story(page)).toHaveAttribute("data-step", "1");
  await tapNext(page);
  await expect(story(page)).toHaveAttribute("data-step", "2");
  await tapPrev(page);
  await expect(story(page)).toHaveAttribute("data-card", "races");
  await expect(story(page)).toHaveAttribute("data-step", "1");
  await tapNext(page);
  await page.clock.runFor(12_000);
  await expect(story(page)).toHaveAttribute("data-card", "races");
  await tapNext(page);
  await expect(story(page)).toHaveAttribute("data-card", "shoes");
  await expect(story(page)).toHaveAttribute("data-step", "0");

  // Two shoes: the sealed pack, then a front and a back per shoe.
  await page.clock.runFor(12_000);
  await expect(story(page)).toHaveAttribute("data-card", "shoes");
  await expect(story(page)).toHaveAttribute("data-step", "0");
  for (const step of ["1", "2", "3", "4", "5"]) {
    await tapNext(page);
    await expect(story(page)).toHaveAttribute("data-card", "shoes");
    await expect(story(page)).toHaveAttribute("data-step", step);
  }
  await tapNext(page);
  await expect(story(page)).toHaveAttribute("data-card", "timeMachine");
});

test("the story skips a card with no data and keeps the ones that have it", async ({ page }) => {
  await mock(page, SPARSE);
  await openStory(page);
  await expect(segments(page)).toHaveCount(SPARSE_STORY.length);
  expect(await visited(page)).toEqual(SPARSE_STORY);
});

test("a year with races, shoes, typed runs and earlier years plays every card in order", async ({ page }) => {
  await mock(page, RICH);
  await openStory(page);
  await expect(segments(page)).toHaveCount(RICH_STORY.length);
  expect(await visited(page)).toEqual(RICH_STORY);
});

test("the settings button pauses the story and turns the routes card off", async ({ page }) => {
  await mock(page, drawable(RUNS));
  await openStory(page);
  await expect(segments(page)).toHaveCount(SPARSE_STORY.length + 2);
  await page.getByTestId("wrap-settings").click();
  await expect(settings(page)).toBeVisible();
  await expect(story(page)).toHaveAttribute("data-paused", "true");
  await expect(settings(page).getByLabel("เส้นทางวิ่ง")).toBeChecked();
  await expect(settings(page).getByLabel("เปิดปี")).toHaveCount(0);
  await expect(settings(page).getByLabel("สรุปทั้งปี")).toHaveCount(0);
  await settings(page).getByLabel("เส้นทางวิ่ง").uncheck();
  await expect(segments(page)).toHaveCount(SPARSE_STORY.length + 1);
  await settings(page).getByRole("button", { name: "ปิด" }).click();
  await expect(settings(page)).toHaveCount(0);
  await expect(story(page)).toHaveAttribute("data-paused", "false");

  await page.reload();
  await expect(segments(page)).toHaveCount(SPARSE_STORY.length + 1);
});

test("a size stored by the old editor is ignored", async ({ page }) => {
  await mock(page);
  await page.addInitScript(() => localStorage.setItem("runner-garage.year-wrap-options.v1", JSON.stringify({ size: "square", show: { rhythm: false } })));
  await openStory(page);
  await expect(segments(page)).toHaveCount(SPARSE_STORY.length);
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
  await expect(story(page)).toHaveAttribute("data-card", "firstRun");
  const pending = page.waitForEvent("download");
  await page.getByTestId("wrap-share").click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("year-wrap-2026-firstRun.png");
  const png = await readFile((await download.path())!);
  expect(png.subarray(1, 4).toString()).toBe("PNG");
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1080, 1920]);
});

test("under reduced motion a card shows its finished picture at once", async ({ page }) => {
  await mock(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.pauseAt(new Date(NOW.getTime() + 1000));
  await page.goto("/wrap/2026?format=story");
  await expect(story(page)).toHaveAttribute("data-card", "opening");
  await expect(story(page)).toContainText("ปี 2026 ของคุณ");
  await expect(story(page)).toContainText("ถึง 2 ธ.ค.");
  // The clock never moves, so the distance card is complete without any draw-in time.
  await tapNext(page);
  await tapNext(page);
  await expect(story(page)).toHaveAttribute("data-card", "distance");
  await expect(story(page)).toContainText("36.1");
  await expect(story(page)).toContainText("ถึงวันนี้");
});

const SHOE_RUNS = [
  run("2026-01-10", 10000, 3000, { shoes: [{ id: SHOE_A, distanceMeters: 9000 }] }),
  run("2026-02-14", 21100, 6330, { shoes: [{ id: SHOE_B, distanceMeters: 12500 }, { id: SHOE_A, distanceMeters: 8600 }] }),
  run("2026-02-20", 5000, 1500, { shoes: [{ id: SHOE_B, distanceMeters: 6000 }] }),
];

async function goTo(page: Page, id: string) {
  for (let i = 0; i < 40 && (await cardId(page)) !== id; i++) await tapNext(page);
  await expect(story(page)).toHaveAttribute("data-card", id);
}

test("the shoe card names the shoe with the most distance that year, a Retired Shoe included", async ({ page }) => {
  await mock(page, SHOE_RUNS);
  await openStory(page);
  await goTo(page, "shoes");
  // Step 1 draws the lowest card (#2), step 3 the best: the split run counts by each pair's own distance,
  // Old Saucony (retired) 12.5 + 6.0 = 18.5 km against Nike Pegasus 9.0 + 8.6 = 17.6 km.
  await tapNext(page);
  await page.clock.runFor(1500);
  await expect(story(page)).toContainText("Nike Pegasus");
  await expect(story(page)).toContainText("17.6");
  await tapNext(page);
  await tapNext(page);
  await page.clock.runFor(1500);
  await expect(story(page)).toContainText("Old Saucony");
  await expect(story(page)).toContainText("18.5");
});

test("a year with no Shoe Usage has no shoe card", async ({ page }) => {
  await mock(page);
  await openStory(page);
  expect(await visited(page)).not.toContain("shoes");
});

test("a finished year compares with the earlier years only; the time machine never reaches forward", async ({ page }) => {
  const calls = await mock(page);
  await openStory(page);
  // The year itself and the earlier years that hold runs (2025, 2024) are fetched.
  expect([...calls].sort()).toEqual(["2024-01-01", "2025-01-01", "2026-01-01"]);

  calls.length = 0;
  await page.goto("/wrap/2025?format=story");
  await expect(story(page)).toHaveAttribute("data-card", "opening");
  await expect(story(page)).not.toContainText("ถึงวันนี้");
  await goTo(page, "timeMachine");
  await page.clock.runFor(2500);
  expect([...calls].sort()).toEqual(["2024-01-01", "2025-01-01"]);
  await expect(story(page).locator('[data-wrap-bar="2024"]')).toHaveCount(1);
  await expect(story(page).locator('[data-wrap-bar="2025"]')).toHaveCount(1);
  await expect(story(page).locator('[data-wrap-bar="2026"]')).toHaveCount(0);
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
