// Canvas pieces the clip formats of Year Wrap draw with.
import type { ColorTheme } from "../share-card/themes";
import { STORY_SIZE } from "./cards/contract";
import type { LinesPath, LinesRun, LinesStory } from "./lines";
import { LINES_FONT_FAMILY } from "./lines-fonts";

export type ClipWeight = 500 | 600 | 800;

export function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("เบราว์เซอร์นี้ไม่รองรับ Canvas");
  return context;
}

/** An empty canvas the size of the frame. */
export function createLayer(): CanvasRenderingContext2D {
  const canvas = document.createElement("canvas");
  canvas.width = STORY_SIZE.width;
  canvas.height = STORY_SIZE.height;
  return context2d(canvas);
}

export const clipFont = (weight: ClipWeight, size: number) =>
  `${weight} ${size}px ${weight === 500 ? "Kanit" : `"${LINES_FONT_FAMILY}"`}, sans-serif`;

/** Fills the whole frame with the theme's background. */
export function paintBackground(context: CanvasRenderingContext2D, { background, surface }: ColorTheme): void {
  const { width, height } = STORY_SIZE;
  const sky = context.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, background);
  sky.addColorStop(1, surface);
  context.globalAlpha = 1;
  context.fillStyle = sky;
  context.fillRect(0, 0, width, height);
}

/** Draws one line of text and returns its width. Shrinks the whole text, never clips it, when it is wider than `max`. */
export function paintText(context: CanvasRenderingContext2D, value: string, x: number, y: number, weight: ClipWeight, size: number, color: string,
  { align = "left", stretch = 1, max = Infinity }: { align?: CanvasTextAlign; stretch?: number; max?: number } = {}): number {
  context.save();
  context.font = clipFont(weight, size);
  context.textAlign = align;
  context.fillStyle = color;
  const width = context.measureText(value).width * stretch;
  const fit = Math.min(1, max / width);
  context.translate(x, y);
  context.scale(stretch * fit, fit);
  context.fillText(value, 0, 0);
  context.restore();
  return width * fit;
}

/** Traces the first `drawn` share of the line into the current path and returns where it ends. */
export function trace(context: CanvasRenderingContext2D, { points, lengths }: LinesPath, drawn: number): readonly [number, number] {
  const length = lengths[lengths.length - 1]! * drawn;
  let head = points[0]!;
  context.beginPath();
  context.moveTo(...head);
  for (let i = 1; i < points.length; i++) {
    if (lengths[i]! <= length) {
      head = points[i]!;
      context.lineTo(...head);
      continue;
    }
    const [ax, ay] = points[i - 1]!;
    const [bx, by] = points[i]!;
    const t = (length - lengths[i - 1]!) / (lengths[i]! - lengths[i - 1]!);
    head = [ax + (bx - ax) * t, ay + (by - ay) * t];
    context.lineTo(...head);
    break;
  }
  return head;
}

/**
 * The finished lines, on a layer that is only added to, so a frame never redraws the year. Returns the layer holding runs[0..upTo).
 * `penOf` gives how a run is drawn, or null to leave it out.
 */
export function createInkLayer(story: LinesStory, penOf: (run: LinesRun) => { width: number; alpha: number } | null): (upTo: number, theme: ColorTheme) => HTMLCanvasElement {
  const context = createLayer();
  context.lineJoin = context.lineCap = "round";
  let inked = 0;
  let inkedTheme: ColorTheme | undefined;
  return (upTo, theme) => {
    if (upTo < inked || theme !== inkedTheme) {
      inkedTheme = theme;
      context.strokeStyle = theme.ink;
      context.clearRect(0, 0, STORY_SIZE.width, STORY_SIZE.height);
      inked = 0;
    }
    for (; inked < upTo; inked++) {
      const run = story.runs[inked]!;
      const pen = run.path && penOf(run);
      if (!pen) continue;
      context.lineWidth = pen.width;
      context.globalAlpha = pen.alpha;
      trace(context, run.path!, 1);
      context.stroke();
    }
    return context.canvas;
  };
}
