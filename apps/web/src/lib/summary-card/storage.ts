import { DEFAULT_SUMMARY_OPTIONS, parseSummaryOptions, type SummaryOptions } from "./options";

/** Its own key: never shared with the Share Card options. The Summary Range is not stored. */
export const SUMMARY_OPTIONS_KEY = "runner-garage.summary-options.v1";

export function loadSummaryOptions(): SummaryOptions {
  try {
    const stored = localStorage.getItem(SUMMARY_OPTIONS_KEY);
    return parseSummaryOptions(stored === null ? null : JSON.parse(stored));
  } catch {
    return { ...DEFAULT_SUMMARY_OPTIONS, show: { ...DEFAULT_SUMMARY_OPTIONS.show } };
  }
}

export function saveSummaryOptions(options: SummaryOptions): void {
  try {
    localStorage.setItem(SUMMARY_OPTIONS_KEY, JSON.stringify(options));
  } catch {
    // Storage full or blocked: the screen still works, options just are not remembered.
  }
}
