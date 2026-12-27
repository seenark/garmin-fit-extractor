// The Year Wrap formats that are one clip on a canvas. A new one is an entry here, its options and its section in the settings sheet.
import type { WrapInput } from "./cards/contract";
import { buildLines, linesFigures, type LinesStory } from "./lines";
import { createLinesPainter } from "./lines-paint";
import { buildMonths } from "./months";
import { createMonthsPainter } from "./months-paint";
import type { ClipId, WrapOptions } from "./options";

export interface ClipPainter { draw(options: WrapOptions, seconds: number): void }
export interface Clip {
  /** Also the key of the format's own options. */
  id: ClipId;
  name: string;
  about: string;
  year: number;
  /** The final figures in words, for screen readers. */
  summary(options: WrapOptions): string;
  /** Draws on a 1080x1920 canvas; the fonts must be loaded first. */
  createPainter(canvas: HTMLCanvasElement): ClipPainter;
}

function describe(name: string, { year, totals }: LinesStory, elevation: boolean): string {
  return [`${name} ${year}: ${totals.runCount} ครั้ง`, ...linesFigures(totals, elevation).map(({ label, value }) => `${label} ${value}`)].join(", ");
}

/** The clips this year can play, in the order they are offered. A year with no Route Shape has none. */
export function buildClips(input: WrapInput): Clip[] {
  const lines = buildLines(input);
  const months = buildMonths(input);
  const clips: Clip[] = [];
  if (lines) clips.push({
    id: "lines", name: "เส้นทางทั้งปี", about: "ทุกเส้นทางในคลิปเดียว", year: input.year,
    summary: (options) => describe("เส้นทางทั้งปี", lines, options.lines.elevation),
    createPainter: (canvas) => createLinesPainter(canvas, lines),
  });
  if (months) clips.push({
    id: "months", name: "12 เดือน", about: "เส้นทางแต่ละเดือน จบด้วยลูกโลก", year: input.year,
    summary: (options) => describe("12 เดือน", months, options.months.elevation),
    createPainter: (canvas) => createMonthsPainter(canvas, months),
  });
  return clips;
}
