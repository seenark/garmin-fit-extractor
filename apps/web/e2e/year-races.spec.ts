import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { ALL_FORMATS, BufferSource, Input } from "mediabunny";
import { frameOf, mockTiles } from "./map-tiles";

test.use({ viewport: { width: 390, height: 844 } });

const OPTIONS_KEY = "runner-garage.year-wrap-options.v1";
/** A first paint of the map takes a while on CI, which has no GPU. */
const MAP_WAIT = { timeout: 60_000 };
test.describe.configure({ timeout: 180_000 });

type RaceName = { name: string; source: "own" | "event" };
type Run = {
  distanceMeters: number; timerTimeSeconds: number; raceName?: RaceName;
  runType?: string;
  /** Where the run was. `null`: no GPS. Default: a spot of its own inside the tile fixture. */
  frame?: { north: number; south: number; west: number; east: number } | null;
};

const RACES: Run[] = [
  { distanceMeters: 10000, timerTimeSeconds: 3000 },
  { distanceMeters: 21100, timerTimeSeconds: 6330 },
];
const AT_SEA = { north: 10.51, south: 10.49, west: 100.99, east: 101.01 };

const runId = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;

const raceEvent = (id: string, name: string) => ({
  id, name, firstDate: "2026-01-10", lastDate: "2026-01-10", province: "TH-10", country: null, city: null, venue: null, pin: null,
  surface: null, link: null, cover: null, version: 1, distances: [{ id: `${id}-10k`, meters: 10_000, name: null, startDate: null, startTime: null }],
});
const noEvent = { raceName: null, event: null, distanceId: null, entryId: null, link: null, suggestions: [], question: null };

// Stand-in for the APIs the screen reads and the one it writes; their contracts are covered by the API's own HTTP tests.
async function mock(page: Page, runs: Run[] = RACES) {
  // Only the date is fixed: frames and timers run as usual.
  await page.clock.setFixedTime(new Date("2026-12-02T10:00:00"));
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/garmin/sync/latest", (route) => route.fulfill({ json: { lastSuccessSyncAt: null, job: null, nextIncrementalAt: null } }));
  await page.route("**/api/v2/runs/years", (route) => route.fulfill({ json: { years: [2026] } }));
  await page.route("**/api/v2/shoes", (route) => route.fulfill({ json: { shoes: [] } }));
  await page.route("**/api/v2/runs/*/race", (route) => route.fulfill({ json: noEvent }));
  await page.route("**/api/v2/runs/summary**", (route) => route.fulfill({ json: { from: "2026-01-01", to: "2026-12-31", items: runs.map((run, i) => {
    const frame = run.frame === undefined ? frameOf(i * 8) : run.frame;
    const type = run.runType ?? "Race";
    return {
      id: runId(i), localDate: `2026-01-1${i}`, legacy: false, elevationGainMeters: 10, shoes: [],
      distanceMeters: run.distanceMeters, timerTimeSeconds: run.timerTimeSeconds, raceName: run.raceName ?? null,
      runType: { id: type, name: type, color: "#c2410c", pattern: "solid" },
      routeShape: frame && { points: [[0.1, 0.2], [0.5, 0.8], [0.9, 0.3]] },
      mapFrame: frame ? { status: "available", frame, tilesUrl: "/map/tiles.pmtiles" } : { status: "unavailable", reason: "no_gps" },
    };
  }) } }));
  return mockTiles(page);
}

/** Stores options before the app first runs. A reload keeps what the app saved since. */
const preset = (page: Page, options: object) => page.addInitScript(([key, value]) => { if (!localStorage.getItem(key!)) localStorage.setItem(key!, value!); }, [OPTIONS_KEY, JSON.stringify(options)]);

const player = (page: Page) => page.getByTestId("year-races");
const picture = (page: Page) => page.getByTestId("year-races-canvas");
const settings = (page: Page) => page.getByRole("dialog", { name: "ตั้งค่า" });
const chooser = (page: Page) => page.getByTestId("wrap-chooser");
const racesChoice = (page: Page) => chooser(page).getByRole("link", { name: /^สนามที่ไปแข่ง/ });

