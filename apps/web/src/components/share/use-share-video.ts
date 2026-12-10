import { useEffect, useRef, useState } from "react";
import { downloadMp4, renderShareVideo, shareVideoSupport } from "../../lib/share-card/video-file";
import type { FrameSource } from "./frame-source";

interface Props { source: FrameSource; disabled?: boolean; filename?: string; onNote: (text: string | null, alert: boolean) => void }

/** Share Video state: renders the video client-side and downloads it. Call it from a component that stays mounted while the action sheet closes, so a running render and its notes survive; notes surface through `onNote`. */
export function useShareVideo({ source, disabled = false, filename, onNote }: Props) {
  const { width, height } = source;
  const [codec, setCodec] = useState<string | null | undefined>(undefined);
  const [progress, setProgress] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const running = useRef<AbortController | null>(null);

  useEffect(() => {
    let active = true;
    setCodec(undefined);
    void shareVideoSupport(width, height).then((found) => { if (active) setCodec(found); });
    return () => { active = false; };
  }, [width, height]);

  // A render belongs to one source; any change or unmount discards it.
  useEffect(() => () => {
    running.current?.abort();
    running.current = null;
    setProgress(null);
  }, [source]);

  async function start() {
    if (!codec) return;
    const controller = new AbortController();
    running.current = controller;
    setFailed(false);
    setProgress(0);
    try {
      const renderer = await source.load();
      const blob = await renderShareVideo((progress) => renderer.frame(progress, true), width, height, source.photo, codec, (fraction) => { if (!controller.signal.aborted) setProgress(fraction); }, controller.signal);
      if (!controller.signal.aborted) downloadMp4(blob, filename);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (running.current === controller) {
        running.current = null;
        setProgress(null);
      }
    }
  }

  const rendering = progress !== null;
  const unsupported = codec === null;
  const note = failed ? { text: "สร้างวิดีโอไม่สำเร็จ ลองอีกครั้ง", alert: true }
    : rendering ? { text: `กำลังสร้างวิดีโอ ${Math.floor(progress * 100)}%`, alert: false }
    : unsupported ? { text: "เบราว์เซอร์นี้สร้างวิดีโอไม่ได้", alert: false }
    : source.transparent ? { text: "วิดีโอใช้พื้นหลังของธีม เพราะวิดีโอโปร่งใสไม่ได้", alert: false }
    : null;
  const noteText = note?.text ?? null;
  const noteAlert = note?.alert ?? false;
  useEffect(() => { onNote(noteText, noteAlert); }, [noteText, noteAlert, onNote]);
  useEffect(() => () => onNote(null, false), [onNote]);

  return {
    start: () => void start(),
    disabled: disabled || rendering || codec === undefined || unsupported,
    busy: rendering,
    title: unsupported ? noteText ?? undefined : undefined,
  };
}
