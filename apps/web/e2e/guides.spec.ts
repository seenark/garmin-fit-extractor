import { expect, test, type Page } from "@playwright/test";

const viewports = [{ name: "mobile", width: 390, height: 844 }];
const themes = ["light", "dark"] as const;

/** Mocks every API the dashboard, settings and Garmin sheet load. */
async function mock(page: Page, connection: Record<string, unknown> = { status: "none", keyExpiresOn: null, daysLeft: null }) {
  await page.route("**/api/**", (route) => {
    const { pathname } = new URL(route.request().url());
    const json = (body: unknown) => route.fulfill({ json: body });
    if (pathname === "/api/v1/auth/me") return json({ user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false });
    if (pathname === "/api/v2/runs") return json({ items: [], total: 0, limit: 1, offset: 0 });
    if (pathname === "/api/v2/plan") return json({ phases: [], runs: [], workouts: [], weeks: [] });
    if (pathname === "/api/v2/race-entries") return json({ entries: [] });
    if (pathname === "/api/v2/race-events/next") return json({ next: null });
    if (pathname === "/api/v2/garmin/connection") return json(connection);
    if (pathname === "/api/v2/garmin/sync/latest") return json({ lastSuccessSyncAt: null, job: null, nextIncrementalAt: null });
    if (pathname === "/api/v2/garmin/sync") return json({ id: "j", kind: "incremental", state: "succeeded", from: "2026-01-01", to: "2026-01-01", found: 0, counts: { imported: 0, duplicate: 0, unsupported: 0, failed: 0 }, error: null, failures: [], skipped: [] });
    if (pathname === "/api/v2/settings/hr-zones") return json({ boundariesBpm: null });
    if (pathname === "/api/v2/settings/hr-zone-source") return json({ source: "device", lthrBpm: null });
    if (pathname.startsWith("/api/v2/lt/")) return json(pathname.endsWith("/current") ? { current: null, average: null } : pathname.endsWith("/tests") ? { items: [] } : {});
    return route.fulfill({ status: 404, json: {} });
  });
}

/** Replaces the clipboard: records writes, or rejects like a denied permission. */
async function fakeClipboard(page: Page, mode: "allow" | "deny") {
  await page.addInitScript((m) => {
    const copiedTexts: string[] = [];
    Reflect.set(window, "__copied", copiedTexts);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: (text: string) => m === "deny" ? Promise.reject(new DOMException("denied", "NotAllowedError")) : (copiedTexts.push(text), Promise.resolve()) },
    });
  }, mode);
}
const copied = (page: Page) => page.evaluate(() => Reflect.get(window, "__copied"));

test("AI guide shows this origin's server URL and copies the URL, config snippet and prompts exactly", async ({ page }) => {
  await mock(page);
  await fakeClipboard(page, "allow");
  await page.goto("/settings");
  const guide = page.getByTestId("ai-guide");
  const url = `${new URL(page.url()).origin}/mcp`;
  const clientId = `${new URL(page.url()).origin}/oauth/agent-client.json`;
  await expect(guide.getByText(url, { exact: true })).toBeVisible();

  await guide.getByRole("button", { name: "คัดลอกURL ของ server" }).click();
  await expect(guide.getByText("คัดลอกแล้ว")).toBeVisible();
  await guide.getByRole("button", { name: "คัดลอกตัวอย่างค่า config", exact: true }).click();
  await guide.getByRole("button", { name: "คัดลอกประโยคให้ agent ตั้งค่าแทน" }).click();
  await guide.getByRole("button", { name: "คัดลอกOAuth client ID" }).click();
  await guide.getByRole("button", { name: "คัดลอกตัวอย่างค่า config ของ omp" }).click();
  await guide.getByRole("button", { name: "คัดลอกคำสั่งตัวอย่าง 1" }).click();
  await guide.getByRole("button", { name: "คัดลอกคำสั่งตัวอย่าง 2" }).click();
  expect(await copied(page)).toEqual([
    url,
    JSON.stringify({ mcpServers: { "runners-garage": { type: "http", url } } }, null, 2),
    `เพิ่ม MCP server ชื่อ runners-garage แบบ HTTP ที่ URL ${url} ให้หน่อย ถ้าคุณไม่มี OAuth client ID ของตัวเอง ให้ตั้งเป็น ${clientId}`,
    clientId,
    JSON.stringify({ mcpServers: { "runners-garage": { type: "http", url, oauth: { clientId } } } }, null, 2),
    "ดูการวิ่ง 4 สัปดาห์ล่าสุดของฉัน แล้ววางแผนซ้อมสัปดาห์หน้าให้หน่อย",
    "ตั้งโซนหัวใจของฉันจาก LTHR ล่าสุดให้หน่อย",
  ]);

  await expect(guide.getByText("เพิ่มครั้งเดียวบน claude.ai")).toBeVisible();
  await expect(guide.getByText("เอาเครื่องหมายถูกออก")).toBeVisible();
  await expect(page.getByTestId("ai-guide-chatgpt")).toContainText("ChatGPT ยังไม่รองรับ");
});

