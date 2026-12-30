import { useCallback, useEffect, useMemo, useState } from "react";
import { defaultShareTitle, pinShareInput } from "../../lib/share-card/model";
import type { ShareOptions } from "../../lib/share-card/options";
import { SHARE_STYLE_MAP_CONTEXT } from "../../lib/share-card/styles";
import { downloadPng } from "../../lib/share-card/raster";
import { loadShareOptions, saveShareOptions } from "../../lib/share-card/storage";
import type { RunDetail, RunOrder } from "../../lib/runs-types";
import { ShareModal } from "./share-modal";
import { ShareSaveMenu } from "./share-save-menu";
import { ShareToolBar, ShareToolPanel, type ToolContext, type ToolId } from "./share-tools";
import { useShareCardSource } from "./use-share-card-source";
import { useFlyover, type FlyoverNotice } from "./use-flyover";
import { useMapContext } from "./use-map-context";
import { useSharePng } from "./use-share-png";
import { ShareReplay } from "./share-replay";
import { ShareLive } from "./share-live";
import { useShareVideo } from "./use-share-video";

const FLYOVER_TEXT: Record<FlyoverNotice, string> = {
  no_gps: "กิจกรรมนี้ไม่มี GPS จึงใช้ Flyover ไม่ได้",
  outside_thailand: "Flyover ใช้ได้กับรันในประเทศไทยเท่านั้น",
  failed: "โหลดแผนที่ไม่สำเร็จ",
};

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
  const flyover = useFlyover({
    activityId: detail.id, revisionId: pinned.revisionId, routeShape: pinned.routeShape, chosen: options.style,
    onChoose: (style) => { setStatus(""); setOptions((current) => ({ ...current, style })); },
  });
  // What the card is drawn with: the remembered style stays in `options` while this run cannot use it.
  const shown = useMemo(() => flyover.style === options.style ? options : { ...options, style: flyover.style }, [options, flyover.style]);
  const place = shown.style === "flyover" ? flyover.place : null;
  // Map Context is drawn once per run revision; its image joins the pinned input, so sliders and styles only re-render the SVG.
  const wantsMap = shown.mapContext && shown.showRoute && SHARE_STYLE_MAP_CONTEXT[shown.style] && pinned.routeShape !== null;
  const map = useMapContext(detail.id, pinned.revisionId, wantsMap);
  const input = useMemo(() => map.image || place ? { ...pinned, mapImage: map.image, place } : pinned, [pinned, map.image, place]);
  const source = useShareCardSource(input, shown, photo);
  const { png, rendering, error } = useSharePng(source, attempt, flyover.holding);
  // The PNG is the preview only while it was drawn from exactly what is chosen now; until then the live SVG shows.
  const settled = png !== null && png.source === source;
  const [playCount, setPlayCount] = useState(0);
  const [tool, setTool] = useState<ToolId>("style");
  const [videoNote, setVideoNote] = useState<{ text: string; alert: boolean } | null>(null);
  const onVideoNote = useCallback((text: string | null, alert: boolean) => setVideoNote(text === null ? null : { text, alert }), []);

  useEffect(() => saveShareOptions(options), [options]);
  // A map that cannot be made leaves the switch off. Not while Flyover is the remembered style: the card only stands in for it.
  useEffect(() => { if (map.problem && options.style !== "flyover") setOptions((current) => current.mapContext ? { ...current, mapContext: false } : current); }, [map.problem]);
  useEffect(() => () => photo?.close(), [photo]);
  const change = (patch: Partial<ShareOptions>) => { setStatus(""); flyover.dismiss(); setOptions((current) => ({ ...current, ...patch })); };

  const file = useMemo(() => png ? new File([png.blob], "run-card.png", { type: "image/png" }) : null, [png]);
  const canShare = file !== null && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] });
  // A card whose map failed is not saved in any form.
  const video = useShareVideo({ source, disabled: rendering || Boolean(error && source.backdrop), onNote: onVideoNote });

  async function share() {
    if (!file) return;
    setDownloadError(null);
    flyover.dismiss();
    try {
      await navigator.share({ files: [file] });
    } catch (failure) {
      if (!(failure instanceof DOMException && failure.name === "AbortError")) setDownloadError("แชร์ไม่สำเร็จ ลองอีกครั้ง");
    }
  }

  function download() {
    if (!png) return;
    setDownloadError(null);
    flyover.dismiss();
    try {
      downloadPng(png.blob);
      setStatus("ส่ง PNG ให้เบราว์เซอร์แล้ว ตรวจรายการดาวน์โหลด");
    } catch {
      setDownloadError("ดาวน์โหลดไม่สำเร็จ ลองอีกครั้ง");
    }
  }

  const newer = detail.revisionId !== pinned.revisionId;
  const notice = error || downloadError ? null : flyover.notice;
  const message = error ?? downloadError ?? (notice ? FLYOVER_TEXT[notice] : videoNote?.alert ? videoNote.text : status || videoNote?.text) ?? "";
  const retry = error ? () => setAttempt(attempt + 1) : notice === "failed" ? () => flyover.choose("flyover") : downloadError || notice ? null : video.retry ?? null;
  const context: ToolContext = {
    pinned, options: shown, photo, map, onChange: change, onStyle: flyover.choose, flyoverBlocked: flyover.blocked,
    defaultTitle: defaultShareTitle(pinned),
    onPhoto: (next) => { setStatus(""); setPhoto(next); },
  };
  return <ShareModal
    search={back}
    testId="share-screen"
    center={<button type="button" className="quiet share-play" disabled={!png || flyover.holding || Boolean(rendering && source.backdrop)} onClick={() => setPlayCount(playCount + 1)}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>Replay
    </button>}
    trailing={<ShareSaveMenu
      png={{ disabled: rendering || !png || Boolean(error), busy: rendering, onSave: download }}
      video={{ disabled: video.disabled, busy: video.busy, title: video.title, onSave: video.start, onShare: video.share }}
      share={canShare ? { disabled: rendering || Boolean(error), onShare: () => void share() } : undefined} />}
  >
    {newer ? <p className="share-notice" role="status">มี revision ใหม่ ภาพนี้ยังใช้ค่าที่ปักไว้ <button type="button" className="secondary" disabled={rendering} onClick={() => setPinned(pinShareInput(detail))}>ใช้ revision ล่าสุด</button></p> : null}
    <div className="share-stage" data-testid="share-stage" aria-busy={rendering}>
      <ShareLive input={input} options={shown} photo={photo} source={source} attempt={attempt} visible={!settled && !flyover.holding} />
      {png ? <img className="share-preview" src={png.url} alt="ภาพตัวอย่างการ์ดแชร์" hidden={!settled} /> : null}
      {rendering && !png && !flyover.holding ? <p role="status">กำลังสร้างภาพตัวอย่าง…</p> : null}
      {png ? <ShareReplay source={source} playCount={playCount} attempt={attempt} /> : null}
      {flyover.asking ? <p className="share-stage-notice" role="status">กำลังโหลดแผนที่…</p> : null}
    </div>
    <p className="share-status" role={error || downloadError || notice || videoNote?.alert ? "alert" : "status"}>{message}{retry ? <> <button type="button" className="quiet" onClick={retry}>ลองอีกครั้ง</button></> : null}</p>
    <div className="share-dock">
      <ShareToolPanel tool={tool} context={context} />
      <ShareToolBar value={tool} onChange={setTool} />
    </div>
  </ShareModal>;
}
