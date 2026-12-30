import { expect, test, type Page } from "@playwright/test";
import { wrapShortcutYear } from "../src/lib/year-wrap/model";

const viewports = [{ name: "mobile", width: 390, height: 844 }];
const themes = ["light", "dark"] as const;
const RUN_ID = "33333333-3333-4333-8333-333333333333";

const pad = (n: number) => String(n).padStart(2, "0");
const day = (offset: number) => {
  const d = new Date(); d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
// The Year Wrap shortcut exists only from 1 December to 15 January, so the test asserts whichever side of that window today falls on.
const wrapYear = wrapShortcutYear(day(0));
const monday = day(-((new Date().getDay() + 6) % 7));

const metrics = { distanceMeters: 10240, timerTimeSeconds: 3000, elapsedTimeSeconds: 3000, movingTimeSeconds: null, averageSpeedMps: 3.4, averagePaceSecondsPerKm: 293, averageHeartRateBpm: 151, averagePowerWatts: null, averageCadenceStepsPerMinute: null };
const run = { id: RUN_ID, startTime: "2026-11-30T06:00:00Z", endTime: "2026-11-30T06:50:00Z", summary: metrics, sourceUnavailable: false, processing: { status: "ready", stale: false, updateFailed: false, errorCode: null }, revisionId: "r1" };
const workout = (id: string, offset: number, title: string, extra: Record<string, unknown> = {}) => ({
  id, date: day(offset), kind: "Run", slot: null, title, targetDurationSeconds: null, targetDistanceMeters: 8000, intensity: null, notes: null,
  author: "User", completedManually: false, matchedRunActivityId: null, matchSource: "None", matchedActivity: null, ...extra,
});
const week = { weekStart: monday, plannedRuns: 3, plannedDistanceMeters: 30000, plannedDurationSeconds: 10800, actualRuns: 1, actualDistanceMeters: 12000, actualTimerTimeSeconds: 3600 };
const ltValue = { source: "latest-test", lthrBpm: 165, ltPaceSecondsPerKm: 312.5, testedAt: "2026-11-28T06:00:00Z", updatedAt: null, reason: null, activityIds: [] };

interface Mock {
  runs: unknown[]; plan: { workouts: unknown[]; weeks: unknown[] };
  connection: { status: string; keyExpiresOn: string | null; daysLeft: number | null };
  sync: { job: unknown; lastSuccessSyncAt: string | null; nextIncrementalAt: string | null };
}
const full: Mock = {
  runs: [run],
  plan: { workouts: [workout("w0", -2, "วิ่งผ่านมาแล้ว"), workout("w1", 3, "วิ่งเบา"), workout("w2", 1, "ช่วงความเร็ว"), workout("w3", 5, "วิ่งยาว"), workout("w4", 6, "วิ่งเกินสาม"), workout("w5", 2, "ทำแล้ว", { completedManually: true })], weeks: [week] },
  connection: { status: "connected", keyExpiresOn: "2099-01-01", daysLeft: 400 },
  sync: { job: null, lastSuccessSyncAt: new Date(Date.now() - 3600_000).toISOString(), nextIncrementalAt: null },
};
const empty: Mock = {
  runs: [], plan: { workouts: [], weeks: [] }, connection: { status: "none", keyExpiresOn: null, daysLeft: null }, sync: { job: null, lastSuccessSyncAt: null, nextIncrementalAt: null },
};

/** Mocks every API the signed-in home loads and records requests that were not mocked or failed. */
async function mock(page: Page, data: Mock) {
  const seen: string[] = [];
  const failed: string[] = [];
  page.on("request", (req) => { const u = new URL(req.url()); if (u.pathname.startsWith("/api/")) seen.push(`${req.method()} ${u.pathname}`); });
  page.on("requestfailed", (req) => failed.push(req.url()));
  page.on("response", (res) => { if (res.url().includes("/api/") && res.status() >= 400) failed.push(res.url()); });
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/runs?*", (route) => route.fulfill({ json: { items: data.runs, total: data.runs.length, limit: 1, offset: 0 } }));
  await page.route("**/api/v2/runs/years", (route) => route.fulfill({ json: { years: data === full ? [wrapYear ?? new Date().getFullYear()] : [] } }));
  await page.route(`**/api/v2/runs/${RUN_ID}`, (route) => route.fulfill({ json: { ...run, view: null } }));
  await page.route("**/api/v2/plan?*", (route) => route.fulfill({ json: { phases: [], runs: [], ...data.plan } }));
  await page.route("**/api/v2/garmin/connection", (route) => route.fulfill({ json: data.connection }));
  await page.route("**/api/v2/garmin/sync/latest", (route) => route.fulfill({ json: data.sync }));
  await page.route("**/api/v2/race-entries", (route) => route.fulfill({ json: { entries: [] } }));
  await page.route("**/api/v2/garmin/sync", (route) => route.fulfill({ json: data.sync.job ?? { id: "j", kind: "incremental", state: "succeeded", from: day(-1), to: day(0), found: 0, counts: { imported: 0, duplicate: 0, unsupported: 0, failed: 0 }, error: null, failures: [], skipped: [] } }));
  // The LT card belongs to the LT area; give it whatever it loads.
  await page.route("**/api/v2/lt/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ json: path.endsWith("/current") ? { current: data === full ? ltValue : null, average: null } : path.endsWith("/tests") ? { items: [] } : {} });
  });
  return { seen, failed };
}

