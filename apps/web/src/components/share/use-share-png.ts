import { useEffect, useState } from "react";
import { MapFailure } from "../../lib/real-map/failure";
import { shareSvgToPng, type RasterUnder } from "../../lib/share-card/raster";
import type { FrameSource } from "./frame-source";

/** `source` is the exact value this PNG was drawn from. */
export interface SharePng { blob: Blob; url: string; source: FrameSource }

/** Option changes arrive continuously while a control is dragged; the raster waits until they stop. */
const SETTLE_MS = 150;

/** Renders the source's finished frame to the PNG the user will download. The preview shows this exact blob. */
/** `hold`: there is no card to draw yet. */
export function useSharePng(source: FrameSource, attempt: number, hold = false) {
  const [png, setPng] = useState<SharePng | null>(null);
  const [rendering, setRendering] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setRendering(true);
    setError(null);
    if (hold) return;
    const timer = setTimeout(() => {
      (async () => {
        const renderer = await source.load();
        // A card given up on must not reach for its map.
        controller.signal.throwIfAborted();
        let under: RasterUnder | null = source.photo;
        if (source.backdrop) {
          const backdrop = await source.backdrop.preview();
          await backdrop.whenReady(1, controller.signal);
          under = document.createElement("canvas");
          under.width = source.width;
          under.height = source.height;
          const context = under.getContext("2d");
          if (!context) throw new Error("เบราว์เซอร์นี้ไม่รองรับ Canvas");
          // Drawn in the task that found it ready: the Replay shares this backdrop and moves it.
          backdrop.draw(context, 1);
        }
        const blob = await shareSvgToPng(renderer.frame(1, false), source.width, source.height, under);
        if (active) setPng({ blob, url: URL.createObjectURL(blob), source });
      })().catch((failure) => {
        if (active) setError(failure instanceof MapFailure ? failure.message : "สร้างภาพไม่สำเร็จ ลองอีกครั้ง");
      }).finally(() => {
        if (active) setRendering(false);
      });
    }, SETTLE_MS);
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [source, attempt, hold]);

  useEffect(() => () => { if (png) URL.revokeObjectURL(png.url); }, [png]);

  return { png, rendering, error };
}
