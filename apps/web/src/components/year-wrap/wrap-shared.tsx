import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { downloadPng } from "../../lib/share-card/raster";
import { downloadMp4, shareVideoSupport } from "../../lib/share-card/video-file";
import { STORY_SIZE } from "../../lib/year-wrap/cards/contract";
import { ClipFailure } from "../../lib/year-wrap/clips";
import { HOLD_MS } from "../../lib/year-wrap/player";

// What both Year Wrap players share: the chrome, the press on a tap zone and the two ways of saving.

const REDUCED = "(prefers-reduced-motion: reduce)";
const subscribeReduced = (notify: () => void) => {
  const query = window.matchMedia(REDUCED);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
};
export const useReducedMotion = () => useSyncExternalStore(subscribeReduced, () => window.matchMedia(REDUCED).matches, () => false);

const isAbort = (failure: unknown) => failure instanceof DOMException && failure.name === "AbortError";
const icon = (...paths: string[]) => <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths.map((d) => <path key={d} d={d} />)}</svg>;

/**
 * A press holds at once and releases on release. Shorter than HOLD_MS it is also a tap; longer, it only releases.
 * Pointer capture keeps a drifting finger on the press. Returns the props of a tap zone; `key` is what keyboard activation does.
 */
export function usePress(onHold: (held: boolean) => void) {
  const press = useRef<{ pointer: number | null; start: number }>({ pointer: null, start: 0 });
  useEffect(() => () => { press.current = { pointer: null, start: 0 }; }, []);
  const release = (pointer: number) => {
    if (press.current.pointer !== pointer) return null;
    const held = performance.now() - press.current.start;
    press.current = { pointer: null, start: 0 };
    onHold(false);
    return held;
  };
  return (tap: () => void, key: () => void = tap) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (press.current.pointer !== null) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      press.current = { pointer: event.pointerId, start: performance.now() };
      onHold(true);
    },
    onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => {
      const held = release(event.pointerId);
      if (held !== null && held < HOLD_MS) tap();
    },
    onPointerCancel: (event: ReactPointerEvent<HTMLButtonElement>) => { release(event.pointerId); },
    onContextMenu: (event: { preventDefault: () => void }) => event.preventDefault(),
    // Keyboard activation arrives as a click with no pointer; pointer clicks were handled on release.
    onClick: (event: { detail: number }) => { if (event.detail === 0) key(); },
  });
}

export interface VideoJob { codec: string; onProgress: (fraction: number) => void; signal: AbortSignal }

export interface Saves {
  status: { text: string; alert: boolean } | null;
  setStatus: (status: Saves["status"]) => void;
  busy: boolean;
  /** undefined while the browser is asked, null when it cannot encode H.264, else the codec string. */
  videoCodec: string | null | undefined;
  /** 0..1 while a video renders, else null. */
  videoProgress: number | null;
  /** `signal` aborts when the player closes. */
  saveImage: (render: (signal: AbortSignal) => Promise<Blob>, name: string) => Promise<void>;
  saveVideo: (render: (job: VideoJob) => Promise<Blob>, name: string) => Promise<void>;
}

