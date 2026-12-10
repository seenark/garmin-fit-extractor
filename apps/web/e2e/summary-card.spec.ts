import { expect, test, type Page } from "@playwright/test";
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
      elevationGainMeters: null, runType: null, routeShape: null, mapFrame: { status: "unavailable", reason: "no_gps" },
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
