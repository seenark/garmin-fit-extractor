import { textElement } from "../../share-card/draw";
import { fitNumber, fitText } from "../../share-card/text";
import { fade } from "../../share-card/video";
import type { ColorTheme } from "../../share-card/themes";
import { shoeArt } from "../../shoe-card/render";
import { thaiDay } from "../../summary-card/model";
import { yearFacts } from "../model";
import type { RenderCtx, WrapCardDef, WrapFrame, WrapInput } from "./contract";
import { clamp01, createLayout, f, FONT_LABEL, FONT_NUMBER, km, tag } from "./layout";

/** A Shoe of the year; `distanceMeters` sums its Shoe Usages in the year's runs (a whole-activity usage counts the run's distance). */
export interface WrappedShoe {
  rank: number; shoeId: string; displayName: string; photoUrl: string | null;
  distanceMeters: number; runCount: number;
  /** YYYY-MM-DD of the earliest run of the year with this Shoe. */
  firstRunDate: string;
}
/** Ranked best first: `shoes[0]` is #1. */
export interface ShoesData { shoes: WrappedShoe[] }

export const SHOES_COUNT = 3;
/** Pack, then per card its front and its back: `1 + 2 * SHOES_COUNT`. */
export const SHOES_MAX_STEPS = 1 + 2 * SHOES_COUNT;

/** What a step of a pack of `count` Shoes shows. Step 0 is the sealed pack; the cards come out last (#`count`) to first. */
export type ShoesStage = { kind: "pack" } | { kind: "front" | "back"; rank: number };
export function stageOf(count: number, step: number): ShoesStage {
  if (step <= 0) return { kind: "pack" };
  const i = Math.min(count - 1, Math.floor((step - 1) / 2));
  return { kind: (step - 1) % 2 === 0 ? "front" : "back", rank: count - i };
}

/** The year's Shoes by summed Shoe Usage distance (retired ones included), longest first, ties by id. Usages of Shoes missing from `input.shoes` are dropped. */
export function topShoesOf(input: WrapInput): WrappedShoe[] {
  const totals = new Map<string, { meters: number; runs: number; first: string }>();
  for (const row of yearFacts(input).rows) {
    const seen = new Set<string>();
    for (const usage of row.shoes) {
      const meters = usage.distanceMeters ?? row.distanceMeters ?? 0;
      if (meters <= 0) continue;
      const total = totals.get(usage.id) ?? { meters: 0, runs: 0, first: row.localDate };
      total.meters += meters;
      if (!seen.has(usage.id)) { total.runs += 1; seen.add(usage.id); }
      if (row.localDate < total.first) total.first = row.localDate;
      totals.set(usage.id, total);
    }
  }
  const ranked: Omit<WrappedShoe, "rank">[] = [];
  for (const shoe of input.shoes ?? []) {
    const total = totals.get(shoe.id);
    if (total) ranked.push({ shoeId: shoe.id, displayName: shoe.displayName, photoUrl: shoe.photoUrl, distanceMeters: total.meters, runCount: total.runs, firstRunDate: total.first });
  }
  ranked.sort((a, b) => b.distanceMeters - a.distanceMeters || (a.shoeId < b.shoeId ? -1 : 1));
  return ranked.slice(0, SHOES_COUNT).map((shoe, i) => ({ rank: i + 1, ...shoe }));
}

const CARD_W = 720, CARD_H = 1000, STAGE_H = 1380;
const ease = (t: number) => t * t * (3 - 2 * t);
const slice = (p: number, from: number, to: number) => ease(clamp01((p - from) / (to - from)));

const HOLO_STOPS = ["#ff6ec7", "#ffd86e", "#6effb1", "#6ec8ff", "#b66eff", "#ff6ec7"];
const holo = (id: string) => `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">${HOLO_STOPS.map((c, i) => `<stop offset="${(i / (HOLO_STOPS.length - 1)).toFixed(2)}" stop-color="${c}"/>`).join("")}</linearGradient>`;

interface Frame { cx: number; top: number; ctx: RenderCtx; theme: ColorTheme; inner: number }

