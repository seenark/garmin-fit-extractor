// A clip format as a file. Both kinds of file paint with the live painter, so the saved picture is the one on screen.
import { canvasToPng } from "../share-card/raster";
import { SHARE_VIDEO } from "../share-card/video-file";
import type { Clip, ClipPainter } from "./clips";
import { createLayer } from "./clip-canvas";
import { loadLinesFonts } from "./lines-fonts";
import type { WrapOptions } from "./options";
import { encodeCanvasVideo } from "./video";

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
  return encodeCanvasVideo({
    frames: Math.round(options[clip.id].seconds * fps),
    codec,
    onProgress,
    signal,
    drawFrame: (context, frame) => {
      painter ??= clip.createPainter(context.canvas);
      painter.draw(options, frame / fps, photo);
    },
  });
}

/** The final picture. */
export async function renderClipPng(clip: Clip, options: WrapOptions, photo: ImageBitmap | null): Promise<Blob> {
  await loadLinesFonts();
  const { canvas } = createLayer();
  clip.createPainter(canvas).draw(options, options[clip.id].seconds, photo);
  return canvasToPng(canvas);
}
