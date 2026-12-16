// Pure Year Wrap model: one calendar year of Summary rows -> the ordered, visible slides with their numbers. No React, no I/O.
import { addDays, weekStart } from "../calendar-model";
import { buildSummaryModel, type SummaryModel } from "../summary-card/model";
import type { ShareSize } from "../share-card/options";
import type { SummaryRow } from "../summary-card/summary-api";

/** Slide order of the finished wrap. */
export const SLIDE_IDS = ["cover", "totals", "monthly", "longest", "consistency", "runTypes", "shoe", "routes", "summary"] as const;
export type SlideId = (typeof SLIDE_IDS)[number];
/** The cover opens the set and the summary closes it; neither can be hidden. */
export const FIXED_SLIDES: readonly SlideId[] = ["cover", "summary"];
export const HIDEABLE_SLIDES: readonly SlideId[] = SLIDE_IDS.filter((id) => !FIXED_SLIDES.includes(id));

export interface WrapTotals {
  runCount: number; distanceMeters: number; timerSeconds: number;
  elevationGainMeters: number | null; daysRun: number;
  paceSecondsPerKm: number | null;
}
/** What the shoe slide needs of a Shoe from the shoe list (Retired Shoes included). */
export interface WrapShoe { id: string; displayName: string; photoUrl: string | null }
export interface RunTypeShare { key: string; name: string; color: string | null; distanceMeters: number; count: number }

export interface SlideData {
  cover: { distanceMeters: number };
  totals: WrapTotals & { /** Whole-percent distance change against the previous year; null when not comparable. */ distanceChangePercent: number | null };
  monthly: { months: number[]; bestMonth: number; bestMonthMeters: number };
  longest: { distanceMeters: number; localDate: string; paceSecondsPerKm: number | null };
  consistency: { streakWeeks: number };
  runTypes: { types: RunTypeShare[] };
  /** The Shoe with the most distance of the year; `distanceMeters` is its summed Shoe Usage distance that year. */
  shoe: { shoeId: string; displayName: string; photoUrl: string | null; distanceMeters: number };
  /** Route Shapes of the year under the Summary Card's rules: the picked runs for separate cells (as many as the image size holds), all of them for the overlay. */
  routes: Pick<SummaryModel, "separateRoutes" | "overlay">;
  summary: WrapTotals & { streakWeeks: number; bestMonth: number | null };
}
export type WrapSlide = { [K in SlideId]: SlideData[K] extends never ? never : { id: K } & SlideData[K] }[SlideId];

/** The slides of one year's wrap. `upToToday` is true while the year is not over, so the totals stop at today. */
export interface YearWrap { year: number; upToToday: boolean; slides: WrapSlide[] }

export interface WrapInput {
  year: number;
  /** Rows of the wrap's year; rows outside it by local date are ignored. */
  rows: readonly SummaryRow[];
  /** Rows of the previous year; null when it was not fetched. */
  previousRows: readonly SummaryRow[] | null;
  /** The viewer's local date, YYYY-MM-DD. */
  today: string;
  /** The chosen image size; sets how many maps the routes slide holds. */
  size: ShareSize;
  show: Readonly<Partial<Record<SlideId, boolean>>>;
  /** The runner's Shoes; null when they were not fetched, which leaves the shoe slide out. */
  shoes?: readonly WrapShoe[] | null;
}

/** The previous year is compared (and fetched) only once the wrap's year is over. */
export const comparesPreviousYear = (year: number, today: string) => year < Number(today.slice(0, 4));

/**
 * Home shortcut window: 1 December to 31 January. In December it points at the current year, in January at the one just ended.
 * `today` is the viewer's local date, YYYY-MM-DD.
 */
export function wrapShortcutYear(today: string): number | null {
  const year = Number(today.slice(0, 4));
  const month = today.slice(5, 7);
  return month === "12" ? year : month === "01" ? year - 1 : null;
}

const inYear = (rows: readonly SummaryRow[], year: number) => rows.filter((row) => row.localDate.startsWith(`${year}-`));

/** Run count, distance, time, pace and elevation come from the Summary Card model, so the two cannot drift; only days run is the wrap's own. */
function totalsFrom({ runCount, distanceMeters, timerSeconds, elevationGainMeters, paceSecondsPerKm }: SummaryModel, rows: readonly SummaryRow[]): WrapTotals {
  return { runCount, distanceMeters, timerSeconds, elevationGainMeters, paceSecondsPerKm, daysRun: new Set(rows.map((row) => row.localDate)).size };
}
const yearRange = (year: number) => ({ from: `${year}-01-01`, to: `${year}-12-31` });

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

function monthsOf(rows: readonly SummaryRow[]): number[] {
  const months = Array<number>(12).fill(0);
  for (const row of rows) months[Number(row.localDate.slice(5, 7)) - 1]! += row.distanceMeters ?? 0;
  return months;
}
const bestOf = (months: readonly number[]) => months.reduce((best, meters, i) => meters > months[best]! ? i : best, 0);

