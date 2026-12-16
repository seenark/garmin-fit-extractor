import { escapeXml, textElement } from "../share-card/draw";
import { runTypeTones } from "../run-type-style";
import { thaiDay } from "../summary-card/model";
import { formatNumber, formatPaceTick } from "../formatters";
import { formatShareTimer } from "../share-card/metrics";
import { BRAND_MARK } from "../share-card/model";
import { SHARE_SIZES } from "../share-card/options";
import { COLOR_THEMES, type ColorTheme } from "../share-card/themes";
import { fitNumber, fitText, type TextMeasure } from "../share-card/text";
import { countFit, drawPhase, enter } from "../share-card/video";
import { shoeArt } from "../shoe-card/render";
import { attribution, routesMarkup, type SummaryMaps } from "../summary-card/render";
import { SUMMARY_STYLES } from "../summary-card/styles";
import type { WrapSlide } from "./model";
import type { WrapOptions } from "./options";

export interface WrapRenderContext {
  measure: TextMeasure;
  year: number;
  upToToday: boolean;
  /** The Map Context rasters the routes slide draws; absent draws no routes. */
  maps?: SummaryMaps;
  /** The shoe slide's photo as a `data:` URL; null or absent draws the shoe emblem. */
  shoePhotoHref?: string | null;
  /** Animation position, 0 to 1. Absent draws the still slide; 1 draws the same image. */
  progress?: number;
  /** `@font-face` CSS with data-URL fonts for a standalone SVG; "" for inline display and tests. */
  fontFaceCss?: string;
  /** Replaces a transparent background with the theme's (Share Video has no alpha). */
  opaque?: boolean;
}

export const THAI_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

const MARGIN = 80;
const TOP = 96;
const MAX_LEGEND = 6;
const FONT_NUMBER = { weight: 700, italic: true } as const;
const FONT_LABEL = { weight: 500, italic: false } as const;

const f = (value: number) => Math.round(value * 10) / 10;
const clamp01 = (value: number) => value > 0 ? Math.min(1, value) : 0;
const km = (meters: number) => formatNumber(Math.round(meters / 100) / 10);
const tag = (name: string, body: string) => `<g data-wrap="${name}">${body}</g>`;

interface Stat { key: string; label: string; value: string; unit: string; counts: boolean }

function statsOf(slide: Extract<WrapSlide, { id: "totals" | "summary" }>): Stat[] {
  const stats: Stat[] = [
    { key: "count", label: "ครั้ง", value: String(slide.runCount), unit: "", counts: true },
    { key: "time", label: "เวลารวม", value: formatShareTimer(slide.timerSeconds), unit: "", counts: true },
  ];
  if (slide.elevationGainMeters !== null) stats.push({ key: "elevation", label: "ความสูงสะสม", value: formatNumber(Math.round(slide.elevationGainMeters)), unit: "ม.", counts: true });
  stats.push({ key: "days", label: "วันที่วิ่ง", value: String(slide.daysRun), unit: "วัน", counts: true });
  if (slide.id === "summary" && slide.paceSecondsPerKm !== null) stats.push({ key: "pace", label: "เพซเฉลี่ย", value: formatPaceTick(slide.paceSecondsPerKm), unit: "/กม.", counts: false });
  return stats;
}

/** Heading of each slide; also the name the runner sees when hiding it. */
export const SLIDE_TITLES: Record<WrapSlide["id"], string> = {
  cover: "ระยะรวมทั้งปี", totals: "ภาพรวมของปี", monthly: "ระยะรายเดือน", longest: "รันที่ไกลที่สุด",
  consistency: "ความต่อเนื่อง", runTypes: "ประเภทการวิ่ง", shoe: "รองเท้าแห่งปี", routes: "เส้นทางวิ่ง", summary: "สรุปทั้งปี",
};

/** A finished wrap video spends this long on each slide: the draw-in, then the finished slide held still. */
export const WRAP_VIDEO = { drawSeconds: 2, holdSeconds: 1 } as const;

