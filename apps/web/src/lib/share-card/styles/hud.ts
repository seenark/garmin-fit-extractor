import { svgDocument, textElement } from "../draw";
import type { ShareCardModel } from "../model";
import { fitNumber, fitText, type TextMeasure } from "../text";
import { countFit, distanceAt, drawPhase, enter, fade, partialStroke, splitShown, momentK } from "../video";
import type { ShareRenderContext, ShareStyle } from "./index";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";

const MARGIN = 64;
const GAP = 28;
const HERO_GAP = 24;
const HEADER = 92;
const SECONDARY = 180;
const SPLITS = 200;
const HERO_MIN = 190;
const HERO_MAX = 380;
const PAD = 36;
const UNIT_GAP = 14;

const n = (value: number) => Math.round(value * 10) / 10;

/** Chamfered rectangle: the top-left and bottom-right corners are cut deep, the others shallow. */
function chamfer(x: number, y: number, w: number, h: number, c: number): string {
  const small = c * .4;
  return `M${n(x + c)} ${n(y)}H${n(x + w - small)}L${n(x + w)} ${n(y + small)}V${n(y + h - c)}L${n(x + w - c)} ${n(y + h)}H${n(x + small)}L${n(x)} ${n(y + h - small)}V${n(y + c)}Z`;
}

const RUNNER = '<circle cx="15" cy="4.5" r="2.2"/><path d="M13 9l-3 2-2 4M13 9l3 3 3 1M13 9l-1 5 3 3 1 4M12 14l-3 3-3 1"/>';
const CALENDAR = '<rect x="4" y="6" width="16" height="14" rx="2"/><path d="M8 3v4M16 3v4M4 11h16"/>';

