// The video's clock as pure data: how long each card plays, when its steps advance and where the cross-fades sit. The encoder only asks `frameAt`.
import type { WrapFrame } from "./cards/contract";

/** Length of an ordinary card including the cross-fade tail: a still of its own, then the fade. */
export const ORDINARY_SECONDS = 6;
/** Every interactive step (and the opening state) gets one slot: a draw animation, then a still. */
export const STEP_SLOT_SECONDS = 3;
export const CROSSFADE_SECONDS = 0.3;
/** An ordinary card draws in over this long (the player's intro). */
const INTRO_SECONDS = 2;
/** A step draws in over this long at the start of its slot. */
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

const cardSeconds = ({ steps }: TimelineCard) => (steps === 0 ? ORDINARY_SECONDS : (steps + 1) * STEP_SLOT_SECONDS + CROSSFADE_SECONDS);

/** Cards -> back-to-back entries that overlap by one cross-fade each, which only ever covers a card's tail after its last still. No cap: the story is as long as its cards need. */
export function storyTimeline(cards: readonly TimelineCard[]): Timeline {
  const entries: TimelineEntry[] = [];
  let start = 0;
  for (const [index, card] of cards.entries()) {
    const duration = cardSeconds(card);
    entries.push({ index, steps: card.steps, start, duration });
    start += duration - CROSSFADE_SECONDS;
  }
  const last = entries[entries.length - 1];
  return { entries, total: last ? last.start + last.duration : 0 };
}

/** The card's own frame `local` seconds in (clamped to its length): an ordinary card draws in then holds; an interactive card reaches step k at 3k s, drawing for 1 s then holding. */
export function cardFrame(entry: TimelineEntry, local: number): WrapFrame {
  const t = Math.min(Math.max(local, 0), entry.duration);
  if (entry.steps === 0) return { progress: Math.min(1, t / INTRO_SECONDS), step: 0 };
  const step = Math.min(entry.steps, Math.floor(t / STEP_SLOT_SECONDS));
  return { progress: Math.min(1, (t - step * STEP_SLOT_SECONDS) / STEP_DRAW_SECONDS), step };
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
