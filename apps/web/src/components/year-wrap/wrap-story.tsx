import { useEffect, useMemo, useReducer, useRef, useState, type RefObject } from "react";
import { drawSharePhoto, shareSvgToPng } from "../../lib/share-card/raster";
import { loadShareFonts } from "../../lib/share-card/fonts";
import type { ShareRenderContext } from "../../lib/share-card/styles";
import type { SummaryMaps } from "../../lib/summary-card/render";
import { STORY_SIZE, type StoryCard } from "../../lib/year-wrap/cards/contract";
import type { WrapCardId } from "../../lib/year-wrap/cards/registry";
import type { WrapOptions } from "../../lib/year-wrap/options";
import { clockRuns, frameProgress, INITIAL_PLAYER, isPaused, reducePlayer, segmentFill, type PlayerAction, type PlayerState } from "../../lib/year-wrap/player";
import { renderWrapSvg } from "../../lib/year-wrap/render";
import { renderWrapVideo } from "../../lib/year-wrap/video";
import { photoDataUrl } from "../shoe-card/use-shoe-source";
import { useInlineMaps } from "../summary/use-summary-source";
import { usePress, useReducedMotion, useSaves, WrapTop } from "./wrap-shared";

interface Props {
  year: number;
  upToToday: boolean;
  cards: readonly StoryCard<WrapCardId>[];
  options: WrapOptions;
  photo: ImageBitmap | null;
  maps: SummaryMaps;
  mapsLoading: boolean;
  settingsOpen: boolean;
  onSettings: () => void;
  settingsButton: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}

const NO_MAPS: SummaryMaps = { separate: new Map(), overlay: null };

/** The full-screen 9:16 story: live SVG of the current card, tap zones, press-and-hold pause, segmented progress and per-card PNG. */
export function WrapStory({ year, upToToday, cards, options, photo, maps, mapsLoading, settingsOpen, onSettings, settingsButton, onClose }: Props) {
  const steps = useMemo(() => cards.map((card) => card.steps), [cards]);
  const [state, dispatch] = useReducer((current: PlayerState, action: PlayerAction) => reducePlayer(current, action, steps), INITIAL_PLAYER);
  const reduced = useReducedMotion();
  const [fonts, setFonts] = useState<ShareRenderContext | null>(null);
  const saves = useSaves();
  const { setStatus } = saves;
  const canvas = useRef<HTMLCanvasElement>(null);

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

  const rendering = saves.videoProgress !== null;
  // The story holds still while a video renders, the sheet is open or something is loading. Each reason releases only itself.
  useEffect(() => { dispatch({ type: settingsOpen ? "pause" : "resume", reason: "sheet" }); }, [settingsOpen]);
  useEffect(() => { dispatch({ type: rendering ? "pause" : "resume", reason: "video" }); }, [rendering]);
  useEffect(() => { dispatch({ type: loading ? "pause" : "resume", reason: "loading" }); }, [loading]);
  useEffect(() => { setStatus(null); }, [card.id]);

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

  const press = usePress((held) => dispatch({ type: held ? "pause" : "resume", reason: "hold" }));
  const zone = (testId: string, label: string, className: string, tap: PlayerAction) => <button
    type="button" data-testid={testId} className={`wrap-zone ${className}`} aria-label={label} {...press(() => dispatch(tap))} />;

  function saveCard() {
    void saves.saveImage(async () => {
      const { measure, fontFaceCss } = await loadShareFonts();
      const standalone = renderWrapSvg(card, { progress: 1, step: card.steps }, { options: rendered, measure, year, upToToday, maps, photoHrefs: cardPhotos, fontFaceCss });
      return shareSvgToPng(standalone, STORY_SIZE.width, STORY_SIZE.height, backdropPhoto ? { bitmap: backdropPhoto, cropX: options.cropX, cropY: options.cropY } : null);
    }, `year-wrap-${year}-${card.id}.png`);
  }

  /** Renders every card into one MP4 and downloads it. Reduced motion is not read: the video always plays its animation. */
  function saveVideo() {
    void saves.saveVideo(async (job) => {
      const { measure, fontFaceCss } = await loadShareFonts();
      const photoSets = new Map<string, Record<string, string | null>>(await Promise.all(cards.map(async (each) => [each.id, Object.fromEntries(await Promise.all(each.photoUrls.map(async (url) => [url, await photoDataUrl(url)] as const)))] as const)));
      return renderWrapVideo({
        cards,
        ctxFor: (each) => ({ options: rendered, measure, year, upToToday, maps, photoHrefs: photoSets.get(each.id), fontFaceCss, opaque: true }),
        photo: backdropPhoto ? { bitmap: backdropPhoto, cropX: options.cropX, cropY: options.cropY } : null,
        ...job,
      });
    }, `year-wrap-${year}.mp4`);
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
      <WrapTop
        segments={cards.map((each, i) => <span key={each.id} className="wrap-segment" data-testid="wrap-segment" data-state={i < index ? "done" : i === index ? "active" : "todo"}>
          <span style={{ transform: `scaleX(${reduced && i === index ? 1 : segmentFill({ ...state, index }, i, steps)})` }} />
        </span>)}
        position={<>{card.title} · {index + 1}/{cards.length}</>} saves={saves} notReady={mapsLoading || !fonts} imageLabel="บันทึกภาพการ์ดนี้" videoLabel="บันทึกวิดีโอทั้งสตอรี่"
        onImage={saveCard} onVideo={saveVideo} onSettings={onSettings} settingsButton={settingsButton} onClose={onClose} />
    </div>
  </div>;
}
