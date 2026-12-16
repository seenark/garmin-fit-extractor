import type { ShoeActivity, ShoeDetail } from "../shoes-api";

let n = 0;
export type ShoeRunType = { id: string; name: string; color: string };
export const shoeRun = (localDate: string | null, distanceMeters: number | null, pace: number | null, runType: ShoeRunType | null = null): ShoeActivity => ({
  id: `run-${n++}`, startTime: `${localDate ?? "2026-01-01"}T06:00:00Z`, localDate, distanceMeters,
  runType: runType?.name ?? null, runTypeId: runType?.id ?? null, runTypeColor: runType?.color ?? null,
  summary: { distanceMeters, averagePaceSecondsPerKm: pace, averageHeartRateBpm: null },
});

export const shoeDetail = (activities: ShoeActivity[], extra: Partial<ShoeDetail> = {}): ShoeDetail => ({
  id: "shoe-1", displayName: "คู่ซ้อม", brand: "Nike", model: "Pegasus", nickname: "คู่ซ้อม", size: null,
  startingDistanceMeters: 10_000, retired: false, retiredAt: null,
  totalDistanceMeters: 10_000 + activities.reduce((sum, a) => sum + (a.distanceMeters ?? 0), 0),
  activityCount: activities.length, lastUsedDate: null, photoUrl: null, usageCount: activities.length, activities, ...extra,
});
