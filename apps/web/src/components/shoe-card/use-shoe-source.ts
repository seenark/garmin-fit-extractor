import { useMemo } from "react";
import { loadShareFonts } from "../../lib/share-card/fonts";
import { SHARE_SIZES } from "../../lib/share-card/options";
import type { ShoeCardModel } from "../../lib/shoe-card/model";
import type { ShoeCardOptions } from "../../lib/shoe-card/options";
import { renderShoeCardSvg } from "../../lib/shoe-card/render";
import type { FrameSource } from "../share/frame-source";

let latest: { url: string; href: Promise<string | null> } | null = null;

/**
 * The shoe photo as a data URL. Only the latest URL is kept (a screen shows one shoe, and its URL carries a version, so a new photo is a new URL),
 * so the cache never outgrows one photo. A failed fetch gives null, is not kept, and the emblem is drawn.
 */
export function photoDataUrl(url: string): Promise<string | null> {
  if (latest?.url === url) return latest.href;
  const href = fetch(url, { credentials: "same-origin" })
    .then(async (response) => {
      if (!response.ok) return null;
      const blob = await response.blob();
      return await new Promise<string | null>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      });
    })
    .catch(() => null);
  const entry = { url, href };
  latest = entry;
  void href.then((value) => { if (value === null && latest === entry) latest = null; });
  return href;
}

/** The Shoe Card as a FrameSource. Its identity changes exactly when `model`, `options` or `photo` (the background photo) do. */
export function useShoeSource(model: ShoeCardModel, options: ShoeCardOptions, photo: ImageBitmap | null): FrameSource {
  return useMemo<FrameSource>(() => {
    const { width, height } = SHARE_SIZES[options.size];
    const rendered = options.background === "photo" && !photo ? { ...options, background: "theme" as const } : options;
    const opaque = rendered.background === "transparent" ? { ...rendered, background: "theme" as const } : rendered;
    return {
      width, height,
      photo: photo && rendered.background === "photo" ? { bitmap: photo, cropX: options.cropX, cropY: options.cropY } : null,
      transparent: rendered.background === "transparent",
      async load() {
        const [{ measure, fontFaceCss }, photoHref] = await Promise.all([loadShareFonts(), model.photoUrl ? photoDataUrl(model.photoUrl) : null]);
        return {
          frame: (progress, wantsOpaque) => renderShoeCardSvg(model, wantsOpaque ? opaque : rendered, { progress, photoHref, measure, fontFaceCss, opaque: wantsOpaque }),
          inline: (progress) => renderShoeCardSvg(model, rendered, { progress, photoHref, measure, fontFaceCss: "", opaque: false }),
        };
      },
    };
  }, [model, options, photo]);
}
