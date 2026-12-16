export interface PaceUsage { distanceMeters: number | null; summary: { averagePaceSecondsPerKm: number | null } }

/** Average pace of a shoe: each run's average pace weighted by the distance used in this shoe. Runs without a pace or a distance are left out. */
export function weightedPace(usages: readonly PaceUsage[]): number | null {
  let weighted = 0;
  let distance = 0;
  for (const { distanceMeters, summary } of usages) {
    const pace = summary.averagePaceSecondsPerKm;
    if (pace === null || distanceMeters === null || !(distanceMeters > 0)) continue;
    weighted += pace * distanceMeters;
    distance += distanceMeters;
  }
  return distance > 0 ? weighted / distance : null;
}