test("a week past its planned time says by how much and fills the strip, however little distance the plan names", async ({ page }) => {
  await mock(page, { ...full, plan: { ...full.plan, weeks: [{ ...week, plannedDistanceMeters: 0, plannedDurationSeconds: 3600, actualTimerTimeSeconds: 4320 }] } });
  await page.goto("/");
  const hero = page.getByTestId("dash-week");
  await expect(hero).toContainText("จากแผน 1 ชั่วโมง · เกินแผน 12 นาที");
  const strip = hero.getByRole("progressbar");
  await expect(strip).toHaveAttribute("aria-valuenow", "3600");
  const [track, fill] = await strip.evaluate((el) => [el.getBoundingClientRect().width, el.firstElementChild!.getBoundingClientRect().width]);
  expect(fill).toBeCloseTo(track, 0);
});

test("home shows today, week vs plan, latest runs, next three workouts, LT and Garmin status without fetching run detail", async ({ page }) => {
  const { seen, failed } = await mock(page, full);
  await page.goto("/");

  await expect(page.getByRole("heading", { level: 1, name: "วันนี้" })).toBeVisible();
  await expect(page.locator(".titlewrap .eyebrow")).toContainText(/\d/);
  await expect(page.getByRole("link", { name: "ตั้งค่า" })).toBeVisible();

  const row = page.getByTestId("dash-run-link");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("10.24");
  await expect(row).toContainText("4:53");
  await expect(page.getByTestId("dash-latest-run").getByRole("link", { name: "ดูทั้งหมด" })).toHaveAttribute("href", /\/history/);

  const hero = page.getByTestId("dash-week");
  await expect(hero.locator(".landscape")).toBeVisible();
  await expect(hero).toContainText("12.0");
  await expect(hero).toContainText("จากแผน 3 ชั่วโมง · เหลือ");
  await expect(hero.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "3600");

  // Past, manually completed and the fourth upcoming workout are left out; the rest are in date order.
  await expect(page.getByTestId("dash-workout").locator("strong")).toHaveText(["ช่วงความเร็ว", "วิ่งเบา", "วิ่งยาว"]);
  await expect(page.getByTestId("dash-next").getByRole("link", { name: "แผนซ้อม", exact: true })).toHaveAttribute("href", "/calendar");

  await expect(page.getByTestId("lt-card")).toContainText("165");
  await expect(page.getByTestId("lt-card").getByRole("link")).toHaveAttribute("href", "/lt");

  await expect(page.getByTestId("dash-garmin")).toContainText("ซิงก์ล่าสุด");
  await expect(page.getByTestId("dash-garmin").getByRole("button", { name: "ตั้งค่า Garmin" })).toBeVisible();
  await expect(page.getByTestId("dash-garmin")).not.toContainText("ยังไม่ได้เชื่อม Garmin");

  // Only the small years list may be asked for (the Year Wrap shortcut); no run detail or summary rows.
  expect(seen.filter((r) => r.includes(`/api/v2/runs/`) && !r.endsWith("/api/v2/runs/years"))).toEqual([]);
  expect(failed).toEqual([]);
});

