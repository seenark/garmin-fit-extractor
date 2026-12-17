// Pure Year Wrap facts: one calendar year of Summary rows -> the numbers cards share. No React, no I/O.
import { addDays, weekStart } from "../calendar-model";
import { buildSummaryModel, type SummaryModel } from "../summary-card/model";
import type { SummaryRow } from "../summary-card/summary-api";
import type { WrapInput } from "./cards/contract";

export interface WrapTotals {
  runCount: number; distanceMeters: number; timerSeconds: number;
  elevationGainMeters: number | null; daysRun: number;
  paceSecondsPerKm: number | null;
}
/** What the shoe card needs of a Shoe from the shoe list (Retired Shoes included). */
export interface WrapShoe { id: string; displayName: string; photoUrl: string | null }

/** The previous year is compared (and fetched) only once the wrap's year is over. */
export const comparesPreviousYear = (year: number, today: string) => year < Number(today.slice(0, 4));
/** True while the year is not over, so its totals stop at today. */
export const isUpToToday = (year: number, today: string) => year >= Number(today.slice(0, 4));

/**
 * Home shortcut window: 1 December to 15 January. In December it points at the current year, in January at the one just ended.
 * `today` is the viewer's local date, YYYY-MM-DD.
 */
export function wrapShortcutYear(today: string): number | null {
  const year = Number(today.slice(0, 4));
  const month = today.slice(5, 7);
  if (month === "12") return year;
  return month === "01" && Number(today.slice(8, 10)) <= 15 ? year - 1 : null;
}

export const inYear = (rows: readonly SummaryRow[], year: number) => rows.filter((row) => row.localDate.startsWith(`${year}-`));

export interface YearFacts { rows: readonly SummaryRow[]; summary: SummaryModel; totals: WrapTotals }
const facts = new WeakMap<WrapInput, YearFacts>();

/** The year's rows and the Summary Card model over them (story size), so cards and the Summary Card cannot drift. Computed once per input. */
export function yearFacts(input: WrapInput): YearFacts {
  let found = facts.get(input);
  if (!found) {
    const rows = inYear(input.rows, input.year);
    const summary = buildSummaryModel(rows, { from: `${input.year}-01-01`, to: `${input.year}-12-31` }, "story");
    const { runCount, distanceMeters, timerSeconds, elevationGainMeters, paceSecondsPerKm } = summary;
    found = { rows, summary, totals: { runCount, distanceMeters, timerSeconds, elevationGainMeters, paceSecondsPerKm, daysRun: new Set(rows.map((row) => row.localDate)).size } };
    facts.set(input, found);
  }
  return found;
}

/** Longest run of consecutive Monday-Sunday weeks that each hold a run. Only the rows given count. */
export function longestWeekStreak(rows: readonly SummaryRow[]): number {
  const weeks = [...new Set(rows.map((row) => weekStart(row.localDate)))].sort();
  let best = 0, run = 0;
  for (const [i, week] of weeks.entries()) {
    run = i > 0 && addDays(weeks[i - 1]!, 7) === week ? run + 1 : 1;
    best = Math.max(best, run);
  }
  return best;
}

export function monthsOf(rows: readonly SummaryRow[]): number[] {
  const months = Array<number>(12).fill(0);
  for (const row of rows) months[Number(row.localDate.slice(5, 7)) - 1]! += row.distanceMeters ?? 0;
  return months;
}
export const bestOf = (months: readonly number[]) => months.reduce((best, meters, i) => meters > months[best]! ? i : best, 0);
