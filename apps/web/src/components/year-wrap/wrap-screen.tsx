import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError } from "../../lib/api";
import { todayIso } from "../../lib/calendar-model";
import { formatApiError } from "../../lib/copy";
import { downloadPng, shareSvgToPng } from "../../lib/share-card/raster";
import { listShoes } from "../../lib/shoes-api";
import { buildYearWrap, comparesPreviousYear, type WrapShoe, type WrapSlide } from "../../lib/year-wrap/model";
import type { WrapOptions } from "../../lib/year-wrap/options";
import { SLIDE_TITLES, WRAP_VIDEO } from "../../lib/year-wrap/render";
import { loadWrapOptions, saveWrapOptions } from "../../lib/year-wrap/storage";
import { getYearRows } from "../../lib/year-wrap/years";
import type { SummaryRow } from "../../lib/summary-card/summary-api";
import type { SummaryMaps } from "../../lib/summary-card/render";
import type { FrameSource } from "../share/frame-source";
import { ShareModal } from "../share/share-modal";
import { ShareReplay } from "../share/share-replay";
import { ShareSaveMenu } from "../share/share-save-menu";
import { useShareVideo, type VideoSequence } from "../share/use-share-video";
import { useSharePng } from "../share/use-share-png";
import { SummaryLive } from "../summary/summary-live";
import { useRouteMaps } from "../summary/use-summary-maps";
import { useWrapSources } from "./use-wrap-source";
import { WrapToolBar, WrapToolPanel, type WrapToolContext, type WrapToolId } from "./wrap-tools";

type Fetched = { key: string; rows: SummaryRow[]; previous: SummaryRow[] | null; shoes: WrapShoe[] | null } | { key: string; error: string };

const BACK = {};
const replayIcon = <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>;

const pngName = (year: number, slide: WrapSlide) => `year-wrap-${year}-${slide.id}.png`;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Full-screen Year Wrap maker for one calendar year: a stepper over the visible slides, one set of look options, one PNG or video per slide. */
export function WrapScreen({ year }: { year: number }) {
  const today = useMemo(() => todayIso(), []);
  const [options, setOptions] = useState<WrapOptions>(loadWrapOptions);
  const [photo, setPhoto] = useState<ImageBitmap | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [fetched, setFetched] = useState<Fetched | null>(null);
  const [tool, setTool] = useState<WrapToolId>("slides");
  const [at, setAt] = useState(0);

  useEffect(() => saveWrapOptions(options), [options]);
  useEffect(() => () => photo?.close(), [photo]);

  const key = `${year}|${attempt}`;
  useEffect(() => {
    let active = true;
    // The previous year is asked for only once the wrap's year is over; a failed comparison just leaves the change out.
    const previous = comparesPreviousYear(year, today) ? getYearRows(year - 1).catch(() => null) : Promise.resolve(null);
    // A failed shoe list only leaves the shoe slide out.
    const shoes = listShoes().then((list) => list.map(({ id, displayName, photoUrl }) => ({ id, displayName, photoUrl })), () => null);
    void Promise.all([getYearRows(year), previous, shoes]).then(
      ([rows, before, list]) => { if (active) setFetched({ key, rows, previous: before, shoes: list }); },
      (cause) => { if (active) setFetched({ key, error: cause instanceof ApiError ? formatApiError(cause) : "โหลดข้อมูลสรุปไม่สำเร็จ" }); },
    );
    return () => { active = false; };
  }, [key, year, today]);

  const current = fetched?.key === key ? fetched : null;
  const rows = current && "rows" in current ? current.rows : null;
  const previousRows = current && "rows" in current ? current.previous : null;
  const shoes = current && "rows" in current ? current.shoes : null;
  const wrap = useMemo(() => rows ? buildYearWrap({ year, rows, previousRows, today, size: options.size, show: options.show, shoes }) : null, [year, rows, previousRows, today, options.size, options.show, shoes]);
  // The routes slide's maps are made here, not per slide, so share-all and the video never run with maps missing.
  const routes = wrap?.slides.find((slide): slide is Extract<WrapSlide, { id: "routes" }> => slide.id === "routes") ?? null;
  const { maps, loading: mapsLoading } = useRouteMaps(routes, options.routeLayout, options.size);

  const change = useCallback((patch: Partial<WrapOptions>) => setOptions((previous) => ({ ...previous, ...patch })), []);
  const context: WrapToolContext = { options, photo, onChange: change, onPhoto: setPhoto };
  const dock = <div className="share-dock">
    <WrapToolPanel tool={tool} context={context} />
    <WrapToolBar value={tool} onChange={setTool} />
  </div>;

  if (wrap && wrap.slides.length > 0) {
    const index = Math.min(at, wrap.slides.length - 1);
    return <WrapEditor key={year} year={wrap.year} upToToday={wrap.upToToday} slides={wrap.slides} index={index} onIndex={setAt} options={options} photo={photo} maps={maps} mapsLoading={mapsLoading} dock={dock} />;
  }

  const message: ReactNode = current && "error" in current ? <p role="alert">{current.error} <button type="button" className="quiet" onClick={() => setAttempt(attempt + 1)}>ลองอีกครั้ง</button></p>
    : wrap ? <p role="status">ไม่มีการวิ่งในปี {year}</p>
    : <p role="status">กำลังโหลดข้อมูลสรุป…</p>;
  return <ShareModal
    search={BACK}
    testId="year-wrap-screen"
    center={<button type="button" className="quiet share-play" disabled>{replayIcon}Replay</button>}
    trailing={<button type="button" className="share-save-trigger" disabled>บันทึก</button>}
  >
    <div className="share-stage summary-empty" aria-busy={!current}>{message}</div>
    {dock}
  </ShareModal>;
}

