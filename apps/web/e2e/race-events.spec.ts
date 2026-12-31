import { expect, test, type APIRequestContext, type Browser, type Locator, type Page } from "@playwright/test";
import { dateRange } from "../src/lib/races/dates";
import { signIn } from "./cls";
import { mockTiles } from "./map-tiles";

// Runs against the real API. The library is shared by every account and every test, so each test has its own names and day.
const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
/** A day centuries away, so no other test's event is on it or next to it. */
function randomDay() {
  const day = new Date(Date.UTC(2100 + Math.floor(Math.random() * 700), Math.floor(Math.random() * 12), 1 + Math.floor(Math.random() * 28)));
  return day.toISOString().slice(0, 10);
}

async function runner(browser: Browser, slug: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, slug);
  return page;
}

async function seedEvent(page: Page, name: string, day: string) {
  const response = await page.request.post("/api/v2/race-events", {
    data: { name, firstDate: day, lastDate: day, province: "TH-20", distances: [{ meters: 10_000 }] },
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json() as { id: string }).id;
}

const openCalendar = (page: Page, day: string) => page.goto(`/calendar?date=${day}`);
const dayRaces = (page: Page) => page.getByTestId("day-races");
const raceLink = (page: Page, name: string) => dayRaces(page).getByRole("link", { name });
const flaggedDay = (page: Page, count: number) => page.locator(".cal-week[data-current]").getByRole("button", { name: new RegExp(`มีงานวิ่ง ${count} งาน`) });
const sheet = (page: Page) => page.getByTestId("event-sheet");
const save = (page: Page) => sheet(page).getByRole("button", { name: "บันทึก", exact: true });
// By role: the drawn cover's label also holds the words of this field's label.
const nameField = (page: Page) => sheet(page).getByRole("textbox", { name: "ชื่องาน" });

async function openAddSheet(page: Page) {
  await page.getByRole("button", { name: "เพิ่ม", exact: true }).click();
  await page.getByTestId("cal-add-sheet").getByRole("button", { name: "เพิ่มงานวิ่ง" }).click();
}

async function fillNewEvent(page: Page, name: string) {
  await openAddSheet(page);
  await nameField(page).fill(name);
  await sheet(page).getByLabel("จังหวัด").selectOption("TH-20");
  await sheet(page).getByRole("button", { name: "10 กม.", exact: true }).click();
}

const eventActions = (page: Page) => page.getByTestId("event-actions-sheet");
const openEventActions = (page: Page) => page.getByRole("button", { name: "เมนูเพิ่มเติม" }).click();

async function eventAction(page: Page, name: string) {
  await openEventActions(page);
  await eventActions(page).getByRole("menuitem", { name, exact: true }).click();
}

async function expectNoSidewaysScroll(page: Page, ...inside: Locator[]) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  for (const element of inside) {
    await expect(element).toBeVisible();
    expect(await element.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
    const box = (await element.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(390.5);
  }
}

test("an event added from the calendar reaches another runner's calendar and page without touching their plan", async ({ browser }) => {
  const id = unique(), day = randomDay(), name = `งานเปิดตัว ${id}`;
  const adder = await runner(browser, `race-add-${id}`);
  const other = await runner(browser, `race-see-${id}`);
  const planned = await other.request.post("/api/v2/plan/workouts", {
    data: { date: day, kind: "Run", slot: null, title: "Easy 6 กม.", purpose: null, targetDurationSeconds: null, targetDistanceMeters: 6000, intensity: null, notes: null, completedManually: false },
  });
  expect(planned.ok(), await planned.text()).toBe(true);
  await openCalendar(other, day);
  const count = other.locator(".cal-daysub");
  await expect(count).toContainText("1 รายการ");
  const before = { count: await count.innerText(), distance: await other.locator(".cal-sum-km").innerText() };
  await expect(dayRaces(other)).toHaveCount(0);

  await openCalendar(adder, day);
  await openAddSheet(adder);
  await expect(sheet(adder).getByLabel("วันแข่ง")).toHaveValue(day);
  await nameField(adder).fill(name);
  await sheet(adder).getByLabel("จังหวัด").selectOption("TH-20");
  await sheet(adder).getByRole("button", { name: "10 กม.", exact: true }).click();
  await save(adder).click();
  await expect(sheet(adder)).toHaveCount(0);
  await expect(raceLink(adder, name)).toBeVisible();

  await other.reload();
  await expect(dayRaces(other).getByRole("heading", { name: "งานวิ่งวันนี้" })).toBeVisible();
  await expect(flaggedDay(other, 1).getByTestId("race-flag")).toBeVisible();
  await expect(count).toHaveText(before.count, { useInnerText: true });
  await expect(other.locator(".cal-sum-km")).toHaveText(before.distance, { useInnerText: true });

  await raceLink(other, name).click();
  const page = other.getByTestId("event-page");
  await expect(page.getByRole("heading", { name }).first()).toBeVisible();
  await expect(page).toContainText("ชลบุรี");
  await expect(page).toContainText("10 กม.");
  await expect(page.getByRole("button", { name: "ลงแข่งงานนี้" })).toBeEnabled();
});

test("a day with more than three events shows three until asked for all", async ({ browser }) => {
  const id = unique(), day = randomDay();
  const page = await runner(browser, `race-many-${id}`);
  for (const n of [1, 2, 3, 4]) await seedEvent(page, `งานที่ ${n} ${id}`, day);

  await openCalendar(page, day);
  await expect(flaggedDay(page, 4)).toBeVisible();
  await expect(dayRaces(page).getByRole("link")).toHaveCount(3);
  await dayRaces(page).getByRole("button", { name: "ดูทั้งหมด (4)" }).click();
  await expect(dayRaces(page).getByRole("link")).toHaveCount(4);
});

test("a similar event is pointed out, and the runner can still save theirs", async ({ browser }) => {
  const id = unique(), day = randomDay(), first = `บางแสนสิบ ${id}`, second = `พัทยาไนท์ ${id}`;
  const page = await runner(browser, `race-similar-${id}`);
  await seedEvent(page, first, day);
  await openCalendar(page, day);

  await fillNewEvent(page, second);
  await save(page).click();
  const similar = sheet(page).getByRole("status", { name: "งานที่คล้ายกัน" });
  await expect(similar).toContainText(first);
  await sheet(page).getByRole("button", { name: "บันทึกเป็นงานใหม่" }).click();

  await expect(sheet(page)).toHaveCount(0);
  await expect(raceLink(page, first)).toBeVisible();
  await expect(raceLink(page, second)).toBeVisible();
});

test("once another runner enters the event, its adder's edit is a proposal that shows its state", async ({ browser }) => {
  const id = unique(), day = randomDay(), name = `งานร่วม ${id}`;
  const adder = await runner(browser, `race-owner-${id}`);
  const other = await runner(browser, `race-join-${id}`);
  const eventId = await seedEvent(adder, name, day);

  await other.goto(`/races/${eventId}`);
  await other.getByRole("button", { name: "ลงแข่งงานนี้" }).click();
  await expect(other).toHaveURL(/\/cabinet\/entries\//);
  await openCalendar(other, day);
  await expect(raceLink(other, name)).toContainText("ลงแข่ง");
  await expect(flaggedDay(other, 1)).toHaveAccessibleName(/รวมงานที่คุณลงแข่ง/);

  await adder.goto(`/races/${eventId}`);
  await eventAction(adder, "เสนอแก้ไข");
  await nameField(adder).fill(`ชื่อใหม่ ${id}`);
  await save(adder).click();
  await expect(sheet(adder)).toHaveCount(0);
  const state = adder.getByText("ข้อเสนอแก้ไขของคุณ: รอผู้ดูแลตรวจ");
  await expect(state).toBeVisible();
  await expect(adder.getByTestId("event-page").getByRole("heading", { name }).first()).toBeVisible();
  await adder.reload();
  await expect(state).toBeVisible();
  await openEventActions(adder);
  await expect(eventActions(adder).getByRole("menuitem", { name: "เสนอให้ลบ" })).toBeVisible();

  await other.goto(`/races/${eventId}`);
  await expect(other.getByTestId("event-page").getByRole("heading", { name }).first()).toBeVisible();
  await expect(other.getByText("ข้อเสนอแก้ไขของคุณ")).toHaveCount(0);
});

test("a link that cannot be saved is refused in Thai and can be fixed", async ({ browser }) => {
  const id = unique(), day = randomDay(), name = `งานลิงก์ ${id}`;
  const page = await runner(browser, `race-link-${id}`);
  await openCalendar(page, day);
  await fillNewEvent(page, name);
  await sheet(page).getByText("รายละเอียดเพิ่มเติม").click();
  // Short enough for the field, too long once the address is encoded.
  await sheet(page).getByLabel("ลิงก์งาน").fill(`https://example.test/${"ก".repeat(100)}`);
  await save(page).click();
  await expect(sheet(page).getByRole("alert")).toContainText("ลิงก์งานต้องขึ้นต้นด้วย http:// หรือ https://");

  await sheet(page).getByLabel("ลิงก์งาน").fill("https://example.test/race");
  await save(page).click();
  await expect(sheet(page)).toHaveCount(0);
  await raceLink(page, name).click();
  await expect(page.getByRole("link", { name: "เว็บไซต์งาน" })).toHaveAttribute("href", "https://example.test/race");
});

async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  for (let presses = 0; presses < 60; presses++) {
    if (await target.evaluate((node) => node === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

test("an event can be added and opened with the keyboard alone", async ({ browser }) => {
  const id = unique(), day = randomDay(), name = `งานคีย์บอร์ด ${id}`;
  const page = await runner(browser, `race-keys-${id}`);
  await openCalendar(page, day);
  await tabTo(page, page.getByRole("button", { name: "เพิ่ม", exact: true }));
  await page.keyboard.press("Enter");
  await tabTo(page, page.getByRole("button", { name: "เพิ่มงานวิ่ง" }));
  await page.keyboard.press("Enter");

  await tabTo(page, nameField(page));
  await page.keyboard.type(name);
  const province = sheet(page).getByLabel("จังหวัด");
  await tabTo(page, province);
  // A select jumps to the option whose first letters are typed. Playwright's own typing sends Thai as text only, without the key events that do that.
  const cdp = await page.context().newCDPSession(page);
  for (const key of "ชล") {
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key, text: key });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key });
  }
  await expect(province).toHaveValue("TH-20");
  const chip = sheet(page).getByRole("button", { name: "10 กม.", exact: true });
  await tabTo(page, chip);
  await page.keyboard.press("Space");
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  await tabTo(page, save(page));
  await page.keyboard.press("Enter");

  await expect(sheet(page)).toHaveCount(0);
  await tabTo(page, raceLink(page, name));
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("event-page")).toContainText(name);
});

test("a very long event name never scrolls a 390 px screen sideways", async ({ browser }) => {
  const id = unique(), day = randomDay(), name = `${id}${"W".repeat(100)}`.slice(0, 100);
  const page = await runner(browser, `race-narrow-${id}`);
  const eventId = await seedEvent(page, name, day);

  await openCalendar(page, day);
  await expectNoSidewaysScroll(page, raceLink(page, name));
  await openAddSheet(page);
  await nameField(page).fill(name);
  await sheet(page).getByLabel("จังหวัด").selectOption("TH-20");
  await sheet(page).getByRole("button", { name: "10 กม.", exact: true }).click();
  await save(page).click();
  await expectNoSidewaysScroll(page, sheet(page), sheet(page).getByRole("status", { name: "งานที่คล้ายกัน" }));

  await page.goto(`/races/${eventId}`);
  await expectNoSidewaysScroll(page, page.getByTestId("event-page"));
});

test("the month view flags both days of a two-day event and leaves the month's sum alone", async ({ browser }) => {
  const id = unique(), month = randomDay().slice(0, 8);
  const number = 1 + Math.floor(Math.random() * 27);
  const on = (date: number) => `${month}${String(date).padStart(2, "0")}`;
  const page = await runner(browser, `race-month-${id}`);
  const adder = await runner(browser, `race-month-adder-${id}`);
  const planned = await page.request.post("/api/v2/plan/workouts", {
    data: { date: on(number), kind: "Run", slot: null, title: "Easy 6 กม.", purpose: null, targetDurationSeconds: null, targetDistanceMeters: 6000, intensity: null, notes: null, completedManually: false },
  });
  expect(planned.ok(), await planned.text()).toBe(true);
  const sum = page.locator(".cal-month-sum");
  const flagged = page.locator("[data-cal-mday]:not([data-outside])").filter({ has: page.getByTestId("race-flag") });
  await page.goto(`/calendar?date=${on(number)}&view=month`);
  await expect(sum).toHaveText("ทำแล้ว 0 จาก 1 รายการ");
  await expect(flagged).toHaveCount(0);

  const added = await adder.request.post("/api/v2/race-events", {
    data: { name: `งานสองวัน ${id}`, firstDate: on(number), lastDate: on(number + 1), province: "TH-20", distances: [{ meters: 10_000 }] },
  });
  expect(added.status(), await added.text()).toBe(201);
  await page.reload();
  await expect(flagged.locator(".cal-num")).toHaveText([String(number), String(number + 1)]);
  for (const day of await flagged.all()) await expect(day).toHaveAccessibleName(/มีงานวิ่ง 1 งาน/);
  await expect(sum).toHaveText("ทำแล้ว 0 จาก 1 รายการ");
});

test("the event page shows the venue, the pin, the surface and each distance's name and start", async ({ browser }) => {
  const id = unique(), day = randomDay(), name = `งานครบ ${id}`;
  const page = await runner(browser, `race-details-${id}`);
  const added = await page.request.post("/api/v2/race-events", {
    data: {
      name, firstDate: day, lastDate: day, province: "TH-20", venue: `หาด ${id}`, pin: { lat: 13.2838, lon: 100.9155 }, surface: "trail",
      distances: [{ meters: 10_000, name: "Fun Run", startTime: "05:30" }],
    },
  });
  expect(added.status(), await added.text()).toBe(201);
  await page.goto(`/races/${(await added.json() as { id: string }).id}`);

  const event = page.getByTestId("event-page");
  await expect(event).toContainText(`หาด ${id} · ชลบุรี`);
  await expect(event).toContainText("เทรล");
  await expect(event.getByRole("listitem").filter({ hasText: "10 กม." })).toContainText("Fun Run · ปล่อยตัว 05:30 น.");
  await expect(event.getByRole("link", { name: "เปิดแผนที่จุดปล่อยตัว" })).toHaveAttribute("href", /query=13\.2838,100\.9155$/);
});

test("an event without a cover draws one from its name, date, place and distance", async ({ browser }) => {
  const id = unique(), day = randomDay(), name = `งานไม่มีปก ${id}`;
  const page = await runner(browser, `race-drawn-${id}`);
  await page.goto(`/races/${await seedEvent(page, name, day)}`);

  const cover = page.getByTestId("event-page").getByRole("img", { name: new RegExp(name) });
  await expect(cover).toHaveAccessibleName([name, dateRange(day, day), "ชลบุรี", "10 กม."].join(" · "));
  for (const part of [name, dateRange(day, day), "ชลบุรี", "10 กม."]) await expect(cover.getByText(part, { exact: true })).toBeVisible();
});

for (const [shape, width, height] of [["tall", 40, 200], ["wide", 200, 40]] as const) {
  test(`a ${shape} cover is shown whole on the event page`, async ({ browser }) => {
    const id = unique(), day = randomDay(), name = `งานปก ${shape} ${id}`;
    const page = await runner(browser, `race-cover-${shape}-${id}`);
    await page.goto("/calendar");
    const picture = await page.screenshot({ clip: { x: 0, y: 0, width, height } });
    const uploaded = await page.request.post("/api/v2/race-images", { multipart: { file: { name: "cover.png", mimeType: "image/png", buffer: picture } } });
    expect(uploaded.status(), await uploaded.text()).toBe(201);
    const added = await page.request.post("/api/v2/race-events", {
      data: { name, firstDate: day, lastDate: day, province: "TH-20", coverId: (await uploaded.json() as { id: string }).id, distances: [{ meters: 10_000 }] },
    });
    expect(added.status(), await added.text()).toBe(201);
    await page.goto(`/races/${(await added.json() as { id: string }).id}`);

    const cover = page.getByTestId("event-page").getByTestId("event-cover");
    const image = cover.getByRole("img", { name: `ภาพปก ${name}` });
    await expect.poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth / node.naturalHeight)).toBeCloseTo(width / height, 1);
    await expect(image).toHaveCSS("object-fit", "contain");
    const frame = (await cover.boundingBox())!, box = (await image.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(frame.x - 0.5);
    expect(box.y).toBeGreaterThanOrEqual(frame.y - 0.5);
    expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width + 0.5);
    expect(box.y + box.height).toBeLessThanOrEqual(frame.y + frame.height + 0.5);
  });
}

