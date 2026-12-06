import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import "./ruler-dial.css";

/** Pixels per unit of the 0..100 scale; sets how far a drag moves the value. */
const PX = 6;
const MAX = 100;
const DOUBLE_TAP_MS = 300;
const TAP_SLOP_PX = 4;
const clamp = (value: number) => Math.min(MAX, Math.max(0, value));
const ticks = Array.from({ length: MAX / 5 + 1 }, (_, i) => i * 5);

interface Props {
  label: string;
  /** 0..100, continuous. */
  value: number;
  defaultValue: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}

/** Photos-style ruler: the scale slides under a fixed needle. Drag, arrow keys, or double-tap to reset. */
export function RulerDial({ label, value, defaultValue, disabled = false, onChange }: Props) {
  const drag = useRef<{ x: number; value: number; moved: boolean } | null>(null);
  const lastTap = useRef(0);
  const shown = Math.round(value);

  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, value, moved: false };
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start) return;
    const dx = event.clientX - start.x;
    if (Math.abs(dx) > TAP_SLOP_PX) start.moved = true;
    if (start.moved) onChange(clamp(start.value - dx / PX));
  };
  const up = () => {
    const start = drag.current;
    drag.current = null;
    if (!start || start.moved) return;
    const now = performance.now();
    if (now - lastTap.current < DOUBLE_TAP_MS) { lastTap.current = 0; onChange(defaultValue); } else lastTap.current = now;
  };
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10 }[event.key];
    const next = step !== undefined ? Math.round(value) + step : event.key === "Home" ? 0 : event.key === "End" ? MAX : null;
    if (next === null) return;
    event.preventDefault();
    onChange(clamp(next));
  };

  return <div className="ruler-dial" role="slider" aria-label={label} aria-valuemin={0} aria-valuemax={MAX} aria-valuenow={shown}
    aria-disabled={disabled || undefined} tabIndex={disabled ? -1 : 0} data-disabled={disabled || undefined}
    onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; }} onKeyDown={key}>
    <span className="ruler-dial-label">{label}</span>
    <span className="ruler-dial-value" aria-hidden="true">{shown}</span>
    <div className="ruler-dial-strip">
      <svg className="ruler-dial-track" width={MAX * PX} height="28" viewBox={`0 0 ${MAX * PX} 28`} aria-hidden="true" style={{ transform: `translateX(${-value * PX}px)` }}>
        {ticks.map((tick) => <line key={tick} x1={tick * PX} x2={tick * PX} y1={tick % 25 === 0 ? 2 : 8} y2={tick % 25 === 0 ? 20 : 16} />)}
        <circle className="ruler-dial-default" cx={defaultValue * PX} cy="25" r="2" />
      </svg>
      <span className="ruler-dial-needle" aria-hidden="true" />
    </div>
  </div>;
}
