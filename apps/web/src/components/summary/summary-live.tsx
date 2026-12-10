import { useEffect, useRef } from "react";
import { drawSharePhoto } from "../../lib/share-card/raster";
import type { FrameSource } from "../share/frame-source";

interface Props { source: FrameSource; ready: boolean; /** Shown while the PNG for this exact source is still being made. */ visible: boolean }

/** Live preview: the finished card as inline SVG, redrawn at most once per animation frame. A photo background sits on a canvas underneath, as in the PNG. */
export function SummaryLive({ source, ready, visible }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!ready || !visible) return;
    let active = true;
    let frame = 0;
    void source.load().then((renderer) => {
      if (!active) return;
      frame = requestAnimationFrame(() => {
        const svg = renderer.inline(1);
        if (!active || svg === null || !host.current || !backdrop.current) return;
        const { width, height, photo } = source;
        const canvas = backdrop.current;
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (context && photo) drawSharePhoto(context, photo, width, height);
        host.current.style.setProperty("--share-ratio", String(width / height));
        host.current.innerHTML = svg;
      });
    }, () => {});
    return () => { active = false; cancelAnimationFrame(frame); };
  }, [source, ready, visible]);

  return <div className="share-live" hidden={!visible} aria-hidden="true">
    <canvas ref={backdrop} />
    <div ref={host} />
  </div>;
}
