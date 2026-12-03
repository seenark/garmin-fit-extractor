import { useEffect, useState } from "react";
import { loadShareFonts } from "../../lib/share-card/fonts";
import type { ShareInput } from "../../lib/share-card/model";
import { SHARE_SIZES, type ShareOptions, type ShareStyleId } from "../../lib/share-card/options";
import { shareSvgToPng } from "../../lib/share-card/raster";
import { loadShareStyle } from "../../lib/share-card/styles";
import { renderShareSvg } from "../../lib/share-card/svg";

const THUMB_LONG_EDGE = 240;
const DEBOUNCE_MS = 400;

/** Small previews of the given Share Styles, drawn from the user's pinned numbers with the current options. Redrawn after input settles, not per keystroke. */
export function useStyleThumbnails(input: ShareInput, options: ShareOptions, photo: ImageBitmap | null, styles: readonly ShareStyleId[]): Partial<Record<ShareStyleId, string>> {
  const [urls, setUrls] = useState<Partial<Record<ShareStyleId, string>>>({});

  useEffect(() => {
    let active = true;
    const made: string[] = [];
    const timer = window.setTimeout(async () => {
      const ctx = await loadShareFonts();
      const { width, height } = SHARE_SIZES[options.size];
      const scale = THUMB_LONG_EDGE / Math.max(width, height);
      const rendered = options.background === "photo" && !photo ? { ...options, background: "theme" as const } : options;
      const raster = photo && rendered.background === "photo" ? { bitmap: photo, cropX: options.cropX, cropY: options.cropY } : null;
      const next: Partial<Record<ShareStyleId, string>> = {};
      for (const id of styles) {
        try {
          await loadShareStyle(id);
          const blob = await shareSvgToPng(renderShareSvg(input, { ...rendered, style: id }, ctx), Math.round(width * scale), Math.round(height * scale), raster);
          next[id] = URL.createObjectURL(blob);
          made.push(next[id]);
        } catch { /* a style that fails to draw keeps a text-only button */ }
        if (!active) return;
      }
      setUrls(next);
    }, DEBOUNCE_MS);
    return () => {
      active = false;
      window.clearTimeout(timer);
      // Revoked with the next render's effect cleanup, after React has swapped the images.
      window.setTimeout(() => made.forEach((url) => URL.revokeObjectURL(url)), 2000);
    };
  }, [input, options, photo, styles]);

  return urls;
}