/** Reduced motion rests the player, so nothing redraws while the test works. */
async function openResting(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/wrap/2026?format=races");
  // The save button is enabled once the painter is made.
  await expect(page.getByTestId("wrap-share")).toBeEnabled(MAP_WAIT);
}

/** How far the player's progress bar has filled, 0..1. */
const progress = (page: Page) => page.getByTestId("wrap-segment").locator("span").evaluate((bar) => new DOMMatrix(getComputedStyle(bar).transform).a);

test("offers the format for a Race with a route, and the choice asks for no tiles", async ({ page }) => {
  const tiles = await mock(page);
  // The story's own route maps would ask for tiles from the same screen.
  await preset(page, { show: { routes: false } });
  await page.goto("/wrap/2026");
  await racesChoice(page).scrollIntoViewIfNeeded();
  // A blank canvas is transparent; the preview is done once it is painted.
  await expect.poll(() => racesChoice(page).locator("canvas").evaluate((canvas: HTMLCanvasElement) => canvas.getContext("2d")!.getImageData(0, 0, 1, 1).data[3]), MAP_WAIT).toBe(255);
  expect(tiles.requests).toBe(0);
});

test("does not offer it when no Race has GPS and starts in Thailand", async ({ page }) => {
  await mock(page, [
    { distanceMeters: 5000, timerTimeSeconds: 1500, runType: "Easy" },
    { distanceMeters: 10000, timerTimeSeconds: 3000, frame: null },
    { distanceMeters: 21100, timerTimeSeconds: 6330, frame: AT_SEA },
  ]);
  await page.goto("/wrap/2026");
  // The training run on land brings up this format, so the boundaries are loaded and the Races have been judged.
  await expect(chooser(page).getByRole("link", { name: /^จังหวัดที่ไปวิ่ง/ })).toBeVisible();
  await expect(racesChoice(page)).toHaveCount(0);
});

test("describes every Race and the totals in words", async ({ page }) => {
  await mock(page);
  await openResting(page);
  await expect(picture(page)).toHaveAttribute("aria-label", /2 สนาม, 1 จังหวัด, 31 km, กรุงเทพฯ [^,]* 10 km 0:50:00, กรุงเทพฯ [^,]* 21\.1 km 1:45:30/);
});

test("under reduced motion rests on the final picture and saves it as a 1080x1920 PNG", async ({ page }) => {
  await mock(page);
  await page.addInitScript(() => { navigator.canShare = () => false; });
  await openResting(page);
  await expect(player(page)).toHaveAttribute("data-state", "ended");
  await expect(page.getByTestId("year-races-zone")).toHaveCount(0);
  const pending = page.waitForEvent("download");
  await page.getByTestId("wrap-share").click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("year-races-2026.png");
  const png = await readFile((await download.path())!);
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1080, 1920]);
  // The saved picture is the one on screen: a map saved before its colours are in is nearly black. Compared on a coarse grid, channel by channel.
  const apart = await picture(page).evaluate(async (canvas: HTMLCanvasElement, saved) => {
    const grid = (source: CanvasImageSource) => {
      const small = Object.assign(document.createElement("canvas"), { width: 27, height: 48 }).getContext("2d")!;
      small.drawImage(source, 0, 0, 27, 48);
      return small.getImageData(0, 0, 27, 48).data;
    };
    // Both as decoded images, so both are scaled down the same way.
    const load = async (src: string) => { const image = new Image(); image.src = src; await image.decode(); return image; };
    const shown = grid(await load(canvas.toDataURL()));
    return grid(await load(saved)).reduce((worst, value, i) => Math.max(worst, Math.abs(value - shown[i]!)), 0);
  }, `data:image/png;base64,${png.toString("base64")}`);
  expect(apart).toBeLessThan(16);
});

test("saves an MP4 as long as the clip", async ({ page }) => {
  // Every frame is drawn and encoded in software.
  test.setTimeout(480_000);
  await mock(page, RACES.slice(0, 1));
  // Route only is the cheapest map to draw.
  await preset(page, { races: { secondsPerRace: 3, detail: "route" } });
  await openResting(page);
  const pending = page.waitForEvent("download", { timeout: 460_000 });
  await page.getByTestId("wrap-video").click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("year-races-2026.mp4");
  const input = new Input({ source: new BufferSource(await readFile((await download.path())!)), formats: ALL_FORMATS });
  try {
    // Opening, first zoom, the Race's 3 s less the glide the zoom replaces (2.8 of 5.5 parts), last zoom, ending.
    const expected = 1.2 + 2.6 + 3 - 3 * 2.8 / 5.5 + 2.4 + 4.5;
    expect(Math.abs((await input.computeDuration()) - expected)).toBeLessThanOrEqual(0.1);
  } finally {
    input.dispose();
  }
});

