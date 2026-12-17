import { escapeXml } from "../../share-card/draw";
import { textElement } from "../../share-card/draw";
import { fitText } from "../../share-card/text";
import { runTypeTones } from "../../run-type-style";
import { yearFacts } from "../model";
import type { WrapCardDef } from "./contract";
import { createLayout, f, FONT_LABEL, km, MARGIN, tag } from "./layout";

export interface RunTypeShare { key: string; name: string; color: string | null; distanceMeters: number; count: number }
export interface RunTypesData { types: RunTypeShare[] }

const MAX_LEGEND = 6;

export const runTypes: WrapCardDef<"runTypes", RunTypesData> = {
  id: "runTypes", title: "ประเภทการวิ่ง", steps: 0,
  build(input) {
    const { rows, summary } = yearFacts(input);
    return rows.some((row) => row.runType !== null) ? { types: summary.runTypes } : null;
  },
  render(data, frame, ctx) {
    const lay = createLayout(ctx, frame, this.title);
    const { theme, kit, inner, y } = lay;
    const types = data.types;
    const total = types.reduce((sum, t) => sum + t.distanceMeters, 0);
    const share = (t: RunTypeShare) => total > 0 ? t.distanceMeters / total : 1 / types.length;
    const colour = (t: RunTypeShare) => escapeXml(runTypeTones(t.color)[theme.tone].layer);
    let markup = "";
    let x = MARGIN;
    for (const [i, type] of types.entries()) {
      const full = share(type) * inner;
      const w = Math.max(0, full - (types.length > 1 ? 4 : 0)) * lay.grow(i, types.length);
      markup += `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="40" rx="${f(Math.min(20, kit.barRadius(w)))}" fill="${colour(type)}"${type.color === null ? ' fill-opacity=".6"' : ""}/>`;
      x += full;
    }
    const legendTop = y + 110;
    const shown = types.slice(0, MAX_LEGEND);
    for (const [i, type] of shown.entries()) {
      const cy = legendTop + i * 84;
      const label = fitText(`${type.name} · ${km(type.distanceMeters)} กม. · ${type.count} ครั้ง`, FONT_LABEL, 38, inner - 56, ctx.measure, .6);
      markup += `<circle cx="${f(MARGIN + 14)}" cy="${f(cy - 14)}" r="14" fill="${colour(type)}"${type.color === null ? ' fill-opacity=".6"' : ""}/>`
        + textElement({ x: MARGIN + 44, y: cy, text: label.text, size: label.size, fill: theme.ink, weight: 500 });
    }
    lay.add(tag("runTypes", markup));
    lay.y = legendTop + shown.length * 84 + 30;
    return lay.finish();
  },
};
