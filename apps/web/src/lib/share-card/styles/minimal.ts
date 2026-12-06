import { svgDocument, textElement } from "../draw";
import type { ShareCardModel } from "../model";
import { fitNumber, fitText } from "../text";
import { countFit, distanceAt, drawPhase, enter, momentK } from "../video";
import type { ShareRenderContext, ShareStyle } from "./index";

import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { drawSplits, SPLITS_HEIGHT } from "./parts/splits";

const ROUTE_HEIGHT = 320;
const MARGIN = 96;
const COLUMN_GAP = 40;
const UNIT_GAP = 20;

/** Text only, no panels: title, date, two hero numbers, up to three secondary numbers, splits, Brand Mark. */
function render(model: ShareCardModel, ctx: ShareRenderContext): string {
  const { measure } = ctx;
  const { width, height, theme } = model;
  const inner = width - 2 * MARGIN;
  // Compact canvases (1:1) put the route beside the hero numbers instead of under them.
  const compact = height <= width * 1.1;
  const safe = Math.round(height * (compact ? .07 : .1));
  const parts: string[] = [];
  // Share Video: blocks fade and rise in one after another, then the route draws, numbers count and splits are reached.
  const progress = ctx.progress ?? 1;
  const q = drawPhase(progress);
  const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
  /** Wraps everything pushed since `at` in a group that fades and rises in as `order` comes up; nothing before it, untouched after. */
  const reveal = (at: number, order: number) => { parts.push(enter(progress, order, parts.splice(at).join(""))); };

  const heroSize = compact ? 150 : 190;
  const heroGap = compact ? 40 : 56;
  const heroBlock = model.hero.length * (44 + heroSize) + (model.hero.length - 1) * heroGap;
  const hasSecondary = model.secondary.length > 0;
  const routeUnder = model.route && !compact;
  // Natural (scale 1) heights; the whole stack, splits included, shrinks together when the canvas is short.
  const natural = 140 + 44 + 80 + heroBlock + (routeUnder ? 40 + ROUTE_HEIGHT : 0) + (hasSecondary ? 40 + 36 + 76 : 0) + (model.splits ? 40 + SPLITS_HEIGHT : 0);
  const available = height - 2 * safe - (model.brandMark ? 80 : 0);
  const s = Math.min(1, available / natural);
  // Spare room grows the route rather than leaving an empty band.
  const routeHeight = ROUTE_HEIGHT + (routeUnder ? Math.min(Math.max(0, available - natural), 280) : 0);
  let y = safe + (available - natural * s - (routeUnder ? routeHeight - ROUTE_HEIGHT : 0) * s) / 2;

  const title = fitText(model.title.toLocaleUpperCase("en-US"), { weight: 700, italic: true }, 132 * s, inner, measure, .7);
  parts.push(textElement({ x: MARGIN, y: y + 106 * s, text: title.text, size: title.size, fill: theme.ink, weight: 700, italic: true }));
  y += 140 * s;
  if (model.date) parts.push(textElement({ x: MARGIN, y: y + 35 * s, text: model.date, size: 44 * s, fill: theme.accent, weight: 500 }));
  y += (44 + 80) * s;
  reveal(0, 0);

  const heroTop = y;
  const heroWidth = model.route && compact ? inner * .56 : inner;
  for (const [index, hero] of model.hero.entries()) {
    const at = parts.length;
    parts.push(textElement({ x: MARGIN, y: y + 27 * s, text: hero.label, size: 34 * s, fill: theme.muted, weight: 500 }));
    y += 44 * s;
    parts.push(...value(MARGIN, y + (compact ? 120 : 152) * s, hero.value, hero.unit, heroSize * s, 56 * s, heroWidth, momentK(model, hero.metric, drawn)));
    y += (heroSize + (index < model.hero.length - 1 ? heroGap : 0)) * s;
    reveal(at, 1 + index);
  }

  if (model.route) {
    const at = parts.length;
    if (compact) {
      const left = MARGIN + inner * .6;
      parts.push(route(model.route, left, heroTop, inner - (left - MARGIN), heroBlock * s, s));
    } else {
      y += 40 * s;
      parts.push(route(model.route, MARGIN, y, inner, routeHeight * s, s));
      y += routeHeight * s;
    }
    reveal(at, 1 + model.hero.length);
  }

  if (hasSecondary) {
    y += 40 * s;
    const count = model.secondary.length;
    const column = (inner - COLUMN_GAP * (count - 1)) / count;
    for (const [index, item] of model.secondary.entries()) {
      const at = parts.length;
      const x = MARGIN + index * (column + COLUMN_GAP);
      const label = fitText(item.label, { weight: 500, italic: false }, 28 * s, column, measure, .7);
      parts.push(textElement({ x, y: y + 22 * s, text: label.text, size: label.size, fill: theme.muted, weight: 500 }));
      parts.push(...value(x, y + 36 * s + 62 * s, item.value, item.unit, 76 * s, 30 * s, column, momentK(model, item.metric, drawn)));
      reveal(at, 2 + model.hero.length + Math.min(index, 1));
    }
    y += (36 + 76) * s;
  }

  if (model.splits) {
    y += 40 * s;
    const at = parts.length;
    parts.push(drawSplits(model.splits, { x: MARGIN, y, width: inner }, theme, measure, s, drawn));
    reveal(at, 4 + model.hero.length);
  }

  if (model.brandMark) {
    const brand = fitText(model.brandMark, { weight: 500, italic: false }, 34, inner, measure, .7);
    parts.push(textElement({ x: MARGIN, y: height - safe, text: brand.text, size: brand.size, fill: theme.muted, weight: 500 }));
  }
  return svgDocument(model, ctx, parts.join(""));

  /** The route drawn at its own aspect ratio, flush with the left edge of its box so it lines up with the text column. */
  function route(points: NonNullable<ShareCardModel["route"]>, x: number, top: number, boxWidth: number, boxHeight: number, scale: number): string {
    const stroke = 12 * Math.max(scale, .6);
    const xs = points.map(([px]) => px), ys = points.map(([, py]) => py);
    const spanX = Math.max(...xs) - Math.min(...xs), spanY = Math.max(...ys) - Math.min(...ys);
    const drawnWidth = spanX > 0 && spanY > 0 ? Math.min(boxWidth, (boxHeight - 4 * stroke) * (spanX / spanY) + 4 * stroke) : boxWidth;
    const box = { x: x - .9 * stroke, y: top, width: drawnWidth, height: boxHeight };
    return routeMap(points, box, stroke, mapLayer(model)) + routeElements(points, mapRouteBox(box, mapLayer(model)), { line: theme.accent, start: theme.muted, end: theme.ink }, stroke, drawn);
  }

  /** A bold value with its accent-coloured unit beside it; a missing value ("—") draws no unit. */
  function value(x: number, baseline: number, text: string, unit: string, size: number, unitSize: number, maxWidth: number, share: number): string[] {
    const showUnit = unit !== "" && text !== "—";
    const unitWidth = showUnit ? measure(unit, { weight: 500, italic: false, size: unitSize }) + UNIT_GAP : 0;
    const fitted = fitNumber(text, { weight: 700, italic: true }, size, maxWidth - unitWidth, measure);
    const counted = countFit(fitted.text, share, { weight: 700, italic: true }, fitted.size, measure);
    const out = [textElement({ x, y: baseline, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true })];
    if (showUnit) out.push(textElement({ x: x + measure(fitted.text, { weight: 700, italic: true, size: fitted.size }) + UNIT_GAP, y: baseline, text: unit, size: unitSize, fill: theme.accent, weight: 500 }));
    return out;
  }
}

export const minimal: ShareStyle = { id: "minimal", name: "Minimal", render };
