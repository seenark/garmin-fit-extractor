import { useCallback, useEffect, useMemo, useState } from "react";
import { DEFAULT_TITLE, pinShareInput } from "../../lib/share-card/model";
import type { ShareOptions } from "../../lib/share-card/options";
import { SHARE_STYLE_MAP_CONTEXT } from "../../lib/share-card/styles";
import { downloadPng } from "../../lib/share-card/raster";
import { loadShareOptions, saveShareOptions } from "../../lib/share-card/storage";
import type { RunDetail, RunOrder } from "../../lib/runs-types";
import { ShareModal } from "./share-modal";
import { ShareSaveMenu } from "./share-save-menu";
import { ShareToolBar, ShareToolPanel, type ToolContext, type ToolId } from "./share-tools";
import { useShareCardSource } from "./use-share-card-source";
import { useMapContext } from "./use-map-context";
import { useSharePng } from "./use-share-png";
import { ShareReplay } from "./share-replay";
import { ShareLive } from "./share-live";
import { useShareVideo } from "./use-share-video";

interface Props {
  detail: RunDetail & { revisionId: string };
  back: { order: RunOrder };
}

/** Full-screen Share Card maker. The image is drawn from the revision pinned on open until the user asks for the latest. */
export function ShareScreen({ detail, back }: Props) {
  const [pinned, setPinned] = useState(() => pinShareInput(detail));
  const [options, setOptions] = useState<ShareOptions>(loadShareOptions);
  const [photo, setPhoto] = useState<ImageBitmap | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState("");
  const [downloadError, setDownloadError] = useState<string | null>(null);
  // Map Context is drawn once per run revision; its image joins the pinned input, so sliders and styles only re-render the SVG.
  const wantsMap = options.mapContext && options.showRoute && SHARE_STYLE_MAP_CONTEXT[options.style] && pinned.routeShape !== null;
  const map = useMapContext(detail.id, pinned.revisionId, wantsMap);
  const input = useMemo(() => map.image ? { ...pinned, mapImage: map.image } : pinned, [pinned, map.image]);
  const source = useShareCardSource(input, options, photo);
  const { png, rendering, error } = useSharePng(source, attempt);
  // The PNG is the preview only while it was drawn from exactly what is chosen now; until then the live SVG shows.
  const settled = png !== null && png.source === source;
  const [playCount, setPlayCount] = useState(0);
  const [tool, setTool] = useState<ToolId>("style");
  const [videoNote, setVideoNote] = useState<{ text: string; alert: boolean } | null>(null);
  const onVideoNote = useCallback((text: string | null, alert: boolean) => setVideoNote(text === null ? null : { text, alert }), []);

  useEffect(() => saveShareOptions(options), [options]);
  // A map that cannot be made leaves the switch off.
  useEffect(() => { if (map.problem) setOptions((current) => current.mapContext ? { ...current, mapContext: false } : current); }, [map.problem]);
  useEffect(() => () => photo?.close(), [photo]);
  const change = (patch: Partial<ShareOptions>) => { setStatus(""); setOptions((current) => ({ ...current, ...patch })); };

  const file = useMemo(() => png ? new File([png.blob], "run-card.png", { type: "image/png" }) : null, [png]);
  const canShare = file !== null && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] });
  const video = useShareVideo({ source, disabled: rendering, onNote: onVideoNote });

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
      downloadPng(png.blob);
      setStatus("ส่ง PNG ให้เบราว์เซอร์แล้ว ตรวจรายการดาวน์โหลด");
    } catch {
      setDownloadError("ดาวน์โหลดไม่สำเร็จ ลองอีกครั้ง");
    }
  }

  const newer = detail.revisionId !== pinned.revisionId;
  const message = error ?? downloadError ?? (videoNote?.alert ? videoNote.text : status || videoNote?.text) ?? "";
  const context: ToolContext = {
    pinned, options, photo, map, onChange: change,
    defaultTitle: pinned.matchedWorkout?.title.trim() || DEFAULT_TITLE,
    onPhoto: (next) => { setStatus(""); setPhoto(next); },
  };
  return <ShareModal
    search={back}
    testId="share-screen"
    center={<button type="button" className="quiet share-play" disabled={!png} onClick={() => setPlayCount(playCount + 1)}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>Replay
    </button>}
    trailing={<ShareSaveMenu
      png={{ disabled: rendering || !png || Boolean(error), busy: rendering, onSave: download }}
      video={{ disabled: video.disabled, busy: video.busy, title: video.title, onSave: video.start, onShare: video.share }}
      share={canShare ? { disabled: rendering || Boolean(error), onShare: () => void share() } : undefined} />}
  >
    {newer ? <p className="share-notice" role="status">มี revision ใหม่ ภาพนี้ยังใช้ค่าที่ปักไว้ <button type="button" className="secondary" disabled={rendering} onClick={() => setPinned(pinShareInput(detail))}>ใช้ revision ล่าสุด</button></p> : null}
    <div className="share-stage" aria-busy={rendering}>
      <ShareLive input={input} options={options} photo={photo} visible={!settled} />
      {png ? <img className="share-preview" src={png.url} alt="ภาพตัวอย่างการ์ดแชร์" hidden={!settled} /> : null}
      {rendering && !png ? <p role="status">กำลังสร้างภาพตัวอย่าง…</p> : null}
      {png ? <ShareReplay source={source} playCount={playCount} /> : null}
    </div>
    <p className="share-status" role={error || downloadError || videoNote?.alert ? "alert" : "status"}>{message}{error ? <> <button type="button" className="quiet" onClick={() => setAttempt(attempt + 1)}>ลองอีกครั้ง</button></> : null}</p>
    <div className="share-dock">
      <ShareToolPanel tool={tool} context={context} />
      <ShareToolBar value={tool} onChange={setTool} />
    </div>
  </ShareModal>;
}
