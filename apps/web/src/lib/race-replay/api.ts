import { responseOrError } from "../runs-api";
import type { Track } from "./course";
import type { Best } from "./story";

export type RaceReplayData =
  | { status: "unavailable" }
  | { status: "available"; scene: string; tilesUrl: string; elapsedSeconds: number; track: Track; best: Best | null };

/** The owner's run second by second, for a run that has a Race Scene. Holds real coordinates, so nothing keeps it. */
export async function getRaceReplay(run: string): Promise<RaceReplayData> {
  return (await responseOrError(await fetch(`/api/v2/runs/${encodeURIComponent(run)}/race-replay`, { credentials: "same-origin", cache: "no-store" }))).json() as Promise<RaceReplayData>;
}
