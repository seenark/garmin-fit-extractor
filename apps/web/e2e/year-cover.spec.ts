import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { ALL_FORMATS, BufferSource, Input } from "mediabunny";

test.use({ viewport: { width: 390, height: 844 } });

const NOW = new Date("2026-12-02T10:00:00");
const RUNS = [["2026-01-10", 10000], ["2026-02-14", 21100], ["2026-02-20", 5000]] as const;

async function mock(page: Page) {
  await page.clock.install({ time: NOW });
  await page.route("**/api/v2/runs/years", (route) => route.fulfill({ json: { years: [2026] } }));
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/garmin/sync/latest", (route) => route.fulfill({ json: { lastSuccessSyncAt: null, job: null, nextIncrementalAt: null } }));
  await page.route("**/api/v2/runs/summary**", (route) => route.fulfill({ json: { from: "2026-01-01", to: "2026-12-31", items: RUNS.map(([localDate, distanceMeters], i) => ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, localDate, legacy: false, distanceMeters, timerTimeSeconds: distanceMeters * 0.3, elevationGainMeters: 100, runType: null, shoes: [],
    routeShape: null, mapFrame: { status: "unavailable", reason: "no_gps" },
  })) } }));
  await page.route("**/api/v2/shoes", (route) => route.fulfill({ json: { shoes: [] } }));
}

const cover = (page: Page) => page.getByTestId("year-cover");
const settings = (page: Page) => page.getByRole("dialog", { name: "ตั้งค่า" });
const textInput = (page: Page) => settings(page).getByRole("textbox", { name: "ข้อความ", exact: true });

async function openCover(page: Page) {
  await page.goto("/wrap/2026?format=cover");
  await expect(cover(page)).toBeVisible();
  await expect(page.getByTestId("wrap-share")).toBeEnabled();
}

async function pickGreenPhoto(page: Page) {
  const url = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 900;
    canvas.height = 1600;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#00c000";
    context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  });
  await page.getByTestId("wrap-settings").click();
  await settings(page).getByLabel("ไฟล์ภาพถ่าย").setInputFiles({ name: "green.png", mimeType: "image/png", buffer: Buffer.from(url.split(",")[1]!, "base64") });
  await expect(settings(page).getByRole("button", { name: "เปลี่ยนภาพถ่าย" })).toBeVisible();
}

const closeSettings = async (page: Page) => {
  await settings(page).getByRole("button", { name: "ปิด" }).click();
  await expect(settings(page)).toHaveCount(0);
};

async function savedTopPixel(page: Page) {
  const pending = page.waitForEvent("download");
  await page.getByTestId("wrap-share").click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("year-cover-2026.png");
  const png = (await readFile((await download.path())!)).toString("base64");
  return page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (char) => char.charCodeAt(0))], { type: "image/png" }));
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    return { size: [bitmap.width, bitmap.height], rgb: Array.from(context.getImageData(540, 100, 1, 1).data.slice(0, 3)) };
  }, png);
}

function expectGreen({ size, rgb: [r, g, b] }: { size: number[]; rgb: number[] }) {
  expect(size).toEqual([1080, 1920]);
  expect(g!).toBeGreaterThan(60);
  expect(g!).toBeGreaterThan(r! * 3);
  expect(g!).toBeGreaterThan(b! * 3);
}

test("a year with no Route Shape offers the story and the cover", async ({ page }) => {
  await mock(page);
  await page.goto("/wrap/2026");
  const chooser = page.getByTestId("wrap-chooser");
  await expect(chooser.getByRole("link")).toHaveCount(2);
  await expect(chooser.getByRole("link", { name: "สตอรี่" })).toBeVisible();
  await chooser.getByRole("link", { name: "ปกประจำปี" }).click();
  await expect(cover(page)).toBeVisible();
});

test("the saved PNG shows the chosen photo, which never leaves the browser; a non-image keeps it", async ({ page }) => {
  const sent: string[] = [];
  page.on("request", (request) => { if (request.method() !== "GET") sent.push(`${request.method()} ${request.url()}`); });
  await mock(page);
  await page.addInitScript(() => { navigator.canShare = () => false; });
  await openCover(page);
  await pickGreenPhoto(page);
  await settings(page).getByLabel("ไฟล์ภาพถ่าย").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("not a picture") });
  await expect(settings(page).getByRole("alert")).toBeVisible();
  await closeSettings(page);
  expectGreen(await savedTopPixel(page));
  expect(sent).toEqual([]);
});

test("emptied text stays empty after a reload", async ({ page }) => {
  await mock(page);
  await openCover(page);
  await page.getByTestId("wrap-settings").click();
  await expect(textInput(page)).toHaveValue("สรุปการวิ่งปีนี้");
  await textInput(page).fill("");
  await page.reload();
  await page.getByTestId("wrap-settings").click();
  await expect(textInput(page)).toHaveValue("");
});

test("the video button saves an MP4 with a photo", async ({ page }) => {
  test.setTimeout(180_000);
  await mock(page);
  await openCover(page);
  await pickGreenPhoto(page);
  await closeSettings(page);
  const pending = page.waitForEvent("download", { timeout: 160_000 });
  await page.getByTestId("wrap-video").click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("year-cover-2026.mp4");
  const input = new Input({ source: new BufferSource(await readFile((await download.path())!)), formats: ALL_FORMATS });
  try {
    expect(Math.abs((await input.computeDuration()) - 8)).toBeLessThanOrEqual(0.1);
  } finally {
    input.dispose();
  }
});
