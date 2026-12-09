import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { releaseDecision, rubberband, spring, VelocityTracker } from "../lib/motion";
import "../sheet.css";

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])';
const OPEN = { damping: 0.86, response: 0.34 };
const CLOSE = { damping: 1, response: 0.36 };
/** A body drag only claims the gesture after this many px of downward travel; less is a tap or the start of a scroll. */
const SLOP = 4;
/** A finger that rested this long before lifting carries no flick. */
const REST_MS = 100;
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const isField = (target: EventTarget | null) => target instanceof Element && target.closest("input,select,textarea") !== null;
const isControl = (target: EventTarget | null) => target instanceof Element && target.closest("button,a,input,select,textarea") !== null;

interface SheetProps {
  title: string;
  onClose: () => void;
  /** A function child receives `close`, which animates the sheet away and then calls `onClose`. */
  children: ReactNode | ((close: () => void) => ReactNode);
  testId?: string;
  /** Hide the header close button when the body already has its own cancel action. */
  closeButton?: boolean;
  /** Label of the header close button. */
  closeLabel?: string;
  /** "full": fills the phone screen (Settings). Default: sized to content. */
  size?: "full";
  /** Extra header content under the title row (a segmented control, a subtitle). Not part of the drag handle. */
  header?: ReactNode;
}

