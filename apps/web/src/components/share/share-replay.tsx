import { useEffect, useRef, useState } from "react";
import { drawSharePhoto } from "../../lib/share-card/raster";
import { SHARE_VIDEO } from "../../lib/share-card/video-file";
import type { FrameSource } from "./frame-source";

interface Props { source: FrameSource; /** Each increment plays the Replay once. */ playCount: number; /** Length of the draw-in; defaults to the Share Video's. */ drawSeconds?: number }

/** Replay of the Share Video over the preview. Frames are inline SVG using the page's loaded Kanit faces, so no per-frame raster is needed. */
export function ShareReplay({ source, playCount, drawSeconds = SHARE_VIDEO.drawSeconds }: Props) {
  const [playing, setPlaying] = useState(false);
  const layer = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLCanvasElement>(null);
  const token = useRef(0);

  async function play() {
    const current = ++token.current;
    const renderer = await source.load();
    if (current !== token.current || !layer.current || !backdrop.current || renderer.inline(0) === null) return;
    const { width, height, photo } = source;
    const canvas = backdrop.current;
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (context && photo) drawSharePhoto(context, photo, width, height);
    setPlaying(true);
    const host = layer.current;
    host.style.setProperty("--share-ratio", String(width / height));
    const start = performance.now();
    const frame = (now: number) => {
      if (current !== token.current) return;
      const progress = Math.min(1, (now - start) / (drawSeconds * 1000));
      host.innerHTML = renderer.inline(progress) ?? "";
      if (progress < 1) requestAnimationFrame(frame);
      else setPlaying(false);
    };
    requestAnimationFrame(frame);
  }

  // Replay runs only when the user presses play; any change to what is shown stops it.
  useEffect(() => { if (playCount > 0) void play(); }, [playCount]);
  useEffect(() => () => { token.current += 1; setPlaying(false); }, [source]);

  return <div className="share-replay" hidden={!playing} aria-hidden="true">
    <canvas ref={backdrop} />
    <div ref={layer} />
  </div>;
}
