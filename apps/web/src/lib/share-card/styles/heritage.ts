import { svgDocument, textElement } from "../draw";
import type { MetricView } from "../metrics";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { mapLayer } from "./parts/map";
import { fitRoute, mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText } from "../text";
import { countFit, distanceAt, drawPhase, enter, fade, splitShown, momentK } from "../video";
import type { ShareStyle } from "./index";

interface Profile { m: number; pad: number; ts: number; numMax: number; row: number; cols: number; stroke: number; gap: number }
const PROFILE: Record<ShareSize, Profile> = {
  story: { m: 40, pad: 46, ts: 36, numMax: 470, row: 62, cols: 4, stroke: 14, gap: 38 },
  portrait: { m: 30, pad: 38, ts: 31, numMax: 340, row: 52, cols: 4, stroke: 11, gap: 28 },
  square: { m: 24, pad: 32, ts: 26, numMax: 230, row: 44, cols: 5, stroke: 9, gap: 20 },
};

const f = (v: number) => Math.round(v * 10) / 10;
function luminance(hex: string): number {
  const d = hex.replace("#", "");
  const full = d.length === 3 ? [...d].map((c) => c + c).join("") : d;
  const [r, g, b] = [0, 2, 4].map((at) => { const c = parseInt(full.slice(at, at + 2), 16) / 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }) as [number, number, number];
  return .2126 * r + .7152 * g + .0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + .05) / (lo + .05);
};

const regular = { weight: 500 as const, italic: false };
const bold = { weight: 700 as const, italic: true };

