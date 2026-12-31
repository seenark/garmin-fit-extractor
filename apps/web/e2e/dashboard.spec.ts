import { expect, test, type Page } from "@playwright/test";
import { dateRange, raceToday } from "../src/lib/races/dates";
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
  next?: unknown; entries?: unknown[];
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
  await page.route("**/api/v2/race-entries", (route) => route.fulfill({ json: { entries: data.entries ?? [], unlinkedRaces: [], pbs: [], usage: { bytes: 0, limitBytes: 1 }, cabinet: { id: "c", name: null, isPublic: false, picture: null } } }));
  await page.route("**/api/v2/race-events/next", (route) => route.fulfill({ json: { next: data.next ?? null } }));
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

const EVENT_ID = "77777777-7777-4777-8777-777777777777";
const ENTRY_ID = "88888888-8888-4888-8888-888888888888";
const raceDay = (offset: number) => raceToday(new Date(Date.now() + offset * 86_400_000));
const distance = (id: string, meters: number) => ({ id, meters, name: null, startDate: null, startTime: null });
const raceEvent = (changes: Record<string, unknown> = {}) => ({
  id: EVENT_ID, name: "บางแสน ฮาล์ฟมาราธอน", firstDate: raceDay(12), lastDate: raceDay(12), province: "TH-20", country: null, city: null,
  venue: null, pin: null, surface: null, link: null, cover: null, version: 1, distances: [distance("d21", 21_100), distance("d10", 10_000)], ...changes,
});
const raceEntry = (id: string, name: string, status: string, date: string) => ({
  id, event: raceEvent({ name, firstDate: date, lastDate: date }), distance: null, raceDate: date, status, activityId: null, timeSeconds: null, timeSource: null, files: [], isPb: false,
  distanceId: null, bib: null, officialTimeSeconds: null, rankOverall: null, rankGender: null, rankAgeGroup: null, isPublic: false, showBib: false, showBeforeRace: false, coverFileId: null,
});
const near = (changes: Record<string, unknown> = {}) => ({ reason: "near", event: raceEvent(changes), entry: null });
const anywhere = (changes: Record<string, unknown> = {}) => ({ reason: "anywhere", event: raceEvent(changes), entry: null });
const entered = { reason: "entered", event: raceEvent({ firstDate: raceDay(10), lastDate: raceDay(11) }), entry: { id: ENTRY_ID, raceDate: raceDay(11) } };

for (const [next, days, href] of [[entered, "อีก 11 วัน", `/cabinet/entries/${ENTRY_ID}`], [near(), "อีก 12 วัน", `/races/${EVENT_ID}`], [anywhere(), "อีก 12 วัน", `/races/${EVENT_ID}`]] as const) {
  test(`the race card says what the ${next.reason} race is and where it leads`, async ({ page }) => {
    await mock(page, { ...full, next });
    await page.goto("/");
    const card = page.getByTestId("next-race");
    await expect(card).toContainText("บางแสน ฮาล์ฟมาราธอน");
    await expect(card).toContainText(dateRange(next.event.firstDate, next.event.lastDate));
    await expect(card).toContainText("ชลบุรี");
    await expect(card).toContainText("10 · 21.1 กม.");
    await expect(card.getByText(days, { exact: true })).toBeVisible();
    await expect(card.getByText("ใกล้ที่คุณวิ่งบ่อย")).toHaveCount(next.reason === "near" ? 1 : 0);
    await expect(card.getByText("ลงแข่ง", { exact: true })).toHaveCount(next.reason === "entered" ? 1 : 0);
    await expect(card.getByRole("link", { name: /บางแสน/ })).toHaveAttribute("href", href);
    await expect(card.getByRole("link", { name: "ดูงานทั้งหมด" })).toHaveAttribute("href", "/races");
  });
}

