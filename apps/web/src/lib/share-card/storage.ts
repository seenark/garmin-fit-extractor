import { DEFAULT_SHARE_OPTIONS, parseShareOptions, type ShareOptions } from "./options";

export const SHARE_OPTIONS_KEY = "runner-garage.share-options.v1";

/** Saved options, field by field validated. `title` is per run and never stored. */
export function loadShareOptions(): ShareOptions {
  try {
    return { ...parseShareOptions(JSON.parse(localStorage.getItem(SHARE_OPTIONS_KEY) ?? "null")), title: DEFAULT_SHARE_OPTIONS.title };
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
