import { svgDocument, textElement, type TextSpec } from "../draw";
import type { ShareCardModel } from "../model";
import type { ShareRenderContext } from "./index";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitText } from "../text";
import type { ShareStyle } from "./index";
import { countFit, distanceAt, drawPhase, enter, fade, splitShown, momentK } from "../video";

const MARGIN = 60;
const X0 = 160;
const HEADER = 84;
const LABEL_ROW = 64;
const SECONDARY = 170;
const ROW = 60;
const MAX_STRETCH = 1.9;
const CAP = 0.75;

const f = (value: number) => Math.round(value * 10) / 10;
const seconds = (time: string) => time.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);

/** Pace per split segment, from the cumulative labels/times. Null when the labels do not parse. */
function paces(splits: NonNullable<ShareCardModel["splits"]>): string[] | null {
  let km = 0, time = 0;
  const out: string[] = [];
  for (const split of splits) {
    const nextKm = parseFloat(split.label), nextTime = seconds(split.time);
    if (!(nextKm > km) || !Number.isFinite(nextTime) || nextTime < time) return null;
    const pace = Math.round((nextTime - time) / (nextKm - km));
    out.push(`${Math.floor(pace / 60)}:${String(pace % 60).padStart(2, "0")}`);
    km = nextKm; time = nextTime;
  }
  return out;
}

type MetricView = ShareCardModel["hero"][number];

