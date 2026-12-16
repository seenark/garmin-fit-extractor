import { useState } from "react";
import { Sheet } from "../sheet";

export interface SaveActions {
  png: { disabled: boolean; busy: boolean; onSave: () => void };
  video: { disabled: boolean; busy: boolean; title?: string; onSave: () => void;
    /** Present only when the browser can share the rendered MP4 file. */
    onShare?: () => void };
  /** Present only when the browser can share the PNG file (Web Share API with files). */
  share?: { disabled: boolean; onShare: () => void };
  /** Further actions, in order, after the standard ones (the Year Wrap's whole-set share). */
  extra?: { label: string; disabled: boolean; busy?: boolean; onClick: () => void }[];
}

/** The filled "บันทึก" button and its action sheet. The video render lives in the caller, so closing the sheet never stops it. */
export function ShareSaveMenu({ png, video, share, extra }: SaveActions) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="share-save-trigger" aria-haspopup="dialog" onClick={() => setOpen(true)}>บันทึก</button>
    {open ? <Sheet title="บันทึก" testId="share-save-sheet" onClose={() => setOpen(false)}>
      {(close) => <div className="share-actions">
        <button type="button" className="quiet" disabled={png.disabled} aria-busy={png.busy} onClick={() => { close(); png.onSave(); }}>บันทึกภาพ PNG</button>
        <button type="button" className="quiet" disabled={video.disabled} aria-busy={video.busy} title={video.title} onClick={() => { close(); video.onSave(); }}>บันทึกวิดีโอ</button>
        {video.onShare ? <button type="button" className="quiet" disabled={video.disabled} onClick={() => { close(); video.onShare?.(); }}>แชร์วิดีโอ</button> : null}
        {share ? <button type="button" className="quiet" disabled={share.disabled} onClick={() => { close(); share.onShare(); }}>แชร์</button> : null}
        {extra?.map(({ label, disabled, busy, onClick }) => <button key={label} type="button" className="quiet" disabled={disabled} aria-busy={busy} onClick={() => { close(); onClick(); }}>{label}</button>)}
      </div>}
    </Sheet> : null}
  </>;
}
