import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { ALL_FORMATS, BufferSource, Input } from "mediabunny";

test.use({ viewport: { width: 390, height: 844 } });

// "Today" is Wednesday 2026-12-02, so 2026 is the current year.
const NOW = new Date("2026-12-02T10:00:00");
const OPTIONS_KEY = "runner-garage.year-wrap-options.v1";

type Run = { localDate: string; distanceMeters: number; timerTimeSeconds: number; drawable: boolean };
const run = (localDate: string, distanceMeters: number, timerTimeSeconds: number, drawable = true): Run => ({ localDate, distanceMeters, timerTimeSeconds, drawable });
// 2026: three runs, 36.1 km.
const RUNS = [run("2026-01-10", 10000, 3000), run("2026-02-14", 21100, 6330), run("2026-02-20", 5000, 1500)];
const NO_ROUTES = RUNS.map((r) => ({ ...r, drawable: false }));

// Stand-in for the plan, run list, years, summary and shoe APIs; their contracts are covered by the API's own HTTP tests.
async function mock(page: Page, runs: Run[] = RUNS) {
  await page.clock.install({ time: NOW });
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/garmin/sync/latest", (route) => route.fulfill({ json: { lastSuccessSyncAt: null, job: null, nextIncrementalAt: null } }));
  await page.route("**/api/v2/plan**", (route) => route.fulfill({ json: { workouts: [], phases: [], weeks: [], runs: [], hrZones: { source: "device", boundariesBpm: [120, 136, 151, 166, 181, 202] } } }));
  await page.route(/\/api\/v2\/runs\?/, (route) => route.fulfill({ json: { items: [], total: 0, limit: 3, offset: 0 } }));
  await page.route("**/api/v2/runs/years", (route) => route.fulfill({ json: { years: [2026] } }));
  await page.route("**/api/v2/runs/summary**", (route) => {
    const url = new URL(route.request().url());
    const [from, to] = [url.searchParams.get("from")!, url.searchParams.get("to")!];
    const items = runs.filter((r) => from <= r.localDate && r.localDate <= to).map((r, i) => ({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, localDate: r.localDate, legacy: false,
      distanceMeters: r.distanceMeters, timerTimeSeconds: r.timerTimeSeconds, elevationGainMeters: 100, runType: null, shoes: [],
      routeShape: r.drawable ? { points: [[0, 0], [.5, .8], [1, .2]] } : null,
      mapFrame: r.drawable ? { status: "available", frame: { north: 14, south: 13, west: 100, east: 101 }, tilesUrl: "/map/tiles.pmtiles" } : { status: "unavailable", reason: "no_gps" },
    }));
    return route.fulfill({ json: { from, to, items } });
  });
  await page.route("**/api/v2/shoes", (route) => route.fulfill({ json: { shoes: [] } }));
  await page.route("**/map/tiles.pmtiles", (route) => route.fulfill({ status: 404 }));
}

/** Stores options before the app first runs. Not for tests that reload: it would overwrite what the app saved. */
const preset = (page: Page, options: object) => page.addInitScript(([key, value]) => localStorage.setItem(key!, value!), [OPTIONS_KEY, JSON.stringify(options)]);
const stored = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), OPTIONS_KEY);

const lines = (page: Page) => page.getByTestId("year-lines");
const zone = (page: Page) => page.getByTestId("year-lines-zone");
const story = (page: Page) => page.getByTestId("wrap-story");
const settings = (page: Page) => page.getByRole("dialog", { name: "ตั้งค่า" });
const chooser = (page: Page) => page.getByTestId("wrap-chooser");
const choose = (page: Page, name: "สตอรี่" | "เส้นทางทั้งปี") => chooser(page).getByRole("link", { name }).click();
const checkbox = (page: Page, name: string) => settings(page).getByRole("checkbox", { name, exact: true });
const themeRadio = (page: Page, name: string) => settings(page).getByRole("radiogroup", { name: "ธีมสี" }).getByRole("radio", { name, exact: true });
const lengthInput = (page: Page) => settings(page).getByRole("slider", { name: "ความยาว" });
const taglineInput = (page: Page) => settings(page).getByRole("textbox", { name: "ข้อความปิดท้าย" });

