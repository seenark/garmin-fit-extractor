import { perspective, type Camera, type Point } from "../../real-map/camera";
import { thaiDay } from "../../summary-card/model";
import { svgDocument, textElement, type TextSpec } from "../draw";
import { flyoverAt, flyoverLayout, flyoverMoment, flyoverSetup, FLYOVER_MARGIN as MARGIN, TITLE_SIZE } from "../flyover";
import type { MetricView } from "../metrics";
import type { ShareCardModel } from "../model";
import { fitNumber, fitText, type TextMeasure } from "../text";
import { countFit, fade, momentK } from "../video";
import { routeElements } from "./parts/route";
import type { ShareRenderContext, ShareStyle } from "./index";

const LINE = 11;
const MAIN_SIZE = 104;
const MAIN_UNIT = 44;
const MAIN_GAP = 40;
const UNIT_GAP = 14;
const COLUMN_GAP = 24;
const SMALL = 24;
const CREDIT = "© OpenStreetMap";

const f = (value: number) => Math.round(value * 10) / 10;

const words = new Intl.Segmenter("th", { granularity: "word" });

/** One line, else two split between words, at the largest size that holds them. A title is never cut. */
function fitTitle(title: string, room: number, measure: TextMeasure): { lines: string[]; size: number } {
  const wide = (value: string) => measure(value, { weight: 800, italic: false, size: TITLE_SIZE });
  let lines = [title], widest = wide(title);
  if (widest > room) {
    for (const { index } of words.segment(title)) {
      const halves = [title.slice(0, index).trim(), title.slice(index).trim()];
      if (!halves[0] || !halves[1]) continue;
      const width = Math.max(wide(halves[0]), wide(halves[1]));
      if (width < widest) { lines = halves; widest = width; }
    }
  }
  return { lines, size: TITLE_SIZE * Math.min(1, room / widest) };
}

/** Text with a rim of the background, so it reads over the map. */
const rimmed = (spec: TextSpec, rim: string) => textElement(spec).replace("<text ", `<text stroke="${rim}" stroke-width="${f(spec.size / 4)}" stroke-linejoin="round" paint-order="stroke" `);