test("a race today says so, and one of several days that has begun is under way", async ({ page }) => {
  await mock(page, { ...full, next: anywhere({ firstDate: raceDay(0), lastDate: raceDay(0) }) });
  await page.goto("/");
  await expect(page.getByTestId("next-race").getByText("วันนี้", { exact: true })).toBeVisible();

  await page.route("**/api/v2/race-events/next", (route) => route.fulfill({ json: { next: anywhere({ firstDate: raceDay(-1), lastDate: raceDay(1) }) } }));
  await page.reload();
  await expect(page.getByTestId("next-race").getByText("กำลังจัดอยู่")).toBeVisible();
});

test("an empty library offers to add a race and opens the new one", async ({ page, context }) => {
  await mock(page, empty);
  await page.route("**/api/v2/race-events/similar", (route) => route.fulfill({ json: { events: [] } }));
  await page.route("**/api/v2/race-events", (route) => route.fulfill({ json: raceEvent() }));
  await page.route(`**/api/v2/race-events/${EVENT_ID}`, (route) => route.fulfill({ json: { event: raceEvent(), entry: null, canEditDirectly: false, canModerate: false, proposal: null, runners: [] } }));
  await page.goto("/");
  const card = page.getByTestId("next-race");
  await expect(card).toContainText("ยังไม่มีงานที่กำลังจะมา");
  const add = card.getByRole("button", { name: "เพิ่มงานวิ่ง" });

  await context.setOffline(true);
  await expect(add).toBeDisabled();
  await expect(add).toHaveAttribute("title", "ใช้ไม่ได้ขณะออฟไลน์");
  await context.setOffline(false);

  await add.click();
  const sheet = page.getByTestId("event-sheet");
  await expect(sheet.getByLabel("วันแข่ง", { exact: true })).toHaveValue("");
  await sheet.getByLabel("ชื่องาน").fill("บางแสน ฮาล์ฟมาราธอน");
  await sheet.getByLabel("วันแข่ง", { exact: true }).fill(raceDay(12));
  await sheet.getByLabel("จังหวัด").selectOption("TH-20");
  await sheet.getByRole("button", { name: "10 กม." }).click();
  await sheet.getByRole("button", { name: "บันทึก" }).click();
  await expect(page).toHaveURL(new RegExp(`/races/${EVENT_ID}$`));
});

test("a race card that cannot load says so and the rest of home works", async ({ page }) => {
  await mock(page, full);
  await page.route("**/api/v2/race-events/next", (route) => route.fulfill({ status: 500, json: { error: { code: "REQUEST_FAILED", message: "x" } } }));
  await page.goto("/");
  const card = page.getByTestId("next-race");
  await expect(card.getByRole("alert")).toContainText("โหลดงานวิ่งไม่สำเร็จ");
  await expect(card.getByRole("link", { name: "ดูงานทั้งหมด" })).toBeVisible();
  await expect(page.getByTestId("dash-garmin")).toContainText("ซิงก์ล่าสุด");
  await page.getByTestId("dash-run-link").click();
  await expect(page).toHaveURL(new RegExp(`/extractions/${RUN_ID}`));
});

