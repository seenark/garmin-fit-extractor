import { useEffect, useRef, useState } from "react";
import type { ShareInput } from "../../lib/share-card/model";
import { optionsInForce, SHARE_SIZES, type ShareOptions, type ShareStyleId } from "../../lib/share-card/options";
import { drawSharePhoto } from "../../lib/share-card/raster";
import type { ShareRenderContext } from "../../lib/share-card/styles";
import { renderShareSvg } from "../../lib/share-card/svg";
import { COLOR_THEMES } from "../../lib/share-card/themes";
import type { FrameSource } from "./frame-source";
import { useInlineInput } from "./use-inline-input";
import { loadStyleContext } from "./use-share-card-source";

interface Props {
  input: ShareInput; options: ShareOptions; photo: ImageBitmap | null;
  /** The card being drawn, for the moving background it may have. */
  source: FrameSource;
  /** Each retry of the PNG asks for the background again. */
  attempt: number;
  /** Shown while the PNG for these exact inputs is still being made. */
  visible: boolean;
}

/**
 * Live preview: the card as inline SVG, rebuilt at most once per animation frame, so dragging a control
 * never waits for the PNG raster. A photo or a map sits on a canvas underneath, as in the PNG.
 */
export function ShareLive({ input: shareInput, options, photo, source, attempt, visible }: Props) {
  const input = useInlineInput(shareInput);
  const host = useRef<HTMLDivElement>(null);
  const under = useRef<HTMLCanvasElement>(null);
  /** What is on the canvas. */
  const drawn = useRef<{ key: string; photo: ImageBitmap | null; map: boolean }>({ key: "", photo: null, map: false });
  const [waiting, setWaiting] = useState(false);
  // The style is drawn only once it has loaded; until then the previous frame stays.
  const [loaded, setLoaded] = useState<{ style: ShareStyleId; ctx: ShareRenderContext } | null>(null);
  const mapKey = `map ${source.width}x${source.height}`;

  /** The canvas for a map: the theme's background until a map is on it, then the last map until the next is there. */
  function mapCanvas(): CanvasRenderingContext2D | null {
    const canvas = under.current;
    if (!canvas) return null;
    if (drawn.current.key !== mapKey) {
      drawn.current = { key: mapKey, photo: null, map: false };
      canvas.width = source.width;
      canvas.height = source.height;
    }
    const context = canvas.getContext("2d");
    if (context && !drawn.current.map) {
      context.fillStyle = COLOR_THEMES[options.theme].background;
      context.fillRect(0, 0, source.width, source.height);
    }
    return context;
  }

  useEffect(() => {
    let active = true;
    void loadStyleContext(options.style).then((ctx) => { if (active) setLoaded({ style: options.style, ctx }); }, () => {});
    return () => { active = false; };
  }, [options.style]);

  useEffect(() => {
    if (!input || loaded?.style !== options.style || !visible) return;
    const frame = requestAnimationFrame(() => {
      if (!host.current || !under.current) return;
      const { width, height } = SHARE_SIZES[options.size];
      const chosen = optionsInForce(options);
      const rendered = chosen.background === "photo" && !photo ? { ...chosen, background: "theme" as const } : chosen;
      if (source.backdrop) mapCanvas();
      else {
        const drawsPhoto = Boolean(photo) && rendered.background === "photo";
        const key = drawsPhoto ? `${width}x${height}|${rendered.cropX}|${rendered.cropY}|${photo!.width}x${photo!.height}` : "";
        if (key !== drawn.current.key || photo !== drawn.current.photo) {
          drawn.current = { key, photo, map: false };
          const canvas = under.current;
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext("2d");
          if (context && drawsPhoto && photo) drawSharePhoto(context, { bitmap: photo, cropX: rendered.cropX, cropY: rendered.cropY }, width, height);
        }
      }
      host.current.style.setProperty("--share-ratio", String(width / height));
      host.current.innerHTML = renderShareSvg(input, rendered, { ...loaded.ctx, fontFaceCss: "" });
    });
    return () => cancelAnimationFrame(frame);
  }, [input, options, photo, source, loaded, visible]);

  useEffect(() => {
    const moving = source.backdrop;
    if (!moving || !visible) return;
    const controller = new AbortController();
    setWaiting(!(drawn.current.key === mapKey && drawn.current.map));
    void (async () => {
      const backdrop = await moving.preview();
      controller.signal.throwIfAborted();
      await backdrop.whenReady(1, controller.signal);
      const context = mapCanvas();
      if (!context) return;
      backdrop.draw(context, 1);
      drawn.current.map = true;
      setWaiting(false);
    })().catch(() => {
      // The PNG says what went wrong.
      if (!controller.signal.aborted) setWaiting(false);
    });
    return () => controller.abort();
  }, [source, attempt, visible]);

  return <div className="share-live" hidden={!visible}>
    <canvas ref={under} aria-hidden="true" />
    <div ref={host} aria-hidden="true" />
    {waiting && source.backdrop ? <p role="status">กำลังโหลดแผนที่…</p> : null}
  </div>;
}
