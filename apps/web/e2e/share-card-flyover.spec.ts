import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { ALL_FORMATS, BufferSource, Input } from "mediabunny";
import type { RunDetail } from "../src/lib/runs-types";
import type { MapFrame } from "../src/lib/share-card/map-context";
import { COLOR_THEMES } from "../src/lib/share-card/themes";
import { mockTiles } from "./map-tiles";
import { saveAsPng } from "./share-save";

test.use({ viewport: { width: 390, height: 844 } });
/** A first paint of the map takes a while on CI, which has no GPU. */
const MAP_WAIT = { timeout: 60_000 };
test.describe.configure({ timeout: 180_000 });

const OPTIONS_KEY = "runner-garage.share-options.v2";
/** A dark theme, so that every colour of the map stands apart from the plain background. */
const THEME = "github-dark";
const id = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const run: RunDetail = {
  id, startTime: "2026-12-01T23:30:00Z", endTime: null, sourceUnavailable: false, revisionId: "revision-one",
  summary: { distanceMeters: 10240, timerTimeSeconds: 3735, elapsedTimeSeconds: 3800, movingTimeSeconds: null, averageSpeedMps: 2.74, averagePaceSecondsPerKm: 365, averageHeartRateBpm: 148, averagePowerWatts: null, averageCadenceStepsPerMinute: 172 },
  processing: { status: "processing", stale: false, updateFailed: false, errorCode: null },
  localDate: "2026-12-02", matchedWorkout: { title: "Training Run", kind: "Run" },
  routeShape: { points: [[0, .25], [.5, 0], [1, .5], [.8, .75]] },
  view: { laps: [], timerEvents: [], series: { gapSeconds: 5, originalCount: 0, lines: [] }, deviceReportedThresholds: [], warnings: [] },
};
// Inside the PMTiles fixture's bbox (Bangkok).
const BANGKOK: MapFrame = { north: 13.7345, south: 13.7315, west: 100.54154, east: 100.54463 };
const AT_SEA: MapFrame = { north: 10.51, south: 10.49, west: 100.99, east: 101.01 };

/** Opens the share screen with `options` stored before the app first runs. */
async function open(page: Page, { options = {}, frame = BANGKOK, gps = true }: { options?: object; frame?: MapFrame; gps?: boolean } = {}) {
  const asked = { frames: 0 };
  const tiles = await mockTiles(page);
  await page.addInitScript(([key, value]) => { if (!localStorage.getItem(key!)) localStorage.setItem(key!, value!); }, [OPTIONS_KEY, JSON.stringify({ style: "trail", theme: THEME, ...options })]);
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route(`**/api/v2/runs/${id}`, (route) => route.fulfill({ json: gps ? run : { ...run, routeShape: null } }));
  await page.route(`**/api/v2/runs/${id}/map-frame`, (route) => { asked.frames += 1; return route.fulfill({ json: { status: "available", frame, tilesUrl: "/map/tiles.pmtiles" } }); });
  await page.goto(`/extractions/${id}/share`);
  await expect(preview(page)).toBeVisible();
  return { tiles, asked };
}

const preview = (page: Page) => page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" });
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true }).click();
const saveSheet = (page: Page) => page.getByRole("dialog", { name: "บันทึก" });
const mapAlert = (page: Page) => page.getByRole("alert").filter({ hasText: "โหลดแผนที่ไม่สำเร็จ" });
const styleRadio = (page: Page, name: string) => page.getByRole("radiogroup", { name: "สไตล์ภาพ" }).getByRole("radio", { name, exact: true });
const designed = (page: Page) => page.getByRole("radiogroup", { name: "กลุ่มสไตล์" }).getByRole("radio", { name: "ดีไซน์" }).click();
const storedOptions = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>, OPTIONS_KEY);

async function pickFlyover(page: Page) {
  await tab(page, "สไตล์");
  await designed(page);
  await styleRadio(page, "Flyover").click();
  await expect(styleRadio(page, "Flyover")).toBeChecked(MAP_WAIT);
}

