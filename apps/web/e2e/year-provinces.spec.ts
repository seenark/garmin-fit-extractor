import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

// A service worker would answer the boundaries' request before a route can.
test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

/** `provinces.json` from the dev server, `provinces-<hash>.json` from a build. */
const BOUNDARIES = /\/provinces(-[^/]*)?\.json$/;
const ON_LAND = [[100.5418, 13.7314, 5000], [99.9646, 12.57, 30000]] as const;
const AT_SEA = [[101.0, 10.5, 5000]] as const;

async function mock(page: Page, runs: readonly (readonly [number, number, number])[] = ON_LAND) {
  await page.clock.install({ time: new Date("2026-12-02T10:00:00") });
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/garmin/sync/latest", (route) => route.fulfill({ json: { lastSuccessSyncAt: null, job: null, nextIncrementalAt: null } }));
  await page.route("**/api/v2/runs/years", (route) => route.fulfill({ json: { years: [2026] } }));
  await page.route("**/api/v2/runs/summary**", (route) => route.fulfill({ json: { from: "2026-01-01", to: "2026-12-31", items: runs.map(([lon, lat, distanceMeters], i) => ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, localDate: `2026-01-1${i}`, legacy: false, distanceMeters, timerTimeSeconds: distanceMeters * 0.3, elevationGainMeters: 10, runType: null, shoes: [],
    routeShape: { points: [[0.5, 0.5], [0.6, 0.6]] },
    mapFrame: { status: "available", frame: { west: lon - 0.01, east: lon + 0.01, south: lat - 0.01, north: lat + 0.01 }, tilesUrl: "/map/test.pmtiles" },
  })) } }));
  await page.route("**/api/v2/shoes", (route) => route.fulfill({ json: { shoes: [] } }));
}

const chooser = (page: Page) => page.getByTestId("wrap-chooser");

test("offers the format and says which provinces in words", async ({ page }) => {
  await mock(page);
  await page.goto("/wrap/2026");
  await chooser(page).getByRole("link", { name: "จังหวัดที่ไปวิ่ง" }).click();
  await expect(page.getByTestId("year-provinces")).toBeVisible();
  await expect(page.getByTestId("year-provinces-canvas")).toHaveAttribute("aria-label", /2 จาก 77 จังหวัด, ประจวบคีรีขันธ์ 30 km, กรุงเทพฯ 5 km/);
});

test("boundaries that fail to load hide this format only", async ({ page }) => {
  await mock(page);
  await page.route(BOUNDARIES, (route) => route.fulfill({ status: 500 }));
  const failed = page.waitForResponse(BOUNDARIES);
  await page.goto("/wrap/2026");
  await failed;
  await expect(chooser(page).getByRole("link", { name: "เส้นทางทั้งปี" })).toBeVisible();
  await expect(chooser(page).getByRole("link", { name: "จังหวัดที่ไปวิ่ง" })).toHaveCount(0);
});

test("a boundary download that never ends holds up no other format", async ({ page }) => {
  await mock(page);
  await page.route(BOUNDARIES, () => {});
  const asked = page.waitForRequest(BOUNDARIES);
  await page.goto("/wrap/2026");
  await asked;
  await chooser(page).getByRole("link", { name: "เส้นทางทั้งปี" }).click();
  await expect(page.getByTestId("year-lines")).toBeVisible();
});

test("a year run only at sea does not offer it", async ({ page }) => {
  await mock(page, AT_SEA);
  const loaded = page.waitForResponse(BOUNDARIES);
  await page.goto("/wrap/2026");
  await loaded;
  await expect(chooser(page).getByRole("link", { name: "เส้นทางทั้งปี" })).toBeVisible();
  await expect(chooser(page).getByRole("link", { name: "จังหวัดที่ไปวิ่ง" })).toHaveCount(0);
});

test("saves the final picture as a 1080x1920 PNG", async ({ page }) => {
  await mock(page);
  await page.addInitScript(() => { navigator.canShare = () => false; });
  await page.goto("/wrap/2026?format=provinces");
  const pending = page.waitForEvent("download");
  await page.getByTestId("wrap-share").click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("year-provinces-2026.png");
  const png = await readFile((await download.path())!);
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1080, 1920]);
});
