export type SpringState = { x: number; v: number };

export type SpringOptions = {
  from: number;
  to: number;
  velocity?: number;
  damping?: number;
  response?: number;
  onUpdate: (x: number) => void;
  onDone?: () => void;
};

const SUBSTEPS = 4;
const MAX_FRAME = 0.032;

/** Advances a spring by `dt` seconds: semi-implicit Euler, 4 substeps. */
export function stepSpring(
  state: SpringState,
  to: number,
  dt: number,
  damping: number,
  response: number,
): SpringState {
  const k = (2 * Math.PI / response) ** 2;
  const c = (4 * Math.PI * damping) / response;
  const h = dt / SUBSTEPS;
  let { x, v } = state;
  for (let i = 0; i < SUBSTEPS; i++) {
    v += (-k * (x - to) - c * v) * h;
    x += v * h;
  }
  return { x, v };
}

export function isSettled(state: SpringState, from: number, to: number): boolean {
  const span = Math.max(1, Math.abs(to - from));
  return Math.abs(state.v) < 0.02 * span && Math.abs(state.x - to) < 0.002 * span;
}

/** Runs a spring on requestAnimationFrame. Returns a cancel function. */
export function spring({
  from,
  to,
  velocity = 0,
  damping = 1,
  response = 0.35,
  onUpdate,
  onDone,
}: SpringOptions): () => void {
  let state: SpringState = { x: from, v: velocity };
  let last = performance.now();
  let id = 0;
  const frame = (now: number) => {
    const dt = Math.min(MAX_FRAME, Math.max(0, (now - last) / 1000));
    last = now;
    state = stepSpring(state, to, dt, damping, response);
    if (isSettled(state, from, to)) {
      onUpdate(to);
      onDone?.();
      return;
    }
    onUpdate(state.x);
    id = requestAnimationFrame(frame);
  };
  id = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(id);
}

/** Distance (px) a release at `v` px/s would coast, with deceleration rate `d`. */
export const project = (v: number, d = 0.998): number => ((v / 1000) * d) / (1 - d);

/** Resistance past an edge: `overshoot` px of drag in a `dim` px view. */
export const rubberband = (overshoot: number, dim: number, c = 0.55): number =>
  (overshoot * dim * c) / (dim + c * Math.abs(overshoot));

export type PointerSample = readonly [position: number, time: number];

const VELOCITY_SAMPLES = 5;

export class VelocityTracker {
  private samples: PointerSample[] = [];

  reset(): void {
    this.samples = [];
  }

  /** `time` in milliseconds. */
  add(position: number, time: number): void {
    this.samples.push([position, time]);
    if (this.samples.length > VELOCITY_SAMPLES) this.samples.shift();
  }

  /** px/s across the retained samples. */
  velocity(): number {
    return velocityOf(this.samples);
  }
}

export function velocityOf(samples: readonly PointerSample[]): number {
  if (samples.length < 2) return 0;
  const [a, t1] = samples[0];
  const [b, t2] = samples[samples.length - 1];
  return t2 > t1 ? ((b - a) / (t2 - t1)) * 1000 : 0;
}

export type Release = { position: number; velocity: number; size: number; decel?: number };

/** Whether a drag that ends here should complete (`commit`) or snap back. */
export function releaseDecision({ position, velocity, size, decel = 0.998 }: Release): "commit" | "cancel" {
  const half = size / 2;
  if (velocity > 0 && position + project(velocity, decel) > half) return "commit";
  if (velocity >= 0 && position > half) return "commit";
  return "cancel";
}
