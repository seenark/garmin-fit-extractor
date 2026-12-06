import { metricView, type MetricSource, type MetricView } from "./metrics";
import type { MapContextImage } from "./map-context";
import { SHARE_SIZES, type MapLevel, type ShareBackground, type ShareOptions, type ShareSize } from "./options";
import { SHARE_STYLE_MAP_CONTEXT } from "./styles";
import { COLOR_THEMES, type ColorTheme } from "./themes";
import { computeSplits } from "./splits";
import type { RunDetail } from "../runs-types";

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
  /** Set only when Map Context is on, the style supports it, there is a route and the map image is ready. */
  map: { image: MapContextImage; fade: MapLevel; roundness: MapLevel } | null;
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

export function buildShareCardModel(input: ShareInput, options: ShareOptions): ShareCardModel {
  const { width, height } = SHARE_SIZES[options.size];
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
    splits: options.showSplits ? computeSplits(input.summary, input.series) : null,
    route: options.showRoute ? input.routeShape?.points ?? null : null,
    brandMark: options.showBrandMark ? BRAND_MARK : null,
    map: options.mapContext && SHARE_STYLE_MAP_CONTEXT[options.style] && input.mapImage && input.routeShape && options.showRoute
      ? { image: input.mapImage, fade: options.mapFade, roundness: options.mapRoundness }
      : null,
  };
}
