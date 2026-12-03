import { partialStroke } from "../../video";
import { textElement } from "../../draw";
import type { ShareCardModel } from "../../model";
import { fitNumber, fitText, type TextMeasure } from "../../text";

/** Height of the splits row at scale 1. */
export const SPLITS_HEIGHT = 150;

export interface SplitsBox { x: number; y: number; width: number }

/** A line with one dot per split, each with its KM label and cumulative time beneath. Reusable by every Share Style.
 * `drawn` (Share Video distance fraction) below 1 draws that share of the line and fades each split in as it is reached. */
export function drawSplits(
  splits: NonNullable<ShareCardModel["splits"]>, box: SplitsBox, theme: ShareCardModel["theme"], measure: TextMeasure, scale = 1, drawn = 1,
): string {
  if (splits.length === 0) return "";
  const { x, y, width } = box;
  const column = width / splits.length;
  const lineY = y + 14 * scale;
  const radius = 11 * scale;
  const parts = [`<line x1="${x}" y1="${lineY}" x2="${x + width}" y2="${lineY}" stroke="${theme.muted}" stroke-opacity=".5" stroke-width="${3 * scale}"${partialStroke(drawn)}/>`];
  const total = parseFloat(splits[splits.length - 1]!.label);
  for (const [index, split] of splits.entries()) {
    // A split fades in once the line passes its km mark.
    const mark = total > 0 ? parseFloat(split.label) / total : (index + 1) / splits.length;
    const shown = drawn >= 1 ? 1 : Math.min(1, Math.max(0, (drawn - mark) / .02));
    if (!(shown > 0)) continue;
    const left = x + index * column;
    const final = index === splits.length - 1;
    const maxWidth = column - 12 * scale;
    const item = [`<circle cx="${left + radius}" cy="${lineY}" r="${radius}" fill="${final ? theme.accent : theme.ink}"/>`];
    const label = fitText(split.label, { weight: 500, italic: false }, 28 * scale, maxWidth, measure, .6);
    item.push(textElement({ x: left, y: y + 70 * scale, text: label.text, size: label.size, fill: theme.muted, weight: 500 }));
    const time = fitNumber(split.time, { weight: 700, italic: true }, 44 * scale, maxWidth, measure);
    item.push(textElement({ x: left, y: y + 124 * scale, text: time.text, size: time.size, fill: final ? theme.accent : theme.ink, weight: 700, italic: true }));
    parts.push(shown >= 1 ? item.join("") : `<g opacity="${shown.toFixed(3)}">${item.join("")}</g>`);
  }
  return parts.join("");
}
