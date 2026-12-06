import { useEffect, useRef, useState } from "react";
import { loadShareFonts } from "../../lib/share-card/fonts";
import type { ShareInput } from "../../lib/share-card/model";
import { SHARE_SIZES, type ShareOptions } from "../../lib/share-card/options";
import { drawSharePhoto } from "../../lib/share-card/raster";
import { loadShareStyle } from "../../lib/share-card/styles";
import { renderShareSvg } from "../../lib/share-card/svg";
import { SHARE_VIDEO } from "../../lib/share-card/video-file";
import { useInlineInput } from "./use-inline-input";

const DRAW_MS = SHARE_VIDEO.drawSeconds * 1000;

interface Props { input: ShareInput; options: ShareOptions; photo: ImageBitmap | null; /** Each increment plays the Replay once. */ playCount: number }

/** Replay of the Share Video over the preview. Frames are inline SVG using the page's loaded Kanit faces, so no per-frame raster is needed. */
export function ShareReplay({ input: shareInput, options, photo, playCount }: Props) {
  const input = useInlineInput(shareInput);

  const [playing, setPlaying] = useState(false);
  const layer = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLCanvasElement>(null);
  const token = useRef(0);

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
      else setPlaying(false);
    };
    requestAnimationFrame(frame);
  }

  // Replay runs only when the user presses play; any change to what is shown stops it.
  useEffect(() => { if (playCount > 0) void play(); }, [playCount]);
  useEffect(() => () => { token.current += 1; setPlaying(false); }, [input, options, photo]);

  return <div className="share-replay" hidden={!playing} aria-hidden="true">
    <canvas ref={backdrop} />
    <div ref={layer} />
  </div>;
}
