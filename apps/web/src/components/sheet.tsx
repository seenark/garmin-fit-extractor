import { useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import "../sheet.css";

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])';

interface SheetProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  testId?: string;
  /** Hide the header close button when the body already has its own cancel action. */
  closeButton?: boolean;
  /** Label of the header close button. */
  closeLabel?: string;
  /** "share": non-modal-looking bottom sheet that leaves the page behind it visible. Default rendering is unchanged. */
  variant?: "share";
}

/** The one modal sheet: labelled dialog, focus moves in and stays in, Escape or a backdrop press closes, focus returns to the opener. */
export function Sheet({ title, onClose, children, testId, closeButton = true, closeLabel = "ปิด", variant }: SheetProps) {
  const titleId = useId();
  const dialog = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.current?.focus();
    return () => { if (opener?.isConnected) opener.focus(); };
  }, []);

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

  return <div className={variant ? "dialog-backdrop sheet-backdrop share-sheet-backdrop" : "dialog-backdrop sheet-backdrop"} onKeyDown={onKeyDown} onPointerDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialog} tabIndex={-1} className={variant ? "card dialog-card sheet share-sheet" : "card dialog-card sheet"} role="dialog" aria-modal="true" aria-labelledby={titleId} data-testid={testId}>
      <header className="sheet-head">
        <h2 id={titleId}>{title}</h2>
        {closeButton ? <button type="button" className="quiet" onClick={onClose}>{closeLabel}</button> : null}
      </header>
      {children}
    </section>
  </div>;
}
