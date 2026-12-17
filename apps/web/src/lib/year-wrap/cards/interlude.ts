import { textElement } from "../../share-card/draw";
import { fitText } from "../../share-card/text";
import { drawPhase, enter, partialStroke } from "../../share-card/video";
import { COLOR_THEMES } from "../../share-card/themes";
import { STORY_SIZE, type WrapCardDef } from "./contract";
import { INTERLUDE_LINES } from "./copy";
import { FONT_LABEL, MARGIN, tag } from "./layout";

export interface InterludeData { line: string }

export const interlude: WrapCardDef<"interlude", InterludeData> = {
  id: "interlude", title: "พักหายใจ", steps: 0,
  build: (input) => ({ line: INTERLUDE_LINES[input.year % INTERLUDE_LINES.length]! }),
  render(data, frame, ctx) {
    const { width: W, height: H } = STORY_SIZE;
    const theme = COLOR_THEMES[ctx.options.themeId];
    const drawn = drawPhase(frame.progress);
    const cx = W / 2, cy = H / 2 - 140;
    const wave = (dy: number, opacity: number) =>
      `<path d="M ${cx - 300} ${cy + dy} C ${cx - 150} ${cy + dy - 140}, ${cx - 50} ${cy + dy + 140}, ${cx + 100} ${cy + dy} S ${cx + 260} ${cy + dy - 60}, ${cx + 300} ${cy + dy - 20}" fill="none" stroke="${theme.accent}" stroke-opacity="${opacity}" stroke-width="14" stroke-linecap="round"${partialStroke(drawn)}/>`;
    const motif = tag("motif", wave(-90, .35) + wave(0, .65) + wave(90, 1));
    const text = fitText(data.line, FONT_LABEL, 64, W - 2 * MARGIN, ctx.measure, .6);
    const line = tag("line", textElement({ x: W / 2, y: cy + 330, text: text.text, size: text.size, fill: theme.ink, weight: 500, anchor: "middle" }));
    return `<g data-wrap-content="" data-fit="1">${enter(frame.progress, 0, motif)}${enter(frame.progress, 2, line)}</g>`;
  },
};
