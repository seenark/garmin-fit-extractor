import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./cls";
import { mockTiles } from "./map-tiles";

// A software renderer draws this page in CI, so the picture is kept small and the course short.
test.use({ viewport: { width: 360, height: 560 }, deviceScaleFactor: 1 });
test.describe.configure({ timeout: 360_000 });
const DRAWN = { timeout: 180_000 };

const RUN = "00000000-0000-4000-8000-000000000021";
const START = Date.UTC(2026, 11, 19, 21, 15, 0) / 1000;

/** An invented kilometre from the arch along the beach road, and back through the arch. One sample a second. */
function track(start = START) {
  const lon0 = 100.9086402, lat0 = 13.2923028, east = 111195 * Math.cos((lat0 * Math.PI) / 180);
  const columns = { time: [] as number[], lon: [] as number[], lat: [] as number[], distance: [] as number[] };
  const legs = [[0, 500], [500, -60], [-60, 6]] as const;
  let covered = 0, second = 0;
  for (const [from, to] of legs) {
    const length = Math.abs(to - from), way = Math.sign(to - from);
    for (let done = 0; done < length; done += 3, covered += 3) {
      const along = from + way * done, side = way < 0 ? 5 : 0;
      columns.time.push(start + second++);
      columns.lon.push(lon0 + (along * 0.626 + side * 0.78) / east);
      columns.lat.push(lat0 - (along * 0.78 - side * 0.626) / 111195);
      columns.distance.push(covered);
    }
  }
  return columns;
}

const race = (raceReplay: boolean) => ({ raceName: null, event: null, distanceId: null, entryId: null, link: null, suggestions: [], question: null, raceReplay });

async function mock(page: Page, options?: Parameters<typeof mockReplay>[1]) {
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/garmin/**", (route) => route.fulfill({ json: { status: "none", keyExpiresOn: null, daysLeft: null, lastSuccessSyncAt: null, job: null, nextIncrementalAt: null } }));
  return mockReplay(page, options);
}

async function mockReplay(page: Page, { best = false, status = "available" } = {}) {
  const columns = track(), elapsedSeconds = columns.time.length - 1;
  await page.route(`**/api/v2/runs/${RUN}/race-replay`, (route) => route.fulfill({ json: status === "available" ? {
    status, scene: "bangsaen21-2026", tilesUrl: "/map/tiles.pmtiles", elapsedSeconds, track: columns,
    best: best ? { elapsedSeconds: 340, seconds: [0, 340], distance: [0, 1050] } : null,
  } : { status } }));
  // A tenth of the scenery: every frame is drawn by the CPU here.
  for (const file of ["trees", "buildings"]) await page.route(`**/bangsaen21-2026/${file}.json`, async (route) => {
    const rows = await (await route.fetch()).json() as unknown[];
    await route.fulfill({ json: rows.filter((_, i) => i % 10 === 0) });
  });
  return mockTiles(page);
}

const stage = (page: Page) => page.getByTestId("replay-stage");
/** Reduced motion opens the replay paused, so nothing redraws while the test works. */
async function openPaused(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/extractions/${RUN}/replay?order=desc`);
  await expect(stage(page)).toHaveAttribute("data-state", "paused", DRAWN);
}

test("the run page offers the replay only to a run that has one", async ({ page }) => {
  await mock(page);
  let offered = true;
  await page.route(`**/api/v2/runs/${RUN}`, (route) => route.fulfill({ json: {
    id: RUN, revisionId: "r1", startTime: "2026-12-19T21:15:00Z", localDate: "2026-12-20", runType: "Race", runTypeId: "race", runTypeSource: "user", sourceUnavailable: false,
    summary: { distanceMeters: 21_100, timerTimeSeconds: 9_000 }, view: null, shoeUsages: [], fidelityWarnings: [], routeShape: null,
    processing: { status: "ready", historyStatus: "ready" }, raceName: null, hrZones: null,
  } }));
  await page.route(`**/api/v2/runs/${RUN}/race`, (route) => route.fulfill({ json: race(offered) }));
  const link = page.getByRole("link", { name: "ย้อนเส้นทางงานวิ่ง 3 มิติ" });
  await page.goto(`/extractions/${RUN}?order=desc`);
  await expect(link).toHaveAttribute("href", `/extractions/${RUN}/replay?order=desc`);

  offered = false;
  await page.reload();
  await expect(page.getByTestId("run-race")).toContainText("ยังไม่ได้เลือกงานวิ่ง");
  await expect(link).toHaveCount(0);
});

