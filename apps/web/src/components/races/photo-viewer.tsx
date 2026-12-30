// Photos full screen: swipe or arrow keys between them, swipe down to close.
import { useLayoutEffect, useRef, useState, type TouchEvent } from "react";
import { createPortal } from "react-dom";
import "../../cabinet.css";
import { releaseDecision, VelocityTracker } from "../../lib/motion";

/** Travel in px before a touch is read as a swipe down or a swipe sideways. */
const SLOP = 8;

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
    // The scroll event comes a frame later; the next key must already count from here.
    setCurrent(target);
  };
  const file = files[current];

  const pull = useRef<{ x: number; y: number; dy: number; down: boolean; tracker: VelocityTracker } | null>(null);
  const place = (dy: number) => {
    const element = strip.current!;
    element.style.transform = dy ? `translateY(${dy}px)` : "";
    element.toggleAttribute("data-dragging", dy > 0);
  };
  function touchStart(event: TouchEvent) {
    const touch = event.touches[0]!;
    // Two fingers, or a zoomed-in picture, are the browser's to move.
    const free = event.touches.length === 1 && (window.visualViewport?.scale ?? 1) <= 1;
    pull.current = free ? { x: touch.clientX, y: touch.clientY, dy: 0, down: false, tracker: new VelocityTracker() } : null;
    if (!free) place(0);
  }
  function touchMove(event: TouchEvent) {
    const from = pull.current;
    if (!from) return;
    const touch = event.touches[0]!;
    const dx = Math.abs(touch.clientX - from.x), dy = touch.clientY - from.y;
    if (!from.down) {
      if (dx > SLOP && dx >= dy) pull.current = null;
      if (dy <= SLOP || dy <= dx) return;
      from.down = true;
    }
    from.dy = Math.max(0, dy);
    from.tracker.add(touch.clientY, performance.now());
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) place(from.dy);
  }
  function touchEnd(event: TouchEvent) {
    const from = pull.current;
    pull.current = null;
    if (!from?.down) return;
    const release = { position: from.dy, velocity: from.tracker.velocity(), size: strip.current!.clientHeight / 2 };
    if (event.type === "touchend" && releaseDecision(release) === "commit") onClose();
    else place(0);
  }

  return createPortal(
    <dialog ref={dialog} className="photo-viewer" aria-label="ดูรูป" data-testid="photo-viewer"
      onClose={onClose}
      onKeyDown={(event) => { if (event.key === "ArrowLeft") go(current - 1); else if (event.key === "ArrowRight") go(current + 1); }}>
      <div className="photo-viewer-bar">
        <button type="button" className="quiet" onClick={onClose}>ปิด</button>
        <span aria-live="polite">{current + 1} / {files.length}</span>
        {downloadOriginal && file ? <a className="photo-viewer-download" href={`${file.url}?original=1&download=1`} download>ดาวน์โหลดต้นฉบับ</a> : <span />}
      </div>
      <div ref={strip} className="photo-viewer-strip" onTouchStart={touchStart} onTouchMove={touchMove} onTouchEnd={touchEnd} onTouchCancel={touchEnd}
        onScroll={(event) => { const el = event.currentTarget; if (el.clientWidth) setCurrent(Math.round(el.scrollLeft / el.clientWidth)); }}>
        {files.map((item, i) => <div className="photo-viewer-page" key={item.id}>
          {Math.abs(i - current) <= 1 ? <img src={item.url} alt={`รูปที่ ${i + 1}`} /> : null}
        </div>)}
      </div>
      {/* aria-disabled: a disabled button drops the focus, and the arrow keys with it. */}
      {files.length > 1 ? <div className="photo-viewer-nav">
        <button type="button" className="quiet" aria-label="รูปก่อนหน้า" aria-disabled={current === 0} onClick={() => go(current - 1)}>‹</button>
        <button type="button" className="quiet" aria-label="รูปถัดไป" aria-disabled={current >= files.length - 1} onClick={() => go(current + 1)}>›</button>
      </div> : null}
    </dialog>,
    document.body,
  );
}