export const heritage: ShareStyle = {
  id: "heritage",
  name: "Heritage",
  render(model: ShareCardModel, ctx): string {
    const { measure } = ctx;
    const { width, height, theme, backdrop } = model;
    const P = PROFILE[model.size];
    const { ts } = P;
    const sp = ts * .78;
    const onAccent = contrast(theme.accent, theme.background) >= contrast(theme.accent, theme.ink) ? theme.background : theme.ink;
    const route = model.route && model.route.length > 1 ? model.route : null;
    const splits = model.splits && model.splits.length > 0 ? model.splits : null;
    const dist = model.hero[0] ?? null;
    const entries: MetricView[] = [...model.hero.slice(1), ...model.secondary];

    const L = P.m + P.pad, R = width - P.m - P.pad, inner = R - L;
    const parts: string[] = [];
    // Share Video: blocks fade and rise in one after another, then the route draws, numbers count and split rows appear as their km is reached.
    const progress = ctx.progress ?? 1;
    const q = drawPhase(progress);
    const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
    /** Wraps everything pushed since `at` in the intro of block `order`. */
    const reveal = (at: number, order: number) => { parts.push(enter(progress, order, parts.splice(at).join(""))); };

    // ---- Suede panel with stitch line ----
    parts.push(`<defs><pattern id="hrt-suede" width="9" height="9" patternUnits="userSpaceOnUse"><circle cx="1.5" cy="2" r=".9" fill="${theme.ink}" fill-opacity=".09"/><circle cx="6" cy="5.5" r=".7" fill="${theme.ink}" fill-opacity=".07"/><circle cx="3.5" cy="8" r=".6" fill="${theme.muted}" fill-opacity=".14"/></pattern></defs>`);
    const px = P.m, py = P.m, pw = width - 2 * P.m, ph = height - 2 * P.m;
    parts.push(`<rect x="${px}" y="${py}" width="${pw}" height="${ph}" rx="30" fill="${theme.surface}" fill-opacity="${backdrop === "theme" ? 1 : .9}"/>`);
    parts.push(`<rect x="${px}" y="${py}" width="${pw}" height="${ph}" rx="30" fill="url(#hrt-suede)"/>`);
    parts.push(`<rect x="${px + 14}" y="${py + 14}" width="${pw - 28}" height="${ph - 28}" rx="20" fill="none" stroke="${theme.muted}" stroke-opacity=".45" stroke-width="2.5" stroke-dasharray="11 8"/>`);

    // ---- Measure sections ----
    const top = py + P.pad, bottom = py + ph - P.pad;
    const specText = model.date ? `MADE ON ${model.date}` : "";
    const titleSize0 = ts * 1.6;
    const headH = (specText || model.brandMark ? sp * 1.3 : 0) + titleSize0 * 1.15 + 16;

    // The big numeral is the distance itself with its decimal point; dropping it read 21.49 km as 2,149.
    const numeric = dist ? /^[\d.,]+$/.test(dist.value) : false;
    const numText = dist?.value ?? "—";
    const unit = dist && dist.value !== "—" && dist.unit ? dist.unit.toUpperCase() : "";
    const unitSize0 = (s: number) => s * .17;
    const unitW = (s: number) => unit ? measure(unit, { ...regular, size: unitSize0(s) }) + 14 : 0;
    // Fit by shrinking until number + unit fit the row.
    let ns = P.numMax;
    ns = fitNumber(numText, bold, ns, inner - unitW(ns), measure).size;
    ns = fitNumber(numText, bold, ns, inner - unitW(ns), measure).size;
    const numH = sp * 1.5 + ns * .74 + 26;

    const cols = splits ? Math.min(splits.length, P.cols) : 0;
    const rows = splits ? Math.ceil(splits.length / cols) : 0;
    const splitH = splits ? sp * 1.7 + rows * P.row : 0;

    const r = ts * .55;
    const lab = ts * .66, vsz = ts * 1.9;
    const entryH = lab + vsz * 1.05;
    const listRows = Math.ceil(entries.length / 2);
    const listH = listRows * (entryH + 22);

    const sections = 2 + (splits ? 1 : 0) + (entries.length || route ? 1 : 0);
    const fixed = headH + numH + splitH;
    const spare = bottom - top - fixed;
    const gaps = (sections - 1) * P.gap;
    const dH = route ? Math.min(Math.max(0, spare - gaps), inner * (entries.length > 1 ? .5 : 1) * 1.5 + sp * 1.5) : listH;
    const gap = (bottom - top - fixed - (entries.length || route ? dH : 0)) / Math.max(1, sections - 1);

    let y = top;
    // ---- Header ----
    const headAt = parts.length;
    if (specText || model.brandMark) {
      const baseY = y + sp;
      const brand = model.brandMark ? fitText(model.brandMark.toUpperCase(), regular, sp, inner * .5, measure, .6) : null;
      const brandW = brand ? measure(brand.text, { ...regular, size: brand.size }) : 0;
      if (specText) {
        const spec = fitText(specText, regular, sp, inner - brandW - 30, measure, .6);
        parts.push(textElement({ x: L, y: baseY, text: spec.text, size: spec.size, fill: theme.muted, weight: 500 }));
      }
      if (brand) parts.push(textElement({ x: R, y: baseY, text: brand.text, size: brand.size, fill: theme.muted, weight: 500, anchor: "end" }));
      y += sp * 1.3;
    }
    const title = fitText(model.title, regular, titleSize0, inner, measure, .55);
    parts.push(textElement({ x: L, y: y + titleSize0 * .85, text: title.text, size: title.size, fill: theme.ink, weight: 500 }));
    y += titleSize0 * 1.15 + 8;
    parts.push(`<path d="M${L} ${f(y)}H${R}" stroke="${theme.muted}" stroke-opacity=".5" stroke-width="2.5"/>`);
    reveal(headAt, 0);
    y += 8 + gap;

    // ---- Model number ----
    const caption = dist?.label ?? "";
    const numAt = parts.length;
    if (caption) parts.push(textElement({ x: L, y: y + sp, text: fitText(caption, regular, sp, inner, measure, .6).text, size: sp, fill: theme.muted, weight: 500 }));
    const base = y + sp * 1.5 + ns * .74;
    const numW = measure(numText, { ...bold, size: ns });
    const num = countFit(numText, numeric ? momentK(model, dist!.metric, drawn) : 1, bold, ns, measure);
    parts.push(textElement({ x: L, y: base, text: num.text, size: num.size, fill: theme.ink, weight: 700, italic: true }));
    if (unit) parts.push(textElement({ x: L + numW + 14, y: base, text: unit, size: unitSize0(ns), fill: theme.accent === theme.surface ? theme.ink : theme.accent, weight: 500 }));
    parts.push(`<rect x="${L}" y="${f(base + 14)}" width="${f(Math.min(numW, inner * .4))}" height="9" rx="4.5" fill="${theme.accent}"/>`);
    reveal(numAt, 1);
    y += numH + gap;

    // ---- Diagram / spec list ----
    if (route || entries.length) {
      const dTop = y;
      const diagramAt = parts.length;
      const entryAt = (e: MetricView, n: number, cx: number, ly: number, side: "before" | "after", textW: number) => {
        const tx = side === "before" ? cx - r - 14 : cx + r + 14;
        const anchor = side === "before" ? "end" : "start";
        const label = fitText(`${e.label}${e.unit && e.value !== "—" ? ` · ${e.unit}` : ""}`.toUpperCase(), regular, lab, textW, measure, .6);
        const val = fitNumber(e.value, bold, vsz, textW, measure);
        const ly0 = ly + lab * .35;
        const counted = countFit(val.text, momentK(model, e.metric, drawn), bold, val.size, measure);
        return `<circle cx="${f(cx)}" cy="${f(ly)}" r="${f(r)}" fill="${theme.accent}"/>`
          + textElement({ x: cx, y: ly + r * .4, text: String(n), size: r * 1.1, fill: onAccent, weight: 700, italic: true, anchor: "middle" })
          + textElement({ x: tx, y: ly0, text: label.text, size: label.size, fill: theme.muted, weight: 500, anchor })
          + textElement({ x: tx, y: ly0 + val.size * .98, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true, anchor });
      };
      if (route) {
        const colW = entries.length > 1 ? inner * .27 : entries.length === 1 ? inner * .27 : 0;
        const leftN = Math.ceil(entries.length / 2), rightN = entries.length - leftN;
        const rx0 = L + (leftN ? colW + 10 : 0), rx1 = R - (rightN ? colW + 10 : 0);
        const figH = sp * 1.5;
        const box = { x: rx0, y: dTop, width: rx1 - rx0, height: Math.max(40, dH - figH) };
        const rb = mapRouteBox(box, mapLayer(model));
        const fitted = fitRoute(route, rb, P.stroke * 2);
        parts.push(routeMap(route, box, P.stroke, mapLayer(model)));
        parts.push(routeElements(route, rb, { line: theme.ink, start: theme.accent2, end: theme.accent, rim: theme.surface }, P.stroke, drawn));
        parts.push(textElement({ x: L + inner / 2, y: dTop + dH - sp * .2, text: "FIG. 1 · ROUTE", size: sp * .9, fill: theme.muted, weight: 500, anchor: "middle" }));
        const place = (idxs: number[], side: "L" | "R") => {
          idxs.forEach((ei, k) => {
            const ly = box.y + box.height * (k + .5) / idxs.length;
            const cx = side === "L" ? L + colW - r : R - colW + r;
            parts.push(entryAt(entries[ei]!, ei + 1, cx, ly, side === "L" ? "before" : "after", colW - 2 * r - 20));
            // outermost route point in this entry's y band
            const band = box.height * .22;
            const near = fitted.filter((p) => Math.abs(p[1] - ly) <= band);
            const pool = near.length ? near : [fitted.reduce((a, b) => Math.abs(b[1] - ly) < Math.abs(a[1] - ly) ? b : a)];
            const [ax, ay] = pool.reduce((a, b) => (side === "L" ? b[0] < a[0] : b[0] > a[0]) ? b : a);
            const sx = side === "L" ? cx + r : cx - r;
            const dir = side === "L" ? 1 : -1;
            let mx = ax - dir * Math.abs(ay - ly);
            if ((mx - sx) * dir < 0) mx = sx;
            parts.push(`<path d="M${f(sx)} ${f(ly)}H${f(mx)}L${f(ax)} ${f(ay)}" fill="none" stroke="${theme.accent}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`);
            parts.push(`<circle cx="${f(ax)}" cy="${f(ay)}" r="${f(P.stroke * .75)}" fill="${theme.surface}" stroke="${theme.accent}" stroke-width="3.5"/>`);
          });
        };
        const idx = entries.map((_, i) => i);
        place(idx.filter((i) => i % 2 === 0), "L");
        place(idx.filter((i) => i % 2 === 1), "R");
      } else {
        const colW = inner / 2;
        entries.forEach((e, i) => {
          const cx = L + (i % 2) * colW + r;
          const ly = dTop + Math.floor(i / 2) * (entryH + 22) + r;
          parts.push(entryAt(e, i + 1, cx, ly, "after", colW - 2 * r - 40));
        });
      }
      reveal(diagramAt, 2);
      y += dH + gap;
    }

    // ---- Split sheet ----
    if (splits) {
      const sheetAt = parts.length;
      parts.push(textElement({ x: L, y: y + sp, text: "SPLIT SHEET", size: sp, fill: theme.muted, weight: 500 }));
      y += sp * 1.7;
      const cw = inner / cols;
      for (let rr = 0; rr < rows; rr += 1) parts.push(`<path d="M${L} ${f(y + rr * P.row)}H${R}" stroke="${theme.muted}" stroke-opacity=".35" stroke-width="2"/>`);
      splits.forEach((s, i) => {
        // A row fades in once the route passes its km mark.
        const shown = splitShown(splits, drawn, i);
        if (!(shown > 0)) return;
        const rowAt = parts.length;
        const cx = L + (i % cols) * cw, cy = y + Math.floor(i / cols) * P.row;
        const final = i === splits.length - 1;
        const ls = P.row * .36;
        const lw = measure(s.label, { ...regular, size: ls });
        const time = fitNumber(s.time, bold, P.row * .5, cw - lw - 28, measure);
        const accentInk = contrast(theme.accent, theme.surface) >= 2.2 ? theme.accent : theme.ink;
        parts.push(textElement({ x: cx, y: cy + P.row * .66, text: s.label, size: ls, fill: theme.muted, weight: 500 }));
        parts.push(textElement({ x: cx + cw - 14, y: cy + P.row * .7, text: time.text, size: time.size, fill: final ? accentInk : theme.ink, weight: 700, italic: true, anchor: "end" }));
        parts.push(fade(shown, parts.splice(rowAt).join("")));
      });
      reveal(sheetAt, 3);
    }

    return svgDocument(model, ctx, parts.join(""));
  },
};
