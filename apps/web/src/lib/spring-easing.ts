import { stepSpring, type SpringState } from "./motion";

const FRAME = 1 / 60;
const SUBFRAMES = 4;
const MAX_SECONDS = 2;

/** A spring's 0 to 1 response as a CSS `linear()` easing plus the time it takes to settle, so a transition can use the same curve as a spring. */
export function springEasing(damping: number, response: number): { easing: string; duration: number } {
  const stops = [0];
  let state: SpringState = { x: 0, v: 0 };
  let time = 0;
  while (time < MAX_SECONDS) {
    for (let i = 0; i < SUBFRAMES; i++) state = stepSpring(state, 1, FRAME / SUBFRAMES, damping, response);
    time += FRAME;
    stops.push(state.x);
    if (Math.abs(1 - state.x) < 0.002 && Math.abs(state.v) < 0.02) break;
  }
  stops[stops.length - 1] = 1;
  return { easing: `linear(${stops.map(stop => +stop.toFixed(4)).join(", ")})`, duration: Math.round(time * 1000) };
}
