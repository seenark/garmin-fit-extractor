import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { STORY_SIZE } from "../../lib/year-wrap/cards/contract";
import { linesAt, linesFigures, type LinesStory } from "../../lib/year-wrap/lines";
import { renderLinesPng, renderLinesVideo } from "../../lib/year-wrap/lines-export";
import { loadLinesFonts } from "../../lib/year-wrap/lines-fonts";
import { createLinesPainter, type LinesLook, type LinesPainter } from "../../lib/year-wrap/lines-paint";
import type { WrapOptions } from "../../lib/year-wrap/options";
import { usePress, useReducedMotion, useSaves, WrapTop } from "./wrap-shared";

/** Why the clock is stopped, as in the story's player. `key`: paused from the keyboard. */
type Hold = "hold" | "key" | "sheet" | "video" | "loading";

interface Props {
  story: LinesStory;
  options: WrapOptions;
  settingsOpen: boolean;
  onSettings: () => void;
  settingsButton: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}

/** The full-screen Year Lines player: plays once on a canvas, press-and-hold pause, tap to replay, PNG and MP4. */
export function YearLines({ story, options, settingsOpen, onSettings, settingsButton, onClose }: Props) {
  const { seconds } = options.lines;
  const look = useMemo<LinesLook>(() => ({ lines: options.lines, brand: options.brand }), [options.lines, options.brand]);
  const reduced = useReducedMotion();
  const saves = useSaves();
  const rendering = saves.videoProgress !== null;
  const [fonts, setFonts] = useState<"loading" | "ready" | "failed">("loading");
  const [holds, setHolds] = useState<readonly Hold[]>(["loading"]);
  const [ended, setEnded] = useState(reduced);
  const canvas = useRef<HTMLCanvasElement>(null);
  const segment = useRef<HTMLSpanElement>(null);
  const painter = useRef<LinesPainter | null>(null);
  /** Seconds into the video. It lives outside React state: a frame draws without rendering. */
  const time = useRef(0);

  const hold = useCallback((reason: Hold, on: boolean) => setHolds((current) => current.includes(reason) === on ? current : on ? [...current, reason] : current.filter((each) => each !== reason)), []);
  const draw = () => {
    painter.current?.draw(look, time.current);
    if (segment.current) segment.current.style.transform = `scaleX(${time.current / seconds})`;
  };

  const loadFonts = useCallback(() => {
    setFonts("loading");
    void loadLinesFonts().then(() => setFonts("ready"), () => setFonts("failed"));
  }, []);
  useEffect(loadFonts, [loadFonts]);

  // A new length starts over. Reduced motion rests on the final picture. Declared before the redraw below, which draws the moment set here.
  useEffect(() => {
    time.current = reduced ? seconds : 0;
    setEnded(reduced);
    hold("key", false);
  }, [seconds, reduced, hold]);

  useEffect(() => {
    if (fonts !== "ready") return;
    painter.current = createLinesPainter(canvas.current!, story);
  }, [fonts, story]);
  useEffect(draw, [fonts, story, look, reduced]);

  useEffect(() => { hold("loading", fonts !== "ready"); }, [fonts, hold]);
  useEffect(() => { hold("sheet", settingsOpen); }, [settingsOpen, hold]);
  useEffect(() => { hold("video", rendering); }, [rendering, hold]);

  // Frames run only while playing. A long gap (hidden tab) counts as one short frame.
  const running = !ended && holds.length === 0;
  useEffect(() => {
    if (!running) return;
    let frame = 0;
    let last: number | null = null;
    const loop = (now: number) => {
      if (last !== null) {
        time.current = Math.min(seconds, time.current + Math.min(now - last, 100) / 1000);
        draw();
        if (time.current >= seconds) { setEnded(true); return; }
      }
      last = now;
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [running, seconds]);

  const replay = () => {
    time.current = 0;
    draw();
    setEnded(false);
    hold("key", false);
  };
  const keyPaused = holds.includes("key");
  const press = usePress((held) => hold("hold", held));

  const summary = useMemo(() => {
    const end = linesAt(story, options.lines, options.lines.seconds);
    return [`เส้นทางทั้งปี ${story.year}: ${end.runCount} ครั้ง`, ...linesFigures(end, options.lines.elevation).map(({ label, value }) => `${label} ${value}`)].join(", ");
  }, [story, options.lines]);

  return <div className="wrap-story" role="region" aria-label={`Year Wrap ${story.year}`} data-testid="year-lines" data-state={ended ? "ended" : holds.length > 0 ? "paused" : "playing"} data-holding={holds.includes("hold")}>
    <div className="wrap-stage" aria-busy={fonts === "loading"}>
      <canvas ref={canvas} className="wrap-lines" data-testid="year-lines-canvas" role="img" aria-label={summary} width={STORY_SIZE.width} height={STORY_SIZE.height} />
      {reduced ? null : <button type="button" className="wrap-zone wrap-zone-full" data-testid="year-lines-zone" aria-label={ended ? "เล่นอีกครั้ง" : keyPaused ? "เล่นต่อ" : "หยุดชั่วคราว"}
        {...press(() => { if (ended) replay(); else hold("key", false); }, () => { if (ended) replay(); else hold("key", !keyPaused); })} />}
      <WrapTop
        segments={<span className="wrap-segment" data-testid="wrap-segment" data-state={ended ? "done" : "active"}><span ref={segment} style={{ transform: "scaleX(0)" }} /></span>}
        position="เส้นทางทั้งปี" saves={saves} notReady={fonts !== "ready"} imageLabel="บันทึกภาพสุดท้าย" videoLabel="บันทึกวิดีโอ"
        onImage={() => void saves.saveImage(() => renderLinesPng(story, look), `year-lines-${story.year}.png`)}
        onVideo={() => void saves.saveVideo((job) => renderLinesVideo({ story, look, ...job }), `year-lines-${story.year}.mp4`)}
        onSettings={onSettings} settingsButton={settingsButton} onClose={onClose}>
        {fonts === "failed" ? <p className="wrap-status" role="alert">โหลดแบบอักษรไม่สำเร็จ <button type="button" className="quiet" onClick={loadFonts}>ลองอีกครั้ง</button></p> : null}
      </WrapTop>
    </div>
  </div>;
}
