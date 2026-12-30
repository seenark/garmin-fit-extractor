import { expect, test, type Browser, type Page } from "@playwright/test";
import { raceToday } from "../src/lib/races/dates";
import { signIn } from "./cls";

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** An event of one 10 km distance with the signed-in runner entered in it. */
async function race(page: Page, name: string, date: string, fields: Record<string, unknown> = {}) {
  const added = await page.request.post("/api/v2/race-events", {
    data: { name, firstDate: date, lastDate: date, province: "TH-20", distances: [{ meters: 10_000 }] },
  });
  expect(added.status()).toBe(201);
  const event: { id: string; distances: { id: string }[] } = await added.json();
  const entered = await page.request.post("/api/v2/race-entries", { data: { eventId: event.id, distanceId: event.distances[0]!.id, ...fields } });
  expect(entered.status()).toBe(201);
  const entry: { id: string } = await entered.json();
  return { eventId: event.id, entryId: entry.id };
}

async function nameCabinet(page: Page, name: string) {
  const response = await page.request.patch("/api/v2/race-cabinet", { data: { name, isPublic: true } });
  expect(response.status()).toBe(200);
  const cabinet: { id: string } = await response.json();
  return cabinet.id;
}

async function newRunner(browser: Browser, user: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, user);
  return { context, page };
}

const rows = (page: Page, text: string) => page.getByTestId("runner-row").filter({ hasText: text });

