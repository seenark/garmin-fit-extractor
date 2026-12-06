import { useEffect, useRef, useState } from "react";
import { loadShareFonts } from "../../lib/share-card/fonts";
import type { ShareInput } from "../../lib/share-card/model";
import { SHARE_SIZES, type ShareOptions, type ShareStyleId } from "../../lib/share-card/options";
import { drawSharePhoto } from "../../lib/share-card/raster";
import { loadShareStyle, type ShareRenderContext } from "../../lib/share-card/styles";
import { renderShareSvg } from "../../lib/share-card/svg";
import { useInlineInput } from "./use-inline-input";

interface Props { input: ShareInput; options: ShareOptions; photo: ImageBitmap | null; /** Shown while the PNG for these exact inputs is still being made. */ visible: boolean }

/**
 * Live preview: the card as inline SVG, rebuilt at most once per animation frame, so dragging a control
 * never waits for the PNG raster. A photo background sits on a canvas underneath, as in the PNG.
 */
export function ShareLive({ input: shareInput, options, photo, visible }: Props) {
  const input = useInlineInput(shareInput);
  const host = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLCanvasElement>(null);
  const backdropKey = useRef<{ key: string; photo: ImageBitmap | null }>({ key: "", photo: null });
  // The style is drawn only once it has loaded; until then the previous frame stays.
  const [loaded, setLoaded] = useState<{ style: ShareStyleId; ctx: ShareRenderContext } | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([loadShareFonts(), loadShareStyle(options.style)]).then(([ctx]) => { if (active) setLoaded({ style: options.style, ctx }); }, () => {});
    return () => { active = false; };
  }, [options.style]);

  useEffect(() => {
    if (!input || loaded?.style !== options.style || !visible) return;
    const frame = requestAnimationFrame(() => {
      if (!host.current || !backdrop.current) return;
      const { width, height } = SHARE_SIZES[options.size];
      const rendered = options.background === "photo" && !photo ? { ...options, background: "theme" as const } : options;
      const drawsPhoto = Boolean(photo) && rendered.background === "photo";
      const key = drawsPhoto ? `${width}x${height}|${options.cropX}|${options.cropY}|${photo!.width}x${photo!.height}` : "";
      if (key !== backdropKey.current.key || photo !== backdropKey.current.photo) {
        backdropKey.current = { key, photo };
        const canvas = backdrop.current;
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (context && drawsPhoto && photo) drawSharePhoto(context, { bitmap: photo, cropX: options.cropX, cropY: options.cropY }, width, height);
      }
      host.current.style.setProperty("--share-ratio", String(width / height));
      host.current.innerHTML = renderShareSvg(input, rendered, { ...loaded.ctx, fontFaceCss: "" });
    });
    return () => cancelAnimationFrame(frame);
  }, [input, options, photo, loaded, visible]);

  return <div className="share-live" hidden={!visible} aria-hidden="true">
    <canvas ref={backdrop} />
    <div ref={host} />
  </div>;
}
