// Year Lines straight onto a 2D canvas: finished lines pile up on a layer that is only added to, so a frame never redraws the year.
import { BRAND_MARK } from "../share-card/model";
import { COLOR_THEMES, type ColorTheme } from "../share-card/themes";
import { STORY_SIZE } from "./cards/contract";
import { clipFont, context2d, createInkLayer, createLayer, paintBackground, paintText, trace } from "./clip-canvas";
import { linesAt, linesFigures, raceColors, taglineParts, type LinesStory, type LiveLine } from "./lines";
import type { WrapOptions } from "./options";

const { width: W, height: H } = STORY_SIZE;
const MARGIN = 72;
const CONTENT = W - 2 * MARGIN;
const DIVIDER_X = 772;
const COUNT_X = 806;
const TAGLINE_SIZE = 50;
/** [width, alpha] of the soft passes under a glowing line. */
const HALO = [[30, 0.06], [20, 0.09], [13, 0.14]] as const;

/**
 * Draws Year Lines on a 1080x1920 canvas. Fonts must be loaded first. Drawing any moment gives the same picture whatever was drawn before it.
 * One painter serves every look: its layers are ~16 MB, too much to reallocate for each keystroke in the closing line.
 */
export function createLinesPainter(canvas: HTMLCanvasElement, story: LinesStory): { draw(look: Pick<WrapOptions, "lines" | "brand">, seconds: number): void } {
  const context = context2d(canvas);
  const lineCount = story.runs.reduce((count, run) => count + (run.path ? 1 : 0), 0);
  const races = story.runs.flatMap((run, i) => (run.race && run.path ? [i] : []));
  const pen = { width: lineCount < 40 ? 4 : 2, alpha: 0.24 + 0.5 * Math.min(1, 40 / lineCount) };
  const ink = createInkLayer(story, (run) => (run.race ? null : pen));
  const tinted = createLayer();
  // What the tinted layer holds: how many runs, in which theme.
  let tintedRuns = 0;
  let tintedTheme: ColorTheme | undefined;

  const tint = (runs: number, theme: ColorTheme) => {
    if (tintedRuns !== runs || tintedTheme !== theme) {
      tinted.globalCompositeOperation = "copy";
      tinted.drawImage(ink(runs, theme), 0, 0);
      tinted.globalCompositeOperation = "source-in";
      tinted.fillStyle = theme.accent;
      tinted.fillRect(0, 0, W, H);
      tintedRuns = runs;
      tintedTheme = theme;
    }
    return tinted.canvas;
  };

  const line = ({ run, drawn, glow }: LiveLine, color: string, body: number, halo: boolean) => {
    context.strokeStyle = color;
    const head = trace(context, story.runs[run]!.path!, drawn);
    if (halo) {
      for (const [width, alpha] of HALO) {
        context.globalAlpha = alpha * glow;
        context.lineWidth = width;
        context.stroke();
      }
    }
    context.globalAlpha = body;
    context.lineWidth = 6.5;
    context.stroke();
    if (drawn < 1) {
      context.globalAlpha = 1;
      context.beginPath();
      context.arc(...head, 10, 0, 2 * Math.PI);
      context.fill();
      context.lineWidth = 5;
      context.stroke();
    }
  };

  const text = paintText.bind(null, context);

  const tagline = (value: string, plain: string, accent: string) => {
    const parts = taglineParts(value);
    context.save();
    context.font = clipFont(600, TAGLINE_SIZE);
    context.textAlign = "left";
    const widths = parts.map((part) => context.measureText(part.text).width);
    const total = widths.reduce((sum, width) => sum + width, 0);
    const fit = Math.min(1, CONTENT / total);
    context.translate(W / 2, 1690);
    context.scale(fit, fit);
    let x = -total / 2;
    parts.forEach((part, i) => {
      context.fillStyle = part.accent ? accent : plain;
      context.fillText(part.text, x, 0);
      x += widths[i]!;
    });
    context.restore();
  };

  return {
    draw(look, seconds) {
      const theme = COLOR_THEMES[look.lines.themeId];
      const { background, ink: inkColor, muted, accent } = theme;
      const moment = linesAt(story, look.lines, seconds);
      paintBackground(context, theme);
      context.drawImage(ink(moment.settled, theme), 0, 0);
      if (moment.flash > 0) {
        context.globalAlpha = moment.flash;
        context.drawImage(tint(moment.settled, theme), 0, 0);
      }

      context.lineJoin = context.lineCap = "round";
      context.fillStyle = background;
      for (const live of moment.live) if (!story.runs[live.run]!.race) line(live, accent, live.glow, look.lines.glow);
      // Races go on top of every other line, and stay in their colour once drawn.
      const colors = raceColors(theme, races.length);
      races.forEach((run, i) => {
        const live = moment.live.find((other) => other.run === run) ?? (run < moment.settled ? { run, drawn: 1, glow: 0 } : null);
        if (live) line(live, colors[i]!, 1, look.lines.glow && live.glow > 0);
      });

      context.globalAlpha = moment.intro;
      text("YEAR IN RUNNING", MARGIN, 1226, 600, 40, accent);
      text(String(story.year), MARGIN - 6, 1396, 800, 208, inkColor, { stretch: 1.42, max: DIVIDER_X - 18 - (MARGIN - 6) });
      context.fillStyle = muted;
      context.fillRect(DIVIDER_X, 1236, 2, 164);
      const beside = { max: W - MARGIN - COUNT_X };
      text(moment.runCount.toLocaleString("en-US"), COUNT_X, 1322, 600, 104, accent, beside);
      text("RUNS", COUNT_X, 1362, 500, 30, inkColor, beside);
      text(moment.label, COUNT_X, 1400, 500, 30, muted, beside);
      context.globalAlpha = moment.intro * 0.5;
      context.fillRect(MARGIN, 1444, CONTENT, 2);
      context.globalAlpha = moment.intro;

      const figures = linesFigures(moment, look.lines.elevation);
      const column = CONTENT / figures.length;
      figures.forEach(({ label, value }, i) => {
        const x = MARGIN + column * i + (i ? 28 : 0);
        if (i) {
          context.fillStyle = muted;
          context.fillRect(MARGIN + column * i, 1472, 2, 104);
        }
        text(label, x, 1504, 500, 30, muted, { max: column - 44 });
        text(value, x, 1568, 600, 58, i ? inkColor : accent, { max: column - 44 });
      });

      tagline(look.lines.tagline, inkColor, accent);
      if (look.brand) text(BRAND_MARK, W / 2, 1844, 500, 28, muted, { align: "center" });
    },
  };
}