/** Opens Year Lines on a stopped clock, so only runFor moves playback. */
async function openPaused(page: Page) {
  await page.clock.pauseAt(new Date(NOW.getTime() + 1000));
  await page.goto("/wrap/2026?format=lines");
  // The save button is ready once the fonts are, and playback with it.
  await expect(page.getByTestId("wrap-share")).toBeEnabled();
}

// The sheet springs open and closed on animation frames, which a stopped clock only runs on demand.
async function openSettings(page: Page) {
  await page.getByTestId("wrap-settings").click();
  await page.clock.runFor(1000);
}
async function closeSettings(page: Page) {
  await settings(page).getByRole("button", { name: "ปิด" }).click();
  await page.clock.runFor(1000);
  await expect(settings(page)).toHaveCount(0);
}

test("opening a year asks for the format, and closing a player returns to the choice", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar");
  await page.getByRole("button", { name: "สรุปทั้งปี" }).click();
  await page.getByRole("dialog", { name: "สรุปทั้งปี" }).getByRole("button", { name: "2026" }).click();
  await expect(chooser(page)).toBeVisible();
  await expect(story(page)).toHaveCount(0);

  await choose(page, "เส้นทางทั้งปี");
  await expect(lines(page)).toBeVisible();
  await page.reload();
  await expect(lines(page)).toBeVisible();
  await page.goBack();
  await choose(page, "สตอรี่");
  await expect(story(page)).toBeVisible();
  await page.getByTestId("wrap-close").click();
  await expect(chooser(page)).toBeVisible();
  await page.getByTestId("wrap-close").click();
  await expect(page).toHaveURL(/\/calendar$/);
});

test("each format keeps its own settings across a reload, and the sheet offers no format", async ({ page }) => {
  await mock(page);
  await page.goto("/wrap/2026");
  await choose(page, "สตอรี่");
  await page.getByTestId("wrap-settings").click();
  await expect(settings(page).getByRole("radiogroup", { name: "รูปแบบ", exact: true })).toHaveCount(0);
  await checkbox(page, "เส้นทางวิ่ง").uncheck();
  await settings(page).getByRole("radio", { name: "Glass", exact: true }).click();
  // Back with the sheet open: the next player starts without it.
  await page.goBack();
  await choose(page, "เส้นทางทั้งปี");
  await expect(lines(page)).toBeVisible();
  await expect(settings(page)).toHaveCount(0);

  await page.getByTestId("wrap-settings").click();
  await expect(settings(page).getByRole("radiogroup", { name: "สไตล์ภาพ" })).toHaveCount(0);
  await expect(checkbox(page, "เส้นทางวิ่ง")).toHaveCount(0);
  await lengthInput(page).fill("20");
  await taglineInput(page).fill("วิ่ง *รอบปี* ของฉัน");
  await settings(page).getByRole("button", { name: "ปิด" }).click();
  await expect(settings(page)).toHaveCount(0);
  await expect(page.getByTestId("wrap-settings")).toBeFocused();

  await page.reload();
  await page.getByTestId("wrap-settings").click();
  await expect(lengthInput(page)).toHaveValue("20");
  await expect(taglineInput(page)).toHaveValue("วิ่ง *รอบปี* ของฉัน");
  await page.goto("/wrap/2026?format=story");
  await page.getByTestId("wrap-settings").click();
  await expect(settings(page).getByRole("radio", { name: "Glass", exact: true })).toBeChecked();
  await expect(checkbox(page, "เส้นทางวิ่ง")).not.toBeChecked();
});

test("a year with no Route Shape plays the story without asking, even on a Year Lines link", async ({ page }) => {
  await mock(page, NO_ROUTES);
  for (const path of ["/wrap/2026", "/wrap/2026?format=lines"]) {
    await page.goto(path);
    await expect(story(page)).toBeVisible();
    await expect(chooser(page)).toHaveCount(0);
    await expect(lines(page)).toHaveCount(0);
  }
});

