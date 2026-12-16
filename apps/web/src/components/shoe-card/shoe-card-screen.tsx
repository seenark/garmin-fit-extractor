import { useCallback, useEffect, useMemo, useState } from "react";
import { buildShoeCardModel } from "../../lib/shoe-card/model";
import { downloadPng } from "../../lib/share-card/raster";
import { loadShoeCardOptions, saveShoeCardOptions, type ShoeCardOptions } from "../../lib/shoe-card/options";
import type { ShoeDetail } from "../../lib/shoes-api";
import { ShareModal } from "../share/share-modal";
import { ShareReplay } from "../share/share-replay";
import { ShareSaveMenu } from "../share/share-save-menu";
import { useSharePng } from "../share/use-share-png";
import { useShareVideo } from "../share/use-share-video";
import { SummaryLive } from "../summary/summary-live";
import { ShoeToolBar, ShoeToolPanel, type ShoeToolId } from "./shoe-card-tools";
import { useShoeSource } from "./use-shoe-source";

const FILENAME = "shoe-card";
const replayIcon = <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>;

/** Full-screen Shoe Card maker for one Shoe, active or retired. */
export function ShoeCardScreen({ shoe }: { shoe: ShoeDetail }) {
  const model = useMemo(() => buildShoeCardModel(shoe), [shoe]);
  const [options, setOptions] = useState<ShoeCardOptions>(loadShoeCardOptions);
  const [photo, setPhoto] = useState<ImageBitmap | null>(null);
  const [tool, setTool] = useState<ShoeToolId>("display");
  const source = useShoeSource(model, options, photo);
  const [attempt, setAttempt] = useState(0);
  const { png, rendering, error } = useSharePng(source, attempt);
  const settled = png !== null && png.source === source;
  const [playCount, setPlayCount] = useState(0);
  const [status, setStatus] = useState("");
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [videoNote, setVideoNote] = useState<{ text: string; alert: boolean } | null>(null);
  const onVideoNote = useCallback((text: string | null, alert: boolean) => setVideoNote(text === null ? null : { text, alert }), []);
  const video = useShareVideo({ source, disabled: rendering, filename: `${FILENAME}.mp4`, onNote: onVideoNote });
  const change = useCallback((patch: Partial<ShoeCardOptions>) => setOptions((previous) => ({ ...previous, ...patch })), []);

  useEffect(() => saveShoeCardOptions(options), [options]);
  useEffect(() => () => photo?.close(), [photo]);

  const file = useMemo(() => png ? new File([png.blob], `${FILENAME}.png`, { type: "image/png" }) : null, [png]);
  const canShare = file !== null && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] });
  const blocked = rendering || !png || Boolean(error);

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
      downloadPng(png.blob, `${FILENAME}.png`);
      setStatus("ส่ง PNG ให้เบราว์เซอร์แล้ว ตรวจรายการดาวน์โหลด");
    } catch {
      setDownloadError("ดาวน์โหลดไม่สำเร็จ ลองอีกครั้ง");
    }
  }

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const message = error ?? downloadError ?? (videoNote?.alert ? videoNote.text : status || videoNote?.text) ?? "";
  return <ShareModal
    search={{}}
    testId="shoe-card-screen"
    center={<button type="button" className="quiet share-play" disabled={!png || reducedMotion} onClick={() => setPlayCount(playCount + 1)}>{replayIcon}Replay</button>}
    trailing={<ShareSaveMenu
      png={{ disabled: blocked, busy: rendering, onSave: download }}
      video={{ disabled: video.disabled, busy: video.busy, title: video.title, onSave: video.start, onShare: video.share }}
      share={canShare ? { disabled: blocked, onShare: () => void share() } : undefined} />}
  >
    <div className="share-stage" aria-busy={rendering}>
      <SummaryLive source={source} ready visible={!settled} />
      {png ? <img className="share-preview" src={png.url} alt="ภาพตัวอย่างการ์ดรองเท้า" hidden={!settled} /> : null}
      {rendering && !png ? <p role="status">กำลังสร้างภาพตัวอย่าง…</p> : null}
      {png ? <ShareReplay source={source} playCount={playCount} /> : null}
    </div>
    <p className="share-status" role={error || downloadError || videoNote?.alert ? "alert" : "status"}>{message}{error ? <> <button type="button" className="quiet" onClick={() => setAttempt(attempt + 1)}>ลองอีกครั้ง</button></> : null}</p>
    <div className="share-dock">
      <ShoeToolPanel tool={tool} context={{ options, photo, retired: model.retired, onChange: change, onPhoto: setPhoto }} />
      <ShoeToolBar value={tool} onChange={setTool} />
    </div>
  </ShareModal>;
}
