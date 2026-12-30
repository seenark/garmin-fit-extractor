import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { MapFailure } from "../../lib/real-map/failure";
import { STORY_SIZE } from "../../lib/year-wrap/cards/contract";
import { renderClipPng, renderClipVideo } from "../../lib/year-wrap/clip-export";
import type { Clip, ClipPainter } from "../../lib/year-wrap/clips";
import { loadLinesFonts } from "../../lib/year-wrap/lines-fonts";
import type { WrapOptions } from "../../lib/year-wrap/options";
import { usePress, useReducedMotion, useSaves, WrapTop } from "./wrap-shared";

/** Why the clock is stopped, as in the story's player. `key`: paused from the keyboard. */
type Hold = "hold" | "key" | "sheet" | "video";

/** A wait this long is said on screen. */
const STALL_NOTICE_MS = 400;
/** A painter that takes this long to make has failed. */
const MAKE_LIMIT_MS = 30_000;

interface Failure { text: string; retry: boolean }
const STALLED: Failure = { text: "โหลดแผนที่ไม่สำเร็จ", retry: true };
const failureOf = (reason: unknown): Failure => reason instanceof MapFailure
  ? { text: reason.message, retry: reason.kind !== "unsupported" }
  : { text: "เล่นคลิปไม่สำเร็จ", retry: true };

interface Props {
  clip: Clip;
  options: WrapOptions;
  photo: ImageBitmap | null;
  /** What is happening to a Race Name typed for this clip. */
  naming: "saving" | "failed" | null;
  settingsOpen: boolean;
  onSettings: () => void;
  onClose: () => void;
}

