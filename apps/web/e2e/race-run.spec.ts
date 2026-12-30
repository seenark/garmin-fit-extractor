import { expect, test, type Page } from "@playwright/test";
import type { RaceEvent, RunRace } from "../src/lib/races/types";
import type { RunDetail } from "../src/lib/runs-types";
import { layoutShiftSources, observeLayoutShifts, settledCls } from "./cls";

// The `งานวิ่ง` part of the run page, API mocked: matching itself is covered by apps/api/tests/race_matching_http.rs.
const id = "88888888-8888-4888-8888-888888888888";
const point = (t: number) => ({ elapsedSeconds: t, distanceMeters: t * 3, paceSecondsPerKm: 300, heartRateBpm: 148, powerWatts: null, cadenceStepsPerMinute: null, altitudeMeters: 100 });
const detail = (runType: "Race" | "Easy"): RunDetail => ({
  id, startTime: "2026-11-28T23:00:00Z", endTime: null, sourceUnavailable: false, revisionId: "revision-one", runType, runTypeId: runType.toLowerCase(),
  summary: { distanceMeters: 10_050, timerTimeSeconds: 3000, elapsedTimeSeconds: 3050, movingTimeSeconds: null, averageSpeedMps: 3.3, averagePaceSecondsPerKm: 300, averageHeartRateBpm: 148, averagePowerWatts: null, averageCadenceStepsPerMinute: null },
  processing: { status: "ready", stale: false, updateFailed: false, errorCode: null },
  localDate: "2026-11-29", matchedWorkout: null, routeShape: null,
  view: { laps: [], timerEvents: [], series: { gapSeconds: 5, originalCount: 3, lines: [[point(0), point(60), point(120)]] }, deviceReportedThresholds: [], warnings: [] },
});

const event = (slug: string, name: string): RaceEvent => ({
  id: slug, name, firstDate: "2026-11-29", lastDate: "2026-11-29", province: "TH-20", country: null, city: null, venue: null, pin: null, surface: "road", link: null, cover: null, version: 1,
  distances: [{ id: `${slug}-10k`, meters: 10_000, name: null, startDate: null, startTime: null }],
});
const bangsaen = event("bangsaen", "บางแสน 10");
const pattaya = event("pattaya", "พัทยา ไนท์รัน");
const none: RunRace = { raceName: null, event: null, distanceId: null, entryId: null, link: null, suggestions: [], question: null };
const eventName = { name: bangsaen.name, source: "event" as const };
const chosen: RunRace = { ...none, raceName: eventName, event: bangsaen, distanceId: "bangsaen-10k", link: "auto" };
const confirmed: RunRace = { ...chosen, link: "confirmed", entryId: "entry-one" };

interface Mock {
  runType?: "Race" | "Easy";
  race: RunRace;
  /** The runner's entry already holds another run. */
  taken?: boolean;
  /** Holds the race answer back until it settles. */
  hold?: Promise<void>;
}

async function open(page: Page, { runType = "Race", race, taken = false, hold }: Mock) {
  let current = race;
  let type = runType;
  const writes: { method: string; path: string; body: unknown }[] = [];
  await page.route("**/api/v2/**", (route) => route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: "x" } } }));
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route(`**/api/v2/runs/${id}`, (route) => route.fulfill({ json: detail(type) }));
  await page.route(`**/api/v2/runs/${id}/race`, async (route) => {
    const request = route.request();
    const method = request.method();
    if (method === "GET") {
      await hold;
      return route.fulfill({ json: current });
    }
    const body = method === "PUT" ? request.postDataJSON() as { eventId: string; replace?: boolean } : null;
    writes.push({ method, path: "race", body });
    if (!body) current = { ...none };
    else if (taken && !body.replace) return route.fulfill({ status: 409, json: { error: { code: "RACE_ENTRY_HAS_RUN", message: "x" } } });
    else {
      // Confirming a run that is not a Race sets its Run Type too.
      type = "Race";
      const picked = [bangsaen, pattaya].find((e) => e.id === body.eventId)!;
      current = { ...confirmed, event: picked, distanceId: `${picked.id}-10k`, raceName: { name: picked.name, source: "event" } };
    }
    return route.fulfill({ json: current });
  });
  await page.route(`**/api/v2/runs/${id}/race-name`, (route) => {
    const body = route.request().postDataJSON() as { raceName: string | null };
    writes.push({ method: "PUT", path: "race-name", body });
    const raceName = body.raceName === null ? eventName : { name: body.raceName, source: "own" as const };
    current = { ...current, raceName };
    return route.fulfill({ json: { raceName } });
  });
  await page.goto(`/extractions/${id}`);
  return writes;
}