/** The sealed pack; `rip` 0..1 tears the top flap off and drops the body. */
function pack({ cx, top, ctx, theme }: Frame, rip: number): string {
  const x = cx - CARD_W / 2, flap = 150;
  const title = fitText(`SHOES ${ctx.year}`, FONT_NUMBER, 96, CARD_W - 80, ctx.measure, .5);
  const hint = fitText("แตะเพื่อฉีกซอง", FONT_LABEL, 44, CARD_W - 80, ctx.measure, .5);
  const body = `<rect x="${f(x)}" y="${f(top + flap)}" width="${CARD_W}" height="${CARD_H - flap}" rx="40" fill="url(#wrap-shoes-holo)"/>`
    + `<rect x="${f(x)}" y="${f(top + flap)}" width="${CARD_W}" height="${CARD_H - flap}" rx="40" fill="${theme.background}" fill-opacity=".18"/>`
    + `<path d="M${f(x + 60)} ${f(top + 560)}h${CARD_W - 120}" stroke="${theme.ink}" stroke-opacity=".35" stroke-width="4" stroke-dasharray="4 18" stroke-linecap="round"/>`
    + textElement({ x: cx, y: top + 460, text: title.text, size: title.size, fill: theme.ink, weight: 700, italic: true, anchor: "middle" })
    + textElement({ x: cx, y: top + 800, text: hint.text, size: hint.size, fill: theme.ink, weight: 500, anchor: "middle" });
  const flapShape = `<path d="M${f(x)} ${f(top + flap)}V${f(top + 40)}a40 40 0 0 1 40 -40h${CARD_W - 80}a40 40 0 0 1 40 40V${f(top + flap)}l-${CARD_W / 8} 22l-${CARD_W / 8} -22l-${CARD_W / 8} 22l-${CARD_W / 8} -22l-${CARD_W / 8} 22l-${CARD_W / 8} -22l-${CARD_W / 8} 22l-${CARD_W / 8} -22Z" fill="url(#wrap-shoes-holo)"/>`;
  const lift = slice(rip, 0, .4), drop = slice(rip, .25, .6);
  const flapMarkup = fade(1 - lift, `<g transform="translate(${f(lift * 70)} ${f(-lift * 160)}) rotate(${f(lift * 18)} ${f(x + CARD_W)} ${f(top + flap)})">${flapShape}</g>`);
  const bodyMarkup = fade(1 - drop, `<g transform="translate(0 ${f(drop * 120)})">${body}</g>`);
  return rip >= 1 ? "" : tag("shoesPack", flapMarkup + bodyMarkup);
}

/** One face of a Shoe card, drawn around (`cx`, card centre), squeezed horizontally by `sx`. */
function face(shoe: WrappedShoe, side: "front" | "back", { cx, top, ctx, theme, inner }: Frame, sx: number, dy: number, opacity: number): string {
  const cy = top + CARD_H / 2;
  const x = cx - CARD_W / 2;
  const { measure } = ctx;
  const badge = `#${shoe.rank}`;
  let markup = `<rect x="${f(x)}" y="${f(top)}" width="${CARD_W}" height="${CARD_H}" rx="48" fill="${theme.background}"/>`
    + `<rect x="${f(x)}" y="${f(top)}" width="${CARD_W}" height="${CARD_H}" rx="48" fill="${theme.ink}" fill-opacity=".07"/>`
    + `<rect x="${f(x)}" y="${f(top)}" width="${CARD_W}" height="${CARD_H}" rx="48" fill="none" stroke="url(#wrap-shoes-holo)" stroke-width="8"/>`
    + textElement({ x: x + 44, y: top + 96, text: badge, size: 80, fill: theme.accent, weight: 700, italic: true });
  const name = fitText(shoe.displayName, FONT_NUMBER, 60, CARD_W - 88, measure, .5);
  if (side === "front") {
    const art = 560;
    markup += shoeArt({ shoeId: shoe.shoeId, photoHref: ctx.photoHrefs?.[shoe.photoUrl ?? ""] ?? null, theme, x: cx - art / 2, y: top + 130, side: art });
    markup += textElement({ x: cx, y: top + 130 + art + 90, text: name.text, size: name.size, fill: theme.ink, weight: 700, italic: true, anchor: "middle" });
    const value = km(shoe.distanceMeters);
    const unitW = measure("กม.", { ...FONT_LABEL, size: 44 }) + 12;
    const num = fitNumber(value, FONT_NUMBER, 120, CARD_W - 88 - unitW, measure);
    const numW = measure(num.text, { ...FONT_NUMBER, size: num.size });
    const left = cx - (numW + unitW) / 2;
    markup += textElement({ x: left, y: top + 130 + art + 230, text: num.text, size: num.size, fill: theme.ink, weight: 700, italic: true })
      + textElement({ x: left + numW + 12, y: top + 130 + art + 230, text: "กม.", size: 44, fill: theme.muted, weight: 500 });
  } else {
    markup += textElement({ x: cx, y: top + 200, text: name.text, size: name.size, fill: theme.ink, weight: 700, italic: true, anchor: "middle" });
    const rows: [string, string, string][] = [
      ["ระยะในปี", km(shoe.distanceMeters), "กม."],
      ["จำนวนรัน", String(shoe.runCount), "รัน"],
      ["รันแรกของปี", thaiDay(shoe.firstRunDate), ""],
    ];
    for (const [i, [label, value, unit]] of rows.entries()) {
      const y = top + 330 + i * 210;
      const unitW = unit ? measure(unit, { ...FONT_LABEL, size: 40 }) + 12 : 0;
      const num = fitNumber(value, FONT_NUMBER, 96, CARD_W - 88 - unitW, measure);
      markup += textElement({ x: x + 44, y, text: label, size: 38, fill: theme.muted, weight: 500 })
        + textElement({ x: x + 44, y: y + 100, text: num.text, size: num.size, fill: theme.ink, weight: 700, italic: true });
      if (unit) markup += textElement({ x: x + 44 + measure(num.text, { ...FONT_NUMBER, size: num.size }) + 12, y: y + 100, text: unit, size: 40, fill: theme.accent, weight: 500 });
    }
  }
  const squeezed = `<g transform="translate(0 ${f(dy)}) translate(${f(cx)} ${f(cy)}) scale(${f(Math.max(sx, .02))} 1) translate(${f(-cx)} ${f(-cy)})">${markup}</g>`;
  return opacity > 0 ? tag(`shoe${shoe.rank}-${side}`, fade(opacity, squeezed)) : "";
}

