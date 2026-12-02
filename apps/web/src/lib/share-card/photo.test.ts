import { expect, test } from "bun:test";
import { inspectSharePhoto, loadSharePhoto } from "./photo";

test("local photo boundary rejects wrong content, malformed containers and bombs before decoding", async () => {
  const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aPfoAAAAASUVORK5CYII=", "base64"));
  expect(inspectSharePhoto(png, "image/png")).toEqual({ type: "image/png", width: 1, height: 1 });
  expect(() => inspectSharePhoto(png, "image/jpeg")).toThrow("ชนิด");
  expect(() => inspectSharePhoto(new TextEncoder().encode("<svg width='1' height='1'></svg>"), "image/png")).toThrow("JPEG");
  expect(() => inspectSharePhoto(png.slice(0, 33), "image/png")).toThrow("ไม่สมบูรณ์");
  const bomb = png.slice();
  new DataView(bomb.buffer).setUint32(16, 24_000_001);
  await expect(loadSharePhoto(new File([bomb], "local.png", { type: "image/png" }))).rejects.toThrow("24");
  await expect(loadSharePhoto(new File([new Uint8Array(10 * 1024 * 1024 + 1)], "local.png", { type: "image/png" }))).rejects.toThrow("10");
});

test("WebP cannot hide oversized encoded dimensions behind small canvas header", () => {
  const bytes = new Uint8Array(44);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("RIFF"), 0);
  view.setUint32(4, 36, true);
  bytes.set(new TextEncoder().encode("WEBPVP8X"), 8);
  view.setUint32(16, 10, true);
  bytes.set(new TextEncoder().encode("VP8L"), 30);
  view.setUint32(34, 5, true);
  bytes[38] = 0x2f;
  view.setUint32(39, 5000 | (5000 << 14), true);
  expect(() => inspectSharePhoto(bytes, "image/webp")).toThrow("ไม่สมบูรณ์");
});
