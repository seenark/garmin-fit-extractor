// Draws a Year Cover moment on the 1080x1920 canvas.
import { BRAND_MARK } from "../share-card/model";
import { STORY_SIZE } from "./cards/contract";
import { clipFont, context2d, paintText } from "./clip-canvas";
import { createBackdrop } from "./clip-photo";
import { coverAt, coverFigures, type CoverStory } from "./cover";
import type { WrapOptions } from "./options";

const { width: W, height: H } = STORY_SIZE;
const MARGIN = 72;
const YEAR_WIDTH = 960;
const CELL = YEAR_WIDTH / 4;
const YEAR_Y = { counting: 1770, settled: 1590 } as const;
const FADE_TOP = 900;

export function createCoverPainter(canvas: HTMLCanvasElement, story: CoverStory) {
  const context = context2d(canvas);
  const backdrop = createBackdrop({ dark: 0.06, bright: 0.12 });
  const figures = coverFigures(story.totals);

  context.font = clipFont(800, 100);
  const size = 100 * CELL / Math.max(...Array.from("0123456789", (digit) => context.measureText(digit).width));
  context.font = clipFont(800, size);
  const ascent = context.measureText("0123456789").actualBoundingBoxAscent;

  return {
    draw(look: Pick<WrapOptions, "cover" | "brand">, seconds: number, photo: ImageBitmap | null = null): void {
      const moment = coverAt(story, look.cover, seconds);
      const colors = backdrop(context, look.cover, photo);
      context.save();
      if (colors.casing) {
        const fade = context.createLinearGradient(0, FADE_TOP, 0, H);
        fade.addColorStop(0, "rgba(0, 0, 0, 0)");
        fade.addColorStop(0.5, "rgba(0, 0, 0, 0.7)");
        fade.addColorStop(1, "rgba(0, 0, 0, 0.92)");
        context.fillStyle = fade;
        context.fillRect(0, FADE_TOP, W, H - FADE_TOP);
        context.shadowColor = colors.casing;
        context.shadowBlur = 24;
      }

      const baseline = YEAR_Y.counting + (YEAR_Y.settled - YEAR_Y.counting) * moment.lift;
      context.globalAlpha = moment.alpha;
      if (look.cover.text) paintText(context, look.cover.text, MARGIN, baseline - ascent - 32, 500, 46, colors.ink, { max: W - 2 * MARGIN });
      Array.from(String(moment.year), (digit, i) =>
        paintText(context, digit, (W - YEAR_WIDTH) / 2 + CELL * (i + 0.5), baseline, 800, size, colors.ink, { align: "center" }));

      if (moment.totals > 0) {
        context.globalAlpha = moment.totals;
        figures.forEach(({ value, label }, i) => {
          const x = MARGIN + i * 330;
          paintText(context, value, x, 1690, 800, 88, i === 0 ? colors.accent : colors.ink, { max: 300 });
          paintText(context, label, x, 1742, 500, 36, colors.ink);
        });
      }

      context.globalAlpha = 1;
      if (look.brand) paintText(context, BRAND_MARK, W / 2, 1844, 500, 28, colors.muted, { align: "center" });
      context.restore();
    },
  };
}
