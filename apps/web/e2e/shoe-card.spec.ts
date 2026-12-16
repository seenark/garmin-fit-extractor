import { expect, test, type Page } from "@playwright/test";
import { saveAsPng } from "./share-save";

test.use({ viewport: { width: 390, height: 844 } });

const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const easy = { id: "easy", name: "Easy", color: "#4caf50" };

const run = (id: string, localDate: string, distanceMeters: number, pace: number, runType: typeof easy | null = null) => ({
  id, startTime: `${localDate}T06:00:00Z`, localDate, distanceMeters,
  runType: runType?.name ?? null, runTypeId: runType?.id ?? null, runTypeColor: runType?.color ?? null,
  summary: { distanceMeters, averagePaceSecondsPerKm: pace, averageHeartRateBpm: null },
});
const activities = [
  run("22222222-2222-4222-8222-222222222222", "2026-03-20", 30_000, 300),
  run("11111111-1111-4111-8111-111111111111", "2026-03-01", 3000, 360, easy),
];
const shoe = (extra: Record<string, unknown> = {}) => ({
  id: "s1", displayName: "คู่ซ้อม", brand: "Nike", model: "Pegasus", nickname: "คู่ซ้อม", size: null, startingDistanceMeters: 10_000,
  retired: false, retiredAt: null, totalDistanceMeters: 43_000, activityCount: 2, lastUsedDate: "2026-03-20", photoUrl: null,
  usageCount: 2, activities, ...extra,
});

// Stand-in for the shoe API; its contract is covered by the API's own HTTP tests.
async function mock(page: Page, detail: Record<string, unknown>) {
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: { user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/garmin/sync/latest", route => route.fulfill({ json: { lastSuccessSyncAt: null, job: null, nextIncrementalAt: null } }));
  await page.route(/\/api\/v2\/shoes\/s1$/, route => route.fulfill({ json: detail }));
  await page.route(/\/api\/v2\/shoes\/s1\/photo/, route => route.fulfill({ body: PIXEL, contentType: "image/png" }));
}

const card = (page: Page) => page.locator(".share-live");
const tool = (page: Page, name: string) => page.getByRole("tablist", { name: "เครื่องมือ" }).getByRole("tab", { name });
const preview = (page: Page) => page.getByRole("img", { name: "ภาพตัวอย่างการ์ดรองเท้า" });

test("the shoe page shows the distance-weighted pace and opens a Shoe Card whose items toggle and whose PNG saves", async ({ page }) => {
  await mock(page, shoe());
  await page.goto("/shoes/s1");

  // 3 km at 6:00 and 30 km at 5:00 weigh to about 5:05, not the plain mean 5:30.
  await expect(page.getByTestId("shoe-stats")).toContainText("5:05");
  await expect(page.getByTestId("shoe-stats")).not.toContainText("5:30");

  await page.getByRole("button", { name: "แชร์โซเชียล" }).click();
  await expect(page).toHaveURL(/\/shoes\/s1\/share$/);
  await expect(preview(page)).toBeVisible();
  await expect(card(page)).toContainText("คู่ซ้อม");
  await expect(card(page)).toContainText("43");
  await expect(card(page)).toContainText("5:05");
  await expect(card(page)).toContainText("ไม่ระบุ");
  await expect(card(page)).toContainText("Easy");
  await expect(card(page)).not.toContainText("ปลดระวาง");

  await tool(page, "แสดง").click();
  await expect(page.getByLabel("ป้ายปลดระวาง")).toHaveCount(0);
  await page.getByLabel("เพซเฉลี่ย").uncheck();
  await expect(card(page)).not.toContainText("5:05");
  await page.getByLabel("ช่วงวันที่ใช้").uncheck();
  await page.getByLabel("วิ่งไกลสุด").uncheck();
  await page.getByLabel("ระยะตาม Run Type").uncheck();
  await expect(card(page)).not.toContainText("ไม่ระบุ");
  await page.getByLabel("เพซเฉลี่ย").check();
  await expect(card(page)).toContainText("5:05");

  await tool(page, "สไตล์").click();
  const styles = page.getByRole("radiogroup", { name: "สไตล์ภาพ" });
  await styles.getByRole("radio", { name: "Glass" }).click();
  await expect(styles.getByRole("radio", { name: "Glass" })).toHaveAttribute("aria-checked", "true");

  await expect(preview(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "บันทึก", exact: true })).toBeEnabled();
  const download = await saveAsPng(page);
  expect(download.suggestedFilename()).toMatch(/\.png$/);
});

test("a Retired Shoe with a photo shows its badge and date, draws the photo from the same-origin endpoint and still saves a PNG", async ({ page }) => {
  await mock(page, shoe({ retired: true, retiredAt: "2026-06-01T12:00:00.000000Z", photoUrl: "/api/v2/shoes/s1/photo?v=7" }));
  const photoRequest = page.waitForRequest(request => new URL(request.url()).pathname === "/api/v2/shoes/s1/photo" && request.url().includes("v=7"));
  await page.goto("/shoes/s1/share");
  await photoRequest;

  await expect(preview(page)).toBeVisible();
  await expect(card(page)).toContainText("ปลดระวาง");
  await expect(card(page).locator("image[href^='data:image/png']")).toHaveCount(1);

  await tool(page, "แสดง").click();
  await page.getByLabel("ป้ายปลดระวาง").uncheck();
  await expect(card(page)).not.toContainText("ปลดระวาง");
  await page.getByLabel("รูปรองเท้า").uncheck();
  await expect(card(page).locator("image")).toHaveCount(0);
  await page.getByLabel("รูปรองเท้า").check();

  await expect(preview(page)).toBeVisible();
  const download = await saveAsPng(page);
  expect(download.suggestedFilename()).toMatch(/\.png$/);
});
