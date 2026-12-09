import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { signIn } from "./cls";

const gpsJpeg = fileURLToPath(new URL("./fixtures/shoe-gps.jpg", import.meta.url));

test("shoe photo: resized, EXIF-free, replaceable and removable", async ({ page }) => {
  await signIn(page, `shoe-photo-${Date.now()}`);
  const original = await readFile(gpsJpeg);
  expect(original.includes(Buffer.from("Exif\0\0"))).toBe(true);

  await page.goto("/shoes");
  await page.getByRole("button", { name: "เพิ่มรองเท้า" }).click();
  const sheet = page.getByTestId("shoe-sheet");
  await sheet.getByLabel("ยี่ห้อ").fill("Hoka");
  await sheet.getByLabel("รุ่น").fill("Clifton 9");
  await sheet.getByLabel("เลือกรูปรองเท้า").setInputFiles({ name: "shoe.jpg", mimeType: "image/jpeg", buffer: original });
  await expect(sheet.getByTestId("shoe-photo-preview")).toBeVisible();
  await sheet.getByRole("button", { name: "บันทึก" }).click();

  const photo = page.getByTestId("shoe-card").locator(".emblem img");
  await expect(photo).toBeVisible();
  const url = (await photo.getAttribute("src"))!;

  const stored = await page.request.get(url);
  expect(stored.ok()).toBe(true);
  const type = stored.headers()["content-type"];
  expect(["image/webp", "image/jpeg"]).toContain(type);
  const bytes = await stored.body();
  expect(bytes.length).toBeLessThanOrEqual(300 * 1024);
  // No JPEG APP1 (EXIF/XMP) segment and no WebP EXIF/XMP chunk.
  if (type === "image/jpeg") expect(bytes.includes(Buffer.from([0xff, 0xe1]))).toBe(false);
  else for (const tag of ["EXIF", "XMP "]) expect(bytes.includes(Buffer.from(tag, "ascii"))).toBe(false);
  expect(bytes.includes(Buffer.from("Exif\0\0"))).toBe(false);
  const size = await page.evaluate(async (src) => {
    const bitmap = await createImageBitmap(await (await fetch(src)).blob());
    return { width: bitmap.width, height: bitmap.height };
  }, url);
  expect(Math.max(size.width, size.height)).toBeLessThanOrEqual(1024);
  expect(Math.max(size.width, size.height)).toBeGreaterThan(0);

  // Replace: the URL changes so caches are busted.
  await page.getByTestId("shoe-card").click();
  await page.getByRole("button", { name: "เพิ่มเติม" }).click();
  await page.getByTestId("shoe-actions").getByRole("button", { name: "แก้ไข" }).click();
  await sheet.getByLabel("เลือกรูปรองเท้า").setInputFiles({ name: "shoe2.jpg", mimeType: "image/jpeg", buffer: original });
  await expect(sheet.getByTestId("shoe-photo-preview")).toBeVisible();
  await sheet.getByRole("button", { name: "บันทึก" }).click();
  await expect(sheet).toBeHidden();
  await page.goto("/shoes");
  await expect(photo).not.toHaveAttribute("src", url);

  // Remove.
  await page.getByTestId("shoe-card").click();
  await page.getByRole("button", { name: "เพิ่มเติม" }).click();
  await page.getByTestId("shoe-actions").getByRole("button", { name: "แก้ไข" }).click();
  await sheet.getByRole("button", { name: "ลบรูป" }).click();
  await sheet.getByRole("button", { name: "บันทึก" }).click();
  await expect(sheet).toBeHidden();
  await page.goto("/shoes");
  await expect(page.getByTestId("shoe-card")).toBeVisible();
  await expect(page.getByTestId("shoe-card").locator(".emblem img")).toHaveCount(0);
  expect((await page.request.get(url)).status()).toBe(404);
});
