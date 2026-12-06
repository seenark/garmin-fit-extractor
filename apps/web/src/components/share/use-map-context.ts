import { useEffect, useState } from "react";
import { getMapFrame } from "../../lib/runs-api";
import { renderMapContext, type MapContextImage, type MapUnavailableReason } from "../../lib/share-card/map-context";

export type MapProblem = MapUnavailableReason | "render_failed";
type Outcome = { image: MapContextImage } | { problem: MapProblem };

// One map per run revision: later switches and slider moves reuse it, and a failure is retried by switching on again.
const images = new Map<string, MapContextImage>();
const pending = new Map<string, Promise<Outcome>>();

function load(activityId: string, key: string): Promise<Outcome> {
  let found = pending.get(key);
  if (!found) {
    found = (async (): Promise<Outcome> => {
      try {
        const frame = await getMapFrame(activityId);
        if (frame.status === "unavailable") return { problem: frame.reason };
        const image = await renderMapContext(frame.frame, frame.tilesUrl);
        images.set(key, image);
        return { image };
      } catch {
        return { problem: "render_failed" };
      }
    })().finally(() => pending.delete(key));
    pending.set(key, found);
  }
  return found;
}

/** The Map Context image of a run revision, made the first time `wanted` turns true. `problem` stays until the next attempt. */
export function useMapContext(activityId: string, revisionId: string, wanted: boolean) {
  const key = `${activityId}:${revisionId}`;
  const [result, setResult] = useState<{ key: string; outcome: Outcome } | null>(null);

  useEffect(() => {
    if (!wanted) return;
    const cached = images.get(key);
    if (cached) { setResult({ key, outcome: { image: cached } }); return; }
    let active = true;
    setResult(null);
    void load(activityId, key).then((outcome) => { if (active) setResult({ key, outcome }); });
    return () => { active = false; };
  }, [wanted, activityId, key]);

  const outcome = result?.key === key ? result.outcome : undefined;
  const image = outcome && "image" in outcome ? outcome.image : images.get(key) ?? null;
  const problem = outcome && "problem" in outcome ? outcome.problem : null;
  return { image, problem, loading: wanted && !outcome && !image };
}
