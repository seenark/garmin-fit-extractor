export const SHARE_PHOTO_MAX_BYTES = 10 * 1024 * 1024;
export const SHARE_PHOTO_MAX_PIXELS = 24_000_000;
export type SharePhotoInfo = { type: "image/png" | "image/jpeg" | "image/webp"; width: number; height: number };

/** Read container dimensions before any browser image decoder allocates pixels. */
export function inspectSharePhoto(bytes: Uint8Array, mime: string): SharePhotoInfo {
  const malformed = () => new Error("ไฟล์ภาพไม่สมบูรณ์ หรือรูปแบบไม่รองรับ");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (offset: number, count: number) => String.fromCharCode(...bytes.subarray(offset, offset + count));
  let info: SharePhotoInfo | undefined;
  if (bytes.length >= 33 && ascii(0, 8) === "\u0089PNG\r\n\u001a\n") {
    if (view.getUint32(8) !== 13 || ascii(12, 4) !== "IHDR") throw malformed();
    let offset = 8;
    let data = false;
    let end = false;
    while (offset + 12 <= bytes.length) {
      const length = view.getUint32(offset);
      if (length > bytes.length - offset - 12) throw malformed();
      const kind = ascii(offset + 4, 4);
      if (kind === "IDAT") data = true;
      offset += length + 12;
      if (kind === "IEND") {
        if (length !== 0 || offset !== bytes.length) throw malformed();
        end = true;
        break;
      }
    }
    if (!data || !end) throw malformed();
    info = { type: "image/png", width: view.getUint32(16), height: view.getUint32(20) };
  } else if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    let width = 0;
    let height = 0;
    let scan = false;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset++] !== 0xff) throw malformed();
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === undefined || marker === 0 || marker === 0xd9) throw malformed();
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length) throw malformed();
      const length = view.getUint16(offset);
      if (length < 2 || length > bytes.length - offset) throw malformed();
      if ([0xc0, 0xc1, 0xc2].includes(marker)) {
        if (width || length < 8 || length !== 8 + 3 * bytes[offset + 7]!) throw malformed();
        height = view.getUint16(offset + 3);
        width = view.getUint16(offset + 5);
      }
      if (marker === 0xda) { scan = true; break; }
      offset += length;
    }
    if (!scan || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) throw malformed();
    info = { type: "image/jpeg", width, height };
  } else if (bytes.length >= 20 && ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") {
    if (view.getUint32(4, true) + 8 !== bytes.length) throw malformed();
    let offset = 12;
    let width = 0;
    let height = 0;
    let image = false;
    while (offset + 8 <= bytes.length) {
      const kind = ascii(offset, 4);
      const length = view.getUint32(offset + 4, true);
      const start = offset + 8;
      if (length > bytes.length - start) throw malformed();
      if (kind === "VP8X") {
        if (length !== 10 || width || image) throw malformed();
        if ((bytes[start]! & 2) !== 0) throw new Error("ไม่รองรับภาพเคลื่อนไหว");
        width = 1 + (bytes[start + 4]! | bytes[start + 5]! << 8 | bytes[start + 6]! << 16);
        height = 1 + (bytes[start + 7]! | bytes[start + 8]! << 8 | bytes[start + 9]! << 16);
      } else if (kind === "VP8 ") {
        if (image || length < 10 || (bytes[start]! & 1) !== 0 || ascii(start + 3, 3) !== "\u009d\u0001\u002a") throw malformed();
        const encodedWidth = view.getUint16(start + 6, true) & 0x3fff;
        const encodedHeight = view.getUint16(start + 8, true) & 0x3fff;
        if (width && (width !== encodedWidth || height !== encodedHeight)) throw malformed();
        width = encodedWidth;
        height = encodedHeight;
        image = true;
      } else if (kind === "VP8L") {
        if (image || length < 5 || bytes[start] !== 0x2f) throw malformed();
        const bits = view.getUint32(start + 1, true);
        const encodedWidth = (bits & 0x3fff) + 1;
        const encodedHeight = ((bits >>> 14) & 0x3fff) + 1;
        if (width && (width !== encodedWidth || height !== encodedHeight)) throw malformed();
        width = encodedWidth;
        height = encodedHeight;
        image = true;
      }
      offset = start + length + (length % 2);
    }
    if (!image || offset !== bytes.length) throw malformed();
    info = { type: "image/webp", width, height };
  }
  if (!info) throw new Error("เลือกภาพ JPEG, PNG หรือ WebP เท่านั้น ไม่รองรับ SVG/HTML");
  if (mime && mime !== info.type) throw new Error("ชนิดไฟล์ไม่ตรงกับข้อมูลภาพ");
  if (!info.width || !info.height) throw malformed();
  if (info.width * info.height > SHARE_PHOTO_MAX_PIXELS) throw new Error("ภาพต้องไม่เกิน 24 ล้านพิกเซล");
  return info;
}

export async function loadSharePhoto(file: File): Promise<ImageBitmap> {
  if (file.size > SHARE_PHOTO_MAX_BYTES) throw new Error("ภาพต้องไม่เกิน 10 MiB");
  const info = inspectSharePhoto(new Uint8Array(await file.arrayBuffer()), file.type);
  let bitmap: ImageBitmap;
  try {
    // Native decoder applies EXIF orientation; Canvas exports only new raster pixels.
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("อ่านภาพไม่สำเร็จ เลือกไฟล์ JPEG, PNG หรือ WebP ที่สมบูรณ์");
  }
  if (!((bitmap.width === info.width && bitmap.height === info.height) ||
    (bitmap.width === info.height && bitmap.height === info.width))) {
    bitmap.close();
    throw new Error("ขนาดภาพที่ถอดรหัสไม่ตรงกับไฟล์");
  }
  return bitmap;
}
