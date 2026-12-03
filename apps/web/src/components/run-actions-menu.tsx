import { useEffect, useRef, useState } from "react";

export interface RunMenuItem { key: string; label: string; onSelect: () => void; disabled?: boolean; title?: string; danger?: boolean; }

/** The "⋯" menu. A new action is one more entry in `items`. */
export function RunActionsMenu({ items }: { items: readonly RunMenuItem[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [open]);
  return <div className="run-menu" ref={root}>
    <button type="button" className="quiet run-menu-trigger" aria-haspopup="menu" aria-expanded={open} aria-label="เมนูเพิ่มเติม" onClick={() => setOpen(!open)}>⋯</button>
    {open ? <div className="run-menu-list" role="menu">{items.map((item) => <button key={item.key} type="button" role="menuitem" className={item.danger ? "quiet run-menu-danger" : "quiet"} disabled={item.disabled} title={item.title} onClick={() => { setOpen(false); item.onSelect(); }}>{item.label}</button>)}</div> : null}
  </div>;
}
