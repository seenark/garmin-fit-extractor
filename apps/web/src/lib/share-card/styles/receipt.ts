import { svgDocument, textElement, type TextSpec } from "../draw";
import type { ShareCardModel } from "../model";
import type { ShareMetric } from "../metrics";
import type { ShareRenderContext } from "./index";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { formatSplitTime } from "../splits";
import { fitNumber, fitText } from "../text";
import { countFit, distanceAt, drawPhase, enter, fade, splitShown, momentK } from "../video";
import type { ShareStyle } from "./index";

/** Receipt drawn in a fixed 640-unit-wide design space, then scaled as one group to the canvas. */
const DW = 640;
const PADX = 44;
const IW = DW - 2 * PADX;
const TOOTH = 12;
const GAP0 = 16;
const GAP_MAX = 34;
const ROUTE_MIN = 210;
const ROUTE_MAX = 440;
const DUR_END = IW - 140;

const PROFILE: Record<ShareCardModel["size"], { maxWidth: number; marginY: number }> = {
  story: { maxWidth: 820, marginY: 70 },
  portrait: { maxWidth: 780, marginY: 44 },
  square: { maxWidth: 760, marginY: 30 },
};

const f = (value: number) => Math.round(value * 10) / 10;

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

const seconds = (time: string) => time.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);

interface Section { h: number; flex?: "gap" | "route"; draw(y: number, extra: number): string }
type Rule = "dashed" | "double" | "none";

