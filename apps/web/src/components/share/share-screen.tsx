import { Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { DEFAULT_TITLE, pinShareInput } from "../../lib/share-card/model";
import type { ShareOptions } from "../../lib/share-card/options";
import { SHARE_STYLE_MAP_CONTEXT } from "../../lib/share-card/styles";
import { downloadPng } from "../../lib/share-card/raster";
import { loadShareOptions, saveShareOptions } from "../../lib/share-card/storage";
import type { RunDetail, RunOrder } from "../../lib/runs-types";
import { PageHeader } from "../page-header";
import { BackgroundPicker } from "./background-picker";
import { CustomizeDrawer } from "./customize-drawer";
import { StyleStrip } from "./style-strip";
import { SizeChips } from "./size-chips";
import { ThemeChips } from "./theme-chips";
import { useMapContext } from "./use-map-context";
import { useSharePng } from "./use-share-png";
import { ShareReplay } from "./share-replay";
import { ShareVideoButton } from "./share-video-button";

interface Props {
  detail: RunDetail & { revisionId: string };
  back: { offset: number; order: RunOrder };
}

/** Full-screen Share Card maker. The image is drawn from the revision pinned on open until the user asks for the latest. */
export function ShareScreen({ detail, back }: Props) {
  const [pinned, setPinned] = useState(() => pinShareInput(detail));
  const [options, setOptions] = useState<ShareOptions>(loadShareOptions);
  const [photo, setPhoto] = useState<ImageBitmap | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState("");
  const [downloadError, setDownloadError] = useState<string | null>(null);
  // Map Context is drawn once per run revision; its image joins the pinned input, so sliders and styles only re-render the SVG.
  const wantsMap = options.mapContext && options.showRoute && SHARE_STYLE_MAP_CONTEXT[options.style] && pinned.routeShape !== null;
  const map = useMapContext(detail.id, pinned.revisionId, wantsMap);
  const input = useMemo(() => map.image ? { ...pinned, mapImage: map.image } : pinned, [pinned, map.image]);
  const { png, rendering, error } = useSharePng(input, options, attempt, photo);
  const [controlsHost, setControlsHost] = useState<HTMLElement | null>(null);
  const [videoNote, setVideoNote] = useState<{ text: string; alert: boolean } | null>(null);
  const onVideoNote = useCallback((text: string | null, alert: boolean) => setVideoNote(text === null ? null : { text, alert }), []);

  useEffect(() => saveShareOptions(options), [options]);
  // A map that cannot be made leaves the switch off.
  useEffect(() => { if (map.problem) setOptions((current) => current.mapContext ? { ...current, mapContext: false } : current); }, [map.problem]);
  useEffect(() => () => photo?.close(), [photo]);
  const change = (patch: Partial<ShareOptions>) => { setStatus(""); setOptions((current) => ({ ...current, ...patch })); };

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
  return <div className="share-screen" data-testid="share-screen">
    <PageHeader title="แชร์โซเชียล" leading={<Link className="share-back" to="/extractions/$id" params={{ id: detail.id }} search={back}><span aria-hidden="true">‹</span> กลับ</Link>} />
    {newer ? <p className="card share-notice" role="status">มี revision ใหม่ ภาพนี้ยังใช้ค่าที่ปักไว้ <button type="button" className="secondary" disabled={rendering} onClick={() => setPinned(pinShareInput(detail))}>ใช้ revision ล่าสุด</button></p> : null}
    <div className="share-main">
      <div className="card share-stage" aria-busy={rendering}>
        {png ? <img className="share-preview" src={png.url} alt="ภาพตัวอย่างการ์ดแชร์" /> : null}
        {rendering && !png ? <p role="status">กำลังสร้างภาพตัวอย่าง…</p> : null}
        {png ? <ShareReplay key={options.style} input={input} options={options} photo={photo} controlsHost={controlsHost} /> : null}
      </div>
      <div className="share-replay-controls" ref={setControlsHost} />
      <div className="share-controls">
        {/* Never disabled while rendering: the preview keeps only the latest render, and disabling mid-tap cancels the strips' glide to centre. */}
        <fieldset className="card share-fieldset">
          <StyleStrip value={options.style} onChange={(style) => change({ style })} input={pinned} options={options} photo={photo} />
          <ThemeChips value={options.theme} onChange={(theme) => change({ theme })} />
          <BackgroundPicker value={options.background} photo={photo} onChange={(background) => change({ background })} onPhoto={(next) => { setStatus(""); setPhoto(next); }} />
          <SizeChips value={options.size} onChange={(size) => change({ size })} />
        </fieldset>
      </div>
    </div>
    <div className="share-actionbar">
      <p className="share-status" role={error || downloadError || videoNote?.alert ? "alert" : "status"}>{message}{error ? <> <button type="button" className="quiet" onClick={() => setAttempt(attempt + 1)}>ลองอีกครั้ง</button></> : null}</p>
      <div className="share-actions">
        <button type="button" className="secondary" disabled={rendering} onClick={() => setDrawerOpen(true)}>ปรับแต่ง</button>
        <button type="button" disabled={rendering || !png || Boolean(error)} aria-busy={rendering} onClick={download}>{rendering ? "กำลังสร้าง PNG…" : "ดาวน์โหลด PNG"}</button>
        <ShareVideoButton input={input} options={options} photo={photo} disabled={rendering} onNote={onVideoNote} />
      </div>
    </div>
    {drawerOpen ? <CustomizeDrawer options={options} hasPhoto={photo !== null} defaultTitle={pinned.matchedWorkout?.title.trim() || DEFAULT_TITLE} source={pinned} hasRoute={pinned.routeShape !== null} map={map} disabled={rendering} onChange={change} onClose={() => setDrawerOpen(false)} /> : null}
  </div>;
}
