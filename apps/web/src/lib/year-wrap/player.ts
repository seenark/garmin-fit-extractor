// The story player as a pure state machine. The component feeds it ticks and taps; it knows nothing of React, time sources or the DOM.

/** An ordinary card holds this long after its intro before the story moves on. */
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
  paused: boolean;
}

export type PlayerAction =
  | { type: "tick"; dt: number }
  | { type: "next" }
  | { type: "prev" }
  | { type: "pause" }
  | { type: "resume" };

export const INITIAL_PLAYER: PlayerState = { index: 0, step: 0, elapsed: 0, paused: false };

/** `steps[i]` is the `steps` of card i (0 = ordinary). */
export function reducePlayer(previous: PlayerState, action: PlayerAction, steps: readonly number[]): PlayerState {
  if (steps.length === 0) return previous;
  const last = steps.length - 1;
  // The card list can shrink under a running player (a card was hidden).
  const state = previous.index > last ? { ...previous, index: last, step: 0, elapsed: 0 } : previous;
  const own = steps[state.index]!;
  switch (action.type) {
    case "pause": return state.paused ? state : { ...state, paused: true };
    case "resume": return state.paused ? { ...state, paused: false } : state;
    case "tick": {
      if (state.paused) return state;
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
