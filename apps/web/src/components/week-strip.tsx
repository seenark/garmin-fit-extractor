import { useImperativeHandle, useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent, type Ref } from "react";
import { WEEKDAYS, addDays, dayLabel, weekDays, type DayInfo } from "../lib/calendar-model";
import { dragAxis, pageTarget } from "../lib/calendar-swipe";
import { RaceFlag, raceFlagLabel, type DayRaces } from "./races/day-events";
import { VelocityTracker, spring } from "../lib/motion";

const MAX_DOTS = 3;
/** A finger that rested this long before lifting carries no flick. */
const REST_MS = 100;
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Drag { id: number; x0: number; y0: number; live: boolean; tracker: VelocityTracker; lastT: number }

/** Lets the page play the strip's page turn for a jump it decides itself, such as วันนี้. */
export interface WeekStripHandle {
  /** Spring to the next (+1) or previous (-1) week, then run `commit` in place of onPage. */
  slide: (delta: -1 | 1, commit: () => void) => void;
}

interface WeekStripProps {
  ref?: Ref<WeekStripHandle>;
  /** Monday of the week shown in the middle. */
  start: string;
  selected: string;
  today: string;
  info: (day: string) => DayInfo;
  races: (day: string) => DayRaces;
  onSelect: (day: string) => void;
  /** A swipe settled on the next (+1) or previous (-1) week. */
  onPage: (delta: -1 | 1) => void;
}

/**
 * Three weeks side by side (previous, shown, next) in a track one screen wide. A sideways drag moves the track 1:1 once it passes 10px;
 * on release the flick is projected and the track springs to the nearest week. The release of a drag is never a tap on a day.
 */
export function WeekStrip({ ref, start, selected, today, info, races, onSelect, onPage }: WeekStripProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const x = useRef(0);
  const drag = useRef<Drag | null>(null);
  const settling = useRef(false);
  const stop = useRef<() => void>(() => {});
  const swallowClick = useRef(false);

  const paint = (px: number) => {
    x.current = px;
    if (track.current) track.current.style.transform = `translate3d(calc(-33.3333% + ${px}px),0,0)`;
  };
  // The week changed (a swipe landed, วันนี้, a key, a month tap): the shown week is the middle one again.
  useLayoutEffect(() => { stop.current(); settling.current = false; paint(0); }, [start]);
  useLayoutEffect(() => () => stop.current(), []);

  function settle(target: -1 | 0 | 1, velocity: number, commit?: () => void) {
    const width = wrap.current?.offsetWidth ?? 0;
    const to = -target * width;
    const done = () => { if (target === 0) { settling.current = false; paint(0); } else (commit ?? (() => onPage(target as -1 | 1)))(); };
    settling.current = true;
    if (reducedMotion()) { paint(to); done(); return; }
    stop.current = spring({ from: x.current, to, velocity, damping: 1, response: 0.32, onUpdate: paint, onDone: done });
  }

  useImperativeHandle(ref, () => ({
    slide: (delta, commit) => {
      if (settling.current) { stop.current(); settling.current = false; }
      settle(delta, 0, commit);
    },
  }));

  const down = (event: PointerEvent) => {
    if (settling.current || (event.pointerType === "mouse" && event.button !== 0)) return;
    const tracker = new VelocityTracker();
    tracker.add(event.clientX, event.timeStamp);
    drag.current = { id: event.pointerId, x0: event.clientX, y0: event.clientY, live: false, tracker, lastT: event.timeStamp };
  };
  const move = (event: PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    if (!d.live) {
      const axis = dragAxis(event.clientX - d.x0, event.clientY - d.y0);
      if (axis === null) return;
      if (axis === "y") { drag.current = null; return; }
      d.live = true;
      d.x0 = event.clientX; // the strip starts under the finger, not 10px ahead of it
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    d.tracker.add(event.clientX, event.timeStamp);
    d.lastT = event.timeStamp;
    paint(event.clientX - d.x0);
  };
  const up = (event: PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    drag.current = null;
    if (!d.live) return;
    swallowClick.current = true;
    setTimeout(() => { swallowClick.current = false; });
    const width = wrap.current?.offsetWidth ?? 0;
    const velocity = event.type === "pointercancel" || event.timeStamp - d.lastT > REST_MS ? 0 : d.tracker.velocity();
    settle(event.type === "pointercancel" ? 0 : pageTarget(x.current, velocity, width), velocity);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    onSelect(addDays(selected, step));
    requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-cal-day][aria-pressed='true']")?.focus());
  };

  return <div ref={wrap} className="cal-weeks" role="group" aria-label="สัปดาห์นี้" onKeyDown={onKeyDown}
    onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
    onClickCapture={event => { if (swallowClick.current) { event.stopPropagation(); event.preventDefault(); swallowClick.current = false; } }}>
    <div ref={track} className="cal-weeks-track">
      {[-7, 0, 7].map(offset => {
        const first = addDays(start, offset);
        const current = offset === 0;
        return <div key={first} className="cal-week" data-current={current || undefined} aria-hidden={!current || undefined} inert={!current}>
          {weekDays(first).map((day, i) => {
            const d = info(day);
            const isSel = day === selected;
            const dots = d.marks.filter(m => m.kind !== "Rest");
            const race = races(day);
            return <button key={day} type="button" className="cal-day-btn" data-cal-day data-selected={isSel || undefined} data-today={day === today || undefined}
              aria-pressed={isSel} aria-current={day === today ? "date" : undefined} aria-label={dayLabel(day, d, today, isSel) + raceFlagLabel(race)} tabIndex={isSel ? 0 : -1} onClick={() => onSelect(day)}>
              <span className="cal-wd" aria-hidden="true">{WEEKDAYS[i]}</span>
              <span className="cal-num" aria-hidden="true">{Number(day.slice(8))}</span>
              <span className="cal-dots" aria-hidden="true">
                {dots.slice(0, MAX_DOTS).map(m => <i key={m.key} data-done={m.done || undefined} />)}
                {dots.length > MAX_DOTS ? <span className="cal-more">+</span> : null}
              </span>
              {race.count ? <RaceFlag races={race} /> : null}
            </button>;
          })}
        </div>;
      })}
    </div>
  </div>;
}
