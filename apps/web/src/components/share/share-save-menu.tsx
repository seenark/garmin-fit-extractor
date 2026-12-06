import { useEffect, useRef, useState, type ComponentProps } from "react";
import { ShareVideoButton } from "./share-video-button";

interface Props {
  png: { disabled: boolean; busy: boolean; onSave: () => void };
  video: ComponentProps<typeof ShareVideoButton>;
}

/** "บันทึก" button and its menu. The menu is only hidden while closed, so the video item keeps its codec probe and notes. */
export function ShareSaveMenu({ png, video }: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
    const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); trigger.current?.focus(); } };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", escape); };
  }, [open]);

  return <div className="share-save" ref={root}>
    <button ref={trigger} type="button" className="quiet share-save-trigger" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>บันทึก</button>
    <div className="share-menu" role="menu" aria-label="บันทึก" hidden={!open} onClick={() => setOpen(false)}>
      <button type="button" role="menuitem" className="quiet" disabled={png.disabled} aria-busy={png.busy} onClick={png.onSave}>บันทึกภาพ PNG</button>
      <ShareVideoButton {...video} />
    </div>
  </div>;
}