interface EditorProps {
  year: number;
  upToToday: boolean;
  slides: WrapSlide[];
  index: number;
  onIndex: (index: number) => void;
  options: WrapOptions;
  photo: ImageBitmap | null;
  maps: SummaryMaps;
  mapsLoading: boolean;
  dock: ReactNode;
}

const canShareFiles = (files: File[]) => typeof navigator.canShare === "function" && typeof navigator.share === "function" && navigator.canShare({ files });
/** Whether this browser's share sheet takes `count` PNG files at once. */
const canShareMany = (count: number) => canShareFiles(Array.from({ length: count }, (_, i) => new File([], `slide-${i}.png`, { type: "image/png" })));
const isAbort = (failure: unknown) => failure instanceof DOMException && failure.name === "AbortError";

/** The current slide, its preview and the save actions: this slide as PNG, the whole set as PNGs, the whole set as one video. */
function WrapEditor({ year, upToToday, slides, index, onIndex, options, photo, maps, mapsLoading, dock }: EditorProps) {
  const { sources, inlineReady } = useWrapSources(slides, { year, upToToday }, options, photo, maps);
  const slide = slides[index]!;
  const source = sources[index]!;
  const [attempt, setAttempt] = useState(0);
  const { png, rendering, error } = useSharePng(source, attempt);
  // The PNG is the preview only while it was drawn from exactly what is chosen now; until then the live SVG shows.
  const settled = png !== null && png.source === source;
  const [playCount, setPlayCount] = useState(0);
  const [status, setStatus] = useState("");
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [allBusy, setAllBusy] = useState(false);
  const [videoNote, setVideoNote] = useState<{ text: string; alert: boolean } | null>(null);
  const onVideoNote = useCallback((text: string | null, alert: boolean) => setVideoNote(text === null ? null : { text, alert }), []);
  const name = pngName(year, slide);
  // One video of every visible slide, in order.
  const sequence = useMemo<VideoSequence>(() => ({ sources, ...WRAP_VIDEO }), [sources]);
  const video = useShareVideo({ source: sources[0]!, sequence, disabled: rendering || mapsLoading, filename: `year-wrap-${year}.mp4`, onNote: onVideoNote });

  const file = useMemo(() => png ? new File([png.blob], name, { type: "image/png" }) : null, [png, name]);
  const canShare = file !== null && canShareFiles([file]);
  const blocked = rendering || mapsLoading || !png || Boolean(error);
  const shareMany = canShareMany(slides.length);

  // The slides' PNGs, kept until the sources change, so a share that lost its user gesture can be pressed again without a new render.
  const all = useRef<{ sources: FrameSource[]; files: File[] } | null>(null);
  const latestSources = useRef(sources);
  latestSources.current = sources;
  useEffect(() => { setStatus(""); setDownloadError(null); }, [slide.id]);
  useEffect(() => () => { all.current = null; }, [sources]);

  async function allFiles(): Promise<File[]> {
    if (all.current?.sources === sources) return all.current.files;
    const files: File[] = [];
    for (const [i, each] of sources.entries()) {
      const renderer = await each.load();
      const blob = await shareSvgToPng(renderer.frame(1, false), each.width, each.height, each.photo);
      files.push(new File([blob], pngName(year, slides[i]!), { type: "image/png" }));
    }
    all.current = { sources, files };
    return files;
  }

  /** Every visible slide in one share-sheet call when the browser takes several files, else one download per slide. Success is reported only when the share resolves. */
  async function saveAll() {
    setAllBusy(true);
    setStatus("");
    setDownloadError(null);
    const rendered = sources;
    try {
      const files = await allFiles();
      if (latestSources.current !== rendered) return;
      if (canShareFiles(files)) {
        try {
          await navigator.share({ files });
          setStatus("แชร์ทั้งชุดแล้ว");
        } catch (failure) {
          if (isAbort(failure)) return;
          // A long render can outlive the browser's user-activation window; the files stay for the next press.
          setDownloadError(failure instanceof DOMException && failure.name === "NotAllowedError" ? "สร้างภาพเสร็จแล้ว กดแชร์ทั้งชุดอีกครั้งเพื่อส่ง" : "แชร์ไม่สำเร็จ ลองอีกครั้ง");
        }
        return;
      }
      for (const each of files) {
        downloadPng(each, each.name);
        await sleep(250);
      }
      setStatus(`ส่ง PNG ${files.length} ภาพให้เบราว์เซอร์แล้ว ตรวจรายการดาวน์โหลด`);
    } catch {
      setDownloadError("บันทึกทั้งชุดไม่สำเร็จ ลองอีกครั้ง");
    } finally {
      setAllBusy(false);
    }
  }

  async function share() {
    if (!file) return;
    setDownloadError(null);
    try {
      await navigator.share({ files: [file] });
    } catch (failure) {
      if (!isAbort(failure)) setDownloadError("แชร์ไม่สำเร็จ ลองอีกครั้ง");
    }
  }

  function download() {
    if (!png) return;
    setDownloadError(null);
    try {
      downloadPng(png.blob, name);
      setStatus("ส่ง PNG ให้เบราว์เซอร์แล้ว ตรวจรายการดาวน์โหลด");
    } catch {
      setDownloadError("ดาวน์โหลดไม่สำเร็จ ลองอีกครั้ง");
    }
  }

  // Replay is pure motion, so with reduced motion there is nothing to play and the slide stays still.
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const message = error ?? downloadError ?? (videoNote?.alert ? videoNote.text : status || videoNote?.text) ?? (mapsLoading ? "กำลังสร้างแผนที่…" : "");
  return <ShareModal
    search={BACK}
    testId="year-wrap-screen"
    center={<button type="button" className="quiet share-play" disabled={!png || mapsLoading || reducedMotion} onClick={() => setPlayCount(playCount + 1)}>{replayIcon}Replay</button>}
    trailing={<ShareSaveMenu
      png={{ disabled: blocked, busy: rendering, onSave: download }}
      video={{ disabled: video.disabled, busy: video.busy, title: video.title, onSave: video.start, onShare: video.share }}
      share={canShare ? { disabled: blocked, onShare: () => void share() } : undefined}
      extra={[{ label: shareMany ? "แชร์ทั้งชุด" : "บันทึกภาพทั้งชุด", disabled: mapsLoading || allBusy, busy: allBusy, onClick: () => void saveAll() }]} />}
  >
    <div className="share-stage" aria-busy={rendering || mapsLoading}>
      <SummaryLive source={source} ready={inlineReady} visible={!settled} />
      {png ? <img className="share-preview" src={png.url} alt={`ภาพตัวอย่างสไลด์ ${SLIDE_TITLES[slide.id]}`} hidden={!settled} /> : null}
      {rendering && !png ? <p role="status">กำลังสร้างภาพตัวอย่าง…</p> : null}
      {png ? <ShareReplay source={source} playCount={playCount} drawSeconds={WRAP_VIDEO.drawSeconds} /> : null}
    </div>
    <div className="wrap-stepper">
      <button type="button" className="quiet" disabled={index === 0} onClick={() => onIndex(index - 1)}>สไลด์ก่อนหน้า</button>
      <span role="status" aria-live="polite" data-testid="wrap-position">{SLIDE_TITLES[slide.id]} · {index + 1}/{slides.length}</span>
      <button type="button" className="quiet" disabled={index === slides.length - 1} onClick={() => onIndex(index + 1)}>สไลด์ถัดไป</button>
    </div>
    <p className="share-status" role={error || downloadError || videoNote?.alert ? "alert" : "status"}>{message}{error ? <> <button type="button" className="quiet" onClick={() => setAttempt(attempt + 1)}>ลองอีกครั้ง</button></> : null}</p>
    {dock}
  </ShareModal>;
}
