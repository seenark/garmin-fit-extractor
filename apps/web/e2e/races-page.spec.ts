import { expect, test, type Page, type Route } from "@playwright/test";
import { dateRange } from "../src/lib/races/dates";
import type { ListedRaceEvent } from "../src/lib/races/types";
import { monthLabel } from "../src/lib/runs-list";
import { signIn } from "./cls";

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
function randomDay() {
  const day = new Date(Date.UTC(2100 + Math.floor(Math.random() * 700), Math.floor(Math.random() * 12), 1 + Math.floor(Math.random() * 28)));
  return day.toISOString().slice(0, 10);
}
const monthOfDay = (day: string) => monthLabel(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1);

async function seedEvent(page: Page, name: string, day: string, fields: Record<string, unknown> = {}) {
  const response = await page.request.post("/api/v2/race-events", {
    data: { name, firstDate: day, lastDate: day, province: "TH-20", distances: [{ meters: 10_000 }], ...fields },
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json() as { id: string }).id;
}

const listed = (name: string, fields: Partial<ListedRaceEvent> = {}): ListedRaceEvent => ({
  id: name, name, firstDate: "2999-01-12", lastDate: "2999-01-12", province: "TH-20", country: null, city: null, venue: null, pin: null, surface: null, link: null,
  cover: null, version: 1, distances: [{ id: `${name}-d`, meters: 10_000, name: null, startDate: null, startTime: null }], mine: false, past: false, ...fields,
});
const answer = (route: Route, events: ListedRaceEvent[], rest: { nextCursor?: string | null; frequentProvinces?: string[] } = {}) =>
  route.fulfill({ json: { events, nextCursor: null, today: "2999-01-01", frequentProvinces: [], ...rest } });
const mockList = (page: Page, handler: (route: Route, query: URLSearchParams) => unknown) =>
  page.route("**/api/v2/race-events/list*", (route) => handler(route, new URL(route.request().url()).searchParams));
const broken = (route: Route) => route.fulfill({ status: 500, json: { error: { code: "INTERNAL_ERROR", message: "broken" } } });

const races = (page: Page) => page.getByTestId("races");
const rows = (page: Page) => races(page).locator("a.race-row");
const names = (page: Page) => rows(page).locator(".race-row-title");
const months = (page: Page) => races(page).getByRole("heading", { level: 2 });
const search = (page: Page) => page.getByRole("searchbox", { name: "ค้นหางานวิ่ง" });
const group = (page: Page, name: string) => page.getByRole("group", { name: "กรองตามระยะ" }).getByRole("button", { name: new RegExp(`^${name}`) });
const chip = (page: Page, name: string) => page.getByRole("button", { name: `เอาตัวกรอง ${name} ออก` });
const clearFilters = (page: Page) => page.getByTestId("race-filters").getByRole("button", { name: "ล้างตัวกรอง" });
const tabBar = (page: Page) => page.getByRole("navigation", { name: "เมนูหลัก" });
const tab = (page: Page, name: string) => tabBar(page).getByRole("link", { name, exact: true });
const headerAdd = (page: Page) => page.locator("header.nav-bar").getByRole("button", { name: "เพิ่มงานวิ่ง" });
const scrollY = (page: Page) => page.evaluate(() => window.scrollY);
const sheet = (page: Page) => page.getByTestId("event-sheet");
const save = (page: Page) => sheet(page).getByRole("button", { name: "บันทึก", exact: true });
const nameField = (page: Page) => sheet(page).getByRole("textbox", { name: "ชื่องาน" });

async function chooseProvince(page: Page, ...labels: string[]) {
  await page.getByRole("button", { name: "เลือกจังหวัด" }).click();
  const chooser = page.getByTestId("province-sheet");
  for (const label of labels) await chooser.getByRole("checkbox", { name: label, exact: true }).check();
  await chooser.getByRole("button", { name: "เสร็จ" }).click();
  await expect(chooser).toHaveCount(0);
}

test("the Races tab opens on a list by month without searching, with the first row on the first screen", async ({ page }) => {
  const id = unique();
  await signIn(page, `races-open-${id}`);
  await seedEvent(page, `งานใกล้ ${id}`, new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10));
  await page.goto("/");
  await tab(page, "งานวิ่ง").click();

  await expect(page).toHaveURL(/\/races$/);
  await expect(tabBar(page).locator('[aria-current="page"]')).toHaveText("งานวิ่ง");
  await expect(page.getByRole("heading", { level: 1, name: "งานวิ่ง" })).toBeVisible();
  await expect(page.getByRole("link", { name: "ตั้งค่า" })).toBeVisible();
  await expect(months(page).first()).toHaveText(/^\S+ \d{4}$/);
  await expect(months(page).filter({ hasText: "ผ่านมาแล้ว" })).toHaveCount(0);
  const row = (await rows(page).first().boundingBox())!;
  expect(row.y + row.height).toBeLessThanOrEqual((await tabBar(page).boundingBox())!.y);
});

