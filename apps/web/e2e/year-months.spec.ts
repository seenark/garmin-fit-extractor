import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 } });

const NOW = new Date("2026-12-02T10:00:00");
// Three runs, 36.1 km; the second is a Race.
const RUNS = [["2026-01-10", 10000], ["2026-02-14", 21100], ["2026-02-20", 5000]] as const;

async function mock(page: Page) {
  await page.clock.install({ time: NOW });
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/garmin/sync/latest", (route) => route.fulfill({ json: { lastSuccessSyncAt: null, job: null, nextIncrementalAt: null } }));
  await page.route("**/api/v2/runs/years", (route) => route.fulfill({ json: { years: [2026] } }));
  await page.route("**/api/v2/runs/summary**", (route) => route.fulfill({ json: { from: "2026-01-01", to: "2026-12-31", items: RUNS.map(([localDate, distanceMeters], i) => ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, localDate, legacy: false, distanceMeters, timerTimeSeconds: distanceMeters * 0.3, elevationGainMeters: 100, shoes: [],
    runType: i === 1 ? { id: "race", name: "Race", color: "red", pattern: "solid" } : null,
    routeShape: { points: [[0, 0], [.5, .8], [1, .2]] }, mapFrame: { status: "available", frame: { north: 13.735, south: 13.725, west: 100.535, east: 100.545 }, tilesUrl: "/map/tiles.pmtiles" },
  })) } }));
  await page.route("**/api/v2/shoes", (route) => route.fulfill({ json: { shoes: [] } }));
}

const months = (page: Page) => page.getByTestId("year-months");
const settings = (page: Page) => page.getByRole("dialog", { name: "ตั้งค่า" });

test("the choice offers all eight formats, marks the new one and reaches the last on a short screen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 480 });
  await mock(page);
  await page.goto("/wrap/2026");
  const choices = page.getByTestId("wrap-chooser").getByRole("link");
  await expect(choices).toHaveCount(8);
  await expect(page.getByTestId("wrap-chooser").getByRole("link", { name: "(ใหม่)" })).toHaveAccessibleName(/^สนามที่ไปแข่ง/);
  await choices.last().scrollIntoViewIfNeeded();
  await expect(choices.last()).toBeInViewport();
  await page.getByRole("link", { name: "จังหวัดที่ไปวิ่ง" }).click();
  await expect(page.getByTestId("year-provinces")).toBeVisible();
  await page.goBack();
  await page.getByRole("link", { name: "12 เดือน" }).click();
  await expect(months(page)).toBeVisible();
  await expect(page.getByTestId("year-months-canvas")).toHaveAttribute("aria-label", /12 เดือน 2026: 3 ครั้ง, ระยะรวม 36 km/);
});

test("plays its 14 s once, and keeps its settings apart from Year Lines", async ({ page }) => {
  await mock(page);
  await page.clock.pauseAt(new Date(NOW.getTime() + 1000));
  await page.goto("/wrap/2026?format=months");
  await expect(page.getByTestId("wrap-share")).toBeEnabled();
  await page.clock.runFor(13_000);
  await expect(months(page)).toHaveAttribute("data-state", "playing");
  await page.clock.runFor(2000);
  await expect(months(page)).toHaveAttribute("data-state", "ended");

  await page.getByTestId("wrap-settings").click();
  await page.clock.runFor(1000);
  await settings(page).getByRole("slider", { name: "ความยาว" }).fill("20");
  await settings(page).getByRole("checkbox", { name: "ลูกโลกปิดท้าย" }).uncheck();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("runner-garage.year-wrap-options.v1")!));
  expect(stored.months).toMatchObject({ seconds: 20, globe: false });
  expect(stored.lines.seconds).toBe(12);
});

test("saves the final picture as a 1080x1920 PNG", async ({ page }) => {
  await mock(page);
  await page.addInitScript(() => { navigator.canShare = () => false; });
  await page.goto("/wrap/2026?format=months");
  const pending = page.waitForEvent("download");
  await page.getByTestId("wrap-share").click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("year-months-2026.png");
  const png = await readFile((await download.path())!);
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1080, 1920]);
});
