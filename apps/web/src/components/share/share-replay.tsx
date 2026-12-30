import { useEffect, useRef, useState } from "react";
import { MapFailure } from "../../lib/real-map/failure";
import { drawSharePhoto } from "../../lib/share-card/raster";
import { SHARE_VIDEO } from "../../lib/share-card/video-file";
import type { FrameBackdrop, FrameSource } from "./frame-source";

interface Props { source: FrameSource; /** Each increment plays the Replay once. */ playCount: number; /** Each increment is a retry of the still, which makes an old failure here stale. */ attempt?: number }

/** A wait this long for the moving background is said on screen. */
const STALL_NOTICE_MS = 400;

/** Replay of the Share Video over the preview. Frames are inline SVG using the page's loaded Kanit faces, so no per-frame raster is needed. */
export function ShareReplay({ source, playCount, attempt = 0 }: Props) {
  const [playing, setPlaying] = useState(false);
  const [stalled, setStalled] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  const under = useRef<HTMLCanvasElement>(null);
  const token = useRef(0);
  const notice = useRef<number>(undefined);

  /** Starts the notice's delay, unless a wait is already running. */
  const wait = () => { notice.current ??= window.setTimeout(() => setStalled(true), STALL_NOTICE_MS); };
  const settle = () => {
    clearTimeout(notice.current);
    notice.current = undefined;
    setStalled(false);
  };
  const fail = (reason: unknown) => {
    settle();
    setFailure(reason instanceof MapFailure ? reason.message : "โหลดแผนที่ไม่สำเร็จ");
  };

  async function play() {
    const current = ++token.current;
    settle();
    setFailure(null);
    const renderer = await source.load();
    if (current !== token.current || !layer.current || !under.current || renderer.inline(0) === null) return;
    let backdrop: FrameBackdrop | undefined;
    if (source.backdrop) {
      wait();
      try {
        backdrop = await source.backdrop.preview();
      } catch (reason) {
        if (current === token.current) fail(reason);
        return;
      }
      if (current !== token.current) return;
    }
    const { width, height, photo } = source;
    const canvas = under.current;
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (context && photo) drawSharePhoto(context, photo, width, height);
    // Over a backdrop the preview stays in sight until the first frame is there.
    if (!backdrop) setPlaying(true);
    const host = layer.current;
    host.style.setProperty("--share-ratio", String(width / height));
    let start = performance.now();
    let last = start;
    let held = false;
    const frame = (now: number) => {
      if (current !== token.current) return;
      // The clock stands still while the backdrop is not ready.
      if (held) start += now - last;
      last = now;
      const progress = Math.min(1, (now - start) / (SHARE_VIDEO.drawSeconds * 1000));
      if (backdrop && context) {
        try {
          held = !backdrop.ready(progress, progress < 1);
          // Drawn in the task that found it ready: a PNG may be using the same backdrop.
          if (!held) backdrop.draw(context, progress);
        } catch (reason) {
          fail(reason);
          return;
        }
        if (held) {
          wait();
          requestAnimationFrame(frame);
          return;
        }
        settle();
        setPlaying(true);
      }
      host.innerHTML = renderer.inline(progress) ?? "";
      if (progress < 1) requestAnimationFrame(frame);
      else setPlaying(false);
    };
    requestAnimationFrame(frame);
  }

  // Replay runs only when the user presses play; any change to what is shown stops it.
  useEffect(() => { if (playCount > 0) void play(); }, [playCount]);
  useEffect(() => () => {
    token.current += 1;
    settle();
    setFailure(null);
    setPlaying(false);
  }, [source, attempt]);

  return <div className="share-replay" hidden={!playing && !stalled && !failure} data-playing={playing || undefined}>
    <canvas ref={under} aria-hidden="true" />
    <div ref={layer} aria-hidden="true" />
    {failure ? <p role="alert">{failure} <button type="button" className="quiet" onClick={() => void play()}>ลองอีกครั้ง</button></p>
      : stalled ? <p role="status">กำลังโหลดแผนที่…</p> : null}
  </div>;
}