/** The picture on the screen as a data URL, at its full size. */
const onScreen = (page: Page) => preview(page).evaluate(async (image: HTMLImageElement) => {
  await image.decode();
  const canvas = Object.assign(document.createElement("canvas"), { width: image.naturalWidth, height: image.naturalHeight });
  canvas.getContext("2d")!.drawImage(image, 0, 0);
  return canvas.toDataURL();
});

/**
 * Waits for a map in the picture. The band looked at is above the words: a plain card has the theme's background there with a
 * thin route on it, while a map leaves little of that background and shows several colours.
 */
async function expectMap(page: Page) {
  await expect(preview(page)).toBeVisible(MAP_WAIT);
  await expect.poll(() => preview(page).evaluate(async (image: HTMLImageElement, background) => {
    await image.decode();
    const width = 108, height = Math.round(width * image.naturalHeight / image.naturalWidth);
    const context = Object.assign(document.createElement("canvas"), { width, height }).getContext("2d")!;
    context.drawImage(image, 0, 0, width, height);
    const data = context.getImageData(0, Math.round(height * .05), width, Math.round(height * .3)).data;
    const plain = [1, 3, 5].map((i) => parseInt(background.slice(i, i + 2), 16));
    const colours = new Map<string, number>();
    let other = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (plain.reduce((sum, value, channel) => sum + Math.abs(value - data[i + channel]!), 0) > 12) other += 1;
      const colour = `${data[i]! >> 3},${data[i + 1]! >> 3},${data[i + 2]! >> 3}`;
      colours.set(colour, (colours.get(colour) ?? 0) + 1);
    }
    const pixels = data.length / 4;
    return other > pixels / 2 && [...colours.values()].filter((count) => count > pixels * .005).length >= 3;
  }, COLOR_THEMES[THEME].background), MAP_WAIT).toBe(true);
}

/** The largest difference of one channel between two pictures, on a coarse grid. */
const apart = (page: Page, a: string, b: string) => page.evaluate(async (sources) => {
  const [x, y] = await Promise.all(sources.map(async (source) => {
    const image = new Image();
    image.src = source;
    await image.decode();
    const context = Object.assign(document.createElement("canvas"), { width: 27, height: 48 }).getContext("2d")!;
    context.drawImage(image, 0, 0, 27, 48);
    return context.getImageData(0, 0, 27, 48).data;
  }));
  return x!.reduce((worst, value, i) => Math.max(worst, Math.abs(value - y![i]!)), 0);
}, [a, b]);

/** Waits for a picture drawn after the one with `before` as its source. */
const redrawn = (page: Page, before: string | null) => expect.poll(async () => (await preview(page).getAttribute("src")) !== before, MAP_WAIT).toBe(true);

async function expectSaved(page: Page, size: [number, number]) {
  const png = await readFile((await (await saveAsPng(page)).path())!);
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual(size);
  const saved = `data:image/png;base64,${png.toString("base64")}`;
  expect(await apart(page, await onScreen(page), saved)).toBeLessThan(16);
  return saved;
}

test("Flyover shows the run on the map and saves that picture, also after a Replay and in the other sizes", async ({ page }) => {
  await open(page);
  await pickFlyover(page);
  await expectMap(page);
  const before = await expectSaved(page, [1080, 1920]);

  await page.getByRole("button", { name: "Replay", exact: true }).click();
  const playing = page.getByTestId("share-stage").locator("[data-playing]");
  await expect(playing).toBeVisible(MAP_WAIT);
  await expect(playing).toHaveCount(0, MAP_WAIT);
  // The card is drawn again over the map the Replay has moved: out and back by the Brand Mark's switch.
  await tab(page, "แสดง");
  for (let i = 0; i < 2; i += 1) {
    const shown = await preview(page).getAttribute("src");
    await page.getByRole("checkbox", { name: /Runner/ }).click();
    await redrawn(page, shown);
  }
  expect(await apart(page, before, await expectSaved(page, [1080, 1920]))).toBeLessThan(16);

  await tab(page, "ขนาด");
  for (const [name, height] of [[/4:5/, 1350], [/1:1/, 1080]] as const) {
    const shown = await preview(page).getAttribute("src");
    await page.getByRole("radiogroup", { name: "ขนาดภาพ" }).getByRole("radio", { name }).click();
    await redrawn(page, shown);
    await expectMap(page);
    await expectSaved(page, [1080, height]);
  }
});

