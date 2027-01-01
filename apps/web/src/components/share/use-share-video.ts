import { useEffect, useMemo, useRef, useState } from "react";
import { MapFailure } from "../../lib/real-map/failure";
import { downloadMp4, renderShareVideo, shareVideoSupport } from "../../lib/share-card/video-file";
import type { FrameBackdrop, FrameSource } from "./frame-source";

interface Save {
  disabled?: boolean; filename?: string; onNote: (text: string | null, alert: boolean) => void;
}
interface Props extends Save { source: FrameSource }
interface RenderedProps extends Save {
  width: number; height: number;
  /** What the video shows. Any change discards a running or finished render. */
  subject: unknown;
  make: (codec: string, onProgress: (fraction: number) => void, signal: AbortSignal) => Promise<Blob>;
  /** Said while nothing else is. */
  hint?: string;
}

type Outcome = { failed: string; /** The save to start again when only the map failed. */ again?: "download" | "share" } | "shareFailed" | "ready" | "shared";

const MP4 = "video/mp4";
const canShareMp4 = (name: string) => typeof navigator.canShare === "function" && typeof navigator.share === "function"
  && navigator.canShare({ files: [new File([], name, { type: MP4 })] });

/** `open()`, given up at once on abort; a backdrop that arrives after that is disposed. */
function openBackdrop(backdrop: NonNullable<FrameSource["backdrop"]>, signal: AbortSignal): Promise<FrameBackdrop> {
  signal.throwIfAborted();
  const { promise, resolve, reject } = Promise.withResolvers<FrameBackdrop>();
  const abort = () => reject(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  void backdrop.open().then((made) => { if (signal.aborted) made.dispose(); else resolve(made); }, reject)
    .finally(() => signal.removeEventListener("abort", abort));
  return promise;
}

/** Share Video state of a frame source. */
export function useShareVideo({ source, ...save }: Props) {
  return useRenderedVideo({
    ...save, width: source.width, height: source.height, subject: source,
    hint: source.transparent ? "วิดีโอใช้พื้นหลังของธีม เพราะวิดีโอโปร่งใสไม่ได้" : undefined,
    async make(codec, onProgress, signal) {
      const renderer = await source.load();
      const backdrop = source.backdrop && await openBackdrop(source.backdrop, signal);
      try {
        return await renderShareVideo((progress) => renderer.frame(progress, true), source.width, source.height, source.photo, codec, onProgress, signal, backdrop);
      } finally {
        backdrop?.dispose();
      }
    },
  });
}

/** Renders a video client-side, then downloads it or hands it to the share sheet. Call it from a component that stays mounted while the action sheet closes, so a running render and its notes survive; notes surface through `onNote`. */
export function useRenderedVideo({ width, height, subject, make, hint, disabled = false, filename = "run-card.mp4", onNote }: RenderedProps) {
  const [codec, setCodec] = useState<string | null | undefined>(undefined);
  const [progress, setProgress] = useState<number | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const running = useRef<AbortController | null>(null);
  // The last finished render of this subject, so a second share press (a fresh user gesture) needs no new render.
  const rendered = useRef<Blob | null>(null);
  const shareable = useMemo(() => canShareMp4(filename), [filename]);

  useEffect(() => {
    let active = true;
    setCodec(undefined);
    void shareVideoSupport(width, height).then((found) => { if (active) setCodec(found); });
    return () => { active = false; };
  }, [width, height]);

  // A render belongs to one subject; any change or unmount discards it.
  useEffect(() => () => {
    running.current?.abort();
    running.current = null;
    rendered.current = null;
    setProgress(null);
    setOutcome(null);
  }, [subject]);

  async function render(controller: AbortController): Promise<Blob | null> {
    if (rendered.current) return rendered.current;
    if (!codec) return null;
    setProgress(0);
    const blob = await make(codec, (fraction) => { if (!controller.signal.aborted) setProgress(fraction); }, controller.signal);
    if (controller.signal.aborted) return null;
    rendered.current = blob;
    return blob;
  }

  async function start(mode: "download" | "share") {
    if (!codec) return;
    const controller = new AbortController();
    running.current = controller;
    setOutcome(null);
    try {
      const blob = await render(controller);
      if (!blob || controller.signal.aborted) return;
      if (mode === "download") { downloadMp4(blob, filename); return; }
      setProgress(null);
      try {
        await navigator.share({ files: [new File([blob], filename, { type: MP4 })] });
        if (!controller.signal.aborted) setOutcome("shared");
      } catch (failure) {
        if (controller.signal.aborted || (failure instanceof DOMException && failure.name === "AbortError")) return;
        // A long render can outlive the browser's user-activation window; the finished file stays for the next press.
        setOutcome(failure instanceof DOMException && failure.name === "NotAllowedError" ? "ready" : "shareFailed");
      }
    } catch (failure) {
      if (!controller.signal.aborted) setOutcome(failure instanceof MapFailure ? { failed: failure.message, again: failure.kind === "map" ? mode : undefined } : { failed: "สร้างวิดีโอไม่สำเร็จ ลองอีกครั้ง" });
    } finally {
      if (running.current === controller) {
        running.current = null;
        setProgress(null);
      }
    }
  }

  const rendering = progress !== null;
  const again = typeof outcome === "object" ? outcome?.again : undefined;
  const unsupported = codec === null;
  const note = typeof outcome === "object" && outcome ? { text: outcome.failed, alert: true }
    : outcome === "shareFailed" ? { text: "แชร์วิดีโอไม่สำเร็จ ลองอีกครั้ง", alert: true }
    : rendering ? { text: `กำลังสร้างวิดีโอ ${Math.floor(progress * 100)}%`, alert: false }
    : outcome === "ready" ? { text: "สร้างวิดีโอเสร็จแล้ว กดแชร์วิดีโออีกครั้งเพื่อส่ง", alert: false }
    : outcome === "shared" ? { text: "แชร์วิดีโอแล้ว", alert: false }
    : unsupported ? { text: "เบราว์เซอร์นี้สร้างวิดีโอไม่ได้", alert: false }
    : hint ? { text: hint, alert: false }
    : null;
  const noteText = note?.text ?? null;
  const noteAlert = note?.alert ?? false;
  useEffect(() => { onNote(noteText, noteAlert); }, [noteText, noteAlert, onNote]);
  useEffect(() => () => onNote(null, false), [onNote]);

  return {
    start: () => void start("download"),
    /** Present only when the browser reports it can share an MP4 file. */
    share: shareable && !unsupported ? () => void start("share") : undefined,
    /** Present after a save whose map failed to load. */
    retry: again && (() => void start(again)),
    disabled: disabled || rendering || codec === undefined || unsupported,
    busy: rendering,
    /** 0..1 while rendering, else null. */
    progress,
    cancel: () => running.current?.abort(),
    title: unsupported ? noteText ?? undefined : undefined,
  };
}
