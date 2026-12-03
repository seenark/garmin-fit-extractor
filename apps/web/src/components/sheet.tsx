import { useId, useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import "../sheet.css";

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])';
/** Pull past this fraction of the sheet height, or release faster than this (px/ms), and the sheet closes. */
const DISMISS_FRACTION = 0.3;
const DISMISS_VELOCITY = 0.6;
const PHONE = "(max-width: 48rem)";

interface SheetProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  testId?: string;
  /** Hide the header close button when the body already has its own cancel action. */
  closeButton?: boolean;
  /** Label of the header close button. */
  closeLabel?: string;
  /** "full": fills the phone screen (Settings). Default: sized to content. */
  size?: "full";
  /** Extra header content under the title row (a segmented control, a subtitle). Not part of the drag handle. */
  header?: ReactNode;
  /** "share": leaves the page behind visible and usable, so it neither dims nor inerts it. */
  variant?: "share";
}

interface Drag { id: number; startY: number; lastY: number; lastT: number; velocity: number; dy: number }

/** The one sheet: bottom sheet on phones, centred panel on wide screens. Labelled dialog in a portal, background inert, focus trapped and returned to the opener, dragged down, tapped outside or Escape to close. */
export function Sheet({ title, onClose, children, testId, closeButton = true, closeLabel = "ปิด", size, header, variant }: SheetProps) {
  const titleId = useId();
  const backdrop = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLElement>(null);
  const drag = useRef<Drag | null>(null);
  // Close on the click, not the press: closing on the press hands the following mousedown's focus to whatever lay under the backdrop.
  const pressedBackdrop = useRef(false);
  const modal = variant !== "share";

  useLayoutEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.current?.focus();
    const inerted = modal ? [...document.body.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el !== backdrop.current && !el.inert) : [];
    for (const el of inerted) el.inert = true;
    return () => {
      for (const el of inerted) el.inert = false;
      if (opener?.isConnected) opener.focus();
    };
  }, [modal]);

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape") { event.stopPropagation(); onClose(); return; }
    if (event.key !== "Tab" || !dialog.current) return;
    const items = [...dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(item => item.getClientRects().length > 0);
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) { event.preventDefault(); return; }
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === dialog.current)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
  }

  function dragDown(event: PointerEvent<HTMLElement>) {
    if (!window.matchMedia(PHONE).matches || (event.target as HTMLElement).closest("button,a,input,select,textarea")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, startY: event.clientY, lastY: event.clientY, lastT: event.timeStamp, velocity: 0, dy: 0 };
    dialog.current?.setAttribute("data-dragging", "");
  }
  function dragMove(event: PointerEvent<HTMLElement>) {
    const d = drag.current;
    if (!d || d.id !== event.pointerId || !dialog.current) return;
    d.dy = Math.max(0, event.clientY - d.startY);
    const dt = event.timeStamp - d.lastT;
    if (dt > 0) d.velocity = (event.clientY - d.lastY) / dt;
    d.lastY = event.clientY; d.lastT = event.timeStamp;
    dialog.current.style.transform = `translateY(${d.dy}px)`;
  }
  function dragEnd(event: PointerEvent<HTMLElement>) {
    const d = drag.current;
    const el = dialog.current;
    if (!d || d.id !== event.pointerId || !el) return;
    drag.current = null;
    el.removeAttribute("data-dragging");
    if (event.type === "pointerup" && (d.dy > el.offsetHeight * DISMISS_FRACTION || (d.velocity > DISMISS_VELOCITY && d.dy > 8))) { onClose(); return; }
    el.style.transform = "";
  }

  return createPortal(
    <div ref={backdrop} className={variant ? "dialog-backdrop sheet-backdrop share-sheet-backdrop" : "dialog-backdrop sheet-backdrop"} onKeyDown={onKeyDown} onPointerDown={event => { pressedBackdrop.current = event.target === event.currentTarget; }} onClick={event => { if (pressedBackdrop.current && event.target === event.currentTarget) onClose(); }}>
      <section ref={dialog} tabIndex={-1} className={variant ? "card dialog-card sheet share-sheet" : "card dialog-card sheet"} data-size={size} role="dialog" aria-modal={modal} aria-labelledby={titleId} data-testid={testId}>
        <div className="sheet-grip" onPointerDown={dragDown} onPointerMove={dragMove} onPointerUp={dragEnd} onPointerCancel={dragEnd}>
          <div className="sheet-grabber" aria-hidden="true" />
          <header className="sheet-head">
            <h2 id={titleId}>{title}</h2>
            {closeButton ? <button type="button" className="quiet" onClick={onClose}>{closeLabel}</button> : null}
          </header>
        </div>
        {header ? <div className="sheet-header-slot">{header}</div> : null}
        <div className="sheet-body">{children}</div>
      </section>
    </div>,
    document.body,
  );
}
