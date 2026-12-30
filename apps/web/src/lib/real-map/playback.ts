// What moving over the real map takes: tiles asked for ahead of the clock, passing frames that may lack detail, and faded edges.
import { mercatorX, mercatorY, project, type Camera, type Size } from "./camera";
import type { MapView, RealMap } from "./map";

/** Tiles are asked for this far ahead of the clock, looking at the camera this often. */
const AHEAD_SECONDS = 6;
const AHEAD_STEP = 0.2;
/** How long live playback may go on without the map's detail before the clock waits for it. */
const COARSE_SECONDS = 0.8;

export interface MapPlayback {
  /** True when the frame at `seconds` can be drawn; false starts fetching it. While `playing`, a gliding frame may lack detail for a moment. Throws MapFailure. */
  ready(seconds: number, playing: boolean): boolean;
  whenReady(seconds: number, signal?: AbortSignal): Promise<void>;
  /** The map of that moment with its edges faded where the tiles end, filling the canvas. */
  draw(context: CanvasRenderingContext2D, seconds: number): void;
  dispose(): void;
}

export interface MapScript {
  /** Changes when the same second shows other tiles (timing, detail). */
  key: string;
  seconds: number;
  viewAt(seconds: number): MapView;
  /** How far inside the edge of the map its fade reaches, in frame pixels. Its strength is what `close` leaves of 1. */
  fade(seconds: number): number;
}

/** A hex colour at this opacity. */
export const alpha = (color: string, share: number) => color + Math.round(share * 255).toString(16).padStart(2, "0");

/**
 * The map is drawn in whole tiles, those of the view's zoom that touch the archive's bounds. Where a view shows past them it fades into the
 * background instead of ending in a line.
 */
function fadeEdges(context: CanvasRenderingContext2D, camera: Camera, size: Size, [west, south, east, north]: RealMap["bounds"], background: string, reach: number): void {
  // A tile is 512 of the map's own pixels, 256 of the frame's.
  const tiles = 2 ** Math.max(0, Math.floor(Math.log2(camera.scale / 256)));
  const [left, top] = project(camera, [Math.floor(mercatorX(west) * tiles) / tiles, Math.floor(mercatorY(north) * tiles) / tiles], size);
  const [right, bottom] = project(camera, [Math.ceil(mercatorX(east) * tiles) / tiles, Math.ceil(mercatorY(south) * tiles) / tiles], size);
  const { width, height } = size;
  // [edge, towards the inside, vertical edge]
  for (const [edge, inward, vertical] of [[left, 1, true], [right, -1, true], [top, 1, false], [bottom, -1, false]] as const) {
    const span = vertical ? width : height;
    const inner = edge + inward * reach;
    // Only an edge that is on screen ends anything.
    if (inward > 0 ? edge <= 0 : edge >= span) continue;
    const gradient = context.createLinearGradient(vertical ? edge : 0, vertical ? 0 : edge, vertical ? inner : 0, vertical ? 0 : inner);
    gradient.addColorStop(0, background);
    gradient.addColorStop(1, alpha(background, 0));
    context.fillStyle = gradient;
    // Past the edge the first stop carries on, solid.
    const from = inward > 0 ? 0 : inner, length = inward > 0 ? inner : span - inner;
    if (vertical) context.fillRect(from, 0, length, height);
    else context.fillRect(0, from, width, length);
  }
}

/** `script` is asked on every call, so what the runner changes takes effect at once. */
export function createMapPlayback(map: RealMap, size: Size, script: () => MapScript): MapPlayback {
  /** The stretch already asked for, and under which key. */
  let scanned: { key: string; from: number; to: number } | null = null;
  const lookAhead = ({ key, seconds: total, viewAt }: MapScript, seconds: number) => {
    if (!scanned || scanned.key !== key || seconds < scanned.from || seconds > scanned.to) scanned = { key, from: seconds, to: seconds };
    const until = Math.min(total, seconds + AHEAD_SECONDS);
    const cameras: Camera[] = [];
    while (scanned.to < until) cameras.push(viewAt(scanned.to = Math.min(until, scanned.to + AHEAD_STEP)).camera);
    scanned.from = seconds;
    if (cameras.length) map.fetchAhead(cameras);
  };
  /** The latest moment played with all its detail. */
  let sharp = 0;
  /** The moment last waited for. */
  let awaited: number | null = null;

  return {
    ready(seconds, playing) {
      const now = script();
      lookAhead(now, seconds);
      const view = now.viewAt(seconds);
      const next = now.viewAt(seconds + 1 / 30).camera;
      const gliding = next.x !== view.camera.x || next.y !== view.camera.y || next.scale !== view.camera.scale;
      const missing = seconds - sharp;
      const drawable = map.show(view, playing && gliding && missing >= 0 && missing < COARSE_SECONDS);
      if (map.isWhole()) sharp = seconds;
      return drawable;
    },
    whenReady(seconds, signal) {
      const now = script();
      // Moments waited for one after another are an export, which goes on; one alone is a still, which needs no other tiles.
      if (awaited !== null && seconds > awaited && seconds - awaited <= AHEAD_STEP) lookAhead(now, seconds);
      awaited = seconds;
      return map.whenShown(now.viewAt(seconds), signal);
    },
    draw(context, seconds) {
      const now = script();
      const view = now.viewAt(seconds);
      // Draws the view unless it is already on the canvas; `ready` has said it may be drawn.
      map.show(view);
      context.globalAlpha = 1;
      context.drawImage(map.canvas, 0, 0, size.width, size.height);
      context.globalAlpha = 1 - view.close;
      if (context.globalAlpha > 0) fadeEdges(context, view.camera, size, map.bounds, view.theme.background, now.fade(seconds));
      context.globalAlpha = 1;
    },
    dispose: () => map.dispose(),
  };
}
