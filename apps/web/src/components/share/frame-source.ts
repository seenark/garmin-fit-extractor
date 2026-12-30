import type { RasterPhoto } from "../../lib/share-card/raster";

/** Frames of one loaded card. `progress` runs 0..1 over the draw-in; 1 is the finished card. */
export interface FrameRenderer {
  /** Standalone SVG with its fonts embedded, for the PNG and the Share Video. `opaque` replaces a transparent background with the theme's, as H.264 has no alpha. */
  frame(progress: number, opaque: boolean): string;
  /** SVG for inline display on the page, or null while its assets are still being prepared. */
  inline(progress: number): string | null;
}

/** A moving picture under the SVG, for one FrameSource. `progress` is the SVG's own 0..1. */
export interface FrameBackdrop {
  ready(progress: number, playing: boolean): boolean;
  whenReady(progress: number, signal?: AbortSignal): Promise<void>;
  draw(context: CanvasRenderingContext2D, progress: number): void;
  dispose(): void;
}

/**
 * What the shared PNG save, Share Video, Replay and save menu draw from. Build it with `useMemo`: its identity
 * is the cache key, so a new object means "different pixels" and a stable one means nothing needs redrawing.
 */
export interface FrameSource {
  width: number;
  height: number;
  /** The photo drawn behind the SVG, or null when the card draws none. */
  photo: RasterPhoto | null;
  /** True when the card has a transparent background; the PNG keeps it, the video cannot. */
  transparent: boolean;
  /** Loads fonts and style assets. */
  load(): Promise<FrameRenderer>;
  /** Opens the moving background; absent for a style without one. The preview and Replay share the one from `preview`, a save opens its own. */
  backdrop?: { preview(): Promise<FrameBackdrop>; open(): Promise<FrameBackdrop> };
}