test("plays the race, takes another camera and length at the same place, and dresses the runner", async ({ page }) => {
  await mock(page, { best: true });
  await page.addInitScript(() => {
    const draw = WebGL2RenderingContext.prototype, real = draw.renderbufferStorage, asked: number[] = [];
    Object.assign(window, { asked });
    draw.renderbufferStorage = function (...of) { asked.push(of[2]); real.apply(this, of); };
  });
  const outside: string[] = [];
  page.on("request", (request) => { if (/mapterhorn|jsdelivr|unpkg|openstreetmap|amazonaws|storage\.googleapis/.test(request.url())) outside.push(request.url()); });
  await openPaused(page);
  await expect(page.getByRole("img", { name: /^ย้อนเส้นทางงานวิ่ง Bangsaen21 2026/ })).toBeVisible();

  const time = page.getByRole("slider", { name: "เลื่อนเวลา" });
  await time.fill("30");
  await expect(time).toHaveAttribute("aria-valuetext", "0:30 จาก 1:00", DRAWN);
  await page.getByRole("radio", { name: "ตามหลัง" }).click();
  await expect(page.getByRole("radio", { name: "ตามหลัง" })).toHaveAttribute("aria-checked", "true");

  await page.getByRole("button", { name: "ตัวเลือก" }).click();
  const options = page.getByTestId("replay-options");
  await options.getByRole("radio", { name: "PB 5:40" }).click();
  await options.getByRole("radio", { name: "120 วิ" }).click();
  await options.getByText("ข้อมูลในภาพมาจากไหน").click();
  await expect(options.getByText("ไม่ได้จัดทำโดยผู้จัดงาน Bangsaen21 และไม่ได้เกี่ยวข้องกัน")).toBeVisible();
  await options.getByRole("button", { name: "เสร็จ" }).click();
  await expect(time).toHaveAttribute("aria-valuetext", /^(0:5\d|1:0\d) จาก 2:00$/, DRAWN);

  await page.getByRole("button", { name: "ชุดนักวิ่ง" }).click();
  await page.getByTestId("runner-look-sheet").getByRole("radio", { name: "การ์ตูน" }).click();
  // iOS closes a page that holds too much. A canvas given its size in every frame takes new memory in every frame.
  expect(await page.getByRole("img", { name: /^ตัวอย่างนักวิ่ง/ }).evaluate(async (canvas) => {
    const { get, set } = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "width")!;
    let sized = 0;
    Object.defineProperty(canvas, "width", { get, set(value) { sized++; set!.call(this, value); } });
    for (let frame = 0; frame < 5; frame++) await new Promise(requestAnimationFrame);
    return sized;
  })).toBe(0);
  await page.getByTestId("runner-look-sheet").getByRole("button", { name: "เสร็จ" }).click();
  await expect(stage(page)).toHaveAttribute("data-state", "paused");
  expect(outside).toEqual([]);
  // The land is drawn on pictures of this width, and MapLibre keeps many: twice as wide is four times the memory.
  const wide = await page.evaluate(() => (window as unknown as { asked: number[] }).asked.filter((width) => width >= 1024));
  expect(Math.max(...wide)).toBe(1024);
  expect(wide.length).toBeLessThanOrEqual(16);

  // Kept for the next visit.
  expect(await page.evaluate(() => Object.values(localStorage).join())).toMatch(/"rival":"best".*"seconds":120|"seconds":120.*"rival":"best"/);
});

test("starts by itself, and a video being made can be cancelled", async ({ page }) => {
  await mock(page);
  await page.goto(`/extractions/${RUN}/replay?order=desc`);
  await expect(stage(page)).toHaveAttribute("data-state", "playing", DRAWN);

  await page.getByRole("button", { name: "วิดีโอ", exact: true }).click();
  await expect(stage(page)).toHaveAttribute("data-state", "paused");
  await page.getByTestId("replay-video").getByRole("button", { name: "ดาวน์โหลดวิดีโอ" }).click();
  await expect(page.getByTestId("replay-rendering")).toContainText("กำลังสร้างวิดีโอ", DRAWN);
  await page.getByTestId("replay-rendering").getByRole("button", { name: "ยกเลิก" }).click();
  await expect(stage(page)).toHaveAttribute("data-state", "paused", DRAWN);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("tiles that do not load say so, and trying again works", async ({ page }) => {
  const tiles = await mock(page);
  tiles.failing = true;
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/extractions/${RUN}/replay?order=desc`);
  await expect(page.getByRole("alert")).toContainText("โหลดฉากไม่สำเร็จ", DRAWN);
  tiles.failing = false;
  await page.getByRole("button", { name: "ลองอีกครั้ง" }).click();
  await expect(stage(page)).toHaveAttribute("data-state", "paused", DRAWN);
});

test("a run without a scene has an explanation and a way back", async ({ page }) => {
  await mock(page, { status: "unavailable" });
  await page.goto(`/extractions/${RUN}/replay?order=desc`);
  await expect(page.getByTestId("race-replay-unavailable")).toContainText("รันนี้ยังไม่มีฉากให้ย้อนดู");
  await expect(page.getByRole("button", { name: "ปิด" })).toBeVisible();
});

test("opens from the race in the Medal Cabinet, and closing while the scene loads returns there without an error", async ({ page }) => {
  await signIn(page, `race-replay-${Date.now().toString(36)}`);
  const event = await (await page.request.post("/api/v2/race-events", { data: { name: "งานที่มีฉาก", firstDate: "2026-12-20", lastDate: "2026-12-20", province: "TH-20", distances: [{ meters: 21_100 }] } })).json();
  const entry = await (await page.request.post("/api/v2/race-entries", { data: { eventId: event.id, distanceId: event.distances[0].id } })).json();
  await mockReplay(page);
  // The server says so once a run of the race is linked; `race_replay_http` covers that.
  await page.route("**/api/v2/race-entries", async (route) => {
    const response = await route.fetch(), body = await response.json();
    await route.fulfill({ response, json: { ...body, entries: body.entries.map((mine: object) => ({ ...mine, activityId: RUN, raceReplay: true })) } });
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto(`/cabinet/entries/${entry.id}`);
  await page.getByRole("link", { name: "ย้อนเส้นทางงานวิ่ง 3 มิติ" }).click();
  await expect(stage(page).locator("canvas.maplibregl-canvas")).toBeAttached(DRAWN);
  await page.getByRole("button", { name: "ปิด" }).click();
  await expect(page).toHaveURL(new RegExp(`/cabinet/entries/${entry.id}$`), DRAWN);
  // A wait left behind would go on failing.
  await page.waitForTimeout(500);
  expect(errors).toEqual([]);
});
