import { DEFAULT_SHARE_OPTIONS, parseShareOptions, type ShareOptions } from "./options";

export const SHARE_OPTIONS_KEY = "runner-garage.share-options.v2";
/** v1 stored the map fade and roundness as 1..5 levels; v2 stores 0..1. */
const LEGACY_KEY = "runner-garage.share-options.v1";

function legacyOptions(): unknown {
  const old = JSON.parse(localStorage.getItem(LEGACY_KEY) ?? "null") as Record<string, unknown> | null;
  if (old === null || typeof old !== "object") return null;
  const level = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5 ? (value - 1) / 4 : undefined;
  return { ...old, mapFade: level(old.mapFade), mapRoundness: level(old.mapRoundness) };
}

/** Saved options, field by field validated. `title` is per run and never stored. */
export function loadShareOptions(): ShareOptions {
  try {
    const stored = localStorage.getItem(SHARE_OPTIONS_KEY);
    return { ...parseShareOptions(stored === null ? legacyOptions() : JSON.parse(stored)), title: DEFAULT_SHARE_OPTIONS.title };
  } catch {
    return { ...DEFAULT_SHARE_OPTIONS };
  }
}

export function saveShareOptions(options: ShareOptions): void {
  try {
    const { title: _title, ...stored } = options;
    localStorage.setItem(SHARE_OPTIONS_KEY, JSON.stringify(stored));
  } catch {
    // Storage full or blocked: the screen still works, options just are not remembered.
  }
}
