// A clip format as a file. Both kinds of file paint with the live painter, so the saved picture is the one on screen.
import { canvasToPng } from "../share-card/raster";
import { SHARE_VIDEO } from "../share-card/video-file";
import type { Clip, ClipPainter } from "./clips";
import { createLayer } from "./clip-canvas";
import { loadLinesFonts } from "./lines-fonts";
import type { WrapOptions } from "./options";
import { encodeCanvasVideo } from "./video";

/** A painter for an export. Abort rejects at once, also while the painter is still being made; one that arrives late is freed. */
async function makePainter(clip: Clip, canvas: HTMLCanvasElement, signal?: AbortSignal): Promise<ClipPainter> {
  const made = Promise.resolve(clip.createPainter(canvas));
  if (!signal) return made;
  const { promise, resolve, reject } = Promise.withResolvers<ClipPainter>();
  const abort = () => reject(new DOMException("Aborted", "AbortError"));
  if (signal.aborted) abort();
  else signal.addEventListener("abort", abort, { once: true });
  made.then((painter) => {
    signal.removeEventListener("abort", abort);
    if (signal.aborted) painter.dispose?.();
    else resolve(painter);
  }, reject);
  return promise;
}

export async function renderClipVideo({ clip, options, photo, codec, onProgress, signal }: {
  clip: Clip;
  options: WrapOptions;
  photo: ImageBitmap | null;
  /** From `shareVideoSupport(1080, 1920)`. */
  codec: string;
  onProgress: (fraction: number) => void;
  signal?: AbortSignal;
}): Promise<Blob> {
  await loadLinesFonts();
  const { fps } = SHARE_VIDEO;
  let painter: ClipPainter | undefined;
  try {
    return await encodeCanvasVideo({
      frames: Math.round(clip.seconds(options) * fps),
      codec,
      onProgress,
      signal,
      drawFrame: async (context, frame) => {
        painter ??= await makePainter(clip, context.canvas, signal);
        await painter.whenReady?.(options, frame / fps, signal);
        painter.draw(options, frame / fps, photo);
      },
    });
  } finally {
    painter?.dispose?.();
  }
}

/** The final picture. */
export async function renderClipPng(clip: Clip, options: WrapOptions, photo: ImageBitmap | null, signal?: AbortSignal): Promise<Blob> {
  await loadLinesFonts();
  const { canvas } = createLayer();
  const painter = await makePainter(clip, canvas, signal);
  try {
    const seconds = clip.seconds(options);
    await painter.whenReady?.(options, seconds, signal);
    painter.draw(options, seconds, photo);
    return await canvasToPng(canvas);
  } finally {
    painter.dispose?.();
  }
}
