import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { frameOf, serveTiles } from "./map-tiles";
import { saveAsPng } from "./share-save";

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
  await page.clock.setFixedTime(now);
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

const card = (page: Page) => page.locator(".share-live");
const position = (page: Page) => page.getByTestId("wrap-position");
const tool = (page: Page, name: string) => page.getByRole("tablist", { name: "เครื่องมือ" }).getByRole("tab", { name });
const next = (page: Page) => page.getByRole("button", { name: "สไลด์ถัดไป" });

test("the Calendar offers only years with runs; opening one steps through its slides and saves a PNG", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar");
  await page.getByRole("button", { name: "สรุปทั้งปี" }).click();
  const picker = page.getByRole("dialog", { name: "สรุปทั้งปี" });
  await expect(picker.getByRole("button", { name: /^\d{4}$/ })).toHaveText(["2026", "2025", "2024"]);
  await picker.getByRole("button", { name: "2026" }).click();
  await expect(page).toHaveURL(/\/wrap\/2026$/);

  // Cover: the year's distance (10 + 21.1 + 5 km), labelled as up to today.
  await expect(page.getByRole("img", { name: /ภาพตัวอย่างสไลด์/ })).toBeVisible();
  await expect(card(page)).toContainText("36.1");
  await expect(card(page)).toContainText("ถึงวันนี้");
  await expect(position(page)).toHaveText("ระยะรวมทั้งปี · 1/6");

  await next(page).click();
  await expect(position(page)).toHaveText("ภาพรวมของปี · 2/6");
  await expect(card(page)).toContainText("3");
  await expect(card(page)).toContainText("วันที่วิ่ง");
  await expect(card(page)).not.toContainText("เทียบปี");

  const download = await saveAsPng(page);
  expect(download.suggestedFilename()).toBe("year-wrap-2026-totals.png");

  await page.reload();
  await expect(page).toHaveURL(/\/wrap\/2026$/);
  await expect(card(page)).toContainText("36.1");
});

test("a hidden slide leaves the set; the cover and the summary cannot be hidden; the routes slide starts off", async ({ page }) => {
  await mock(page);
  await page.goto("/wrap/2026");
  await expect(position(page)).toHaveText("ระยะรวมทั้งปี · 1/6");

  await tool(page, "สไลด์").click();
  await expect(page.getByLabel("ระยะรายเดือน")).toBeChecked();
  await expect(page.getByLabel("ระยะรวมทั้งปี")).toHaveCount(0);
  await expect(page.getByLabel("สรุปทั้งปี")).toHaveCount(0);
  await expect(page.getByLabel("เส้นทางวิ่ง")).not.toBeChecked();
  await page.getByLabel("ระยะรายเดือน").uncheck();
  await expect(position(page)).toHaveText("ระยะรวมทั้งปี · 1/5");

  await next(page).click();
  await next(page).click();
  await expect(position(page)).toHaveText("รันที่ไกลที่สุด · 3/5");
  await expect(card(page)).toContainText("21.1");

  await page.getByLabel("ระยะรายเดือน").check();
  await expect(position(page)).toContainText("/6");
});

const SHOE_RUNS = [
  run("2026-01-10", 10000, 3000, { shoes: [{ id: SHOE_A, distanceMeters: 9000 }] }),
  run("2026-02-14", 21100, 6330, { shoes: [{ id: SHOE_B, distanceMeters: 12500 }, { id: SHOE_A, distanceMeters: 8600 }] }),
  run("2026-02-20", 5000, 1500, { shoes: [{ id: SHOE_B, distanceMeters: 6000 }] }),
];
const positionAt = (page: Page, title: string) => page.getByTestId("wrap-position").filter({ hasText: title });

test("the shoe slide names the shoe with the most distance that year, a Retired Shoe included", async ({ page }) => {
  await mock(page, SHOE_RUNS);
  await page.goto("/wrap/2026");
  for (let i = 0; i < 5; i++) { if (await positionAt(page, "รองเท้าแห่งปี").count()) break; await next(page).click(); }
  await expect(positionAt(page, "รองเท้าแห่งปี")).toBeVisible();
  // The split run counts by each pair's own distance: Old Saucony (retired) 12.5 + 6.0 = 18.5 km against Nike Pegasus 9.0 + 8.6 = 17.6 km.
  await expect(card(page)).toContainText("Old Saucony");
  await expect(card(page)).toContainText("18.5");
});

