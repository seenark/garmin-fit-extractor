import { useEffect, useRef, useState } from "react";
import { loadShareFonts } from "../../lib/share-card/fonts";
import type { ShareInput } from "../../lib/share-card/model";
import { SHARE_SIZES, type ShareOptions } from "../../lib/share-card/options";
import { loadShareStyle } from "../../lib/share-card/styles";
import { downloadMp4, renderShareVideo, shareVideoSupport } from "../../lib/share-card/video-file";


interface Props { input: ShareInput; options: ShareOptions; photo: ImageBitmap | null; disabled?: boolean; onNote: (text: string | null, alert: boolean) => void }

/** "บันทึกวิดีโอ" menu item: renders the Share Video client-side and downloads it. Always mounted (the menu only hides it), so notes and a running render survive a closed menu; notes surface through `onNote`. */
export function ShareVideoButton({ input, options, photo, disabled = false, onNote }: Props) {
  const { width, height } = SHARE_SIZES[options.size];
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

  // A render belongs to one input/options/photo; any change or unmount discards it.
  useEffect(() => () => {
    running.current?.abort();
    running.current = null;
    setProgress(null);
  }, [input, options, photo]);

  async function start() {
    if (!codec) return;
    const controller = new AbortController();
    running.current = controller;
    setFailed(false);
    setProgress(0);
    try {
      const [ctx] = await Promise.all([loadShareFonts(), loadShareStyle(options.style)]);
      const raster = photo && options.background === "photo" ? { bitmap: photo, cropX: options.cropX, cropY: options.cropY } : null;
      const blob = await renderShareVideo(input, options, ctx, raster, codec, (fraction) => { if (!controller.signal.aborted) setProgress(fraction); }, controller.signal);
      if (!controller.signal.aborted) downloadMp4(blob);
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
    : options.background === "transparent" ? { text: "วิดีโอใช้พื้นหลังของธีม เพราะวิดีโอโปร่งใสไม่ได้", alert: false }
    : null;
  const noteText = note?.text ?? null;
  const noteAlert = note?.alert ?? false;
  useEffect(() => { onNote(noteText, noteAlert); }, [noteText, noteAlert, onNote]);
  useEffect(() => () => onNote(null, false), [onNote]);

  return <button type="button" role="menuitem" className="quiet" disabled={disabled || rendering || codec === undefined || unsupported} aria-busy={rendering} title={unsupported ? noteText ?? undefined : undefined} onClick={() => void start()}>บันทึกวิดีโอ</button>;
}
