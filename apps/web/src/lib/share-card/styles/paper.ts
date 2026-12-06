import { svgDocument, textElement } from "../draw";
import type { ShareCardModel } from "../model";
import { fitNumber, fitText } from "../text";
import { countFit, distanceAt, drawPhase, enter, momentK } from "../video";
import type { ShareRenderContext, ShareStyle } from "./index";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { drawSplits } from "./parts/splits";

type Theme = ShareCardModel["theme"];
type Layer = readonly [fill: string, opacity: number];

const MARGIN = 64;
const COLUMN_GAP = 24;
const RADIUS = 40;
const TAU = Math.PI * 2;

// Natural (scale 1) block heights. The stack shrinks as a whole on short canvases and grows on tall ones.
const HEAD = 112;
const GAP = 34;
const HERO_GAP = 26;
const HERO = 230;
const HERO_WIDE = 250;
const HERO_GROW = 130;
const ROUTE_WIDE = 400;
const SECONDARY = 220;
const SPLITS_PANEL = 226;

const f = (value: number) => Math.round(value * 10) / 10;

function luminance(hex: string): number {
  const digits = hex.replace("#", "");
  const full = digits.length === 3 ? [...digits].map((char) => char + char).join("") : digits;
  const [r, g, b] = [0, 2, 4].map((at) => {
    const channel = parseInt(full.slice(at, at + 2), 16) / 255;
    return channel <= .03928 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return .2126 * r + .7152 * g + .0722 * b;
}

/** Whichever of white or near-black reads better on `fill`. */
const readableOn = (fill: string) => (luminance(fill) > .35 ? "#14161a" : "#ffffff");

/** A closed hill silhouette: a sine ridge across `w`, filled down to `bottom`. */
function ridge(x: number, y: number, w: number, amp: number, waves: number, phase: number, bottom: number, fill: string, opacity: number): string {
  const steps = Math.max(8, Math.ceil(w / 8));
  let d = `M${f(x)} ${f(bottom)}`;
  for (let step = 0; step <= steps; step += 1) {
    const px = x + (w * step) / steps;
    d += `L${f(px)} ${f(y + amp * Math.sin((TAU * waves * step) / steps + phase))}`;
  }
  return `<path d="${d}L${f(x + w)} ${f(bottom)}Z" fill="${fill}" fill-opacity="${opacity}"/>`;
}

/** A pill whose top and bottom edges ripple like cut paper; the ripple is zero at both caps so they stay round. */
function blobPath(x: number, y: number, w: number, h: number, waves: number, amp: number): string {
  const r = h / 2;
  const span = Math.max(1, w - 2 * r);
  const steps = Math.max(8, Math.ceil(span / 8));
  const edge = (step: number) => amp * Math.sin((TAU * waves * step) / steps);
  let d = `M${f(x + r)} ${f(y)}`;
  for (let step = 1; step <= steps; step += 1) d += `L${f(x + r + (span * step) / steps)} ${f(y + edge(step))}`;
  d += `A${f(r)} ${f(r)} 0 0 1 ${f(x + r + span)} ${f(y + h)}`;
  for (let step = steps - 1; step >= 0; step -= 1) d += `L${f(x + r + (span * step) / steps)} ${f(y + h - edge(step))}`;
  return `${d}A${f(r)} ${f(r)} 0 0 1 ${f(x + r)} ${f(y)}Z`;
}

/** Three short strokes radiating from a point, the "spark" decoration. */
function sparks(cx: number, cy: number, degrees: number[], length: number, stroke: string, width: number): string {
  const lines = degrees.map((degree) => {
    const radian = (degree * Math.PI) / 180;
    const [dx, dy] = [Math.cos(radian), Math.sin(radian)];
    return `<line x1="${f(cx + dx * length * .5)}" y1="${f(cy + dy * length * .5)}" x2="${f(cx + dx * length * 1.3)}" y2="${f(cy + dy * length * 1.3)}"/>`;
  });
  return `<g stroke="${stroke}" stroke-width="${f(width)}" stroke-linecap="round">${lines.join("")}</g>`;
}

const RUNNER = '<circle cx="25" cy="8" r="5"/><path d="M22 15L16 27M22 17L31 22M21 18L12 20M16 27L25 32L23 41M16 27L10 35L3 34"/>';
const CALENDAR = '<rect x="2" y="6" width="36" height="32" rx="6"/><path d="M2 17H38M12 1V10M28 1V10"/>';
const icon = (body: string, x: number, y: number, size: number, stroke: string, filled = "none") =>
  `<g transform="translate(${f(x)} ${f(y)}) scale(${f(size / 40)})" fill="${filled}" stroke="${stroke}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">${body}</g>`;

function render(model: ShareCardModel, ctx: ShareRenderContext): string {
  const { measure } = ctx;
  const { width, height, theme } = model;
  const inner = width - 2 * MARGIN;
  const safe = Math.round(height * .06);
  const translucent = model.backdrop === "photo";
  const parts: string[] = [
    '<filter id="paper-shadow" x="-10%" y="-10%" width="120%" height="135%"><feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#000" flood-opacity=".2"/></filter>',
    '<filter id="paper-line-shadow" x="-10%" y="-10%" width="120%" height="120%"><feDropShadow dx="0" dy="4" stdDeviation="4" flood-color="#000" flood-opacity=".35"/></filter>',
  ];
  let clips = 0;
  // Share Video: blocks fade and rise in one after another, then the route draws, numbers count and splits are reached.
  const progress = ctx.progress ?? 1;
  const q = drawPhase(progress);
  const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
  /** Wraps everything pushed since `at` in a group that fades and rises in as `order` comes up; nothing before it, untouched after. */
  const reveal = (at: number, order: number) => { parts.push(enter(progress, order, parts.splice(at).join(""))); };

  const wideRoute = model.route !== null && model.size === "story";
  const besideRoute = model.route !== null && !wideRoute;
  const hasSecondary = model.secondary.length > 0;
  const heroBase = wideRoute ? HERO_WIDE : HERO;

  const blocks = [HEAD, 2 * heroBase + HERO_GAP];
  if (wideRoute) blocks.push(ROUTE_WIDE);
  if (hasSecondary) blocks.push(SECONDARY);
  if (model.splits) blocks.push(SPLITS_PANEL);
  const natural = blocks.reduce((sum, block) => sum + block, 0) + GAP * (blocks.length - 1);
  const available = height - 2 * safe - (model.brandMark ? 60 : 0);
  const s = Math.min(1, available / natural);
  const spare = Math.max(0, available - natural);
  const grow = Math.min(HERO_GROW, spare / 4);
  const gap = GAP * s + (spare - 2 * grow) / blocks.length;
  const heroH = (heroBase + grow) * s;
  const heroStack = 2 * heroH + HERO_GAP * s;
  const pad = 40 * s;

  /** A cream paper panel with a soft shadow and layered hills along its bottom edge. */
  function panel(x: number, y: number, w: number, h: number, hillRatio: number, seed: number, fill: string, fillOpacity: number, layers: readonly Layer[]): string {
    const id = `paper-clip-${clips++}`;
    const hillsH = h * hillRatio;
    const top = y + h - hillsH;
    const hills = layers.map(([color, opacity], index) =>
      ridge(x, top + hillsH * (.4 + .22 * index), w, hillsH * .22, 1.2 + .5 * ((seed + index) % 3), seed + index * 1.9, y + h, color, opacity));
    return `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${RADIUS}" fill="${fill}" fill-opacity="${fillOpacity}" filter="url(#paper-shadow)"/>`
      + `<clipPath id="${id}"><rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${RADIUS}"/></clipPath><g clip-path="url(#${id})">${hills.join("")}</g>`;
  }
  const paperLayers: readonly Layer[] = [[theme.accent2, .22], [theme.accent2, .4], [theme.accent2, .65]];
  const surfaceOpacity = translucent ? .72 : 1;
  const paper = (x: number, y: number, w: number, h: number, hillRatio: number, seed: number) =>
    panel(x, y, w, h, hillRatio, seed, theme.surface, surfaceOpacity, paperLayers);

  /** A bold value with its accent-coloured unit beside it; a missing value ("—") draws no unit. */
  function value(x: number, baseline: number, text: string, unit: string, size: number, maxWidth: number, share: number): string[] {
    const showUnit = unit !== "" && text !== "—";
    const unitSize = Math.max(26 * s, size * .26);
    const unitGap = 14 * s;
    const unitWidth = showUnit ? measure(unit, { weight: 500, italic: false, size: unitSize }) + unitGap : 0;
    const fitted = fitNumber(text, { weight: 700, italic: true }, size, maxWidth - unitWidth, measure);
    const counted = countFit(fitted.text, share, { weight: 700, italic: true }, fitted.size, measure);
    const out = [textElement({ x, y: baseline, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true })];
    if (showUnit) out.push(textElement({ x: x + measure(fitted.text, { weight: 700, italic: true, size: fitted.size }) + unitGap, y: baseline, text: unit, size: unitSize, fill: theme.accent, weight: 500 }));
    return out;
  }

  let y = safe;

  // Header: wavy title blob on the left, date pill on the right.
  const headH = HEAD * s;
  const dateH = 84 * s;
  const dateSize = 38 * s;
  const dateTextW = model.date ? measure(model.date, { weight: 500, italic: false, size: dateSize }) : 0;
  const dateW = model.date ? Math.min(inner * .5, dateTextW + 2 * 34 * s + 50 * s) : 0;
  const titleMax = model.date ? inner - dateW - 28 * s : inner;
  const titleIcon = 64 * s;
  const titleFit = fitText(model.title.toLocaleUpperCase("en-US"), { weight: 700, italic: true }, 54 * s, titleMax - 2 * 44 * s - titleIcon, measure, .55);
  const titleW = measure(titleFit.text, { weight: 700, italic: true, size: titleFit.size }) + 2 * 44 * s + titleIcon;
  const blobW = Math.min(titleMax, titleW);
  const titleInk = readableOn(theme.accent);
  const headAt = parts.length;
  parts.push(`<path d="${blobPath(MARGIN, y + 10 * s, blobW, headH, Math.max(2, Math.round(blobW / 150)), 6 * s)}" fill="${theme.accent2}" fill-opacity=".85"/>`);
  parts.push(`<path d="${blobPath(MARGIN, y, blobW, headH, Math.max(2, Math.round(blobW / 150)), 6 * s)}" fill="${theme.accent}" filter="url(#paper-shadow)"/>`);
  parts.push(icon(RUNNER, MARGIN + 40 * s, y + headH / 2 - titleIcon / 2, titleIcon, titleInk));
  parts.push(textElement({ x: MARGIN + 44 * s + titleIcon + 8 * s, y: y + headH / 2 + titleFit.size * .36, text: titleFit.text, size: titleFit.size, fill: titleInk, weight: 700, italic: true }));
  parts.push(sparks(MARGIN + 6 * s, y + 4 * s, [-170, -135, -100], 26 * s, theme.accent, 5 * s));
  if (model.date) {
    const dateX = MARGIN + inner - dateW;
    const dateY = y + (headH - dateH) / 2;
    parts.push(`<rect x="${f(dateX)}" y="${f(dateY)}" width="${f(dateW)}" height="${f(dateH)}" rx="${f(dateH / 2)}" fill="${theme.surface}" fill-opacity="${surfaceOpacity}" filter="url(#paper-shadow)"/>`);
    parts.push(icon(CALENDAR, dateX + 34 * s, dateY + dateH / 2 - 19 * s, 38 * s, theme.accent));
    const dateFit = fitText(model.date, { weight: 500, italic: false }, dateSize, dateW - 2 * 34 * s - 50 * s, measure, .6);
    parts.push(textElement({ x: dateX + 34 * s + 50 * s, y: dateY + dateH / 2 + dateFit.size * .36, text: dateFit.text, size: dateFit.size, fill: theme.ink, weight: 500 }));
    parts.push(sparks(dateX + dateW - 10 * s, dateY + 2 * s, [-80, -45, -10], 24 * s, theme.accent, 5 * s));
  }
  reveal(headAt, 0);
  y += headH + gap;

  // Hero panels, stacked; the route sits beside them when there is room.
  const heroW = besideRoute ? Math.floor(inner * .57) : inner;
  for (const [index, hero] of model.hero.entries()) {
    const at = parts.length;
    const top = y + index * (heroH + HERO_GAP * s);
    parts.push(paper(MARGIN, top, heroW, heroH, .13, index));
    const label = fitText(hero.label, { weight: 500, italic: false }, 30 * s, heroW - 2 * pad, measure, .6);
    parts.push(textElement({ x: MARGIN + pad, y: top + 50 * s, text: label.text, size: label.size, fill: theme.muted, weight: 500 }));
    parts.push(...value(MARGIN + pad, top + heroH * .87 - 26 * s, hero.value, hero.unit, heroH * .55, heroW - 2 * pad, momentK(model, hero.metric, drawn)));
    reveal(at, 1 + index);
  }
  if (besideRoute) {
    const at = parts.length;
    parts.push(routePanel(MARGIN + heroW + COLUMN_GAP, y, inner - heroW - COLUMN_GAP, heroStack));
    reveal(at, 1 + model.hero.length);
  }
  y += heroStack + gap;
  if (wideRoute) {
    const at = parts.length;
    parts.push(routePanel(MARGIN, y, inner, ROUTE_WIDE * s));
    reveal(at, 1 + model.hero.length);
    y += ROUTE_WIDE * s + gap;
  }

  if (hasSecondary) {
    const count = model.secondary.length;
    const w = (inner - COLUMN_GAP * (count - 1)) / count;
    const h = SECONDARY * s;
    for (const [index, item] of model.secondary.entries()) {
      const at = parts.length;
      const x = MARGIN + index * (w + COLUMN_GAP);
      parts.push(paper(x, y, w, h, .12, index + 3));
      const label = fitText(item.label, { weight: 500, italic: false }, 26 * s, w - 2 * 28 * s, measure, .6);
      parts.push(textElement({ x: x + 28 * s, y: y + 46 * s, text: label.text, size: label.size, fill: theme.muted, weight: 500 }));
      parts.push(...value(x + 28 * s, y + h * .88 - 24 * s, item.value, item.unit, h * .4, w - 2 * 28 * s, momentK(model, item.metric, drawn)));
      reveal(at, 2 + model.hero.length + Math.min(index, 1));
    }
    y += h + gap;
  }

  if (model.splits) {
    const h = SPLITS_PANEL * s;
    const at = parts.length;
    parts.push(paper(MARGIN, y, inner, h, .11, 5));
    parts.push(drawSplits(model.splits, { x: MARGIN + pad, y: y + 34 * s, width: inner - 2 * pad }, theme, measure, s, drawn));
    reveal(at, 4 + model.hero.length);
  }

  if (model.brandMark) {
    const brand = fitText(model.brandMark, { weight: 500, italic: false }, 30, inner, measure, .7);
    parts.push(textElement({ x: MARGIN, y: height - safe * .6, text: brand.text, size: brand.size, fill: theme.muted, weight: 500 }));
  }
  return svgDocument(model, ctx, parts.join(""));

  /** The route on an accent2 paper tile with a little cloud and hills. */
  function routePanel(x: number, top: number, w: number, h: number): string {
    const route = model.route!;
    const hillsH = h * .16;
    const cloud = `<g fill="#ffffff" fill-opacity=".85"><ellipse cx="${f(x + w - 90 * s)}" cy="${f(top + 62 * s)}" rx="${f(44 * s)}" ry="${f(22 * s)}"/><circle cx="${f(x + w - 110 * s)}" cy="${f(top + 50 * s)}" r="${f(20 * s)}"/><circle cx="${f(x + w - 76 * s)}" cy="${f(top + 46 * s)}" r="${f(26 * s)}"/></g>`;
    const box = { x: x + 30 * s, y: top + 70 * s, width: w - 60 * s, height: h - 70 * s - hillsH - 24 * s };
    return panel(x, top, w, h, .16, 7, theme.accent2, translucent ? .85 : 1, [["#000000", .1], ["#000000", .18], [theme.surface, .55]])
      + cloud
      + routeMap(route, box, 12 * Math.max(s, .6), mapLayer(model))
      + `<g filter="url(#paper-line-shadow)">${routeElements(route, mapRouteBox(box, mapLayer(model)), { line: "#ffffff", start: "#ffffff", end: theme.accent }, 12 * Math.max(s, .6), drawn)}</g>`;
  }
}

export const paper: ShareStyle = { id: "paper", name: "Paper", render };
