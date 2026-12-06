import { svgDocument, textElement } from "../draw";
import type { MetricView } from "../metrics";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText } from "../text";
import { countFit, distanceAt, drawPhase, enter, fade, splitShown, momentK } from "../video";
import type { ShareStyle } from "./index";

interface Profile { m: number; pill: number; title: number; row: number; cellL: number; cellT: number; maxRows: number; pad: number; minZone: number }
const PROFILE: Record<ShareSize, Profile> = {
  story: { m: 56, pill: 62, title: 96, row: 104, cellL: 28, cellT: 52, maxRows: 4, pad: 40, minZone: 420 },
  portrait: { m: 44, pill: 54, title: 76, row: 70, cellL: 24, cellT: 44, maxRows: 3, pad: 32, minZone: 280 },
  square: { m: 32, pill: 46, title: 66, row: 50, cellL: 20, cellT: 36, maxRows: 2, pad: 26, minZone: 250 },
};

const f = (v: number) => Math.round(v * 10) / 10;
function rgb(hex: string): [number, number, number] {
  const d = hex.replace("#", "");
  const full = d.length === 3 ? [...d].map((c) => c + c).join("") : d;
  return [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16)) as [number, number, number];
}
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => { const c = v / 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }) as [number, number, number];
  return .2126 * r + .7152 * g + .0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + .05) / (lo + .05);
};

