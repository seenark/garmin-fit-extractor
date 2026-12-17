import { textElement } from "../../share-card/draw";
import { fitText } from "../../share-card/text";
import { inYear, yearFacts } from "../model";
import type { WrapCardDef, WrapInput } from "./contract";
import { createLayout, f, FONT_LABEL, FONT_NUMBER, km, MARGIN, tag } from "./layout";

export const MAX_EARLIER_YEARS = 4;

export interface TimeMachineYear { year: number; distanceMeters: number; runCount: number; current: boolean }
/** Oldest year first, this year last. */
export interface TimeMachineData { years: TimeMachineYear[] }

/** The wrap year against up to four earlier years that hold runs, nearest first. */
export function earlierYears(input: WrapInput): TimeMachineYear[] {
  return input.previousYears
    .filter((entry) => entry.year < input.year)
    .map((entry) => ({ entry, rows: inYear(entry.rows, entry.year) }))
    .filter(({ rows }) => rows.length > 0)
    .sort((a, b) => b.entry.year - a.entry.year)
    .slice(0, MAX_EARLIER_YEARS)
    .map(({ entry, rows }) => ({ year: entry.year, distanceMeters: rows.reduce((sum, row) => sum + (row.distanceMeters ?? 0), 0), runCount: rows.length, current: false }));
}

export const timeMachine: WrapCardDef<"timeMachine", TimeMachineData> = {
  id: "timeMachine", title: "ไทม์แมชชีน", steps: 0,
  build(input) {
    const earlier = earlierYears(input);
    if (earlier.length === 0) return null;
    const { totals } = yearFacts(input);
    const now: TimeMachineYear = { year: input.year, distanceMeters: totals.distanceMeters, runCount: totals.runCount, current: true };
    return { years: [...earlier.reverse(), now] };
  },
  render(data, frame, ctx) {
    const lay = createLayout(ctx, frame, this.title);
    const { measure } = ctx;
    const max = Math.max(...data.years.map((entry) => entry.distanceMeters), 1);
    const labelW = 150;
    const barX = MARGIN + labelW;
    const barW = lay.inner - labelW;
    const rowH = 190;
    data.years.forEach((entry, i) => {
      const top = lay.y + i * rowH;
      const color = entry.current ? lay.theme.accent : lay.theme.muted;
      const width = Math.max(entry.distanceMeters > 0 ? 8 : 0, barW * (entry.distanceMeters / max) * lay.grow(i, data.years.length));
      const value = fitText(`${km(entry.distanceMeters)} กม.`, FONT_NUMBER, 52, barW, measure, .6);
      const sub = fitText(`${entry.runCount} ครั้ง`, FONT_LABEL, 32, barW, measure, .6);
      lay.add(tag(`year-${entry.year}`,
        textElement({ x: MARGIN, y: top + 62, text: String(entry.year), size: 44, fill: entry.current ? lay.theme.ink : lay.theme.muted, weight: entry.current ? 700 : 500, italic: entry.current })
        + `<rect data-wrap-bar="${entry.year}" x="${barX}" y="${top + 82}" width="${f(width)}" height="44" rx="22" fill="${color}" opacity="${entry.current ? 1 : .55}"/>`
        + textElement({ x: barX, y: top + 62, text: value.text, size: value.size, fill: entry.current ? lay.theme.ink : lay.theme.muted, weight: 700, italic: true })
        + textElement({ x: barX + barW, y: top + 62, text: sub.text, size: sub.size, fill: lay.theme.muted, weight: 500, anchor: "end" })));
    });
    lay.y += data.years.length * rowH + 20;
    return lay.finish();
  },
};
