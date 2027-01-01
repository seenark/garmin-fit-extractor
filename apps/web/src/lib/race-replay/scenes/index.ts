// Every Race Scene, by the id the server knows it by. Each is its own chunk.
import type { RaceScene } from "./scene";

const SCENES: Record<string, () => Promise<{ default: RaceScene }>> = {
  "bangsaen21-2026": () => import("./bangsaen21-2026"),
};

/** Null when this build does not have the scene, as right after a server update. */
export async function loadScene(id: string): Promise<RaceScene | null> {
  return (await SCENES[id]?.())?.default ?? null;
}
