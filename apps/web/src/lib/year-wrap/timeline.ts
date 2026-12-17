// The video's clock as pure data: how long each card plays, when its steps advance and where the cross-fades sit. The encoder only asks `frameAt`.
import type { WrapFrame } from "./cards/contract";

export const ORDINARY_SECONDS = 4;
export const INTERACTIVE_MIN_SECONDS = 6;
export const INTERACTIVE_MAX_SECONDS = 8;
/** Seconds each interactive step gets, before the card is clamped to its min and max. */
export const INTERACTIVE_STEP_SECONDS = 1.5;
export const CROSSFADE_SECONDS = 0.3;
export const TOTAL_CAP_SECONDS = 75;
/** Compression never takes a card below this. */
export const MIN_CARD_SECONDS = 2;
/** An ordinary card draws in over this long (the player's intro), or half its length if shorter. */
const INTRO_SECONDS = 2;
/** A step draws in over this long, or its whole slot if shorter. */
const STEP_DRAW_SECONDS = 1;

export interface TimelineEntry {
  /** Index into the story's card list. */
  index: number;
  steps: number;
  start: number;
  duration: number;
}

export interface Timeline { entries: readonly TimelineEntry[]; total: number }

/** One card as the timeline sees it. */
export interface TimelineCard { steps: number }

const naturalSeconds = ({ steps }: TimelineCard) => steps === 0
  ? ORDINARY_SECONDS
  : Math.min(INTERACTIVE_MAX_SECONDS, Math.max(INTERACTIVE_MIN_SECONDS, (steps + 1) * INTERACTIVE_STEP_SECONDS));

/** Cards -> back-to-back entries that overlap by one cross-fade each. Over the cap, durations shrink in proportion (never below `MIN_CARD_SECONDS`). */
export function storyTimeline(cards: readonly TimelineCard[]): Timeline {
  if (cards.length === 0) return { entries: [], total: 0 };
  const overlap = (cards.length - 1) * CROSSFADE_SECONDS;
  const natural = cards.map(naturalSeconds);
  const sum = natural.reduce((a, b) => a + b, 0);
  const scale = sum - overlap > TOTAL_CAP_SECONDS ? (TOTAL_CAP_SECONDS + overlap) / sum : 1;
  const entries: TimelineEntry[] = [];
  let start = 0;
  for (const [index, card] of cards.entries()) {
    const duration = scale === 1 ? natural[index]! : Math.max(MIN_CARD_SECONDS, natural[index]! * scale);
    entries.push({ index, steps: card.steps, start, duration });
    start += duration - CROSSFADE_SECONDS;
  }
  const last = entries[entries.length - 1]!;
  return { entries, total: last.start + last.duration };
}

/** The card's own frame `local` seconds in (clamped to its length): an ordinary card draws in then holds; an interactive card reaches step k at k equal slots. */
export function cardFrame(entry: TimelineEntry, local: number): WrapFrame {
  const t = Math.min(Math.max(local, 0), entry.duration);
  if (entry.steps === 0) return { progress: Math.min(1, t / Math.min(INTRO_SECONDS, entry.duration / 2)), step: 0 };
  const slot = entry.duration / (entry.steps + 1);
  const step = Math.min(entry.steps, Math.floor(t / slot));
  return { progress: Math.min(1, (t - step * slot) / Math.min(STEP_DRAW_SECONDS, slot)), step };
}

export interface TimelineMoment {
  from: { index: number; frame: WrapFrame };
  /** The next card while a cross-fade runs; `alpha` is how much of it shows (0..1). */
  to: { index: number; frame: WrapFrame } | null;
  alpha: number;
}

/** What to draw at `seconds` into the video. */
export function frameAt(timeline: Timeline, seconds: number): TimelineMoment {
  const { entries, total } = timeline;
  if (entries.length === 0) throw new Error("an empty story has no frames");
  const t = Math.min(Math.max(seconds, 0), total);
  // The newest card that has started; during its first CROSSFADE_SECONDS it fades in over the previous one.
  let i = entries.length - 1;
  while (i > 0 && entries[i]!.start > t) i--;
  const entry = entries[i]!;
  const previous = entries[i - 1];
  if (previous && t - entry.start < CROSSFADE_SECONDS) {
    return {
      from: { index: previous.index, frame: cardFrame(previous, t - previous.start) },
      to: { index: entry.index, frame: cardFrame(entry, t - entry.start) },
      alpha: (t - entry.start) / CROSSFADE_SECONDS,
    };
  }
  return { from: { index: entry.index, frame: cardFrame(entry, t - entry.start) }, to: null, alpha: 0 };
}
