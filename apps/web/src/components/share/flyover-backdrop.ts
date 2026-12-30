// The real map under a Flyover card. The map's code is imported dynamically, not statically, so a runner who never draws a place downloads none of it.
import { MapFailure } from "../../lib/real-map/failure";
import type { RealMap } from "../../lib/real-map/map";
import type { MapPlayback, MapScript } from "../../lib/real-map/playback";
import type { RunPlace } from "../../lib/share-card/flyover";
import { SHARE_SIZES, type ShareSize } from "../../lib/share-card/options";
import type { FrameBackdrop } from "./frame-source";

async function createMap({ provinces, province, tilesUrl }: RunPlace, size: ShareSize): Promise<RealMap> {
  const { createRealMap } = await import("../../lib/real-map/map");
  return createRealMap({ provinces, lit: [province], tilesUrl, size: SHARE_SIZES[size] });
}

async function playbackOn(map: RealMap, size: ShareSize, script: MapScript): Promise<MapPlayback> {
  const { createMapPlayback } = await import("../../lib/real-map/playback");
  return createMapPlayback(map, SHARE_SIZES[size], () => script);
}

function backdropOf(playback: MapPlayback, { seconds }: MapScript): FrameBackdrop {
  return {
    ready: (progress, playing) => playback.ready(progress * seconds, playing),
    whenReady: (progress, signal) => playback.whenReady(progress * seconds, signal),
    draw: (context, progress) => playback.draw(context, progress * seconds),
    dispose: () => playback.dispose(),
  };
}

/** A map of its own for a save; the caller disposes it. */
export async function openBackdrop(place: RunPlace, size: ShareSize, script: MapScript): Promise<FrameBackdrop> {
  const map = await createMap(place, size);
  try {
    return backdropOf(await playbackOn(map, size, script), script);
  } catch (failure) {
    map.dispose();
    throw failure;
  }
}

/**
 * The one map the still and the Replay share for a run at a size, whatever else on the card changes. Made when first asked for,
 * made anew after it failed, and gone once closed: a card drawn before then can no longer reach it.
 */
export function createPreviewMap(place: RunPlace, size: ShareSize) {
  let made: Promise<RealMap> | null = null;
  let closed = false;
  const failed = new WeakSet<RealMap>();
  /** Disposes the map, also one still being made. */
  const drop = () => {
    void made?.then((map) => map.dispose(), () => {});
    made = null;
  };

  async function held(): Promise<RealMap> {
    if (closed) throw new DOMException("Aborted", "AbortError");
    const mine = made ??= createMap(place, size);
    let map: RealMap;
    try {
      map = await mine;
    } catch (failure) {
      if (made === mine) made = null;
      throw failure;
    }
    if (made !== mine) throw new DOMException("Aborted", "AbortError");
    if (!failed.has(map)) return map;
    drop();
    return held();
  }

  return {
    open: () => { closed = false; },
    close: () => { closed = true; drop(); },
    /** Its `dispose` does nothing: the map outlives the cards drawn on it. */
    async backdrop(script: MapScript): Promise<FrameBackdrop> {
      const map = await held();
      const backdrop = backdropOf(await playbackOn(map, size, script), script);
      const lost = (failure: unknown): never => {
        if (failure instanceof MapFailure) failed.add(map);
        throw failure;
      };
      return {
        ready(progress, playing) {
          try { return backdrop.ready(progress, playing); } catch (failure) { return lost(failure); }
        },
        whenReady: (progress, signal) => backdrop.whenReady(progress, signal).catch(lost),
        draw(context, progress) {
          try { backdrop.draw(context, progress); } catch (failure) { lost(failure); }
        },
        dispose: () => {},
      };
    },
  };
}
