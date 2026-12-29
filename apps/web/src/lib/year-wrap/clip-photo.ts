// The picture behind a photo clip, and colours that stay readable on it.
import { drawSharePhoto } from "../share-card/raster";
import { COLOR_THEMES, type ColorTheme } from "../share-card/themes";
import { STORY_SIZE } from "./cards/contract";
import { createLayer, paintBackground } from "./clip-canvas";
import type { PhotoClipOptions } from "./options";

const { width: W, height: H } = STORY_SIZE;
/** Black over the photo: `dark` over a dark one, up to `bright` over a white one. */
export interface Scrim { dark: number; bright: number }

export interface BackdropLook {
  /** Whether a photo is behind the drawing. */
  photo: boolean;
  ink: string; muted: string; accent: string;
  /** Goes under text and lines, wider than they are, so they stand out from a photo; null on a theme, which needs none. */
  casing: string | null;
}

type Rgb = [number, number, number];
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
function luminance([r, g, b]: Rgb): number {
  const linear = (value: number) => { const v = value / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** The accent, brightened until it reads on a darkened photo: first at full strength, so it keeps its hue, then towards white. */
export function accentOnPhoto(accent: string): string {
  let color = rgb(accent);
  if (luminance(color) < 0.3) color = color.map((value) => Math.round(value * 255 / Math.max(...color, 1))) as Rgb;
  while (luminance(color) < 0.3) color = color.map((value) => Math.min(255, Math.ceil(value + (255 - value) * 0.05))) as Rgb;
  return `#${color.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

function brightness(layer: CanvasRenderingContext2D): number {
  const sample = document.createElement("canvas");
  sample.width = 9;
  sample.height = 16;
  const context = sample.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(layer.canvas, 0, 0, sample.width, sample.height);
  const { data } = context.getImageData(0, 0, sample.width, sample.height);
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) sum += 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!;
  return sum / (data.length / 4) / 255;
}

/** Fills the frame with the photo under a scrim, or with the theme, and returns the colours to draw with. */
export function createBackdrop(scrim: Scrim): (context: CanvasRenderingContext2D, look: Omit<PhotoClipOptions, "seconds" | "text">, photo: ImageBitmap | null) => BackdropLook {
  let layer: CanvasRenderingContext2D | undefined;
  let held: { photo: ImageBitmap; cropX: number; cropY: number } | undefined;
  return (context, { themeId, background, cropX, cropY }, photo) => {
    const theme: ColorTheme = COLOR_THEMES[themeId];
    if (background !== "photo" || !photo) {
      paintBackground(context, theme);
      return { photo: false, ink: theme.ink, muted: theme.muted, accent: theme.accent, casing: null };
    }
    layer ??= createLayer();
    if (held?.photo !== photo || held.cropX !== cropX || held.cropY !== cropY) {
      layer.globalAlpha = 1;
      // A PNG photo may be see-through; a video is not.
      layer.fillStyle = "#000000";
      layer.fillRect(0, 0, W, H);
      drawSharePhoto(layer, { bitmap: photo, cropX, cropY }, W, H);
      layer.globalAlpha = scrim.dark + (scrim.bright - scrim.dark) * brightness(layer);
      layer.fillRect(0, 0, W, H);
      held = { photo, cropX, cropY };
    }
    context.globalAlpha = 1;
    context.drawImage(layer.canvas, 0, 0);
    return { photo: true, ink: "#FFFFFF", muted: "#F2F2F2", accent: accentOnPhoto(theme.accent), casing: "rgba(0, 0, 0, 0.55)" };
  };
}
