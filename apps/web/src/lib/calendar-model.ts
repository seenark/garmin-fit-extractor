// Pure calendar helpers: dates, intensity, notes and day markers. No React, no I/O.
import type { PlanHrZones, PlanRun, PlannedWorkout, TrainingPhase, WorkoutKind } from "./plan-api";

export const WEEKDAYS = ["จ", "อ", "พ", "พฤ", "ศ", "ส", "อา"];
const WEEKDAY_NAMES = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"];
const MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const MONTHS_SHORT = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
export const KIND_LABEL: Record<WorkoutKind, string> = { Run: "วิ่ง", Strength: "เวท", Rest: "พัก" };
export const KINDS: WorkoutKind[] = ["Run", "Strength", "Rest"];

// ---- dates: plain YYYY-MM-DD strings, arithmetic in UTC so the viewer's timezone never shifts a day ----
const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (day: string) => new Date(`${day}T00:00:00Z`);
export const isDay = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && iso(utc(value)) === value;

/** The viewer's local calendar date. */
export function todayIso(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
export function addDays(day: string, n: number) {
  const d = utc(day);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}
/** Monday of the week holding `day`. */
export const weekStart = (day: string) => addDays(day, -((utc(day).getUTCDay() + 6) % 7));
export const weekDays = (day: string) => Array.from({ length: 7 }, (_, i) => addDays(weekStart(day), i));

export const longDate = (day: string) =>
  `${WEEKDAY_NAMES[utc(day).getUTCDay()]} ${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(0, 4)) + 543}`;
/** "7–13 ธันวาคม 2569", or "30 พ.ย. – 6 ธ.ค. 2569" when the week crosses a month (Buddhist year of the Sunday). */
export function weekTitle(start: string) {
  const end = addDays(start, 6);
  const [m1, m2] = [Number(start.slice(5, 7)) - 1, Number(end.slice(5, 7)) - 1];
  const year = Number(end.slice(0, 4)) + 543;
  return m1 === m2
    ? `${Number(start.slice(8))}–${Number(end.slice(8))} ${MONTHS[m1]} ${year}`
    : `${Number(start.slice(8))} ${MONTHS_SHORT[m1]} – ${Number(end.slice(8))} ${MONTHS_SHORT[m2]} ${year}`;
}

// ---- month grid ----
/** "2026-12" for any day in December 2026. */
export const monthOf = (day: string) => day.slice(0, 7);
export const monthTitle = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${Number(month.slice(0, 4)) + 543}`;
/** The month `delta` months from `month` ("YYYY-MM"). */
export function shiftMonth(month: string, delta: number) {
  const d = utc(`${month}-01`);
  d.setUTCMonth(d.getUTCMonth() + delta);
  return iso(d).slice(0, 7);
}
/** Whole Monday-first weeks covering the month: leading and trailing days come from the neighbouring months. */
export function monthGrid(month: string): string[] {
  const start = weekStart(`${month}-01`);
  const last = addDays(`${shiftMonth(month, 1)}-01`, -1);
  const weeks = Math.round((utc(weekStart(last)).getTime() - utc(start).getTime()) / (7 * 86_400_000)) + 1;
  return Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i));
}

export interface PhaseSegment { phase: TrainingPhase; colorIndex: number; from: number; to: number; showName: boolean }
/**
 * Per grid row, the columns each Training Phase covers. Its name sits on the first row where it spans two or more days
 * (a one-day sliver cannot hold a readable name), else on its first row at all.
 */
export function phaseSegments(days: string[], phases: TrainingPhase[]): PhaseSegment[][] {
  const rows: PhaseSegment[][] = Array.from({ length: days.length / 7 }, () => []);
  phases.forEach((phase, colorIndex) => {
    let named = false;
    rows.forEach((row, w) => {
      const cols = [0, 1, 2, 3, 4, 5, 6].filter(c => days[w * 7 + c] >= phase.startDate && days[w * 7 + c] <= phase.endDate);
      if (cols.length === 0) return;
      const showName = !named && cols.length >= 2;
      named ||= showName;
      row.push({ phase, colorIndex, from: cols[0], to: cols[cols.length - 1], showName });
    });
    if (!named) {
      const first = rows.flat().find(s => s.phase === phase);
      if (first) first.showName = true;
    }
  });
  return rows;
}

// ---- numbers ----
export const km = (meters: number) => `${Number((meters / 1000).toFixed(1))} กม.`;
export function minutes(seconds: number) {
  const total = Math.round(seconds / 60);
  return total >= 60 ? `${Math.floor(total / 60)} ชม.${total % 60 ? ` ${total % 60} นาที` : ""}` : `${total} นาที`;
}
export function pace(meters: number, seconds: number) {
  const per = seconds / (meters / 1000);
  const whole = Math.floor(per / 60);
  const rest = Math.round(per % 60);
  return rest === 60 ? `${whole + 1}:00 /กม.` : `${whole}:${String(rest).padStart(2, "0")} /กม.`;
}

// ---- intensity ----
export interface Intensity {
  /** What the runner wrote, normalised for Z-codes ("Z3–Z4"). */
  label: string;
  /** Inclusive zone range for "Z1"…"Z5" / "Z3–Z4"; null for free text. */
  zones: { lo: number; hi: number } | null;
  /** "136–150" / "181 ขึ้นไป" / "ไม่เกิน 135" bpm; null for free text or when the runner's edges do not reach this zone. */
  bpm: string | null;
  feel: string;
}

const ZONE_FEEL = ["เบา คุยเป็นประโยคได้", "เบา คุยเป็นประโยคได้", "เริ่มหอบ พูดได้เป็นวลี", "หนัก พูดได้ทีละคำ", "หนักมาก"];
export const GENERIC_FEEL = "ฟังร่างกายเป็นหลัก หายใจให้คุมได้ ถ้าเริ่มฝืนให้ชะลอลง";

/** Lower bound (inclusive) and upper bound (exclusive) of zone 1..5; null = open end, undefined = the edges do not cover it. */
function zoneBounds(zone: number, { source, boundariesBpm: edges }: PlanHrZones): { lower: number | null; upper: number | null } | undefined {
  if (!edges) return undefined;
  // LTHR edges are the four borders between Z1..Z5; device and custom edges start at Z1's lower bound (bucket 0 is "below Z1").
  if (source === "lthr") return { lower: zone === 1 ? null : edges[zone - 2], upper: zone === 5 ? null : edges[zone - 1] };
  if (edges[zone - 1] === undefined || edges[zone] === undefined) return undefined;
  return { lower: edges[zone - 1], upper: edges[zone] };
}

function bpmRange(lo: number, hi: number, zones: PlanHrZones | null): string | null {
  if (!zones) return null;
  const a = zoneBounds(lo, zones), b = zoneBounds(hi, zones);
  if (!a || !b) return null;
  if (a.lower === null && b.upper === null) return null;
  if (a.lower === null) return `ไม่เกิน ${b.upper! - 1}`;
  if (b.upper === null) return `${a.lower} ขึ้นไป`;
  return `${a.lower}–${b.upper - 1}`;
}

/** "Z1"…"Z5" or "Z3–Z4" / "Z3-Z4" become a heart-rate range and a feel sentence; any other text is kept as written. */
export function parseIntensity(text: string | null, zones: PlanHrZones | null): Intensity | null {
  const trimmed = text?.trim();
  if (!trimmed) return null;
  const m = trimmed.match(/^Z([1-5])(?:\s*[–—-]\s*Z?([1-5]))?$/i);
  if (!m) return { label: trimmed, zones: null, bpm: null, feel: GENERIC_FEEL };
  const a = Number(m[1]), b = m[2] ? Number(m[2]) : a;
  const [lo, hi] = [Math.min(a, b), Math.max(a, b)];
  const [from, to] = [ZONE_FEEL[lo - 1], ZONE_FEEL[hi - 1]];
  return {
    label: lo === hi ? `Z${lo}` : `Z${lo}–Z${hi}`,
    zones: { lo, hi },
    bpm: bpmRange(lo, hi, zones),
    feel: from === to ? from : `${from} ไปจนถึง ${to}`,
  };
}

// ---- notes ----
/** One non-blank line = one step. */
export const noteSteps = (notes: string | null) => (notes ?? "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);

// ---- day markers ----
/** Rest has no done state; a Run is done when matched; Strength when ticked. */
export const isDone = (w: PlannedWorkout) => (w.kind === "Run" ? w.matchedRunActivityId !== null : w.kind === "Strength" && w.completedManually);
export const slotRank = (slot: string | null) => (slot === "เช้า" ? 0 : slot === "เย็น" ? 2 : 1);

export interface Mark { key: string; kind: WorkoutKind; done: boolean }
export interface DayInfo { workouts: PlannedWorkout[]; runs: PlanRun[]; marks: Mark[]; allDone: boolean }

/** `runs` are the day's unplanned Run Activities (a matched run shows inside its workout). */
export function dayInfo(workouts: PlannedWorkout[], runs: PlanRun[]): DayInfo {
  const ordered = [...workouts].sort((a, b) => slotRank(a.slot) - slotRank(b.slot));
  const marks: Mark[] = [
    ...[...ordered].sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind)).map(w => ({ key: w.id, kind: w.kind, done: isDone(w) })),
    ...runs.map(r => ({ key: r.id, kind: "Run" as const, done: true })),
  ];
  const counted = marks.filter(m => m.kind !== "Rest");
  return { workouts: ordered, runs, marks, allDone: counted.length > 0 && counted.every(m => m.done) };
}

/** Spoken label for a strip day, e.g. "จันทร์ 7 ธันวาคม 2569, วันนี้, วิ่ง 1, เลือกอยู่". */
export function dayLabel(day: string, info: DayInfo, today: string, selected: boolean) {
  const parts = [longDate(day)];
  if (day === today) parts.push("วันนี้");
  if (info.marks.length === 0) parts.push("ไม่มีรายการ");
  else {
    parts.push(KINDS.filter(k => info.marks.some(m => m.kind === k)).map(k => `${KIND_LABEL[k]} ${info.marks.filter(m => m.kind === k).length}`).join(" "));
    if (info.allDone) parts.push("ทำครบแล้ว");
  }
  if (selected) parts.push("เลือกอยู่");
  return parts.join(", ");
}