test("Flyover's video lasts 8 seconds at the card's size", async ({ page }) => {
  test.setTimeout(300_000);
  // Route only, square: the cheapest frames to draw in software.
  await open(page, { options: { size: "square", flyoverDetail: "route" } });
  await pickFlyover(page);
  await expect(preview(page)).toBeVisible(MAP_WAIT);
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  const item = saveSheet(page).getByRole("button", { name: "บันทึกวิดีโอ" });
  await expect(item).toBeEnabled(MAP_WAIT);
  const pending = page.waitForEvent("download", { timeout: 280_000 });
  await item.click();
  const input = new Input({ source: new BufferSource(await readFile((await (await pending).path())!)), formats: ALL_FORMATS });
  try {
    expect(Math.abs((await input.computeDuration()) - 8)).toBeLessThanOrEqual(0.05);
    const track = (await input.getPrimaryVideoTrack())!;
    expect([track.codedWidth, track.codedHeight]).toEqual([1080, 1080]);
  } finally {
    input.dispose();
  }
});

test("editing the title keeps the map that is there", async ({ page }) => {
  const { tiles } = await open(page);
  await pickFlyover(page);
  await expectMap(page);
  const loaded = tiles.requests;
  const before = await preview(page).getAttribute("src");
  await tab(page, "ชื่อ");
  await page.getByRole("textbox", { name: "ชื่อกิจกรรม" }).fill("ซ้อมเช้า");
  await redrawn(page, before);
  await expectMap(page);
  expect(tiles.requests).toBe(loaded);
});

test("the style list asks for no map", async ({ page }) => {
  const { tiles, asked } = await open(page);
  await expect(styleRadio(page, "Flyover").locator("img")).toBeVisible();
  expect(tiles.requests).toBe(0);
  expect(asked.frames).toBe(0);
});

test("a run without GPS cannot pick Flyover, and a remembered Flyover stays remembered", async ({ page }) => {
  const { asked } = await open(page, { gps: false, options: { style: "flyover" } });
  await designed(page);
  const flyover = styleRadio(page, "Flyover");
  await expect(flyover).toBeDisabled();
  await expect(flyover).not.toBeChecked();
  await expect(flyover).toHaveAccessibleDescription("กิจกรรมนี้ไม่มี GPS จึงใช้ Flyover ไม่ได้");
  await expect(page.getByText("ต้องมี GPS", { exact: true })).toBeVisible();
  // Changing something stores the options again: the style must not be replaced by the one drawn instead.
  await tab(page, "แสดง");
  await page.getByRole("checkbox", { name: /Runner/ }).uncheck();
  await expect.poll(() => storedOptions(page)).toMatchObject({ showBrandMark: false, style: "flyover" });
  expect(asked.frames).toBe(0);
});

test("a run outside Thailand is told so and keeps its style", async ({ page }) => {
  const { tiles, asked } = await open(page, { frame: AT_SEA });
  const flyover = styleRadio(page, "Flyover");
  await flyover.click();
  await expect(page.getByRole("alert").filter({ hasText: "Flyover ใช้ได้กับรันในประเทศไทยเท่านั้น" })).toBeVisible(MAP_WAIT);
  await expect(styleRadio(page, "Trail")).toBeChecked();
  await expect(flyover).toBeDisabled();
  await expect(page.getByText("เฉพาะในไทย", { exact: true })).toBeVisible();
  await expect(preview(page)).toBeVisible();
  expect(asked.frames).toBe(1);
  expect(tiles.requests).toBe(0);
});

test("a remembered Flyover draws another style for a run outside Thailand", async ({ page }) => {
  await open(page, { frame: AT_SEA, options: { style: "flyover" } });
  await designed(page);
  await expect(styleRadio(page, "Flyover")).toBeDisabled(MAP_WAIT);
  await expect(styleRadio(page, "Flyover")).not.toBeChecked();
  await expect(preview(page)).toBeVisible();
  await tab(page, "แสดง");
  await page.getByRole("checkbox", { name: /Runner/ }).uncheck();
  await expect.poll(() => storedOptions(page)).toMatchObject({ showBrandMark: false, style: "flyover" });
});

