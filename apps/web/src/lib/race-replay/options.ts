// What the viewer chose, kept on this device. The camera and the moment are not kept: every replay opens with its own opening.
import type { ClipSeconds, Contrast, RivalId } from "./story";

export interface ReplayChoices { rival: RivalId; seconds: ClipSeconds; contrast: Contrast; ground: "satellite" | "street" }
export const DEFAULT_CHOICES: ReplayChoices = { rival: "average", seconds: 60, contrast: 2, ground: "satellite" };
const KEY = "runner-garage.race-replay.v1";

const ALLOWED: { [K in keyof ReplayChoices]: readonly ReplayChoices[K][] } = {
  rival: ["average", "best"], seconds: [30, 60, 120], contrast: [1, 2, 3], ground: ["satellite", "street"],
};

export function loadChoices(): ReplayChoices {
  const choices = { ...DEFAULT_CHOICES };
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Record<keyof ReplayChoices, unknown>> | null;
    for (const key of Object.keys(ALLOWED) as (keyof ReplayChoices)[]) if ((ALLOWED[key] as readonly unknown[]).includes(stored?.[key])) Object.assign(choices, { [key]: stored![key] });
  } catch { /* A broken value or blocked storage means the defaults. */ }
  return choices;
}
export function saveChoices(choices: ReplayChoices): void {
  try { localStorage.setItem(KEY, JSON.stringify(choices)); } catch { /* Kept for this visit only. */ }
}
