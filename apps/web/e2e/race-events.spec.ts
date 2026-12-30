import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { signIn } from "./cls";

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
  await adder.getByRole("button", { name: "เสนอแก้ไข" }).click();
  await nameField(adder).fill(`ชื่อใหม่ ${id}`);
  await save(adder).click();
  await expect(sheet(adder)).toHaveCount(0);
  const state = adder.getByText("ข้อเสนอแก้ไขของคุณ: รอผู้ดูแลตรวจ");
  await expect(state).toBeVisible();
  await expect(adder.getByTestId("event-page").getByRole("heading", { name }).first()).toBeVisible();
  await adder.reload();
  await expect(state).toBeVisible();
  await expect(adder.getByRole("button", { name: "เสนอให้ลบ" })).toBeVisible();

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