test("tiles that fail show a retry, and nothing with a hole in it can be saved", async ({ page }) => {
  const { tiles } = await open(page);
  tiles.failing = "tiles";
  await pickFlyover(page);
  await expect(mapAlert(page)).toBeVisible(MAP_WAIT);
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(saveSheet(page).getByRole("button", { name: "บันทึกภาพ PNG" })).toBeDisabled();
  await expect(saveSheet(page).getByRole("button", { name: "บันทึกวิดีโอ" })).toBeDisabled();
  await page.keyboard.press("Escape");

  tiles.failing = false;
  await mapAlert(page).getByRole("button", { name: "ลองอีกครั้ง" }).click();
  await expectMap(page);
  await expect(mapAlert(page)).toHaveCount(0);

  // The video needs tiles the still did not, on the way down from the country.
  let downloads = 0;
  page.on("download", () => { downloads += 1; });
  tiles.failing = true;
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  const video = saveSheet(page).getByRole("button", { name: "บันทึกวิดีโอ" });
  await expect(video).toBeEnabled();
  await video.click();
  await expect(mapAlert(page).getByRole("button", { name: "ลองอีกครั้ง" })).toBeVisible(MAP_WAIT);
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(video).toBeEnabled();
  expect(downloads).toBe(0);
});

test("controls that mean nothing in Flyover are off with a reason, and come back as they were", async ({ page }) => {
  await open(page, { options: { background: "transparent", showSplits: true, showRoute: false, mapContext: true, mapFade: .8 } });
  await pickFlyover(page);
  const background = page.getByRole("radiogroup", { name: "พื้นหลัง" });
  const route = page.getByRole("checkbox", { name: "แสดงรูปทรงเส้นทาง" });
  const splits = page.getByRole("checkbox", { name: "แสดงเวลาสะสมรายกิโลเมตร" });
  const mapContext = page.getByRole("switch", { name: "แสดงแผนที่ด้านหลังเส้นทาง" });

  await tab(page, "พื้นหลัง");
  await expect(background.getByRole("radio", { name: "ธีม" })).toBeChecked();
  await expect(background.getByRole("radio", { name: "ภาพถ่าย" })).toBeDisabled();
  await expect(background.getByRole("radio", { name: "โปร่งใส" })).toBeDisabled();
  await expect(page.getByText("Flyover ใช้แผนที่เป็นพื้นหลัง")).toBeVisible();

  await tab(page, "แสดง");
  await expect(route).toBeChecked();
  await expect(route).toBeDisabled();
  await expect(route).toHaveAccessibleDescription("Flyover แสดงเส้นทางเสมอ");
  await expect(splits).not.toBeChecked();
  await expect(splits).toBeDisabled();
  await expect(splits).toHaveAccessibleDescription("Flyover ไม่มีที่สำหรับตารางเวลาสะสม");

  await tab(page, "แผนที่");
  await expect(page.getByRole("radiogroup", { name: "ช่วงเปิด" }).getByRole("radio")).toHaveText(["ทั้งประเทศ", "จังหวัด"]);
  await expect(page.getByRole("radiogroup", { name: "รายละเอียดแผนที่" }).getByRole("radio")).toHaveCount(3);
  await expect(mapContext).toHaveCount(0);

  await tab(page, "สไตล์");
  await styleRadio(page, "Trail").click();
  await tab(page, "พื้นหลัง");
  await expect(background.getByRole("radio", { name: "โปร่งใส" })).toBeChecked();
  await tab(page, "แสดง");
  await expect(splits).toBeChecked();
  await expect(splits).toBeEnabled();
  await expect(route).not.toBeChecked();
  await route.check();
  await tab(page, "แผนที่");
  await expect(mapContext).toBeChecked();
  await expect(page.getByRole("slider", { name: "ความจาง" })).toHaveAttribute("aria-valuenow", "80");
});