test("tapping the runner's own race opens the entry and back returns to วันนี้", async ({ page }) => {
  await mock(page, { ...full, next: entered, entries: [raceEntry(ENTRY_ID, "บางแสน ฮาล์ฟมาราธอน", "planned", raceDay(11))] });
  await page.goto("/");
  await page.getByTestId("next-race").getByRole("link", { name: /บางแสน/ }).click();
  await expect(page.getByTestId("entry-page")).toBeVisible();
  await page.getByRole("link", { name: "กลับไปหน้าแรก" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId("next-race")).toContainText("บางแสน");

  await page.goto(`/cabinet/entries/${ENTRY_ID}`);
  await expect(page.getByRole("link", { name: "กลับไปตู้เหรียญ" })).toBeVisible();
});

test("tapping another race opens its page and back returns to วันนี้; ดูงานทั้งหมด opens the races tab", async ({ page }) => {
  await mock(page, { ...full, next: near() });
  await page.route(`**/api/v2/race-events/${EVENT_ID}`, (route) => route.fulfill({ json: { event: raceEvent(), entry: null, canEditDirectly: false, canModerate: false, proposal: null, runners: [] } }));
  await page.route("**/api/v2/race-events/list*", (route) => route.fulfill({ json: { events: [], nextCursor: null, today: raceDay(0), frequentProvinces: [] } }));
  await page.goto("/");
  await page.getByTestId("next-race").getByRole("link", { name: /บางแสน/ }).click();
  await expect(page).toHaveURL(new RegExp(`/races/${EVENT_ID}$`));
  await page.locator(".nav-bar .navbar-back").click();
  await expect(page).toHaveURL(/\/$/);

  await page.getByTestId("next-race").getByRole("link", { name: "ดูงานทั้งหมด" }).click();
  await expect(page).toHaveURL(/\/races(\?|$)/);
});

for (const [state, answer, text] of [
  ["ready", { json: { next: near({ name: "งานที่มาช้า" }) } }, "งานที่มาช้า"],
  ["empty", { json: { next: null } }, "ยังไม่มีงานที่กำลังจะมา"],
  ["failed", { status: 500, json: { error: { code: "REQUEST_FAILED", message: "x" } } }, "โหลดงานวิ่งไม่สำเร็จ"],
] as const) {
  test(`a late ${state} race answer holds nothing back and moves nothing`, async ({ page }) => {
    await mock(page, full);
    const { promise: released, resolve: release } = Promise.withResolvers<void>();
    await page.route("**/api/v2/race-events/next", async (route) => { await released; await route.fulfill(answer); });
    await page.goto("/");
    await expect(page.getByTestId("dash-garmin")).toContainText("ซิงก์ล่าสุด");
    const card = page.getByTestId("next-race");
    await expect(card.getByRole("status")).toBeVisible();
    const boxes = () => Promise.all([card.boundingBox(), page.getByTestId("dash-week").boundingBox()]);
    await page.evaluate(() => document.fonts.ready);
    const [cardBefore, heroBefore] = await boxes();
    expect(heroBefore!.y + heroBefore!.height).toBeLessThanOrEqual(844);
    release();
    await expect(card).toContainText(text);
    const [cardAfter, heroAfter] = await boxes();
    expect(cardAfter).toEqual(cardBefore);
    expect(heroAfter).toEqual(heroBefore);
  });
}

for (const width of [390, 320]) {
  test(`a very long race name stays within two lines at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const name = `${"งานวิ่งการกุศลเฉลิมพระเกียรติ".repeat(4)} ${"Supercalifragilistic".repeat(4)}`;
    await mock(page, { ...full, next: near({ name, firstDate: raceDay(-1), lastDate: raceDay(40) }) });
    await page.goto("/");
    const title = page.getByTestId("next-race").locator(".next-race-name");
    await expect(title).toBeVisible();
    expect(await title.evaluate((el) => {
      const style = getComputedStyle(el);
      return el.getBoundingClientRect().height - parseFloat(style.paddingTop) <= parseFloat(style.lineHeight) * 2 + 1;
    })).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const body = await page.getByTestId("next-race").locator(".next-race-body").boundingBox();
    const status = await page.getByTestId("next-race").locator(".next-race-status").boundingBox();
    expect(status!.y + status!.height).toBeLessThanOrEqual(body!.y + body!.height);
  });
}

test("the cabinet section shows the latest medal, not the race ahead", async ({ page }) => {
  await mock(page, { ...full, entries: [
    raceEntry("a", "งานข้างหน้า", "planned", raceDay(20)),
    raceEntry("b", "เหรียญเก่า", "finished", raceDay(-90)),
    raceEntry("c", "เหรียญล่าสุด", "finished", raceDay(-5)),
  ] });
  await page.goto("/");
  const rows = page.getByTestId("dash-cabinet").getByTestId("race-entry-row");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("เหรียญล่าสุด");
});

test("a cabinet with a race ahead but no finished one has no medal yet", async ({ page }) => {
  await mock(page, { ...full, entries: [raceEntry("a", "งานข้างหน้า", "planned", raceDay(20))] });
  await page.goto("/");
  await expect(page.getByTestId("dash-cabinet")).toContainText("ยังไม่มีเหรียญ");
  await expect(page.getByTestId("dash-cabinet").getByTestId("race-entry-row")).toHaveCount(0);
});
