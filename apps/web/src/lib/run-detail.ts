import type { CSSProperties } from "react";
import type { RunHrZoneBucket, RunLap, RunSeriesPoint } from "./runs-types";

const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);

/** shortcut: sums climbs between downsampled points, so GPS/baro noise inflates it slightly; use a recorded session total if the view ever carries one. */
export function elevationGain(lines: readonly (readonly RunSeriesPoint[])[]): number | null {
  let gain = 0;
  let seen = false;
  for (const line of lines) {
    let previous: number | null = null;
    for (const point of line) {
      const altitude = point.altitudeMeters;
      if (!finite(altitude)) continue;
      seen = true;
      if (previous !== null && altitude > previous) gain += altitude - previous;
      previous = altitude;
    }
  }
  return seen ? gain : null;
}

export interface LapRow { index: number; distanceMeters: number | null; paceSecondsPerKm: number | null; heartRateBpm: number | null; /** 0-100; the fastest lap fills the row, slower laps are shorter. */ barPercent: number | null; }

export function lapRows(laps: readonly RunLap[]): LapRow[] {
  const paces = laps.map((lap) => lap.summary.averagePaceSecondsPerKm).filter((pace): pace is number => finite(pace) && pace > 0);
  const fastest = paces.length ? Math.min(...paces) : null;
  return laps.map((lap) => {
    const pace = lap.summary.averagePaceSecondsPerKm;
    return {
      index: lap.index,
      distanceMeters: lap.summary.distanceMeters,
      paceSecondsPerKm: pace,
      heartRateBpm: lap.summary.averageHeartRateBpm,
      barPercent: fastest !== null && finite(pace) && pace > 0 ? Math.round((fastest / pace) * 100) : null,
    };
  });
}

export interface ZoneSegment { index: number; label: string; seconds: number; }

export function zoneLabel(index: number, count: number): string {
  return index === 0 ? "ต่ำกว่า Z1" : index === count - 1 ? `สูงกว่า Z${count - 2}` : `Z${index}`;
}

/** Zones with no recorded seconds stay in the list at 0%; the bar only draws zones that have time. */
export function zoneSegments(buckets: readonly RunHrZoneBucket[]): ZoneSegment[] {
  return buckets.flatMap((bucket) => finite(bucket.seconds)
    ? [{ index: bucket.index, label: bucket.label ?? zoneLabel(bucket.index, buckets.length), seconds: bucket.seconds }]
    : []);
}

/** Light-to-strong ramp of the HR colour (zone `index` of `count`), so zones read in order without new colour tokens. */
export const zoneShade = (index: number, count: number): CSSProperties => ({
  backgroundColor: `color-mix(in oklch, var(--color-hr) ${count > 1 ? Math.round(25 + (75 * index) / (count - 1)) : 100}%, var(--color-paper))`,
});

const LIMITATIONS: Record<string, string> = {
  LEGACY_SOURCE_UNAVAILABLE: "กิจกรรมนี้นำเข้าจากข้อมูลเดิมที่ไม่มีไฟล์ FIT ต้นฉบับ จึงมีกราฟและการประมวลผลใหม่ไม่ได้",
  SESSION_DISTANCE_MISMATCH: "ระยะทางรวมไม่ตรงกับผลรวมของ lap หรือระยะจากบันทึก มากกว่า 5% ระบบแสดงตามที่ไฟล์บันทึกไว้",
  SAMPLES_UNAVAILABLE: "ไฟล์นี้ไม่มีข้อมูลรายวินาที จึงไม่มีกราฟละเอียด",
};
const GENERIC_LIMITATION = "ข้อมูลบางส่วนในไฟล์นี้ไม่สมบูรณ์ ตัวเลขบางค่าอาจขาดหรือคลาดเคลื่อน";

function warningCode(warning: unknown): string | null {
  if (typeof warning === "string") return warning;
  if (warning && typeof warning === "object") {
    const record = warning as Record<string, unknown>;
    const code = record.code ?? record.reason;
    return typeof code === "string" ? code : null;
  }
  return null;
}

/** Plain-Thai, de-duplicated; unknown codes collapse into one generic line so no raw code reaches the page. */
export function limitationMessages(...sources: readonly (readonly unknown[] | null | undefined)[]): string[] {
  const out = new Set<string>();
  for (const source of sources) for (const warning of source ?? []) out.add(LIMITATIONS[warningCode(warning) ?? ""] ?? GENERIC_LIMITATION);
  return [...out];
}