function pips(count: number, shown: number, { cx, top, theme }: Frame): string {
  const y = top + CARD_H + 90, gap = 150;
  let markup = "";
  for (let rank = count; rank >= 1; rank--) {
    const x = cx + (count - rank - (count - 1) / 2) * gap;
    const done = count - rank < shown;
    markup += textElement({ x, y, text: `#${rank}`, size: 48, fill: done ? theme.accent : theme.muted, weight: 700, italic: true, anchor: "middle" });
  }
  return tag("shoesPips", markup);
}

function stageMarkup(data: ShoesData, { progress, step }: WrapFrame, frame: Frame): string {
  const count = data.shoes.length;
  const p = progress;
  const stage = stageOf(count, step);
  const byRank = (rank: number) => data.shoes[rank - 1]!;
  if (stage.kind === "pack") {
    const enterK = slice(p, 0, .6);
    return fade(enterK, `<g transform="translate(${f(frame.cx)} ${f(frame.top + CARD_H / 2)}) scale(${f(.9 + .1 * enterK)}) translate(${f(-frame.cx)} ${f(-frame.top - CARD_H / 2)})">${pack(frame, 0)}</g>`);
  }
  const shown = Math.ceil(step / 2);
  const index = count - stage.rank;
  if (stage.kind === "front") {
    if (index === 0) {
      // Step 1: the pack rips and the lowest card rises out of it.
      const rise = slice(p, .45, 1);
      return pack(frame, p) + face(byRank(stage.rank), "front", frame, 1, (1 - rise) * 120, rise) + fade(slice(p, .6, 1), pips(count, shown, frame));
    }
    // The previous card (its back) leaves to the left, the next one rises.
    const leave = slice(p, 0, .4), rise = slice(p, .35, 1);
    const previous = byRank(stage.rank + 1);
    return face(previous, "back", { ...frame, cx: frame.cx - leave * 400 }, 1, 0, 1 - leave)
      + face(byRank(stage.rank), "front", frame, 1, (1 - rise) * 120, rise) + pips(count, shown, frame);
  }
  // The flip: front squeezes to a line, then the back opens.
  const sx = p < .5 ? 1 - slice(p, 0, .5) : slice(p, .5, 1);
  return face(byRank(stage.rank), p < .5 ? "front" : "back", frame, sx, 0, 1) + pips(count, shown, frame);
}

export const shoes: WrapCardDef<"shoes", ShoesData> = {
  id: "shoes", title: "รองเท้าแห่งปี", steps: SHOES_MAX_STEPS,
  stepsOf: (data) => 1 + 2 * data.shoes.length,
  build(input) {
    const ranked = topShoesOf(input);
    return ranked.length > 0 ? { shoes: ranked } : null;
  },
  photoUrls: (data) => data.shoes.flatMap((shoe) => shoe.photoUrl ? [shoe.photoUrl] : []),
  render(data, frame, ctx) {
    // The header is drawn once at full progress so it does not re-enter on every step; the stage animates itself.
    const lay = createLayout(ctx, { progress: 1, step: frame.step }, this.title);
    const stageH = Math.min(STAGE_H, lay.H - lay.band - lay.y);
    const top = lay.y + Math.max(0, (stageH - CARD_H - 140) / 2);
    const place: Frame = { cx: lay.W / 2, top, ctx, theme: lay.theme, inner: lay.inner };
    lay.add(`<defs>${holo("wrap-shoes-holo")}</defs>` + tag("shoesStage", stageMarkup(data, frame, place)));
    lay.y += stageH;
    return lay.finish();
  },
};
