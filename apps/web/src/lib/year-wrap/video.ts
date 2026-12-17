// The whole story as one MP4. Each video frame is one or two rasterised card frames (two while a cross-fade runs), blended on a canvas.
import { BufferTarget, CanvasSource, Mp4OutputFormat, Output } from "mediabunny";
import { rasterizeShareSvg, type RasterPhoto } from "../share-card/raster";
import { SHARE_VIDEO } from "../share-card/video-file";
import { STORY_SIZE, type RenderCtx, type StoryCard } from "./cards/contract";
import { renderWrapSvg } from "./render";
import { frameAt, storyTimeline } from "./timeline";

const VIDEO_BITRATE = 8_000_000;
const KEY_FRAME_SECONDS = 2;
const VIDEO_FAILED = "สร้างวิดีโอไม่สำเร็จ ลองอีกครั้ง";

export interface WrapVideoRequest {
  cards: readonly StoryCard[];
  /** The render context of one card (its photos, the opaque background); the video never reads the user's reduced-motion setting. */
  ctxFor: (card: StoryCard) => RenderCtx;
  photo: RasterPhoto | null;
  /** From `shareVideoSupport(1080, 1920)`. */
  codec: string;
  /** 0..1 over the whole video. */
  onProgress: (fraction: number) => void;
  /** Aborting rejects with an AbortError and discards the partial file. */
  signal?: AbortSignal;
}

/** Every card of the story, 1080x1920 at 30 fps, H.264 in MP4. Callable on its own (it touches no UI). */
export async function renderWrapVideo({ cards, ctxFor, photo, codec, onProgress, signal }: WrapVideoRequest): Promise<Blob> {
  if (cards.length === 0) throw new Error(VIDEO_FAILED);
  const { width, height } = STORY_SIZE;
  const { fps } = SHARE_VIDEO;
  const timeline = storyTimeline(cards);
  const frames = Math.max(1, Math.round(timeline.total * fps));
  const contexts = cards.map(ctxFor);

  // A card frame repeats while it holds still (and across the encoder's frames of a hold); rasterise each distinct one once. Three entries cover a cross-fade.
  const rasters = new Map<string, HTMLCanvasElement>();
  const raster = async (index: number, { progress, step }: { progress: number; step: number }) => {
    const key = `${index}:${progress.toFixed(4)}:${step}`;
    const cached = rasters.get(key);
    if (cached) {
      // Most recently used goes last, so the held outgoing frame survives the incoming card's new frames.
      rasters.delete(key);
      rasters.set(key, cached);
      return cached;
    }
    const canvas = await rasterizeShareSvg(renderWrapSvg(cards[index]!, { progress, step }, contexts[index]!), width, height, photo);
    rasters.set(key, canvas);
    if (rasters.size > 3) rasters.delete(rasters.keys().next().value!);
    return canvas;
  };

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error(VIDEO_FAILED);

  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
  const source = new CanvasSource(canvas, { codec: "avc", fullCodecString: codec, bitrate: VIDEO_BITRATE, keyFrameInterval: KEY_FRAME_SECONDS });
  output.addVideoTrack(source, { frameRate: fps });
  try {
    await output.start();
    for (let i = 0; i < frames; i++) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const { from, to, alpha } = frameAt(timeline, i / fps);
      context.globalAlpha = 1;
      context.drawImage(await raster(from.index, from.frame), 0, 0);
      if (to) {
        context.globalAlpha = alpha;
        context.drawImage(await raster(to.index, to.frame), 0, 0);
        context.globalAlpha = 1;
      }
      await source.add(i / fps, 1 / fps);
      onProgress((i + 1) / frames);
    }
    await output.finalize();
  } catch (error) {
    await output.cancel().catch(() => undefined);
    throw error;
  }
  const buffer = (output.target as BufferTarget).buffer;
  if (!buffer) throw new Error(VIDEO_FAILED);
  return new Blob([buffer], { type: "video/mp4" });
}
