import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./cls";

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
function randomDay() {
  const day = new Date(Date.UTC(2100 + Math.floor(Math.random() * 700), Math.floor(Math.random() * 12), 1 + Math.floor(Math.random() * 28)));
  return day.toISOString().slice(0, 10);
}

async function seed(page: Page, slug: string) {
  const id = unique(), day = randomDay(), name = `งานย้อนกลับ ${id}`;
  await signIn(page, `${slug}-${id}`);
  const response = await page.request.post("/api/v2/race-events", {
    data: { name, firstDate: day, lastDate: day, province: "TH-20", distances: [{ meters: 10_000 }] },
  });
  expect(response.status(), await response.text()).toBe(201);
  return { eventId: (await response.json() as { id: string }).id, day, name };
}

const back = (page: Page) => page.locator(".nav-bar .navbar-back");
const onEvent = (page: Page, eventId: string) => expect(page).toHaveURL((url) => url.pathname === `/races/${eventId}`);
const onCalendar = (page: Page, day: string) => expect(page).toHaveURL((url) => url.pathname === "/calendar" && url.searchParams.get("date") === day);

async function openFromCalendar(page: Page, { eventId, day, name }: { eventId: string; day: string; name: string }) {
  await page.goto(`/calendar?date=${day}`);
  await page.getByTestId("day-races").getByRole("link", { name }).click();
  await onEvent(page, eventId);
}

test("an event opened from the calendar steps back to the chosen day", async ({ page }) => {
  const event = await seed(page, "back-calendar");
  await openFromCalendar(page, event);

  await expect(back(page)).toHaveText("แผนซ้อม");
  await expect(back(page)).toHaveAttribute("href", `/calendar?date=${event.day}`);
  await back(page).click();
  await onCalendar(page, event.day);
  await expect(page.getByTestId("day-races").getByRole("link", { name: event.name })).toBeVisible();
  await page.goForward();
  await onEvent(page, event.eventId);

  await page.reload();
  await expect(back(page)).toHaveText("งานวิ่ง");
});

test("an event opened from a Race Entry steps back to that entry", async ({ page }) => {
  const { eventId } = await seed(page, "back-entry");
  const entered = await page.request.post("/api/v2/race-entries", { data: { eventId } });
  expect(entered.status(), await entered.text()).toBe(201);
  const entry = (await entered.json() as { id: string }).id;

  await page.goto(`/cabinet/entries/${entry}`);
  await page.getByRole("link", { name: "ดูงานวิ่ง" }).click();
  await onEvent(page, eventId);
  await expect(back(page)).toHaveText("การแข่งของฉัน");
  await back(page).click();
  await expect(page).toHaveURL((url) => url.pathname === `/cabinet/entries/${entry}`);
  await page.goForward();
  await onEvent(page, eventId);
});

test("a direct link goes back to the Races page and leaves no event behind", async ({ page }) => {
  const { eventId } = await seed(page, "back-direct");
  await page.goto("/calendar");
  await page.goto(`/races/${eventId}`);

  await expect(back(page)).toHaveText("งานวิ่ง");
  await expect(back(page)).toHaveAttribute("href", "/races");
  await back(page).click();
  await expect(page).toHaveURL((url) => url.pathname === "/races");
  await page.goBack();
  await expect(page).toHaveURL((url) => url.pathname === "/calendar");
});

test("a deleted event lands on the Races page, and back does not reopen it", async ({ page }) => {
  const event = await seed(page, "back-delete");
  await openFromCalendar(page, event);

  await page.getByRole("button", { name: "เมนูเพิ่มเติม" }).click();
  await page.getByTestId("event-actions-sheet").getByRole("menuitem", { name: "ลบงาน", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "ลบงาน", exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/races");
  await page.goBack();
  await onCalendar(page, event.day);
});

test("a swipe from the left edge returns to the calendar the event was opened from", async ({ page }) => {
  const event = await seed(page, "back-swipe");
  await openFromCalendar(page, event);
  await expect(back(page)).toHaveText("แผนซ้อม");
  // While a view transition runs its overlay takes the hits.
  await expect.poll(() => page.evaluate(() => document.documentElement.matches(":active-view-transition"))).toBe(false);

  await page.mouse.move(8, 400);
  await page.mouse.down();
  for (const [x, wait] of [[30, 20], [90, 20], [160, 20], [230, 20], [260, 20], [262, 120]] as const) {
    await page.waitForTimeout(wait);
    await page.mouse.move(x, 402);
  }
  await expect(page.locator(".swipe-ghost")).toHaveText("แผนซ้อม");
  await page.mouse.up();
  await onCalendar(page, event.day);
});

// Reported from a phone: on the way back the page being shown slid off to the right.
test("a tapped back moves neither page sideways and shows the list where it was left", async ({ page }) => {
  const id = unique(), day = randomDay();
  await signIn(page, `back-calm-${id}`);
  for (let n = 10; n < 24; n++) {
    const response = await page.request.post("/api/v2/race-events", { data: { name: `งาน ${n} ${id}`, firstDate: day, lastDate: day, province: "TH-20", distances: [{ meters: 10_000 }] } });
    expect(response.status(), await response.text()).toBe(201);
  }
  await page.goto(`/races?q=${id}`);
  const row = page.locator("a.race-row").nth(9);
  await row.evaluate((node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
  const place = await page.evaluate(() => window.scrollY);
  expect(place).toBeGreaterThan(300);
  await row.click();
  await expect(page.getByTestId("event-page")).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.matches(":active-view-transition"))).toBe(false);

  await page.evaluate(() => {
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = ((options: never) => {
      const transition = start(options);
      void transition.ready.then(() => {
        const at = (side: string) => new DOMMatrix(getComputedStyle(document.documentElement, `::view-transition-${side}(page)`).transform);
        const old = at("old"), next = at("new");
        (window as unknown as { __pop: object }).__pop = { oldX: old.e, newX: next.e, newY: next.f };
      });
      return transition;
    }) as typeof document.startViewTransition;
  });
  await back(page).click();

  await expect.poll(() => page.evaluate(() => (window as unknown as { __pop?: object }).__pop)).toEqual({ oldX: 0, newX: 0, newY: -place });
});

test("an unbroken venue does not widen the event page", async ({ page }) => {
  const id = unique(), day = randomDay();
  await signIn(page, `back-wide-${id}`);
  const response = await page.request.post("/api/v2/race-events", {
    data: { name: `งานกว้าง ${id}`, firstDate: day, lastDate: day, province: "TH-20", venue: "V".repeat(80), distances: [{ meters: 10_000 }] },
  });
  expect(response.status(), await response.text()).toBe(201);
  await page.goto(`/races/${(await response.json() as { id: string }).id}`);
  await expect(page.getByTestId("event-page")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