export const retro: ShareStyle = {
  id: "retro",
  name: "Retro",
  render(model: ShareCardModel, ctx): string {
    const { measure } = ctx;
    const { width: W, height: H, theme } = model;
    const P = PROFILE[model.size];
    const { m: M, pad } = P;
    const accentInk = contrast(theme.accent, theme.surface) >= 2.2 ? theme.accent : theme.ink;
    const bold = { weight: 700 as const, italic: true };
    const regular = { weight: 500 as const, italic: false };
    const route = model.route && model.route.length > 1 ? model.route : null;
    const splits = model.splits && model.splits.length > 0 ? model.splits : null;
    const dist = model.hero.find((v) => v.metric === "distance") ?? model.hero[0] ?? null;
    const rows: MetricView[] = [...model.hero, ...model.secondary].filter((v) => v.value !== "—");
    const parts: string[] = [];
    // Share Video: blocks fade and rise in one after another, then the route draws, numbers count and split cells appear as their km is reached.
    const progress = ctx.progress ?? 1;
    const q = drawPhase(progress);
    const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
    const reveal = (at: number, order: number) => { parts.push(enter(progress, order, parts.splice(at).join(""))); };

    // ---- Splits grid geometry: add columns until the rows fit the profile ----
    const cw = W - 2 * M - 2 * pad;
    let cols = 0, splitRows = 0;
    if (splits) {
      cols = Math.min(splits.length, 5);
      while (Math.ceil(splits.length / cols) > P.maxRows && cols < 12) cols += 1;
      splitRows = Math.ceil(splits.length / cols);
    }
    const cellH = P.cellL * 1.2 + P.cellT * 1.25 + 12;
    const titleBlock = P.title * 1.2 + 26;
    const cardH = pad + titleBlock + rows.length * P.row + (splits ? 24 + splitRows * cellH : 0) + pad;

    // ---- Header pills (date, account) ----
    const hasHeader = model.date !== null || model.brandMark !== null;
    const pillSize = P.pill * .5;
    const pill = (text: string, x: number, anchor: "start" | "end"): string => {
      const w = measure(text, { ...regular, size: pillSize }) + P.pill * .9;
      const left = anchor === "start" ? x : x - w;
      return `<rect x="${f(left)}" y="${M}" width="${f(w)}" height="${P.pill}" rx="${P.pill / 2}" fill="${theme.surface}" stroke="${theme.ink}" stroke-width="4"/>`
        + textElement({ x: left + w / 2, y: M + P.pill / 2 + pillSize * .36, text, size: pillSize, fill: theme.ink, weight: 500, anchor: "middle" });
    };
    if (model.date) parts.push(pill(model.date, M, "start"));
    if (model.brandMark) {
      const bm = fitText(model.brandMark, regular, pillSize, W - 2 * M - (model.date ? measure(model.date, { ...regular, size: pillSize }) + P.pill * 1.9 : 0) - P.pill, measure, .6);
      parts.push(pill(bm.text, W - M, "end"));
    }
    reveal(0, 0);

    // ---- Hero zone: sweeping speed bands behind the distance badge ----
    const gap = 22;
    const zoneTop = M + (hasHeader ? P.pill + gap : 0);
    const cardTop = H - M - cardH;
    const zoneH = Math.max(0, cardTop - gap - zoneTop);
    const zoneAt = parts.length;
    if (zoneH > 60) {
      const cx = W / 2, cy = zoneTop + zoneH / 2;
      const bh = Math.min(zoneH / 6, P.title * 1.2);
      const colors = [theme.accent, theme.accent2, theme.muted, theme.ink];
      const bands = colors.map((c, i) => `<rect x="${-W}" y="${f((i - 2) * (bh + 8))}" width="${W * 3}" height="${f(bh)}" fill="${c}"/>`).join("");
      parts.push(`<defs><clipPath id="rt-zone"><rect x="0" y="${f(zoneTop)}" width="${W}" height="${f(zoneH)}"/></clipPath>`
        + `<pattern id="rt-dots" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><circle cx="7" cy="7" r="2.4" fill="${theme.surface}" fill-opacity=".3"/></pattern>`
        + `<pattern id="rt-grain" width="12" height="12" patternUnits="userSpaceOnUse"><circle cx="6" cy="6" r="1.8" fill="${theme.ink}" fill-opacity=".08"/></pattern></defs>`);
      parts.push(`<g clip-path="url(#rt-zone)"><g transform="rotate(-16 ${f(cx)} ${f(cy)}) translate(0 ${f(cy)})">${bands}</g>`
        + `<rect x="0" y="${f(zoneTop)}" width="${W}" height="${f(zoneH)}" fill="url(#rt-dots)"/></g>`);

      // Badge
      const bw = Math.min(route ? W * .5 : W * .66, zoneH * 1.9), bH = Math.min(zoneH - 2 * gap, bw * .6), br = bH * .3;
      const bx = route ? M + 10 : (W - bw) / 2, by = cy - bH / 2;
      parts.push(`<rect x="${f(bx + 12)}" y="${f(by + 12)}" width="${f(bw)}" height="${f(bH)}" rx="${f(br)}" fill="${theme.ink}"/>`
        + `<rect x="${f(bx)}" y="${f(by)}" width="${f(bw)}" height="${f(bH)}" rx="${f(br)}" fill="${theme.surface}" stroke="${theme.ink}" stroke-width="6"/>`
        + `<rect x="${f(bx + 14)}" y="${f(by + 14)}" width="${f(bw - 28)}" height="${f(bH - 28)}" rx="${f(br - 14)}" fill="none" stroke="${accentInk}" stroke-width="4" stroke-linecap="round" stroke-dasharray="0 11"/>`);
      if (dist) {
        const unit = dist.unit !== "" && dist.value !== "—" ? dist.unit : "";
        const innerW = bw * .8;
        const probe = fitNumber(dist.value, bold, bH * .56, innerW - (unit ? bH * .5 : 0), measure);
        const uSize = probe.size * .34;
        const uW = unit ? measure(unit, { ...regular, size: uSize }) + 12 : 0;
        const vW = measure(probe.text, { ...bold, size: probe.size });
        const left = bx + bw / 2 - (vW + uW) / 2;
        const base = by + bH * .78;
        const lbl = fitText(dist.label, regular, bH * .13, bw * .7, measure, .6);
        parts.push(textElement({ x: bx + bw / 2, y: by + bH * .27, text: lbl.text, size: lbl.size, fill: theme.muted, weight: 500, anchor: "middle" }));
        const share = momentK(model, dist.metric, drawn);
        const counted = countFit(probe.text, share, bold, probe.size, measure);
        parts.push(textElement({ x: left + 5, y: base + 5, text: counted.text, size: counted.size, fill: theme.accent2, weight: 700, italic: true }));
        parts.push(textElement({ x: left, y: base, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true }));
        if (unit) parts.push(textElement({ x: left + vW + 12, y: base, text: unit, size: uSize, fill: theme.ink, weight: 500 }));
      }
      reveal(zoneAt, 1);

      // Route sits on a rounded window so it reads over the bands
      if (route) {
        const routeAt = parts.length;
        const rx0 = bx + bw + 36, rw = W - M - rx0, rh = Math.min(zoneH - 2 * gap, rw * 1.1);
        const box = { x: rx0, y: cy - rh / 2, width: rw, height: rh };
        parts.push(`<rect x="${f(rx0 + 10)}" y="${f(box.y + 10)}" width="${f(rw)}" height="${f(rh)}" rx="40" fill="${theme.ink}"/>`
          + `<rect x="${f(rx0)}" y="${f(box.y)}" width="${f(rw)}" height="${f(rh)}" rx="40" fill="${theme.surface}" stroke="${theme.ink}" stroke-width="6"/>`
          + routeMap(route, box, 12, mapLayer(model))
          + routeElements(route, mapRouteBox(box, mapLayer(model)), { line: theme.ink, start: theme.accent2, end: theme.accent, rim: theme.surface }, 12, drawn));
        reveal(routeAt, 2);
      }
    }

    // ---- Spec sheet card ----
    const cx0 = M, cxr = W - M;
    const cardAt = parts.length;
    parts.push(`<rect x="${cx0 + 12}" y="${f(cardTop + 12)}" width="${W - 2 * M}" height="${f(cardH)}" rx="36" fill="${theme.ink}"/>`
      + `<rect x="${cx0}" y="${f(cardTop)}" width="${W - 2 * M}" height="${f(cardH)}" rx="36" fill="${theme.surface}" stroke="${theme.ink}" stroke-width="6"/>`
      + `<rect x="${cx0}" y="${f(cardTop)}" width="${W - 2 * M}" height="${f(cardH)}" rx="36" fill="url(#rt-grain)"/>`);
    const lx = cx0 + pad, rx = cxr - pad;
    const t = fitText(model.title, bold, P.title, cw - 8, measure, .45);
    const tBase = cardTop + pad + P.title * .85;
    parts.push(textElement({ x: lx + 4, y: tBase + 4, text: t.text, size: t.size, fill: theme.accent2, weight: 700, italic: true }));
    parts.push(textElement({ x: lx, y: tBase, text: t.text, size: t.size, fill: theme.ink, weight: 700, italic: true }));
    const ruleY = cardTop + pad + P.title * 1.2 + 4;
    [theme.accent, theme.accent2, theme.muted].forEach((c, i) => parts.push(`<rect x="${lx}" y="${f(ruleY + i * 7)}" width="${cw}" height="5" rx="2.5" fill="${c}"/>`));
    reveal(cardAt, 3);

    let y = cardTop + pad + titleBlock;
    for (const v of rows) {
      const at = parts.length;
      const lSize = P.row * .4, vSize = P.row * .64;
      const unit = v.unit;
      const uW = unit ? measure(unit, { ...regular, size: vSize * .44 }) + 8 : 0;
      const lW = measure(v.label, { ...regular, size: lSize });
      const val = fitNumber(v.value, bold, vSize, cw - lW - 80 - uW, measure);
      const vW = measure(val.text, { ...bold, size: val.size });
      const base = y + P.row * .68;
      parts.push(textElement({ x: lx, y: base, text: v.label, size: lSize, fill: theme.ink, weight: 500 }));
      const leadL = lx + lW + 16, leadR = rx - uW - vW - 16;
      if (leadR > leadL) parts.push(`<path d="M${f(leadL)} ${f(base - 4)}H${f(leadR)}" stroke="${theme.muted}" stroke-width="5" stroke-linecap="round" stroke-dasharray="0 13"/>`);
      const counted = countFit(val.text, momentK(model, v.metric, drawn), bold, val.size, measure);
      parts.push(textElement({ x: rx - uW, y: base, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true, anchor: "end" }));
      if (unit) parts.push(textElement({ x: rx, y: base, text: unit, size: vSize * .44, fill: theme.muted, weight: 500, anchor: "end" }));
      reveal(at, 4);
      y += P.row;
    }

    if (splits) {
      const splitsAt = parts.length;
      y += 6;
      parts.push(`<path d="M${lx} ${f(y)}H${rx}" stroke="${theme.ink}" stroke-width="3" stroke-linecap="round" stroke-dasharray="1 10"/>`);
      y += 18;
      const colW = cw / cols;
      for (const [i, s] of splits.entries()) {
        const shown = splitShown(splits, drawn, i);
        if (!(shown > 0)) continue;
        const cellAt = parts.length;
        const x = lx + (i % cols) * colW, top = y + Math.floor(i / cols) * cellH;
        const last = i === splits.length - 1;
        const maxW = colW - 10;
        const lab = fitText(s.label, regular, P.cellL, maxW, measure, .5);
        const tm = fitNumber(s.time, bold, P.cellT, maxW, measure);
        parts.push(textElement({ x, y: top + P.cellL, text: lab.text, size: lab.size, fill: theme.muted, weight: 500 }));
        parts.push(textElement({ x, y: top + P.cellL * 1.2 + P.cellT, text: tm.text, size: tm.size, fill: last ? accentInk : theme.ink, weight: 700, italic: true }));
        parts.push(fade(shown, parts.splice(cellAt).join("")));
      }
      reveal(splitsAt, 5);
    }

    return svgDocument(model, ctx, parts.join(""));
  },
};