test("a year with no Shoe Usage has no shoe slide", async ({ page }) => {
  await mock(page);
  await page.goto("/wrap/2026");
  await tool(page, "สไลด์").click();
  await expect(position(page)).toHaveText("ระยะรวมทั้งปี · 1/6");
  await expect(page.getByLabel("รองเท้าแห่งปี")).toBeChecked();
  for (let i = 0; i < 5; i++) await next(page).click();
  await expect(position(page)).not.toContainText("รองเท้าแห่งปี");
});

test("the routes slide is off by default and appears after turning it on, in the Summary Card's layouts", async ({ page }) => {
  await mock(page, RUNS.map((r, i) => i >= 2 ? { ...r, drawable: true } : r));
  await page.goto("/wrap/2026");
  await expect(position(page)).toHaveText("ระยะรวมทั้งปี · 1/6");
  await tool(page, "สไลด์").click();
  await expect(page.getByRole("radiogroup", { name: "รูปแบบเส้นทาง" })).toHaveCount(0);
  await page.getByLabel("เส้นทางวิ่ง").check();
  await expect(position(page)).toHaveText("ระยะรวมทั้งปี · 1/7");
  await expect(page.getByRole("radio", { name: "แยกทีละรัน" })).toBeChecked();
  await page.getByRole("radio", { name: "ซ้อนบนแผนที่เดียว" }).click();
  for (let i = 0; i < 5; i++) await next(page).click();
  await expect(position(page)).toHaveText("เส้นทางวิ่ง · 6/7");

  await page.getByLabel("เส้นทางวิ่ง").uncheck();
  await expect(position(page)).toContainText("/6");
});

test("the routes slide is skipped when no run of the year can be drawn", async ({ page }) => {
  await mock(page);
  await page.goto("/wrap/2026");
  await tool(page, "สไลด์").click();
  await page.getByLabel("เส้นทางวิ่ง").check();
  await expect(position(page)).toHaveText("ระยะรวมทั้งปี · 1/6");
});

type Shared = { shared: string[][]; reject: boolean };
const saveSheet = async (page: Page) => {
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  return page.getByRole("dialog", { name: "บันทึก" });
};

test("share all hands every visible slide to one Web Share call, and reports success only when it resolves", async ({ page }) => {
  test.setTimeout(120_000);
  await mock(page);
  await page.addInitScript(() => {
    const state = window as unknown as Shared;
    state.shared = [];
    state.reject = true;
    navigator.canShare = (data?: ShareData) => (data?.files ?? []).every(file => file.type === "image/png");
    navigator.share = async (data?: ShareData) => {
      if (state.reject) throw new DOMException("denied", "NotAllowedError");
      state.shared.push((data?.files ?? []).map(file => file.name));
    };
  });
  await page.goto("/wrap/2026");
  await tool(page, "สไลด์").click();
  await page.getByLabel("ระยะรายเดือน").uncheck();
  await expect(position(page)).toHaveText("ระยะรวมทั้งปี · 1/5");
  await expect(page.getByRole("img", { name: /ภาพตัวอย่างสไลด์/ })).toBeVisible();

  await (await saveSheet(page)).getByRole("button", { name: "แชร์ทั้งชุด" }).click();
  await expect(page.getByText("สร้างภาพเสร็จแล้ว กดแชร์ทั้งชุดอีกครั้งเพื่อส่ง")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText("แชร์ทั้งชุดแล้ว")).toHaveCount(0);

  await page.evaluate(() => { (window as unknown as Shared).reject = false; });
  await (await saveSheet(page)).getByRole("button", { name: "แชร์ทั้งชุด" }).click();
  await expect(page.getByText("แชร์ทั้งชุดแล้ว")).toBeVisible({ timeout: 90_000 });
  // One call, five slides in order, the hidden monthly slide absent.
  expect(await page.evaluate(() => (window as unknown as Shared).shared)).toEqual([[
    "year-wrap-2026-cover.png", "year-wrap-2026-totals.png", "year-wrap-2026-longest.png", "year-wrap-2026-consistency.png", "year-wrap-2026-summary.png",
  ]]);
});

