import { svgDocument, textElement } from "../draw";
import type { MetricView } from "../metrics";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { fitNumber, fitText } from "../text";
import { countFit, distanceAt, drawPhase, enter, momentK } from "../video";
import type { ShareRenderContext, ShareStyle } from "./index";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { drawSplits } from "./parts/splits";

type Point = [number, number];

const MARGIN = 64;
const PANEL_GAP = 24;
const SKEW = 0.21; // tan(12°)

/** Natural row heights per canvas; the flexible rows are scaled by one factor so the stack fills the canvas. */
const PROFILE: Record<ShareSize, { top: number; bottom: number; title: number; hero: number; secondary: number; splits: number; gap: number; routeOnRight: boolean }> = {
  story: { top: 150, bottom: 170, title: 104, hero: 672, secondary: 250, splits: 300, gap: 56, routeOnRight: true },
  portrait: { top: 80, bottom: 120, title: 96, hero: 560, secondary: 210, splits: 250, gap: 40, routeOnRight: false },
  square: { top: 64, bottom: 110, title: 88, hero: 420, secondary: 170, splits: 200, gap: 32, routeOnRight: false },
};

const f = (value: number) => Math.round(value * 10) / 10;

/** Polygon with every corner rounded by `radius` (quadratic corners), as an SVG path. */
function roundedPolygon(points: Point[], radius: number): string {
  let d = "";
  for (const [index, point] of points.entries()) {
    const previous = points[(index + points.length - 1) % points.length]!;
    const next = points[(index + 1) % points.length]!;
    const toward = (other: Point): Point => {
      const dx = other[0] - point[0], dy = other[1] - point[1];
      const length = Math.hypot(dx, dy);
      const t = Math.min(radius, length / 2) / length;
      return [point[0] + dx * t, point[1] + dy * t];
    };
    const start = toward(previous), end = toward(next);
    d += `${index === 0 ? "M" : "L"}${f(start[0])} ${f(start[1])}Q${f(point[0])} ${f(point[1])} ${f(end[0])} ${f(end[1])}`;
  }
  return `${d}Z`;
}

const rect = (x: number, y: number, w: number, h: number): Point[] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

