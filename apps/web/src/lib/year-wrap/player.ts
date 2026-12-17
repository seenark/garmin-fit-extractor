// The story player as a pure state machine. The component feeds it ticks and taps; it knows nothing of React, time sources or the DOM.
// An ordinary card auto-advances once 5 s have passed since the card started (its draw-in is part of that time).

/** An ordinary card stays this long, counted from when it starts, before the story moves on. */
export const AUTO_ADVANCE_MS = 5000;
/** An ordinary card draws in over this long. */
export const INTRO_MS = 2000;
/** An interactive card draws each step in over this long. */
export const STEP_MS = 1000;
/** A press held longer than this pauses the story instead of tapping. */
export const HOLD_MS = 200;

export interface PlayerState {
  /** Which card. */
  index: number;
  /** Which tap step of an interactive card (0 on an ordinary card). */
  step: number;
  /** Milliseconds spent on the current card, or on the current step of an interactive card. */
  elapsed: number;
  /** Why the clock is stopped. The story runs only while this is empty. */
  holds: readonly PauseReason[];
}

/** `hold`: a press held on a tap zone. `sheet`: the settings sheet is open. `video`: a video is rendering. `loading`: fonts or maps are not ready. */
export type PauseReason = "hold" | "sheet" | "video" | "loading";

export type PlayerAction =
  | { type: "tick"; dt: number }
  | { type: "next" }
  | { type: "prev" }
  | { type: "pause"; reason: PauseReason }
  | { type: "resume"; reason: PauseReason };

/** Starts paused: nothing is drawn until the component reports it is ready. */
export const INITIAL_PLAYER: PlayerState = { index: 0, step: 0, elapsed: 0, holds: ["loading"] };

export const isPaused = (state: PlayerState): boolean => state.holds.length > 0;

/** Whether a tick could change anything: false when paused, on an interactive card whose step has drawn in, and on the finished last card. */
export function clockRuns(state: PlayerState, steps: readonly number[]): boolean {
  if (steps.length === 0 || isPaused(state)) return false;
  const index = Math.min(state.index, steps.length - 1);
  const ordinary = steps[index] === 0;
  return state.elapsed < (ordinary ? AUTO_ADVANCE_MS : STEP_MS) || (ordinary && index < steps.length - 1);
}

/** `steps[i]` is the `steps` of card i (0 = ordinary). */
export function reducePlayer(previous: PlayerState, action: PlayerAction, steps: readonly number[]): PlayerState {
  if (steps.length === 0) return previous;
  const last = steps.length - 1;
  // The card list can shrink under a running player (a card was hidden).
  const state = previous.index > last ? { ...previous, index: last, step: 0, elapsed: 0 } : previous;
  const own = steps[state.index]!;
  switch (action.type) {
    case "pause": return state.holds.includes(action.reason) ? state : { ...state, holds: [...state.holds, action.reason] };
    case "resume": return state.holds.includes(action.reason) ? { ...state, holds: state.holds.filter((reason) => reason !== action.reason) } : state;
    case "tick": {
      if (isPaused(state)) return state;
      const limit = own === 0 ? AUTO_ADVANCE_MS : STEP_MS;
      const elapsed = state.elapsed + action.dt;
      if (own === 0 && elapsed >= AUTO_ADVANCE_MS && state.index < last) return { ...state, index: state.index + 1, step: 0, elapsed: 0 };
      const capped = Math.min(elapsed, limit);
      return capped === state.elapsed ? state : { ...state, elapsed: capped };
    }
    case "next":
      if (state.step < own) return { ...state, step: state.step + 1, elapsed: 0 };
      return state.index < last ? { ...state, index: state.index + 1, step: 0, elapsed: 0 } : state;
    case "prev":
      if (state.step > 0) return { ...state, step: state.step - 1, elapsed: 0 };
      return { ...state, index: Math.max(0, state.index - 1), step: 0, elapsed: 0 };
  }
}

/** The 0..1 draw-in position of the current card (or step), as `WrapFrame.progress`. */
export function frameProgress(state: PlayerState, steps: readonly number[]): number {
  const length = steps[Math.min(state.index, steps.length - 1)] === 0 ? INTRO_MS : STEP_MS;
  return Math.min(1, state.elapsed / length);
}

/** How full segment `i` of the progress bar is: finished cards full, upcoming empty, the current one by its clock or its steps. */
export function segmentFill(state: PlayerState, i: number, steps: readonly number[]): number {
  if (i < state.index) return 1;
  if (i > state.index) return 0;
  const own = steps[i] ?? 0;
  return own === 0 ? Math.min(1, state.elapsed / AUTO_ADVANCE_MS) : (state.step + 1) / (own + 1);
}