test("a denied clipboard says copying failed and never says copied", async ({ page }) => {
  await mock(page);
  await fakeClipboard(page, "deny");
  await page.goto("/settings");
  const guide = page.getByTestId("ai-guide");
  await guide.getByRole("button", { name: "คัดลอกURL ของ server" }).click();
  await expect(guide.getByText("คัดลอกไม่สำเร็จ")).toBeVisible();
  await expect(guide.getByText("คัดลอกแล้ว")).toHaveCount(0);
});

test("the dashboard link reaches the AI guide in Settings", async ({ page }) => {
  await mock(page);
  await page.goto("/");
  await page.getByTestId("dash-ai").getByRole("link", { name: "ดูวิธีเชื่อมกับ AI" }).click();
  await expect(page).toHaveURL(/\/settings#ai-guide$/);
  await expect(page.getByRole("heading", { name: "เชื่อมกับ AI" })).toBeInViewport();
});

test("Garmin sheet lists the seven steps, direct link, warnings, troubleshooting and the official page", async ({ page }) => {
  await mock(page);
  await page.goto("/");
  await page.getByTestId("dash-garmin").getByRole("button", { name: "เชื่อม Garmin" }).click();
  const sheet = page.getByTestId("garmin-sheet");
  const guide = sheet.getByTestId("garmin-key-guide");
  const steps = guide.getByTestId("garmin-key-steps");
  await expect(steps.getByRole("listitem")).toHaveCount(7);
  await expect(steps.getByRole("link", { name: /หน้า Personal API Key/ })).toHaveAttribute("href", "https://connect.garmin.com/app/settings/personalApiToken");
  for (const text of ["Create Key", "ยอมรับเงื่อนไข", "เลือกวันหมดอายุ", "กด Create", "คัดลอก key", "กด Done", "วางที่นี่"]) {
    await expect(steps).toContainText(text);
  }
  await expect(guide.locator("strong")).toHaveCount(3);
  await expect(guide).toContainText("key สร้างบนเว็บ Garmin Connect");
  await expect(guide).toContainText("key แสดงครั้งเดียว");
  await expect(guide).toContainText("ควรตรงกับที่เลือกในแอป");
  await expect(guide.getByText("ถ้าใช้ไม่ได้")).toBeVisible();
  await expect(guide).toContainText("key ถูกปฏิเสธ");
  await expect(guide).toContainText("key หมดอายุ");
  await expect(guide).toContainText("ลืมคัดลอก");
  await expect(guide.getByRole("link", { name: /หน้าทางการของ Garmin/ })).toHaveAttribute("href", "https://developer.garmin.com/gc-developer-program/personal/personal-api");
  await expect(sheet.getByLabel("Personal API key")).toHaveAttribute("type", "password");
});

for (const theme of themes) for (const vp of viewports) {
  test(`guides screenshots ${theme} ${vp.width}`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem("rg-theme", t), theme);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await mock(page);
    await page.goto("/settings");
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.getByTestId("ai-guide").screenshot({ path: `test-results/ai-guide-${theme}-${vp.width}.png` });
    await page.goto("/");
    await page.getByTestId("dash-garmin").getByRole("button", { name: "เชื่อม Garmin" }).click();
    await page.getByTestId("garmin-sheet").screenshot({ path: `test-results/garmin-guide-${theme}-${vp.width}.png` });
  });
}
