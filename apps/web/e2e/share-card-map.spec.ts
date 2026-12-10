import { expect, test, type Page, type Route } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { RunDetail } from "../src/lib/runs-types";
import type { MapFrameResponse } from "../src/lib/share-card/map-context";

const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const run: RunDetail = {
  id, startTime: "2026-12-01T23:30:00Z", endTime: null, sourceUnavailable: false, revisionId: "revision-one",
  summary: { distanceMeters: 10240, timerTimeSeconds: 3735, elapsedTimeSeconds: 3800, movingTimeSeconds: null, averageSpeedMps: 2.74, averagePaceSecondsPerKm: 365, averageHeartRateBpm: 148, averagePowerWatts: null, averageCadenceStepsPerMinute: 172 },
  processing: { status: "processing", stale: false, updateFailed: false, errorCode: null },
  localDate: "2026-12-02", matchedWorkout: { title: "Training Run", kind: "Run" },
  routeShape: { points: [[0, .25], [.5, 0], [1, .5], [.8, .75]] },
  view: { laps: [], timerEvents: [], series: { gapSeconds: 5, originalCount: 0, lines: [] }, deviceReportedThresholds: [], warnings: [] },
};
// Inside the fixture's bbox (100.538,13.728,100.548,13.738, Bangkok): the frame's 2.5x extent stays within the tiles.
const available: MapFrameResponse = { status: "available", frame: { north: 13.7345, south: 13.7315, west: 100.54154, east: 100.54463 }, tilesUrl: "/map/tiles.pmtiles" };

test.use({ viewport: { width: 390, height: 844 } });

/** Serves the PMTiles fixture the way the API does: whole, or by byte range. */
async function serveTiles(route: Route, tiles: Buffer) {
  const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range ?? "");
  if (!range) return route.fulfill({ status: 200, body: tiles, headers: { "accept-ranges": "bytes", "content-type": "application/octet-stream" } });
  const start = Number(range[1]), end = Math.min(tiles.length - 1, range[2] ? Number(range[2]) : tiles.length - 1);
  return route.fulfill({ status: 206, body: tiles.subarray(start, end + 1), headers: { "accept-ranges": "bytes", "content-range": `bytes ${start}-${end}/${tiles.length}`, "content-type": "application/octet-stream" } });
}

async function open(page: Page, frame: MapFrameResponse | (() => MapFrameResponse)) {
  const tiles = await readFile(new URL("./fixtures/map-fixture.pmtiles", import.meta.url));
  const seen = { frames: 0, tiles: 0 };
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route(`**/api/v2/runs/${id}`, (route) => route.fulfill({ json: run }));
  await page.route(`**/api/v2/runs/${id}/map-frame`, (route) => { seen.frames += 1; return route.fulfill({ json: typeof frame === "function" ? frame() : frame }); });
  await page.route("**/map/tiles.pmtiles", (route) => { seen.tiles += 1; return serveTiles(route, tiles); });
  await page.goto(`/extractions/${id}/share`);
  await expect(page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" })).toBeVisible();
  await page.getByRole("tab", { name: "แผนที่" }).click();
  return seen;
}

/** The PNG the preview shows: the exact blob the download button saves. */
async function previewPng(page: Page): Promise<Buffer> {
  const src = await page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" }).getAttribute("src");
  return Buffer.from(await page.evaluate(async (url) => {
    const bytes = new Uint8Array(await (await (await fetch(url)).blob()).arrayBuffer());
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  }, src!), "base64");
}

async function downloadPng(page: Page): Promise<Buffer> {
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  const item = page.getByRole("dialog", { name: "บันทึก" }).getByRole("button", { name: "บันทึกภาพ PNG" });
  await expect(item).toBeEnabled();
  const download = page.waitForEvent("download");
  await item.click();
  const file = await (await download).path();
  await expect(page.getByRole("dialog", { name: "บันทึก" })).toHaveCount(0);
  return readFile(file!);
}

/** Pixels whose colour differs between two PNGs of the same size. */
function differingPixels(page: Page, a: Buffer, b: Buffer): Promise<number> {
  return page.evaluate(async ([first, second]) => {
    const pixels = async (base64: string) => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, canvas.width, canvas.height).data;
    };
    const [x, y] = await Promise.all([pixels(first!), pixels(second!)]);
    let count = 0;
    for (let i = 0; i < x.length; i += 4) if (Math.abs(x[i]! - y[i]!) + Math.abs(x[i + 1]! - y[i + 1]!) + Math.abs(x[i + 2]! - y[i + 2]!) > 12) count += 1;
    return count;
  }, [a.toString("base64"), b.toString("base64")]);
}

