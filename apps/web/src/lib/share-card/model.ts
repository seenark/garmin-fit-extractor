import { metricView, type MetricSource, type MetricView } from "./metrics";
import type { MapContextImage } from "./map-context";
import { SHARE_SIZES, type ShareBackground, type ShareOptions, type ShareSize } from "./options";
import { SHARE_STYLE_MAP_CONTEXT } from "./styles";
import { COLOR_THEMES, type ColorTheme } from "./themes";
import { computeSplits } from "./splits";
import type { RunDetail, RunSeriesPoint } from "../runs-types";

export const BRAND_MARK = "Runner's Garage by น้ำเน่ารันคลับ";
export const DEFAULT_TITLE = "RUN";

/** Frozen snapshot of one run revision. The share screen draws from this until the user re-pins. Never carries the file name or account fields. */
export interface ShareInput extends MetricSource {
  revisionId: string;
  startTime: string | null;
  localDate: string | null;
  routeShape: RunDetail["routeShape"];
  matchedWorkout: RunDetail["matchedWorkout"];
  /** Rendered Map Context for this revision's route, once the share screen has made it. Not part of the pinned run data. */
  mapImage?: MapContextImage | null;
}

function deepFreeze<T>(value: T): Readonly<T> {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export function pinShareInput(detail: RunDetail & { revisionId: string }): ShareInput {
  return deepFreeze(structuredClone({
    revisionId: detail.revisionId, startTime: detail.startTime, localDate: detail.localDate,
    summary: detail.summary, series: detail.view?.series.lines ?? [],
    routeShape: detail.routeShape, matchedWorkout: detail.matchedWorkout,
  }));
}

/** Piecewise-linear curve, x ascending; clamps outside its ends. */
export type Knots = readonly (readonly [number, number])[];

/**
 * What the Share Video needs to show each number as of a moment of the run, all against the fraction of distance covered:
 * `time` is the fraction of the timer time elapsed (null = same as distance), each `avg` the running time-weighted average
 * and `gain` the climb so far, both as a ratio of their own final value. `minFrac` is where averages start (30 s / 2% of distance).
 */
export interface Moment {
  time: Knots | null;
  avg: Partial<Record<"heartRate" | "power" | "cadence", Knots>>;
  gain: Knots | null;
  minFrac: number;
}

const AVERAGES = { heartRate: "heartRateBpm", power: "powerWatts", cadence: "cadenceStepsPerMinute" } as const;
const clockSeconds = (time: string) => time.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);

function buildMoment(input: ShareInput, splits: ShareCardModel["splits"]): Moment {
  type Sample = { f: number; t: number; point: RunSeriesPoint; fresh: boolean };
  const raw = input.series.flatMap((line) => line.flatMap((point, index) =>
    point.distanceMeters !== null && Number.isFinite(point.distanceMeters) && Number.isFinite(point.elapsedSeconds)
      ? [{ d: point.distanceMeters, t: point.elapsedSeconds, point, fresh: index === 0 }] : []));
  const first = raw[0], last = raw[raw.length - 1];
  const usable = raw.length >= 2 && last!.d > first!.d && last!.t > first!.t;
  const samples: Sample[] = usable
    ? raw.map((s) => ({ f: (s.d - first!.d) / (last!.d - first!.d), t: s.t - first!.t, point: s.point, fresh: s.fresh }))
    : [];

  // Time follows the series where there is one (it does not depend on whether splits are shown); the splits are the fallback.
  const marks = splits?.map((s) => [parseFloat(s.label), clockSeconds(s.time)] as const);
  const [totalKm, totalTime] = marks?.[marks.length - 1] ?? [0, 0];
  const span = usable ? last!.t - first!.t : 0;
  const time: Knots | null = usable
    ? samples.map((s) => [s.f, s.t / span] as const)
    : marks && totalKm > 0 && totalTime > 0 && marks.every(([km, t]) => Number.isFinite(km) && Number.isFinite(t))
      ? [[0, 0], ...marks.map(([km, t]) => [km / totalKm, t / totalTime] as const)]
      : null;

  const avg: Moment["avg"] = {};
  for (const [key, field] of Object.entries(AVERAGES) as [keyof typeof AVERAGES, (typeof AVERAGES)[keyof typeof AVERAGES]][]) {
    let area = 0, weight = 0;
    const knots: [number, number][] = [];
    for (let i = 1; i < samples.length; i += 1) {
      const value = samples[i]!.point[field], dt = samples[i]!.t - samples[i - 1]!.t;
      if (value === null || !Number.isFinite(value) || !(dt > 0)) continue;
      area += value * dt; weight += dt;
      knots.push([samples[i]!.f, area / weight]);
    }
    const final = knots[knots.length - 1]?.[1];
    if (final && final > 0) avg[key] = knots.map(([f, v]) => [f, v / final] as const);
  }

  let gain = 0, previous: number | null = null;
  const climb: [number, number][] = [[0, 0]];
  for (const s of samples) {
    const altitude = s.point.altitudeMeters;
    if (s.fresh) previous = null;
    if (altitude === null || !Number.isFinite(altitude)) continue;
    if (previous !== null && altitude > previous) gain += altitude - previous;
    previous = altitude;
    climb.push([s.f, gain]);
  }
  const enough = samples.find((s) => s.t >= 30);
  return {
    time, avg,
    gain: gain > 0 ? climb.map(([f, g]) => [f, g / gain] as const) : null,
    minFrac: enough ? Math.max(.02, enough.f) : usable ? 1 : .02,
  };
}

