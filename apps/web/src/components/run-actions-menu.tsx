import { useState } from "react";
import { Sheet } from "./sheet";
import "./run-actions-menu.css";

export interface RunMenuItem { key: string; label: string; onSelect: () => void; disabled?: boolean; title?: string; danger?: boolean; }

/** The "•••" nav bar button and the action sheet it opens. A new action is one more entry in `items`; picking one closes the sheet first. */
export function RunActionsMenu({ items, title = "จัดการกิจกรรม", testId = "run-actions-sheet" }: { items: readonly RunMenuItem[]; title?: string; testId?: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="quiet run-menu-trigger" aria-haspopup="dialog" aria-expanded={open} aria-label="เมนูเพิ่มเติม" onClick={() => setOpen(true)}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.9" /><circle cx="12" cy="12" r="1.9" /><circle cx="19" cy="12" r="1.9" /></svg>
    </button>
    {open ? <Sheet title={title} testId={testId} onClose={() => setOpen(false)}>
      <div className="rd-actions" role="menu" aria-label={title}>
        {items.map((item) => <button key={item.key} type="button" role="menuitem" className={item.danger ? "quiet rd-action rd-action-danger" : "quiet rd-action"} disabled={item.disabled} title={item.title} onClick={() => { setOpen(false); item.onSelect(); }}>{item.label}</button>)}
      </div>
    </Sheet> : null}
  </>;
}
