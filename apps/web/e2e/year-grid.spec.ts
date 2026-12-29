import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 } });

const NOW = new Date("2026-12-02T10:00:00");
const RUNS = [["2026-01-10", 10000], ["2026-02-14", 21100], ["2026-02-20", 5000]] as const;

async function mock(page: Page) {
  await page.clock.install({ time: NOW });
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/garmin/sync/latest", (route) => route.fulfill({ json: { lastSuccessSyncAt: null, job: null, nextIncrementalAt: null } }));
  await page.route("**/api/v2/runs/years", (route) => route.fulfill({ json: { years: [2026] } }));
  await page.route("**/api/v2/runs/summary**", (route) => route.fulfill({ json: { from: "2026-01-01", to: "2026-12-31", items: RUNS.map(([localDate, distanceMeters], i) => ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, localDate, legacy: false, distanceMeters, timerTimeSeconds: distanceMeters * 0.3, elevationGainMeters: 100, runType: null, shoes: [],
    routeShape: { points: [[0, 0], [.5, .8], [1, .2]] }, mapFrame: { status: "unavailable", reason: "no_gps" },
  })) } }));
  await page.route("**/api/v2/shoes", (route) => route.fulfill({ json: { shoes: [] } }));
}

const clip = (page: Page) => page.getByTestId("year-grid");
const canvas = (page: Page) => page.getByTestId("year-grid-canvas");
const settings = (page: Page) => page.getByRole("dialog", { name: "ตั้งค่า" });

test("plays its 12 s once and ends on the year's totals", async ({ page }) => {
  await mock(page);
  await page.clock.pauseAt(new Date(NOW.getTime() + 1000));
  await page.goto("/wrap/2026?format=grid");
  await expect(page.getByTestId("wrap-share")).toBeEnabled();
  await page.clock.runFor(11_000);
  await expect(clip(page)).toHaveAttribute("data-state", "playing");
  await page.clock.runFor(2000);
  await expect(clip(page)).toHaveAttribute("data-state", "ended");
  await expect(canvas(page)).toHaveAttribute("aria-label", "ตารางเส้นทาง 2026: 3 ครั้ง, ระยะรวม 36 km, เวลารวม 3h 0m, ความสูงสะสม 300 m");
});

test("keeps its settings across a reload, apart from 12 Months", async ({ page }) => {
  await mock(page);
  await page.goto("/wrap/2026?format=grid");
  await page.getByTestId("wrap-settings").click();
  await settings(page).getByRole("slider", { name: "ความยาว" }).fill("20");
  await settings(page).getByRole("checkbox", { name: "ความสูงสะสม" }).uncheck();

  await page.reload();
  await expect(canvas(page)).toHaveAttribute("aria-label", "ตารางเส้นทาง 2026: 3 ครั้ง, ระยะรวม 36 km, เวลารวม 3h 0m");
  await page.getByTestId("wrap-settings").click();
  await expect(settings(page).getByRole("slider", { name: "ความยาว" })).toHaveValue("20");
  await expect(settings(page).getByRole("checkbox", { name: "ความสูงสะสม" })).not.toBeChecked();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("runner-garage.year-wrap-options.v1")!));
  expect(stored.grid).toMatchObject({ seconds: 20, elevation: false });
  expect(stored.months).toMatchObject({ seconds: 14, elevation: true });
});

test("saves the final picture as a 1080x1920 PNG", async ({ page }) => {
  await mock(page);
  await page.addInitScript(() => { navigator.canShare = () => false; });
  await page.goto("/wrap/2026?format=grid");
  const pending = page.waitForEvent("download");
  await page.getByTestId("wrap-share").click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("year-grid-2026.png");
  const png = await readFile((await download.path())!);
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1080, 1920]);
});
