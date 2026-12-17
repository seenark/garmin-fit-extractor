import { addDays, weekStart } from "../../calendar-model";
import type { SummaryRow } from "../../summary-card/summary-api";
import { longestWeekStreak, yearFacts } from "../model";
import type { WrapCardDef } from "./contract";
import { createLayout, f, km, MARGIN, tag, THAI_MONTHS, type Stat } from "./layout";

export const THAI_WEEKDAYS = ["จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์", "อาทิตย์"];

export interface RhythmCell { col: number; row: number; meters: number }
export interface RhythmData {
  /** Weekly columns of the grid: 53, or 54 in a year that starts on a Sunday and has 366 days. */
  columns: number;
  /** One cell per day with a run. */
  cells: RhythmCell[];
  maxMeters: number;
  /** Index 0 = Monday. */
  topWeekday: number;
  /** The Monday-Sunday week with the most distance; null when no run has a distance. */
  biggestWeek: { from: string; to: string; meters: number } | null;
  streakDays: number;
  streakWeeks: number;
}

const dayNumber = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / 864e5;

/** Heatmap position of `day` in `year`'s grid: column = Monday-first week, row = weekday (0 = Monday). */
export function cellOf(year: number, day: string): { col: number; row: number } {
  const first = weekStart(`${year}-01-01`);
  const offset = dayNumber(day) - dayNumber(first);
  return { col: Math.floor(offset / 7), row: offset % 7 };
}

export function longestDayStreak(days: Iterable<string>): number {
  const sorted = [...new Set(days)].sort();
  let best = 0, run = 0;
  for (const [i, day] of sorted.entries()) {
    run = i > 0 && addDays(sorted[i - 1]!, 1) === day ? run + 1 : 1;
    best = Math.max(best, run);
  }
  return best;
}

function topWeekday(rows: readonly SummaryRow[]): number {
  const counts = Array<number>(7).fill(0);
  for (const row of rows) counts[cellOf(Number(row.localDate.slice(0, 4)), row.localDate).row]!++;
  return counts.reduce((best, n, i) => n > counts[best]! ? i : best, 0);
}

function biggestWeek(rows: readonly SummaryRow[]): RhythmData["biggestWeek"] {
  const weeks = new Map<string, number>();
  for (const row of rows) {
    const key = weekStart(row.localDate);
    weeks.set(key, (weeks.get(key) ?? 0) + (row.distanceMeters ?? 0));
  }
  let best: RhythmData["biggestWeek"] = null;
  for (const [from, meters] of [...weeks].sort(([a], [b]) => a < b ? -1 : 1)) {
    if (meters > 0 && (best === null || meters > best.meters)) best = { from, to: addDays(from, 6), meters };
  }
  return best;
}

const shortDate = (day: string) => `${Number(day.slice(8, 10))} ${THAI_MONTHS[Number(day.slice(5, 7)) - 1]}`;

export const rhythm: WrapCardDef<"rhythm", RhythmData> = {
  id: "rhythm", title: "จังหวะการวิ่ง", steps: 0,
  build(input) {
    const { rows } = yearFacts(input);
    if (rows.length === 0) return null;
    const perDay = new Map<string, number>();
    for (const row of rows) perDay.set(row.localDate, (perDay.get(row.localDate) ?? 0) + (row.distanceMeters ?? 0));
    const cells = [...perDay].map(([day, meters]) => ({ ...cellOf(input.year, day), meters }));
    return {
      columns: Math.max(53, cellOf(input.year, `${input.year}-12-31`).col + 1),
      cells,
      maxMeters: Math.max(0, ...cells.map((cell) => cell.meters)),
      topWeekday: topWeekday(rows),
      biggestWeek: biggestWeek(rows),
      streakDays: longestDayStreak(perDay.keys()),
      streakWeeks: longestWeekStreak(rows),
    };
  },
  render(data, frame, ctx) {
    const lay = createLayout(ctx, frame, this.title);
    const { theme, inner } = lay;
    const pitch = inner / data.columns;
    const size = pitch - 4;
    let markup = "";
    for (let col = 0; col < data.columns; col++) {
      for (let row = 0; row < 7; row++) {
        markup += `<rect x="${f(MARGIN + col * pitch)}" y="${f(lay.y + row * pitch)}" width="${f(size)}" height="${f(size)}" rx="3" fill="${theme.muted}" fill-opacity=".15"/>`;
      }
    }
    for (const cell of data.cells) {
      const shade = .4 + .6 * (data.maxMeters > 0 ? cell.meters / data.maxMeters : 0);
      const opacity = shade * lay.grow(cell.col, data.columns);
      markup += `<rect x="${f(MARGIN + cell.col * pitch)}" y="${f(lay.y + cell.row * pitch)}" width="${f(size)}" height="${f(size)}" rx="3" fill="${theme.accent}" fill-opacity="${f(opacity * 100) / 100}"/>`;
    }
    lay.add(tag("heatmap", markup));
    lay.y += 7 * pitch + 60;

    lay.caption("lead", "ทั้งปีของคุณในตารางเดียว", theme.muted, 40);
    const stats: Stat[] = [{ key: "topWeekday", label: "วันที่วิ่งบ่อยสุด", value: THAI_WEEKDAYS[data.topWeekday]!, unit: "", counts: false }];
    if (data.biggestWeek) {
      const { from, to, meters } = data.biggestWeek;
      stats.push({ key: "biggestWeek", label: `สัปดาห์ไกลสุด ${shortDate(from)}–${shortDate(to)}`, value: km(meters), unit: "กม.", counts: true });
    }
    stats.push({ key: "streakDays", label: "วิ่งติดต่อกันนานสุด", value: String(data.streakDays), unit: "วัน", counts: true });
    stats.push({ key: "streakWeeks", label: "ต่อเนื่องรายสัปดาห์", value: String(data.streakWeeks), unit: "สัปดาห์", counts: true });
    lay.statGrid(stats);
    return lay.finish();
  },
};
