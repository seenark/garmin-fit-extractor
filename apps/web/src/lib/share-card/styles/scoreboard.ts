import { svgDocument, textElement } from "../draw";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitText } from "../text";
import type { ShareStyle } from "./index";
import { countUp, distanceAt, drawPhase, enter, fade, splitShown, momentK } from "../video";

const PROFILE: Record<ShareSize, { margin: number; header: number; gap: number; foot: number; label: number; cap: number }> = {
  story: { margin: 56, header: 170, gap: 30, foot: 56, label: 190, cap: 125 },
  portrait: { margin: 52, header: 130, gap: 26, foot: 48, label: 170, cap: 115 },
  square: { margin: 44, header: 100, gap: 20, foot: 40, label: 130, cap: 100 },
};

type MetricView = ShareCardModel["hero"][number];
const f = (value: number) => Math.round(value * 10) / 10;
const ratio = 1.3, rowGapF = .14, tileGapF = .08, unitGapF = .3;

function luminance(hex: string): number {
  const digits = hex.replace("#", "");
  const full = digits.length === 3 ? [...digits].map((c) => c + c).join("") : digits;
  const [r, g, b] = [0, 2, 4].map((at) => {
    const v = parseInt(full.slice(at, at + 2), 16) / 255;
    return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return .2126 * r + .7152 * g + .0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + .05) / (lo + .05);
};
const bestOn = (ground: string, options: string[]) => options.reduce((best, c) => (contrast(c, ground) > contrast(best, ground) ? c : best));

interface Glyph { ch: string; accent?: boolean; show?: string }
const glyphWidth = (ch: string) => (/[.:/,'\s]/.test(ch) ? .55 : 1);
/** Width of a tile run in units of one full tile. */
function units(glyphs: Glyph[]): number {
  const gaps = glyphs.reduce((sum, g, i) => sum + (i > 0 ? tileGapF + (g.accent && !glyphs[i - 1]!.accent ? unitGapF : 0) : 0), 0);
  return glyphs.reduce((sum, g) => sum + glyphWidth(g.ch), 0) + gaps;
}
const metricGlyphs = (m: MetricView): Glyph[] => [
  ...[...m.value].map((ch) => ({ ch })),
  ...(m.value !== "—" && m.unit ? [...m.unit.toLocaleUpperCase("en-US")].map((ch) => ({ ch, accent: true })) : []),
];
const plain = (text: string): Glyph[] => [...text].map((ch) => ({ ch }));
/** Share Video: the number part of `glyphs` counted up to `k`, each tile keeping its final width; digits not yet reached stay blank. */
function countGlyphs(glyphs: Glyph[], k: number): Glyph[] {
  if (k >= 1) return glyphs;
  const final = glyphs.filter((g) => !g.accent).map((g) => g.ch).join("");
  const shown = countUp(final, k).padStart(final.length, " ");
  let at = 0;
  return glyphs.map((g) => (g.accent ? g : { ...g, show: shown[at++] }));
}

const seconds = (time: string) => time.split(":").reduce((acc, part) => acc * 60 + Number(part), 0);
const clock = (total: number) => `${Math.floor(total / 60)}:${String(Math.round(total % 60)).padStart(2, "0")}`;

function render(model: ShareCardModel, { measure, fontFaceCss, progress = 1 }: Parameters<ShareStyle["render"]>[1]): string {
  const { width, height, theme, backdrop } = model;
  const p = PROFILE[model.size];
  const m = p.margin, inner = width - 2 * m, g = p.gap;
  const parts: string[] = [];
  // Share Video: blocks flip in one after another during the intro; then the route draws at the run's real pace, numbers count up tile by tile and split rows appear.
  const q = drawPhase(progress);
  const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
  const kOf = (view: MetricView) => momentK(model, view.metric, drawn);
  let from = 0, order = 0;
  const seal = () => {
    const svg = parts.splice(from).join("");
    if (svg) parts.push(enter(progress, order++, svg));
    from = parts.length;
  };
  const tileFill = theme.tone === "light" ? theme.ink : theme.surface;
  const tileInk = bestOn(tileFill, [theme.background, theme.ink, theme.surface]);
  const onAccent = bestOn(theme.accent, [theme.background, theme.ink]);
  const lab = backdrop === "theme" ? theme.muted : theme.ink;
  const label = (x: number, base: number, text: string, size: number, anchor: "start" | "middle" | "end" = "start") => {
    const t = textElement({ x, y: base, text, size, fill: lab, weight: 500, anchor });
    if (backdrop === "theme") return t;
    const w = measure(text, { weight: 500, italic: false, size }), pad = size * .45, h = size * 1.6;
    const left = (anchor === "end" ? x - w : anchor === "middle" ? x - w / 2 : x) - pad;
    return `<rect x="${f(left)}" y="${f(base - size * 1.08)}" width="${f(w + 2 * pad)}" height="${f(h)}" rx="${f(h / 2)}" fill="${theme.surface}" fill-opacity=".92"/>` + t;
  };
  const rim = theme.tone === "light" ? "none" : theme.ink;

  const A = model.hero, B = model.secondary;
  const route = model.route && model.route.length > 1 ? model.route : null;
  const routeMode = !route ? "none" : model.size === "story" ? "band" : model.size === "square" ? "side-AB" : B.length > 0 ? "side-B" : "band";
  const sideW = routeMode.startsWith("side") ? Math.round(inner * .36) : 0;
  const colW = sideW ? inner - sideW - g : inner;
  const wA = routeMode === "side-AB" ? colW : inner, wB = routeMode === "side-B" ? colW : routeMode === "side-AB" ? colW : inner;

  const maxUnits = (rows: MetricView[]) => Math.max(1, ...rows.map((r) => units(metricGlyphs(r))));
  const wa = Math.min(p.cap, (wA - p.label) / maxUnits(A));
  const wb = Math.min(A.length ? wa * .85 : p.cap, (wB - p.label * .85) / maxUnits(B));

  // Split board table: label number | cumulative time | pace of that segment.
  const splits = model.splits && model.splits.length > 0 ? model.splits : null;
  let table: { head: string[]; cols: Glyph[][][]; unit: string } | null = null;
  if (splits) {
    const nums = splits.map((s) => /^[\d.]+/.exec(s.label)?.[0] ?? null);
    const unit = splits[0]!.label.replace(/^[\d.\s]+/, "").toLocaleUpperCase("en-US") || "KM";
    const times = splits.map((s) => seconds(s.time));
    const paces = nums.map((n, i) => {
      const dd = Number(n) - (i > 0 ? Number(nums[i - 1]) : 0), dt = times[i]! - (i > 0 ? times[i - 1]! : 0);
      return n !== null && dd > 0 && dt > 0 ? clock(dt / dd) : null;
    });
    const hasPace = paces.every((x) => x !== null);
    const distCol = splits.map((s, i) => plain(nums[i] ?? s.label.toLocaleUpperCase("en-US")));
    const cols = [distCol, splits.map((s) => plain(s.time))];
    if (hasPace) cols.push(paces.map((x) => plain(x!)));
    table = { head: [nums[0] === null ? "SPLIT" : unit, "TIME", ...(hasPace ? [`PACE /${unit}`] : [])], cols, unit };
  }
  const colUnits = table ? table.cols.map((c) => Math.max(...c.map(units))) : [];
  const colGapF = .7;
  const sw = table ? Math.min(wa * .85, inner / (colUnits.reduce((a, b) => a + b, 0) + colGapF * (colUnits.length - 1))) : 0;
  const colGap = table && colUnits.length > 1 ? Math.max(0, inner - colUnits.reduce((a, b) => a + b, 0) * sw) / (colUnits.length - 1) : 0;
  const rowsH = (n: number, th: number, k: number) => (n > 0 ? n * th * k + (n - 1) * th * k * rowGapF : 0);
  const thA = wa * ratio, thB = wb * ratio, thS = sw * ratio;

  // Vertical budget: tile heights absorb spare height (up to 1.6x), the rest widens the gaps.
  const hasFoot = !!model.brandMark;
  const splitHead = sw * .75;
  const both = A.length > 0 && B.length > 0;
  const slots = 1 + (both ? 1 : 0) + (routeMode === "band" ? 1 : 0) + (table ? 1 : 0) + (hasFoot ? 1 : 0);
  const routeBand = inner * .32;
  const scal = rowsH(A.length, thA, 1) + rowsH(B.length, thB, 1) + (routeMode === "band" ? routeBand : 0) + (table ? rowsH(table.cols[0]!.length, thS, 1) : 0);
  const avail = height - 2 * m - p.header - (hasFoot ? p.foot : 0) - (table ? splitHead : 0) - slots * g;
  const k = Math.max(.35, Math.min(1.6, avail / scal));
  const extraGap = Math.max(0, avail - scal * k) / slots;
  const secGap = g;
  const header = p.header;

  const defs = `<defs><pattern id="sb-grid" width="36" height="36" patternUnits="userSpaceOnUse"><path d="M36 0H0V36" fill="none" stroke="${theme.ink}" stroke-opacity=".07" stroke-width="1.5"/></pattern></defs>`;
  parts.push(defs);
  from = parts.length;

  const tile = (x: number, y: number, w: number, h: number, ch: string, fw: number, accent: boolean) => {
    const fill = accent ? theme.accent : tileFill, ink = accent ? onAccent : tileInk;
    const r = Math.min(w, h) * .14, mid = y + h / 2;
    const size = Math.min(h * .66, fw * 1.35);
    const half = (up: boolean, color: string, op: number) => up
      ? `<path d="M${f(x)} ${f(mid)}V${f(y + r)}A${f(r)} ${f(r)} 0 0 1 ${f(x + r)} ${f(y)}H${f(x + w - r)}A${f(r)} ${f(r)} 0 0 1 ${f(x + w)} ${f(y + r)}V${f(mid)}Z" fill="${color}" fill-opacity="${op}"/>`
      : `<path d="M${f(x)} ${f(mid)}V${f(y + h - r)}A${f(r)} ${f(r)} 0 0 0 ${f(x + r)} ${f(y + h)}H${f(x + w - r)}A${f(r)} ${f(r)} 0 0 0 ${f(x + w)} ${f(y + h - r)}V${f(mid)}Z" fill="${color}" fill-opacity="${op}"/>`;
    const hinge = Math.max(2, h * .024);
    return `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${f(r)}" fill="${fill}"${rim !== "none" && !accent ? ` stroke="${rim}" stroke-opacity=".16" stroke-width="2"` : ""}/>`
      + half(true, "#fff", .09) + half(false, "#000", .14)
      + (ch.trim() ? textElement({ x: x + w / 2, y: mid + size * .36 - h * .015, text: ch, size, fill: ink, weight: 700, italic: true, anchor: "middle" }) : "")
      + `<rect x="${f(x)}" y="${f(mid - hinge / 2)}" width="${f(w)}" height="${f(hinge)}" fill="#000" fill-opacity=".6"/>`
      + `<circle cx="${f(x + w * .06)}" cy="${f(mid)}" r="${f(Math.max(1.5, h * .02))}" fill="#fff" fill-opacity=".35"/><circle cx="${f(x + w * .94)}" cy="${f(mid)}" r="${f(Math.max(1.5, h * .02))}" fill="#fff" fill-opacity=".35"/>`;
  };
  const tileRun = (glyphs: Glyph[], x: number, y: number, w: number, h: number, align: "start" | "end" = "start") => {
    let cx = align === "end" ? x - units(glyphs) * w : x;
    const out: string[] = [];
    glyphs.forEach((gl, i) => {
      if (i > 0) cx += tileGapF * w + (gl.accent && !glyphs[i - 1]!.accent ? unitGapF * w : 0);
      const tw = glyphWidth(gl.ch) * w;
      out.push(tile(cx, y, tw, h, gl.show ?? gl.ch, w, !!gl.accent));
      cx += tw;
    });
    return out.join("");
  };
  const rowsBlock = (rows: MetricView[], x: number, y: number, tw: number, th: number, labelW: number) => {
    const rg = th * rowGapF;
    return rows.map((row, i) => {
      const top = y + i * (th + rg);
      const size = Math.max(20, Math.min(36, th * .2));
      const l = fitText(row.label.toLocaleUpperCase("en-US"), { weight: 500, italic: false }, size, labelW - 16, measure, .6);
      return label(x, top + th / 2 + l.size * .36, l.text, l.size)
        + tileRun(countGlyphs(metricGlyphs(row), kOf(row)), x + labelW, top, tw, th);
    }).join("");
  };

  // Header: destination bar.
  let y = m;
  const hh = header;
  parts.push(`<rect x="${m}" y="${y}" width="${inner}" height="${hh}" rx="${f(hh * .2)}" fill="${theme.accent}"/>`);
  const padX = hh * .28;
  const dateSize = hh * .27;
  const dateW = model.date ? measure(model.date, { weight: 500, italic: false, size: dateSize }) : 0;
  const titleMax = inner - padX * 2 - (dateW ? dateW + padX : 0);
  const title = fitText(model.title, { weight: 700, italic: true }, hh * .4, titleMax, measure, .5);
  const tag = fitText("DESTINATION", { weight: 500, italic: false }, hh * .15, titleMax, measure, .6);
  parts.push(textElement({ x: m + padX, y: y + hh * .3, text: tag.text, size: tag.size, fill: onAccent, weight: 500 }).replace("<text ", '<text fill-opacity=".72" '));
  parts.push(textElement({ x: m + padX, y: y + hh * .7, text: title.text, size: title.size, fill: onAccent, weight: 700, italic: true }));
  if (model.date) parts.push(textElement({ x: m + inner - padX, y: y + hh / 2 + dateSize * .36, text: model.date, size: dateSize, fill: onAccent, weight: 500, anchor: "end" }));
  seal();
  y += hh + g + extraGap;

  // Hero and secondary rows (+ side route panel).
  const routePanel = (x: number, top: number, w: number, h: number) => {
    const out = [`<rect x="${x}" y="${f(top)}" width="${f(w)}" height="${f(h)}" rx="${f(Math.min(w, h) * .08)}" fill="${theme.surface}" stroke="${theme.ink}" stroke-opacity=".14" stroke-width="2"/>`,
      `<rect x="${x}" y="${f(top)}" width="${f(w)}" height="${f(h)}" rx="${f(Math.min(w, h) * .08)}" fill="url(#sb-grid)"/>`];
    const cap = Math.max(18, Math.min(28, h * .08));
    out.push(textElement({ x: x + cap, y: top + cap * 1.5, text: "ROUTE MAP", size: cap, fill: theme.muted, weight: 500 }));
    const box = { x: x + cap * .6, y: top + cap * 2.1, width: w - cap * 1.2, height: h - cap * 2.7 };
    const sw2 = Math.max(6, Math.min(14, Math.min(box.width, box.height) * .035));
    out.push(routeMap(route!, box, sw2, mapLayer(model)));
    out.push(routeElements(route!, mapRouteBox(box, mapLayer(model)), { line: theme.accent, start: theme.ink, end: theme.accent, rim: theme.surface }, sw2, drawn));
    return out.join("");
  };
  const aH = rowsH(A.length, thA, k), bH = rowsH(B.length, thB, k);
  const upperTop = y;
  if (A.length) parts.push(rowsBlock(A, m, y, wa, thA * k, p.label));
  seal();
  y += aH + (both ? secGap + extraGap : 0);
  if (B.length) parts.push(rowsBlock(B, m, y, wb, thB * k, p.label * .85));
  seal();
  if (routeMode === "side-AB") parts.push(routePanel(m + colW + g, upperTop, sideW, aH + bH + (both ? secGap + extraGap : 0)));
  else if (routeMode === "side-B") parts.push(routePanel(m + colW + g, y, sideW, bH));
  seal();
  y += bH;
  if (routeMode === "band") {
    y += g + extraGap;
    parts.push(routePanel(m, y, inner, routeBand * k));
    seal();
    y += routeBand * k;
  }

  // Split board.
  if (table) {
    y += g + extraGap;
    const th = thS * k, rg = th * rowGapF;
    const headSize = Math.max(18, sw * .4);
    let cx = m;
    table.cols.forEach((col, ci) => {
      const cw = colUnits[ci]! * sw;
      const right = ci === 0 && colUnits.length > 1;
      parts.push(label(right ? cx + cw : cx, y + splitHead * .6, table!.head[ci]!, headSize, right ? "end" : "start"));
      col.forEach((glyphs, ri) => {
        const last = ri === col.length - 1;
        const top = y + splitHead + ri * (th + rg);
        const run = last ? glyphs.map((gl) => ({ ...gl, accent: true })) : glyphs;
        const row = ci === 0 && colUnits.length > 1 ? tileRun(run, cx + cw, top, sw, th, "end") : tileRun(run, cx, top, sw, th);
        parts.push(fade(splitShown(splits!, drawn, ri), row));
      });
      cx += cw + colGap;
    });
    y += splitHead + rowsH(table.cols[0]!.length, thS, k);
  }
  seal();

  if (model.brandMark) {
    const t = fitText(model.brandMark, { weight: 500, italic: false }, p.foot * .5, inner, measure, .5);
    parts.push(label(width / 2, height - m - p.foot * .2, t.text, t.size, "middle"));
  }
  seal();
  return svgDocument(model, { measure, fontFaceCss }, parts.join(""));
}

export const scoreboard: ShareStyle = { id: "scoreboard", name: "Scoreboard", render };
