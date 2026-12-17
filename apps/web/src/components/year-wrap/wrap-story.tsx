import { useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from "react";
import { downloadPng, drawSharePhoto, shareSvgToPng } from "../../lib/share-card/raster";
import { downloadMp4, shareVideoSupport } from "../../lib/share-card/video-file";
import { loadShareFonts } from "../../lib/share-card/fonts";
import type { ShareRenderContext } from "../../lib/share-card/styles";
import type { SummaryMaps } from "../../lib/summary-card/render";
import { STORY_SIZE, type StoryCard } from "../../lib/year-wrap/cards/contract";
import type { WrapCardId } from "../../lib/year-wrap/cards/registry";
import type { WrapOptions } from "../../lib/year-wrap/options";
import { clockRuns, frameProgress, HOLD_MS, INITIAL_PLAYER, isPaused, reducePlayer, segmentFill, type PlayerAction, type PlayerState } from "../../lib/year-wrap/player";
import { renderWrapSvg } from "../../lib/year-wrap/render";
import { renderWrapVideo } from "../../lib/year-wrap/video";
import { photoDataUrl } from "../shoe-card/use-shoe-source";
import { useInlineMaps } from "../summary/use-summary-source";
import { WrapSettings } from "./wrap-settings";

interface Props {
  year: number;
  upToToday: boolean;
  cards: readonly StoryCard<WrapCardId>[];
  options: WrapOptions;
  onOptions: (patch: Partial<WrapOptions>) => void;
  photo: ImageBitmap | null;
  onPhoto: (photo: ImageBitmap) => void;
  maps: SummaryMaps;
  mapsLoading: boolean;
  onClose: () => void;
}

const REDUCED = "(prefers-reduced-motion: reduce)";
const subscribeReduced = (notify: () => void) => {
  const query = window.matchMedia(REDUCED);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
};
const useReducedMotion = () => useSyncExternalStore(subscribeReduced, () => window.matchMedia(REDUCED).matches, () => false);

const NO_MAPS: SummaryMaps = { separate: new Map(), overlay: null };
const isAbort = (failure: unknown) => failure instanceof DOMException && failure.name === "AbortError";
const icon = (...paths: string[]) => <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths.map((d) => <path key={d} d={d} />)}</svg>;

