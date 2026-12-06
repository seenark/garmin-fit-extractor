import { createPortal } from "react-dom";
import { useEffect, useMemo, useRef, useState } from "react";
import { loadShareFonts } from "../../lib/share-card/fonts";
import type { ShareInput } from "../../lib/share-card/model";
import { SHARE_SIZES, type ShareOptions } from "../../lib/share-card/options";
import { drawSharePhoto } from "../../lib/share-card/raster";
import { loadShareStyle } from "../../lib/share-card/styles";
import { renderShareSvg } from "../../lib/share-card/svg";
import { SHARE_VIDEO } from "../../lib/share-card/video-file";

const AUTOPLAY_KEY = "runner-garage.share-autoplay.v1";
const DRAW_MS = SHARE_VIDEO.drawSeconds * 1000;

function loadAutoplay(): boolean {
  try {
    const stored = localStorage.getItem(AUTOPLAY_KEY);
    if (stored !== null) return stored === "1";
  } catch { /* blocked storage falls back to the motion preference */ }
  return !matchMedia("(prefers-reduced-motion: reduce)").matches;
}

interface Props { input: ShareInput; options: ShareOptions; photo: ImageBitmap | null; controlsHost: HTMLElement | null }

/** Object URL of `blob` for as long as the blob stays the same; revoked when it changes or on unmount. */
function useObjectUrl(blob: Blob | undefined): string | null {
  const [made, setMade] = useState<{ blob: Blob; url: string } | null>(null);
  useEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    setMade({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return made && made.blob === blob ? made.url : null;
}

/** Replay of the Share Video over the preview. Frames are inline SVG using the page's loaded Kanit faces, so no per-frame raster is needed. */
export function ShareReplay({ input: shareInput, options, photo, controlsHost }: Props) {
  const map = shareInput.mapImage;
  const mapUrl = useObjectUrl(map?.blob);
  // Frames are rebuilt every animation frame, so the map travels as a short object URL. Null while that URL is still being made.
  const input = useMemo(() => {
    if (!map?.blob) return shareInput;
    return mapUrl ? { ...shareInput, mapImage: { ...map, href: mapUrl } } : null;
  }, [shareInput, map, mapUrl]);
  const [autoplay, setAutoplay] = useState(loadAutoplay);
  const [playing, setPlaying] = useState(false);
  const layer = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLCanvasElement>(null);
  const token = useRef(0);
  // Autoplay runs once per visit to this style; an interrupted first play restarts with the new options.
  const pending = useRef(autoplay);

  async function play() {
    if (!input) return;
    const current = ++token.current;
    const [ctx] = await Promise.all([loadShareFonts(), loadShareStyle(options.style)]);
    if (current !== token.current || !layer.current || !backdrop.current) return;
    const { width, height } = SHARE_SIZES[options.size];
    const rendered = options.background === "photo" && !photo ? { ...options, background: "theme" as const } : options;
    const canvas = backdrop.current;
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (context && photo && rendered.background === "photo") drawSharePhoto(context, { bitmap: photo, cropX: options.cropX, cropY: options.cropY }, width, height);
    setPlaying(true);
    const host = layer.current;
    host.style.setProperty("--share-ratio", String(width / height));
    const start = performance.now();
    const frame = (now: number) => {
      if (current !== token.current) return;
      const progress = Math.min(1, (now - start) / DRAW_MS);
      host.innerHTML = renderShareSvg(input, rendered, { ...ctx, fontFaceCss: "", progress });
      if (progress < 1) requestAnimationFrame(frame);
      else { pending.current = false; setPlaying(false); }
    };
    requestAnimationFrame(frame);
  }

  useEffect(() => {
    if (pending.current) void play();
    return () => { token.current += 1; setPlaying(false); };
    // play reads the same input/options/photo this effect depends on.
  }, [input, options, photo]);

  function toggleAutoplay(next: boolean) {
    setAutoplay(next);
    try { localStorage.setItem(AUTOPLAY_KEY, next ? "1" : "0"); } catch { /* not remembered */ }
  }

  return <>
    <div className="share-replay" hidden={!playing} aria-hidden="true">
      <canvas ref={backdrop} />
      <div ref={layer} />
    </div>
    {controlsHost ? createPortal(<>
      <button type="button" className="secondary" onClick={() => void play()}>▶ เล่นอีกครั้ง</button>
      <label><input type="checkbox" checked={autoplay} onChange={(event) => toggleAutoplay(event.target.checked)} /> เล่นอัตโนมัติ</label>
    </>, controlsHost) : null}
  </>;
}