export interface ShareCardModel {
  width: number; height: number; size: ShareSize;
  theme: ColorTheme;
  backdrop: ShareBackground;
  title: string;
  date: string | null;
  hero: MetricView[];
  secondary: MetricView[];
  splits: { label: string; time: string }[] | null;
  route: readonly (readonly [number, number])[] | null;
  brandMark: string | null;
  /** Per-moment curves for the Share Video's counting numbers; built once here. */
  moment: Moment;
  /** Set only when Map Context is on, the style supports it, there is a route and the map image is ready. */
  map: { image: MapContextImage; fade: number; roundness: number } | null;
  /** Start and finish clock time (H:MM:SS, 24-hour, browser time zone); finish is start plus elapsed time. Null without a valid startTime or duration. */
  timeOfDay: { start: string; finish: string } | null;
  /** Translucent plate under the route (and its Map Context), set only over a photo or transparent background with a route and a value above 0. */
  plate: { opacity: number; roundness: number } | null;
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** "02 DEC 2026" from the activity's local date; without one, from startTime in the browser time zone. */
export function formatShareDate(localDate: string | null, startTime: string | null): string | null {
  const match = localDate ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(localDate) : null;
  if (match) {
    const [, year, month, day] = match;
    const index = Number(month) - 1;
    if (index >= 0 && index < 12 && Number(day) >= 1 && Number(day) <= 31) return `${day} ${MONTHS[index]} ${year}`;
  }
  const date = startTime ? new Date(startTime) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  return `${String(date.getDate()).padStart(2, "0")} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

const clock = (date: Date) => `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}:${String(date.getSeconds()).padStart(2, "0")}`;

/** Start and finish time of day from startTime and the wall-clock elapsed time (timer time only when the activity has none). */
export function formatTimeOfDay(startTime: string | null, summary: Pick<ShareInput["summary"], "elapsedTimeSeconds" | "timerTimeSeconds">): ShareCardModel["timeOfDay"] {
  const start = startTime ? new Date(startTime) : null;
  const duration = summary.elapsedTimeSeconds ?? summary.timerTimeSeconds;
  if (!start || Number.isNaN(start.getTime()) || duration === null || !Number.isFinite(duration) || duration < 0) return null;
  return { start: clock(start), finish: clock(new Date(start.getTime() + Math.round(duration) * 1000)) };
}

export function buildShareCardModel(input: ShareInput, options: ShareOptions): ShareCardModel {
  const { width, height } = SHARE_SIZES[options.size];
  const splits = options.showSplits ? computeSplits(input.summary, input.series) : null;
  return {
    width, height, size: options.size,
    theme: COLOR_THEMES[options.theme],
    backdrop: options.background,
    title: options.title ?? (input.matchedWorkout?.title.trim() || DEFAULT_TITLE),
    date: formatShareDate(input.localDate, input.startTime),
    hero: options.hero.map((metric) => metricView(metric, input)),
    secondary: options.secondary.flatMap((metric) => {
      const view = metric === null ? null : metricView(metric, input);
      return view && view.value !== "—" ? [view] : [];
    }),
    // Filled by the Splits and Route Shape tickets.
    splits,
    moment: buildMoment(input, splits),
    route: options.showRoute ? input.routeShape?.points ?? null : null,
    brandMark: options.showBrandMark ? BRAND_MARK : null,
    map: options.mapContext && SHARE_STYLE_MAP_CONTEXT[options.style] && input.mapImage && input.routeShape && options.showRoute
      ? { image: input.mapImage, fade: options.mapFade, roundness: options.mapRoundness }
      : null,
    timeOfDay: formatTimeOfDay(input.startTime, input.summary),
    plate: options.showRoute && options.background !== "theme" && options.routeBackdrop > 0 ? { opacity: options.routeBackdrop, roundness: options.mapRoundness } : null,
  };
}
