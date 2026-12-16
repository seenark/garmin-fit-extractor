import { useMemo, useRef } from "react";
import { loadShareFonts } from "../../lib/share-card/fonts";
import { SHARE_SIZES } from "../../lib/share-card/options";
import type { SummaryMaps } from "../../lib/summary-card/render";
import type { WrapSlide } from "../../lib/year-wrap/model";
import type { WrapOptions } from "../../lib/year-wrap/options";
import { renderWrapSvg } from "../../lib/year-wrap/render";
import type { FrameSource } from "../share/frame-source";
import { photoDataUrl } from "../shoe-card/use-shoe-source";
import { useInlineMaps } from "../summary/use-summary-source";

interface Wrap { year: number; upToToday: boolean }

/**
 * Every visible slide as a FrameSource, in order. All of them change identity together when the slides, the wrap, the options, the photo or the
 * maps do, so the preview, share-all and the combined video always draw from one consistent set. Inline readiness never changes identity.
 */
export function useWrapSources(slides: readonly WrapSlide[], wrap: Wrap, options: WrapOptions, photo: ImageBitmap | null, maps: SummaryMaps): { sources: FrameSource[]; inlineReady: boolean } {
  const { year, upToToday } = wrap;
  const inline = useInlineMaps(maps);
  const inlineMaps = useRef(inline);
  inlineMaps.current = inline;
  const sources = useMemo<FrameSource[]>(() => {
    const { width, height } = SHARE_SIZES[options.size];
    // Photo mode without a loaded photo draws like theme until one is chosen.
    const rendered = options.background === "photo" && !photo ? { ...options, background: "theme" as const } : options;
    const opaque = rendered.background === "transparent" ? { ...rendered, background: "theme" as const } : rendered;
    return slides.map((slide) => ({
      width, height,
      photo: photo && rendered.background === "photo" ? { bitmap: photo, cropX: options.cropX, cropY: options.cropY } : null,
      transparent: rendered.background === "transparent",
      async load() {
        const [{ measure, fontFaceCss }, shoePhotoHref] = await Promise.all([loadShareFonts(), slide.id === "shoe" && slide.photoUrl ? photoDataUrl(slide.photoUrl) : null]);
        return {
          frame: (progress, wantsOpaque) => renderWrapSvg(slide, wantsOpaque ? opaque : rendered, { progress, measure, fontFaceCss, opaque: wantsOpaque, year, upToToday, maps, shoePhotoHref }),
          inline: (progress) => inlineMaps.current ? renderWrapSvg(slide, rendered, { progress, measure, fontFaceCss: "", opaque: false, year, upToToday, maps: inlineMaps.current, shoePhotoHref }) : null,
        };
      },
    }));
  }, [slides, year, upToToday, options, photo, maps]);
  return { sources, inlineReady: inline !== null };
}
