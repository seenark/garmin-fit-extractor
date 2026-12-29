// Year Grid straight onto a 2D canvas, like Year Lines.
import { BRAND_MARK } from "../share-card/model";
import { COLOR_THEMES, type ColorTheme } from "../share-card/themes";
import { STORY_SIZE } from "./cards/contract";
import { context2d, createLayer, paintBackground, paintText, trace } from "./clip-canvas";
import { gridAt, highlightColor, type GridStory } from "./grid";
import type { WrapOptions } from "./options";

const { width: W, height: H } = STORY_SIZE;
const MARGIN = 72;
const RIGHT = W - MARGIN;

/** Draws Year Grid on a 1080x1920 canvas. Fonts must be loaded first. Drawing any moment gives the same picture whatever was drawn before it. */
export function createGridPainter(canvas: HTMLCanvasElement, story: GridStory): { draw(look: Pick<WrapOptions, "grid" | "brand">, seconds: number): void } {
  const context = context2d(canvas);
  const pen = Math.max(2.5, story.cell * 0.045);
  const layer = createLayer();
  layer.lineJoin = layer.lineCap = "round";
  layer.lineWidth = pen;
  let inked = 0;
  let inkedTheme: ColorTheme | undefined;

  const finished = (upTo: number, theme: ColorTheme, highlight: string) => {
    if (upTo < inked || theme !== inkedTheme) {
      inkedTheme = theme;
      layer.clearRect(0, 0, W, H);
      inked = 0;
    }
    for (; inked < upTo; inked++) {
      const run = story.runs[inked]!;
      if (!run.path) continue;
      layer.strokeStyle = story.highlights.has(run) ? highlight : theme.ink;
      trace(layer, run.path, 1);
      layer.stroke();
    }
    return layer.canvas;
  };

  return {
    draw({ grid, brand }, seconds) {
      const theme = COLOR_THEMES[grid.themeId];
      const highlight = highlightColor(theme);
      const moment = gridAt(story, grid, seconds);
      paintBackground(context, theme);
      context.drawImage(finished(moment.settled, theme, highlight), 0, 0);

      context.lineJoin = context.lineCap = "round";
      context.lineWidth = pen;
      context.strokeStyle = context.fillStyle = highlight;
      for (const { run, drawn, glow } of moment.live) {
        context.globalAlpha = glow;
        const head = trace(context, story.runs[run]!.path!, drawn);
        context.stroke();
        if (drawn < 1) {
          context.beginPath();
          context.arc(...head, pen * 1.4, 0, 2 * Math.PI);
          context.fill();
        }
      }

      context.globalAlpha = 1;
      paintText(context, String(story.year), MARGIN, 236, 600, 40, theme.ink);
      paintText(context, moment.label, RIGHT, 236, 600, 40, theme.ink, { align: "right" });
      const distance = paintText(context, Math.round(moment.distanceMeters / 1000).toLocaleString("en-US"), MARGIN - 4, 1640, 800, 230, theme.ink, { stretch: 1.3, max: 780 });
      const figures = [`${moment.runCount.toLocaleString("en-US")} ครั้ง`, `${Math.floor(moment.timerSeconds / 3600).toLocaleString("en-US")} ชั่วโมง`];
      if (grid.elevation && moment.elevationGainMeters !== null) figures.push(`+${Math.round(moment.elevationGainMeters).toLocaleString("en-US")} m`);
      figures.forEach((figure, i) => {
        const align = i === 0 ? "left" : i === figures.length - 1 ? "right" : "center";
        paintText(context, figure, { left: MARGIN, center: W / 2, right: RIGHT }[align], 1716, 600, 38, theme.ink, { align });
      });
      if (brand) paintText(context, BRAND_MARK, W / 2, 1844, 500, 28, theme.muted, { align: "center" });
      context.globalAlpha = moment.unit;
      paintText(context, "KM", MARGIN + distance + 18, 1640, 800, 72, theme.ink, { stretch: 1.2 });
    },
  };
}
