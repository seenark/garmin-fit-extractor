import { loadShareFontAssets, SHARE_FONT_PROBE_ROWS, SHARE_FONT_PROBE_ROW_HEIGHT } from "./fonts";

const PNG_FAILED = "สร้าง PNG ไม่สำเร็จ ลองอีกครั้ง";
const FONT_READY_TIMEOUT_MS = 10_000;

async function loadSvgImage(svg: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  try { await image.decode(); } catch { throw new Error(PNG_FAILED); }
  return image;
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/**
 * An SVG used as an image loads its own @font-face fonts asynchronously, and until a face is
 * loaded its text paints as nothing, with no event to wait on. Draw a probe SVG that uses every
 * face until each face's text row has painted, so the real card is never drawn with missing text.
 * The browser reuses the loaded font data for later SVG images with the same @font-face.
 */
let fontsReady: Promise<void> | undefined;
function awaitSvgImageFonts(): Promise<void> {
  fontsReady ??= (async () => {
    const width = SHARE_FONT_PROBE_ROW_HEIGHT;
    const height = SHARE_FONT_PROBE_ROW_HEIGHT * SHARE_FONT_PROBE_ROWS;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("เบราว์เซอร์นี้ไม่รองรับ Canvas");
    const { probeSvg } = await loadShareFontAssets();
    const deadline = performance.now() + FONT_READY_TIMEOUT_MS;
    for (;;) {
      context.clearRect(0, 0, width, height);
      context.drawImage(await loadSvgImage(probeSvg), 0, 0);
      const { data } = context.getImageData(0, 0, width, height);
      let painted = 0;
      for (let row = 0; row < SHARE_FONT_PROBE_ROWS; row++) {
        const start = row * SHARE_FONT_PROBE_ROW_HEIGHT * width * 4;
        for (let i = start + 3; i < start + SHARE_FONT_PROBE_ROW_HEIGHT * width * 4; i += 4) if (data[i]) { painted++; break; }
      }
      if (painted === SHARE_FONT_PROBE_ROWS) return;
      if (performance.now() > deadline) throw new Error(PNG_FAILED);
      await nextFrame();
    }
  })();
  fontsReady.catch(() => { fontsReady = undefined; });
  return fontsReady;
}

export interface RasterPhoto { bitmap: ImageBitmap; cropX: number; cropY: number }

/** Draws the photo to cover width x height at the user's crop position. */
export function drawSharePhoto(context: CanvasRenderingContext2D, photo: RasterPhoto, width: number, height: number): void {
  const scale = Math.max(width / photo.bitmap.width, height / photo.bitmap.height);
  const drawnWidth = photo.bitmap.width * scale;
  const drawnHeight = photo.bitmap.height * scale;
  context.drawImage(photo.bitmap, (width - drawnWidth) * Math.min(1, Math.max(0, photo.cropX)), (height - drawnHeight) * Math.min(1, Math.max(0, photo.cropY)), drawnWidth, drawnHeight);
}

/** SVG string -> canvas of exactly width x height. A photo is drawn first (cover + crop); a transparent SVG keeps real alpha. */
export async function rasterizeShareSvg(svg: string, width: number, height: number, photo?: RasterPhoto | null): Promise<HTMLCanvasElement> {
  await awaitSvgImageFonts();
  const image = await loadSvgImage(svg);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("เบราว์เซอร์นี้ไม่รองรับ Canvas");
  if (photo) drawSharePhoto(context, photo, width, height);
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

export function downloadPng(blob: Blob, filename = "run-card.png"): void {
  if (blob.type !== "image/png") throw new Error("ไฟล์ที่สร้างไม่ใช่ PNG");
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  try { link.click(); } finally {
    link.remove();
    // Keep the URL alive until the browser has accepted the download.
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
