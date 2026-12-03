import { BufferTarget, CanvasSource, Mp4OutputFormat, Output } from "mediabunny";
import type { ShareInput } from "./model";
import { SHARE_SIZES, type ShareOptions } from "./options";
import { rasterizeShareSvg, type RasterPhoto } from "./raster";
import type { ShareRenderContext } from "./styles";
import { renderShareSvg } from "./svg";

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

/**
 * Pinned input + options -> an 8 s MP4. H.264 has no alpha, so a transparent card gets the theme background.
 * `onProgress` receives 0..1; `signal` abort rejects and discards the partial file.
 */
export async function renderShareVideo(
  input: ShareInput,
  options: ShareOptions,
  ctx: ShareRenderContext,
  photo: RasterPhoto | null,
  codec: string,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  const opaque: ShareOptions = options.background === "transparent" ? { ...options, background: "theme" } : options;
  const framePhoto = opaque.background === "photo" ? photo : null;
  const { fps, drawSeconds, holdSeconds } = SHARE_VIDEO;
  const drawFrames = drawSeconds * fps;
  const holdFrames = holdSeconds * fps;
  const total = drawFrames + holdFrames;
  const rasterize = (progress: number, width: number, height: number) => rasterizeShareSvg(renderShareSvg(input, opaque, { ...ctx, progress }), width, height, framePhoto);

  const { width, height } = SHARE_SIZES[opaque.size];
  const first = await rasterize(0, width, height);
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
    for (let i = 0; i < drawFrames; i++) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const raster = i === 0 ? first : await rasterize(i / drawFrames, width, height);
      context.drawImage(raster, 0, 0);
      await source.add(i * frame, frame);
      onProgress((i + 1) / total);
    }
    const last = await rasterize(1, width, height);
    context.drawImage(last, 0, 0);
    for (let i = drawFrames; i < total; i++) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      await source.add(i * frame, frame);
      onProgress((i + 1) / total);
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

export function downloadMp4(blob: Blob): void {
  if (blob.type !== "video/mp4") throw new Error("ไฟล์ที่สร้างไม่ใช่ MP4");
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "run-card.mp4";
  document.body.append(link);
  try { link.click(); } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
