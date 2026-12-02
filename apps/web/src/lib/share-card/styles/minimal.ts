import { svgDocument, textElement } from "../draw";
import type { ShareCardModel } from "../model";
import { fitText } from "../text";
import type { ShareRenderContext, ShareStyle } from "./index";

import { routeElements } from "./parts/route";
import { drawSplits, SPLITS_HEIGHT } from "./parts/splits";

const ROUTE_HEIGHT = 320;
const MARGIN = 96;
const COLUMN_GAP = 40;
const UNIT_GAP = 20;

/** Text only, no panels: title, date, two hero numbers, up to three secondary numbers, Brand Mark. */
function render(model: ShareCardModel, { measure, fontFaceCss }: ShareRenderContext): string {
  const { width, height, theme } = model;
  const inner = width - 2 * MARGIN;
  const safe = Math.round(height * .135);
  const parts: string[] = [];

  // Natural (scale 1) heights; the stack shrinks as a whole when the canvas is short.
  const hasSecondary = model.secondary.length > 0;
  const routeBlock = model.route ? 40 + ROUTE_HEIGHT : 0;
  const natural = 140 + 44 + 80 + model.hero.length * 290 - 56 + routeBlock + (hasSecondary ? 40 + 36 + 76 : 0);
  const splitsReserve = model.splits ? SPLITS_HEIGHT + 40 : 0;
  const available = height - 2 * safe - (model.brandMark ? 80 : 0) - splitsReserve;
  const s = Math.min(1, available / natural);
  let y = safe + (available - natural * s) / 2;

  const title = fitText(model.title.toLocaleUpperCase("en-US"), { weight: 700, italic: true }, 132 * s, inner, measure, .7);
  parts.push(textElement({ x: MARGIN, y: y + 106 * s, text: title.text, size: title.size, fill: theme.ink, weight: 700, italic: true }));
  y += 140 * s;
  if (model.date) parts.push(textElement({ x: MARGIN, y: y + 35 * s, text: model.date, size: 44 * s, fill: theme.accent, weight: 500 }));
  y += (44 + 80) * s;

  for (const [index, hero] of model.hero.entries()) {
    parts.push(textElement({ x: MARGIN, y: y + 27 * s, text: hero.label, size: 34 * s, fill: theme.muted, weight: 500 }));
    y += 44 * s;
    parts.push(...value(MARGIN, y + 152 * s, hero.value, hero.unit, 190 * s, 56 * s, inner));
    y += (190 + (index < model.hero.length - 1 ? 56 : 0)) * s;
  }

  if (model.route) {
    y += 40 * s;
    const size = ROUTE_HEIGHT * s;
    parts.push(routeElements(model.route, { x: MARGIN, y, width: inner, height: size }, { line: theme.accent, start: theme.muted, end: theme.ink }, 12 * Math.max(s, .6)));
    y += size;
  }

  if (hasSecondary) {
    y += 40 * s;
    const count = model.secondary.length;
    const column = (inner - COLUMN_GAP * (count - 1)) / count;
    for (const [index, item] of model.secondary.entries()) {
      const x = MARGIN + index * (column + COLUMN_GAP);
      const label = fitText(item.label, { weight: 500, italic: false }, 28 * s, column, measure, .7);
      parts.push(textElement({ x, y: y + 22 * s, text: label.text, size: label.size, fill: theme.muted, weight: 500 }));
      parts.push(...value(x, y + 36 * s + 62 * s, item.value, item.unit, 76 * s, 30 * s, column));
    }
  }

  if (model.splits) {
    const top = height - safe - (model.brandMark ? 80 : 0) - SPLITS_HEIGHT;
    parts.push(drawSplits(model.splits, { x: MARGIN, y: top, width: inner }, theme, measure));
  }

  if (model.brandMark) {
    const brand = fitText(model.brandMark, { weight: 500, italic: false }, 34, inner, measure, .7);
    parts.push(textElement({ x: MARGIN, y: height - safe, text: brand.text, size: brand.size, fill: theme.muted, weight: 500 }));
  }
  return svgDocument(model, { measure, fontFaceCss }, parts.join(""));

  /** A bold value with its accent-coloured unit beside it; a missing value ("—") draws no unit. */
  function value(x: number, baseline: number, text: string, unit: string, size: number, unitSize: number, maxWidth: number): string[] {
    const showUnit = unit !== "" && text !== "—";
    const unitWidth = showUnit ? measure(unit, { weight: 500, italic: false, size: unitSize }) + UNIT_GAP : 0;
    const fitted = fitText(text, { weight: 700, italic: true }, size, maxWidth - unitWidth, measure, .6);
    const out = [textElement({ x, y: baseline, text: fitted.text, size: fitted.size, fill: theme.ink, weight: 700, italic: true })];
    if (showUnit) out.push(textElement({ x: x + measure(fitted.text, { weight: 700, italic: true, size: fitted.size }) + UNIT_GAP, y: baseline, text: unit, size: unitSize, fill: theme.accent, weight: 500 }));
    return out;
  }
}

export const minimal: ShareStyle = { id: "minimal", name: "Minimal", render };
