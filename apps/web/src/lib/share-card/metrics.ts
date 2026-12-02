import { formatNumber, formatPaceTick } from "../formatters";
import { elevationGain } from "../run-detail";
import type { RunMetrics, RunSeriesPoint } from "../runs-types";

export type ShareMetric = "distance" | "timer" | "pace" | "heartRate" | "power" | "elevationGain" | "cadence";
export interface MetricView { metric: ShareMetric; label: string; value: string; unit: string }

/** What a metric reads from: the summary plus the detail series lines (elevation gain has no summary field). */
export interface MetricSource {
  summary: RunMetrics;
  series: readonly (readonly RunSeriesPoint[])[];
}

const MISSING = "—";
const scientific = new Intl.NumberFormat("th-TH", { notation: "scientific", maximumFractionDigits: 2 });

function valid(value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value >= 0;
}
function quantity(value: number): string {
  return value >= 1e9 ? scientific.format(value) : formatNumber(value);
}
export function formatShareTimer(value: number | null): string {
  if (!valid(value)) return MISSING;
  const seconds = Math.round(value);
  return `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds % 3600 / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

interface MetricDefinition { label: string; unit: string; format(source: MetricSource): string }

/** One entry per ShareMetric. Labels are the English text drawn on the image. */
export const SHARE_METRICS: Record<ShareMetric, MetricDefinition> = {
  distance: { label: "DISTANCE", unit: "km", format: ({ summary }) => valid(summary.distanceMeters) ? quantity(summary.distanceMeters / 1000) : MISSING },
  timer: { label: "TIME", unit: "", format: ({ summary }) => formatShareTimer(summary.timerTimeSeconds) },
  pace: { label: "AVG PACE", unit: "/km", format: ({ summary }) => valid(summary.averagePaceSecondsPerKm) ? formatPaceTick(summary.averagePaceSecondsPerKm) : MISSING },
  heartRate: { label: "AVG HR", unit: "bpm", format: ({ summary }) => valid(summary.averageHeartRateBpm) ? quantity(Math.round(summary.averageHeartRateBpm)) : MISSING },
  power: { label: "AVG POWER", unit: "W", format: ({ summary }) => valid(summary.averagePowerWatts) ? quantity(Math.round(summary.averagePowerWatts)) : MISSING },
  elevationGain: { label: "ELEV GAIN", unit: "m", format: ({ series }) => { const gain = elevationGain(series); return gain === null ? MISSING : quantity(Math.round(gain)); } },
  cadence: { label: "CADENCE", unit: "spm", format: ({ summary }) => valid(summary.averageCadenceStepsPerMinute) ? quantity(Math.round(summary.averageCadenceStepsPerMinute)) : MISSING },
};

export const SHARE_METRIC_IDS = Object.keys(SHARE_METRICS) as ShareMetric[];

export function metricView(metric: ShareMetric, source: MetricSource): MetricView {
  const definition = SHARE_METRICS[metric];
  return { metric, label: definition.label, value: definition.format(source), unit: definition.unit };
}

export function hasMetricValue(metric: ShareMetric, source: MetricSource): boolean {
  return SHARE_METRICS[metric].format(source) !== MISSING;
}
