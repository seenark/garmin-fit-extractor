import { textElement } from "../../share-card/draw";
import { formatPaceTick } from "../../formatters";
import { fitNumber, fitText } from "../../share-card/text";
import { thaiDay } from "../../summary-card/model";
import { fade } from "../../share-card/video";
import { yearFacts } from "../model";
import type { SummaryRow } from "../../summary-card/summary-api";
import type { WrapCardDef } from "./contract";
import { clamp01, createLayout, f, FONT_LABEL, FONT_NUMBER, km, MARGIN, tag } from "./layout";

export interface TopRun { rank: number; distanceMeters: number; localDate: string; paceSecondsPerKm: number | null; runTypeName: string | null }
/** Ranked best first: #1 is the longest. */
export interface TopRunsData { runs: TopRun[] }

export const TOP_RUN_COUNT = 5;

/** The year's longest runs, longest first, ties by earlier date. */
export function topRunsOf(rows: readonly SummaryRow[]): TopRun[] {
  const runs = rows.filter((row) => (row.distanceMeters ?? 0) > 0);
  runs.sort((a, b) => b.distanceMeters! - a.distanceMeters! || (a.localDate < b.localDate ? -1 : a.localDate > b.localDate ? 1 : 0));
  return runs.slice(0, TOP_RUN_COUNT).map((row, i) => ({
    rank: i + 1,
    distanceMeters: row.distanceMeters!,
    localDate: row.localDate,
    paceSecondsPerKm: row.timerTimeSeconds !== null ? row.timerTimeSeconds / (row.distanceMeters! / 1000) : null,
    runTypeName: row.runType?.name ?? null,
  }));
}

const ROW = 190, ROW_FIRST = 290;

export const topRuns: WrapCardDef<"topRuns", TopRunsData> = {
  id: "topRuns", title: "Top 5 รันไกลสุด", steps: 0,
  build(input) {
    const runs = topRunsOf(yearFacts(input).rows);
    return runs.length >= 2 ? { runs } : null;
  },
  render(data, frame, ctx) {
    const lay = createLayout(ctx, frame, this.title);
    const { theme, inner } = lay;
    const { measure } = ctx;
    const n = data.runs.length;
    // Countdown: the last rank is revealed first, #1 last, each in its own slice of progress.
    const slice = .8 / n;
    let y = lay.y;
    for (const [j, run] of [...data.runs].reverse().entries()) {
      const first = run.rank === 1;
      const h = first ? ROW_FIRST : ROW;
      const shown = clamp01((frame.progress - j * slice) / .12);
      const rise = Math.round((1 - shown) * 40);
      const numSize = first ? 150 : 96;
      const rank = `#${run.rank}`;
      const rankW = measure(rank, { ...FONT_NUMBER, size: numSize * .8 }) + 28;
      const unitW = measure("กม.", { ...FONT_LABEL, size: 44 }) + 12;
      const num = fitNumber(km(run.distanceMeters), FONT_NUMBER, numSize, inner - rankW - unitW, measure);
      const base = y + numSize * .8;
      let markup = textElement({ x: MARGIN, y: base, text: rank, size: numSize * .8, fill: theme.accent, weight: 700, italic: true })
        + textElement({ x: MARGIN + rankW, y: base, text: num.text, size: num.size, fill: theme.ink, weight: 700, italic: true })
        + textElement({ x: MARGIN + rankW + measure(num.text, { ...FONT_NUMBER, size: num.size }) + 12, y: base, text: "กม.", size: 44, fill: theme.muted, weight: 500 });
      const detail = [thaiDay(run.localDate), run.paceSecondsPerKm !== null ? `เพซ ${formatPaceTick(run.paceSecondsPerKm)} /กม.` : null].filter(Boolean).join(" · ");
      const line = fitText(detail, FONT_LABEL, first ? 42 : 36, inner, measure, .6);
      markup += textElement({ x: MARGIN, y: base + line.size + 22, text: line.text, size: line.size, fill: theme.muted, weight: 500 });
      if (run.runTypeName !== null) {
        const type = fitText(run.runTypeName, FONT_LABEL, 34, inner * .45, measure, .6);
        markup += textElement({ x: MARGIN + inner, y: base, text: type.text, size: type.size, fill: theme.accent, weight: 500, anchor: "end" });
      }
      lay.add(tag(`top${run.rank}`, fade(shown, `<g transform="translate(0 ${f(rise)})">${markup}</g>`)));
      y += h;
    }
    lay.y = y;
    return lay.finish();
  },
};