const section = (page: Page) => page.getByTestId("run-race");
const eventLink = (page: Page, name: string) => section(page).getByRole("link", { name: new RegExp(name) });
const button = (page: Page, name: string) => section(page).getByRole("button", { name, exact: true });

test("an event the app chose is marked as such until the runner confirms it", async ({ page }) => {
  const writes = await open(page, { race: chosen });
  await expect(eventLink(page, bangsaen.name)).toHaveAttribute("href", /\/races\/bangsaen/);
  await expect(section(page)).toContainText("ระบบเลือกให้");
  await button(page, "ใช่ งานนี้").click();

  await expect(section(page).getByRole("link", { name: "ดูการแข่งของฉัน" })).toHaveAttribute("href", /\/cabinet\/entries\/entry-one/);
  await expect(section(page)).not.toContainText("ระบบเลือกให้");
  expect(writes).toEqual([{ method: "PUT", path: "race", body: { eventId: "bangsaen", distanceId: "bangsaen-10k" } }]);
});

test("turning down the app's choice leaves the run without an event", async ({ page }) => {
  const writes = await open(page, { race: chosen });
  await button(page, "ไม่ใช่").click();
  await expect(section(page)).toContainText("ยังไม่ได้เลือกงานวิ่ง");
  expect(writes).toEqual([{ method: "DELETE", path: "race", body: null }]);
});

test("suggestions say why, and tapping one confirms it", async ({ page }) => {
  const writes = await open(page, {
    race: { ...none, suggestions: [{ event: bangsaen, distanceId: "bangsaen-10k", reasons: ["วันตรงกัน"] }, { event: pattaya, distanceId: "pattaya-10k", reasons: ["จังหวัดตรงกัน"] }] },
  });
  const suggestions = section(page).getByRole("list", { name: "งานที่อาจใช่" });
  await expect(suggestions.getByRole("button", { name: new RegExp(`${bangsaen.name}.*วันตรงกัน`) })).toBeVisible();
  await suggestions.getByRole("button", { name: new RegExp(pattaya.name) }).click();

  await expect(eventLink(page, pattaya.name)).toBeVisible();
  await expect(suggestions).toHaveCount(0);
  expect(writes).toEqual([{ method: "PUT", path: "race", body: { eventId: "pattaya", distanceId: "pattaya-10k" } }]);
});

const question = { ...none, question: { event: bangsaen, distanceId: "bangsaen-10k" } };

test("a run that is not a Race is only asked about a strong match, and yes makes it one", async ({ page }) => {
  const writes = await open(page, { runType: "Easy", race: question });
  const asked = page.getByTestId("run-race-question");
  await expect(asked).toContainText(`นี่คืองาน ${bangsaen.name} ใช่ไหม`);
  await expect(section(page)).toHaveCount(0);
  await asked.getByRole("button", { name: "ใช่ งานนี้" }).click();

  await expect(eventLink(page, bangsaen.name)).toBeVisible();
  await expect(asked).toHaveCount(0);
  expect(writes).toEqual([{ method: "PUT", path: "race", body: { eventId: "bangsaen", distanceId: "bangsaen-10k" } }]);
});

test("answering no removes the question and shows no race section", async ({ page }) => {
  const writes = await open(page, { runType: "Easy", race: question });
  const asked = page.getByTestId("run-race-question");
  await asked.getByRole("button", { name: "ไม่ใช่" }).click();
  await expect(asked).toHaveCount(0);
  await expect(section(page)).toHaveCount(0);
  expect(writes).toEqual([{ method: "DELETE", path: "race", body: null }]);
});

test("a Race with nothing to offer lets the runner pick or add an event", async ({ page }) => {
  await open(page, { race: none });
  await expect(section(page)).toContainText("ยังไม่ได้เลือกงานวิ่ง");
  await expect(button(page, "เลือกงานเอง")).toBeEnabled();
  await expect(button(page, "เพิ่มงานใหม่")).toBeEnabled();
});

