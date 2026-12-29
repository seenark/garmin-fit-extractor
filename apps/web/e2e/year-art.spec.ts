import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 } });

const NOW = new Date("2026-12-02T10:00:00");
const RUNS = [["2026-01-10", 10000], ["2026-02-14", 21100], ["2026-02-20", 5000]] as const;

async function mock(page: Page) {
  await page.clock.install({ time: NOW });
  await page.addInitScript(() => { navigator.canShare = () => false; });
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/garmin/sync/latest", (route) => route.fulfill({ json: { lastSuccessSyncAt: null, job: null, nextIncrementalAt: null } }));
  await page.route("**/api/v2/runs/years", (route) => route.fulfill({ json: { years: [2026] } }));
  await page.route("**/api/v2/runs/summary**", (route) => route.fulfill({ json: { from: "2026-01-01", to: "2026-12-31", items: RUNS.map(([localDate, distanceMeters], i) => ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, localDate, legacy: false, distanceMeters, timerTimeSeconds: distanceMeters * 0.3, elevationGainMeters: 100, runType: null, shoes: [],
    routeShape: { points: [[0, 0], [.5, .8], [1, .2]] }, mapFrame: { status: "unavailable", reason: "no_gps" },
  })) } }));
  await page.route("**/api/v2/shoes", (route) => route.fulfill({ json: { shoes: [] } }));
}

const art = (page: Page) => page.getByTestId("year-art");
const settings = (page: Page) => page.getByRole("dialog", { name: "ตั้งค่า" });
const words = (page: Page) => settings(page).getByRole("textbox", { name: "ข้อความ", exact: true });
const stored = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("runner-garage.year-wrap-options.v1")!));

async function savePng(page: Page) {
  const pending = page.waitForEvent("download");
  await page.getByTestId("wrap-share").click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("year-art-2026.png");
  return readFile((await download.path())!);
}

test("plays to the end and saves a 1080x1920 PNG", async ({ page }) => {
  await mock(page);
  await page.clock.pauseAt(new Date(NOW.getTime() + 1000));
  await page.goto("/wrap/2026?format=art");
  await expect(page.getByTestId("wrap-share")).toBeEnabled();
  await page.clock.runFor(9000);
  await expect(art(page)).toHaveAttribute("data-state", "playing");
  await page.clock.runFor(2000);
  await expect(art(page)).toHaveAttribute("data-state", "ended");

  const png = await savePng(page);
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1080, 1920]);
});

test("keeps edited and emptied words across a reload, apart from Year Lines", async ({ page }) => {
  await mock(page);
  await page.goto("/wrap/2026?format=art");
  await page.getByTestId("wrap-settings").click();
  await words(page).fill("ปีนี้\nฉันวาด\nด้วย\nการวิ่ง\nเกินมา");
  await expect(words(page)).toHaveValue("ปีนี้\nฉันวาด\nด้วย\nการวิ่ง");

  await page.reload();
  await page.getByTestId("wrap-settings").click();
  await expect(words(page)).toHaveValue("ปีนี้\nฉันวาด\nด้วย\nการวิ่ง");
  await words(page).fill("");

  await page.reload();
  await page.getByTestId("wrap-settings").click();
  await expect(words(page)).toHaveValue("");
  expect((await stored(page)).art.text).toBe("");
  expect((await stored(page)).lines.tagline).toBe("ทุกเส้นคือ *หนึ่งวันที่ออกไปวิ่ง*");
});

test("draws the chosen photo into the saved PNG", async ({ page }) => {
  await mock(page);
  await page.goto("/wrap/2026?format=art");
  await page.getByTestId("wrap-settings").click();
  const photo = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#00c800";
    context.fillRect(0, 0, 64, 64);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  await settings(page).getByLabel("ไฟล์ภาพถ่าย").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: Buffer.from(photo, "base64") });
  await expect(settings(page).getByRole("button", { name: "เปลี่ยนภาพถ่าย" })).toBeVisible();
  await settings(page).getByRole("button", { name: "ปิด" }).click();

  const png = await savePng(page);
  const [red, green, blue] = await page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    return [...context.getImageData(5, 5, 1, 1).data];
  }, png.toString("base64"));
  expect(green).toBeGreaterThan(80);
  expect(Math.max(red!, blue!)).toBeLessThan(20);
});