test("cabinets: named, found by others, only public parts, private again, and reached by a copied link", async ({ page, browser }) => {
  const id = unique();
  const first = `Aor ${id}`;
  const second = `Bee ${id}`;
  const shown = `งานเปิด ${id}`;
  const hidden = `งานซ่อน ${id}`;
  const upcoming = `งานข้างหน้า ${id}`;
  const finished = { status: "finished", officialTimeSeconds: 2709, bib: "Z9081" };

  await signIn(page, `runners-first-${id}`);
  const open = await race(page, shown, "2019-07-07", finished);
  const secret = await race(page, hidden, "2019-08-04", { ...finished, officialTimeSeconds: 2000, isPublic: false });
  await race(page, upcoming, raceToday(new Date(Date.now() + 220 * 86_400_000)));

  await page.goto("/cabinet");
  await page.getByRole("button", { name: "ตั้งค่า", exact: true }).click();
  const settings = page.getByTestId("cabinet-settings");
  await expect(settings).toContainText("นักวิ่งทุกคนที่เข้าสู่ระบบจะค้นหาคุณเจอ");
  await settings.getByLabel("ชื่อตู้เหรียญ").fill(first);
  await settings.getByRole("button", { name: "บันทึก" }).click();
  await expect(settings).toBeHidden();
  await page.getByRole("button", { name: "ตั้งค่า", exact: true }).click();
  await settings.getByRole("button", { name: "คัดลอกลิงก์ตู้เหรียญ" }).click();
  await expect(settings.getByRole("status")).toHaveText("คัดลอกลิงก์แล้ว");
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const cabinet = new URL(link).pathname.split("/").pop()!;
  await settings.getByRole("button", { name: "ยกเลิก" }).click();

  const later = await newRunner(browser, `runners-second-${id}`);
  await race(later.page, `งานคนที่สอง ${id}`, "2019-09-01", finished);
  await nameCabinet(later.page, second);

  const { context, page: other } = await newRunner(browser, `runners-viewer-${id}`);
  await other.goto("/runners");
  await expect(rows(other, id).locator(".runner-link")).toHaveText([second, first]);
  const search = other.getByRole("searchbox", { name: "ค้นหานักวิ่ง" });
  await search.fill(`or ${id}`);
  await expect(other).toHaveURL(/q=or/);
  await expect(other.getByTestId("runner-row")).toHaveCount(1);
  const row = rows(other, first);
  await expect(row).toContainText("จบแล้ว 1 งาน");
  await expect(row).toContainText("45:09");
  await expect(row.getByRole("link", { name: shown })).toBeVisible();
  await expect(row.getByRole("link", { name: hidden })).toHaveCount(0);
  await expect(row.getByRole("link", { name: upcoming })).toHaveCount(0);
  await expect(row).not.toContainText(hidden);
  await expect(row).not.toContainText("33:20");

  await row.getByRole("link", { name: first }).click();
  const runner = other.getByTestId("runner-page");
  const entries = runner.getByTestId("race-entry-row");
  await expect(entries).toHaveCount(1);
  await expect(entries).toContainText(shown);
  await expect(runner).not.toContainText("33:20");
  await entries.click();
  const entry = other.getByTestId("runner-entry");
  await expect(entry).toContainText("45:09");
  await expect(entry).not.toContainText("BIB");
  await expect(entry).not.toContainText("Z9081");

  // A hidden entry answers exactly like one that does not exist.
  const answer = async (entryId: string) => {
    const response = await other.request.get(`/api/v2/race-cabinets/${cabinet}/entries/${entryId}`);
    return { status: response.status(), body: await response.text() };
  };
  const missing = await answer("00000000-0000-0000-0000-000000000000");
  expect(missing.status).toBe(404);
  expect(await answer(secret.entryId)).toEqual(missing);

  await other.goto(`/races/${open.eventId}`);
  await other.getByTestId("event-page").getByRole("link", { name: new RegExp(first) }).click();
  await expect(other).toHaveURL(new RegExp(`/runners/${cabinet}$`));
  await other.goto(`/races/${secret.eventId}`);
  await expect(other.getByTestId("event-page")).toContainText(hidden);
  await expect(other.getByTestId("event-page")).not.toContainText(first);

  const signedOut = await browser.newContext();
  const visitor = await signedOut.newPage();
  await visitor.goto(link);
  await expect(visitor.getByRole("button", { name: "เข้าสู่ระบบด้วย Google" })).toBeVisible();
  await expect(visitor.getByText(first)).toHaveCount(0);
  // Signing in comes back to "/" in the same tab, as Google's callback does.
  await signIn(visitor, `runners-visitor-${id}`);
  await expect(visitor).toHaveURL(link);
  await expect(visitor.getByRole("heading", { name: first })).toBeVisible();
  await signedOut.close();

  await page.getByRole("button", { name: "ตั้งค่า", exact: true }).click();
  await settings.getByRole("switch", { name: /public/ }).uncheck();
  await settings.getByRole("button", { name: "บันทึก" }).click();
  await expect(settings).toBeHidden();
  await other.goto(`/runners?q=${encodeURIComponent(first)}`);
  await expect(other.getByText("ไม่พบนักวิ่งชื่อนี้")).toBeVisible();
  const gone = await other.request.get(`/api/v2/race-cabinets/${cabinet}`);
  expect(gone.status()).toBe(404);
  await other.goto(link);
  await expect(other.getByRole("alert")).toContainText("ไม่พบรายการที่ต้องการ");
  await expect(other.getByText(first)).toHaveCount(0);

  await later.context.close();
  await context.close();
});

