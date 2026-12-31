import { expect, test, type Page } from "@playwright/test";
import { raceToday } from "../src/lib/races/dates";
import { signIn } from "./cls";

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function addEvent(page: Page, name: string, date: string, meters: number) {
  const response = await page.request.post("/api/v2/race-events", {
    data: { name, firstDate: date, lastDate: date, province: "TH-20", distances: [{ meters }] },
  });
  expect(response.status()).toBe(201);
  const event: { id: string; distances: { id: string }[] } = await response.json();
  return event;
}

async function enter(page: Page, event: { id: string; distances: { id: string }[] }) {
  const response = await page.request.post("/api/v2/race-entries", { data: { eventId: event.id, distanceId: event.distances[0]!.id } });
  expect(response.status()).toBe(201);
  const entry: { id: string } = await response.json();
  return entry.id;
}

test("entering an upcoming race shows the days remaining", async ({ page }) => {
  const id = unique();
  const name = `งานหน้า ${id}`;
  await signIn(page, `race-upcoming-${id}`);
  // Far enough ahead that it never shows up on a calendar another spec is looking at.
  const event = await addEvent(page, name, raceToday(new Date(Date.now() + 200 * 86_400_000)), 10_000);

  await page.goto(`/races/${event.id}`);
  await page.getByRole("button", { name: "ลงแข่งงานนี้" }).click();
  await expect(page).toHaveURL(/\/cabinet\/entries\//);
  await expect(page.getByTestId("entry-page").locator("dl")).toContainText("อีก 200 วัน");

  await page.goto("/cabinet");
  const row = page.getByTestId("cabinet-upcoming").getByTestId("race-entry-row").filter({ hasText: name });
  await expect(row).toContainText("อีก 200 วัน");
  await expect(page.getByTestId("cabinet-past")).toHaveCount(0);
});

test("old races without a run: a result makes a PB, a DNF earns no medal", async ({ page }) => {
  const id = unique();
  const finished = `สิบโลเก่า ${id}`;
  const stopped = `ฮาล์ฟไม่จบ ${id}`;
  await signIn(page, `race-result-${id}`);
  const ten = await enter(page, await addEvent(page, finished, "2019-03-10", 10_000));
  const half = await enter(page, await addEvent(page, stopped, "2019-04-14", 21_100));
  const entryPage = page.getByTestId("entry-page");
  const fact = (label: string) => entryPage.locator("dl > div").filter({ hasText: label });

  await page.goto(`/cabinet/entries/${ten}`);
  await expect(entryPage.getByRole("link", { name: "ดูกิจกรรมวิ่ง" })).toHaveCount(0);
  await entryPage.getByRole("button", { name: "แก้ไขผล" }).click();
  const sheet = page.getByTestId("entry-sheet");
  await sheet.getByRole("combobox", { name: /^ผล/ }).selectOption("finished");
  await sheet.getByLabel("เวลาทางการ").fill("45:09");
  await sheet.getByLabel("อันดับรวม").fill("120");
  await sheet.getByLabel("อันดับตามเพศ").fill("31");
  await sheet.getByLabel("อันดับกลุ่มอายุ").fill("7");
  await sheet.getByRole("button", { name: "บันทึก" }).click();
  await expect(sheet).toBeHidden();
  await expect(fact("เวลา")).toContainText("45:09");
  await expect(fact("อันดับรวม")).toContainText("120");
  await expect(fact("อันดับตามเพศ")).toContainText("31");
  await expect(fact("อันดับกลุ่มอายุ")).toContainText("7");

  await page.goto(`/cabinet/entries/${half}`);
  await entryPage.getByRole("group", { name: "บันทึกผล" }).getByRole("button", { name: "DNF · ไม่จบ" }).click();
  await expect(fact("ผล")).toContainText("DNF");
  await expect(entryPage.getByRole("img", { name: /^เหรียญ/ })).toHaveCount(0);

  await page.goto("/cabinet");
  const past = page.getByTestId("cabinet-past").getByTestId("race-entry-row");
  const medal = past.filter({ hasText: finished });
  await expect(medal.getByRole("img", { name: "เหรียญ 10K" })).toBeVisible();
  await expect(medal).toContainText("45:09");
  await expect(medal).toContainText("PB");
  const dnf = past.filter({ hasText: stopped });
  await expect(dnf).toContainText("DNF · ไม่จบการแข่ง");
  await expect(dnf.getByRole("img", { name: /^เหรียญ/ })).toHaveCount(0);
  const pbs = page.getByTestId("cabinet-pbs").getByRole("listitem");
  await expect(pbs).toHaveCount(1);
  await expect(pbs).toContainText("10K");
  await expect(pbs).toContainText("45:09");
});

test("a sheet opened before a result was saved elsewhere changes only what was typed in it", async ({ page }) => {
  const id = unique();
  await signIn(page, `race-stale-${id}`);
  const entry = await enter(page, await addEvent(page, `งานสองแท็บ ${id}`, "2019-03-10", 10_000));
  await page.goto(`/cabinet/entries/${entry}`);
  await page.getByTestId("entry-page").getByRole("button", { name: "แก้ไขผล" }).click();
  const sheet = page.getByTestId("entry-sheet");
  // What the other tab saves while this sheet is open.
  const saved = await page.request.patch(`/api/v2/race-entries/${entry}`, { data: { status: "finished", officialTimeSeconds: 3510, rankOverall: 42 } });
  expect(saved.status()).toBe(200);
  await sheet.getByLabel("เลข BIB").fill("A123");
  await sheet.getByRole("button", { name: "บันทึก" }).click();
  await expect(sheet).toBeHidden();

  const fact = (label: string) => page.getByTestId("entry-page").locator("dl > div").filter({ hasText: label });
  await expect(fact("BIB")).toContainText("A123");
  await expect(fact("ผล")).toContainText("จบการแข่ง");
  await expect(fact("เวลา")).toContainText("58:30");
  await expect(fact("อันดับรวม")).toContainText("42");
});

test("deleting an entry names how many files go with it", async ({ page }) => {
  const id = unique();
  const name = `งานจะลบ ${id}`;
  await signIn(page, `race-delete-${id}`);
  const entry = await enter(page, await addEvent(page, name, "2019-05-12", 10_000));
  const urls: string[] = [];
  for (const file of ["a.pdf", "b.pdf"]) {
    const response = await page.request.post(`/api/v2/race-entries/${entry}/files`, {
      multipart: { file: { name: file, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF\n") } },
    });
    expect(response.status()).toBe(201);
    const stored: { url: string } = await response.json();
    urls.push(stored.url);
  }

  await page.goto(`/cabinet/entries/${entry}`);
  await page.getByRole("button", { name: "ลบการแข่งนี้" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("ไฟล์ 2 ไฟล์");
  await dialog.getByRole("button", { name: "ยกเลิก" }).click();
  await expect(page.getByTestId("race-file")).toHaveCount(2);

  await page.getByRole("button", { name: "ลบการแข่งนี้" }).click();
  await dialog.getByRole("button", { name: "ลบการแข่ง", exact: true }).click();
  await expect(page).toHaveURL(/\/cabinet$/);
  await expect(page.getByTestId("cabinet-empty")).toBeVisible();
  const toRaces = page.getByTestId("cabinet-empty").getByRole("link", { name: "เปิดงานวิ่ง" });
  await expect(page.getByTestId("cabinet-empty")).toContainText("หน้างานวิ่ง");
  await expect(toRaces).toHaveAttribute("href", "/races");
  await toRaces.click();
  await expect(page).toHaveURL(/\/races$/);
  for (const url of urls) expect((await page.request.get(url)).status()).toBe(404);
});

test("past races filter by distance", async ({ page }) => {
  const id = unique();
  const ten = `สิบโล ${id}`;
  const half = `ฮาล์ฟ ${id}`;
  await signIn(page, `race-chips-${id}`);
  await enter(page, await addEvent(page, ten, "2019-03-10", 10_000));
  await enter(page, await addEvent(page, half, "2018-04-14", 21_100));

  await page.goto("/cabinet");
  const past = page.getByTestId("cabinet-past");
  const rows = past.getByTestId("race-entry-row");
  const chips = past.getByRole("group", { name: "กรองตามระยะ" });
  await expect(rows).toHaveCount(2);
  await expect(past.getByRole("heading", { level: 3 })).toHaveText(["2562", "2561"]);
  await chips.getByRole("button", { name: "HALF" }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(half);
  await chips.getByRole("button", { name: "ทั้งหมด" }).click();
  await expect(rows).toHaveCount(2);
});

test("the cabinet opens from Home and from Runs, in the dark, with the tabs unchanged", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  const id = unique();
  await signIn(page, `race-entrances-${id}`);
  await enter(page, await addEvent(page, `${id}${"W".repeat(80)}`, "2019-03-10", 10_000));
  const tabs = page.getByRole("navigation", { name: "เมนูหลัก" }).getByRole("link");

  await page.goto("/");
  await expect(tabs).toHaveCount(6);
  await page.getByRole("link", { name: "เปิดตู้" }).click();
  const row = page.getByTestId("cabinet-past").getByTestId("race-entry-row");
  await expect(row).toBeVisible();
  await expect(tabs).toHaveCount(6);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // Dark words on a dark page would be unreadable: the text has to be the lighter of the two.
  const [text, background] = await row.evaluate((node) => {
    const light = (colour: string) => (colour.match(/[\d.]+/g) ?? []).slice(0, 3).reduce((sum, part) => sum + Number(part), 0);
    let behind: Element | null = node;
    while (behind && getComputedStyle(behind).backgroundColor === "rgba(0, 0, 0, 0)") behind = behind.parentElement;
    return [light(getComputedStyle(node).color), light(getComputedStyle(behind ?? document.documentElement).backgroundColor)];
  });
  expect(text).toBeGreaterThan(background!);

  await page.goto("/history");
  await page.getByRole("link", { name: "ตู้เหรียญ", exact: true }).click();
  await expect(page.getByTestId("cabinet")).toBeVisible();
});

test("a Race run without an event can be confirmed or given an event of the runner's choice", async ({ page }) => {
  await signIn(page, `race-unlinked-${unique()}`);
  const event = (slug: string, name: string) => ({
    id: slug, name, firstDate: "2019-06-09", lastDate: "2019-06-09", province: "TH-20", country: null, city: null, venue: null, pin: null, surface: null, link: null, cover: null, version: 1,
    distances: [{ id: `${slug}-10k`, meters: 10_000, name: null, startDate: null, startTime: null }],
  });
  const chosen = event("chosen", "งานที่ระบบเลือก");
  const other = event("other", "งานที่เลือกเอง");
  const race = (suggestion: object) => ({ raceName: null, event: null, distanceId: null, entryId: null, link: null, suggestions: [], question: null, ...suggestion });
  const run = (activityId: string, localDate: string, answer: object) => ({ activityId, localDate, distanceMeters: 10_050, timerSeconds: 3000, race: answer });
  let unlinked = [
    run("run-auto", "2019-06-09", race({ event: chosen, distanceId: "chosen-10k", link: "auto" })),
    run("run-pick", "2019-06-08", race({})),
  ];
  const confirmed: { activity: string; body: unknown }[] = [];
  await page.route("**/api/v2/race-entries", (route) => route.fulfill({
    json: { entries: [], unlinkedRaces: unlinked, pbs: [], usage: { bytes: 0, limitBytes: 1 }, cabinet: { id: "c", name: null, isPublic: false, picture: null } },
  }));
  await page.route("**/api/v2/runs/*/race", (route) => {
    const activity = new URL(route.request().url()).pathname.split("/").at(-2)!;
    confirmed.push({ activity, body: route.request().postDataJSON() });
    unlinked = unlinked.filter((item) => item.activityId !== activity);
    return route.fulfill({ json: race({}) });
  });
  await page.route("**/api/v2/race-events/search**", (route) => route.fulfill({ json: { events: [other] } }));

  await page.goto("/cabinet");
  const cards = page.getByTestId("cabinet-unlinked").getByRole("listitem");
  await expect(cards).toHaveCount(2);
  await cards.getByRole("button", { name: `ใช่ ${chosen.name}` }).click();
  await expect(cards).toHaveCount(1);
  await cards.getByRole("button", { name: "เลือกงานเอง" }).click();
  await page.getByTestId("cabinet-picker").getByRole("button", { name: new RegExp(other.name) }).click();
  await expect(page.getByTestId("cabinet-unlinked")).toHaveCount(0);
  expect(confirmed).toEqual([
    { activity: "run-auto", body: { eventId: "chosen", distanceId: "chosen-10k" } },
    { activity: "run-pick", body: { eventId: "other", distanceId: "other-10k" } },
  ]);
});
