import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ApiError } from "../../lib/api";
import { todayIso } from "../../lib/calendar-model";
import { formatApiError } from "../../lib/copy";
import { buildSummaryModel, parseSummaryRange, shortcutRange, type SummaryModel, type SummaryRangeError } from "../../lib/summary-card/model";
import type { SummaryOptions } from "../../lib/summary-card/options";
import { loadSummaryOptions, saveSummaryOptions } from "../../lib/summary-card/storage";
import { getSummary, type SummaryRow } from "../../lib/summary-card/summary-api";
import { ShareModal } from "../share/share-modal";
import { ShareReplay } from "../share/share-replay";
import { ShareSaveMenu } from "../share/share-save-menu";
import { useShareVideo } from "../share/use-share-video";
import { useSharePng } from "../share/use-share-png";
import { RANGE_ERROR_TEXT } from "./range-picker";
import { SummaryLive } from "./summary-live";
import { SummaryToolBar, SummaryToolPanel, type SummaryToolContext, type SummaryToolId } from "./summary-tools";
import { useSummaryMaps } from "./use-summary-maps";
import { useSummarySource } from "./use-summary-source";

interface Props {
  from: string | undefined;
  to: string | undefined;
  /** Writes the Summary Range to the URL (replacing the entry). */
  onRange: (from: string, to: string) => void;
}

