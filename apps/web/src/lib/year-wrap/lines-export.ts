// Year Lines as a file. Both formats paint with the live painter, so the saved picture is the one on screen.
import { canvasToPng } from "../share-card/raster";
import { SHARE_VIDEO } from "../share-card/video-file";
import { STORY_SIZE } from "./cards/contract";
import type { LinesStory } from "./lines";
import { loadLinesFonts } from "./lines-fonts";
import { createLinesPainter, type LinesLook, type LinesPainter } from "./lines-paint";
import { encodeCanvasVideo } from "./video";

export async function renderLinesVideo({ story, look, codec, onProgress, signal }: {
  story: LinesStory;
  look: LinesLook;
  /** From `shareVideoSupport(1080, 1920)`. */
  codec: string;
  onProgress: (fraction: number) => void;
  signal?: AbortSignal;
}): Promise<Blob> {
  await loadLinesFonts();
  const { fps } = SHARE_VIDEO;
  let painter: LinesPainter | undefined;
  return encodeCanvasVideo({
    frames: Math.round(look.lines.seconds * fps),
    codec,
    onProgress,
    signal,
    drawFrame: (context, frame) => {
      painter ??= createLinesPainter(context.canvas, story);
      painter.draw(look, frame / fps);
    },
  });
}

/** The final picture. */
export async function renderLinesPng(story: LinesStory, look: LinesLook): Promise<Blob> {
  await loadLinesFonts();
  const canvas = document.createElement("canvas");
  canvas.width = STORY_SIZE.width;
  canvas.height = STORY_SIZE.height;
  createLinesPainter(canvas, story).draw(look, look.lines.seconds);
  return canvasToPng(canvas);
}