test("Garmin card says so when the sync status cannot be loaded instead of staying on loading", async ({ page }) => {
  await mock(page, full);
  await page.route("**/api/v2/garmin/sync/latest", (route) => route.fulfill({ status: 500, json: { error: { code: "REQUEST_FAILED", message: "x" } } }));
  await page.goto("/");
  await expect(page.getByTestId("dash-garmin")).toContainText(/โหลดสถานะ Garmin\s*ไม่สำเร็จ/);
  await expect(page.getByTestId("dash-garmin")).not.toContainText("กำลังโหลด");
});

test("tapping rows opens the right page and back returns to วันนี้", async ({ page }) => {
  await mock(page, full);
  await page.goto("/");
  await page.getByTestId("dash-run-link").click();
  await expect(page).toHaveURL(new RegExp(`/extractions/${RUN_ID}`));
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "วันนี้" })).toBeVisible();

  await page.getByTestId("dash-workout").first().getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/calendar\\?date=${day(1)}`));
  await page.goBack();

  await page.getByTestId("lt-card").getByRole("link").click();
  await expect(page).toHaveURL(/\/lt$/);
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "วันนี้" })).toBeVisible();
});

test("the latest runs list shows at most three, newest first as served", async ({ page }) => {
  await mock(page, { ...full, runs: [run, { ...run, id: "44444444-4444-4444-8444-444444444444", runType: "Tempo" }, { ...run, id: "55555555-5555-4555-8555-555555555555" }, { ...run, id: "66666666-6666-4666-8666-666666666666" }] });
  await page.goto("/");
  await expect(page.getByTestId("dash-run-link")).toHaveCount(3);
  await expect(page.getByTestId("dash-run-link").nth(1)).toContainText("Tempo");
});

test("empty dashboard says what to do next and offers the Garmin sheet", async ({ page }) => {
  const { failed } = await mock(page, empty);
  await page.goto("/");
  await expect(page.getByTestId("dash-latest-run")).toContainText("ยังไม่มี run");
  await expect(page.getByTestId("dash-week")).toContainText("สัปดาห์นี้ยังไม่มีแผนวิ่ง");
  await expect(page.getByTestId("dash-week").getByRole("link", { name: "วางแผนซ้อม" })).toHaveAttribute("href", "/calendar");
  await expect(page.getByTestId("lt-card")).toContainText("รู้โซนของคุณใน 1 ชั่วโมง");
  await expect(page.getByTestId("dash-next")).toContainText("ยังไม่มีแผนซ้อมที่รออยู่");
  await expect(page.getByTestId("dash-garmin")).toContainText("ยังไม่ได้เชื่อม Garmin");
  await page.getByTestId("dash-garmin").getByRole("button", { name: "เชื่อม Garmin" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(failed).toEqual([]);
});

for (const theme of themes) {
  for (const vp of viewports) {
    test(`dashboard at ${vp.name} in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.addInitScript((t) => localStorage.setItem("rg-theme", t), theme);
      const { failed } = await mock(page, full);
      await page.goto("/");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(page.getByTestId("dash-garmin")).toContainText("ซิงก์ล่าสุด");
      const shortcut = page.getByRole("link", { name: /\d{4} Wrap ✦/ });
      if (wrapYear === null) await expect(shortcut).toHaveCount(0);
      else await expect(shortcut).toHaveText(new RegExp(`${wrapYear} Wrap ✦`));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: `test-results/dashboard-${theme}-${vp.width}.png`, fullPage: true });
      expect(failed).toEqual([]);
    });
  }
}
