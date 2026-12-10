import { useEffect, useMemo, useState } from "react";
import { renderMapContext, type MapContextImage, type MapFrame } from "../../lib/share-card/map-context";
import type { SummaryModel } from "../../lib/summary-card/model";
import type { SummaryOptions } from "../../lib/summary-card/options";
import type { SummaryMaps } from "../../lib/summary-card/render";

interface Wanted { id: string; frame: MapFrame; tilesUrl: string }

// One raster per (frame, tilesUrl): later option changes and re-renders reuse it. A failed map is remembered as null, so it is not retried while the page lives.
const images = new Map<string, MapContextImage | null>();
const pending = new Map<string, Promise<void>>();
const keyOf = ({ frame: f, tilesUrl }: Wanted) => `${f.north},${f.south},${f.west},${f.east}|${tilesUrl}`;

function load(wanted: Wanted): Promise<void> {
  const key = keyOf(wanted);
  let found = pending.get(key);
  if (!found) {
    found = renderMapContext(wanted.frame, wanted.tilesUrl).then(
      (image) => { images.set(key, image); },
      () => { images.set(key, null); },
    ).finally(() => pending.delete(key));
    pending.set(key, found);
  }
  return found;
}

/** Maps the card draws for the chosen route layout. `loading` stays true until every wanted map has resolved, so a PNG is never saved with maps still missing. */
export function useSummaryMaps(model: SummaryModel, options: SummaryOptions): { maps: SummaryMaps; loading: boolean } {
  const wanted = useMemo<Wanted[]>(() => {
    if (!options.show.routes) return [];
    if (options.routeLayout === "overlay") return model.overlay ? [{ id: "overlay", frame: model.overlay.frame, tilesUrl: model.overlay.tilesUrl }] : [];
    return model.separateRoutes.map(({ id, frame, tilesUrl }) => ({ id, frame, tilesUrl }));
  }, [model, options.show.routes, options.routeLayout]);
  // Bumped when a raster lands; `maps` changes identity only then.
  const [resolved, setResolved] = useState(0);

  useEffect(() => {
    let active = true;
    const missing = wanted.filter((w) => !images.has(keyOf(w)));
    if (missing.length === 0) return;
    void Promise.all(missing.map(load)).then(() => { if (active) setResolved((n) => n + 1); });
    return () => { active = false; };
  }, [wanted]);

  return useMemo(() => {
    const separate = new Map<string, MapContextImage>();
    let overlay: MapContextImage | null = null;
    let loading = false;
    for (const w of wanted) {
      const key = keyOf(w);
      if (!images.has(key)) { loading = true; continue; }
      const image = images.get(key);
      if (!image) continue;
      if (w.id === "overlay" && options.routeLayout === "overlay") overlay = image;
      else separate.set(w.id, image);
    }
    return { maps: { separate, overlay }, loading };
  // `resolved` marks that the module cache changed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, resolved, options.routeLayout]);
}
