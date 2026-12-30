import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { frameOf, serveTiles } from "./map-tiles";
import { saveAsPng } from "./share-save";

test.use({ viewport: { width: 390, height: 844 } });

// "Today" is Wednesday 2026-12-02, so the calendar opens on the week Mon 2026-11-30 – Sun 2026-12-06.
const NOW = new Date("2026-12-02T10:00:00");
const WEEK = { from: "2026-11-30", to: "2026-12-06" };

type Run = { id: string; localDate: string; startTime: string; distanceMeters: number; timerTimeSeconds: number };
const run = (id: string, localDate: string, distanceMeters: number, timerTimeSeconds: number): Run => ({ id, localDate, startTime: `${localDate}T06:00:00Z`, distanceMeters, timerTimeSeconds });
const WEEK_RUNS = [run("11111111-1111-4111-8111-111111111111", "2026-12-01", 6100, 2100), run("22222222-2222-4222-8222-222222222222", "2026-12-03", 8000, 2700)];

// Stand-in for the plan and summary APIs; their contracts are covered by the API's own HTTP tests.
async function mock(page: Page, runs: Run[]) {
  await page.clock.setFixedTime(NOW);
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: { user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/garmin/sync/latest", route => route.fulfill({ json: { lastSuccessSyncAt: null, job: null, nextIncrementalAt: null } }));
  await page.route("**/api/v2/race-events?*", route => route.fulfill({ json: { events: [] } }));
  await page.route("**/api/v2/plan**", route => {
    const url = new URL(route.request().url());
    const [from, to] = [url.searchParams.get("from")!, url.searchParams.get("to")!];
    const inRange = runs.filter(r => from <= r.localDate && r.localDate <= to).map(r => ({ ...r, matchedWorkoutId: null }));
    const weeks = Array.from({ length: Math.round((Date.parse(to) - Date.parse(from)) / 604_800_000) + 1 }, (_, i) => new Date(Date.parse(from) + i * 604_800_000).toISOString().slice(0, 10))
      .map(weekStart => ({ weekStart, plannedRuns: 0, plannedDistanceMeters: 0, plannedDurationSeconds: 0, actualRuns: 0, actualDistanceMeters: 0, actualTimerTimeSeconds: 0 }));
    return route.fulfill({ json: { workouts: [], phases: [], weeks, runs: inRange, hrZones: { source: "device", boundariesBpm: [120, 136, 151, 166, 181, 202] } } });
  });
  await page.route("**/api/v2/runs/summary**", route => {
    const url = new URL(route.request().url());
    const [from, to] = [url.searchParams.get("from")!, url.searchParams.get("to")!];
    const items = runs.filter(r => from <= r.localDate && r.localDate <= to).map(r => ({
      id: r.id, localDate: r.localDate, legacy: false, distanceMeters: r.distanceMeters, timerTimeSeconds: r.timerTimeSeconds,
      elevationGainMeters: null, runType: null, shoes: [], routeShape: null, mapFrame: { status: "unavailable", reason: "no_gps" },
    }));
    return route.fulfill({ json: { from, to, items } });
  });
}

const shareButton = (page: Page) => page.getByRole("button", { name: "แชร์โซเชียล" });
const card = (page: Page) => page.locator(".share-live");
const tool = (page: Page, name: string) => page.getByRole("tablist", { name: "เครื่องมือ" }).getByRole("tab", { name });

test("a week with runs opens the Summary Card; range, items and style edit it and the PNG saves", async ({ page }) => {
  await mock(page, WEEK_RUNS);
  await page.goto("/calendar");

  await expect(shareButton(page)).toBeEnabled();
  await shareButton(page).click();
  await expect(page).toHaveURL(new RegExp(`/summary\\?from=${WEEK.from}&to=${WEEK.to}$`));

  // Total distance 6.1 + 8.0 km is on the card; the preview image appears once it is drawn.
  await expect(page.getByRole("img", { name: "ภาพตัวอย่างการ์ดสรุป" })).toBeVisible();
  await expect(card(page)).toContainText("14.1");

  // Range: a custom start date goes to the URL and the card follows.
  await expect(tool(page, "ช่วงวันที่")).toHaveAttribute("aria-selected", "true");
  await page.getByRole("radio", { name: "กำหนดเอง" }).click();
  await page.getByLabel("เริ่ม").fill("2026-12-02");
  await expect(page).toHaveURL(new RegExp(`/summary\\?from=2026-12-02&to=${WEEK.to}$`));
  await expect(card(page)).toContainText("8");
  await expect(card(page)).not.toContainText("14.1");
  await page.getByLabel("เริ่ม").fill(WEEK.from);
  await expect(page).toHaveURL(new RegExp(`/summary\\?from=${WEEK.from}&to=${WEEK.to}$`));
  await expect(card(page)).toContainText("14.1");

  // Items: turning เพซเฉลี่ย off removes it from the card.
  await tool(page, "แสดง").click();
  await expect(card(page)).toContainText("เพซเฉลี่ย");
  await page.getByLabel("เพซเฉลี่ย").uncheck();
  await expect(card(page)).not.toContainText("เพซเฉลี่ย");
  await page.getByLabel("เพซเฉลี่ย").check();
  await expect(card(page)).toContainText("เพซเฉลี่ย");

  // Style: Glass becomes the chosen style.
  await tool(page, "สไตล์").click();
  const styles = page.getByRole("radiogroup", { name: "สไตล์ภาพ" });
  await expect(styles.getByRole("radio", { name: "Paper" })).toHaveAttribute("aria-checked", "true");
  await styles.getByRole("radio", { name: "Glass" }).click();
  await expect(styles.getByRole("radio", { name: "Glass" })).toHaveAttribute("aria-checked", "true");
  await expect(styles.getByRole("radio", { name: "Paper" })).toHaveAttribute("aria-checked", "false");

  // Save: the menu is enabled once the image is ready and the PNG downloads.
  await expect(page.getByRole("img", { name: "ภาพตัวอย่างการ์ดสรุป" })).toBeVisible();
  await expect(page.getByRole("button", { name: "บันทึก", exact: true })).toBeEnabled();
  const download = await saveAsPng(page);
  expect(download.suggestedFilename()).toMatch(/\.png$/);
});

test("a week without runs cannot be shared from the calendar", async ({ page }) => {
  await mock(page, [run("33333333-3333-4333-8333-333333333333", "2026-12-10", 5000, 1500)]);
  await page.goto("/calendar");
  await expect(page.getByRole("progressbar")).toBeVisible();
  await expect(shareButton(page)).toBeDisabled();
  await expect(shareButton(page)).toHaveAttribute("title", "ไม่มีการวิ่งในช่วงนี้");
});

test("a range that ends before it starts shows the range error and cannot be saved", async ({ page }) => {
  await mock(page, WEEK_RUNS);
  await page.goto("/summary?from=2026-12-06&to=2026-11-30");
  await expect(page.getByRole("alert").filter({ hasText: "วันสิ้นสุดต้องไม่ก่อนวันเริ่ม" })).toBeVisible();
  await expect(page.getByRole("button", { name: "บันทึก", exact: true })).toBeDisabled();
  await expect(page.getByRole("img", { name: "ภาพตัวอย่างการ์ดสรุป" })).toHaveCount(0);
});

test("the save sheet offers แชร์วิดีโอ only when the browser can share an MP4, and reports success only after the share resolves", async ({ page }) => {
  test.setTimeout(120_000);
  await mock(page, WEEK_RUNS);
  await page.goto("/summary?from=2026-11-30&to=2026-12-06");
  await expect(page.getByRole("img", { name: "ภาพตัวอย่างการ์ดสรุป" })).toBeVisible();
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "บันทึก" });
  await expect(sheet.getByRole("button", { name: "บันทึกวิดีโอ" })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "แชร์วิดีโอ" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  type Shared = { shared: { name: string; type: string }[]; reject: boolean };
  await page.addInitScript(() => {
    const state = window as unknown as Shared;
    state.shared = [];
    state.reject = true;
    navigator.canShare = (data?: ShareData) => (data?.files ?? []).every(file => file.type === "video/mp4");
    navigator.share = async (data?: ShareData) => {
      if (state.reject) throw new DOMException("denied", "NotAllowedError");
      state.shared.push({ name: data!.files![0]!.name, type: data!.files![0]!.type });
    };
  });
  await page.reload();
  await expect(page.getByRole("img", { name: "ภาพตัวอย่างการ์ดสรุป" })).toBeVisible();
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  const share = sheet.getByRole("button", { name: "แชร์วิดีโอ" });
  await expect(share).toBeEnabled({ timeout: 15_000 });
  await expect(sheet.getByRole("button", { name: "แชร์", exact: true })).toHaveCount(0);

  // A refused share is not a success; the rendered file waits for the next press.
  await share.click();
  await expect(page.getByText("สร้างวิดีโอเสร็จแล้ว กดแชร์วิดีโออีกครั้งเพื่อส่ง")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText("แชร์วิดีโอแล้ว")).toHaveCount(0);

  await page.evaluate(() => { (window as unknown as Shared).reject = false; });
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await sheet.getByRole("button", { name: "แชร์วิดีโอ" }).click();
  await expect(page.getByText("แชร์วิดีโอแล้ว")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as Shared).shared)).toEqual([{ name: "summary-card.mp4", type: "video/mp4" }]);
});