/** Saving the picture (share sheet, else download) and the video (download), with their status line. */
export function useSaves(): Saves {
  const [status, setStatus] = useState<Saves["status"]>(null);
  const [busy, setBusy] = useState(false);
  const [videoCodec, setVideoCodec] = useState<string | null | undefined>(undefined);
  const [videoProgress, setVideoProgress] = useState<number | null>(null);
  const videoRun = useRef<AbortController | null>(null);
  const imageRun = useRef<AbortController | null>(null);

  useEffect(() => {
    let active = true;
    void shareVideoSupport(STORY_SIZE.width, STORY_SIZE.height).then((found) => { if (active) setVideoCodec(found); });
    return () => { active = false; };
  }, []);
  useEffect(() => () => { videoRun.current?.abort(); imageRun.current?.abort(); }, []);

  async function saveImage(render: (signal: AbortSignal) => Promise<Blob>, name: string) {
    const controller = new AbortController();
    imageRun.current = controller;
    setBusy(true);
    setStatus(null);
    try {
      const blob = await render(controller.signal);
      if (controller.signal.aborted) return;
      const file = new File([blob], name, { type: "image/png" });
      if (typeof navigator.canShare === "function" && typeof navigator.share === "function" && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file] }); return; }
        catch (failure) { if (isAbort(failure)) return; }
      }
      downloadPng(blob, name);
      setStatus({ text: "ส่ง PNG ให้เบราว์เซอร์แล้ว ตรวจรายการดาวน์โหลด", alert: false });
    } catch (failure) {
      if (!controller.signal.aborted) setStatus({ text: failure instanceof Error ? failure.message : "บันทึกภาพไม่สำเร็จ ลองอีกครั้ง", alert: true });
    } finally {
      setBusy(false);
    }
  }

  async function saveVideo(render: (job: VideoJob) => Promise<Blob>, name: string) {
    if (!videoCodec) return;
    const controller = new AbortController();
    videoRun.current = controller;
    setStatus(null);
    setVideoProgress(0);
    try {
      const blob = await render({
        codec: videoCodec,
        onProgress: (fraction) => { if (!controller.signal.aborted) setVideoProgress(fraction); },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      downloadMp4(blob, name);
      setStatus({ text: "ส่งวิดีโอให้เบราว์เซอร์แล้ว ตรวจรายการดาวน์โหลด", alert: false });
    } catch (failure) {
      if (!controller.signal.aborted && !isAbort(failure)) setStatus({ text: failure instanceof ClipFailure ? failure.message : "สร้างวิดีโอไม่สำเร็จ ลองอีกครั้ง", alert: true });
    } finally {
      if (videoRun.current === controller) { videoRun.current = null; setVideoProgress(null); }
    }
  }

  return { status, setStatus, busy, videoCodec, videoProgress, saveImage, saveVideo };
}

interface TopProps {
  segments: ReactNode;
  position: ReactNode;
  saves: Saves;
  /** Nothing can be saved yet. */
  notReady: boolean;
  imageLabel: string;
  videoLabel: string;
  onImage: () => void;
  onVideo: () => void;
  onSettings: () => void;
  onClose: () => void;
  /** More status lines. */
  children?: ReactNode;
}

/** The chrome over the stage: progress segments, close, position, save and settings buttons, status lines. */
export function WrapTop({ segments, position, saves, notReady, imageLabel, videoLabel, onImage, onVideo, onSettings, onClose, children }: TopProps) {
  const { status, busy, videoCodec, videoProgress } = saves;
  const rendering = videoProgress !== null;
  return <div className="wrap-top">
    <div className="wrap-segments" aria-hidden="true">{segments}</div>
    <div className="wrap-bar">
      <button type="button" className="wrap-icon" data-testid="wrap-close" aria-label="ปิด" onClick={onClose}>{icon("M6 6l12 12", "M18 6L6 18")}</button>
      <span className="wrap-position" role="status" aria-live="polite" data-testid="wrap-position">{position}</span>
      <button type="button" className="wrap-icon" data-testid="wrap-share" aria-label={imageLabel} disabled={busy || notReady} onClick={onImage}>{icon("M12 4v11", "M7 10l5 5 5-5", "M5 20h14")}</button>
      {videoCodec ? <button type="button" className="wrap-icon wrap-video" data-testid="wrap-video" aria-label={videoLabel} aria-busy={rendering} disabled={rendering || busy || notReady} onClick={onVideo}>
        {rendering ? <span className="wrap-video-percent">{Math.floor(videoProgress * 100)}%</span> : icon("M4 6h11a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4z", "M17 10l4-2v8l-4-2")}
      </button> : null}
      <button type="button" className="wrap-icon" data-testid="wrap-settings" aria-label="ตั้งค่า" onClick={onSettings}>{icon("M4 7h10", "M18 7h2", "M4 17h2", "M10 17h10", "M16 5v4", "M8 15v4")}</button>
    </div>
    {videoCodec === null ? <p className="wrap-status" role="status" data-testid="wrap-video-unsupported">เบราว์เซอร์นี้สร้างวิดีโอไม่ได้ แต่ยังบันทึกเป็นภาพ PNG ได้</p> : null}
    {rendering ? <p className="wrap-status" role="status">กำลังสร้างวิดีโอ {Math.floor(videoProgress * 100)}%</p> : null}
    {status ? <p className="wrap-status" role={status.alert ? "alert" : "status"}>{status.text}</p> : null}
    {children}
  </div>;
}