/** The full-screen player of a clip format: plays once on a canvas, press-and-hold pause, tap to replay, PNG and MP4. */
export function YearClip({ clip, options, photo, naming, settingsOpen, onSettings, onClose }: Props) {
  const seconds = clip.seconds(options);
  const testId = `year-${clip.id}`;
  const reduced = useReducedMotion();
  const saves = useSaves();
  const navigate = useNavigate();
  const rendering = saves.videoProgress !== null;
  const [fonts, setFonts] = useState<"loading" | "ready" | "failed">("loading");
  const [holds, setHolds] = useState<readonly Hold[]>([]);
  const [ended, setEnded] = useState(reduced);
  const [built, setBuilt] = useState<ClipPainter | null>(null);
  /** Goes up on each retry. */
  const [attempt, setAttempt] = useState(0);
  const [stalled, setStalled] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const segment = useRef<HTMLSpanElement>(null);
  /** `built`, but emptied the moment it is disposed, before the next render. */
  const painter = useRef<ClipPainter | null>(null);
  /** Seconds into the video. It lives outside React state: a frame draws without rendering. */
  const time = useRef(0);

  const hold = useCallback((reason: Hold, on: boolean) => setHolds((current) => current.includes(reason) === on ? current : on ? [...current, reason] : current.filter((each) => each !== reason)), []);

  const loadFonts = useCallback(() => {
    setFonts("loading");
    void loadLinesFonts().then(() => setFonts("ready"), () => setFonts("failed"));
  }, []);
  useEffect(loadFonts, [loadFonts]);

  // A new length starts over. Reduced motion rests on the final picture. Declared before the frames below, which draw the moment set here.
  useEffect(() => {
    time.current = reduced ? seconds : 0;
    setEnded(reduced);
    hold("key", false);
  }, [seconds, reduced, hold]);

  // A retry, or a rebuilt clip (a Race Name changed), gets a new painter and leaves the clock where it is.
  useEffect(() => {
    if (fonts !== "ready") return;
    let wanted = true;
    setBuilt(null);
    setFailure(null);
    setStalled(false);
    const notice = setTimeout(() => setStalled(true), STALL_NOTICE_MS);
    const limit = setTimeout(() => { wanted = false; setFailure(STALLED); }, MAKE_LIMIT_MS);
    const settle = () => { clearTimeout(notice); clearTimeout(limit); };
    const make = async () => clip.createPainter(canvas.current!);
    void make().then((made) => {
      if (!wanted) { made.dispose?.(); return; }
      settle();
      setStalled(false);
      painter.current = made;
      setBuilt(made);
    }, (reason) => {
      if (!wanted) return;
      settle();
      setFailure(failureOf(reason));
    });
    return () => {
      wanted = false;
      settle();
      painter.current?.dispose?.();
      painter.current = null;
    };
  }, [fonts, clip, attempt]);

  useEffect(() => { hold("sheet", settingsOpen); }, [settingsOpen, hold]);
  useEffect(() => { hold("video", rendering); }, [rendering, hold]);

  // Draws the current moment and, while playing, the ones after it. A moment the painter cannot draw yet is waited for: the clock and the picture stay.
  const running = !ended && built !== null && failure === null && holds.length === 0;
  useEffect(() => {
    const current = painter.current;
    if (!current || failure) return;
    setStalled(false);
    let frame = 0;
    let last: number | null = null;
    let waited = 0;
    /** The moment to draw next; null once it is on the canvas. */
    let due: number | null = time.current;
    const tick = (now: number | null) => {
      // A long gap (hidden tab) counts as one short frame.
      const passed = now === null || last === null ? 0 : Math.min(now - last, 100);
      last = now;
      if (due === null && passed > 0) due = Math.min(seconds, time.current + passed / 1000);
      if (due !== null) {
        try {
          if (current.ready?.(options, due, running) === false) {
            waited += passed;
            if (waited >= STALL_NOTICE_MS) setStalled(true);
          } else {
            current.draw(options, due, photo);
            time.current = due;
            due = null;
            if (waited > 0) setStalled(false);
            waited = 0;
            if (segment.current) segment.current.style.transform = `scaleX(${time.current / seconds})`;
            if (!running) return;
            if (time.current >= seconds) { setEnded(true); return; }
          }
        } catch (reason) {
          setFailure(failureOf(reason));
          return;
        }
      }
      frame = requestAnimationFrame(tick);
    };
    tick(null);
    return () => cancelAnimationFrame(frame);
  }, [built, clip, running, ended, seconds, reduced, options, photo, failure]);

  const replay = () => {
    time.current = 0;
    setEnded(false);
    hold("key", false);
  };
  const keyPaused = holds.includes("key");
  const press = usePress((held) => hold("hold", held));
  const loading = fonts === "loading" || (fonts === "ready" && !built && !failure);

  return <div className="wrap-story" role="region" aria-label={`Year Wrap ${clip.year}`} data-testid={testId} data-state={failure ? "failed" : ended ? "ended" : running ? "playing" : "paused"} data-holding={holds.includes("hold")}>
    <div className="wrap-stage" aria-busy={loading}>
      <canvas ref={canvas} className="wrap-lines" data-testid={`${testId}-canvas`} role="img" aria-label={clip.summary(options)} width={STORY_SIZE.width} height={STORY_SIZE.height} />
      {reduced ? null : <button type="button" className="wrap-zone wrap-zone-full" data-testid={`${testId}-zone`} aria-label={ended ? "เล่นอีกครั้ง" : keyPaused ? "เล่นต่อ" : "หยุดชั่วคราว"}
        {...press(() => { if (ended) replay(); else hold("key", false); }, () => { if (ended) replay(); else hold("key", !keyPaused); })} />}
      <WrapTop
        segments={<span className="wrap-segment" data-testid="wrap-segment" data-state={ended ? "done" : "active"}><span ref={segment} style={{ transform: "scaleX(0)" }} /></span>}
        // A file saved before the name is in would lack it.
        position={clip.name} saves={saves} notReady={!built || failure !== null || naming === "saving"} imageLabel="บันทึกภาพสุดท้าย" videoLabel="บันทึกวิดีโอ"
        onImage={() => void saves.saveImage((signal) => renderClipPng(clip, options, photo, signal), `${testId}-${clip.year}.png`)}
        onVideo={() => void saves.saveVideo((job) => renderClipVideo({ clip, options, photo, ...job }), `${testId}-${clip.year}.mp4`)}
        onSettings={onSettings} onClose={onClose}>
        {fonts === "failed" ? <p className="wrap-status" role="alert">โหลดแบบอักษรไม่สำเร็จ <button type="button" className="quiet" onClick={loadFonts}>ลองอีกครั้ง</button></p> : null}
        {failure ? <p className="wrap-status" role="alert">{failure.text} {failure.retry
          ? <button type="button" className="quiet" onClick={() => setAttempt((count) => count + 1)}>ลองอีกครั้ง</button>
          : <button type="button" className="quiet" onClick={() => void navigate({ to: "/wrap/$year", params: { year: String(clip.year) }, search: {}, replace: true })}>เลือกแบบอื่น</button>}</p>
          : stalled ? <p className="wrap-status" role="status">กำลังโหลดแผนที่…</p> : null}
        {naming === "saving" ? <p className="wrap-status" role="status">กำลังบันทึกชื่อสนาม…</p>
          : naming === "failed" && !settingsOpen ? <p className="wrap-status" role="alert">บันทึกชื่อสนามไม่สำเร็จ <button type="button" className="quiet" onClick={onSettings}>เปิดตั้งค่า</button></p> : null}
      </WrapTop>
    </div>
  </div>;
}
