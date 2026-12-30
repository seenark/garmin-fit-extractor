// Photos full screen: swipe or arrow keys between them.
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "../../cabinet.css";

interface PhotoViewerProps {
  files: { id: string; url: string }[];
  index: number;
  onClose: () => void;
  /** Offers the unchanged original, which only its owner can get. */
  downloadOriginal?: boolean;
}

export function PhotoViewer({ files, index, onClose, downloadOriginal }: PhotoViewerProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(index);

  // A modal <dialog> brings the focus trap, the inert page, Escape and the return of focus with it.
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    strip.current!.scrollLeft = index * strip.current!.clientWidth;
    return () => element.close();
  }, []);

  const go = (to: number) => {
    const target = Math.max(0, Math.min(files.length - 1, to));
    strip.current!.scrollTo({ left: target * strip.current!.clientWidth, behavior: "instant" });
  };
  const file = files[current];

  return createPortal(
    <dialog ref={dialog} className="photo-viewer" aria-label="ดูรูป" data-testid="photo-viewer"
      onClose={onClose}
      onKeyDown={(event) => { if (event.key === "ArrowLeft") go(current - 1); else if (event.key === "ArrowRight") go(current + 1); }}>
      <div className="photo-viewer-bar">
        <button type="button" className="quiet" onClick={onClose}>ปิด</button>
        <span aria-live="polite">{current + 1} / {files.length}</span>
        {downloadOriginal && file ? <a className="photo-viewer-download" href={`${file.url}?original=1&download=1`} download>ดาวน์โหลดต้นฉบับ</a> : <span />}
      </div>
      <div ref={strip} className="photo-viewer-strip"
        onScroll={(event) => { const el = event.currentTarget; if (el.clientWidth) setCurrent(Math.round(el.scrollLeft / el.clientWidth)); }}>
        {files.map((item, i) => <div className="photo-viewer-page" key={item.id}>
          {Math.abs(i - current) <= 1 ? <img src={item.url} alt={`รูปที่ ${i + 1}`} /> : null}
        </div>)}
      </div>
      {files.length > 1 ? <div className="photo-viewer-nav">
        <button type="button" className="quiet" aria-label="รูปก่อนหน้า" disabled={current === 0} onClick={() => go(current - 1)}>‹</button>
        <button type="button" className="quiet" aria-label="รูปถัดไป" disabled={current >= files.length - 1} onClick={() => go(current + 1)}>›</button>
      </div> : null}
    </dialog>,
    document.body,
  );
}