test("tiles that fail during playback show a retry, and the clip then plays on", async ({ page }) => {
  const tiles = await mock(page, RACES.slice(0, 1));
  await preset(page, { races: { secondsPerRace: 3 } });
  tiles.failing = "tiles";
  await page.goto("/wrap/2026?format=races");
  // The clip opens on the whole country, above the fixture's zoom levels, and misses its first tile on the way down.
  await expect(player(page)).toHaveAttribute("data-state", "playing", MAP_WAIT);
  const alert = page.getByRole("alert").filter({ hasText: "ลองอีกครั้ง" });
  await expect(alert).toBeVisible(MAP_WAIT);
  await expect(player(page)).toHaveAttribute("data-state", "failed");
  const stopped = await progress(page);

  tiles.failing = false;
  await alert.getByRole("button", { name: "ลองอีกครั้ง" }).click();
  await expect.poll(() => progress(page), MAP_WAIT).toBeGreaterThan(stopped);
  await expect(alert).toHaveCount(0);
});

test("tiles that fail during a save say so and give no file", async ({ page }) => {
  const tiles = await mock(page, RACES.slice(0, 1));
  await preset(page, { races: { secondsPerRace: 3 } });
  await openResting(page);
  let downloads = 0;
  page.on("download", () => { downloads += 1; });
  tiles.failing = true;
  await page.getByTestId("wrap-video").click();
  await expect(page.getByRole("alert")).toContainText("แผนที่", { timeout: 45_000 });
  await expect(page.getByTestId("wrap-video")).toBeEnabled();
  expect(downloads).toBe(0);
});

test("a typed Race Name is saved cleaned, kept when saving fails, and named in the clip after a retry", async ({ page }) => {
  await mock(page, RACES.slice(0, 1));
  const puts: unknown[] = [];
  await page.route("**/api/v2/runs/*/race-name", (route) => {
    const body = route.request().postDataJSON() as { raceName: string };
    puts.push({ method: route.request().method(), url: new URL(route.request().url()).pathname, ...body });
    return puts.length === 1
      ? route.fulfill({ status: 500, json: { error: { code: "REQUEST_FAILED", message: "no" } } })
      : route.fulfill({ json: { raceName: { name: body.raceName, source: "own" } } });
  });
  await openResting(page);
  await page.getByTestId("wrap-settings").click();
  const field = settings(page).getByRole("textbox", { name: /กรุงเทพฯ · 10 km/ });
  await field.fill("  งานวิ่ง    สมมติ  ");
  await field.blur();

  const failed = settings(page).getByRole("alert");
  await expect(failed).toBeVisible();
  await expect(field).toHaveValue(/งานวิ่ง สมมติ/);
  const sent = { method: "PUT", url: `/api/v2/runs/${runId(0)}/race-name`, raceName: "งานวิ่ง สมมติ" };
  expect(puts).toEqual([sent]);

  await settings(page).getByRole("button", { name: "ลองอีกครั้ง" }).click();
  await expect(picture(page)).toHaveAttribute("aria-label", /งานวิ่ง สมมติ กรุงเทพฯ/);
  await expect(failed).toHaveCount(0);
  await expect(field).toHaveValue("งานวิ่ง สมมติ");
  expect(puts).toEqual([sent, sent]);
});

