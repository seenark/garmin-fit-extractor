import { useLayoutEffect, useRef, type PointerEvent, type ReactNode } from "react";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { backAction, resolveParentPath } from "../../lib/back";
import { releaseDecision, rubberband, spring, VelocityTracker } from "../../lib/motion";
import { previousPath } from "../../lib/nav-history";

const ENTER = { damping: 1, response: 0.4 };
const LEAVE = { damping: 1, response: 0.36 };
/** A press on the top bar becomes a drag after this many px of downward travel. */
const SLOP = 6;
/** A finger that rested this long before lifting carries no flick. */
const REST_MS = 100;
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Props {
  /** Where "ยกเลิก" and a downward drag lead: the parent route's search. */
  search: object;
  testId: string;
  label?: string;
  closeLabel?: string;
  center?: ReactNode;
  trailing?: ReactNode;
  children: ReactNode;
}

/**
 * The Share editor's modal frame. It slides up from the bottom when the run page is right behind it (a direct load just appears),
 * and leaves the way it came: "ยกเลิก" or a pull down on the top bar slides it away, then the single back rule runs.
 */
export function ShareModal({ search, testId, label = "แชร์โซเชียล", closeLabel = "ยกเลิก", center, trailing, children }: Props) {
  const router = useRouter();
  const { parent, params } = useRouterState({
    select: state => {
      const leaf = state.matches.at(-1);
      return { parent: leaf?.staticData.parent, params: (leaf?.params ?? {}) as Record<string, string> };
    },
  });
  const root = useRef<HTMLDivElement>(null);
  const motion = useRef({ y: 0, stop: () => {}, leaving: false });
  const drag = useRef<{ id: number; startY: number; active: boolean; tracker: VelocityTracker; lastT: number } | null>(null);

  const height = () => root.current?.offsetHeight ?? window.innerHeight;
  function place(y: number) {
    motion.current.y = y;
    if (root.current) root.current.style.transform = y === 0 ? "" : `translate3d(0,${y}px,0)`;
  }
  function run(to: number, options: { damping: number; response: number }, velocity = 0, onDone?: () => void) {
    motion.current.stop();
    motion.current.stop = spring({ from: motion.current.y, to, velocity, ...options, onUpdate: place, onDone });
  }
  function goBack() {
    if (!parent) return;
    if (backAction(previousPath(router.history), resolveParentPath(parent.to, params)) === "history") router.history.back();
    else void router.navigate({ to: parent.to, params, search, replace: true } as never);
  }
  function dismiss(velocity = 0) {
    const m = motion.current;
    if (m.leaving) return;
    m.leaving = true;
    if (reducedMotion()) { goBack(); return; }
    run(height(), LEAVE, velocity, goBack);
  }

  useLayoutEffect(() => {
    const m = motion.current;
    const fromRun = parent !== undefined && previousPath(router.history) === resolveParentPath(parent.to, params);
    if (fromRun && !reducedMotion()) { place(height()); run(0, ENTER); }
    return () => m.stop();
  }, []);

  // The press starts on the bar, but the finger quickly leaves it: moves and the release are followed on the window.
  function down(event: PointerEvent<HTMLElement>) {
    if (motion.current.leaving || drag.current || (event.pointerType === "mouse" && event.button !== 0)) return;
    motion.current.stop();
    const bar = event.currentTarget;
    const tracker = new VelocityTracker();
    const t = performance.now();
    tracker.add(event.clientY, t);
    const g = { id: event.pointerId, startY: event.clientY - motion.current.y, active: false, tracker, lastT: t };
    drag.current = g;
    const move = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== g.id) return;
      const dy = e.clientY - g.startY;
      if (!g.active) {
        if (dy < SLOP) return;
        g.active = true;
        g.startY = e.clientY;
        g.tracker.reset();
        bar.setPointerCapture(e.pointerId);
      }
      g.lastT = performance.now();
      g.tracker.add(e.clientY, g.lastT);
      const offset = e.clientY - g.startY;
      place(offset >= 0 ? offset : -rubberband(-offset, height()));
    };
    const end = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== g.id) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      drag.current = null;
      if (!g.active) return;
      const velocity = performance.now() - g.lastT > REST_MS ? 0 : g.tracker.velocity();
      if (e.type !== "pointercancel" && releaseDecision({ position: motion.current.y, velocity, size: height() }) === "commit") dismiss(velocity);
      else if (reducedMotion()) place(0);
      else run(0, LEAVE, velocity);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }

  return <div ref={root} className="share-editor" role="dialog" aria-modal="true" aria-label={label} data-testid={testId}>
    <div className="share-topbar" onPointerDown={down}>
      <button type="button" className="quiet share-cancel" onClick={() => dismiss()}>{closeLabel}</button>
      <div className="share-top-center">{center}</div>
      <div className="share-top-end">{trailing}</div>
    </div>
    {children}
  </div>;
}
