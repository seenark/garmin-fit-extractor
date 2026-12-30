import { textElement } from "../../share-card/draw";
import { formatPaceTick } from "../../formatters";
import { formatShareTimer } from "../../share-card/metrics";
import { shorthand } from "../../share-card/styles/medal";
import { fitText } from "../../share-card/text";
import { fade } from "../../share-card/video";
import { thaiDay } from "../../summary-card/model";
import type { SummaryRow } from "../../summary-card/summary-api";
import { isRaceRunType } from "../../emblem";
import { yearFacts } from "../model";
import type { WrapCardDef } from "./contract";
import { clamp01, createLayout, f, FONT_LABEL, FONT_NUMBER, MARGIN, tag } from "./layout";

export interface RaceMedal {
  id: string;
  localDate: string;
  distanceMeters: number | null;
  /** 5K, 10K, HALF, FULL, or the medal Share Style's other labels (e.g. 7K, RUN). */
  distanceClass: string;
  timerSeconds: number | null;
  paceSecondsPerKm: number | null;
  /** Route Shape outline in the unit square; null when the run has none. */
  points: [number, number][] | null;
  /** Fastest pace of its class across the loaded years, with an earlier race in that class. */
  pb: boolean;
}
/** `medals` are the wall in date order; `best` is one of them (the climax). */
export interface RacesData { medals: RaceMedal[]; best: RaceMedal; raceCount: number }

/** Most medals on the wall. With more races the best race is kept, then the earliest others fill the rest, shown in date order. */
export const MAX_MEDALS = 6;

const paceOf = (row: SummaryRow): number | null =>
  row.timerTimeSeconds !== null && (row.distanceMeters ?? 0) > 0 ? row.timerTimeSeconds / (row.distanceMeters! / 1000) : null;
/** A linked Race is classed by the organiser's distance, so a half the watch recorded as 21.34 km stays a half. */
const classOf = (row: SummaryRow) => {
  const meters = row.raceEvent?.distanceMeters ?? row.distanceMeters;
  return shorthand(meters !== null ? { value: String(meters / 1000), unit: "km" } : undefined);
};
const isRace = (row: SummaryRow) => row.runType !== null && isRaceRunType(row.runType.name);

/** Nominal distance of a class label (FULL, HALF, nK); other labels fall back to the run's own distance. */
function classDistance(m: RaceMedal): number {
  if (m.distanceClass === "FULL") return 42195;
  if (m.distanceClass === "HALF") return 21097.5;
  const km = /^(\d+(?:\.\d+)?)K$/.exec(m.distanceClass);
  return km ? Number(km[1]) * 1000 : m.distanceMeters ?? 0;
}

/** Better race: longer class distance, then better pace, then earlier date. */
function better(a: RaceMedal, b: RaceMedal): number {
  return classDistance(b) - classDistance(a)
    || (a.paceSecondsPerKm ?? Infinity) - (b.paceSecondsPerKm ?? Infinity) || (a.localDate < b.localDate ? -1 : a.localDate > b.localDate ? 1 : 0);
}

export function racesOf(yearRows: readonly SummaryRow[], previousRows: readonly SummaryRow[]): RacesData | null {
  const mine = yearRows.filter(isRace);
  if (mine.length === 0) return null;
  const before = previousRows.filter(isRace);
  const all = [...mine, ...before];
  const medals: RaceMedal[] = mine.map((row) => {
    const distanceClass = classOf(row);
    const pace = paceOf(row);
    const sameClass = all.filter((other) => classOf(other) === distanceClass);
    const earlier = sameClass.some((other) => other.localDate < row.localDate);
    const fastest = Math.min(...sameClass.map((other) => paceOf(other) ?? Infinity));
    return {
      id: row.id, localDate: row.localDate, distanceMeters: row.distanceMeters, distanceClass,
      timerSeconds: row.timerTimeSeconds, paceSecondsPerKm: pace,
      points: row.routeShape && row.routeShape.points.length >= 2 ? row.routeShape.points : null,
      pb: earlier && pace !== null && pace <= fastest,
    };
  });
  const best = [...medals].sort(better)[0]!;
  const byDate = (a: RaceMedal, b: RaceMedal) => a.localDate < b.localDate ? -1 : a.localDate > b.localDate ? 1 : 0;
  const rest = medals.filter((m) => m !== best).sort(byDate).slice(0, MAX_MEDALS - 1);
  return { medals: [best, ...rest].sort(byDate), best, raceCount: medals.length };
}

const COLS = 2, GAP = 40, CELL_H = 430;

