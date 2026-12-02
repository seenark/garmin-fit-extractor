const PNG_FAILED = "สร้าง PNG ไม่สำเร็จ ลองอีกครั้ง";

async function loadSvgImage(svg: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  try { await image.decode(); } catch { throw new Error(PNG_FAILED); }
  return image;
}

export interface RasterPhoto { bitmap: ImageBitmap; cropX: number; cropY: number }

/** SVG string -> canvas of exactly width x height. A photo is drawn first (cover + crop); a transparent SVG keeps real alpha. */
export async function rasterizeShareSvg(svg: string, width: number, height: number, photo?: RasterPhoto | null): Promise<HTMLCanvasElement> {
  // The first decode lets the browser fetch the SVG's embedded fonts; the second draws with them ready.
  await loadSvgImage(svg);
  const image = await loadSvgImage(svg);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("เบราว์เซอร์นี้ไม่รองรับ Canvas");
  if (photo) {
    const scale = Math.max(width / photo.bitmap.width, height / photo.bitmap.height);
    const drawnWidth = photo.bitmap.width * scale;
    const drawnHeight = photo.bitmap.height * scale;
    context.drawImage(photo.bitmap, (width - drawnWidth) * Math.min(1, Math.max(0, photo.cropX)), (height - drawnHeight) * Math.min(1, Math.max(0, photo.cropY)), drawnWidth, drawnHeight);
  }
  context.drawImage(image, 0, 0, width, height);
  return canvas;
}

export function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  const { promise, resolve, reject } = Promise.withResolvers<Blob>();
  try {
    canvas.toBlob((blob) => {
      if (!blob || blob.type !== "image/png") reject(new Error(PNG_FAILED));
      else resolve(blob);
    }, "image/png");
  } catch {
    reject(new Error(PNG_FAILED));
  }
  return promise;
}

export async function shareSvgToPng(svg: string, width: number, height: number, photo?: RasterPhoto | null): Promise<Blob> {
  return canvasToPng(await rasterizeShareSvg(svg, width, height, photo));
}

export function downloadPng(blob: Blob): void {
  if (blob.type !== "image/png") throw new Error("ไฟล์ที่สร้างไม่ใช่ PNG");
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "run-card.png";
  document.body.append(link);
  try { link.click(); } finally {
    link.remove();
    // Keep the URL alive until the browser has accepted the download.
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