/** Makes the signed-in runner `slug` a Race Editor through the Admin API; credentials match ADMIN_USERNAME / ADMIN_PASSWORD_HASH in scripts/e2e.ts. */
async function makeRaceEditor(admin: APIRequestContext, slug: string) {
  const headers = { "sec-fetch-site": "same-origin" };
  const signedIn = await admin.post("/api/admin/login", { headers, data: { username: "e2e-admin", password: "e2e-admin-password" } });
  expect(signedIn.status(), await signedIn.text()).toBe(204);
  const { users } = await (await admin.get("/api/admin/users")).json() as { users: { id: string; email: string }[] };
  const granted = await admin.put(`/api/admin/races/users/${users.find((user) => user.email === `${slug}@example.test`)!.id}/race-editor`, { headers, data: { raceEditor: true } });
  expect(granted.ok(), await granted.text()).toBe(true);
}

test("a Race Editor reaches the proposals from Settings, sees old and new side by side and approves", async ({ browser, playwright, baseURL }) => {
  const id = unique(), day = randomDay(), original = `งานรอตรวจ ${id}`, renamed = `ชื่อที่เสนอ ${id}`;
  const adder = await runner(browser, `race-proposer-${id}`);
  const joiner = await runner(browser, `race-proposal-join-${id}`);
  const eventId = await seedEvent(adder, original, day);
  const entered = await joiner.request.post("/api/v2/race-entries", { data: { eventId } });
  expect(entered.status(), await entered.text()).toBe(201);
  const proposed = await adder.request.patch(`/api/v2/race-events/${eventId}`, { data: { version: 1, name: renamed } });
  expect((await proposed.json() as { result: string }).result).toBe("proposed");

  const editor = await runner(browser, `race-editor-${id}`);
  const admin = await playwright.request.newContext({ baseURL });
  await makeRaceEditor(admin, `race-editor-${id}`);
  await admin.dispose();

  await editor.goto("/settings");
  await editor.getByTestId("settings-race-editor").click();
  await expect(editor).toHaveURL(/\/races\/moderate$/);
  await expect(editor.locator(".nav-bar .navbar-back")).toHaveText("งานวิ่ง");
  await expect(editor.locator(".nav-bar .navbar-back")).toHaveAttribute("href", "/races");
  const proposal = editor.getByRole("article", { name: `เสนอแก้ไข ${original}` });
  await proposal.getByRole("link", { name: original }).click();
  await expect(editor.locator(".nav-bar .navbar-back")).toHaveText("ดูแลงานวิ่ง");
  await editor.locator(".nav-bar .navbar-back").click();
  await expect(editor).toHaveURL(/\/races\/moderate$/);
  const change = proposal.locator("dl").filter({ has: editor.getByText("ชื่องาน", { exact: true }) }).locator("dd");
  await expect(change).toContainText([original, renamed]);
  await proposal.getByRole("button", { name: "อนุมัติ", exact: true }).click();
  await expect(proposal).toHaveCount(0);
  await editor.goto(`/races/${eventId}`);
  await expect(editor.getByTestId("event-page").getByRole("heading", { name: renamed }).first()).toBeVisible();
});