function longestOf(rows: readonly SummaryRow[]): SlideData["longest"] | null {
  let best: SummaryRow | null = null;
  for (const row of rows) {
    const meters = row.distanceMeters ?? 0;
    if (meters > 0 && (best === null || meters > best.distanceMeters! || meters === best.distanceMeters && row.localDate < best.localDate)) best = row;
  }
  if (!best || !best.distanceMeters) return null;
  const pace = best.timerTimeSeconds !== null ? best.timerTimeSeconds / (best.distanceMeters / 1000) : null;
  return { distanceMeters: best.distanceMeters, localDate: best.localDate, paceSecondsPerKm: pace };
}

function shoeOf(rows: readonly SummaryRow[], shoes: readonly WrapShoe[] | null | undefined): SlideData["shoe"] | null {
  const meters = new Map<string, number>();
  for (const row of rows) for (const usage of row.shoes) meters.set(usage.id, (meters.get(usage.id) ?? 0) + (usage.distanceMeters ?? 0));
  let best: { id: string; meters: number } | null = null;
  for (const [id, total] of meters) if (total > 0 && (best === null || total > best.meters || total === best.meters && id < best.id)) best = { id, meters: total };
  const winner = best;
  const shoe = winner && shoes?.find((candidate) => candidate.id === winner.id);
  return winner && shoe ? { shoeId: shoe.id, displayName: shoe.displayName, photoUrl: shoe.photoUrl, distanceMeters: winner.meters } : null;
}

interface Context { input: WrapInput; rows: readonly SummaryRow[]; totals: WrapTotals; summary: SummaryModel }
type Builder<K extends SlideId> = (context: Context) => SlideData[K] | null;
type Builders = { [K in SlideId]?: Builder<K> };

/** One builder per slide that has data to show. A null result skips the slide. */
const BUILDERS: Builders = {
  cover: ({ totals }) => ({ distanceMeters: totals.distanceMeters }),
  totals: ({ input, totals }) => {
    const previous = input.previousRows && comparesPreviousYear(input.year, input.today) ? inYear(input.previousRows, input.year - 1) : [];
    const before = previous.reduce((sum, row) => sum + (row.distanceMeters ?? 0), 0);
    const change = previous.length > 0 && before > 0 ? Math.round((totals.distanceMeters - before) / before * 100) : null;
    return { ...totals, distanceChangePercent: change };
  },
  monthly: ({ rows, totals }) => {
    if (totals.distanceMeters <= 0) return null;
    const months = monthsOf(rows);
    const bestMonth = bestOf(months);
    return { months, bestMonth, bestMonthMeters: months[bestMonth]! };
  },
  longest: ({ rows }) => longestOf(rows),
  consistency: ({ rows }) => ({ streakWeeks: longestWeekStreak(rows) }),
  runTypes: ({ rows, summary }) => rows.some((row) => row.runType !== null) ? { types: summary.runTypes } : null,
  shoe: ({ input, rows }) => shoeOf(rows, input.shoes),
  routes: ({ summary }) => {
    const { separateRoutes, overlay } = summary;
    return separateRoutes.length > 0 ? { separateRoutes, overlay } : null;
  },
  summary: ({ rows, totals }) => ({ ...totals, streakWeeks: longestWeekStreak(rows), bestMonth: totals.distanceMeters > 0 ? bestOf(monthsOf(rows)) : null }),
};

export function buildYearWrap(input: WrapInput): YearWrap {
  const rows = inYear(input.rows, input.year);
  const upToToday = input.year >= Number(input.today.slice(0, 4));
  const slides: WrapSlide[] = [];
  if (rows.length > 0) {
    const summary = buildSummaryModel(rows, yearRange(input.year), input.size);
    const context: Context = { input, rows, totals: totalsFrom(summary, rows), summary };
    for (const id of SLIDE_IDS) {
      // A slide the runner never chose follows its default, so the routes slide stays out until it is turned on.
      if ((input.show[id] ?? DEFAULT_SLIDE_SHOWN[id]) === false && HIDEABLE_SLIDES.includes(id)) continue;
      const data = (BUILDERS[id] as Builder<typeof id> | undefined)?.(context);
      if (data) slides.push({ id, ...data } as WrapSlide);
    }
  }
  return { year: input.year, upToToday, slides };
}

/** Whether a slide is on unless the runner turned it off. The routes slide exposes the home area, so it starts off. */
export const DEFAULT_SLIDE_SHOWN: Readonly<Record<SlideId, boolean>> = Object.freeze({
  cover: true, totals: true, monthly: true, longest: true, consistency: true, runTypes: true, shoe: true, routes: false, summary: true,
});
