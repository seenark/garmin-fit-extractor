import { useEffect, useState } from "react";
import { loadShareFonts } from "../../lib/share-card/fonts";
import type { ShareInput } from "../../lib/share-card/model";
import { SHARE_SIZES, type ShareOptions } from "../../lib/share-card/options";
import { shareSvgToPng } from "../../lib/share-card/raster";
import { loadShareStyle } from "../../lib/share-card/styles";
import { renderShareSvg } from "../../lib/share-card/svg";

/** `input`, `options` and `photo` are the exact values this PNG was drawn from. */
export interface SharePng { blob: Blob; url: string; input: ShareInput; options: ShareOptions; photo: ImageBitmap | null }

/** Option changes arrive continuously while a control is dragged; the raster waits until they stop. */
const SETTLE_MS = 150;

/** Renders the pinned input to the PNG the user will download. The preview shows this exact blob. */
export function useSharePng(input: ShareInput, options: ShareOptions, attempt: number, photo: ImageBitmap | null = null) {
  const [png, setPng] = useState<SharePng | null>(null);
  const [rendering, setRendering] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setRendering(true);
    setError(null);
    const timer = setTimeout(() => {
      (async () => {
        const [ctx] = await Promise.all([loadShareFonts(), loadShareStyle(options.style)]);
        const { width, height } = SHARE_SIZES[options.size];
        // Photo mode without a loaded photo draws like theme until one is chosen.
        const rendered = options.background === "photo" && !photo ? { ...options, background: "theme" as const } : options;
        const blob = await shareSvgToPng(renderShareSvg(input, rendered, ctx), width, height, photo && rendered.background === "photo" ? { bitmap: photo, cropX: options.cropX, cropY: options.cropY } : null);
        if (active) setPng({ blob, url: URL.createObjectURL(blob), input, options, photo });
      })().catch(() => {
        if (active) setError("สร้างภาพไม่สำเร็จ ลองอีกครั้ง");
      }).finally(() => {
        if (active) setRendering(false);
      });
    }, SETTLE_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [input, options, attempt, photo]);

  useEffect(() => () => { if (png) URL.revokeObjectURL(png.url); }, [png]);

  return { png, rendering, error };
}