/** Pure: slide + options + context -> SVG string. The preview, the PNG and the video frames all come from here. */
export function renderWrapSvg(slide: WrapSlide, options: WrapOptions, ctx: WrapRenderContext): string {
  const { measure, year, upToToday } = ctx;
  const { width: W, height: H } = SHARE_SIZES[options.size];
  const theme: ColorTheme = COLOR_THEMES[options.themeId];
  const kit = SUMMARY_STYLES[options.style];
  const progress = ctx.progress ?? 1;
  const q = drawPhase(progress);
  const countK = clamp01(q * 1.25);
  const grow = (i: number, n: number) => clamp01(q * 1.6 - (i / Math.max(n, 1)) * .6);
  const compact = H < 1400;
  const inner = W - 2 * MARGIN;
  const bare = options.background !== "theme" && !(options.background === "transparent" && ctx.opaque);
  const body: string[] = [];
  let order = 0;
  const reveal = (at: number) => { body.push(enter(progress, order++, body.splice(at).join(""))); };
  let y = TOP;

  {
    const at = body.length;
    const head = fitText(`${year} IN RUNNING`, FONT_NUMBER, 34, inner, measure, .6);
    const title = fitText(SLIDE_TITLES[slide.id] + (upToToday ? " · ถึงวันนี้" : ""), FONT_LABEL, 42, inner, measure, .6);
    body.push(tag("header",
      textElement({ x: MARGIN, y: y + 34, text: head.text, size: head.size, fill: theme.accent, weight: 700, italic: true })
      + textElement({ x: MARGIN, y: y + 92, text: title.text, size: title.size, fill: theme.muted, weight: 500 })));
    reveal(at);
    y += 92 + (compact ? 44 : 84);
  }

  const bigNumber = (name: string, final: string, unit: string, size = kit.bigSize) => {
    const at = body.length;
    const unitW = measure(unit, { ...FONT_LABEL, size: 56 });
    const fitted = fitNumber(final, FONT_NUMBER, size, inner - unitW - 24, measure);
    const counted = countFit(final, countK, FONT_NUMBER, fitted.size, measure);
    const base = y + size * .78;
    body.push(tag(name,
      textElement({ x: MARGIN - 6, y: base, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true })
      + textElement({ x: W - MARGIN, y: base, text: unit, size: 56, fill: theme.muted, weight: 500, anchor: "end" })));
    reveal(at);
    y = base + (compact ? 40 : 70);
  };

  const caption = (name: string, text: string, fill = theme.muted, size = 42) => {
    const at = body.length;
    const fitted = fitText(text, FONT_LABEL, size, inner, measure, .6);
    body.push(tag(name, textElement({ x: MARGIN, y: y + size, text: fitted.text, size: fitted.size, fill, weight: 500 })));
    reveal(at);
    y += size + (compact ? 30 : 50);
  };

  const statGrid = (stats: readonly Stat[]) => {
    const cols = 2;
    const cw = inner / cols;
    for (const [i, stat] of stats.entries()) {
      const at = body.length;
      const cx = MARGIN + (i % cols) * cw;
      const cy = y + Math.floor(i / cols) * 150;
      const unitW = stat.unit ? measure(stat.unit, { ...FONT_LABEL, size: 34 }) + 10 : 0;
      const fitted = fitNumber(stat.value, FONT_NUMBER, 72, cw - 24 - unitW, measure);
      const counted = stat.counts ? countFit(stat.value, countK, FONT_NUMBER, fitted.size, measure) : fitted;
      const label = fitText(stat.label, FONT_LABEL, 32, cw - 24, measure, .6);
      let markup = textElement({ x: cx, y: cy + 40, text: label.text, size: label.size, fill: theme.muted, weight: 500 })
        + textElement({ x: cx, y: cy + 116, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true });
      if (stat.unit) markup += textElement({ x: cx + measure(stat.value, { ...FONT_NUMBER, size: fitted.size }) + 10, y: cy + 116, text: stat.unit, size: 34, fill: theme.accent, weight: 500 });
      body.push(tag(stat.key, markup));
      reveal(at);
    }
    y += Math.ceil(stats.length / cols) * 150 + (compact ? 10 : 40);
  };

  const band = options.brand ? 140 : 80;
  switch (slide.id) {
    case "cover":
      bigNumber("distance", km(slide.distanceMeters), "กม.");
      caption("year", String(year), theme.accent, 120);
      break;
    case "totals": {
      statGrid(statsOf(slide));
      if (slide.distanceChangePercent !== null) {
        const sign = slide.distanceChangePercent > 0 ? "+" : "";
        caption("change", `${sign}${slide.distanceChangePercent}% ระยะรวมเทียบปี ${year - 1}`, theme.accent, 44);
      }
      break;
    }
    case "monthly": {
      const at = body.length;
      const ch = compact ? 260 : 520;
      const n = 12;
      const gap = 14;
      const bw = (inner - gap * (n - 1)) / n;
      const max = Math.max(...slide.months, 1);
      let markup = "";
      for (const [i, meters] of slide.months.entries()) {
        const x = MARGIN + i * (bw + gap);
        const has = meters > 0;
        const h = Math.max(has ? 8 : 3, (meters / max) * ch * grow(i, n));
        const best = i === slide.bestMonth;
        markup += `<rect x="${f(x)}" y="${f(y + ch - h)}" width="${f(bw)}" height="${f(h)}" rx="${f(Math.min(kit.barRadius(bw), h / 2))}" fill="${has ? best ? theme.accent2 : theme.accent : theme.muted}" fill-opacity="${has ? 1 : .3}"/>`
          + textElement({ x: x + bw / 2, y: y + ch + 36, text: String(i + 1), size: 26, fill: best ? theme.ink : theme.muted, weight: 500, anchor: "middle" });
      }
      body.push(tag("chart", markup));
      reveal(at);
      y += ch + 70;
      bigNumber("bestMonth", km(slide.bestMonthMeters), "กม.", kit.bigSize * .6);
      caption("bestMonthName", `เดือน${THAI_MONTHS[slide.bestMonth]}ไกลที่สุด`, theme.muted, 40);
      break;
    }
    case "longest":
      bigNumber("distance", km(slide.distanceMeters), "กม.");
      caption("date", thaiDay(slide.localDate), theme.ink, 56);
      if (slide.paceSecondsPerKm !== null) caption("pace", `เพซ ${formatPaceTick(slide.paceSecondsPerKm)} /กม.`, theme.accent, 48);
      break;
    case "consistency":
      bigNumber("streak", String(slide.streakWeeks), "สัปดาห์");
      caption("streakNote", "วิ่งติดต่อกันอย่างน้อยสัปดาห์ละครั้ง", theme.muted, 40);
      break;
    case "runTypes": {
      const at = body.length;
      const types = slide.types;
      const total = types.reduce((sum, t) => sum + t.distanceMeters, 0);
      const share = (t: (typeof types)[number]) => total > 0 ? t.distanceMeters / total : 1 / types.length;
      const colour = (t: (typeof types)[number]) => escapeXml(runTypeTones(t.color)[theme.tone].layer);
      let markup = "";
      let x = MARGIN;
      for (const [i, type] of types.entries()) {
        const full = share(type) * inner;
        const w = Math.max(0, full - (types.length > 1 ? 4 : 0)) * grow(i, types.length);
        markup += `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="40" rx="${f(Math.min(20, kit.barRadius(w)))}" fill="${colour(type)}"${type.color === null ? ' fill-opacity=".6"' : ""}/>`;
        x += full;
      }
      const legendTop = y + 110;
      const shown = types.slice(0, MAX_LEGEND);
      for (const [i, type] of shown.entries()) {
        const cy = legendTop + i * 84;
        const label = fitText(`${type.name} · ${km(type.distanceMeters)} กม. · ${type.count} ครั้ง`, FONT_LABEL, 38, inner - 56, measure, .6);
        markup += `<circle cx="${f(MARGIN + 14)}" cy="${f(cy - 14)}" r="14" fill="${colour(type)}"${type.color === null ? ' fill-opacity=".6"' : ""}/>`
          + textElement({ x: MARGIN + 44, y: cy, text: label.text, size: label.size, fill: theme.ink, weight: 500 });
      }
      body.push(tag("runTypes", markup));
      reveal(at);
      y = legendTop + shown.length * 84 + 30;
      break;
    }
    case "shoe": {
      const at = body.length;
      const side = Math.min(inner, compact ? 420 : 560);
      const x = MARGIN + (inner - side) / 2;
      body.push(tag("shoeArt", (kit.cell?.(theme, x, y, side, side) ?? "") + shoeArt({ shoeId: slide.shoeId, photoHref: ctx.shoePhotoHref ?? null, theme, x, y, side })));
      reveal(at);
      y += side + (compact ? 36 : 60);
      const name = fitText(slide.displayName, FONT_NUMBER, 76, inner, measure, .5);
      const nameAt = body.length;
      body.push(tag("shoeName", textElement({ x: MARGIN, y: y + 62, text: name.text, size: name.size, fill: theme.ink, weight: 700, italic: true })));
      reveal(nameAt);
      y += 62 + (compact ? 28 : 44);
      bigNumber("shoeDistance", km(slide.distanceMeters), "กม.", kit.bigSize * .7);
      caption("shoeNote", `วิ่งด้วยรองเท้าคู่นี้มากที่สุดในปี ${year}`, theme.muted, 40);
      break;
    }
    case "routes": {
      const at = body.length;
      const block = routesMarkup({ routes: slide.separateRoutes, overlay: slide.overlay, layout: options.routeLayout, maps: ctx.maps ?? { separate: new Map(), overlay: null }, theme, kit, x: MARGIN, y, inner, maxHeight: H - band - y - 50, grow });
      if (block.height > 0) {
        body.push(tag("routes", block.markup + attribution(theme, W - MARGIN, y + block.height)));
        reveal(at);
        y += block.height + 50;
      }
      break;
    }
    case "summary":
      bigNumber("distance", km(slide.distanceMeters), "กม.", kit.bigSize * .8);
      statGrid(statsOf(slide));
      if (slide.bestMonth !== null) caption("bestMonthName", `เดือน${THAI_MONTHS[slide.bestMonth]}ไกลที่สุด`, theme.muted, 36);
      caption("streak", `ต่อเนื่องสูงสุด ${slide.streakWeeks} สัปดาห์`, theme.muted, 36);
      break;
  }

  const natural = y - TOP;
  const fit = Math.min(1, (H - band - TOP) / natural);
  const fitted = fit < 1
    ? `<g data-wrap-content="" data-fit="${fit.toFixed(4)}" transform="translate(${f(W / 2 * (1 - fit))} ${f(TOP * (1 - fit))}) scale(${fit.toFixed(4)})">${body.join("")}</g>`
    : `<g data-wrap-content="" data-fit="1">${body.join("")}</g>`;

  let brand = "";
  if (options.brand) {
    const text = fitText(BRAND_MARK, FONT_LABEL, 28, inner, measure, .7);
    brand = enter(progress, order, tag("brand", textElement({ x: W / 2, y: H - 76, text: text.text, size: text.size, fill: theme.muted, weight: 500, anchor: "middle" })));
  }

  const shadow = options.background === "photo"
    ? '<filter id="wrap-text-shadow" x="-10%" y="-10%" width="120%" height="120%"><feDropShadow dx="0" dy="3" stdDeviation="8" flood-color="#000" flood-opacity=".55"/></filter>'
    : "";
  const foreground = fitted + brand;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" data-wrap-slide="${slide.id}"><defs><style>${ctx.fontFaceCss ?? ""}</style>${shadow}</defs>`
    + kit.backdrop(theme, W, H, bare)
    + (shadow ? `<g filter="url(#wrap-text-shadow)">${foreground}</g>` : foreground)
    + "</svg>";
}
