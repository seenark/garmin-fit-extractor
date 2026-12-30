import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { signIn } from "./cls";

const gpsJpeg = fileURLToPath(new URL("./fixtures/shoe-gps.jpg", import.meta.url));
const PDF = Buffer.from("%PDF-1.4\n%%EOF\n");
const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** A finished race of the signed-in runner, long past. */
async function pastEntry(page: Page, name: string) {
  const added = await page.request.post("/api/v2/race-events", {
    data: { name, firstDate: "2019-06-09", lastDate: "2019-06-09", province: "TH-20", distances: [{ meters: 10_000 }] },
  });
  expect(added.status()).toBe(201);
  const event: { id: string; distances: { id: string }[] } = await added.json();
  const entered = await page.request.post("/api/v2/race-entries", { data: { eventId: event.id, distanceId: event.distances[0]!.id, status: "finished" } });
  expect(entered.status()).toBe(201);
  const entry: { id: string } = await entered.json();
  return entry.id;
}

test("files: batch upload, one refused and retried, defaults, PDF warning, cover, viewer and original", async ({ page }) => {
  const id = unique();
  const name = `งานมีไฟล์ ${id}`;
  await signIn(page, `race-files-${id}`);
  const entry = await pastEntry(page, name);
  const jpeg = await readFile(gpsJpeg);
  await page.goto(`/cabinet/entries/${entry}`);
  // A real PNG, different from the JPEG fixture.
  const screenshot = await page.screenshot({ clip: { x: 0, y: 0, width: 60, height: 40 } });

  // Held until the progress of every file has been seen.
  const gate = Promise.withResolvers<void>();
  const uploads = "**/api/v2/race-entries/*/files";
  await page.route(uploads, async (route) => { await gate.promise; await route.continue(); });
  await page.getByTestId("entry-upload").locator("input").setInputFiles([
    { name: "gps.jpg", mimeType: "image/jpeg", buffer: jpeg },
    { name: "finish.png", mimeType: "image/png", buffer: screenshot },
    { name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not an image") },
    { name: "bib.pdf", mimeType: "application/pdf", buffer: PDF },
  ]);
  await page.getByTestId("upload-sheet").getByRole("button", { name: "ส่งไฟล์" }).click();
  const queue = page.getByRole("list", { name: "กำลังอัปโหลด" }).getByRole("listitem");
  await expect(queue).toHaveCount(4);
  for (const file of ["gps.jpg", "finish.png", "broken.jpg", "bib.pdf"]) await expect(page.getByRole("progressbar", { name: `อัปโหลด ${file}` })).toBeVisible();
  gate.resolve();

  const tiles = page.getByTestId("race-file");
  await expect(tiles).toHaveCount(3);
  await expect(queue).toHaveCount(1);
  await expect(queue).toContainText("broken.jpg");
  await expect(queue.getByRole("alert")).toContainText("ใช้ได้เฉพาะ JPEG, PNG, WebP, HEIC และ PDF");
  await page.unroute(uploads);

  let posts = 0;
  page.on("request", (request) => { if (request.method() === "POST" && request.url().endsWith("/files")) posts += 1; });
  const retried = page.waitForResponse((response) => response.request().method() === "POST" && response.url().endsWith("/files"));
  await queue.getByRole("button", { name: "ลองใหม่" }).click();
  expect((await retried).status()).toBe(415);
  await expect(queue.getByRole("alert")).toBeVisible();
  expect(posts).toBe(1);
  await queue.getByRole("button", { name: "เอาออก" }).click();
  await expect(queue).toHaveCount(0);
  await expect(tiles).toHaveCount(3);

  const group = (heading: string) => page.locator(".file-group").filter({ has: page.getByRole("heading", { name: heading }) }).getByTestId("race-file");
  await expect(group("รูปถ่าย")).toHaveCount(2);
  await expect(group("เอกสารก่อนแข่ง")).toHaveCount(1);
  const manage = (file: string) => page.getByRole("button", { name: `จัดการ ${file}` });
  await expect(manage("gps.jpg")).toContainText("public");
  await expect(manage("finish.png")).toContainText("public");
  await expect(manage("bib.pdf")).toContainText("private");

  const sheet = page.getByTestId("file-sheet");
  const warning = page.getByTestId("pdf-warning");
  const share = sheet.getByRole("switch", { name: "ให้คนอื่นเห็นไฟล์นี้" });
  await manage("bib.pdf").click();
  await share.click();
  await expect(warning).toContainText("PDF ถูกส่งให้คนอื่นตามต้นฉบับ");
  await warning.getByRole("button", { name: "ยกเลิก" }).click();
  await expect(warning).toBeHidden();
  await expect(manage("bib.pdf")).toContainText("private");
  await manage("bib.pdf").click();
  await share.click();
  await warning.getByRole("button", { name: "ตรวจแล้ว ให้คนอื่นเห็น" }).click();
  await expect(manage("bib.pdf")).toContainText("public");

  await manage("gps.jpg").click();
  await sheet.getByRole("button", { name: "ใช้เป็นปกการแข่งของฉัน" }).click();
  await expect(manage("gps.jpg")).toContainText("ปก");
  await expect(page.getByRole("img", { name: `ภาพปก ${name}` })).toHaveAttribute("src", /\/api\/v2\/race-files\//);
  // The runner's own cover leaves the shared event without one.
  const own: { coverFileId: string | null; event: { cover: unknown } } = await (await page.request.get(`/api/v2/race-entries/${entry}`)).json();
  expect(own.coverFileId).not.toBeNull();
  expect(own.event.cover).toBeNull();

  const photo = page.getByRole("button", { name: /^ดูรูป / }).first();
  const viewer = page.getByTestId("photo-viewer");
  await photo.focus();
  await page.keyboard.press("Enter");
  await expect(viewer).toContainText("1 / 2");
  await page.keyboard.press("ArrowRight");
  await expect(viewer).toContainText("2 / 2");
  await page.keyboard.press("ArrowLeft");
  await expect(viewer).toContainText("1 / 2");
  await viewer.getByRole("button", { name: "รูปถัดไป" }).click();
  await expect(viewer).toContainText("2 / 2");
  await page.keyboard.press("ArrowLeft");
  await expect(viewer).toContainText("1 / 2");
  const touch = await page.context().newCDPSession(page);
  // Real touch events: a synthesized scroll gesture does nothing on a runner without a GPU.
  async function swipe(x: number, y: number, dx: number, dy: number) {
    const send = (type: "touchStart" | "touchMove", step: number) =>
      touch.send("Input.dispatchTouchEvent", { type, touchPoints: [{ x: x + (dx * step) / 10, y: y + (dy * step) / 10, id: 1 }] });
    await send("touchStart", 0);
    for (let step = 1; step <= 10; step++) await send("touchMove", step);
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }
  await swipe(345, 420, -300, 0);
  await expect(viewer).toContainText("2 / 2");
  await swipe(45, 420, 300, 0);
  await expect(viewer).toContainText("1 / 2");
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(photo).toBeFocused();

  await photo.click();
  await expect(viewer).toBeVisible();
  await swipe(195, 250, 0, 450);
  await expect(viewer).toBeHidden();

  await manage("gps.jpg").click();
  const downloading = page.waitForEvent("download");
  await sheet.getByRole("link", { name: /ดาวน์โหลดต้นฉบับ/ }).click();
  const downloaded = await readFile(await (await downloading).path());
  expect(downloaded.equals(jpeg)).toBe(true);
});

test("twelve files sent together all reach the grid, though each reload answers late", async ({ page }) => {
  const id = unique();
  await signIn(page, `race-many-${id}`);
  const entry = await pastEntry(page, `งานหลายไฟล์ ${id}`);
  await page.goto(`/cabinet/entries/${entry}`);
  await expect(page.getByTestId("entry-upload")).toBeVisible();
  // Each reload is answered with what was stored when it began, a second later, so later uploads finish while it runs.
  await page.route("**/api/v2/race-entries", async (route) => {
    const response = await route.fetch();
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.fulfill({ response });
  });
  await page.getByTestId("entry-upload").locator("input").setInputFiles(
    Array.from({ length: 12 }, (_, i) => ({ name: `${i + 1}.pdf`, mimeType: "application/pdf", buffer: PDF })));
  await page.getByTestId("upload-sheet").getByRole("button", { name: "ส่งไฟล์" }).click();
  await expect(page.getByTestId("race-file")).toHaveCount(12, { timeout: 15_000 });
  await expect(page.getByRole("list", { name: "กำลังอัปโหลด" })).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("another runner gets a copy of a photo without its EXIF, and not the private PDF", async ({ page, browser }) => {
  const id = unique();
  await signIn(page, `race-exif-owner-${id}`);
  const jpeg = await readFile(gpsJpeg);
  expect(jpeg.includes(Buffer.from("Exif\0\0"))).toBe(true);
  const entry = await pastEntry(page, `งานรูปมีพิกัด ${id}`);
  const named = await page.request.patch("/api/v2/race-cabinet", { data: { name: `รูป ${id}`, isPublic: true } });
  expect(named.status()).toBe(200);
  const { id: cabinet }: { id: string } = await named.json();
  for (const file of [{ name: "home-address.jpg", mimeType: "image/jpeg", buffer: jpeg }, { name: "bib.pdf", mimeType: "application/pdf", buffer: PDF }]) {
    const response = await page.request.post(`/api/v2/race-entries/${entry}/files`, { multipart: { file } });
    expect(response.status()).toBe(201);
  }

  const context = await browser.newContext();
  const other = await context.newPage();
  await signIn(other, `race-exif-viewer-${id}`);
  await other.goto(`/runners/${cabinet}/entries/${entry}`);
  const seen = other.getByTestId("runner-entry");
  const thumbnail = seen.getByRole("button", { name: "เปิดรูป 1" });
  await expect(thumbnail).toBeVisible();
  await expect(seen.getByRole("link", { name: /PDF/ })).toHaveCount(0);
  await thumbnail.click();
  const viewer = other.getByTestId("photo-viewer");
  await expect(viewer.getByRole("link", { name: "ดาวน์โหลดต้นฉบับ" })).toHaveCount(0);
  const url = (await viewer.getByRole("img", { name: "รูปที่ 1" }).getAttribute("src"))!;

  const copy = await other.request.get(url);
  expect(copy.status()).toBe(200);
  expect(copy.headers()["content-type"]).toBe("image/jpeg");
  expect(copy.headers()["content-disposition"]).not.toContain("home-address");
  expect((await copy.body()).includes(Buffer.from("Exif\0\0"))).toBe(false);
  expect((await other.request.get(`${url}?original=1&download=1`)).status()).toBe(404);
  await context.close();
});

/** A cabinet named and public, so that another runner can open what the entry shows. */
async function publicCabinet(page: Page, name: string) {
  const named = await page.request.patch("/api/v2/race-cabinet", { data: { name, isPublic: true } });
  expect(named.status()).toBe(200);
  return (await named.json() as { id: string }).id;
}

/** Picks one file in the entry page, lets `choose` set its category, sends it and gives back what was stored. */
async function upload(page: Page, file: { name: string; mimeType: string; buffer: Buffer }, choose?: (sheet: Locator) => Promise<void>) {
  await page.getByTestId("entry-upload").locator("input").setInputFiles(file);
  const sheet = page.getByTestId("upload-sheet");
  await choose?.(sheet);
  const stored = page.waitForResponse((response) => response.request().method() === "POST" && response.url().endsWith("/files"));
  await sheet.getByRole("button", { name: "ส่งไฟล์" }).click();
  const response = await stored;
  expect(response.status()).toBe(201);
  return await response.json() as { url: string; category: string; isPublic: boolean; hasCopy: boolean };
}

test("an image chosen as a pre-race document before sending is never public", async ({ page, browser }) => {
  const id = unique();
  await signIn(page, `race-doc-owner-${id}`);
  const entry = await pastEntry(page, `งานใบสมัคร ${id}`);
  const cabinet = await publicCabinet(page, `ใบสมัคร ${id}`);
  await page.goto(`/cabinet/entries/${entry}`);
  let sent = 0;
  page.on("request", (request) => { if (request.method() === "POST" && request.url().endsWith("/files")) sent += 1; });

  const stored = await upload(page, { name: "slip.jpg", mimeType: "image/jpeg", buffer: await readFile(gpsJpeg) }, async (sheet) => {
    const category = sheet.getByRole("combobox", { name: "หมวดของ slip.jpg" });
    await expect(category).toHaveValue("photo");
    await expect(sheet).toContainText("คนอื่นเห็นได้");
    await category.selectOption("document");
    await expect(sheet).toContainText("เห็นเฉพาะคุณ");
    expect(sent).toBe(0);
  });
  expect(stored).toMatchObject({ category: "document", isPublic: false });
  await expect(page.getByRole("button", { name: "จัดการ slip.jpg" })).toContainText("private");

  const context = await browser.newContext();
  const other = await context.newPage();
  await signIn(other, `race-doc-viewer-${id}`);
  const seen: { files: unknown[] } = await (await other.request.get(`/api/v2/race-cabinets/${cabinet}/entries/${entry}`)).json();
  expect(seen.files).toEqual([]);
  expect((await other.request.get(stored.url)).status()).toBe(404);
  await context.close();
});

test("a HEIC the browser cannot convert is kept, its owner is told others will not see it, and they do not", async ({ page, browser }) => {
  const id = unique();
  await signIn(page, `race-heic-owner-${id}`);
  const entry = await pastEntry(page, `งานรูป HEIC ${id}`);
  await publicCabinet(page, `เฮค ${id}`);
  await page.goto(`/cabinet/entries/${entry}`);
  // A HEIC header and nothing to decode.
  const buffer = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.alloc(4), Buffer.from("mif1heic")]);

  const stored = await upload(page, { name: "finish.heic", mimeType: "image/heic", buffer });
  expect(stored.hasCopy).toBe(false);
  await expect(page.getByTestId("race-file")).toContainText("คนอื่นจะไม่เห็นรูปนี้");

  const context = await browser.newContext();
  const other = await context.newPage();
  await signIn(other, `race-heic-viewer-${id}`);
  expect((await other.request.get(stored.url)).status()).toBe(404);
  await context.close();
});
