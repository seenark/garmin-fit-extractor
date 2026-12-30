import { expect, test, type Page } from "@playwright/test";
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

  const photo = page.getByRole("button", { name: /^ดูรูป / }).first();
  const viewer = page.getByTestId("photo-viewer");
  await photo.focus();
  await page.keyboard.press("Enter");
  await expect(viewer).toContainText("1 / 2");
  await page.keyboard.press("ArrowRight");
  await expect(viewer).toContainText("2 / 2");
  await page.keyboard.press("ArrowLeft");
  await expect(viewer).toContainText("1 / 2");
  const touch = await page.context().newCDPSession(page);
  const swipe = (xDistance: number) => touch.send("Input.synthesizeScrollGesture", { x: 195, y: 420, xDistance, gestureSourceType: "touch" });
  await swipe(-300);
  await expect(viewer).toContainText("2 / 2");
  await swipe(300);
  await expect(viewer).toContainText("1 / 2");
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(photo).toBeFocused();

  await manage("gps.jpg").click();
  const downloading = page.waitForEvent("download");
  await sheet.getByRole("link", { name: /ดาวน์โหลดต้นฉบับ/ }).click();
  const downloaded = await readFile(await (await downloading).path());
  expect(downloaded.equals(jpeg)).toBe(true);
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