test("closing the settings on a name still being saved keeps the save buttons off until it is in the clip", async ({ page }) => {
  await mock(page, RACES.slice(0, 1));
  const answered = Promise.withResolvers<void>();
  await page.route("**/api/v2/runs/*/race-name", async (route) => {
    await answered.promise;
    await route.fulfill({ json: { raceName: { name: "งานช้า", source: "own" } } });
  });
  await openResting(page);
  await page.getByTestId("wrap-settings").click();
  await settings(page).getByRole("textbox", { name: /กรุงเทพฯ · 10 km/ }).fill("งานช้า");
  await page.keyboard.press("Escape");
  await expect(settings(page)).toHaveCount(0);
  await expect(page.getByTestId("wrap-share")).toBeDisabled();
  answered.resolve();
  await expect(page.getByTestId("wrap-share")).toBeEnabled(MAP_WAIT);
  await expect(picture(page)).toHaveAttribute("aria-label", /งานช้า กรุงเทพฯ/);
});

test("shows each Race's event in the settings, and changing it renames the clip without reading the year again", async ({ page }) => {
  const before = raceEvent("before", "งานในคลัง"), after = raceEvent("after", "งานที่ใช่จริง");
  await mock(page, [{ ...RACES[0]!, raceName: { name: before.name, source: "event" } }, RACES[1]!]);
  let years = 0;
  page.on("request", (request) => { if (request.url().includes("/api/v2/runs/summary")) years += 1; });
  const sent: unknown[] = [];
  await page.route(`**/api/v2/runs/${runId(0)}/race`, (route) => {
    if (route.request().method() !== "PUT") {
      return route.fulfill({ json: { ...noEvent, raceName: { name: before.name, source: "event" }, event: before, distanceId: "before-10k", link: "auto", suggestions: [{ event: after, distanceId: "after-10k", reasons: ["วันตรงกัน"] }] } });
    }
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { ...noEvent, raceName: { name: after.name, source: "event" }, event: after, distanceId: "after-10k", entryId: "entry", link: "confirmed" } });
  });
  await page.route("**/api/v2/race-events/search**", (route) => route.fulfill({ json: { events: [] } }));
  await openResting(page);
  await expect(picture(page)).toHaveAttribute("aria-label", /งานในคลัง กรุงเทพฯ/);
  await page.getByTestId("wrap-settings").click();
  await expect(settings(page)).toContainText("ระบบเลือกให้");
  // A typed name is the runner's alone, so nothing says it helps others.
  await expect(settings(page)).not.toContainText("นักวิ่งคนอื่น");
  // The field holds only the runner's own name, never the event's.
  await expect(settings(page).getByRole("textbox", { name: /กรุงเทพฯ · 10 km/ })).toHaveValue("");
  const loaded = years;
  await settings(page).getByRole("button", { name: "เปลี่ยนงาน" }).click();
  await page.getByTestId("run-race-picker").getByRole("button", { name: /งานที่ใช่จริง/ }).click();

  await expect(picture(page)).toHaveAttribute("aria-label", /งานที่ใช่จริง กรุงเทพฯ/);
  await expect(settings(page)).toContainText("งานที่ใช่จริง");
  expect(sent).toEqual([{ eventId: "after", distanceId: "after-10k" }]);
  expect(years).toBe(loaded);
});

test("the settings set the clip's length and are kept across a reload", async ({ page }) => {
  await mock(page);
  await openResting(page);
  await page.getByTestId("wrap-settings").click();
  const seconds = settings(page).getByRole("slider", { name: "เวลาต่อสนาม" });
  await seconds.fill("3");
  await expect(settings(page)).toContainText("รวม 15 วินาที");
  await seconds.fill("10");
  await expect(settings(page)).toContainText("รวม 26 วินาที");
  await settings(page).getByRole("radio", { name: "เฉพาะเส้นทาง", exact: true }).click();
  await settings(page).getByRole("radiogroup", { name: "ธีมสี" }).getByRole("radio", { name: "Nord", exact: true }).click();
  await settings(page).getByRole("checkbox", { name: "เวลาที่วิ่ง" }).uncheck();
  await expect(picture(page)).not.toHaveAttribute("aria-label", /0:50:00/);

  await page.reload();
  await page.getByTestId("wrap-settings").click();
  await expect(seconds).toHaveValue("10");
  await expect(settings(page).getByRole("radio", { name: "เฉพาะเส้นทาง", exact: true })).toBeChecked();
  await expect(settings(page).getByRole("radio", { name: "Nord", exact: true })).toBeChecked();
  await expect(settings(page).getByRole("checkbox", { name: "เวลาที่วิ่ง" })).not.toBeChecked();
});
