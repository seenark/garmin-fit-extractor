import type { RunSeriesPoint } from "../runs-types";

export interface Split { label: string; time: string }

/** Up to 2 decimals, trailing zeros trimmed: 3 → "3", 10.24 → "10.24", 3.5 → "3.5". */
export function formatKm(km: number): string {
  return String(Math.round(km * 100) / 100);
}

/** m:ss under an hour, h:mm:ss from an hour. */
export function formatSplitTime(seconds: number): string {
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const ss = String(secs).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${ss}` : `${minutes}:${ss}`;
}

/** Whole-km marks strictly below the total, then the total itself (km). Null below 1 km. */
export function splitMarksKm(totalKm: number): number[] | null {
  if (!Number.isFinite(totalKm) || totalKm < 1) return null;
  const whole = totalKm < 4
    ? Array.from({ length: Math.floor(totalKm) }, (_, index) => index + 1)
    : [Math.round(totalKm / 4), Math.round(totalKm / 2), Math.round((3 * totalKm) / 4)];
  const marks = [...new Set(whole)].filter((mark) => mark > 0 && mark < totalKm);
  return [...marks, totalKm];
}

/** Elapsed seconds when the run reached `meters`, linearly interpolated between the bracketing samples; null when the series never brackets it. */
function elapsedAt(samples: readonly { elapsed: number; distance: number }[], meters: number): number | null {
  const next = samples.findIndex((sample) => sample.distance >= meters);
  if (next < 0) return null;
  const after = samples[next]!;
  if (after.distance === meters || next === 0) return next === 0 && after.distance !== meters ? null : after.elapsed;
  const before = samples[next - 1]!;
  const ratio = (meters - before.distance) / (after.distance - before.distance);
  return before.elapsed + ratio * (after.elapsed - before.elapsed);
}

/**
 * Cumulative times at the split marks. The final mark uses the summary timer time.
 * Null (row hidden) for runs under 1 km, without a timer time, or when the series cannot bracket every intermediate mark.
 */
export function computeSplits(
  summary: { distanceMeters: number | null; timerTimeSeconds: number | null },
  series: readonly (readonly RunSeriesPoint[])[],
): Split[] | null {
  const { distanceMeters, timerTimeSeconds } = summary;
  if (distanceMeters === null || timerTimeSeconds === null || !Number.isFinite(timerTimeSeconds)) return null;
  const marks = splitMarksKm(distanceMeters / 1000);
  if (!marks) return null;
  const samples = series.flat().flatMap((point) =>
    point.distanceMeters !== null && Number.isFinite(point.distanceMeters) && Number.isFinite(point.elapsedSeconds)
      ? [{ elapsed: point.elapsedSeconds, distance: point.distanceMeters }] : []);
  const splits: Split[] = [];
  for (const [index, km] of marks.entries()) {
    const seconds = index === marks.length - 1 ? timerTimeSeconds : elapsedAt(samples, km * 1000);
    if (seconds === null) return null;
    splits.push({ label: `${formatKm(km)} KM`, time: formatSplitTime(seconds) });
  }
  return splits;
}
