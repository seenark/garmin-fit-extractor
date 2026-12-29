// Year Provinces straight onto a 2D canvas: a dotted map of Thailand with the visited provinces coloured in.
import { BRAND_MARK } from "../share-card/model";
import { COLOR_THEMES, type ColorTheme } from "../share-card/themes";
import { STORY_SIZE } from "./cards/contract";
import { clipFont, context2d, createLayer, paintBackground, paintText } from "./clip-canvas";
import type { WrapOptions } from "./options";
import { cellBox, placeLabels, provinceKm, provincesAt, PROVINCES_LIST, type Box, type ProvincesStory } from "./provinces";

const { width: W } = STORY_SIZE;
const MARGIN = 72;
const RIGHT = W - MARGIN;
const LIST = { x: PROVINCES_LIST.x + 10, y: 1270, row: 52 };
const LABEL_SIZE = 27;
const OUTLINE = 7;

function mix(from: string, to: string, share: number): string {
  const channel = (i: number) => Math.round(parseInt(from.slice(i, i + 2), 16) * (1 - share) + parseInt(to.slice(i, i + 2), 16) * share);
  return `rgb(${channel(1)} ${channel(3)} ${channel(5)})`;
}

/** Draws Year Provinces on a 1080x1920 canvas. Fonts must be loaded first. Drawing any moment gives the same picture whatever was drawn before it. */
export function createProvincesPainter(canvas: HTMLCanvasElement, story: ProvincesStory): { draw(look: Pick<WrapOptions, "provinces" | "brand">, seconds: number): void } {
  const context = context2d(canvas);
  context.font = clipFont(600, LABEL_SIZE);
  const labels = placeLabels(story, story.shown.map((p) => context.measureText(p.name).width + OUTLINE));
  const layer = createLayer();
  let layerTheme: ColorTheme | undefined;

  const fillCell = (on: CanvasRenderingContext2D, { x, y, width, height }: Box) => on.fillRect(x, y, width, height);
  const land = (theme: ColorTheme) => {
    if (theme !== layerTheme) {
      layerTheme = theme;
      paintBackground(layer, theme);
      layer.fillStyle = mix(theme.background, theme.ink, 0.13);
      for (const province of story.map.provinces) for (const cell of province.cells) fillCell(layer, cellBox(cell));
    }
    return layer.canvas;
  };

  return {
    draw({ provinces, brand }, seconds) {
      const theme = COLOR_THEMES[provinces.themeId];
      const { background, ink, muted, accent } = theme;
      const { reach } = provincesAt(story, provinces, seconds);
      context.globalAlpha = 1;
      context.drawImage(land(theme), 0, 0);
      for (const { cells, strength } of story.visited) {
        context.fillStyle = mix(background, accent, strength);
        for (const cell of cells) if (cell.row < reach) fillCell(context, cellBox(cell));
      }

      context.font = clipFont(600, LABEL_SIZE);
      context.textAlign = "left";
      context.lineJoin = "round";
      context.lineWidth = OUTLINE;
      context.strokeStyle = background;
      context.fillStyle = ink;
      story.shown.forEach(({ name }, i) => {
        const box = labels[i];
        if (!box) return;
        const x = box.x + OUTLINE / 2, y = box.y + box.height / 2 + 9;
        context.strokeText(name, x, y);
        context.fillText(name, x, y);
      });

      paintText(context, String(story.year), MARGIN, 236, 600, 40, ink);
      paintText(context, "จังหวัดที่ไปวิ่ง", RIGHT, 236, 600, 40, muted, { align: "right" });
      const lead = paintText(context, story.current ? "ปีนี้วิ่งไป " : "ทั้งปีวิ่งไป ", MARGIN, 350, 800, 84, ink);
      paintText(context, `${story.visited.length} จังหวัด`, MARGIN + lead, 350, 800, 84, accent, { max: RIGHT - MARGIN - lead });

      const count = paintText(context, String(story.visited.length), LIST.x, LIST.y - 20, 800, 150, ink);
      paintText(context, `/${story.map.provinces.length}`, LIST.x + count + 10, LIST.y - 20, 500, 50, muted);
      const rule = mix(background, ink, 0.2);
      story.shown.forEach(({ name, distanceMeters }, i) => {
        const y = LIST.y + 48 + i * LIST.row;
        context.fillStyle = rule;
        context.fillRect(LIST.x, y - 38, RIGHT - LIST.x, 1.5);
        paintText(context, name, LIST.x, y, 600, 31, i ? ink : accent, { max: 280 });
        paintText(context, provinceKm(distanceMeters), RIGHT, y, 500, 31, i ? muted : accent, { align: "right" });
      });
      if (story.rest) paintText(context, `อีก ${story.rest} จังหวัด`, LIST.x, LIST.y + 48 + story.shown.length * LIST.row, 500, 28, muted);

      // The licence of the boundaries asks for this; no option hides it.
      paintText(context, "© OpenStreetMap", RIGHT, 1790, 500, 22, muted, { align: "right" });
      if (brand) paintText(context, BRAND_MARK, W / 2, 1844, 500, 28, muted, { align: "center" });
    },
  };
}