test("a confirmed event can be unlinked", async ({ page }) => {
  const writes = await open(page, { race: confirmed });
  await expect(eventLink(page, bangsaen.name)).toBeVisible();
  await expect(button(page, "ใช่ งานนี้")).toHaveCount(0);
  await button(page, "เลิกผูกงาน").click();
  await expect(section(page)).toContainText("ยังไม่ได้เลือกงานวิ่ง");
  // The entry may be gone with the link.
  await expect(section(page).getByRole("link", { name: "ดูการแข่งของฉัน" })).toHaveCount(0);
  expect(writes).toEqual([{ method: "DELETE", path: "race", body: null }]);
});

test("the runner's own name is saved, and clearing it brings the event's back", async ({ page }) => {
  const writes = await open(page, { race: confirmed });
  const own = section(page).getByLabel("ชื่อที่ใช้เฉพาะคุณ");
  await expect(own).toHaveValue("");
  await expect(own).toHaveAttribute("placeholder", bangsaen.name);
  await own.fill("สนามแรกของฉัน");
  await own.press("Enter");
  await expect.poll(() => writes.length).toBe(1);
  await expect(own).toHaveValue("สนามแรกของฉัน");

  await own.fill("");
  await own.press("Enter");
  await expect.poll(() => writes.length).toBe(2);
  await expect(own).toHaveValue("");
  await expect(own).toHaveAttribute("placeholder", bangsaen.name);
  expect(writes.map((write) => write.body)).toEqual([{ raceName: "สนามแรกของฉัน" }, { raceName: null }]);
});

test("taking the place of the entry's other run is asked first", async ({ page }) => {
  const writes = await open(page, { race: chosen, taken: true });
  await button(page, "ใช่ งานนี้").click();
  const replace = page.getByRole("dialog", { name: "แทนกิจกรรมเดิมไหม" });
  await replace.getByRole("button", { name: "ยกเลิก" }).click();
  await expect(replace).toHaveCount(0);
  await expect(section(page)).toContainText("ระบบเลือกให้");
  expect(writes).toHaveLength(1);

  await button(page, "ใช่ งานนี้").click();
  await replace.getByRole("button", { name: "ใช้กิจกรรมนี้แทน" }).click();
  await expect(section(page).getByRole("link", { name: "ดูการแข่งของฉัน" })).toBeVisible();
  await expect(replace).toHaveCount(0);
  expect(writes.at(-1)!.body).toEqual({ eventId: "bangsaen", distanceId: "bangsaen-10k", replace: true });
});

for (const [state, race] of [["a chosen event", chosen], ["suggestions", { ...none, suggestions: [{ event: bangsaen, distanceId: "bangsaen-10k", reasons: ["วันตรงกัน"] }] }]] as const) {
  test(`${state} arriving late moves nothing`, async ({ page }) => {
    const answer = Promise.withResolvers<void>();
    await observeLayoutShifts(page);
    await open(page, { race, hold: answer.promise });
    await expect(section(page)).toContainText("กำลังโหลดงานวิ่ง…");
    const below = page.locator('[data-testid="run-race"] ~ *').first();
    await expect(below).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await settledCls(page, 500);
    const top = (await below.boundingBox())!.y;
    await page.evaluate(() => { Object.assign(window, { __cls: 0, __shifts: [] }); });

    answer.resolve();
    await expect(section(page)).toContainText(bangsaen.name);
    expect(await settledCls(page, 500), JSON.stringify(await layoutShiftSources(page))).toBeLessThanOrEqual(0.01);
    expect((await below.boundingBox())!.y).toBe(top);
  });
}

test("an event is found by name in the picker and choosing it confirms it", async ({ page }) => {
  const writes = await open(page, { race: none });
  const asked: (string | null)[] = [];
  await page.route("**/api/v2/race-events/search**", (route) => {
    const q = new URL(route.request().url()).searchParams.get("q");
    asked.push(q);
    return route.fulfill({ json: { events: q === "พัทยา" ? [pattaya] : [] } });
  });
  await button(page, "เลือกงานเอง").click();
  const picker = page.getByTestId("run-race-picker");
  await picker.getByRole("searchbox", { name: "ค้นหางานวิ่ง" }).fill("พัทยา");
  await picker.getByRole("button", { name: new RegExp(pattaya.name) }).click();

  await expect(eventLink(page, pattaya.name)).toBeVisible();
  expect(asked).toContain("พัทยา");
  expect(writes).toEqual([{ method: "PUT", path: "race", body: { eventId: "pattaya", distanceId: "pattaya-10k" } }]);
});
