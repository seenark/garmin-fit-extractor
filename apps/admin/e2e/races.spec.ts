import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// Credentials match ADMIN_USERNAME / ADMIN_PASSWORD_HASH in scripts/e2e.ts (test-only, not a secret).
const username = "e2e-admin";
const password = "e2e-admin-password";

// The library is shared by every account and every test, so each test has its own names and day.
const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
function randomDay() {
  const day = new Date(Date.UTC(2100 + Math.floor(Math.random() * 700), Math.floor(Math.random() * 12), 1 + Math.floor(Math.random() * 28)));
  return day.toISOString().slice(0, 10);
}

async function signInAdmin(page: Page) {
  // Every change in the admin page asks first.
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto("/admin/");
  await page.getByLabel("ชื่อผู้ใช้").fill(username);
  await page.getByLabel("รหัสผ่าน").fill(password);
  await page.getByRole("button", { name: "เข้าสู่ระบบ" }).click();
}

async function signInRunner(runner: APIRequestContext, slug: string) {
  await runner.get(`/api/v1/auth/test-login?user=${slug}&status=Approved`, { maxRedirects: 0 });
}

async function addEvent(runner: APIRequestContext, name: string, day: string) {
  const response = await runner.post("/api/v2/race-events", { data: { name, firstDate: day, lastDate: day, province: "TH-20", distances: [{ meters: 10_000 }] } });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json() as { id: string }).id;
}

async function enter(runner: APIRequestContext, eventId: string) {
  const response = await runner.post("/api/v2/race-entries", { data: { eventId } });
  expect(response.status(), await response.text()).toBe(201);
}

const found = async (runner: APIRequestContext, name: string) => {
  const response = await runner.get(`/api/v2/race-events/search?q=${encodeURIComponent(name)}`);
  return (await response.json() as { events: { name: string }[] }).events.map((event) => event.name);
};
const nameOf = async (runner: APIRequestContext, eventId: string) =>
  (await (await runner.get(`/api/v2/race-events/${eventId}`)).json() as { event: { name: string } }).event.name;

