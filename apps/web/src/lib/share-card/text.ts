export type ShareFont = { weight: 500 | 700 | 800; italic: boolean; size: number };
/** Pixel width of a text run. Browser: canvas with the embedded Kanit faces. Tests: a deterministic stub. */
export type TextMeasure = (text: string, font: ShareFont) => number;

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
export function graphemes(text: string): string[] {
  return Array.from(segmenter.segment(text), (part) => part.segment);
}

/**
 * Fit text into `maxWidth`: shrink down to `minScale` of `size`, then cut whole graphemes and end with "…".
 * Cutting by grapheme never splits a Thai cluster or an emoji.
 */
export function fitText(text: string, font: Omit<ShareFont, "size">, size: number, maxWidth: number, measure: TextMeasure, minScale: number): { text: string; size: number } {
  const width = measure(text, { ...font, size });
  if (width <= maxWidth) return { text, size };
  const fitted = Math.max(size * minScale, Math.floor(size * maxWidth / width));
  if (measure(text, { ...font, size: fitted }) <= maxWidth) return { text, size: fitted };
  const rest = graphemes(text);
  while (rest.length > 0 && measure(`${rest.join("")}…`, { ...font, size: fitted }) > maxWidth) rest.pop();
  return { text: `${rest.join("").trimEnd()}…`, size: fitted };
}

/** Fit a number into `maxWidth` by shrinking only. A cut number ("0:26:…") would show a wrong value, so numbers never truncate. */
export function fitNumber(text: string, font: Omit<ShareFont, "size">, size: number, maxWidth: number, measure: TextMeasure): { text: string; size: number } {
  const width = measure(text, { ...font, size });
  return { text, size: width <= maxWidth ? size : size * maxWidth / width };
}
