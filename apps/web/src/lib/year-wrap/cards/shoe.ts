import { textElement } from "../../share-card/draw";
import { fitText } from "../../share-card/text";
import { shoeArt } from "../../shoe-card/render";
import { yearFacts } from "../model";
import type { WrapCardDef } from "./contract";
import { createLayout, FONT_NUMBER, km, MARGIN, tag } from "./layout";

/** The Shoe with the most distance of the year; `distanceMeters` is its summed Shoe Usage distance that year. */
export interface ShoeData { shoeId: string; displayName: string; photoUrl: string | null; distanceMeters: number }

export const shoe: WrapCardDef<"shoe", ShoeData> = {
  id: "shoe", title: "รองเท้าแห่งปี", steps: 0,
  build(input) {
    const meters = new Map<string, number>();
    for (const row of yearFacts(input).rows) for (const usage of row.shoes) meters.set(usage.id, (meters.get(usage.id) ?? 0) + (usage.distanceMeters ?? 0));
    let best: { id: string; meters: number } | null = null;
    for (const [id, total] of meters) if (total > 0 && (best === null || total > best.meters || total === best.meters && id < best.id)) best = { id, meters: total };
    const winner = best;
    const found = winner && input.shoes?.find((candidate) => candidate.id === winner.id);
    return winner && found ? { shoeId: found.id, displayName: found.displayName, photoUrl: found.photoUrl, distanceMeters: winner.meters } : null;
  },
  photoUrl: (data) => data.photoUrl,
  render(data, frame, ctx) {
    const lay = createLayout(ctx, frame, this.title);
    const { theme, kit, inner } = lay;
    const side = Math.min(inner, 560);
    const x = MARGIN + (inner - side) / 2;
    lay.add(tag("shoeArt", (kit.cell?.(theme, x, lay.y, side, side) ?? "") + shoeArt({ shoeId: data.shoeId, photoHref: ctx.photoHref ?? null, theme, x, y: lay.y, side })));
    lay.y += side + 60;
    const name = fitText(data.displayName, FONT_NUMBER, 76, inner, ctx.measure, .5);
    lay.add(tag("shoeName", textElement({ x: MARGIN, y: lay.y + 62, text: name.text, size: name.size, fill: theme.ink, weight: 700, italic: true })));
    lay.y += 62 + 44;
    lay.bigNumber("shoeDistance", km(data.distanceMeters), "กม.", kit.bigSize * .7);
    lay.caption("shoeNote", `วิ่งด้วยรองเท้าคู่นี้มากที่สุดในปี ${ctx.year}`, theme.muted, 40);
    return lay.finish();
  },
};
