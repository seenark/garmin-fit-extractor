// The Year Wrap formats that are one clip on a canvas. A new one is an entry here, its options and its section in the settings sheet.
import type { WrapInput } from "./cards/contract";
import { buildArt } from "./art";
import { createArtPainter } from "./art-paint";
import { buildCover } from "./cover";
import { createCoverPainter } from "./cover-paint";
import { buildGrid } from "./grid";
import { createGridPainter } from "./grid-paint";
import { buildLines, linesFigures, type LinesStory } from "./lines";
import { createLinesPainter } from "./lines-paint";
import { buildMonths } from "./months";
import { createMonthsPainter } from "./months-paint";
import type { ClipId, WrapOptions } from "./options";
import { buildProvinces, provincesSummary } from "./provinces";
import type { ProvinceMap } from "./provinces-map";
import { createProvincesPainter } from "./provinces-paint";

/** `photo` is the runner's own picture, or null; only the clips with a `background` option draw it. */
export interface ClipPainter { draw(options: WrapOptions, seconds: number, photo: ImageBitmap | null): void }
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

function describe(name: string, { year, totals }: Pick<LinesStory, "year" | "totals">, elevation: boolean): string {
  return [`${name} ${year}: ${totals.runCount} ครั้ง`, ...linesFigures(totals, elevation).map(({ label, value }) => `${label} ${value}`)].join(", ");
}

/** The clips this year can play, in the order they are offered. Without a Route Shape only Year Cover is left. */
export function buildClips(input: WrapInput): Clip[] {
  const lines = buildLines(input);
  const months = buildMonths(input);
  const grid = buildGrid(input);
  const cover = buildCover(input);
  const art = buildArt(input);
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
  if (grid) clips.push({
    id: "grid", name: "ตารางเส้นทาง", about: "ทุกรันเรียงเป็นตาราง", year: input.year,
    summary: (options) => describe("ตารางเส้นทาง", grid, options.grid.elevation),
    createPainter: (canvas) => createGridPainter(canvas, grid),
  });
  if (cover) clips.push({
    id: "cover", name: "ปกประจำปี", about: "รูปของคุณกับเลขปีตัวใหญ่", year: input.year,
    summary: () => describe("ปกประจำปี", cover, false),
    createPainter: (canvas) => createCoverPainter(canvas, cover),
  });
  if (art) clips.push({
    id: "art", name: "ภาพกับเส้นทาง", about: "เส้นทางล้อมข้อความบนรูปของคุณ", year: input.year,
    summary: (options) => describe("ภาพกับเส้นทาง", art, false) + (options.art.text.trim() ? `, ${options.art.text.replace(/\s+/g, " ").trim()}` : ""),
    createPainter: (canvas) => createArtPainter(canvas, art),
  });
  return clips;
}

/** Year Provinces, offered last and once the boundaries have loaded. Null when no run of the year started in a province. */
export function buildProvincesClip(input: WrapInput, map: ProvinceMap): Clip | null {
  const visited = buildProvinces(input, map);
  return visited && {
    id: "provinces", name: "จังหวัดที่ไปวิ่ง", about: "แผนที่ไทยกับจังหวัดที่ไปมา", year: input.year,
    summary: () => provincesSummary(visited),
    createPainter: (canvas) => createProvincesPainter(canvas, visited),
  };
}
