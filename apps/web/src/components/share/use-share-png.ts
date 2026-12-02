import { useEffect, useState } from "react";
import { loadShareFonts } from "../../lib/share-card/fonts";
import type { ShareInput } from "../../lib/share-card/model";
import { SHARE_SIZES, type ShareOptions } from "../../lib/share-card/options";
import { shareSvgToPng } from "../../lib/share-card/raster";
import { renderShareSvg } from "../../lib/share-card/svg";

export interface SharePng { blob: Blob; url: string }

/** Renders the pinned input to the PNG the user will download. The preview shows this exact blob. */
export function useSharePng(input: ShareInput, options: ShareOptions, attempt: number) {
  const [png, setPng] = useState<SharePng | null>(null);
  const [rendering, setRendering] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setRendering(true);
    setError(null);
    (async () => {
      const ctx = await loadShareFonts();
      const { width, height } = SHARE_SIZES[options.size];
      const blob = await shareSvgToPng(renderShareSvg(input, options, ctx), width, height);
      if (active) setPng({ blob, url: URL.createObjectURL(blob) });
    })().catch(() => {
      if (active) setError("สร้างภาพไม่สำเร็จ ลองอีกครั้ง");
    }).finally(() => {
      if (active) setRendering(false);
    });
    return () => { active = false; };
  }, [input, options, attempt]);

  useEffect(() => () => { if (png) URL.revokeObjectURL(png.url); }, [png]);

  return { png, rendering, error };
}