test("runner and event pages fit a phone, and the runner row a 320 px one", async ({ page }) => {
  const id = unique();
  // Unbroken names at their longest.
  const runnerName = `${id}${"W".repeat(40)}`.slice(0, 40);
  await signIn(page, `runners-fit-${id}`);
  const { eventId, entryId } = await race(page, `${id}${"M".repeat(100)}`.slice(0, 100), "2019-10-06", {
    status: "finished", officialTimeSeconds: 2709, rankOverall: 123456,
  });
  const cabinet = await nameCabinet(page, runnerName);

  const pageWidth = () => page.evaluate(() => document.documentElement.scrollWidth);
  const pages = [
    [`/runners?q=${id}`, "runners"],
    [`/runners/${cabinet}`, "runner-page"],
    [`/runners/${cabinet}/entries/${entryId}`, "runner-entry"],
    [`/races/${eventId}`, "event-page"],
    ["/cabinet", "cabinet"],
    [`/cabinet/entries/${entryId}`, "entry-page"],
  ] as const;
  for (const [path, testId] of pages) {
    await page.goto(path);
    await expect(page.getByTestId(testId)).toContainText(id);
    await expect.poll(pageWidth).toBeLessThanOrEqual(390);
  }

  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(`/runners?q=${id}`);
  const row = rows(page, runnerName);
  await expect(row).toBeVisible();
  await expect.poll(pageWidth).toBeLessThanOrEqual(320);
  const box = (await row.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
  expect(await row.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
});

test("a row shows the runner's letter, latest race, update time, two records and three covers", async ({ page }) => {
  const id = unique();
  await signIn(page, `runners-row-${id}`);
  const enter = async (label: string, date: string, meters: number, officialTimeSeconds: number) => {
    const added = await page.request.post("/api/v2/race-events", {
      data: { name: `${label} ${id}`, firstDate: date, lastDate: date, province: "TH-20", distances: [{ meters }] },
    });
    expect(added.status()).toBe(201);
    const event: { id: string; distances: { id: string }[] } = await added.json();
    const entered = await page.request.post("/api/v2/race-entries", { data: { eventId: event.id, distanceId: event.distances[0]!.id, status: "finished", officialTimeSeconds } });
    expect(entered.status()).toBe(201);
  };
  await enter("ห้าโล", "2019-01-06", 5_000, 1_300);
  await enter("สิบโลหนึ่ง", "2019-02-03", 10_000, 2_800);
  await enter("สิบโลสอง", "2019-03-03", 10_000, 2_709);
  await enter("ฮาล์ฟ", "2019-04-07", 21_100, 6_300);
  const name = `zed ${id}`;
  await nameCabinet(page, name);

  await page.goto(`/runners?q=${id}`);
  const row = rows(page, name);
  await expect(row).toContainText("จบแล้ว 4 งาน");
  await expect(row).toContainText(`ล่าสุด: ฮาล์ฟ ${id}`);
  await expect(row.locator("time")).toHaveText("วันนี้");
  // The two distances raced most, of the three.
  const records = row.getByRole("list", { name: "สถิติดีที่สุด" }).getByRole("listitem");
  await expect(records).toHaveText([/10K\s*45:09/, /HALF\s*1:45:00/]);
  await expect(row.getByRole("link", { name: new RegExp(`(ห้าโล|สิบโล.*|ฮาล์ฟ) ${id}`) })).toHaveCount(3);
  // No picture chosen: the first letter stands in, never the Google one.
  await expect(row.getByText("Z", { exact: true })).toBeVisible();
  await expect(row.locator("img.runner-face")).toHaveCount(0);
});

test("a row leaves out the counts and records a runner does not have", async ({ page }) => {
  const id = unique();
  const name = `Plan ${id}`;
  await signIn(page, `runners-empty-${id}`);
  await race(page, `ยังไม่มีผล ${id}`, "2019-05-05");
  await nameCabinet(page, name);

  await page.goto(`/runners?q=${id}`);
  const row = rows(page, name);
  await expect(row).toContainText(`ล่าสุด: ยังไม่มีผล ${id}`);
  await expect(row).not.toContainText("จบแล้ว");
  await expect(row).not.toContainText("ปีนี้");
  await expect(row.getByRole("list", { name: "สถิติดีที่สุด" })).toHaveCount(0);
});

test("scrolling to the end of the list loads the next page", async ({ page }) => {
  await signIn(page, `runners-scroll-${unique()}`);
  const cabinet = (n: number) => ({
    id: `cabinet-${n}`, name: `Runner ${n}`, picture: null, finishedCount: 0, finishedThisYear: 0, pbs: [], covers: [],
    latest: { name: "งาน", date: "2019-01-06" }, updatedAt: "2019-01-06T00:00:00Z",
  });
  await page.route("**/api/v2/race-cabinets*", (route) => {
    const next = new URL(route.request().url()).searchParams.get("cursor") === "page-two";
    return route.fulfill({ json: next ? { cabinets: [cabinet(21)], nextCursor: null } : { cabinets: Array.from({ length: 20 }, (_, i) => cabinet(i + 1)), nextCursor: "page-two" } });
  });
  await page.goto("/runners");
  const all = page.getByTestId("runner-row");
  await expect(all.first()).toContainText("Runner 1");
  await all.last().scrollIntoViewIfNeeded();
  await expect(all).toHaveCount(21);
  await expect(all.last()).toContainText("Runner 21");
});
