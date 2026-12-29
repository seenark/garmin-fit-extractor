// Year Cover: the year counts up over the runner's photo, then settles to make room for the totals. Pure: no DOM, no I/O.
import type { WrapInput } from "./cards/contract";
import { yearFacts, type WrapTotals } from "./model";
import type { PhotoClipOptions } from "./options";

const YEARS_BACK = 10;
const SETTLE_SECONDS = 1.2;
const HOLD_SECONDS = 1.2;

export interface CoverStory { year: number; totals: WrapTotals }

export interface CoverMoment {
  /** The year shown. */
  year: number;
  /** Opacity of the year and the line above it. */
  alpha: number;
  /** 0..1: how far the year has moved up to make room. */
  lift: number;
  /** Opacity of the totals. */
  totals: number;
}

/** Null when the year has no runs. */
export function buildCover(input: WrapInput): CoverStory | null {
  const { totals } = yearFacts(input);
  return totals.runCount > 0 ? { year: input.year, totals } : null;
}

const clamp = (value: number) => Math.max(0, Math.min(1, value));

export function coverAt(story: CoverStory, { seconds }: Pick<PhotoClipOptions, "seconds">, at: number): CoverMoment {
  const settled = seconds - HOLD_SECONDS;
  const counted = settled - SETTLE_SECONDS;
  const count = 1 - (1 - clamp(at / counted)) ** 2;
  const settle = clamp((at - counted) / SETTLE_SECONDS);
  return {
    year: story.year - YEARS_BACK + Math.round(YEARS_BACK * count),
    alpha: 0.35 + 0.65 * count,
    lift: 1 - (1 - settle) ** 3,
    totals: clamp((settle - 0.4) / 0.6),
  };
}

const format = (value: number) => value.toLocaleString("en-US");

/** The three totals as the picture words them. */
export function coverFigures({ distanceMeters, runCount, timerSeconds }: WrapTotals): { value: string; label: string }[] {
  return [
    { value: format(Math.round(distanceMeters / 1000)), label: "กม." },
    { value: format(runCount), label: "ครั้ง" },
    { value: format(Math.floor(timerSeconds / 3600)), label: "ชั่วโมง" },
  ];
}
