import { useMemo, useRef } from "react";
import { loadShareFonts } from "../../lib/share-card/fonts";
import type { ShareInput } from "../../lib/share-card/model";
import { SHARE_SIZES, type ShareOptions } from "../../lib/share-card/options";
import { loadShareStyle } from "../../lib/share-card/styles";
import { renderShareSvg } from "../../lib/share-card/svg";
import type { FrameSource } from "./frame-source";
import { useInlineInput } from "./use-inline-input";

/** The run Share Card as a FrameSource. Its identity changes exactly when `input`, `options` or `photo` do. */
export function useShareCardSource(input: ShareInput, options: ShareOptions, photo: ImageBitmap | null): FrameSource {
  // Inline readiness must not change the source identity, or every map object URL would re-raster the PNG.
  const inlineInput = useInlineInput(input);
  const inlineRef = useRef(inlineInput);
  inlineRef.current = inlineInput;
  return useMemo<FrameSource>(() => {
    const { width, height } = SHARE_SIZES[options.size];
    // Photo mode without a loaded photo draws like theme until one is chosen.
    const rendered = options.background === "photo" && !photo ? { ...options, background: "theme" as const } : options;
    const opaque = rendered.background === "transparent" ? { ...rendered, background: "theme" as const } : rendered;
    return {
      width, height,
      photo: photo && rendered.background === "photo" ? { bitmap: photo, cropX: options.cropX, cropY: options.cropY } : null,
      transparent: rendered.background === "transparent",
      async load() {
        const [ctx] = await Promise.all([loadShareFonts(), loadShareStyle(options.style)]);
        return {
          frame: (progress, wantsOpaque) => renderShareSvg(input, wantsOpaque ? opaque : rendered, { ...ctx, progress }),
          inline: (progress) => inlineRef.current ? renderShareSvg(inlineRef.current, rendered, { ...ctx, fontFaceCss: "", progress }) : null,
        };
      },
    };
  }, [input, options, photo]);
}