/** The route where the tilted map shows it, as far as `drawn` of its length on the ground. */
function placedRoute(camera: Camera, points: readonly Point[], shares: readonly number[], drawn: number, model: ShareCardModel): string {
  if (drawn <= 0) return "";
  const screen = points.map((point) => perspective(camera, point, model));
  let head = screen[0]!;
  let d = `M${f(head[0])} ${f(head[1])}`;
  for (let i = 1; i < screen.length; i++) {
    const [x, y] = screen[i]!;
    if (shares[i]! <= drawn) {
      head = screen[i]!;
      d += `L${f(x)} ${f(y)}`;
      continue;
    }
    const [ax, ay] = screen[i - 1]!;
    const t = (drawn - shares[i - 1]!) / (shares[i]! - shares[i - 1]!);
    head = [ax + (x - ax) * t, ay + (y - ay) * t];
    d += `L${f(head[0])} ${f(head[1])}`;
    break;
  }
  const { background, accent } = model.theme;
  // On BS21's blue a halo of the background lets the blue route sink into the map and the sea.
  const halo = model.theme.id === "bs21-2026" ? "#FFFFFF" : background;
  const stroke = (color: string, width: number, extra = "") => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${extra}/>`;
  const marker = drawn < 1 ? `<circle data-route-head="" cx="${f(head[0])}" cy="${f(head[1])}" r="${LINE * 1.5}" fill="${accent}" stroke="#FFFFFF" stroke-width="5"/>` : "";
  return `<g data-share-route="">${stroke(halo, LINE * 2, ' stroke-opacity=".85"')}${stroke(accent, LINE)}${marker}</g>`;
}

/**
 * Words at the bottom over a shade, the route above them. With a place the background stays clear for the real map and the route sits
 * where the camera puts it; without one (thumbnail) the theme's background carries the plain Route Shape.
 */
function render(model: ShareCardModel, ctx: ShareRenderContext): string {
  const { measure } = ctx;
  const { width, height, theme, place, route } = model;
  const { background, ink, muted, accent } = theme;
  const inner = width - 2 * MARGIN;
  const progress = ctx.progress ?? 1;
  const moment = flyoverMoment(progress);
  const { drawn } = moment;

  const title = fitTitle(model.title, inner, measure);
  const row = model.secondary.length > 0;
  const layout = flyoverLayout(model.size, title.lines.length, title.size, row);
  const parts: string[] = [];

  if (place) {
    if (moment.words > 0) {
      const top = layout.wordsTop - 160;
      parts.push(fade(moment.words,
        `<linearGradient id="flyover-shade" gradientUnits="userSpaceOnUse" x1="0" y1="${f(top)}" x2="0" y2="${f(layout.wordsTop + 40)}">`
        + `<stop offset="0" stop-color="${background}" stop-opacity="0"/><stop offset="1" stop-color="${background}" stop-opacity=".94"/></linearGradient>`
        + `<rect x="0" y="${f(top)}" width="${width}" height="${f(height - top)}" fill="url(#flyover-shade)"/>`));
    }
    if (route) {
      const at = flyoverAt(place, route, flyoverSetup(model), progress);
      parts.push(placedRoute(at.camera, at.points, at.shares, drawn, model));
    }
  } else if (route && drawn > 0) {
    // The same room the placed route has, whatever the title turns out to be.
    const { area } = flyoverLayout(model.size, 2, TITLE_SIZE, model.flyover.row);
    const box = { x: area.left, y: area.top, width: area.right - area.left, height: area.bottom - area.top };
    parts.push(routeElements(route, box, { line: accent, start: muted, end: ink }, LINE, drawn));
  }

  const content: string[] = [];
  title.lines.forEach((text, i) => content.push(textElement({ x: MARGIN, y: layout.titles[i]!, text, size: title.size, fill: ink, weight: 800 })));
  const day = model.flyover.day;
  const meta = [place?.province.name, day && thaiDay(day, true)].filter(Boolean).join("  ·  ");
  if (meta) {
    const fitted = fitText(meta, { weight: 500, italic: false }, 38, inner, measure, .7);
    content.push(textElement({ x: MARGIN, y: layout.meta, text: fitted.text, size: fitted.size, fill: muted, weight: 500 }));
  }
  content.push(mainNumbers(layout.main));
  if (row) {
    content.push(`<rect x="${MARGIN}" y="${f(layout.rule)}" width="${inner}" height="2" fill="${ink}" fill-opacity=".25"/>`);
    const column = (inner - COLUMN_GAP * (model.secondary.length - 1)) / model.secondary.length;
    model.secondary.forEach((item, i) => {
      const x = MARGIN + i * (column + COLUMN_GAP);
      const label = fitText(item.label, { weight: 500, italic: false }, 28, column, measure, .6);
      content.push(textElement({ x, y: layout.label, text: label.text, size: label.size, fill: muted, weight: 500 }));
      const unit = unitOf(item);
      const unitWidth = unit ? measure(unit, { weight: 500, italic: false, size: 28 }) + 10 : 0;
      const value = fitNumber(item.value, { weight: 800, italic: false }, 48, column - unitWidth, measure);
      const counted = countFit(value.text, momentK(model, item.metric, drawn), { weight: 800, italic: false }, value.size, measure);
      content.push(textElement({ x, y: layout.value, text: counted.text, size: counted.size, fill: ink, weight: 800 }));
      if (unit) content.push(textElement({ x: x + measure(value.text, { weight: 800, italic: false, size: value.size }) + 10, y: layout.value, text: unit, size: 28, fill: muted, weight: 500 }));
    });
  }
  parts.push(fade(moment.words, content.join("")));

  // The licence of the map asks for the credit; no option hides it.
  const creditWidth = place ? measure(CREDIT, { weight: 500, italic: false, size: SMALL }) : 0;
  if (place) parts.push(rimmed({ x: width - MARGIN, y: layout.foot, text: CREDIT, size: SMALL, fill: muted, weight: 500, anchor: "end" }, background));
  if (model.brandMark) {
    const brand = fitText(model.brandMark, { weight: 500, italic: false }, SMALL, inner - creditWidth - COLUMN_GAP, measure, .7);
    parts.push(rimmed({ x: MARGIN, y: layout.foot, text: brand.text, size: brand.size, fill: muted, weight: 500 }, background));
  }
  // With a place the map is the background, drawn under the SVG.
  return svgDocument(place ? { ...model, backdrop: "transparent" } : model, ctx, parts.join(""));

  /** The first number at the left in the accent, the second at the right in ink; both shrink together when they would meet. */
  function mainNumbers(baseline: number): string {
    const font = { weight: 800, italic: false } as const;
    const natural = model.hero.map((item) => {
      const unit = unitOf(item);
      return measure(item.value, { ...font, size: MAIN_SIZE }) + (unit ? measure(unit, { weight: 500, italic: false, size: MAIN_UNIT }) + UNIT_GAP : 0);
    });
    const k = Math.min(1, (inner - MAIN_GAP) / natural.reduce((sum, w) => sum + w, 0));
    const size = MAIN_SIZE * k, unitSize = MAIN_UNIT * k, gap = UNIT_GAP * k;
    return model.hero.map((item, i) => {
      const unit = unitOf(item);
      const fill = i ? ink : accent;
      const anchor = i ? "end" : "start";
      const counted = countFit(item.value, momentK(model, item.metric, drawn), font, size, measure);
      const unitWidth = unit ? measure(unit, { weight: 500, italic: false, size: unitSize }) : 0;
      const x = i ? width - MARGIN - (unit ? unitWidth + gap : 0) : MARGIN;
      const value = textElement({ x, y: baseline, text: counted.text, size: counted.size, fill, weight: 800, anchor });
      if (!unit) return value;
      const unitX = i ? width - MARGIN : MARGIN + measure(item.value, { ...font, size }) + gap;
      return value + textElement({ x: unitX, y: baseline, text: unit, size: unitSize, fill, weight: 500, anchor });
    }).join("");
  }
}

const unitOf = ({ unit, value }: MetricView) => (value === "—" ? "" : unit);

export const flyover: ShareStyle = { id: "flyover", name: "Flyover", heavy: true, render };