/** The full-screen 9:16 story: live SVG of the current card, tap zones, press-and-hold pause, segmented progress, per-card PNG and the settings sheet. */
export function WrapStory({ year, upToToday, cards, options, onOptions, photo, onPhoto, maps, mapsLoading, onClose }: Props) {
  const steps = useMemo(() => cards.map((card) => card.steps), [cards]);
  const [state, dispatch] = useReducer((current: PlayerState, action: PlayerAction) => reducePlayer(current, action, steps), INITIAL_PLAYER);
  const reduced = useReducedMotion();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fonts, setFonts] = useState<ShareRenderContext | null>(null);
  const [status, setStatus] = useState<{ text: string; alert: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  // undefined while the browser is asked, null when it cannot encode H.264, else the codec string.
  const [videoCodec, setVideoCodec] = useState<string | null | undefined>(undefined);
  const [videoProgress, setVideoProgress] = useState<number | null>(null);
  const videoRun = useRef<AbortController | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const press = useRef<{ pointer: number | null; start: number }>({ pointer: null, start: 0 });

  const index = Math.min(state.index, cards.length - 1);
  const card = cards[index]!;
  // The story holds until the fonts are loaded, and on the routes card until its maps are drawn, so no card moves on unseen.
  const loading = !fonts || (card.id === "routes" && mapsLoading);
  // Photo mode without a loaded photo draws like theme until one is chosen.
  const rendered = useMemo<WrapOptions>(() => options.background === "photo" && !photo ? { ...options, background: "theme" } : options, [options, photo]);
  const backdropPhoto = rendered.background === "photo" ? photo : null;

  useEffect(() => { void loadShareFonts().then(setFonts, () => {}); }, []);

  // The clock: the reducer owns what a tick means. It runs only while a tick can change something, so a paused, settled or finished story does not re-render.
  // A long gap (hidden tab) counts as one short frame.
  const running = clockRuns(state, steps);
  useEffect(() => {
    if (!running) return;
    let frame = 0;
    let last: number | null = null;
    const loop = (now: number) => {
      if (last !== null) dispatch({ type: "tick", dt: Math.min(now - last, 100) });
      last = now;
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [running]);

  useEffect(() => {
    let active = true;
    void shareVideoSupport(STORY_SIZE.width, STORY_SIZE.height).then((found) => { if (active) setVideoCodec(found); });
    return () => { active = false; };
  }, []);
  useEffect(() => () => videoRun.current?.abort(), []);

  const rendering = videoProgress !== null;
  // The story holds still while a video renders, the sheet is open or something is loading. Each reason releases only itself.
  useEffect(() => { dispatch({ type: settingsOpen ? "pause" : "resume", reason: "sheet" }); }, [settingsOpen]);
  useEffect(() => { dispatch({ type: rendering ? "pause" : "resume", reason: "video" }); }, [rendering]);
  useEffect(() => { dispatch({ type: loading ? "pause" : "resume", reason: "loading" }); }, [loading]);
  useEffect(() => { setStatus(null); }, [card.id]);
  useEffect(() => () => { press.current = { pointer: null, start: 0 }; }, []);

  const photosKey = card.photoUrls.join("\n");
  const [photoHrefs, setPhotoHrefs] = useState<{ key: string; hrefs: Record<string, string | null> } | null>(null);
  useEffect(() => {
    if (!photosKey) return;
    let active = true;
    void Promise.all(photosKey.split("\n").map(async (url) => [url, await photoDataUrl(url)] as const))
      .then((found) => { if (active) setPhotoHrefs({ key: photosKey, hrefs: Object.fromEntries(found) }); });
    return () => { active = false; };
  }, [photosKey]);
  const cardPhotos = photosKey && photoHrefs?.key === photosKey ? photoHrefs.hrefs : undefined;

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) return;
    context.clearRect(0, 0, element.width, element.height);
    if (backdropPhoto) drawSharePhoto(context, { bitmap: backdropPhoto, cropX: options.cropX, cropY: options.cropY }, element.width, element.height);
  }, [backdropPhoto, options.cropX, options.cropY]);

  const inlineMaps = useInlineMaps(maps);
  const progress = reduced ? 1 : frameProgress(state, steps);
  const step = Math.min(state.step, card.steps);
  const svg = fonts ? renderWrapSvg(card, { progress, step }, { options: rendered, measure: fonts.measure, year, upToToday, maps: inlineMaps ?? NO_MAPS, photoHrefs: cardPhotos }) : "";

  // A press pauses at once and resumes on release. Shorter than HOLD_MS it is also a tap; longer, it only resumes. Pointer capture keeps a drifting finger on the press.
  const onDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (press.current.pointer !== null) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    press.current = { pointer: event.pointerId, start: performance.now() };
    dispatch({ type: "pause", reason: "hold" });
  };
  const onUp = (tap: PlayerAction) => (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (press.current.pointer !== event.pointerId) return;
    const quick = performance.now() - press.current.start < HOLD_MS;
    press.current = { pointer: null, start: 0 };
    dispatch({ type: "resume", reason: "hold" });
    if (quick) dispatch(tap);
  };
  const onCancel = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (press.current.pointer !== event.pointerId) return;
    press.current = { pointer: null, start: 0 };
    dispatch({ type: "resume", reason: "hold" });
  };
  const zone = (testId: string, label: string, className: string, tap: PlayerAction) => <button
    type="button" data-testid={testId} className={`wrap-zone ${className}`} aria-label={label}
    onPointerDown={onDown} onPointerUp={onUp(tap)} onPointerCancel={onCancel}
    onContextMenu={(event) => event.preventDefault()}
    // Keyboard activation arrives as a click with no pointer; pointer clicks were handled on release.
    onClick={(event) => { if (event.detail === 0) dispatch(tap); }} />;

  async function saveCard() {
    setBusy(true);
    setStatus(null);
    try {
      const { measure, fontFaceCss } = await loadShareFonts();
      const standalone = renderWrapSvg(card, { progress: 1, step: card.steps }, { options: rendered, measure, year, upToToday, maps, photoHrefs: cardPhotos, fontFaceCss });
      const blob = await shareSvgToPng(standalone, STORY_SIZE.width, STORY_SIZE.height, backdropPhoto ? { bitmap: backdropPhoto, cropX: options.cropX, cropY: options.cropY } : null);
      const name = `year-wrap-${year}-${card.id}.png`;
      const file = new File([blob], name, { type: "image/png" });
      if (typeof navigator.canShare === "function" && typeof navigator.share === "function" && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file] }); return; }
        catch (failure) { if (isAbort(failure)) return; }
      }
      downloadPng(blob, name);
      setStatus({ text: "ส่ง PNG ให้เบราว์เซอร์แล้ว ตรวจรายการดาวน์โหลด", alert: false });
    } catch (failure) {
      setStatus({ text: failure instanceof Error ? failure.message : "บันทึกภาพไม่สำเร็จ ลองอีกครั้ง", alert: true });
    } finally {
      setBusy(false);
    }
  }

  /** Renders every card into one MP4 and downloads it. Reduced motion is not read: the video always plays its animation. */
  async function saveVideo() {
    if (!videoCodec) return;
    const controller = new AbortController();
    videoRun.current = controller;
    setStatus(null);
    setVideoProgress(0);
    try {
      const { measure, fontFaceCss } = await loadShareFonts();
      const photoSets = new Map<string, Record<string, string | null>>(await Promise.all(cards.map(async (each) => [each.id, Object.fromEntries(await Promise.all(each.photoUrls.map(async (url) => [url, await photoDataUrl(url)] as const)))] as const)));
      const blob = await renderWrapVideo({
        cards,
        ctxFor: (each) => ({ options: rendered, measure, year, upToToday, maps, photoHrefs: photoSets.get(each.id), fontFaceCss, opaque: true }),
        photo: backdropPhoto ? { bitmap: backdropPhoto, cropX: options.cropX, cropY: options.cropY } : null,
        codec: videoCodec,
        onProgress: (fraction) => { if (!controller.signal.aborted) setVideoProgress(fraction); },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      downloadMp4(blob, `year-wrap-${year}.mp4`);
      setStatus({ text: "ส่งวิดีโอให้เบราว์เซอร์แล้ว ตรวจรายการดาวน์โหลด", alert: false });
    } catch (failure) {
      if (!controller.signal.aborted && !isAbort(failure)) setStatus({ text: "สร้างวิดีโอไม่สำเร็จ ลองอีกครั้ง", alert: true });
    } finally {
      if (videoRun.current === controller) { videoRun.current = null; setVideoProgress(null); }
    }
  }

  return <div
    className="wrap-story" role="region" aria-label={`Year Wrap ${year}`} data-testid="wrap-story" data-card={card.id} data-step={step} data-paused={isPaused(state)} data-holding={state.holds.includes("hold")}
    onKeyDown={(event) => {
      if (event.key === "ArrowRight") dispatch({ type: "next" });
      else if (event.key === "ArrowLeft") dispatch({ type: "prev" });
    }}>
    <div className="wrap-stage" aria-busy={!fonts || mapsLoading}>
      <canvas ref={canvas} className="wrap-photo" width={STORY_SIZE.width} height={STORY_SIZE.height} hidden={!backdropPhoto} aria-hidden="true" />
      <div className="wrap-svg" aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />
      {zone("wrap-tap-prev", "การ์ดก่อนหน้า", "wrap-zone-prev", { type: "prev" })}
      {zone("wrap-tap-next", "การ์ดถัดไป", "wrap-zone-next", { type: "next" })}
      <div className="wrap-top">
        <div className="wrap-segments" aria-hidden="true">
          {cards.map((each, i) => <span key={each.id} className="wrap-segment" data-testid="wrap-segment" data-state={i < index ? "done" : i === index ? "active" : "todo"}>
            <span style={{ transform: `scaleX(${reduced && i === index ? 1 : segmentFill({ ...state, index }, i, steps)})` }} />
          </span>)}
        </div>
        <div className="wrap-bar">
          <button type="button" className="wrap-icon" data-testid="wrap-close" aria-label="ปิด" onClick={onClose}>{icon("M6 6l12 12", "M18 6L6 18")}</button>
          <span className="wrap-position" role="status" aria-live="polite" data-testid="wrap-position">{card.title} · {index + 1}/{cards.length}</span>
          <button type="button" className="wrap-icon" data-testid="wrap-share" aria-label="บันทึกภาพการ์ดนี้" disabled={busy || mapsLoading || !fonts} onClick={() => void saveCard()}>{icon("M12 4v11", "M7 10l5 5 5-5", "M5 20h14")}</button>
          {videoCodec ? <button type="button" className="wrap-icon wrap-video" data-testid="wrap-video" aria-label="บันทึกวิดีโอทั้งสตอรี่" aria-busy={rendering} disabled={rendering || busy || mapsLoading || !fonts} onClick={() => void saveVideo()}>
            {rendering ? <span className="wrap-video-percent">{Math.floor(videoProgress * 100)}%</span> : icon("M4 6h11a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4z", "M17 10l4-2v8l-4-2")}
          </button> : null}
          <button type="button" className="wrap-icon" data-testid="wrap-settings" aria-label="ตั้งค่า" onClick={() => setSettingsOpen(true)}>{icon("M4 7h10", "M18 7h2", "M4 17h2", "M10 17h10", "M16 5v4", "M8 15v4")}</button>
        </div>
        {videoCodec === null ? <p className="wrap-status" role="status" data-testid="wrap-video-unsupported">เบราว์เซอร์นี้สร้างวิดีโอไม่ได้ แต่ยังบันทึกเป็นภาพ PNG ได้</p> : null}
        {rendering ? <p className="wrap-status" role="status">กำลังสร้างวิดีโอ {Math.floor(videoProgress * 100)}%</p> : null}
        {status ? <p className="wrap-status" role={status.alert ? "alert" : "status"}>{status.text}</p> : null}
      </div>
    </div>
    {settingsOpen ? <WrapSettings options={options} photo={photo} onChange={onOptions} onPhoto={onPhoto} onClose={() => setSettingsOpen(false)} /> : null}
  </div>;
}
