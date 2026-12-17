// Shared layout kit for Year Wrap cards: header, big number, caption and stat grid, stacked top to bottom with the entrance animation, then fit-scaled into the frame.
import { textElement } from "../../share-card/draw";
import { formatNumber, formatPaceTick } from "../../formatters";
import { formatShareTimer } from "../../share-card/metrics";
import { COLOR_THEMES, type ColorTheme } from "../../share-card/themes";
import { fitNumber, fitText } from "../../share-card/text";
import { countFit, drawPhase, enter } from "../../share-card/video";
import { SUMMARY_STYLES, type SummaryStyleKit } from "../../summary-card/styles";
import type { WrapTotals } from "../model";
import { STORY_SIZE, type RenderCtx, type WrapFrame } from "./contract";

export const THAI_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

export const MARGIN = 80;
export const TOP = 96;
export const FONT_NUMBER = { weight: 700, italic: true } as const;
export const FONT_LABEL = { weight: 500, italic: false } as const;

export const f = (value: number) => Math.round(value * 10) / 10;
export const clamp01 = (value: number) => value > 0 ? Math.min(1, value) : 0;
export const km = (meters: number) => formatNumber(Math.round(meters / 100) / 10);
export const tag = (name: string, body: string) => `<g data-wrap="${name}">${body}</g>`;

export interface Stat { key: string; label: string; value: string; unit: string; counts: boolean }

export function statsOf(totals: WrapTotals, withPace: boolean): Stat[] {
  const stats: Stat[] = [
    { key: "count", label: "ครั้ง", value: String(totals.runCount), unit: "", counts: true },
    { key: "time", label: "เวลารวม", value: formatShareTimer(totals.timerSeconds), unit: "", counts: true },
  ];
  if (totals.elevationGainMeters !== null) stats.push({ key: "elevation", label: "ความสูงสะสม", value: formatNumber(Math.round(totals.elevationGainMeters)), unit: "ม.", counts: true });
  stats.push({ key: "days", label: "วันที่วิ่ง", value: String(totals.daysRun), unit: "วัน", counts: true });
  if (withPace && totals.paceSecondsPerKm !== null) stats.push({ key: "pace", label: "เพซเฉลี่ย", value: formatPaceTick(totals.paceSecondsPerKm), unit: "/กม.", counts: false });
  return stats;
}

export interface Layout {
  readonly W: number; readonly H: number; readonly inner: number;
  readonly theme: ColorTheme; readonly kit: SummaryStyleKit;
  /** Height the Brand Mark band takes at the bottom. */
  readonly band: number;
  /** Next free y. Cards that draw their own block read it, then advance it. */
  y: number;
  /** 0..1 growth of item `i` of `n` while the card draws in. */
  grow(i: number, n: number): number;
  /** Adds a block with the entrance animation. */
  add(markup: string): void;
  bigNumber(name: string, final: string, unit: string, size?: number): void;
  caption(name: string, text: string, fill?: string, size?: number): void;
  statGrid(stats: readonly Stat[]): void;
  /** The fit-scaled content group. */
  finish(): string;
}

/** Starts a card: the header (`YEAR IN RUNNING` and the card title) is already placed. */
export function createLayout(ctx: RenderCtx, frame: WrapFrame, title: string): Layout {
  const { measure, year, upToToday, options } = ctx;
  const { width: W, height: H } = STORY_SIZE;
  const theme = COLOR_THEMES[options.themeId];
  const kit = SUMMARY_STYLES[options.style];
  const { progress } = frame;
  const q = drawPhase(progress);
  const countK = clamp01(q * 1.25);
  const inner = W - 2 * MARGIN;
  const body: string[] = [];
  let order = 0;
  const add = (markup: string) => { body.push(enter(progress, order++, markup)); };

  const head = fitText(`${year} IN RUNNING`, FONT_NUMBER, 34, inner, measure, .6);
  const heading = fitText(title + (upToToday ? " · ถึงวันนี้" : ""), FONT_LABEL, 42, inner, measure, .6);
  add(tag("header",
    textElement({ x: MARGIN, y: TOP + 34, text: head.text, size: head.size, fill: theme.accent, weight: 700, italic: true })
    + textElement({ x: MARGIN, y: TOP + 92, text: heading.text, size: heading.size, fill: theme.muted, weight: 500 })));

  const layout: Layout = {
    W, H, inner, theme, kit,
    band: options.brand ? 140 : 80,
    y: TOP + 92 + 84,
    grow: (i, n) => clamp01(q * 1.6 - (i / Math.max(n, 1)) * .6),
    add,
    bigNumber(name, final, unit, size = kit.bigSize) {
      const unitW = measure(unit, { ...FONT_LABEL, size: 56 });
      const fitted = fitNumber(final, FONT_NUMBER, size, inner - unitW - 24, measure);
      const counted = countFit(final, countK, FONT_NUMBER, fitted.size, measure);
      const base = layout.y + size * .78;
      add(tag(name,
        textElement({ x: MARGIN - 6, y: base, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true })
        + textElement({ x: W - MARGIN, y: base, text: unit, size: 56, fill: theme.muted, weight: 500, anchor: "end" })));
      layout.y = base + 70;
    },
    caption(name, text, fill = theme.muted, size = 42) {
      const fitted = fitText(text, FONT_LABEL, size, inner, measure, .6);
      add(tag(name, textElement({ x: MARGIN, y: layout.y + size, text: fitted.text, size: fitted.size, fill, weight: 500 })));
      layout.y += size + 50;
    },
    statGrid(stats) {
      const cols = 2;
      const cw = inner / cols;
      for (const [i, stat] of stats.entries()) {
        const cx = MARGIN + (i % cols) * cw;
        const cy = layout.y + Math.floor(i / cols) * 150;
        const unitW = stat.unit ? measure(stat.unit, { ...FONT_LABEL, size: 34 }) + 10 : 0;
        const fitted = fitNumber(stat.value, FONT_NUMBER, 72, cw - 24 - unitW, measure);
        const counted = stat.counts ? countFit(stat.value, countK, FONT_NUMBER, fitted.size, measure) : fitted;
        const label = fitText(stat.label, FONT_LABEL, 32, cw - 24, measure, .6);
        let markup = textElement({ x: cx, y: cy + 40, text: label.text, size: label.size, fill: theme.muted, weight: 500 })
          + textElement({ x: cx, y: cy + 116, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true });
        if (stat.unit) markup += textElement({ x: cx + measure(stat.value, { ...FONT_NUMBER, size: fitted.size }) + 10, y: cy + 116, text: stat.unit, size: 34, fill: theme.accent, weight: 500 });
        add(tag(stat.key, markup));
      }
      layout.y += Math.ceil(stats.length / cols) * 150 + 40;
    },
    finish() {
      const fit = Math.min(1, (H - layout.band - TOP) / (layout.y - TOP));
      return fit < 1
        ? `<g data-wrap-content="" data-fit="${fit.toFixed(4)}" transform="translate(${f(W / 2 * (1 - fit))} ${f(TOP * (1 - fit))}) scale(${fit.toFixed(4)})">${body.join("")}</g>`
        : `<g data-wrap-content="" data-fit="1">${body.join("")}</g>`;
    },
  };
  return layout;
}