async function mockDrawable(page: Page, count: number) {
  const tiles = await readFile(new URL("./fixtures/map-fixture.pmtiles", import.meta.url));
  const runs = Array.from({ length: count }, (_, i) => run(`00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, `2026-12-0${1 + (i % 6)}`, 5000 + i * 700, 1800 + i * 60));
  await mock(page, runs);
  await page.route("**/api/v2/runs/summary**", route => route.fulfill({ json: { from: WEEK.from, to: WEEK.to, items: runs.map((r, i) => ({
    id: r.id, localDate: r.localDate, legacy: false, distanceMeters: r.distanceMeters, timerTimeSeconds: r.timerTimeSeconds,
    elevationGainMeters: null, runType: null, shoes: [], routeShape: { points: [[0, .25], [.5, 0], [1, .5], [.8, .75]] },
    mapFrame: { status: "available", frame: frameOf(i), tilesUrl: "/map/tiles.pmtiles" },
  })) } }));
  await page.route("**/map/tiles.pmtiles", route => serveTiles(route, tiles));
}

const maps = (page: Page) => card(page).locator("[data-summary-route]");

test("the separate layout fills the grid for the image size, changing size re-picks, and the overlay is unchanged", async ({ page }) => {
  test.setTimeout(120_000);
  await mockDrawable(page, 30);
  await page.goto(`/summary?from=${WEEK.from}&to=${WEEK.to}`);
  await expect(maps(page)).toHaveCount(24, { timeout: 60_000 });

  await tool(page, "ขนาด").click();
  await page.getByRole("radio", { name: /^1:1/ }).click();
  await expect(maps(page)).toHaveCount(16, { timeout: 60_000 });
  await page.getByRole("radio", { name: /^4:5/ }).click();
  await expect(maps(page)).toHaveCount(20, { timeout: 60_000 });

  await tool(page, "แสดง").click();
  await expect(page.getByRole("radio", { name: "แยกทีละรัน" })).toBeChecked();
  await page.getByRole("radio", { name: "ซ้อนบนแผนที่เดียว" }).click();
  await expect(maps(page)).toHaveCount(30, { timeout: 60_000 });
});

test("with 30 drawable runs on story size the Summary Card saves its PNG once the 24 maps have loaded", async ({ page }) => {
  test.setTimeout(120_000);
  await mockDrawable(page, 30);
  await page.goto(`/summary?from=${WEEK.from}&to=${WEEK.to}`);
  await expect(maps(page)).toHaveCount(24, { timeout: 60_000 });
  const download = await saveAsPng(page);
  expect(download.suggestedFilename()).toBe("summary-card.png");
});