test("an edit refused because the event changed meanwhile goes through after reopening the editor", async ({ browser }) => {
  const id = unique(), day = randomDay(), name = `งานแก้ชน ${id}`, newer = `งานถูกแก้แล้ว ${id}`;
  const page = await runner(browser, `race-stale-${id}`);
  const eventId = await seedEvent(page, name, day);
  await page.goto(`/races/${eventId}`);
  const venue = async (value: string) => {
    await sheet(page).getByText("รายละเอียดเพิ่มเติม").click();
    await sheet(page).getByLabel("สถานที่จัด").fill(value);
    await save(page).click();
  };

  await eventAction(page, "แก้ไขงาน");
  const elsewhere = await page.request.patch(`/api/v2/race-events/${eventId}`, { data: { version: 1, name: newer } });
  expect(elsewhere.status(), await elsewhere.text()).toBe(200);
  await venue(`หาด ${id}`);
  await expect(sheet(page).getByRole("alert")).toContainText("มีคนแก้งานนี้ไปก่อนแล้ว");
  await sheet(page).getByRole("button", { name: "ยกเลิก" }).click();
  await expect(page.getByTestId("event-page").getByRole("heading", { name: newer }).first()).toBeVisible();

  await eventAction(page, "แก้ไขงาน");
  await expect(nameField(page)).toHaveValue(newer);
  await venue(`หาด ${id}`);
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByTestId("event-page")).toContainText(`หาด ${id}`);
});

