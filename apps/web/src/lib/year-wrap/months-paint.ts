// Year Months straight onto a 2D canvas, like Year Lines.
import { BRAND_MARK } from "../share-card/model";
import { COLOR_THEMES, type ColorTheme } from "../share-card/themes";
import { STORY_SIZE } from "./cards/contract";
import { context2d, createInkLayer, paintBackground, paintText, trace } from "./clip-canvas";
import { MONTHS, type LinesStory } from "./lines";
import { buildGlobe, longestCaption, monthCell, monthsAt, type MonthsMoment, type Vec3 } from "./months";
import type { WrapOptions } from "./options";

const { width: W } = STORY_SIZE;
const MARGIN = 72;
const RIGHT = W - MARGIN;
const GLOBE = { x: W / 2, y: 806, radius: 456, tilt: -0.12 };

/** Draws Year Months on a 1080x1920 canvas. Fonts must be loaded first. Drawing any moment gives the same picture whatever was drawn before it. */
export function createMonthsPainter(canvas: HTMLCanvasElement, story: LinesStory): { draw(look: Pick<WrapOptions, "months" | "brand">, seconds: number): void } {
  const context = context2d(canvas);
  const runs = MONTHS.map((_, month) => story.runs.filter((run) => run.month === month));
  const ink = createInkLayer(story, ({ month }) => {
    const count = runs[month]!.length;
    return count > 20 ? { width: 1.6, alpha: 0.45 } : { width: 2.4, alpha: count > 8 ? 0.6 : 0.8 };
  });
  let globe: ReturnType<typeof buildGlobe> | undefined;

  const drawGrid = (moment: MonthsMoment, theme: ColorTheme) => {
    const shown = 1 - moment.globe;
    context.globalAlpha = shown;
    context.drawImage(ink(moment.settled, theme), 0, 0);
    context.strokeStyle = theme.accent;
    context.lineWidth = 4.5;
    const heads = moment.live.flatMap(({ run, drawn, glow }) => {
      const head = trace(context, story.runs[run]!.path!, drawn);
      context.globalAlpha = glow * shown;
      context.stroke();
      return drawn < 1 ? [head] : [];
    });
    context.globalAlpha = shown;
    context.fillStyle = theme.ink;
    for (const head of heads) {
      context.beginPath();
      context.arc(...head, 7, 0, 2 * Math.PI);
      context.fill();
    }
    MONTHS.forEach((name, month) => {
      const { x, y } = monthCell(month);
      const past = runs[month]!.length > 0 && (moment.month === null || month < moment.month);
      paintText(context, name, x, y + 24, 600, 30, month === moment.month ? theme.accent : past ? theme.ink : theme.muted);
    });
  };

  const drawGlobe = ({ globe: shown, yaw }: MonthsMoment, theme: ColorTheme, elevation: boolean) => {
    globe ??= buildGlobe(story);
    const [cosYaw, sinYaw, cosTilt, sinTilt] = [Math.cos(yaw), Math.sin(yaw), Math.cos(GLOBE.tilt), Math.sin(GLOBE.tilt)];
    /** Splits a route into the part facing the viewer and the part behind the globe. */
    const project = (route: readonly Vec3[], front: Path2D, back: Path2D) => {
      let last: Path2D | null = null;
      for (const [x, y, z] of route) {
        const depth = z * cosYaw - x * sinYaw;
        const px = GLOBE.x + (x * cosYaw + z * sinYaw) * GLOBE.radius;
        const py = GLOBE.y - (y * cosTilt - depth * sinTilt) * GLOBE.radius;
        const side = y * sinTilt + depth * cosTilt >= 0 ? front : back;
        if (side === last) side.lineTo(px, py);
        else side.moveTo(px, py);
        last = side;
      }
    };
    const stroke = (path: Path2D, color: string, width: number, alpha: number) => {
      context.strokeStyle = color;
      context.lineWidth = width;
      context.globalAlpha = alpha * shown;
      context.stroke(path);
    };
    const behind: Path2D[] = [];
    const fronts = globe.others.map((route) => {
      const front = new Path2D();
      const back = new Path2D();
      project(route, front, back);
      behind.push(back);
      return front;
    });
    for (const back of behind) stroke(back, theme.ink, 1.5, 0.1);
    for (const front of fronts) stroke(front, theme.ink, 2.6, 0.72);
    const rim = new Path2D();
    rim.arc(GLOBE.x, GLOBE.y, GLOBE.radius, 0, 2 * Math.PI);
    stroke(rim, theme.ink, 2.5, 0.8);
    const longest = new Path2D();
    project(globe.longest, longest, new Path2D());
    // The gap around it keeps it apart in themes whose accent is close to the ink.
    stroke(longest, theme.background, 16, 1);
    stroke(longest, theme.accent, 8, 1);
    context.globalAlpha = shown;
    longestCaption(story, elevation).forEach((line, i) => paintText(context, line, RIGHT, 236 + 46 * i, 600, 34, theme.accent, { align: "right", max: 520 }));
  };

  return {
    draw({ months, brand }, seconds) {
      const theme = COLOR_THEMES[months.themeId];
      const moment = monthsAt(story, months, seconds);
      paintBackground(context, theme);
      context.lineJoin = context.lineCap = "round";
      if (moment.globe < 1) drawGrid(moment, theme);
      if (moment.globe > 0) drawGlobe(moment, theme, months.elevation);

      context.globalAlpha = 1;
      paintText(context, "MY YEAR IN RUNNING", MARGIN, 236, 600, 34, theme.ink);
      paintText(context, String(story.year), MARGIN, 282, 600, 34, theme.ink);
      const distance = paintText(context, Math.round(moment.distanceMeters / 1000).toLocaleString("en-US"), MARGIN - 8, 1510, 800, 290, theme.ink, { stretch: 1.3, max: 780 });
      const figures = [`${moment.runCount.toLocaleString("en-US")} RUNS`, `${Math.floor(moment.timerSeconds / 3600).toLocaleString("en-US")} HOURS`];
      if (months.elevation && moment.elevationGainMeters !== null) figures.push(`+${Math.round(moment.elevationGainMeters).toLocaleString("en-US")} M`);
      figures.forEach((figure, i) => {
        const align = i === 0 ? "left" : i === figures.length - 1 ? "right" : "center";
        paintText(context, figure, { left: MARGIN, center: W / 2, right: RIGHT }[align], 1592, 600, 38, theme.ink, { align });
      });
      if (brand) paintText(context, BRAND_MARK, W / 2, 1844, 500, 28, theme.muted, { align: "center" });
      context.globalAlpha = moment.unit;
      paintText(context, "KM", MARGIN + distance + 14, 1510, 800, 72, theme.ink, { stretch: 1.2 });
    },
  };
}