/** The one sheet: bottom sheet. Labelled dialog in a portal, background inert, focus trapped and returned to the opener. Springs open; dragged down, tapped outside or Escape to close. */
export function Sheet({ title, onClose, children, testId, closeButton = true, closeLabel = "ปิด", size, header }: SheetProps) {
  const titleId = useId();
  const backdrop = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  // Close on the click, not the press: closing on the press hands the following mousedown's focus to whatever lay under the backdrop.
  const pressedBackdrop = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const motion = useRef({ y: 0, stop: () => {}, closing: false });
  // Drag in progress: "pending" until a body gesture proves it is a downward pull at scroll top.
  const gesture = useRef<{ id: number; startY: number; mode: "grip" | "body"; active: boolean; tracker: VelocityTracker; lastT: number } | null>(null);

  const height = () => dialog.current?.offsetHeight ?? 0;
  function place(y: number) {
    const el = dialog.current;
    if (!el) return;
    motion.current.y = y;
    el.style.transform = y === 0 ? "" : `translate3d(0,${y}px,0)`;
    backdrop.current?.style.setProperty("--sheet-p", String(Math.max(0, Math.min(1, 1 - y / Math.max(1, height())))));
  }
  function animateTo(to: number, options: { damping: number; response: number }, velocity = 0, onDone?: () => void) {
    motion.current.stop();
    if (reducedMotion()) { place(to); onDone?.(); return; }
    motion.current.stop = spring({ from: motion.current.y, to, velocity, ...options, onUpdate: place, onDone });
  }
  function requestClose(velocity = 0) {
    if (motion.current.closing) return;
    motion.current.closing = true;
    if (reducedMotion()) { onCloseRef.current(); return; }
    animateTo(height(), CLOSE, velocity, () => onCloseRef.current());
  }

  useLayoutEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.current?.focus();
    const inerted = [...document.body.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el !== backdrop.current && !el.inert);
    for (const el of inerted) el.inert = true;
    const m = motion.current;
    if (!reducedMotion()) { place(height()); animateTo(0, OPEN); }
    return () => {
      m.stop();
      for (const el of inerted) el.inert = false;
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape") { event.stopPropagation(); requestClose(); return; }
    if (event.key !== "Tab" || !dialog.current) return;
    const items = [...dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(item => item.getClientRects().length > 0);
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) { event.preventDefault(); return; }
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === dialog.current)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
  }

  function begin(id: number, y: number, mode: "grip" | "body") {
    if (motion.current.closing) return;
    // Catch a sheet that is still springing: the finger takes over where it is.
    motion.current.stop();
    const tracker = new VelocityTracker();
    const t = performance.now();
    tracker.add(y, t);
    gesture.current = { id, startY: y - motion.current.y, mode, active: mode === "grip", tracker, lastT: t };
    if (mode === "grip") dialog.current?.setAttribute("data-dragging", "");
  }
  /** Returns true when the sheet owns the gesture (the caller must stop the page from scrolling). */
  function move(id: number, y: number): boolean {
    const g = gesture.current;
    if (!g || g.id !== id) return false;
    if (!g.active) {
      const dy = y - g.startY;
      if (dy < -SLOP || (body.current?.scrollTop ?? 0) > 0) { gesture.current = null; return false; }
      if (dy < SLOP) return false;
      g.active = true; g.startY = y; g.tracker.reset();
      dialog.current?.setAttribute("data-dragging", "");
    }
    g.lastT = performance.now();
    g.tracker.add(y, g.lastT);
    const dy = y - g.startY;
    place(dy >= 0 ? dy : -rubberband(-dy, height()));
    return true;
  }
  function end(id: number, cancelled: boolean) {
    const g = gesture.current;
    if (!g || g.id !== id) return;
    gesture.current = null;
    dialog.current?.removeAttribute("data-dragging");
    if (!g.active) return;
    const velocity = performance.now() - g.lastT > REST_MS ? 0 : g.tracker.velocity();
    const y = motion.current.y;
    if (!cancelled && releaseDecision({ position: y, velocity, size: height() }) === "commit") requestClose(velocity);
    else animateTo(0, CLOSE, velocity);
  }

  // Touch: native listeners, because a gesture the sheet claims must call preventDefault, which React's passive touch handlers cannot.
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    const bodyEl = body.current;
    const start = (event: TouchEvent) => {
      const touch = event.changedTouches[0];
      if (!touch || event.touches.length > 1 || gesture.current) return;
      const target = event.target;
      if (target instanceof Node && el.querySelector(".sheet-grip")?.contains(target)) { if (!isControl(target)) begin(touch.identifier, touch.clientY, "grip"); }
      else if (size === "full" && target instanceof Node && bodyEl?.contains(target) && !isField(target)) begin(touch.identifier, touch.clientY, "body");
    };
    const touchMove = (event: TouchEvent) => {
      const g = gesture.current;
      const touch = g && [...event.changedTouches].find(t => t.identifier === g.id);
      if (touch && move(touch.identifier, touch.clientY) && event.cancelable) event.preventDefault();
    };
    const finish = (cancelled: boolean) => (event: TouchEvent) => { for (const t of event.changedTouches) end(t.identifier, cancelled); };
    const up = finish(false), cancel = finish(true);
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", touchMove, { passive: false });
    el.addEventListener("touchend", up);
    el.addEventListener("touchcancel", cancel);
    return () => { el.removeEventListener("touchstart", start); el.removeEventListener("touchmove", touchMove); el.removeEventListener("touchend", up); el.removeEventListener("touchcancel", cancel); };
  }, [size]);

  // Mouse and pen: the header always drags; the body of a full sheet drags when pulled down from its top.
  function pointerDown(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === "touch" || event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest(".sheet-grip")) { if (!isControl(target)) begin(event.pointerId, event.clientY, "grip"); }
    else if (size === "full" && body.current?.contains(target) && !isField(target)) begin(event.pointerId, event.clientY, "body");
    else return;
    if (gesture.current?.active) event.currentTarget.setPointerCapture(event.pointerId);
  }
  function pointerMove(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === "touch") return;
    const wasActive = gesture.current?.active;
    if (move(event.pointerId, event.clientY) && !wasActive) event.currentTarget.setPointerCapture(event.pointerId);
  }
  function pointerEnd(event: PointerEvent<HTMLElement>) {
    if (event.pointerType !== "touch") end(event.pointerId, event.type === "pointercancel");
  }

  return createPortal(
    <div ref={backdrop} className="dialog-backdrop sheet-backdrop" onKeyDown={onKeyDown} onPointerDown={event => { pressedBackdrop.current = event.target === event.currentTarget; }} onClick={event => { if (pressedBackdrop.current && event.target === event.currentTarget) requestClose(); }}>
      <section ref={dialog} tabIndex={-1} className="card dialog-card sheet" data-size={size} role="dialog" aria-modal="true" aria-labelledby={titleId} data-testid={testId} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerEnd} onPointerCancel={pointerEnd}>
        <div className="sheet-grip">
          <div className="sheet-grabber" aria-hidden="true" />
          <header className="sheet-head">
            <h2 id={titleId}>{title}</h2>
            {closeButton ? <button type="button" className="quiet" onClick={() => requestClose()}>{closeLabel}</button> : null}
          </header>
        </div>
        {header ? <div className="sheet-header-slot">{header}</div> : null}
        <div ref={body} className="sheet-body">{typeof children === "function" ? children(() => requestClose()) : children}</div>
      </section>
    </div>,
    document.body,
  );
}