test("Map Context draws the map behind the route and dials only redraw the card", async ({ page }) => {
  const seen = await open(page, available);
  const preview = page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" });
  const toggle = page.getByRole("switch", { name: "แสดงแผนที่ด้านหลังเส้นทาง" });
  await expect(toggle).not.toBeChecked();
  await expect(page.getByRole("slider", { name: "ความจาง" })).toHaveCount(0);
  expect(seen.frames).toBe(0);
  const plain = await previewPng(page);

  await toggle.check();
  await expect(page.getByRole("slider", { name: "ความจาง" })).toHaveAttribute("aria-valuenow", "50");
  await expect(page.getByRole("slider", { name: "ความกลม" })).toHaveAttribute("aria-valuenow", "50");
  // The map is made once, then the card is drawn again with it.
  await expect.poll(async () => differingPixels(page, plain, await previewPng(page)), { timeout: 60_000, intervals: [2000] }).toBeGreaterThan(500);
  await expect(toggle).toBeChecked();
  expect(seen.frames).toBe(1);
  expect(seen.tiles).toBeGreaterThan(0);

  // The saved file is that same card, at full size.
  const saved = await downloadPng(page);
  expect([saved.readUInt32BE(16), saved.readUInt32BE(20)]).toEqual([1080, 1920]);
  expect(await differingPixels(page, plain, saved)).toBeGreaterThan(500);

  // Dials redraw the SVG card; MapLibre and the API are not asked again.
  const tilesAfterRender = seen.tiles;
  const withMap = await preview.getAttribute("src");
  await page.getByRole("slider", { name: "ความจาง" }).press("End");
  await expect(preview).not.toHaveAttribute("src", withMap!);
  const soft = await preview.getAttribute("src");
  await page.getByRole("slider", { name: "ความกลม" }).press("Home");
  await expect(preview).not.toHaveAttribute("src", soft!);
  expect(seen.frames).toBe(1);
  expect(seen.tiles).toBe(tilesAfterRender);

  // The choice is remembered, and the map is drawn again for a returning visit.
  await page.reload();
  await expect(preview).toBeVisible();
  await page.getByRole("tab", { name: "แผนที่" }).click();
  await expect(toggle).toBeChecked({ timeout: 45_000 });
  await expect(page.getByRole("slider", { name: "ความจาง" })).toHaveAttribute("aria-valuenow", "100");
  await expect(page.getByRole("slider", { name: "ความกลม" })).toHaveAttribute("aria-valuenow", "0");
});

test("a run outside Thailand leaves the switch off with the reason", async ({ page }) => {
  await open(page, { status: "unavailable", reason: "outside_coverage" });
  const toggle = page.getByRole("switch", { name: "แสดงแผนที่ด้านหลังเส้นทาง" });
  await toggle.click();
  await expect(page.getByText("เส้นทางนี้อยู่นอกประเทศไทย จึงยังไม่มีแผนที่")).toBeVisible();
  await expect(toggle).not.toBeChecked();
  await expect(toggle).toBeDisabled();
});

test("tiles that are not ready say so, and switching on again retries", async ({ page }) => {
  let answer: MapFrameResponse = { status: "unavailable", reason: "tiles_unavailable" };
  const seen = await open(page, () => answer);
  const toggle = page.getByRole("switch", { name: "แสดงแผนที่ด้านหลังเส้นทาง" });
  await toggle.click();
  await expect(page.getByText("แผนที่ยังไม่พร้อม ลองใหม่ภายหลัง")).toBeVisible();
  await expect(toggle).not.toBeChecked();
  await expect(toggle).toBeEnabled();
  answer = available;
  await toggle.click();
  await expect.poll(() => seen.tiles, { timeout: 45_000 }).toBeGreaterThan(0);
  await expect(page.getByText("แผนที่ยังไม่พร้อม ลองใหม่ภายหลัง")).toHaveCount(0);
  await expect(toggle).toBeChecked();
  expect(seen.frames).toBe(2);
});

test("a style without Map Context disables the switch with the reason", async ({ page }) => {
  await open(page, available);
  await page.getByRole("tab", { name: "สไตล์" }).click();
  await page.getByRole("radiogroup", { name: "กลุ่มสไตล์" }).getByRole("radio", { name: "สไตล์แอป" }).click();
  await page.getByRole("radiogroup", { name: "สไตล์ภาพ" }).getByRole("radio", { name: "Checklist", exact: true }).click();
  await page.getByRole("tab", { name: "แผนที่" }).click();
  await expect(page.getByRole("switch", { name: "แสดงแผนที่ด้านหลังเส้นทาง" })).toBeDisabled();
  await expect(page.getByText("สไตล์นี้ยังไม่รองรับแผนที่")).toBeVisible();
});

test("the route backdrop dial shows only over a photo or transparent card and changes the exported PNG", async ({ page }) => {
  await open(page, available);
  const preview = page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" });
  const dial = page.getByRole("slider", { name: "พื้นหลังเส้นทาง" });
  await expect(dial).toHaveCount(0);

  await page.getByRole("tab", { name: "พื้นหลัง" }).click();
  await page.getByRole("radio", { name: "โปร่งใส" }).click();
  await page.getByRole("tab", { name: "แผนที่" }).click();
  await expect(dial).toHaveAttribute("aria-valuenow", "0");
  const plain = await downloadPng(page);

  const before = await preview.getAttribute("src");
  await dial.press("End");
  await expect(dial).toHaveAttribute("aria-valuenow", "100");
  await expect(preview).not.toHaveAttribute("src", before!);
  expect(await differingPixels(page, plain, await downloadPng(page))).toBeGreaterThan(500);

  await page.reload();
  await expect(preview).toBeVisible();
  await page.getByRole("tab", { name: "แผนที่" }).click();
  await expect(dial).toHaveAttribute("aria-valuenow", "100");

  await page.getByRole("tab", { name: "พื้นหลัง" }).click();
  await page.getByRole("radio", { name: "ธีม" }).click();
  await page.getByRole("tab", { name: "แผนที่" }).click();
  await expect(dial).toHaveCount(0);
});
