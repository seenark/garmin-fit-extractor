import type { ShareInput } from "./model";
import { DEFAULT_SHARE_OPTIONS, type ShareOptions } from "./options";
import { loadAllShareStyles, type ShareRenderContext } from "./styles";
import type { RunSeriesPoint } from "../runs-types";

/** Tests render synchronously, so every style chunk is fetched once up front. */
export const loadedStyles = await loadAllShareStyles();

const point = (altitudeMeters: number | null): RunSeriesPoint => ({ elapsedSeconds: 0, distanceMeters: null, paceSecondsPerKm: null, heartRateBpm: null, powerWatts: null, cadenceStepsPerMinute: null, altitudeMeters });

export const baseInput: ShareInput = {
  revisionId: "revision-one", startTime: "2026-12-01T23:30:00Z", localDate: "2026-12-02",
  summary: { distanceMeters: 10001, timerTimeSeconds: 3661.4, elapsedTimeSeconds: 3700, movingTimeSeconds: null, averageSpeedMps: 2.7, averagePaceSecondsPerKm: 359.6, averageHeartRateBpm: 148.4, averagePowerWatts: null, averageCadenceStepsPerMinute: 172 },
  series: [[point(100), point(110), point(105), point(112)]],
  routeShape: null, matchedWorkout: null, raceName: null,
};
export const options = (patch: Partial<ShareOptions> = {}): ShareOptions => ({ ...DEFAULT_SHARE_OPTIONS, style: "minimal", ...patch });
/** Deterministic stand-in for canvas measurement: every grapheme-ish char is half an em wide. */
export const ctx: ShareRenderContext = { measure: (text, font) => [...text].length * font.size * .5, fontFaceCss: "" };

/** Every drawn text run with its font size, in document order. */
export function texts(svg: string): { text: string; size: number }[] {
  return [...svg.matchAll(/<text [^>]*font-size="([\d.]+)"[^>]*>([^<]*)<\/text>/g)].map((match) => ({ size: Number(match[1]), text: match[2]!.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">") }));
}
