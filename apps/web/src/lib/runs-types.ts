import type { WorkoutKind } from "./plan-api";
import type { ShoeUsage } from "./shoes-api";
import type { RaceName } from "./races/types";
import type { LinkedRaceEvent } from "./summary-card/summary-api";
export type RunTypeSource = "user" | "ai" | "plan";
export type RunOrder = "asc" | "desc";
export interface RunMetrics {
  distanceMeters: number | null;
  timerTimeSeconds: number | null;
  elapsedTimeSeconds: number | null;
  movingTimeSeconds: number | null;
  averageSpeedMps: number | null;
  averagePaceSecondsPerKm: number | null;
  averageHeartRateBpm: number | null;
  averagePowerWatts: number | null;
  averageCadenceStepsPerMinute: number | null;
}
export interface RunProcessing { status: "queued" | "processing" | "ready" | "failed"; stale: boolean; updateFailed: boolean; errorCode: string | null; historyStatus?: "pending" | "ready" | "failed"; }
export interface RunSummary { id: string; startTime: string | null; endTime: string | null; summary: RunMetrics; processing: RunProcessing; sourceUnavailable: boolean; revisionId: string | null; possibleDuplicate?: boolean; /** The effective Run Type: the run's own, else the matched Planned Workout's. */ runType?: string | null; runTypeId?: string | null; /** Pattern and colour keys of the effective Run Type; null when there is none. */ runTypePattern?: string | null; runTypeColor?: string | null; /** Where the effective Run Type came from; null when there is none. */ runTypeSource?: RunTypeSource | null; /** Shoe Usages of the activity; empty when none. */ shoeUsages?: ShoeUsage[]; /** Coordinate-free outline (~32 [x,y] points in the unit square); null without GPS or before its backfill. */ iconRoute?: [number, number][] | null; }
export interface RunPage { items: RunSummary[]; total: number; limit: number; offset: number; }
/** One downsampled chart point; a missing reading is null, never 0. */
export interface RunSeriesPoint { elapsedSeconds: number; distanceMeters: number | null; paceSecondsPerKm: number | null; heartRateBpm: number | null; powerWatts: number | null; cadenceStepsPerMinute: number | null; altitudeMeters: number | null; }
export interface RunLap { index: number; startTime: string | null; endTime: string | null; startElapsedSeconds: number | null; endElapsedSeconds: number | null; /** FIT lap trigger name: manual, distance, time, position_*, session_end, fitness_equipment, unknown. */ trigger: string | null; summary: RunMetrics; }
export interface RunEvent { index: number; timestamp: string | null; elapsedSeconds: number | null; event: number | null; eventType: number | null; }
/** The server-built detail view: each line is continuous; timer pauses and gaps start a new line. */
export interface RunView { laps: RunLap[]; timerEvents: RunEvent[]; series: { gapSeconds: number; originalCount: number; lines: RunSeriesPoint[][] }; deviceReportedThresholds: unknown; warnings: unknown[]; }
export interface RunHrZoneBucket { index: number; lowerBpm: number | null; upperBpmExclusive: number | null; seconds: number | null; deviceSeconds: number | null; /** Set for LTHR zones, which are Z1–Z5 with no "below Z1" bucket. */ label?: string; }
/** source "unknown" carries no numbers; "user" edges override the device edges. */
export type RunHrZones = { source: "unknown"; boundariesBpm: null; buckets: null } | { source: "device" | "user" | "lthr"; boundariesBpm: number[]; buckets: RunHrZoneBucket[]; basis: "derivedFromRecords" };
export interface RunDetail extends RunSummary {
  view: RunView | null; hrZones?: RunHrZones | null; fidelityWarnings?: string[];
  /** The activity's local date, YYYY-MM-DD. */
  localDate: string | null;
  /** The Planned Workout matched to this Run Activity. */
  matchedWorkout: { title: string; kind: WorkoutKind } | null;
  /** The Race Name, own or the event's; null when the run is not a Race or has none. */
  raceName?: RaceName | null;
  raceEvent?: LinkedRaceEvent | null;
  /** Unitless 0..1 outline of the GPS trace (no coordinates); null when there are fewer than 2 GPS points. */
  routeShape: { points: [number, number][] } | null;
  /** Shoe Usages of this activity. */
  shoeUsages?: ShoeUsage[];
}
export interface RunImportResult { batchId: string; items: Array<{ index: number; name: string; status: "imported" | "duplicate" | "unsupported" | "failed"; reason: string | null; activityId: string | null; warnings: string[] }>; counts: { imported: number; duplicate: number; unsupported: number; failed: number }; }
export type RunExportMode = "coach" | "full";
export interface RunPrivacyOmission { category: "location" | "deviceIdentifiers" | "unclassified"; pathPattern: string; count: number; reason: string; }
export interface RunExportSnapshot { token: string; generatedAt: string; expiresAt: string; byteLength: number; downloadUrl: string; privacyOmissions: RunPrivacyOmission[]; }