function render(model: ShareCardModel, { measure, fontFaceCss, progress = 1 }: ShareRenderContext): string {
  const { width, height, theme } = model;
  const accentInk = theme.accent;
  const muted = model.backdrop === "theme" ? theme.muted : theme.ink;
  const bottom = model.brandMark ? 108 : MARGIN;
  const W = width - MARGIN - X0;
  const col = W / 6;
  const top = MARGIN;
  const avail = height - top - bottom;
  const side = width === height;
  const parts: string[] = [];
  // Share Video: each block rises in during the intro, then the route draws at the run's real pace while numbers count and split rows appear.
  const q = drawPhase(progress);
  const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
  const count = (m: MetricView, value: string, size: number) => countFit(value, momentK(model, m.metric, drawn), { weight: 700, italic: true }, size, measure);
  let from = 0, order = 0;
  const seal = () => { parts.push(enter(progress, order++, parts.splice(from).join(""))); from = parts.length; };

  const text = (spec: TextSpec, tracking = 0) => {
    const element = textElement(spec);
    return tracking ? element.replace("<text ", `<text letter-spacing="${f(tracking)}" `) : element;
  };
  const rule = (y: number, strong: boolean, x = X0, w = W) =>
    `<line x1="${f(x)}" y1="${f(y)}" x2="${f(x + w)}" y2="${f(y)}" stroke="${theme.ink}" stroke-opacity="${strong ? 1 : .3}" stroke-width="${strong ? 3 : 1.5}"/>`;

  /** Largest size at which "value unit" fits maxWidth; width scales linearly with size. */
  const fitValue = (m: MetricView, maxWidth: number, maxSize: number) => {
    const unit = m.value === "—" ? "" : m.unit;
    const valueWidth = measure(m.value, { weight: 700, italic: true, size: 100 });
    const unitWidth = unit ? measure(unit, { weight: 500, italic: false, size: 100 }) * .28 + 8 : 0;
    return Math.min(maxSize, 100 * maxWidth / (valueWidth + unitWidth));
  };
  const drawValue = (m: MetricView, x: number, y: number, size: number) => {
    const counted = count(m, m.value, size);
    let out = text({ x, y, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true });
    if (m.value !== "—" && m.unit) {
      const unitSize = Math.min(size * .28, 64);
      const gap = size * .08;
      out += text({ x: x + measure(m.value, { weight: 700, italic: true, size }) + gap, y, text: m.unit, size: unitSize, fill: muted, weight: 500 }, 1);
    }
    return out;
  };
  const sectionLabel = (n: number, label: string, x: number, y: number) =>
    text({ x, y: y + 44, text: String(n).padStart(2, "0"), size: 26, fill: theme.ink, weight: 700, italic: true }) +
    text({ x: x + 56, y: y + 44, text: label.toUpperCase(), size: 26, fill: muted, weight: 500 }, 3);

  // --- measure phase ---
  const heroes = model.hero;
  const secondary = model.secondary.slice(0, 3);
  const splits = model.splits && model.splits.length > 0 ? model.splits : null;
  const segmentPaces = splits ? paces(splits) : null;
  const route = model.route && model.route.length > 0 ? model.route : null;
  const routeSide = (splits ? 2 : 3) * col;
  const heroCellW = side && heroes.length > 1 ? W / heroes.length : W;
  const heroRows = side ? 1 : heroes.length;
  const heroFit = heroes.map((m) => fitValue(m, heroCellW - 12, 420));
  const sharedFit = Math.min(...heroFit);
  const heroSizeFit = side ? heroes.map(() => sharedFit) : heroFit;
  const heroNat = Math.max(...heroSizeFit, 0) * CAP + LABEL_ROW + 32;
  const secFit = secondary.length ? Math.min(...secondary.map((m) => fitValue(m, 2 * col - 40, 200))) : 0;
  const lowerBase = splits || route ? LABEL_ROW + Math.max(splits ? splits.length * ROW : 0, route ? routeSide : 0) : 0;
  const secBase = secondary.length ? SECONDARY : 0;
  const stretchable = secBase + lowerBase;
  const extra = avail - HEADER - heroRows * heroNat - stretchable;
  const k = stretchable > 0 ? Math.min(MAX_STRETCH, Math.max(extra < 0 ? 1 : 1 + extra / stretchable, .6)) : 1;
  const secH = secBase * Math.min(k, 1.35);
  const lowerH = lowerBase * k;
  const heroH = (avail - HEADER - secH - lowerH) / heroRows;

  // --- draw phase ---
  let y = top;
  const guides = Array.from({ length: 5 }, (_, i) => X0 + (i + 1) * col);
  parts.push(...guides.map((gx) => `<line x1="${f(gx)}" y1="${top}" x2="${f(gx)}" y2="${f(top + avail)}" stroke="${theme.ink}" stroke-opacity=".1" stroke-width="1.5"/>`));
  parts.push(`<line x1="${X0 - 26}" y1="${top}" x2="${X0 - 26}" y2="${f(top + avail)}" stroke="${theme.ink}" stroke-opacity=".6" stroke-width="2"/>`);
  from = parts.length;

  parts.push(`<rect x="${X0}" y="${top}" width="${f(2 * col)}" height="22" fill="${theme.accent}"/>`);
  if (model.date) parts.push(text({ x: X0 + W, y: top + 36, text: model.date, size: 34, fill: theme.ink, weight: 500, anchor: "end" }, 2));
  seal();
  y += HEADER;

  let n = 0;
  if (side) {
    parts.push(rule(y, true));
    heroes.forEach((m, i) => {
      const cx = X0 + i * heroCellW;
      parts.push(sectionLabel(++n, m.label, cx, y));
      const size = Math.min(heroSizeFit[i]!, (heroH - LABEL_ROW - 28) / CAP);
      parts.push(drawValue(m, cx, y + heroH - 28, size));
    });
    seal();
    y += heroH;
  } else {
    heroes.forEach((m, i) => {
      parts.push(rule(y, true));
      parts.push(sectionLabel(++n, m.label, X0, y));
      const size = Math.min(heroSizeFit[i]!, (heroH - LABEL_ROW - 28) / CAP);
      parts.push(drawValue(m, X0, y + heroH - 28, size));
      seal();
      y += heroH;
    });
  }

  if (secondary.length) {
    parts.push(rule(y, false));
    const size = Math.min(secFit, (secH - LABEL_ROW - 24) / CAP);
    secondary.forEach((m, i) => {
      const cx = X0 + i * 2 * col;
      parts.push(sectionLabel(++n, m.label, cx, y));
      parts.push(drawValue(m, cx, y + secH - 24, size));
    });
    seal();
    y += secH;
  }

  if (splits || route) {
    parts.push(rule(y, true));
    if (splits) {
      const tw = (route ? 4 : 6) * col - 30;
      const rows = splits.length;
      const rowH = (lowerH - LABEL_ROW) / rows;
      parts.push(sectionLabel(++n, "Splits", X0, y));
      const timeX = X0 + tw * .38;
      parts.push(text({ x: timeX, y: y + 44, text: "TIME", size: 22, fill: muted, weight: 500 }, 3));
      if (segmentPaces) parts.push(text({ x: X0 + tw, y: y + 44, text: "/KM", size: 22, fill: muted, weight: 500, anchor: "end" }, 3));
      const size = Math.min(40, rowH * .56);
      splits.forEach((s, i) => {
        const ry = y + LABEL_ROW + i * rowH;
        const base = ry + rowH / 2 + size * .36;
        const final = i === rows - 1;
        const row = (i > 0 ? rule(ry, false, X0, tw) : "")
          + text({ x: X0, y: base, text: s.label, size, fill: theme.ink, weight: 700, italic: true })
          + text({ x: timeX, y: base, text: s.time, size, fill: theme.ink, weight: 500 })
          + (segmentPaces ? text({ x: X0 + tw, y: base, text: segmentPaces[i]!, size, fill: final ? theme.ink : muted, weight: 500, anchor: "end" }) : "");
        parts.push(fade(splitShown(splits, drawn, i), row));
      });
      seal();
    }
    if (route) {
      const rx = X0 + W - routeSide;
      const ry = y + LABEL_ROW + (lowerH - LABEL_ROW - routeSide) / 2;
      parts.push(text({ x: rx, y: y + 44, text: "FIG. 1", size: 22, fill: muted, weight: 500 }, 3));
      parts.push(`<rect x="${f(rx)}" y="${f(ry)}" width="${f(routeSide)}" height="${f(routeSide)}" fill="none" stroke="${theme.ink}" stroke-opacity=".3" stroke-width="1.5"/>`);
      const box = { x: rx + 14, y: ry + 14, width: routeSide - 28, height: routeSide - 28 };
      parts.push(routeMap(route, box, 7, mapLayer(model)));
      parts.push(routeElements(route, mapRouteBox(box, mapLayer(model)), { line: theme.ink, start: theme.ink, end: accentInk }, 7, drawn));
      seal();
    }
    y += lowerH;
  }
  parts.push(rule(y, true));

  const title = fitText(model.title, { weight: 700, italic: true }, 44, avail, measure, .6);
  const tx = MARGIN + 40;
  parts.push(`<g transform="rotate(-90 ${tx} ${f(top + avail)})">${text({ x: tx, y: top + avail, text: title.text, size: title.size, fill: theme.ink, weight: 700, italic: true })}</g>`);

  if (model.brandMark) parts.push(text({ x: X0, y: height - MARGIN, text: model.brandMark.toUpperCase(), size: 26, fill: muted, weight: 500 }, 5));
  seal();

  return svgDocument(model, { measure, fontFaceCss }, parts.join(""));
}

export const swiss: ShareStyle = { id: "swiss", name: "Swiss", render };