function medal(m: RaceMedal, cx: number, top: number, size: number, theme: { accent: string; ink: string; muted: string; accent2: string }, measure: Parameters<typeof fitText>[4], big: boolean): string {
  const r = size * .5;
  const cy = top + r;
  let out = `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="${theme.accent2}" fill-opacity=".35" stroke="${theme.accent}" stroke-width="${big ? 10 : 7}"/>`
    + `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r - (big ? 22 : 15))}" fill="none" stroke="${theme.accent}" stroke-opacity=".5" stroke-width="2"/>`;
  if (m.points) {
    const box = r * 1.05, ox = cx - box / 2, oy = cy - box / 2 + r * .12;
    const d = m.points.map(([x, y], i) => `${i ? "L" : "M"}${f(ox + x * box)} ${f(oy + y * box)}`).join("");
    out += `<path d="${d}" fill="none" stroke="${theme.ink}" stroke-opacity=".85" stroke-width="${big ? 7 : 4}" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  const label = fitText(m.distanceClass, FONT_NUMBER, size * (big ? .2 : .19), r * 1.1, measure, .5);
  out += textElement({ x: cx, y: cy - r * .62, text: label.text, size: label.size, fill: theme.accent, weight: 700, italic: true, anchor: "middle" });
  if (m.pb) {
    const w = size * .3, h = size * .16;
    out += `<g data-race-pb=""><rect x="${f(cx + r * .45)}" y="${f(top - h * .1)}" width="${f(w)}" height="${f(h)}" rx="${f(h / 2)}" fill="${theme.accent}"/>`
      + textElement({ x: cx + r * .45 + w / 2, y: top - h * .1 + h * .72, text: "PB", size: h * .62, fill: theme.ink === theme.accent ? "#000" : "#fff", weight: 700, italic: true, anchor: "middle" }) + "</g>";
  }
  const lineSize = big ? 56 : 36;
  const y0 = top + size + (big ? 76 : 50);
  const time = fitText(formatShareTimer(m.timerSeconds), FONT_NUMBER, big ? 96 : 56, size * 1.2, measure, .5);
  out += textElement({ x: cx, y: y0, text: time.text, size: time.size, fill: theme.ink, weight: 700, italic: true, anchor: "middle" });
  const pace = m.paceSecondsPerKm !== null ? `เพซ ${formatPaceTick(m.paceSecondsPerKm)} /กม.` : "";
  for (const [i, text] of [thaiDay(m.localDate), pace].filter(Boolean).entries()) {
    const line = fitText(text, FONT_LABEL, lineSize, size * 1.2, measure, .6);
    out += textElement({ x: cx, y: y0 + (i + 1) * (lineSize + 14) + (big ? 14 : 0), text: line.text, size: line.size, fill: theme.muted, weight: 500, anchor: "middle" });
  }
  return out;
}

export const races: WrapCardDef<"races", RacesData> = {
  id: "races", title: "กำแพงเหรียญ", steps: MAX_MEDALS + 1,
  /** Step 0 is the empty wall, one step per medal, the last shows the best race. */
  stepsOf: (data) => data.medals.length + 1,
  build(input) {
    const facts = yearFacts(input);
    return racesOf(facts.rows, input.previousYears.flatMap((p) => p.rows));
  },
  render(data, frame, ctx) {
    // Chrome is laid out at full progress after step 0 so it does not re-enter on every step; only the newest medal animates.
    const lay = createLayout(ctx, frame.step > 0 ? { ...frame, progress: 1 } : frame, this.title);
    const { theme, inner } = lay;
    const { measure } = ctx;
    const step = frame.step, n = data.medals.length;
    const climax = step > n;
    if (!climax) {
      const caption = step === 0 ? `${data.raceCount} สนามที่ลงแข่ง · แตะเพื่อเปิดเหรียญ` : `${data.raceCount} สนามที่ลงแข่ง`;
      lay.caption("races-count", caption, theme.muted, 38);
    }
    const cell = (inner - GAP * (COLS - 1)) / COLS, size = Math.min(230, cell * .62);
    const dim = climax ? .18 : 1;
    let wall = "";
    for (const [i, m] of data.medals.entries()) {
      const revealed = step > i ? (step === i + 1 ? clamp01(frame.progress) : 1) : 0;
      if (revealed <= 0) continue;
      const cx = MARGIN + (i % COLS) * (cell + GAP) + cell / 2;
      const top = lay.y + Math.floor(i / COLS) * CELL_H;
      const pop = .85 + .15 * revealed;
      const g = `<g transform="translate(${f(cx * (1 - pop))} ${f((top + size / 2) * (1 - pop))}) scale(${pop.toFixed(3)})">${medal(m, cx, top, size, theme, measure, false)}</g>`;
      wall += tag(`medal${i + 1}`, fade(revealed * dim, g));
    }
    lay.add(`<g data-wrap="medals">${wall}</g>`);
    lay.y += Math.ceil(n / COLS) * CELL_H;
    if (climax) {
      const shown = clamp01(frame.progress);
      lay.y = 400;
      lay.add(tag("best", fade(shown, medal(data.best, lay.W / 2, 470, 520, theme, measure, true)
        + textElement({ x: lay.W / 2, y: 400, text: "เหรียญเด่นแห่งปี", size: 52, fill: theme.accent, weight: 700, italic: true, anchor: "middle" }))));
      lay.y = 1400;
    }
    return lay.finish();
  },
};