test("plays once, rests at the end, replays on a tap and holds while pressed", async ({ page }) => {
  await mock(page);
  await openPaused(page);
  const canvas = page.getByTestId("year-lines-canvas");
  await expect(canvas).toHaveAttribute("aria-label", /2026/);
  await expect(canvas).toHaveAttribute("aria-label", /36/);

  // The default length is 12 s.
  await expect(lines(page)).toHaveAttribute("data-state", "playing");
  await page.clock.runFor(11_000);
  await expect(lines(page)).toHaveAttribute("data-state", "playing");
  await page.clock.runFor(2000);
  await expect(lines(page)).toHaveAttribute("data-state", "ended");

  await zone(page).click();
  await expect(lines(page)).toHaveAttribute("data-state", "playing");

  const box = (await zone(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(lines(page)).toHaveAttribute("data-state", "paused");
  await page.clock.runFor(20_000);
  await expect(lines(page)).toHaveAttribute("data-state", "paused");
  await page.mouse.up();
  await expect(lines(page)).toHaveAttribute("data-state", "playing");
  await page.clock.runFor(13_000);
  await expect(lines(page)).toHaveAttribute("data-state", "ended");
});

test("changing the length replays from the start; turning the glow off does not", async ({ page }) => {
  await mock(page);
  await openPaused(page);
  await page.clock.runFor(8000);
  await openSettings(page);
  await checkbox(page, "เส้นเรืองแสง").uncheck();
  await closeSettings(page);
  // 8 s had played, so what is left of the 12 s ends well before a restart would.
  await page.clock.runFor(5000);
  await expect(lines(page)).toHaveAttribute("data-state", "ended");

  await openSettings(page);
  await lengthInput(page).fill("20");
  await closeSettings(page);
  await expect(lines(page)).toHaveAttribute("data-state", "playing");
  await page.clock.runFor(17_000);
  await expect(lines(page)).toHaveAttribute("data-state", "playing");
  await page.clock.runFor(4000);
  await expect(lines(page)).toHaveAttribute("data-state", "ended");
});

test("the Year Lines Color Theme is stored apart from the story's", async ({ page }) => {
  await mock(page);
  await page.goto("/wrap/2026?format=lines");
  await expect(lines(page)).toBeVisible();
  const storyTheme = (await stored(page)).themeId;
  await page.getByTestId("wrap-settings").click();
  await expect(themeRadio(page, "Sand")).toBeChecked();
  await themeRadio(page, "Nord").click();
  await expect(themeRadio(page, "Nord")).toBeChecked();
  await expect.poll(async () => (await stored(page)).lines.themeId).toBe("nord");
  expect((await stored(page)).themeId).toBe(storyTheme);
});

test("the image button saves the final picture as a 1080x1920 PNG", async ({ page }) => {
  await mock(page);
  await page.addInitScript(() => { navigator.canShare = () => false; });
  await page.goto("/wrap/2026?format=lines");
  await expect(lines(page)).toBeVisible();
  const pending = page.waitForEvent("download");
  await page.getByTestId("wrap-share").click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("year-lines-2026.png");
  const png = await readFile((await download.path())!);
  expect(png.subarray(1, 4).toString()).toBe("PNG");
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1080, 1920]);
});

test("the video button saves an MP4 as long as the chosen length", async ({ page }) => {
  test.setTimeout(180_000);
  await mock(page);
  await preset(page, { lines: { seconds: 8 } });
  await page.goto("/wrap/2026?format=lines");
  await expect(lines(page)).toBeVisible();
  const pending = page.waitForEvent("download", { timeout: 160_000 });
  await page.getByTestId("wrap-video").click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("year-lines-2026.mp4");
  const input = new Input({ source: new BufferSource(await readFile((await download.path())!)), formats: ALL_FORMATS });
  try {
    expect(Math.abs((await input.computeDuration()) - 8)).toBeLessThanOrEqual(0.1);
  } finally {
    input.dispose();
  }
});

test("without WebCodecs the reason is shown and the PNG still saves", async ({ page }) => {
  await mock(page);
  await page.addInitScript(() => {
    delete (window as { VideoEncoder?: unknown }).VideoEncoder;
    navigator.canShare = () => false;
  });
  await page.goto("/wrap/2026?format=lines");
  await expect(lines(page)).toBeVisible();
  await expect(page.getByTestId("wrap-video-unsupported")).toContainText("สร้างวิดีโอไม่ได้");
  await expect(page.getByTestId("wrap-video")).toHaveCount(0);
  const pending = page.waitForEvent("download");
  await page.getByTestId("wrap-share").click();
  expect((await pending).suggestedFilename()).toBe("year-lines-2026.png");
});

test("under reduced motion the final picture shows at once", async ({ page }) => {
  await mock(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  // The clock never moves, so nothing can have played.
  await openPaused(page);
  await expect(lines(page)).toHaveAttribute("data-state", "ended");
  await expect(zone(page)).toHaveCount(0);
});
