import { BufferTarget, CanvasSource, Mp4OutputFormat, Output } from "mediabunny";
import { rasterizeShareSvg, type RasterPhoto } from "./raster";

/** Share Video timeline: the draw-in animation, then the finished card held still. */
export const SHARE_VIDEO = { drawSeconds: 6, holdSeconds: 2, fps: 30 } as const;

const VIDEO_BITRATE = 8_000_000;
const KEY_FRAME_SECONDS = 2;
const H264_CODECS = ["avc1.640028", "avc1.4d0028", "avc1.640033", "avc1.42E01F"] as const;
const VIDEO_FAILED = "สร้างวิดีโอไม่สำเร็จ ลองอีกครั้ง";

/** The first H.264 codec string this browser can encode at width x height, or null when it cannot make a Share Video. */
export async function shareVideoSupport(width: number, height: number): Promise<string | null> {
  if (typeof VideoEncoder === "undefined") return null;
  for (const codec of H264_CODECS) {
    try {
      const { supported } = await VideoEncoder.isConfigSupported({ codec, width, height, bitrate: VIDEO_BITRATE, framerate: SHARE_VIDEO.fps });
      if (supported) return codec;
    } catch { /* an unknown codec string counts as unsupported */ }
  }
  return null;
}

/** One stretch of a video: a card drawn in over `drawSeconds`, then held finished for `holdSeconds`. `frameSvg(progress)` must already be opaque, as H.264 has no alpha. */
export interface VideoSegment { frameSvg: (progress: number) => string; drawSeconds: number; holdSeconds: number }

/**
 * Segments played back to back -> one MP4 at width x height.
 * `onProgress` receives 0..1 over the whole video; `signal` abort rejects and discards the partial file.
 */
export async function renderSegmentsVideo(
  segments: readonly VideoSegment[],
  width: number,
  height: number,
  photo: RasterPhoto | null,
  codec: string,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  const { fps } = SHARE_VIDEO;
  const plan = segments.map((segment) => ({ segment, drawFrames: Math.round(segment.drawSeconds * fps), holdFrames: Math.round(segment.holdSeconds * fps) }));
  const total = plan.reduce((sum, { drawFrames, holdFrames }) => sum + drawFrames + holdFrames, 0);
  const rasterize = (segment: VideoSegment, progress: number) => rasterizeShareSvg(segment.frameSvg(progress), width, height, photo);

  const first = await rasterize(plan[0]!.segment, 0);
  // One canvas the encoder reads from; each rasterized frame is copied in.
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
    const frame = 1 / fps;
    let written = 0;
    for (const [s, { segment, drawFrames, holdFrames }] of plan.entries()) {
      for (let i = 0; i < drawFrames; i++) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        const raster = s === 0 && i === 0 ? first : await rasterize(segment, i / drawFrames);
        context.drawImage(raster, 0, 0);
        await source.add(written++ * frame, frame);
        onProgress(written / total);
      }
      const last = await rasterize(segment, 1);
      context.drawImage(last, 0, 0);
      for (let i = 0; i < holdFrames; i++) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        await source.add(written++ * frame, frame);
        onProgress(written / total);
      }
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

/** Frame SVGs -> an 8 s MP4 at width x height: the Share Video of one card. */
export function renderShareVideo(
  frameSvg: (progress: number) => string,
  width: number,
  height: number,
  photo: RasterPhoto | null,
  codec: string,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  const { drawSeconds, holdSeconds } = SHARE_VIDEO;
  return renderSegmentsVideo([{ frameSvg, drawSeconds, holdSeconds }], width, height, photo, codec, onProgress, signal);
}

export function downloadMp4(blob: Blob, filename = "run-card.mp4"): void {
  if (blob.type !== "video/mp4") throw new Error("ไฟล์ที่สร้างไม่ใช่ MP4");
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  try { link.click(); } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
