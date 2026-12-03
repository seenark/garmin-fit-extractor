/** Local calendar dates as YYYY-MM-DD and the rules for choosing a Garmin Backfill range. Strings compare in date order. */

/** The server accepts a range of at most this many days between `from` and `to`. */
export const MAX_SPAN_DAYS = 3660;
export const PRESET_DAYS = [7, 30, 90] as const;

export interface DateRange { from: string; to: string }
/** `start` alone is a range being picked: the first tap is in, the second is awaited. */
export interface Selection { start: string | null; end: string | null }
export const EMPTY_SELECTION: Selection = { start: null, end: null };

const pad = (n: number) => String(n).padStart(2, "0");
export const formatLocalDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayLocal = (now = new Date()) => formatLocalDate(now);
/** A local Date at noon, clear of every daylight-saving edge. */
export function parseLocalDate(day: string): Date {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 12);
}
export function addDays(day: string, n: number): string {
  const d = parseLocalDate(day);
  d.setDate(d.getDate() + n);
  return formatLocalDate(d);
}
/** Whole days from `a` to `b`; negative when `b` is earlier. */
export const daysBetween = (a: string, b: string) => Math.round((parseLocalDate(b).getTime() - parseLocalDate(a).getTime()) / 86_400_000);

export const isFuture = (day: string, today: string) => day > today;
/** Earlier day first, whichever order the taps came in. */
export const normalizeRange = (a: string, b: string): DateRange => (a <= b ? { from: a, to: b } : { from: b, to: a });
export const isTooLong = ({ from, to }: DateRange) => daysBetween(from, to) > MAX_SPAN_DAYS;

/** The preset covers `days` days ending today. */
export const presetRange = (days: number, today: string): DateRange => ({ from: addDays(today, -(days - 1)), to: today });

/** A day cannot be tapped when it is in the future or, once a start is chosen, would make the range too long. */
export function isDayDisabled(day: string, selection: Selection, today: string): boolean {
  if (isFuture(day, today)) return true;
  if (selection.start !== null && selection.end === null) return isTooLong(normalizeRange(selection.start, day));
  return false;
}

/** First tap sets the start, second sets the end (an earlier day swaps them), a tap after a full range starts over. */
export function tapDay(selection: Selection, day: string, today: string): Selection {
  if (isDayDisabled(day, selection, today)) return selection;
  if (selection.start === null || selection.end !== null) return { start: day, end: null };
  const { from, to } = normalizeRange(selection.start, day);
  return { start: from, end: to };
}

export const selectedRange = (s: Selection): DateRange | null => (s.start !== null && s.end !== null ? { from: s.start, to: s.end } : null);
export const rangeDays = ({ from, to }: DateRange) => daysBetween(from, to) + 1;
export const inRange = (day: string, s: Selection) => s.start !== null && (s.end === null ? day === s.start : day >= s.start && day <= s.end);

/** The 42 days (six Monday-first weeks) that fill a month grid; `month` is 1-12. A fixed size keeps the sheet from resizing between months. */
export function monthGrid(year: number, month: number): string[] {
  const first = formatLocalDate(new Date(year, month - 1, 1, 12));
  const offset = (parseLocalDate(first).getDay() + 6) % 7;
  const start = addDays(first, -offset);
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}
export const shiftMonth = (year: number, month: number, by: number) => {
  const d = new Date(year, month - 1 + by, 1, 12);
  return { year: d.getFullYear(), month: d.getMonth() + 1 };
};
