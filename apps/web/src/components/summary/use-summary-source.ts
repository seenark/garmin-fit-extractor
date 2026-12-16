import { useEffect, useMemo, useRef, useState } from "react";
import { loadShareFonts } from "../../lib/share-card/fonts";
import type { MapContextImage } from "../../lib/share-card/map-context";
import { SHARE_SIZES } from "../../lib/share-card/options";
import type { SummaryModel } from "../../lib/summary-card/model";
import type { SummaryOptions } from "../../lib/summary-card/options";
import { renderSummarySvg, type SummaryMaps } from "../../lib/summary-card/render";
import type { FrameSource } from "../share/frame-source";

/** Inline SVG points at short object URLs instead of multi-megabyte data URLs; null while they are being made. */
export function useInlineMaps(maps: SummaryMaps): SummaryMaps | null {
  const [made, setMade] = useState<{ maps: SummaryMaps; inline: SummaryMaps } | null>(null);
  useEffect(() => {
    const urls: string[] = [];
    const swap = (image: MapContextImage): MapContextImage => {
      if (!image.blob) return image;
      const href = URL.createObjectURL(image.blob);
      urls.push(href);
      return { ...image, href };
    };
    setMade({ maps, inline: { separate: new Map([...maps.separate].map(([id, image]) => [id, swap(image)])), overlay: maps.overlay && swap(maps.overlay) } });
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, [maps]);
  return made?.maps === maps ? made.inline : null;
}

/** The Summary Card as a FrameSource; `inlineReady` says the live preview can draw. The source identity changes exactly when `model`, `options`, `maps` or `photo` do. */
export function useSummarySource(model: SummaryModel, options: SummaryOptions, maps: SummaryMaps, photo: ImageBitmap | null): { source: FrameSource; inlineReady: boolean } {
  // Inline readiness must not change the source identity, or every map object URL would re-raster the PNG.
  const inline = useInlineMaps(maps);
  const inlineRef = useRef(inline);
  inlineRef.current = inline;
  const source = useMemo<FrameSource>(() => {
    const { width, height } = SHARE_SIZES[options.size];
    // Photo mode without a loaded photo draws like theme until one is chosen.
    const rendered = options.background === "photo" && !photo ? { ...options, background: "theme" as const } : options;
    const opaque = rendered.background === "transparent" ? { ...rendered, background: "theme" as const } : rendered;
    return {
      width, height,
      photo: photo && rendered.background === "photo" ? { bitmap: photo, cropX: options.cropX, cropY: options.cropY } : null,
      transparent: rendered.background === "transparent",
      async load() {
        const { measure, fontFaceCss } = await loadShareFonts();
        return {
          frame: (progress, wantsOpaque) => renderSummarySvg(model, wantsOpaque ? opaque : rendered, { progress, maps, measure, fontFaceCss, opaque: wantsOpaque }),
          inline: (progress) => inlineRef.current ? renderSummarySvg(model, rendered, { progress, maps: inlineRef.current, measure, fontFaceCss: "", opaque: false }) : null,
        };
      },
    };
  }, [model, options, maps, photo]);
  return { source, inlineReady: inline !== null };
}