test("a search shows what is ahead by month, then past races latest first", async ({ page }) => {
  const id = unique(), day = randomDay();
  const ahead = `Trail ahead ${id}`, older = `Trail older ${id}`, newer = `Trail newer ${id}`;
  await signIn(page, `races-search-${id}`);
  const eventId = await seedEvent(page, ahead, day);
  await seedEvent(page, older, "2018-03-04");
  await seedEvent(page, newer, "2019-03-03");
  const entered = await page.request.post("/api/v2/race-entries", { data: { eventId } });
  expect(entered.status(), await entered.text()).toBe(201);

  await page.goto("/races");
  await expect(rows(page).first()).toBeVisible();
  const entries = await page.evaluate(() => history.length);
  await search(page).pressSequentially(id.toUpperCase());

  await expect(names(page)).toHaveText([ahead, newer, older]);
  await expect(months(page)).toHaveText([monthOfDay(day), "ผ่านมาแล้ว"]);
  await expect(rows(page).first()).toContainText(dateRange(day, day));
  await expect(rows(page).first()).toContainText("ชลบุรี · 10 กม.");
  await expect(rows(page).first()).toContainText("ลงแข่ง");
  await expect(rows(page).nth(1)).not.toContainText("ลงแข่ง");
  await expect(races(page).getByRole("status")).toHaveText("พบ 3 งาน");
  await expect(page).toHaveURL(new RegExp(`q=${id.toUpperCase()}`));
  expect(await page.evaluate(() => history.length)).toBe(entries);
});

test("the answer to an older search never replaces the newer one", async ({ page }) => {
  await signIn(page, `races-late-${unique()}`);
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  await mockList(page, async (route, query) => {
    const q = query.get("q");
    if (q === "old") { await held; return answer(route, [listed("old answer")]); }
    return answer(route, [listed(q ? "new answer" : "everything")]);
  });
  await page.goto("/races");
  await expect(names(page)).toHaveText(["everything"]);

  const asked = page.waitForRequest((request) => new URL(request.url()).searchParams.get("q") === "old");
  await search(page).fill("old");
  await asked;
  await search(page).fill("new");
  await expect(names(page)).toHaveText(["new answer"]);
  const late = page.waitForResponse((response) => new URL(response.url()).searchParams.get("q") === "old");
  release();
  await (await late).finished();
  await expect(names(page)).toHaveText(["new answer"]);
  await expect(search(page)).toHaveValue("new");
});

