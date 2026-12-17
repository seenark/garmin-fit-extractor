import { escapeXml, textElement } from "../../share-card/draw";
import { fitText } from "../../share-card/text";
import { runTypeTones } from "../../run-type-style";
import { emblemKind, type EmblemKind } from "../../emblem";
import { yearFacts } from "../model";
import type { WrapCardDef } from "./contract";
import { createLayout, f, FONT_LABEL, FONT_NUMBER, MARGIN, tag } from "./layout";

export interface PersonaShare { name: string; color: string | null; distanceMeters: number; share: number }
export interface PersonaData { label: string; reason: string; top: PersonaShare[] }

/** Typed runs must cover at least this share of the year's distance for a persona to mean anything. */
export const MIN_TYPED_SHARE = 0.3;
const TOP_BARS = 3;

const PERSONA_LABELS: Partial<Record<EmblemKind, string>> = {
  easy: "สายชิล", recovery: "สายฟื้นฟู", long: "สายลองรัน", tempo: "สายเทมโป",
  interval: "สายอินเทอร์วัล", hill: "สายปีนเนิน", race: "สายสนามแข่ง", lt: "สายเทสต์ LT",
};

export const personaLabel = (typeName: string) => PERSONA_LABELS[emblemKind({ runType: typeName })] ?? `สาย ${typeName}`;

export const persona: WrapCardDef<"persona", PersonaData> = {
  id: "persona", title: "บุคลิกนักวิ่ง", steps: 0,
  build(input) {
    const { rows, totals } = yearFacts(input);
    if (totals.distanceMeters <= 0) return null;
    const groups = new Map<string, PersonaShare>();
    for (const row of rows) {
      if (!row.runType || !row.distanceMeters || row.distanceMeters <= 0) continue;
      const group = groups.get(row.runType.id) ?? { name: row.runType.name, color: row.runType.color ?? null, distanceMeters: 0, share: 0 };
      group.distanceMeters += row.distanceMeters;
      groups.set(row.runType.id, group);
    }
    const shares = [...groups.values()].sort((a, b) => b.distanceMeters - a.distanceMeters);
    const typed = shares.reduce((sum, g) => sum + g.distanceMeters, 0);
    if (typed / totals.distanceMeters < MIN_TYPED_SHARE) return null;
    for (const g of shares) g.share = g.distanceMeters / totals.distanceMeters;
    const winner = shares[0]!;
    return {
      label: personaLabel(winner.name),
      reason: `${Math.round(winner.share * 100)}% ของระยะทั้งปีเป็น ${winner.name}`,
      top: shares.slice(0, TOP_BARS),
    };
  },
  render(data, frame, ctx) {
    const lay = createLayout(ctx, frame, this.title);
    const { theme, kit, inner } = lay;
    const label = fitText(data.label, FONT_NUMBER, 150, inner, ctx.measure, .5);
    lay.add(tag("persona", textElement({ x: MARGIN - 4, y: lay.y + 150, text: label.text, size: label.size, fill: theme.ink, weight: 700, italic: true })));
    lay.y += 200;
    lay.caption("reason", data.reason, theme.muted, 40);
    lay.y += 40;
    let markup = "";
    for (const [i, type] of data.top.entries()) {
      const cy = lay.y + i * 120;
      const w = Math.max(0, type.share * inner) * lay.grow(i, data.top.length);
      const colour = escapeXml(runTypeTones(type.color)[theme.tone].layer);
      const name = fitText(`${type.name} · ${Math.round(type.share * 100)}%`, FONT_LABEL, 34, inner, ctx.measure, .6);
      markup += textElement({ x: MARGIN, y: cy + 34, text: name.text, size: name.size, fill: theme.muted, weight: 500 })
        + `<rect x="${MARGIN}" y="${f(cy + 52)}" width="${f(w)}" height="28" rx="${f(Math.min(14, kit.barRadius(w)))}" fill="${colour}"${type.color === null ? ' fill-opacity=".6"' : ""}/>`;
    }
    lay.add(tag("personaShares", markup));
    lay.y += data.top.length * 120 + 20;
    return lay.finish();
  },
};