function render(model: ShareCardModel, ctx: ShareRenderContext): string {
  const { measure } = ctx;
  const { width, height, theme, backdrop } = model;
  const inner = width - 2 * MARGIN;
  const safe = model.size === "story" ? 200 : 72;
  const brandReserve = model.brandMark ? 64 : 0;
  const top = safe;
  const bottom = height - safe - brandReserve;
  const fillOpacity = backdrop === "photo" ? .72 : .94;

  const base: string[] = [];
  const glow: string[] = [];
  const front: string[] = [];
  // Share Video: panels fade and rise in one after another, then the route draws, numbers count and splits are reached.
  const progress = ctx.progress ?? 1;
  const q = drawPhase(progress);
  const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
  const begin = () => [base.length, glow.length, front.length] as const;
  /** Replaces everything drawn since `at` in each layer with `wrap` of it. */
  const around = (at: readonly number[], wrap: (svg: string) => string) => {
    for (const [i, layer] of [base, glow, front].entries()) {
      const items = layer.splice(at[i]!).join("");
      if (items) layer.push(wrap(items));
    }
  };
  const reveal = (at: readonly number[], order: number) => around(at, (svg) => enter(progress, order, svg));

  const hasSecondary = model.secondary.length > 0;
  const rows = 2 + (hasSecondary ? 1 : 0) + (model.splits ? 1 : 0);
  const natural = HEADER + 2 * HERO_MIN + HERO_GAP + (hasSecondary ? SECONDARY : 0) + (model.splits ? SPLITS : 0) + (rows - 1) * GAP;
  const available = bottom - top;
  const k = Math.min(1, available / natural);
  const gap = GAP * k;
  const heroGap = HERO_GAP * k;
  const fixed = (HEADER + (hasSecondary ? SECONDARY : 0) + (model.splits ? SPLITS : 0)) * k + (rows - 1) * gap + heroGap;
  const heroH = Math.min(HERO_MAX, (available - fixed) / 2);
  const used = fixed + 2 * heroH;
  const spare = available - used;
  const extraGap = Math.min(64, spare / (rows - 1));
  let y = top + (spare - extraGap * (rows - 1)) / 2;
  const step = gap + extraGap;

  const panel = (x: number, py: number, w: number, h: number, c: number) => {
    const d = chamfer(x, py, w, h, c);
    base.push(`<path d="${d}" fill="${theme.surface}" fill-opacity="${fillOpacity}"/><path d="${d}" fill="url(#hud-grid)"/>`);
    glow.push(`<path d="${d}" fill="none" stroke="${theme.accent}" stroke-width="${n(3 * k)}" stroke-linejoin="round"/>`);
  };
  const icon = (paths: string, x: number, py: number, size: number) =>
    front.push(`<g transform="translate(${n(x)} ${n(py)}) scale(${n(size / 24)})" fill="none" stroke="${theme.accent}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</g>`);
  const labelWithBar = (text: string, x: number, baseline: number, size: number, maxWidth: number) => {
    const bar = 8 * k;
    front.push(`<rect x="${n(x)}" y="${n(baseline - size * .85)}" width="${n(bar)}" height="${n(size * .85)}" fill="${theme.accent}"/>`);
    const label = fitText(text.toLocaleUpperCase("en-US"), { weight: 500, italic: false }, size, maxWidth - bar - 14 * k, measure, .6);
    front.push(textElement({ x: x + bar + 14 * k, y: baseline, text: label.text, size: label.size, fill: theme.muted, weight: 500 }));
  };
  /** A bold ink value with its accent unit beside it; a missing value draws no unit. */
  const value = (x: number, baseline: number, text: string, unit: string, size: number, unitSize: number, maxWidth: number, share: number) => {
    const showUnit = unit !== "" && text !== "—";
    const unitWidth = showUnit ? measure(unit, { weight: 500, italic: false, size: unitSize }) + UNIT_GAP : 0;
    const fitted = fitNumber(text, { weight: 700, italic: true }, size, maxWidth - unitWidth, measure);
    const counted = countFit(fitted.text, share, { weight: 700, italic: true }, fitted.size, measure);
    front.push(textElement({ x, y: baseline, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true }));
    if (showUnit) front.push(textElement({ x: x + measure(fitted.text, { weight: 700, italic: true, size: fitted.size }) + UNIT_GAP, y: baseline, text: unit, size: unitSize, fill: theme.accent, weight: 500 }));
  };

  // Header: title pill left, date pill right.
  {
    const at = begin();
    const h = HEADER * k;
    const pad = 28 * k, iconSize = 44 * k, iconGap = 20 * k;
    const dateSize = 34 * k;
    const dateW = model.date ? 2 * pad + iconSize * .8 + iconGap + measure(model.date, { weight: 500, italic: false, size: dateSize }) : 0;
    const availW = inner - (model.date ? dateW + GAP : 0);
    const title = fitText(model.title.toLocaleUpperCase("en-US"), { weight: 700, italic: true }, 46 * k, availW - 2 * pad - iconSize - iconGap, measure, .6);
    const titleW = Math.min(availW, 2 * pad + iconSize + iconGap + measure(title.text, { weight: 700, italic: true, size: title.size }));
    panel(MARGIN, y, titleW, h, 22 * k);
    icon(RUNNER, MARGIN + pad, y + (h - iconSize) / 2, iconSize);
    front.push(textElement({ x: MARGIN + pad + iconSize + iconGap, y: y + h / 2 + title.size * .35, text: title.text, size: title.size, fill: theme.ink, weight: 700, italic: true }));
    if (model.date) {
      const dx = MARGIN + inner - dateW;
      panel(dx, y, dateW, h, 22 * k);
      icon(CALENDAR, dx + pad, y + (h - iconSize * .8) / 2, iconSize * .8);
      front.push(textElement({ x: dx + pad + iconSize * .8 + iconGap, y: y + h / 2 + dateSize * .35, text: model.date, size: dateSize, fill: theme.ink, weight: 500 }));
    }
    reveal(at, 0);
    y += h + step;
  }

  // Hero panels, with the route tile beside them when there is a route.
  {
    const heroW = model.route ? Math.round(inner * .6) : inner;
    const labelSize = 29 * k;
    for (const [index, hero] of model.hero.entries()) {
      const at = begin();
      const py = y + index * (heroH + heroGap);
      panel(MARGIN, py, heroW, heroH, 30 * k);
      labelWithBar(hero.label, MARGIN + PAD, py + 56 * k, labelSize, heroW - 2 * PAD - 150 * k);
      // "/////" ticks and a dashed bar on the bottom edge.
      const tickX = MARGIN + heroW - 40 * k - 5 * 18 * k;
      for (let tick = 0; tick < 5; tick += 1) {
        const tx = tickX + tick * 18 * k;
        glow.push(`<path d="M${n(tx)} ${n(py + 56 * k)}l${n(12 * k)} ${n(-30 * k)}" stroke="${theme.accent}" stroke-opacity=".6" stroke-width="${n(4 * k)}" stroke-linecap="round"/>`);
      }
      const barY = py + heroH - 14 * k;
      glow.push(`<path d="M${n(MARGIN + 40 * k)} ${n(barY)}H${n(MARGIN + heroW * .45)}" stroke="${theme.accent}" stroke-width="${n(4 * k)}" stroke-dasharray="${n(26 * k)} ${n(12 * k)}"/>`);
      const size = Math.min(model.route ? 160 : 240, heroH * .55);
      value(MARGIN + PAD, py + 56 * k + (heroH - 56 * k - 28 * k) / 2 + size * .36, hero.value, hero.unit, size, Math.max(24, size * .28), heroW - 2 * PAD, momentK(model, hero.metric, drawn));
      reveal(at, 1 + index);
    }
    if (model.route) {
      const at = begin();
      const tx = MARGIN + heroW + HERO_GAP, tw = inner - heroW - HERO_GAP, th = 2 * heroH + heroGap;
      panel(tx, y, tw, th, 30 * k);
      const inset = 18 * k, arm = 40 * k;
      for (const [cx, cy, dx, dy] of [[tx + inset, y + inset, 1, 1], [tx + tw - inset, y + inset, -1, 1], [tx + inset, y + th - inset, 1, -1], [tx + tw - inset, y + th - inset, -1, -1]] as const) {
        glow.push(`<path d="M${n(cx + dx * arm)} ${n(cy)}H${n(cx)}V${n(cy + dy * arm)}" fill="none" stroke="${theme.accent}" stroke-width="${n(5 * k)}" stroke-linecap="square"/>`);
      }
      const pad = 44 * k;
      const routeBox = { x: tx + pad, y: y + pad, width: tw - 2 * pad, height: th - 2 * pad };
      const sw = 10 * Math.max(k, .6);
      base.push(routeMap(model.route, routeBox, sw, mapLayer(model))); // base sits under the glow filter, so the map is not smeared
      glow.push(routeElements(model.route, mapRouteBox(routeBox, mapLayer(model)), { line: theme.accent, start: theme.ink, end: theme.accent2 }, sw, drawn));
      reveal(at, 1 + model.hero.length);
    }
    y += 2 * heroH + heroGap + step;
  }

  if (hasSecondary) {
    const h = SECONDARY * k;
    const count = model.secondary.length;
    const w = (inner - GAP * (count - 1)) / count;
    for (const [index, item] of model.secondary.entries()) {
      const at = begin();
      const x = MARGIN + index * (w + GAP);
      panel(x, y, w, h, 22 * k);
      labelWithBar(item.label, x + 28 * k, y + 50 * k, 26 * k, w - 56 * k);
      glow.push(`<path d="M${n(x + 28 * k)} ${n(y + h - 12 * k)}h${n(w * .3)}" stroke="${theme.accent}" stroke-width="${n(4 * k)}" stroke-dasharray="${n(20 * k)} ${n(10 * k)}"/>`);
      value(x + 28 * k, y + h - 44 * k, item.value, item.unit, 74 * k, 30 * k, w - 56 * k, momentK(model, item.metric, drawn));
      reveal(at, 2 + model.hero.length + Math.min(index, 1));
    }
    y += h + step;
  }

  if (model.splits && model.splits.length > 0) {
    const h = SPLITS * k;
    const at = begin();
    panel(MARGIN, y, inner, h, 26 * k);
    drawHudSplits(model.splits, MARGIN + 32 * k, y, inner - 64 * k, k);
    reveal(at, 4 + model.hero.length);
    y += h + step;
  }

  if (model.brandMark) {
    const brand = fitText(model.brandMark, { weight: 500, italic: false }, 29, inner, measure, .6);
    front.push(textElement({ x: width / 2, y: bottom + brandReserve - 8, text: brand.text, size: brand.size, fill: theme.muted, weight: 500, anchor: "middle" }));
  }

  const defs = `<defs><filter id="hud-glow" x="-10%" y="-10%" width="120%" height="120%"><feDropShadow dx="0" dy="0" stdDeviation="6" flood-color="${theme.accent}" flood-opacity=".75"/></filter>`
    + `<pattern id="hud-grid" width="36" height="36" patternUnits="userSpaceOnUse"><path d="M36 0H0V36" fill="none" stroke="${theme.accent}" stroke-opacity=".12" stroke-width="1.5"/></pattern></defs>`;
  return svgDocument(model, ctx, `${defs}${base.join("")}<g filter="url(#hud-glow)">${glow.join("")}</g>${front.join("")}`);

  /** Glowing line with a ringed node per split; thin slashes separate the columns. */
  function drawHudSplits(splits: NonNullable<ShareCardModel["splits"]>, x: number, py: number, w: number, s: number) {
    const column = w / splits.length;
    const lineY = py + 50 * s;
    const radius = 12 * s;
    glow.push(`<path d="M${n(x)} ${n(lineY)}H${n(x + w)}" stroke="${theme.accent}" stroke-width="${n(4 * s)}"${partialStroke(drawn)}/>`);
    for (const [index, split] of splits.entries()) {
      // A split fades in once the line passes its km mark.
      const shown = splitShown(splits, drawn, index);
      if (!(shown > 0)) continue;
      const at = begin();
      const left = x + index * column;
      const final = index === splits.length - 1;
      const maxWidth = column - 28 * s;
      glow.push(`<circle cx="${n(left + radius)}" cy="${n(lineY)}" r="${n(radius)}" fill="${final ? theme.accent : theme.surface}" stroke="${theme.accent}" stroke-width="${n(4 * s)}"/>`);
      if (index > 0) front.push(`<path d="M${n(left - 20 * s)} ${n(py + 172 * s)}l${n(14 * s)} ${n(-88 * s)}" stroke="${theme.muted}" stroke-opacity=".6" stroke-width="${n(2.5 * s)}" stroke-linecap="round"/>`);
      const label = fitText(split.label, { weight: 500, italic: false }, 26 * s, maxWidth, measure, .6);
      front.push(textElement({ x: left, y: py + 110 * s, text: label.text, size: label.size, fill: theme.muted, weight: 500 }));
      const time = fitNumber(split.time, { weight: 700, italic: true }, 44 * s, maxWidth, measure);
      front.push(textElement({ x: left, y: py + 166 * s, text: time.text, size: time.size, fill: final ? theme.accent : theme.ink, weight: 700, italic: true }));
      around(at, (svg) => fade(shown, svg));
    }
  }
}

export const hud: ShareStyle = { id: "hud", name: "HUD", render };
