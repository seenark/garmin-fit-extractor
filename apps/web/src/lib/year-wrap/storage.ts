import { DEFAULT_WRAP_OPTIONS, parseWrapOptions, type WrapOptions } from "./options";

/** Its own key: never shared with the Share Card or Summary Card options. */
export const WRAP_OPTIONS_KEY = "runner-garage.year-wrap-options.v1";

export function loadWrapOptions(): WrapOptions {
  try {
    const stored = localStorage.getItem(WRAP_OPTIONS_KEY);
    return parseWrapOptions(stored === null ? null : JSON.parse(stored));
  } catch {
    return { ...DEFAULT_WRAP_OPTIONS, show: { ...DEFAULT_WRAP_OPTIONS.show }, lines: { ...DEFAULT_WRAP_OPTIONS.lines }, months: { ...DEFAULT_WRAP_OPTIONS.months } };
  }
}

export function saveWrapOptions(options: WrapOptions): void {
  try {
    localStorage.setItem(WRAP_OPTIONS_KEY, JSON.stringify(options));
  } catch {
    // Storage full or blocked: the screen still works, options just are not remembered.
  }
}