test("without multi-file Web Share the slides download one by one", async ({ page }) => {
  test.setTimeout(120_000);
  await mock(page);
  await page.addInitScript(() => { navigator.canShare = () => false; });
  await page.goto("/wrap/2026");
  await tool(page, "สไลด์").click();
  await page.getByLabel("ระยะรายเดือน").uncheck();
  await expect(page.getByRole("img", { name: /ภาพตัวอย่างสไลด์/ })).toBeVisible();

  const names: string[] = [];
  page.on("download", download => names.push(download.suggestedFilename()));
  await (await saveSheet(page)).getByRole("button", { name: "บันทึกภาพทั้งชุด" }).click();
  await expect(page.getByText(/ส่ง PNG 5 ภาพให้เบราว์เซอร์แล้ว/)).toBeVisible({ timeout: 90_000 });
  expect(names).toEqual(["year-wrap-2026-cover.png", "year-wrap-2026-totals.png", "year-wrap-2026-longest.png", "year-wrap-2026-consistency.png", "year-wrap-2026-summary.png"]);
});

test("Replay is on while motion is allowed and off under reduced motion", async ({ page }) => {
  await mock(page);
  await page.goto("/wrap/2026");
  const replay = page.getByRole("button", { name: "Replay" });
  await expect(replay).toBeEnabled();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await expect(page.getByRole("img", { name: /ภาพตัวอย่างสไลด์/ })).toBeVisible();
  await expect(replay).toBeDisabled();
});

/** Length in seconds of an MP4, from its movie header. */
const mp4Seconds = (bytes: Buffer) => {
  const at = bytes.indexOf("mvhd");
  const version = bytes[at + 4]!;
  const base = at + 4 + 4 + (version === 1 ? 16 : 8);
  return bytes.readUInt32BE(base) === 0 ? 0 : (version === 1 ? Number(bytes.readBigUInt64BE(base + 4)) : bytes.readUInt32BE(base + 4)) / bytes.readUInt32BE(base);
};

test("the video holds every visible slide, about 3 s each, and hidden slides are not in it", async ({ page }) => {
  test.setTimeout(240_000);
  await mock(page);
  await page.addInitScript(() => localStorage.setItem("runner-garage.year-wrap-options.v1", JSON.stringify({ size: "square", show: { monthly: false, longest: false, consistency: false } })));
  await page.goto("/wrap/2026");
  test.skip(!(await page.evaluate(() => typeof VideoEncoder !== "undefined")), "WebCodecs is not available in this browser");
  await expect(position(page)).toHaveText("ระยะรวมทั้งปี · 1/3");
  await expect(page.getByRole("img", { name: /ภาพตัวอย่างสไลด์/ })).toBeVisible();

  const sheet = await saveSheet(page);
  const item = sheet.getByRole("button", { name: "บันทึกวิดีโอ", exact: true });
  await expect(item).toBeEnabled({ timeout: 15_000 });
  const pending = page.waitForEvent("download", { timeout: 200_000 });
  await item.click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("year-wrap-2026.mp4");
  const seconds = mp4Seconds(await readFile((await download.path())!));
  expect(seconds).toBeGreaterThan(8.5);
  expect(seconds).toBeLessThan(9.5);
});

test("the save sheet offers แชร์วิดีโอ for the whole set only when the browser can share an MP4", async ({ page }) => {
  test.setTimeout(240_000);
  await mock(page);
  await page.addInitScript(() => {
    localStorage.setItem("runner-garage.year-wrap-options.v1", JSON.stringify({ size: "square", show: { monthly: false, longest: false, consistency: false } }));
    const state = window as unknown as Shared;
    state.shared = [];
    navigator.canShare = (data?: ShareData) => (data?.files ?? []).every(file => file.type === "video/mp4");
    navigator.share = async (data?: ShareData) => { state.shared.push((data?.files ?? []).map(file => file.name)); };
  });
  await page.goto("/wrap/2026");
  test.skip(!(await page.evaluate(() => typeof VideoEncoder !== "undefined")), "WebCodecs is not available in this browser");
  await expect(page.getByRole("img", { name: /ภาพตัวอย่างสไลด์/ })).toBeVisible();
  const sheet = await saveSheet(page);
  await expect(sheet.getByRole("button", { name: "แชร์", exact: true })).toHaveCount(0);
  const share = sheet.getByRole("button", { name: "แชร์วิดีโอ", exact: true });
  await expect(share).toBeEnabled({ timeout: 15_000 });
  await share.click();
  await expect(page.getByText("แชร์วิดีโอแล้ว")).toBeVisible({ timeout: 200_000 });
  expect(await page.evaluate(() => (window as unknown as Shared).shared)).toEqual([["year-wrap-2026.mp4"]]);
});