async function openEvent(page: Page, name: string) {
  await page.getByRole("tab", { name: "งานวิ่ง" }).click();
  await page.getByRole("searchbox", { name: "ชื่องาน" }).fill(name);
  await page.getByRole("button", { name: "ค้นหา" }).click();
  await page.getByTestId("event-row").filter({ hasText: name }).getByRole("button", { name: "เปิด" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

test("admin makes a runner a Race Editor and takes it back", async ({ page, playwright, baseURL }) => {
  const slug = `editor-${unique()}`;
  const runner = await playwright.request.newContext({ baseURL });
  await signInRunner(runner, slug);
  const moderation = () => runner.get("/api/v2/race-moderation/proposals").then((response) => response.status());
  expect(await moderation()).toBe(403);

  await signInAdmin(page);
  await page.getByRole("tab", { name: "ผู้ใช้ทั้งหมด" }).click();
  const editor = page.getByTestId("user-row").filter({ hasText: `${slug}@example.test` }).getByRole("switch", { name: "ผู้ดูแลงานวิ่ง" });
  await expect(editor).not.toBeChecked();
  await editor.click();
  await expect(editor).toBeChecked();
  expect(await moderation()).toBe(200);
  await editor.click();
  await expect(editor).not.toBeChecked();
  expect(await moderation()).toBe(403);
  await runner.dispose();
});

test("admin approves a proposal, then hides, unhides, restores and merges events", async ({ page, playwright, baseURL }) => {
  const id = unique(), day = randomDay();
  const original = `งานเดิม ${id}`, renamed = `งานชื่อใหม่ ${id}`, duplicate = `งานซ้ำ ${id}`;
  const adder = await playwright.request.newContext({ baseURL });
  const racer = await playwright.request.newContext({ baseURL });
  await signInRunner(adder, `proposer-${id}`);
  await signInRunner(racer, `racer-${id}`);
  const eventId = await addEvent(adder, original, day);
  const duplicateId = await addEvent(adder, duplicate, day);
  // Entered by someone else, so the adder can only propose.
  await enter(racer, eventId);
  await enter(racer, duplicateId);
  const proposed = await adder.patch(`/api/v2/race-events/${eventId}`, { data: { version: 1, name: renamed } });
  expect((await proposed.json() as { result: string }).result).toBe("proposed");

  await signInAdmin(page);
  await page.getByRole("tab", { name: "งานวิ่ง" }).click();
  const proposal = page.getByTestId("proposal-row").filter({ hasText: original });
  await expect(proposal).toContainText(`proposer-${id}@example.test`);
  const change = proposal.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "ชื่องาน" }) });
  await expect(change.getByRole("cell")).toHaveText([original, renamed]);
  await proposal.getByRole("button", { name: "อนุมัติ" }).click();
  await expect(proposal).toHaveCount(0);
  expect(await nameOf(adder, eventId)).toBe(renamed);

  await openEvent(page, renamed);
  await page.getByRole("button", { name: "ซ่อน", exact: true }).click();
  await expect(page.getByRole("button", { name: "เลิกซ่อน" })).toBeVisible();
  expect(await found(adder, renamed)).toEqual([]);
  await page.getByRole("button", { name: "เลิกซ่อน" }).click();
  await expect(page.getByRole("button", { name: "ซ่อน", exact: true })).toBeVisible();
  expect(await found(adder, renamed)).toEqual([renamed]);

  const added = page.getByTestId("history-row").filter({ has: page.getByText("เพิ่มงาน", { exact: true }) });
  await added.getByRole("button", { name: "ย้อนกลับไปเวอร์ชันนี้" }).click();
  await expect(page.getByRole("heading", { name: original })).toBeVisible();
  expect(await nameOf(adder, eventId)).toBe(original);

  await page.getByRole("button", { name: "กลับไปรายการ" }).click();
  await openEvent(page, duplicate);
  await page.getByRole("searchbox", { name: "ค้นหางานที่จะเก็บไว้" }).fill(original);
  await page.getByRole("button", { name: "ค้นหา" }).click();
  await page.getByTestId("event-row").filter({ hasText: original }).getByRole("button", { name: "รวมเข้างานนี้" }).click();
  await expect(page.getByRole("status")).toContainText("รวมงานแล้ว");
  await expect(page.getByRole("heading", { name: original })).toBeVisible();
  expect(await found(adder, duplicate)).toEqual([]);
  const mine = await (await racer.get("/api/v2/race-entries")).json() as { entries: { event: { id: string } }[] };
  expect(mine.entries.map((entry) => entry.event.id)).toEqual([eventId]);

  await adder.dispose();
  await racer.dispose();
});

test("admin adds an event and edits it", async ({ page, playwright, baseURL }) => {
  const id = unique(), day = randomDay();
  const dayBefore = new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10);
  const name = `งานจาก Admin ${id}`, renamed = `งานแก้แล้ว ${id}`;
  const runner = await playwright.request.newContext({ baseURL });
  await signInRunner(runner, `admin-added-${id}`);
  const stored = async () => {
    const response = await runner.get(`/api/v2/race-events/search?q=${id}`);
    return (await response.json() as { events: { name: string; firstDate: string; lastDate: string; venue: string | null; distances: { meters: number }[] }[] }).events;
  };

  await signInAdmin(page);
  await page.getByRole("tab", { name: "งานวิ่ง" }).click();
  await page.getByRole("button", { name: "เพิ่มงาน" }).click();
  await page.getByLabel("ชื่องาน").fill(name);
  await page.getByLabel("วันแรก").fill(day);
  await page.getByLabel("จังหวัด").selectOption("TH-20");
  await page.getByLabel("กม.", { exact: true }).fill("10");
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("เพิ่มงานแล้ว");
  await expect(page.getByRole("heading", { name })).toBeVisible();
  expect(await stored()).toMatchObject([{ name, firstDate: day, lastDate: day, venue: null, distances: [{ meters: 10_000 }] }]);

  await page.getByRole("button", { name: "แก้ไข", exact: true }).click();
  await page.getByLabel("ชื่องาน").fill(renamed);
  // A one-day event moved earlier stays one day long.
  await page.getByLabel("วันแรก").fill(dayBefore);
  await page.getByLabel("สถานที่").fill("สนามกีฬากลาง");
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(page.getByRole("heading", { name: renamed })).toBeVisible();
  expect(await stored()).toMatchObject([{ name: renamed, firstDate: dayBefore, lastDate: dayBefore, venue: "สนามกีฬากลาง" }]);
  await runner.dispose();
});
