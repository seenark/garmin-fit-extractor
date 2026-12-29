// Year Art straight onto a 2D canvas: the words, and the routes drawn around them.
import { BRAND_MARK } from "../share-card/model";
import type { RouteBox } from "../share-card/styles/parts/route";
import { artAt, artWords, layoutArt, type ArtMark, type ArtStory } from "./art";
import { STORY_SIZE } from "./cards/contract";
import { clipFont, context2d, createLayer, paintText, trace, type ClipWeight } from "./clip-canvas";
import { createBackdrop, type BackdropLook } from "./clip-photo";
import type { WrapOptions } from "./options";

const { width: W, height: H } = STORY_SIZE;
const WORDS = { width: 620, size: 190, middle: 900, pad: 14 };
const LINE = 6.5;

interface Words { lines: { value: string; y: number }[]; size: number; boxes: RouteBox[] }

function paintLabel(context: CanvasRenderingContext2D, value: string, x: number, y: number, weight: ClipWeight, size: number, color: string, casing: string | null): void {
  if (casing) {
    context.save();
    context.font = clipFont(weight, size);
    context.textAlign = "center";
    context.lineJoin = "round";
    context.lineWidth = Math.max(5, size * 0.07);
    context.strokeStyle = casing;
    context.strokeText(value, x, y);
    context.restore();
  }
  paintText(context, value, x, y, weight, size, color, { align: "center" });
}

function setWords(context: CanvasRenderingContext2D, text: string): Words {
  const values = artWords(text);
  context.save();
  context.textAlign = "center";
  context.font = clipFont(800, 100);
  const widest = Math.max(1, ...values.map((value) => context.measureText(value).width));
  const size = Math.min(WORDS.size, WORDS.width / widest * 100);
  context.font = clipFont(800, size);
  const thai = values.some((value) => /[\u0E00-\u0E7F]/.test(value));
  const height = size * (thai ? 1.45 : 1.18);
  const top = WORDS.middle - height * values.length / 2;
  const lines = values.map((value, i) => ({ value, y: top + i * height + height / 2 + size * 0.35 }));
  const boxes = lines.map(({ value, y }) => {
    const ink = context.measureText(value);
    return {
      x: W / 2 - ink.actualBoundingBoxLeft - WORDS.pad,
      y: y - ink.actualBoundingBoxAscent - WORDS.pad,
      width: ink.actualBoundingBoxLeft + ink.actualBoundingBoxRight + 2 * WORDS.pad,
      height: ink.actualBoundingBoxAscent + ink.actualBoundingBoxDescent + 2 * WORDS.pad,
    };
  });
  context.restore();
  return { lines, size, boxes };
}

/** Draws Year Art on a 1080x1920 canvas. Fonts must be loaded first. Drawing any moment gives the same picture whatever was drawn before it. */
export function createArtPainter(canvas: HTMLCanvasElement, story: ArtStory): { draw(look: Pick<WrapOptions, "art" | "brand">, seconds: number, photo?: ImageBitmap | null): void } {
  const context = context2d(canvas);
  const backdrop = createBackdrop({ dark: 0.2, bright: 0.45 });
  let set: (Words & { text: string; marks: ArtMark[] }) | undefined;
  let ink: { layer: CanvasRenderingContext2D; key: string; inked: number } | undefined;

  const drawMark = (target: CanvasRenderingContext2D, { path, label, text }: ArtMark, drawn: number, colors: BackdropLook) => {
    target.lineJoin = target.lineCap = "round";
    const head = trace(target, path, drawn);
    if (colors.casing) {
      target.strokeStyle = colors.casing;
      target.lineWidth = LINE * 2;
      target.stroke();
    }
    target.strokeStyle = colors.accent;
    target.lineWidth = LINE;
    target.stroke();
    if (drawn < 1) {
      target.fillStyle = colors.accent;
      target.beginPath();
      target.arc(...head, LINE * 1.5, 0, 2 * Math.PI);
      target.fill();
    }
    if (text === null) return;
    target.globalAlpha = drawn;
    paintLabel(target, text, label.x + label.width / 2, label.y + 22, 600, 24, colors.photo ? colors.ink : colors.muted, colors.casing);
    target.globalAlpha = 1;
  };

  return {
    draw({ art, brand }, seconds, photo = null) {
      const colors = backdrop(context, art, photo);
      if (set?.text !== art.text) {
        const words = setWords(context, art.text);
        set = { ...words, text: art.text, marks: layoutArt(story, words.boxes) };
      }
      const { marks, lines, size } = set;
      const moment = artAt(marks.length, art, seconds);

      if (moment.settled > 0) {
        const key = JSON.stringify([art.themeId, art.text, colors.photo]);
        ink ??= { layer: createLayer(), key, inked: 0 };
        if (ink.key !== key || ink.inked > moment.settled) {
          ink.layer.clearRect(0, 0, W, H);
          ink.key = key;
          ink.inked = 0;
        }
        for (; ink.inked < moment.settled; ink.inked++) drawMark(ink.layer, marks[ink.inked]!, 1, colors);
        context.drawImage(ink.layer.canvas, 0, 0);
      }
      for (const { mark, drawn } of moment.live) drawMark(context, marks[mark]!, drawn, colors);

      for (const { value, y } of lines) paintLabel(context, value, W / 2, y, 800, size, colors.ink, colors.casing);
      if (brand) paintLabel(context, BRAND_MARK, W / 2, 1844, 500, 28, colors.muted, colors.casing);
    },
  };
}
