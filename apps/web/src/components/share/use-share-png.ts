import { useEffect, useState } from "react";
import { shareSvgToPng } from "../../lib/share-card/raster";
import type { FrameSource } from "./frame-source";

/** `source` is the exact value this PNG was drawn from. */
export interface SharePng { blob: Blob; url: string; source: FrameSource }

/** Option changes arrive continuously while a control is dragged; the raster waits until they stop. */
const SETTLE_MS = 150;

/** Renders the source's finished frame to the PNG the user will download. The preview shows this exact blob. */
export function useSharePng(source: FrameSource, attempt: number) {
  const [png, setPng] = useState<SharePng | null>(null);
  const [rendering, setRendering] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setRendering(true);
    setError(null);
    const timer = setTimeout(() => {
      (async () => {
        const renderer = await source.load();
        const blob = await shareSvgToPng(renderer.frame(1, false), source.width, source.height, source.photo);
        if (active) setPng({ blob, url: URL.createObjectURL(blob), source });
      })().catch(() => {
        if (active) setError("สร้างภาพไม่สำเร็จ ลองอีกครั้ง");
      }).finally(() => {
        if (active) setRendering(false);
      });
    }, SETTLE_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [source, attempt]);

  useEffect(() => () => { if (png) URL.revokeObjectURL(png.url); }, [png]);

  return { png, rendering, error };
}