test("a finished year shows the change against the previous year; the current year never asks for it", async ({ page }) => {
  const calls = await mock(page);
  await page.goto("/wrap/2026");
  await expect(card(page)).toContainText("36.1");
  expect(calls).toEqual(["2026-01-01"]);

  await page.goto("/wrap/2025");
  await next(page).click();
  await expect(card(page)).toContainText("+100%");
  await expect(card(page)).toContainText("เทียบปี 2024");
  await expect(card(page)).not.toContainText("ถึงวันนี้");
});

test("a year without runs says so and cannot be saved", async ({ page }) => {
  await mock(page);
  await page.goto("/wrap/2023");
  await expect(page.getByRole("status").filter({ hasText: "ไม่มีการวิ่งในปี 2023" })).toBeVisible();
  await expect(page.getByRole("button", { name: "บันทึก", exact: true })).toBeDisabled();
});

for (const [day, shown, year] of [["2026-12-01", true, "2026"], ["2027-01-31", true, "2026"], ["2026-11-30", false, ""], ["2027-02-01", false, ""]] as const) {
  test(`Home shortcut on ${day} is ${shown ? "shown" : "hidden"}`, async ({ page }) => {
    await mock(page, RUNS, new Date(`${day}T10:00:00`));
    await page.goto("/");
    const link = page.getByRole("link", { name: /Year Wrap/ });
    if (!shown) {
      await expect(page.getByTestId("dash-ai")).toBeVisible();
      await expect(link).toHaveCount(0);
      return;
    }
    await expect(link).toContainText(year);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/wrap/${year}$`));
  });
}

test("the Home shortcut is hidden when that year has no runs", async ({ page }) => {
  await mock(page, [run("2025-03-01", 20000, 6000)]);
  await page.goto("/");
  await expect(page.getByTestId("dash-ai")).toBeVisible();
  await expect(page.getByRole("link", { name: /Year Wrap/ })).toHaveCount(0);
});

/** 30 drawable runs in 2026 with the routes slide on, story size, opened on that slide. */
async function openRoutesSlide(page: Page) {
  const runs = Array.from({ length: 30 }, (_, i) => run(`2026-01-${String(1 + i).padStart(2, "0")}`, 5000 + i * 700, 1800 + i * 60, { drawable: true, frame: frameOf(i) }));
  await mock(page, runs);
  const tiles = await readFile(new URL("./fixtures/map-fixture.pmtiles", import.meta.url));
  await page.route("**/map/tiles.pmtiles", route => serveTiles(route, tiles));
  await page.addInitScript(() => localStorage.setItem("runner-garage.year-wrap-options.v1", JSON.stringify({ size: "story", show: { routes: true } })));
  await page.goto("/wrap/2026");
  await expect(position(page)).toHaveText("ระยะรวมทั้งปี · 1/7");
  for (let i = 0; i < 5; i++) await next(page).click();
  await expect(position(page)).toHaveText("เส้นทางวิ่ง · 6/7");
  return card(page).locator("[data-summary-route]");
}

test("the routes slide fills the grid for the image size and re-picks when the size changes", async ({ page }) => {
  test.setTimeout(120_000);
  const maps = await openRoutesSlide(page);
  await expect(maps).toHaveCount(24, { timeout: 60_000 });

  await tool(page, "ขนาด").click();
  await page.getByRole("radio", { name: /^1:1/ }).click();
  await expect(maps).toHaveCount(16, { timeout: 60_000 });

  await tool(page, "สไลด์").click();
  await page.getByLabel("เส้นทางวิ่ง").uncheck();
  await expect(position(page)).toContainText("/6");
});

test("with 30 drawable runs on story size the routes slide saves its PNG once the 24 maps have loaded", async ({ page }) => {
  test.setTimeout(120_000);
  const maps = await openRoutesSlide(page);
  await expect(maps).toHaveCount(24, { timeout: 60_000 });
  const download = await saveAsPng(page);
  expect(download.suggestedFilename()).toBe("year-wrap-2026-routes.png");
});
