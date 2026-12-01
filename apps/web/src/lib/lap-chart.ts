import { formatKm } from "./formatters";
import type { RunLap } from "./runs-types";

/** Laps shorter than this (a stub final lap) don't set the height scale or the fastest/slowest pick. */
export const MIN_SCALE_METERS = 500;
/** Columns map into this height range (percent of the plot); taller = faster, never starting at zero. */
export const MIN_HEIGHT_PERCENT = 28;
export const MAX_HEIGHT_PERCENT = 100;
/** Height for a lap with no usable pace. */
export const NO_PACE_HEIGHT_PERCENT = 8;
/** Used when every counted lap has the same pace. */
const FLAT_HEIGHT_PERCENT = 70;

export interface LapColumn {
  lap: RunLap;
  /** 1-based lap number shown to the runner. */
  number: number;
  meters: number;
  /** Seconds per km, or null when the lap has no usable pace. */
  pace: number | null;
  /** MIN_HEIGHT_PERCENT..100, taller = faster; short laps are clamped into the same range. */
  height: number;
  /** Relative width weight: the lap distance, at least 1. */
  widthWeight: number;
  /** Counts for scale, fastest/slowest and the default pick. */
  scaled: boolean;
}

export interface LapChartModel {
  columns: LapColumn[];
  /** Distance- and time-weighted average pace in s/km. */
  averagePace: number | null;
  averageHeight: number | null;
  /** Index of the fastest counted lap, or -1 when no counted lap has a pace. */
  fastest: number;
  /** Lap to select first: the fastest, else the first lap. */
  defaultPick: number;
  /** Index of the slowest counted lap, or -1 when fewer than two counted laps have a pace. */
  slowest: number;
  totalMeters: number;
}

const finitePositive = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

export function buildLapChart(laps: readonly RunLap[]): LapChartModel {
  const paces = laps.map((lap) => (finitePositive(lap.summary.averagePaceSecondsPerKm) ? lap.summary.averagePaceSecondsPerKm : null));
  const counted = laps.map((lap) => (lap.summary.distanceMeters ?? 0) >= MIN_SCALE_METERS);
  if (!counted.some(Boolean)) counted.fill(true);

  const speeds = paces.filter((pace, i): pace is number => pace !== null && counted[i]).map((pace) => 1000 / pace);
  const min = speeds.length ? Math.min(...speeds) : 0;
  const range = speeds.length ? Math.max(...speeds) - min : 0;
  const heightOf = (pace: number | null): number => {
    if (pace === null) return NO_PACE_HEIGHT_PERCENT;
    if (range === 0) return FLAT_HEIGHT_PERCENT;
    const height = MIN_HEIGHT_PERCENT + ((MAX_HEIGHT_PERCENT - MIN_HEIGHT_PERCENT) * (1000 / pace - min)) / range;
    return Math.max(MIN_HEIGHT_PERCENT, Math.min(MAX_HEIGHT_PERCENT, height));
  };

  let meters = 0;
  let seconds = 0;
  for (const lap of laps) {
    const { distanceMeters, timerTimeSeconds } = lap.summary;
    if (finitePositive(distanceMeters) && finitePositive(timerTimeSeconds)) {
      meters += distanceMeters;
      seconds += timerTimeSeconds;
    }
  }
  const averagePace = meters > 0 ? (seconds / meters) * 1000 : null;

  const columns: LapColumn[] = laps.map((lap, i) => {
    const distance = lap.summary.distanceMeters;
    const lapMeters = finitePositive(distance) ? distance : 0;
    return { lap, number: i + 1, meters: lapMeters, pace: paces[i], height: heightOf(paces[i]), widthWeight: Math.max(1, lapMeters), scaled: counted[i] };
  });

  let fastest = -1;
  let slowest = -1;
  columns.forEach((column, i) => {
    if (column.pace === null || !column.scaled) return;
    if (fastest < 0 || column.pace < (columns[fastest].pace as number)) fastest = i;
    if (slowest < 0 || column.pace > (columns[slowest].pace as number)) slowest = i;
  });

  return {
    columns,
    averagePace,
    averageHeight: averagePace === null ? null : heightOf(averagePace),
    fastest,
    defaultPick: Math.max(0, fastest),
    slowest: slowest === fastest ? -1 : slowest,
    totalMeters: columns.reduce((sum, column) => sum + column.meters, 0),
  };
}

/** Whole seconds per km: negative = faster than average, positive = slower. Null when either pace is unknown. */
export function paceDifference(pace: number | null, averagePace: number | null): number | null {
  if (pace === null || averagePace === null) return null;
  return Math.round(pace - averagePace);
}

export function compareText(pace: number | null, averagePace: number | null): { text: string; tone: "fast" | "slow" | "same" | "none" } {
  const diff = paceDifference(pace, averagePace);
  if (diff === null) return { text: "ไม่มีข้อมูลเทียบ", tone: "none" };
  if (diff === 0) return { text: "เท่ากับเฉลี่ย", tone: "same" };
  return diff < 0 ? { text: `เร็วกว่าเฉลี่ย ${-diff} วินาทีต่อกม.`, tone: "fast" } : { text: `ช้ากว่าเฉลี่ย ${diff} วินาทีต่อกม.`, tone: "slow" };
}

/** What ended the lap, in plain Thai; null for an unknown trigger. `autoMeters` is the typical distance of auto laps. */
export function triggerText(trigger: string | null | undefined, autoMeters: number | null): string | null {
  switch (trigger) {
    case "manual": return "คุณกดปุ่ม Lap เอง";
    case "distance": return autoMeters !== null && autoMeters > 0 ? `Lap อัตโนมัติทุก ${formatKm(autoMeters)} กม.` : "Lap อัตโนมัติทุก 1 กม.";
    case "time": return "Lap อัตโนมัติตามเวลา";
    case "session_end": return "ช่วงสุดท้ายของการวิ่ง";
    case "position_start": case "position_lap": case "position_waypoint": case "position_marked": return "Lap ตามตำแหน่งที่นาฬิกาตั้งไว้";
    case "fitness_equipment": return "Lap จากอุปกรณ์ออกกำลังกาย";
    default: return null;
  }
}

/** Distance of auto (distance-triggered) laps: the most common lap length, rounded to 10 m. Null when there are none. */
export function autoLapMeters(columns: readonly LapColumn[]): number | null {
  const counts = new Map<number, number>();
  for (const column of columns) {
    if (column.lap.trigger !== "distance" || column.meters <= 0) continue;
    const key = Math.round(column.meters / 10) * 10;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let best: number | null = null;
  let bestCount = 0;
  for (const [key, count] of counts) if (count > bestCount) { best = key; bestCount = count; }
  return best;
}