test("a pin placed on the map is saved with the event", async ({ browser }) => {
  const id = unique(), day = randomDay(), name = `งานปักหมุด ${id}`;
  const page = await runner(browser, `race-pin-${id}`);
  await mockTiles(page);
  await openCalendar(page, day);
  await openAddSheet(page);
  await nameField(page).fill(name);
  await sheet(page).getByLabel("จังหวัด").selectOption("TH-10");
  await sheet(page).getByRole("button", { name: "10 กม.", exact: true }).click();
  await sheet(page).getByText("รายละเอียดเพิ่มเติม").click();
  await sheet(page).getByRole("button", { name: "ปักหมุดบนแผนที่" }).click();
  const map = sheet(page).getByTestId("pin-map");
  await expect(map).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await map.click();

  const coordinates = sheet(page).getByRole("textbox", { name: "พิกัดจุดปล่อยตัว" });
  await expect(coordinates).toHaveValue(/^\d+\.\d{5}, \d+\.\d{5}$/);
  await expect(sheet(page).getByLabel("หมุดจุดปล่อยตัว")).toBeVisible();
  const [lat, lon] = (await coordinates.inputValue()).split(", ").map(Number);
  await save(page).click();
  await expect(sheet(page)).toHaveCount(0);
  await raceLink(page, name).click();
  await expect(page.getByRole("link", { name: "เปิดแผนที่จุดปล่อยตัว" })).toHaveAttribute("href", new RegExp(`query=${lat},${lon}$`));
});