function render(model: ShareCardModel, { measure, fontFaceCss, progress = 1 }: ShareRenderContext): string {
  const { theme, width, height, size, backdrop } = model;
  const paper = theme.surface, ink = theme.ink;
  const dim = contrast(theme.muted, paper) >= 4 ? theme.muted : ink;
  const stamp = contrast(theme.accent, paper) >= 3 ? theme.accent : ink;
  // Share Video: sections print in one after another during the intro; then line items print as the route reaches them, the stamp draws and numbers count.
  const q = drawPhase(progress);
  const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
  const kOf = (metric: { metric: ShareMetric }) => momentK(model, metric.metric, drawn);

  /** Letter-spaced text stands in for a monospace face. */
  const T = (spec: TextSpec, ls = 0) => ls ? textElement(spec).replace("<text ", `<text letter-spacing="${ls}" `) : textElement(spec);
  const wide = (text: string, weight: 500 | 700, fontSize: number, ls: number) =>
    measure(text, { weight, italic: weight === 700, size: fontSize }) + ls * [...text].length;
  const leader = (x1: number, x2: number, y: number) => x2 - x1 < 14 ? ""
    : `<line x1="${f(x1)}" y1="${f(y)}" x2="${f(x2)}" y2="${f(y)}" stroke="${dim}" stroke-width="3" stroke-linecap="round" stroke-dasharray="0.1 9"/>`;
  const fitted = (text: string, weight: 500 | 700, fontSize: number, maxWidth: number, ls: number) => {
    const fit = fitText(text, { weight, italic: weight === 700 }, fontSize, Math.max(40, maxWidth - ls * [...text].length), measure, .5);
    return fit;
  };

  /** Value with a smaller unit after it, both right-aligned to `right`; shrinks as one when too wide. */
  const valueUnit = (y: number, value: string, unit: string, fontSize: number, maxWidth: number, right: number, k = 1) => {
    const unitText = value === "—" ? "" : unit;
    const unitBase = fontSize * .5, gap = unitText ? fontSize * .14 : 0;
    const unitWidth = unitText ? measure(unitText, { weight: 500, italic: false, size: unitBase }) + gap : 0;
    const fit = fitNumber(value, { weight: 700, italic: true }, fontSize, maxWidth - unitWidth, measure);
    const counted = countFit(fit.text, k, { weight: 700, italic: true }, fit.size, measure);
    const ratio = fit.size / fontSize;
    const uSize = unitBase * ratio, uW = unitText ? measure(unitText, { weight: 500, italic: false, size: uSize }) + gap * ratio : 0;
    return (unitText ? T({ x: right, y, text: unitText, size: uSize, fill: ink, weight: 500, anchor: "end" }) : "")
      + T({ x: right - uW, y, text: counted.text, size: counted.size, fill: ink, weight: 700, italic: true, anchor: "end" });
  };

  const sections: { rule: Rule; section: Section }[] = [];

  // Header: store line, optional title, date.
  {
    const store = model.brandMark ?? model.title;
    const big = model.brandMark ? 38 : 46;
    const storeFit = fitted(store, 700, big, IW, 2);
    const showTitle = model.brandMark !== null;
    const titleFit = showTitle ? fitted(model.title, 700, 34, IW, 1) : null;
    const h = (model.brandMark ? 64 : 76) + (showTitle ? 52 : 0) + (model.date ? 46 : 0);
    sections.push({ rule: "none", section: { h, draw: (y) => {
      let out = T({ x: IW / 2, y: y + big + 6, text: storeFit.text, size: storeFit.size, fill: ink, weight: 700, italic: true, anchor: "middle" }, 2);
      let cursor = y + (model.brandMark ? 64 : 76);
      if (titleFit) {
        out += T({ x: IW / 2, y: cursor + 34, text: titleFit.text, size: titleFit.size, fill: ink, weight: 700, italic: true, anchor: "middle" }, 1);
        cursor += 52;
      }
      if (model.date) {
        out += T({ x: 0, y: cursor + 30, text: "DATE", size: 24, fill: dim, weight: 500 }, 3);
        out += T({ x: IW, y: cursor + 30, text: model.date, size: 28, fill: ink, weight: 700, italic: true, anchor: "end" });
      }
      return out;
    } } });
  }

  // Line items: one per split, duration derived from cumulative times.
  if (model.splits && model.splits.length > 0) {
    const splits = model.splits;
    const rows = splits.map((split, index) => {
      const cur = split.label.replace(/\s*KM$/i, "");
      const prev = index === 0 ? "0" : splits[index - 1]!.label.replace(/\s*KM$/i, "");
      const diff = index === 0 ? seconds(split.time) : seconds(split.time) - seconds(splits[index - 1]!.time);
      return { label: `KM ${prev}–${cur}`, cum: split.time, dur: Number.isFinite(diff) && diff >= 0 ? formatSplitTime(diff) : null };
    });
    const hasDur = rows.every((row) => row.dur !== null);
    sections.push({ rule: "dashed", section: { h: 38 + rows.length * 46, draw: (y) => {
      let out = T({ x: 0, y: y + 22, text: "ITEM", size: 20, fill: dim, weight: 500 }, 3);
      if (hasDur) out += T({ x: DUR_END, y: y + 22, text: "SPLIT", size: 20, fill: dim, weight: 500, anchor: "end" });
      out += T({ x: IW, y: y + 22, text: "ELAPSED", size: 20, fill: dim, weight: 500, anchor: "end" });
      for (const [index, row] of rows.entries()) {
        const base = y + 38 + index * 46 + 31;
        let line = T({ x: 0, y: base, text: row.label, size: 30, fill: ink, weight: 500 }, 1.5);
        const leaderEnd = hasDur
          ? DUR_END - measure(row.dur!, { weight: 500, italic: false, size: 30 }) - 12
          : IW - measure(row.cum, { weight: 700, italic: true, size: 32 }) - 12;
        line += leader(wide(row.label, 500, 30, 1.5) + 12, leaderEnd, base - 5);
        if (hasDur) line += T({ x: DUR_END, y: base, text: row.dur!, size: 30, fill: ink, weight: 500, anchor: "end" });
        line += T({ x: IW, y: base, text: row.cum, size: 32, fill: ink, weight: 700, italic: true, anchor: "end" });
        out += fade(splitShown(splits, drawn, index), line);
      }
      return out;
    } } });
  }

  // Extras: pace / HR / elevation.
  if (model.secondary.length > 0) {
    const extras = model.secondary;
    sections.push({ rule: "dashed", section: { h: extras.length * 46, draw: (y) => {
      let out = "";
      for (const [index, metric] of extras.entries()) {
        const base = y + index * 46 + 32;
        const label = metric.label.toUpperCase();
        out += T({ x: 0, y: base, text: label, size: 30, fill: ink, weight: 500 }, 1.5);
        const unitWidth = metric.value === "—" || !metric.unit ? 0 : measure(metric.unit, { weight: 500, italic: false, size: 24 }) + 6;
        const valueWidth = measure(metric.value, { weight: 700, italic: true, size: 34 });
        out += leader(wide(label, 500, 30, 1.5) + 12, IW - unitWidth - valueWidth - 12, base - 5);
        out += valueUnit(base, metric.value, metric.unit, 34, IW - 200, IW, kOf(metric));
      }
      return out;
    } } });
  }

  // Totals: hero metrics big.
  if (model.hero.length > 0) {
    const heroes = model.hero;
    sections.push({ rule: "double", section: { h: heroes.length * 150, draw: (y) => {
      let out = "";
      for (const [index, metric] of heroes.entries()) {
        const top = y + index * 150;
        const label = metric.label.toUpperCase();
        const heading = index === 0 ? "TOTAL" : index === 1 ? "TIME" : label;
        out += T({ x: 0, y: top + 70, text: heading, size: 40, fill: ink, weight: 700, italic: true }, 2);
        if (heading !== label) out += T({ x: 0, y: top + 104, text: label, size: 22, fill: dim, weight: 500 }, 3);
        out += valueUnit(top + 118, metric.value, metric.unit, 116, IW - 210, IW, kOf(metric));
      }
      return out;
    } } });
  }

  // Route stamp.
  if (model.route && model.route.length > 0) {
    const points = model.route;
    sections.push({ rule: "none", section: { h: ROUTE_MIN, flex: "route", draw: (y, extra) => {
      const h = ROUTE_MIN + extra, w = Math.min(IW, Math.max(260, h * 1.3)), x = (IW - w) / 2;
      const cx = IW / 2, cy = y + h / 2;
      return `<g transform="rotate(-4 ${f(cx)} ${f(cy)})" opacity=".92">`
        + `<rect x="${f(x)}" y="${f(y)}" width="${w}" height="${f(h)}" rx="14" fill="none" stroke="${stamp}" stroke-width="5"/>`
        + `<rect x="${f(x + 10)}" y="${f(y + 10)}" width="${w - 20}" height="${f(h - 20)}" rx="8" fill="none" stroke="${stamp}" stroke-width="2"/>`
        + T({ x: cx, y: y + 42, text: "PAID IN FULL", size: 24, fill: stamp, weight: 700, italic: true, anchor: "middle" }, 4)
        + routeMap(points, { x: x + 24, y: y + 56, width: w - 48, height: h - 76 }, 7, mapLayer(model))
        + routeElements(points, mapRouteBox({ x: x + 24, y: y + 56, width: w - 48, height: h - 76 }, mapLayer(model)), { line: stamp, start: ink, end: stamp, rim: paper }, 7, drawn)
        + `</g>`;
    } } });
  }

  // Footer.
  {
    const thanks = fitted("THANK YOU,", 700, 42, IW, 3), next = fitted("SEE YOU NEXT RUN", 700, 32, IW, 3), fine = fitted("* NO REFUNDS ON KILOMETRES *", 500, 21, IW, 2);
    sections.push({ rule: "dashed", section: { h: 138, draw: (y) =>
      T({ x: IW / 2, y: y + 44, text: thanks.text, size: thanks.size, fill: ink, weight: 700, italic: true, anchor: "middle" }, 3)
      + T({ x: IW / 2, y: y + 88, text: next.text, size: next.size, fill: ink, weight: 700, italic: true, anchor: "middle" }, 3)
      + T({ x: IW / 2, y: y + 128, text: fine.text, size: fine.size, fill: dim, weight: 500, anchor: "middle" }, 2) } });
  }

  // Vertical budget: fixed content + flexible gaps; the route stamp and gaps absorb leftover height.
  const profile = PROFILE[size];
  const ruleH = (rule: Rule) => rule === "double" ? 8 : rule === "dashed" ? 3 : 0;
  const fixed = 2 * (TOOTH + 24) + sections.reduce((sum, { rule, section }, i) => sum + section.h + (i > 0 ? ruleH(rule) : 0), 0);
  const gaps = (sections.length - 1) * 2;
  const natural = fixed + gaps * GAP0;
  const availH = height - 2 * profile.marginY;
  const scale = Math.min(Math.min(profile.maxWidth, width - 2 * 60) / DW, availH / natural);
  const extra = Math.max(0, availH / scale - natural);
  const hasRoute = sections.some(({ section }) => section.flex === "route");
  const routeExtra = hasRoute ? Math.min(extra, ROUTE_MAX - ROUTE_MIN) : 0;
  const gap = GAP0 + Math.min(GAP_MAX - GAP0, gaps > 0 ? (extra - routeExtra) / gaps : 0);
  const totalH = natural + routeExtra + (gap - GAP0) * gaps;

  let y = TOOTH + 24, body = "";
  for (const [index, { rule, section }] of sections.entries()) {
    const at = body.length;
    if (index > 0) {
      y += gap;
      if (rule === "dashed") body += `<line x1="0" y1="${f(y + 1.5)}" x2="${IW}" y2="${f(y + 1.5)}" stroke="${ink}" stroke-width="3" stroke-dasharray="12 8"/>`;
      if (rule === "double") body += [0, 6].map((d) => `<line x1="0" y1="${f(y + d + 1)}" x2="${IW}" y2="${f(y + d + 1)}" stroke="${ink}" stroke-width="2.5"/>`).join("");
      y += ruleH(rule) + gap;
    }
    body += section.draw(y, section.flex === "route" ? routeExtra : 0);
    y += section.h + (section.flex === "route" ? routeExtra : 0);
    body = body.slice(0, at) + enter(progress, index, body.slice(at), 20);
  }

  // Torn top and bottom: zig-zag teeth, 16 units wide.
  const teeth = DW / 16;
  const zig = (base: number, dir: 1 | -1) => Array.from({ length: teeth + 1 }, (_, i) => `L${i * 16} ${f(base + (i % 2 ? 0 : TOOTH) * dir)}`);
  const paperPath = `M${zig(0, 1).join("").slice(1)}${zig(totalH, -1).reverse().join("")}Z`;

  const left = (width - DW * scale) / 2, top = (height - totalH * scale) / 2;
  const place = `translate(${f(left)} ${f(top)}) scale(${Math.round(scale * 1e4) / 1e4})`;
  const shadow = backdrop === "photo" ? "" : `<path d="${paperPath}" transform="translate(8 10)" fill="#000" fill-opacity=".22"/>`;
  const card = `<g transform="${place}">`
    + shadow
    + `<path d="${paperPath}" fill="${paper}" stroke="${dim}" stroke-opacity=".4" stroke-width="1.5" stroke-linejoin="round"/>`
    + `<g transform="translate(${PADX} 0)">${body}</g></g>`;
  return svgDocument(model, { measure, fontFaceCss }, card);
}

export const receipt: ShareStyle = { id: "receipt", name: "Receipt", render };
