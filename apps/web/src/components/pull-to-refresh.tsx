import { useEffect, useRef, useState, type ReactNode } from "react";
import { useOffline } from "../lib/offline";
import { deriveSyncState, syncButtonView } from "../lib/sync-state";
import { useGarminConnection, useLatestSync } from "./garmin-sync";
import { startIncrementalSync } from "./garmin-sync-button";
import "../pull-to-refresh.css";

const THRESHOLD = 70;
const MAX_PULL = 120;
const HOLD = 52;
const RESISTANCE = 0.5;
const START_SLOP = 8;
const MIN_SPIN_MS = 500;
const NOTE_MS = 2000;

/**
 * What a pull does, from the same state the Garmin button reads: sync when ready, otherwise only reload;
 * offline neither syncs nor reloads. Returns the short note to announce, if any.
 */
function usePullAction(reload: () => Promise<void> | void) {
  const connection = useGarminConnection();
  const { latest, setLatest } = useLatestSync();
  const { offline, reason } = useOffline();
  const run = async (): Promise<string | null> => {
    if (offline) return reason ?? null;
    const state = deriveSyncState(connection, latest, Date.now());
    const note = state.kind === "cooldown" ? syncButtonView(state, Date.now()).hint : null;
    if (state.kind === "ready") await startIncrementalSync(setLatest).catch(() => {});
    await reload();
    return note;
  };
  const ref = useRef(run);
  ref.current = run;
  return ref;
}

/** iOS-style pull-to-refresh for pages that scroll the document: standalone PWAs have none of their own. */
export function PullToRefresh({ reload, children }: { reload: () => Promise<void> | void; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const action = usePullAction(reload);
  const [note, setNote] = useState("");

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let start: { x: number; y: number; id: number } | null = null;
    let pulling = false;
    let busy = false;
    let noteTimer = 0;

    const set = (pull: number, phase: "drag" | "hold" | "settle") => {
      el.style.setProperty("--ptr", String(pull));
      el.style.setProperty("--ptr-progress", String(Math.min(1, pull / THRESHOLD)));
      el.dataset.phase = phase;
      el.toggleAttribute("data-live", pull > 0 || phase !== "settle");
    };
    const settle = () => {
      set(0, "settle");
      if (reduced.matches) el.removeAttribute("data-live");
    };
    const blocked = () => busy || document.querySelector('[role="dialog"]') !== null;

    const onStart = (event: TouchEvent) => {
      start = null;
      pulling = false;
      if (event.touches.length !== 1 || blocked() || window.scrollY > 0) return;
      const touch = event.touches[0];
      start = { x: touch.clientX, y: touch.clientY, id: touch.identifier };
    };
    const onMove = (event: TouchEvent) => {
      if (!start) return;
      const touch = [...event.touches].find(t => t.identifier === start!.id);
      if (!touch || event.touches.length !== 1) { start = null; if (pulling) settle(); pulling = false; return; }
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (!pulling) {
        // The first clear movement decides: sideways or upward belongs to the page, downward at the top is ours.
        if (Math.abs(dx) > START_SLOP && Math.abs(dx) > Math.abs(dy)) { start = null; return; }
        if (dy < -START_SLOP) { start = null; return; }
        if (dy < START_SLOP) return;
        if (window.scrollY > 0) { start = null; return; }
        pulling = true;
      }
      if (event.cancelable) event.preventDefault();
      set(Math.min(MAX_PULL, Math.max(0, dy * RESISTANCE)), "drag");
    };
    const onEnd = async () => {
      if (!pulling) { start = null; return; }
      const pull = Number(el.style.getPropertyValue("--ptr"));
      start = null;
      pulling = false;
      if (pull < THRESHOLD) { settle(); return; }
      busy = true;
      set(HOLD, "hold");
      const began = Date.now();
      let message: string | null = null;
      try { message = await action.current(); } catch { message = null; }
      const rest = MIN_SPIN_MS - (Date.now() - began);
      if (rest > 0) await new Promise(done => window.setTimeout(done, rest));
      busy = false;
      settle();
      if (message) {
        setNote(message);
        window.clearTimeout(noteTimer);
        noteTimer = window.setTimeout(() => setNote(""), NOTE_MS);
      }
    };
    const onCancel = () => { if (pulling) settle(); start = null; pulling = false; };
    const onTransitionEnd = (event: TransitionEvent) => {
      if (event.target === el.lastElementChild && el.dataset.phase === "settle") el.removeAttribute("data-live");
    };

    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchmove", onMove, { passive: false });
    document.addEventListener("touchend", onEnd);
    document.addEventListener("touchcancel", onCancel);
    el.addEventListener("transitionend", onTransitionEnd);
    return () => {
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", onCancel);
      el.removeEventListener("transitionend", onTransitionEnd);
      window.clearTimeout(noteTimer);
    };
  }, [action]);

  return <div ref={root} className="ptr" data-phase="settle">
    <div className="ptr-indicator" aria-hidden="true"><span className="ptr-spinner" /></div>
    <p className="ptr-note" role="status" aria-live="polite" data-testid="ptr-note">{note}</p>
    <div className="ptr-content">{children}</div>
  </div>;
}