test("a tap right after typing opens the race and is not undone by the search", async ({ page }) => {
  const id = unique(), name = `แตะเร็ว ${id}`;
  await signIn(page, `races-tap-${id}`);
  const eventId = await seedEvent(page, name, randomDay());
  await page.goto(`/races?q=${id}`);
  await expect(names(page)).toHaveText([name]);
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  await page.route(`**/api/v2/race-events/${eventId}`, async (route) => { await held; await route.continue(); });

  await search(page).press("End");
  await search(page).pressSequentially(" x");
  await rows(page).first().click();
  // Longer than the pause after typing, with the event still loading.
  await page.waitForTimeout(600);
  release();
  await expect(page.getByTestId("event-page")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/races/${eventId}$`));
});

test("coming back to the tab later shows what another runner added meanwhile", async ({ page, browser }) => {
  const id = unique(), day = randomDay();
  await signIn(page, `races-return-${id}`);
  await seedEvent(page, `a ${id}`, day);
  await page.goto(`/races?q=${id}`);
  await expect(names(page)).toHaveText([`a ${id}`]);
  await tab(page, "Home").click();
  const other = await (await browser.newContext()).newPage();
  await signIn(other, `races-return-other-${id}`);
  await seedEvent(other, `b ${id}`, day);
  await other.context().close();

  await page.clock.setFixedTime(Date.now() + 60_000);
  await tab(page, "งานวิ่ง").click();
  await expect(names(page)).toHaveText([`a ${id}`, `b ${id}`]);
});

test("a race entered soon after a visit to Home opens, and Home shows it", async ({ page }) => {
  const id = unique(), name = `ลงเร็ว ${id}`;
  await signIn(page, `races-join-${id}`);
  await seedEvent(page, name, new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10));
  await page.goto(`/races?q=${id}`);
  await expect(names(page)).toHaveText([name]);
  // Touch, not click: a touch makes the router load Home's data twice, and one answer stays unused.
  await tab(page, "Home").tap();
  await expect(page.getByTestId("next-race").getByRole("link").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  await tab(page, "งานวิ่ง").tap();
  await rows(page).first().tap();
  await page.getByRole("button", { name: "ลงแข่งงานนี้" }).tap();
  await expect(page.getByTestId("entry-page")).toBeVisible();
  await tab(page, "Home").tap();
  await expect(page.getByTestId("next-race")).toContainText(name);
  await expect(page.getByTestId("next-race")).toContainText("ลงแข่ง");
});

test("provinces, abroad and distance groups narrow the list together, show as chips and clear at once", async ({ page }) => {
  const id = unique(), day = randomDay();
  const [bangsaen, phuket, half, abroad] = [`ก ${id}`, `ข ${id}`, `ค ${id}`, `ง ${id}`];
  await signIn(page, `races-filter-${id}`);
  await seedEvent(page, bangsaen, day);
  await seedEvent(page, phuket, day, { province: "TH-83", distances: [{ meters: 21_100 }] });
  await seedEvent(page, half, day, { distances: [{ meters: 5_000 }, { meters: 21_100 }] });
  await seedEvent(page, abroad, day, { province: null, country: "Japan", city: "Kyoto" });
  await page.goto(`/races?q=${id}`);
  await expect(names(page)).toHaveText([bangsaen, phuket, half, abroad]);

  await chooseProvince(page, "ชลบุรี");
  await expect(names(page)).toHaveText([bangsaen, half]);
  await group(page, "ฮาล์ฟ").click();
  await expect(group(page, "ฮาล์ฟ")).toHaveAttribute("aria-pressed", "true");
  await expect(group(page, "ฮาล์ฟ")).toContainText("15–25 กม.");
  await expect(names(page)).toHaveText([half]);
  await expect(chip(page, "ชลบุรี")).toBeVisible();
  await expect(chip(page, "ฮาล์ฟ")).toBeVisible();
  await expect(page).toHaveURL(/provinces=TH-20/);
  await expect(page).toHaveURL(/groups=half/);

  await chooseProvince(page, "ภูเก็ต");
  await expect(names(page)).toHaveText([phuket, half]);
  await chip(page, "ฮาล์ฟ").click();
  await chip(page, "ภูเก็ต").press("Enter");
  await expect(page.getByRole("button", { name: "เลือกจังหวัด" })).toBeFocused();
  await chooseProvince(page, "ต่างประเทศ");
  await expect(names(page)).toHaveText([bangsaen, half, abroad]);

  await clearFilters(page).click();
  await expect(names(page)).toHaveText([bangsaen, phuket, half, abroad]);
  await expect(chip(page, "ชลบุรี")).toHaveCount(0);
  await expect(clearFilters(page)).toHaveCount(0);
  await expect(search(page)).toHaveValue(id);
});

test("the runner's frequent provinces come first in the chooser, then abroad", async ({ page }) => {
  await signIn(page, `races-frequent-${unique()}`);
  await mockList(page, (route) => answer(route, [listed("งาน")], { frequentProvinces: ["TH-83", "TH-20"] }));
  await page.goto("/races");
  await expect(rows(page)).toHaveCount(1);
  await page.getByRole("button", { name: "เลือกจังหวัด" }).click();
  const choices = page.getByTestId("province-sheet").locator("label");
  await expect(choices.nth(0)).toHaveText("ภูเก็ต");
  await expect(choices.nth(1)).toHaveText("ชลบุรี");
  await expect(choices.nth(2)).toHaveText("ต่างประเทศ");
  await expect(choices).toHaveCount(78);
});

test("back from an event returns to the same filters, rows and place, and the tab resumes and pops", async ({ page }) => {
  const id = unique(), day = randomDay();
  const all = Array.from({ length: 12 }, (_, n) => `งาน ${String(n + 1).padStart(2, "0")} ${id}`);
  await signIn(page, `races-back-${id}`);
  for (const name of all) await seedEvent(page, name, day);
  await page.goto(`/races?q=${id}&groups=10k`);
  await expect(names(page)).toHaveText(all);

  const target = rows(page).nth(9);
  await target.evaluate((node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
  const place = await scrollY(page);
  expect(place).toBeGreaterThan(300);
  await target.click();
  await expect(page.getByTestId("event-page")).toContainText(all[9]!);
  await expect(tabBar(page).locator('[aria-current="page"]')).toHaveText("งานวิ่ง");
  const eventUrl = page.url();
  await page.goBack();

  await expect(names(page)).toHaveText(all);
  await expect(search(page)).toHaveValue(id);
  await expect(chip(page, "10K")).toBeVisible();
  await expect.poll(async () => Math.abs(await scrollY(page) - place)).toBeLessThanOrEqual(2);

  await rows(page).nth(9).click();
  await expect(page).toHaveURL(eventUrl);
  await tab(page, "LT").click();
  await expect(page).toHaveURL(/\/lt$/);
  await tab(page, "งานวิ่ง").click();
  await expect(page).toHaveURL(eventUrl);
  await tab(page, "งานวิ่ง").click();
  await expect(page).toHaveURL(/\/races$/);
  await expect(rows(page).first()).toBeVisible();
  await page.evaluate(() => { document.body.style.minHeight = "4000px"; window.scrollTo({ top: 800, behavior: "instant" }); });
  await tab(page, "งานวิ่ง").click();
  await expect.poll(() => scrollY(page)).toBe(0);
});

test("an event edited from the list shows its new name on the way back", async ({ page }) => {
  const id = unique(), day = randomDay(), before = `ชื่อเดิม ${id}`, after = `ชื่อใหม่ ${id}`;
  await signIn(page, `races-edit-${id}`);
  await seedEvent(page, before, day);
  await page.goto(`/races?q=${id}`);
  await rows(page).first().click();
  await page.getByRole("button", { name: "เมนูเพิ่มเติม" }).click();
  await page.getByTestId("event-actions-sheet").getByRole("menuitem", { name: "แก้ไขงาน", exact: true }).click();
  await nameField(page).fill(after);
  await save(page).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByTestId("event-page").getByRole("heading", { name: after }).first()).toBeVisible();

  await page.goBack();
  await expect(names(page)).toHaveText([after]);
});

test("scrolling loads the next page; a page that fails keeps the rows and can be retried", async ({ page }) => {
  await signIn(page, `races-more-${unique()}`);
  let failing = true;
  await mockList(page, (route, query) => {
    if (query.get("cursor") !== "two") return answer(route, Array.from({ length: 20 }, (_, n) => listed(`งาน ${n + 1}`)), { nextCursor: "two" });
    return failing ? broken(route) : answer(route, [listed("งาน 21")]);
  });
  await page.goto("/races");
  await expect(rows(page)).toHaveCount(20);
  await rows(page).last().scrollIntoViewIfNeeded();
  await expect(races(page).getByRole("alert")).toBeVisible();
  await expect(rows(page)).toHaveCount(20);

  failing = false;
  await races(page).getByRole("button", { name: "ลองใหม่" }).click();
  await expect(rows(page)).toHaveCount(21);
  await expect(races(page).getByRole("alert")).toHaveCount(0);
});

test("a first page that fails says so and can be retried", async ({ page }) => {
  await signIn(page, `races-fail-${unique()}`);
  let failing = true;
  await mockList(page, (route) => (failing ? broken(route) : answer(route, [listed("งานกลับมา")])));
  await page.goto("/races");
  await expect(races(page).getByRole("alert")).toBeVisible();
  failing = false;
  await races(page).getByRole("button", { name: "ลองใหม่" }).click();
  await expect(names(page)).toHaveText(["งานกลับมา"]);
});

test("when nothing matches the runner clears the filters, or adds the race and lands on its page", async ({ page }) => {
  const id = unique(), day = randomDay(), name = `งานที่หายไป ${id}`;
  await signIn(page, `races-add-${id}`);
  await page.goto(`/races?q=${id}&groups=ultra`);
  await expect(races(page).getByRole("status")).toHaveText("ไม่พบงานที่ตรงกับการค้นหา");
  await races(page).locator(".race-actions").getByRole("button", { name: "ล้างตัวกรอง" }).click();
  await expect(page).not.toHaveURL(/groups=/);
  await expect(races(page).getByRole("status")).toHaveText("ไม่พบงานที่ตรงกับการค้นหา");

  await races(page).getByRole("button", { name: "เพิ่มงานวิ่ง" }).click();
  await expect(sheet(page).getByLabel("วันแข่ง")).toHaveValue("");
  await nameField(page).fill(name);
  await sheet(page).getByLabel("วันแข่ง").fill(day);
  await sheet(page).getByLabel("จังหวัด").selectOption("TH-20");
  await sheet(page).getByRole("button", { name: "10 กม.", exact: true }).click();
  await save(page).click();

  await expect(page).toHaveURL(/\/races\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("event-page").getByRole("heading", { name }).first()).toBeVisible();
  await page.goBack();
  await expect(names(page)).toHaveText([name]);
});

test("an empty library says so and offers to add; offline, adding is disabled with the reason", async ({ page, context }) => {
  await signIn(page, `races-empty-${unique()}`);
  await mockList(page, (route) => answer(route, []));
  await page.goto("/races");
  await expect(races(page).getByRole("status")).toHaveText("ยังไม่มีงานวิ่งที่กำลังจะมาถึง");
  await expect(races(page).getByRole("button", { name: "ล้างตัวกรอง" })).toHaveCount(0);
  await headerAdd(page).click();
  await expect(sheet(page)).toBeVisible();
  await sheet(page).getByRole("button", { name: "ยกเลิก" }).click();
  await expect(sheet(page)).toHaveCount(0);

  await context.setOffline(true);
  for (const button of [headerAdd(page), races(page).getByRole("button", { name: "เพิ่มงานวิ่ง" })]) {
    await expect(button).toBeDisabled();
    await expect(button).toHaveAttribute("title", /\S/);
  }
});

test("unknown values in the address are dropped without an error", async ({ page }) => {
  const id = unique(), name = `งานลิงก์ ${id}`;
  await signIn(page, `races-url-${id}`);
  await seedEvent(page, name, randomDay());
  await page.goto(`/races?q=${id}&provinces=TH-99,TH-20&groups=mile,10k`);

  await expect(names(page)).toHaveText([name]);
  await expect(chip(page, "ชลบุรี")).toBeVisible();
  await expect(chip(page, "10K")).toBeVisible();
  await expect(page.getByTestId("race-filters").getByRole("button", { name: /^เอาตัวกรอง/ })).toHaveCount(2);
  await expect(races(page).getByRole("alert")).toHaveCount(0);
});

for (const width of [390, 320]) {
  test(`a very long name and six tabs fit a ${width} px screen`, async ({ page }) => {
    const id = unique(), name = `${id}${"W".repeat(100)}`.slice(0, 100);
    await page.setViewportSize({ width, height: 844 });
    await signIn(page, `races-fit-${width}-${id}`);
    await seedEvent(page, name, randomDay());
    await page.goto(`/races?q=${id}&provinces=TH-20,TH-83,TH-10,TH-50,abroad&groups=5k,10k,half,marathon,ultra`);

    await expect(names(page)).toHaveText([name]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(await rows(page).first().evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
    const links = tabBar(page).getByRole("link");
    await expect(links).toHaveCount(6);
    for (const link of await links.all()) {
      const box = (await link.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(await link.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
    }
  });
}

test("past races are listed by month, newest first, and back from one returns to the same place in them", async ({ page }) => {
  const id = unique();
  const old = Array.from({ length: 12 }, (_, n) => `เก่า ${String(n + 1).padStart(2, "0")} ${id}`);
  const days = old.map((_, n) => `20${n < 6 ? "19-03" : "18-11"}-${String(28 - n).padStart(2, "0")}`);
  await signIn(page, `races-past-${id}`);
  const ids: string[] = [];
  for (const [n, name] of old.entries()) ids.push(await seedEvent(page, name, days[n]!));
  await seedEvent(page, `ข้างหน้า ${id}`, randomDay());
  const entered = await page.request.post("/api/v2/race-entries", { data: { eventId: ids[0] } });
  expect(entered.status(), await entered.text()).toBe(201);

  await page.goto("/races");
  const when = (name: string) => page.getByRole("radio", { name });
  await expect(when("กำลังจะมา")).toBeChecked();
  const entries = await page.evaluate(() => history.length);
  await when("ผ่านมาแล้ว").click();
  await expect(page).toHaveURL(/\?when=past$/);
  await search(page).fill(id);
  await expect(names(page)).toHaveText(old);
  await expect(months(page)).toHaveText([monthOfDay(days[0]!), monthOfDay(days[6]!)]);
  await expect(rows(page).first()).toContainText("ลงแข่ง");
  await expect(rows(page).nth(1)).not.toContainText("ลงแข่ง");
  expect(await page.evaluate(() => history.length)).toBe(entries);
  await page.screenshot({ path: "../../test-results/races-past/list.png" });

  await rows(page).nth(9).evaluate((node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
  const place = await scrollY(page);
  expect(place).toBeGreaterThan(300);
  await page.screenshot({ path: "../../test-results/races-past/list-scrolled.png" });
  await rows(page).nth(9).click();
  await expect(page.getByTestId("event-page")).toBeVisible();
  await page.goBack();
  await expect(names(page)).toHaveText(old);
  await expect(when("ผ่านมาแล้ว")).toBeChecked();
  await expect.poll(async () => Math.abs(await scrollY(page) - place)).toBeLessThanOrEqual(2);

  await tab(page, "งานวิ่ง").click();
  await tab(page, "Home").click();
  await tab(page, "งานวิ่ง").click();
  await expect(when("ผ่านมาแล้ว")).toBeChecked();
  await rows(page).first().click();
  await tab(page, "งานวิ่ง").click();
  await expect(page).toHaveURL(/\/races$/);
  await expect(when("กำลังจะมา")).toBeChecked();
});

test("the past list never shows what is ahead while it loads, and says so when it is empty", async ({ page }) => {
  await signIn(page, `races-past-empty-${unique()}`);
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  await mockList(page, async (route, query) => {
    if (query.get("when") !== "past") return answer(route, [listed("ข้างหน้า")]);
    await held;
    return answer(route, []);
  });
  await page.goto("/races");
  await expect(names(page)).toHaveText(["ข้างหน้า"]);
  await page.getByRole("radio", { name: "ผ่านมาแล้ว" }).click();
  await expect(races(page).getByRole("status")).toHaveText("กำลังโหลด…");
  await expect(rows(page)).toHaveCount(0);
  release();
  await expect(races(page).getByRole("status")).toHaveText("ยังไม่มีงานวิ่งที่ผ่านมาแล้ว");
  await expect(races(page).getByRole("button", { name: "เพิ่มงานวิ่ง" })).toBeVisible();
  await page.screenshot({ path: "../../test-results/races-past/empty.png" });
});