function saveBlob(blob: Blob): void {
  if (blob.type !== "image/png") throw new Error("ไฟล์ที่สร้างไม่ใช่ PNG");
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "summary-card.png";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type Fetched = { key: string; rows: SummaryRow[] } | { key: string; error: string };

const replayIcon = <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>;

/** Full-screen Summary Card maker for the Summary Range in the URL. */
export function SummaryScreen({ from, to, onRange }: Props) {
  const parsed = useMemo(() => parseSummaryRange(from, to), [from, to]);
  const range = parsed.ok ? parsed.range : null;
  const rangeError: SummaryRangeError | null = parsed.ok ? null : parsed.error;
  const [options, setOptions] = useState<SummaryOptions>(loadSummaryOptions);
  const [photo, setPhoto] = useState<ImageBitmap | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [fetched, setFetched] = useState<Fetched | null>(null);
  const [tool, setTool] = useState<SummaryToolId>("range");

  useEffect(() => saveSummaryOptions(options), [options]);
  useEffect(() => () => photo?.close(), [photo]);
  // Opened without a range: start from the current week.
  useEffect(() => {
    if (from === undefined && to === undefined) {
      const week = shortcutRange("thisWeek", todayIso());
      onRange(week.from, week.to);
    }
  }, []);

  const key = range ? `${range.from}|${range.to}|${attempt}` : null;
  useEffect(() => {
    if (!range || !key) return;
    let active = true;
    void getSummary(range.from, range.to).then(
      (response) => { if (active) setFetched({ key, rows: response.items }); },
      (cause) => { if (active) setFetched({ key, error: cause instanceof ApiError ? formatApiError(cause) : "โหลดข้อมูลสรุปไม่สำเร็จ" }); },
    );
    return () => { active = false; };
  }, [key]);

  const current = fetched?.key === key ? fetched : null;
  const model = useMemo(() => range && current && "rows" in current ? buildSummaryModel(current.rows, range) : null, [range, current]);

  const change = useCallback((patch: Partial<SummaryOptions>) => setOptions((previous) => ({ ...previous, ...patch })), []);
  const context: SummaryToolContext = { from, to, rangeError, options, photo, onRange, onChange: change, onPhoto: setPhoto };
  const dock = <div className="share-dock">
    <SummaryToolPanel tool={tool} context={context} />
    <SummaryToolBar value={tool} onChange={setTool} />
  </div>;
  const back = { date: range?.from };

  if (model && model.runCount > 0) {
    return <SummaryEditor model={model} options={options} photo={photo} back={back} dock={dock} />;
  }

  const message: ReactNode = rangeError ? <p role="alert">{RANGE_ERROR_TEXT[rangeError]}</p>
    : current && "error" in current ? <p role="alert">{current.error} <button type="button" className="quiet" onClick={() => setAttempt(attempt + 1)}>ลองอีกครั้ง</button></p>
    : model ? <p role="status">ไม่มีการวิ่งในช่วงนี้ เลือกช่วงอื่นเพื่อสร้างการ์ดสรุป</p>
    : <p role="status">กำลังโหลดข้อมูลสรุป…</p>;
  return <ShareModal
    search={back}
    testId="summary-screen"
    center={<button type="button" className="quiet share-play" disabled>{replayIcon}Replay</button>}
    trailing={<button type="button" className="share-save-trigger" disabled>บันทึก</button>}
  >
    <div className="share-stage summary-empty" aria-busy={!rangeError && !current}>{message}</div>
    {dock}
  </ShareModal>;
}

interface EditorProps {
  model: SummaryModel;
  options: SummaryOptions;
  back: { date: string | undefined };
  photo: ImageBitmap | null;
  dock: ReactNode;
}

/** The card, its preview and the save actions for a model with at least one run. */
function SummaryEditor({ model, options, photo, back, dock }: EditorProps) {
  const { maps, loading: mapsLoading } = useSummaryMaps(model, options);
  const { source, inlineReady } = useSummarySource(model, options, maps, photo);
  const [attempt, setAttempt] = useState(0);
  const { png, rendering, error } = useSharePng(source, attempt);
  // The PNG is the preview only while it was drawn from exactly what is chosen now; until then the live SVG shows.
  const settled = png !== null && png.source === source;
  const [playCount, setPlayCount] = useState(0);
  const [status, setStatus] = useState("");
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [videoNote, setVideoNote] = useState<{ text: string; alert: boolean } | null>(null);
  const onVideoNote = useCallback((text: string | null, alert: boolean) => setVideoNote(text === null ? null : { text, alert }), []);
  const video = useShareVideo({ source, disabled: rendering || mapsLoading, filename: "summary-card.mp4", onNote: onVideoNote });

  const file = useMemo(() => png ? new File([png.blob], "summary-card.png", { type: "image/png" }) : null, [png]);
  const canShare = file !== null && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] });
  const blocked = rendering || mapsLoading || !png || Boolean(error);

  async function share() {
    if (!file) return;
    setDownloadError(null);
    try {
      await navigator.share({ files: [file] });
    } catch (failure) {
      if (!(failure instanceof DOMException && failure.name === "AbortError")) setDownloadError("แชร์ไม่สำเร็จ ลองอีกครั้ง");
    }
  }

  function download() {
    if (!png) return;
    setDownloadError(null);
    try {
      saveBlob(png.blob);
      setStatus("ส่ง PNG ให้เบราว์เซอร์แล้ว ตรวจรายการดาวน์โหลด");
    } catch {
      setDownloadError("ดาวน์โหลดไม่สำเร็จ ลองอีกครั้ง");
    }
  }

  // Replay is pure motion, so with reduced motion there is nothing to play and the card stays still.
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const message = error ?? downloadError ?? (videoNote?.alert ? videoNote.text : status || videoNote?.text) ?? (mapsLoading ? "กำลังสร้างแผนที่…" : "");
  return <ShareModal
    search={back}
    testId="summary-screen"
    center={<button type="button" className="quiet share-play" disabled={!png || mapsLoading || reducedMotion} onClick={() => setPlayCount(playCount + 1)}>{replayIcon}Replay</button>}
    trailing={<ShareSaveMenu
      png={{ disabled: blocked, busy: rendering, onSave: download }}
      video={{ disabled: video.disabled, busy: video.busy, title: video.title, onSave: video.start }}
      share={canShare ? { disabled: blocked, onShare: () => void share() } : undefined} />}
  >
    <div className="share-stage" aria-busy={rendering || mapsLoading}>
      <SummaryLive source={source} ready={inlineReady} visible={!settled} />
      {png ? <img className="share-preview" src={png.url} alt="ภาพตัวอย่างการ์ดสรุป" hidden={!settled} /> : null}
      {rendering && !png ? <p role="status">กำลังสร้างภาพตัวอย่าง…</p> : null}
      {png ? <ShareReplay source={source} playCount={playCount} /> : null}
    </div>
    <p className="share-status" role={error || downloadError || videoNote?.alert ? "alert" : "status"}>{message}{error ? <> <button type="button" className="quiet" onClick={() => setAttempt(attempt + 1)}>ลองอีกครั้ง</button></> : null}</p>
    {dock}
  </ShareModal>;
}
