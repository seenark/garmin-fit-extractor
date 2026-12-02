import { SHARE_TITLE_MAX_GRAPHEMES } from "./options";
import { graphemes } from "./text";

export const TITLE_PRESETS = ["Easy Run", "Long Run", "Tempo", "Intervals", "Race"] as const;

/** Cut typed or pasted text to the title limit by whole graphemes, so a Thai cluster is never split. */
export function clampTitle(text: string): string {
  const parts = graphemes(text);
  return parts.length <= SHARE_TITLE_MAX_GRAPHEMES ? text : parts.slice(0, SHARE_TITLE_MAX_GRAPHEMES).join("");
}