function luminance(hex: string): number {
  const digits = hex.replace("#", "");
  const full = digits.length === 3 ? [...digits].map((c) => c + c).join("") : digits;
  const [r, g, b] = [0, 2, 4].map((at) => {
    const channel = parseInt(full.slice(at, at + 2), 16) / 255;
    return channel <= .03928 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return .2126 * r + .7152 * g + .0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + .05) / (lo + .05);
};

const RUNNER_ICON = '<circle cx="15" cy="4" r="2.4"/><path d="M13 8 10 12.5 13.5 15.5 12 21M10 12.5 5.5 13.5M13.5 15.5 18 17.5M13 8 17 11 20.5 10" fill="none" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>';
const CALENDAR_ICON = '<rect x="3.5" y="5" width="17" height="15.5" rx="3" fill="none" stroke-width="2.2"/><path d="M3.5 10.5h17M8 2.5v4M16 2.5v4" fill="none" stroke-width="2.2" stroke-linecap="round"/>';
const icon = (body: string, x: number, y: number, size: number, color: string) =>
  `<g transform="translate(${f(x)} ${f(y)}) scale(${f(size / 24)})" fill="${color}" stroke="${color}">${body}</g>`;

/** Frosted-glass panels with accent bars; mockups 1 and 3 (route right on Story, route left on the shorter canvases). */
function render(model: ShareCardModel, ctx: ShareRenderContext): string {
  const { measure } = ctx;
  const { width, height, theme, backdrop } = model;
  const profile = PROFILE[model.size];
  const inner = width - 2 * MARGIN;
  const alpha = backdrop === "theme" ? .62 : .72;
  // One shadow filter for all panels and one for all numbers: per-element filters exhaust Chrome's layer budget on a 1080x1920 canvas and silently drop later text.
  const panels: string[] = [], decor: string[] = [], values: string[] = [];
  const parts: string[] = [];
  // Share Video: panels fade and rise in one after another, then the route draws, numbers count and splits are reached.
  const progress = ctx.progress ?? 1;
  const q = drawPhase(progress);
  const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
  /** Runs `draw`, then gives everything it added to each layer the intro of block `order`. */
  const intro = (order: number, draw: () => void): void => {
    const starts = [panels.length, decor.length, values.length];
    draw();
    for (const [i, layer] of [panels, decor, values].entries()) {
      const items = layer.splice(starts[i]!).join("");
      if (items) layer.push(enter(progress, order, items));
    }
  };

  const bottom = model.brandMark ? profile.bottom : profile.bottom - 50;
  const rows = [model.hero.length > 0 ? profile.hero : 0, model.secondary.length > 0 ? profile.secondary : 0, model.splits ? profile.splits : 0];
  const flexNatural = rows.reduce((sum, row) => sum + row, 0) + rows.filter(Boolean).length * profile.gap;
  const k = Math.min(1.5, Math.max(.5, (height - profile.top - bottom - profile.title) / flexNatural));
  const stack = profile.title + flexNatural * k;
  let y = profile.top + Math.max(0, (height - profile.top - bottom - stack) / 2);
  const gap = profile.gap * k;

  parts.push(defs());
  if (backdrop === "theme") parts.push(blobs());

  // Title row: accent parallelogram + speed stripes on the left, frosted date pill on the right.
  intro(0, () => {
    const h = profile.title;
    const skew = h * SKEW;
    const padX = h * .3, iconSize = h * .44, iconGap = h * .16;
    let dateWidth = 0;
    if (model.date) {
      const size = h * .4;
      dateWidth = 2 * padX + iconSize + iconGap + measure(model.date, { weight: 500, italic: false, size });
      const x = MARGIN + inner - dateWidth;
      panels.push(panel(rect(x, y, dateWidth, h), h * .32));
      decor.push(icon(CALENDAR_ICON, x + padX, y + (h - iconSize) / 2, iconSize, theme.muted));
      decor.push(textElement({ x: x + padX + iconSize + iconGap, y: y + h * .5 + size * .36, text: model.date, size, fill: theme.ink, weight: 500 }));
    }
    const chrome = skew + 2 * padX + iconSize + iconGap;
    const pillMax = inner - (model.date ? dateWidth + PANEL_GAP : 0) - 80;
    const title = fitText(model.title.toLocaleUpperCase("en-US"), { weight: 700, italic: true }, h * .46, pillMax - chrome, measure, .6);
    const textWidth = measure(title.text, { weight: 700, italic: true, size: title.size });
    const pillWidth = chrome + textWidth;
    const onAccent = contrast(theme.accent, theme.background) >= contrast(theme.accent, theme.ink) ? theme.background : theme.ink;
    panels.push(`<path d="${roundedPolygon([[MARGIN + skew, y], [MARGIN + pillWidth, y], [MARGIN + pillWidth - skew, y + h], [MARGIN, y + h]], 16)}" fill="${theme.accent}"/>`);
    const iconX = MARGIN + skew / 2 + padX;
    decor.push(icon(RUNNER_ICON, iconX, y + (h - iconSize) / 2, iconSize, onAccent));
    decor.push(textElement({ x: iconX + iconSize + iconGap, y: y + h * .5 + title.size * .36, text: title.text, size: title.size, fill: onAccent, weight: 700, italic: true }));
    for (const [index, opacity] of [.5, .32, .18].entries()) {
      const x0 = MARGIN + pillWidth + 20 + index * 20;
      decor.push(`<path d="M${f(x0 + skew * .7)} ${f(y + h * .12)}L${f(x0)} ${f(y + h * .88)}" stroke="${theme.accent}" stroke-opacity="${opacity}" stroke-width="9" stroke-linecap="round"/>`);
    }
  });
  y += profile.title;

  // Hero: two stacked panels, with the route tile beside them when there is a route.
  if (model.hero.length > 0) {
    y += gap;
    const zone = profile.hero * k;
    const routeOnRight = profile.routeOnRight;
    const routeWidth = model.route ? (inner * .42) : 0;
    const panelsWidth = model.route ? inner - routeWidth - PANEL_GAP : inner;
    const panelsX = model.route && !routeOnRight ? MARGIN + routeWidth + PANEL_GAP : MARGIN;
    const panelH = (zone - PANEL_GAP * (model.hero.length - 1)) / model.hero.length;
    const slant = Math.min(36, panelH * .1);
    const slantLeft = model.route !== null && !routeOnRight;
    for (const [index, view] of model.hero.entries()) {
      const py = y + index * (panelH + PANEL_GAP);
      const outline: Point[] = slantLeft
        ? [[panelsX + slant, py], [panelsX + panelsWidth, py], [panelsX + panelsWidth, py + panelH], [panelsX, py + panelH]]
        : [[panelsX, py], [panelsX + panelsWidth, py], [panelsX + panelsWidth - slant, py + panelH], [panelsX, py + panelH]];
      intro(1 + index, () => {
        panels.push(panel(outline, 30));
        const barX = panelsX + 18 + (slantLeft ? slant / 2 : 0);
        decor.push(accentBar(barX, py + panelH * .16, 14, panelH * .68));
        metricText(view, barX + 40, py, panelH, panelsWidth - (barX - panelsX) - 40 - slant - 24, Math.min(36, panelH * .12), Math.min(260, panelH * .6), .24, .84);
      });
    }
    if (model.route) {
      const tileX = routeOnRight ? MARGIN + panelsWidth + PANEL_GAP : MARGIN;
      const tileH = Math.min(zone, routeWidth * 1.3);
      intro(1 + model.hero.length, () => routeTile(tileX, y + (zone - tileH) / 2, routeWidth, tileH, routeOnRight ? -5 : 5, !routeOnRight));
    }
    y += zone;
  }

  if (model.secondary.length > 0) {
    y += gap;
    const h = profile.secondary * k;
    const count = model.secondary.length;
    const tile = (inner - PANEL_GAP * (count - 1)) / count;
    for (const [index, view] of model.secondary.entries()) {
      const x = MARGIN + index * (tile + PANEL_GAP);
      intro(2 + model.hero.length + Math.min(index, 1), () => {
        panels.push(panel(rect(x, y, tile, h), 26));
        decor.push(accentBar(x + 16, y + h * .18, 10, h * .64));
        metricText(view, x + 44, y, h, tile - 44 - 20, Math.min(30, h * .13), Math.min(100, h * .4), .27, .8);
      });
    }
    y += h;
  }

  if (model.splits) {
    y += gap;
    const h = profile.splits * k;
    intro(4 + model.hero.length, () => {
      panels.push(panel(rect(MARGIN, y, inner, h), 30));
      const scale = Math.min(1.3, Math.max(.5, (h - 2 * 36) / 127));
      const pad = 48;
      decor.push(drawSplits(model.splits!, { x: MARGIN + pad, y: y + (h - 127 * scale) / 2 - 3 * scale, width: inner - 2 * pad }, theme, measure, scale, drawn));
    });
  }
  if (model.brandMark) {
    const brand = fitText(model.brandMark, { weight: 500, italic: false }, 30, inner, measure, .7);
    decor.push(textElement({ x: width / 2, y: height - bottom + 64, text: brand.text, size: brand.size, fill: theme.muted, weight: 500, anchor: "middle" }));
  }
  parts.push(`<g filter="url(#g-shadow)">${panels.join("")}</g>`, ...decor, `<g filter="url(#g-num)">${values.join("")}</g>`);
  return svgDocument(model, ctx, parts.join(""));

  function defs(): string {
    return `<defs>`
      + `<linearGradient id="g-glass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${theme.surface}" stop-opacity="${f(alpha)}"/><stop offset="1" stop-color="${theme.surface}" stop-opacity="${f(alpha * .78)}"/></linearGradient>`
      + `<filter id="g-shadow" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="12" stdDeviation="16" flood-color="#000" flood-opacity=".22"/></filter>`
      + `<filter id="g-num" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="4" stdDeviation="4" flood-color="#000" flood-opacity=".25"/></filter>`
      + `<filter id="g-blur" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="90"/></filter>`
      + `</defs>`;
  }

  /** Soft colour fields behind the glass so the panels read as frosted. Theme background only. */
  function blobs(): string {
    const opacity = theme.tone === "light" ? .3 : .38;
    return `<g filter="url(#g-blur)"><circle cx="${width * .88}" cy="${height * .16}" r="${width * .38}" fill="${theme.accent}" fill-opacity="${opacity}"/>`
      + `<circle cx="${width * .08}" cy="${height * .52}" r="${width * .34}" fill="${theme.accent2}" fill-opacity="${opacity}"/>`
      + `<circle cx="${width * .8}" cy="${height * .88}" r="${width * .36}" fill="${theme.accent}" fill-opacity="${opacity * .8}"/></g>`;
  }

  function panel(points: Point[], radius: number): string {
    return `<path d="${roundedPolygon(points, radius)}" fill="url(#g-glass)" stroke="#fff" stroke-opacity=".5" stroke-width="2"/>`;
  }

  function accentBar(x: number, top: number, barWidth: number, barHeight: number): string {
    return `<rect x="${f(x)}" y="${f(top)}" width="${f(barWidth)}" height="${f(barHeight)}" rx="${f(barWidth / 2)}" fill="${theme.accent}"/>`;
  }

  /** Label above, bold italic value (with its unit) below. A missing value ("—") draws no unit. */
  function metricText(view: MetricView, x: number, top: number, h: number, maxWidth: number, labelSize: number, valueSize: number, labelAt: number, valueAt: number): void {
    const label = fitText(view.label, { weight: 500, italic: false }, labelSize, maxWidth, measure, .7);
    decor.push(textElement({ x, y: top + h * labelAt + labelSize * .36, text: label.text, size: label.size, fill: theme.muted, weight: 500 }));
    const showUnit = view.unit !== "" && view.value !== "—";
    const unitSize = Math.min(44, valueSize * .34);
    const unitWidth = showUnit ? measure(view.unit, { weight: 500, italic: false, size: unitSize }) + 14 : 0;
    const value = fitNumber(view.value, { weight: 700, italic: true }, valueSize, maxWidth - unitWidth, measure);
    const baseline = top + h * valueAt;
    const counted = countFit(value.text, momentK(model, view.metric, drawn), { weight: 700, italic: true }, value.size, measure);
    values.push(textElement({ x, y: baseline, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true }));
    if (showUnit) values.push(textElement({ x: x + measure(value.text, { weight: 700, italic: true, size: value.size }) + 14, y: baseline, text: view.unit, size: unitSize, fill: theme.muted, weight: 500 }));
  }

  /** Tilted rounded glass tile with the route line; `arcs` adds the two accent arcs hugging it (mockup 3). */
  function routeTile(x: number, top: number, w: number, h: number, angle: number, arcs: boolean): void {
    const inset = 14;
    const [tx, ty, tw, th] = [x + inset, top + inset, w - 2 * inset, h - 2 * inset];
    const cx = tx + tw / 2, cy = ty + th / 2;
    const pad = Math.min(tw, th) * .12;
    const routeBox = { x: tx + pad, y: ty + pad, width: tw - 2 * pad, height: th - 2 * pad };
    const route = routeElements(model.route!, mapRouteBox(routeBox, mapLayer(model)), { line: theme.ink, start: theme.accent, end: theme.accent, rim: theme.background }, 14, drawn);
    const roads = routeMap(model.route!, routeBox, 14, mapLayer(model));
    const arc = arcs
      ? `<path d="M${f(tx - 12)} ${f(ty + th * .5)}Q${f(tx - 12)} ${f(ty - 12)} ${f(tx + tw * .5)} ${f(ty - 12)}M${f(tx + tw + 12)} ${f(ty + th * .5)}Q${f(tx + tw + 12)} ${f(ty + th + 12)} ${f(tx + tw * .5)} ${f(ty + th + 12)}" fill="none" stroke="${theme.accent}" stroke-opacity=".85" stroke-width="9" stroke-linecap="round"/>`
      : "";
    const turn = `transform="rotate(${angle} ${f(cx)} ${f(cy)})"`;
    panels.push(`<g ${turn}>${panel(rect(tx, ty, tw, th), 48)}</g>`);
    decor.push(`<g ${turn}>${roads}${arc}</g>`);
    values.push(`<g ${turn}>${route}</g>`);
  }
}

export const glass: ShareStyle = { id: "glass", name: "Glass", render };
