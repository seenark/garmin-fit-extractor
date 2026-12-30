import { useEffect, useMemo, useRef } from "react";
import { flyoverScript } from "../../lib/share-card/flyover";
import { loadShareFonts } from "../../lib/share-card/fonts";
import type { ShareInput } from "../../lib/share-card/model";
import { optionsInForce, SHARE_SIZES, type ShareOptions, type ShareStyleId } from "../../lib/share-card/options";
import { loadShareStyle, type ShareRenderContext } from "../../lib/share-card/styles";
import { renderShareSvg } from "../../lib/share-card/svg";
import { createPreviewMap, openBackdrop } from "./flyover-backdrop";
import type { FrameSource } from "./frame-source";
import { useInlineInput } from "./use-inline-input";

/** The render context of a style, with the heavy faces when it draws them. */
export function loadStyleContext(id: ShareStyleId): Promise<ShareRenderContext> {
  // Every style needs the base faces: they load beside the style's own chunk.
  void loadShareFonts().catch(() => {});
  return loadShareStyle(id).then((style) => loadShareFonts(style.heavy));
}

/** The run Share Card as a FrameSource. Its identity changes exactly when `input`, `options` or `photo` do. */
export function useShareCardSource(input: ShareInput, options: ShareOptions, photo: ImageBitmap | null): FrameSource {
  // Inline readiness must not change the source identity, or every map object URL would re-raster the PNG.
  const inlineInput = useInlineInput(input);
  const inlineRef = useRef(inlineInput);
  inlineRef.current = inlineInput;
  const place = options.style === "flyover" ? input.place ?? null : null;
  const previewMap = useMemo(() => place && createPreviewMap(place, options.size), [place, options.size]);
  useEffect(() => {
    previewMap?.open();
    return () => previewMap?.close();
  }, [previewMap]);
  return useMemo<FrameSource>(() => {
    const { width, height } = SHARE_SIZES[options.size];
    const chosen = optionsInForce(options);
    // Photo mode without a loaded photo draws like theme until one is chosen.
    const rendered = chosen.background === "photo" && !photo ? { ...chosen, background: "theme" as const } : chosen;
    const opaque = rendered.background === "transparent" ? { ...rendered, background: "theme" as const } : rendered;
    const script = place && flyoverScript(place, input.routeShape, chosen);
    return {
      width, height,
      photo: photo && rendered.background === "photo" ? { bitmap: photo, cropX: rendered.cropX, cropY: rendered.cropY } : null,
      transparent: rendered.background === "transparent",
      backdrop: place && previewMap && script
        ? { preview: () => previewMap.backdrop(script), open: () => openBackdrop(place, chosen.size, script) }
        : undefined,
      async load() {
        const ctx = await loadStyleContext(options.style);
        return {
          frame: (progress, wantsOpaque) => renderShareSvg(input, wantsOpaque ? opaque : rendered, { ...ctx, progress }),
          inline: (progress) => inlineRef.current ? renderShareSvg(inlineRef.current, rendered, { ...ctx, fontFaceCss: "", progress }) : null,
        };
      },
    };
  }, [input, options, photo]);
}
