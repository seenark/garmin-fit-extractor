// The words on the picture, drawn on a canvas so the screen and the video show the same ones. Sizes are for a picture 390 wide.
import { BRAND_MARK } from "../share-card/model";
import { paceNow, type Course } from "./course";
import type { Drawn } from "./stage";
import type { Moment, Story } from "./story";
import { clockFace, clockText, gapText } from "./words";

const WIDTH = 390, EDGE = 8;
const INK = "#2c2a31", MUTED = "#625d68", PAPER = "rgba(255,253,248,0.92)";
const AHEAD = "#c2410c", BEHIND = "#1d4ed8", RIVAL = "#6d59c9";

type Weight = 500 | 600 | 700;
const font = (weight: Weight, size: number) => `${weight} ${size}px Kanit, "IBM Plex Sans Thai Looped", sans-serif`;

/** The faces the picture is written with. */
export async function loadHudFonts(): Promise<void> {
  await Promise.all(([500, 600, 700] as const).map((weight) => document.fonts.load(font(weight, 16), "กA1")));
}

export interface HudInput {
  story: Story;
  moment: Moment;
  course: Course;
  drawn: Drawn;
  elapsedSeconds: number;
  /** What the licences ask to be shown; whole on the result card, its first names always. */
  credits: readonly string[];
}

function panel(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number, fill: string): void {
  context.fillStyle = fill;
  context.beginPath();
  context.roundRect(x, y, width, height, radius);
  context.fill();
}

/** Writes one line around `x`, narrowed when it is wider than `room`. */
function write(context: CanvasRenderingContext2D, text: string, x: number, y: number, weight: Weight, size: number, colour: string, room = WIDTH - 2 * EDGE): number {
  context.font = font(weight, size);
  context.fillStyle = colour;
  const width = Math.min(room, context.measureText(text).width);
  context.fillText(text, x, y, room);
  return width;
}

function wrap(context: CanvasRenderingContext2D, text: string, room: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const longer = line ? `${line} ${word}` : word;
    if (line && context.measureText(longer).width > room) { lines.push(line); line = word; } else line = longer;
  }
  return line ? [...lines, line] : lines;
}

/** Draws over a picture of `width` by `height` canvas pixels. */
export function paintHud(context: CanvasRenderingContext2D, { width, height }: { width: number; height: number }, { story, moment, course, drawn, elapsedSeconds, credits }: HudInput): void {
  const scale = width / WIDTH, tall = height / scale;
  context.save();
  context.scale(scale, scale);
  context.textAlign = "center";
  context.textBaseline = "alphabetic";

  if (drawn.rivalHead && !moment.card) {
    const x = drawn.rivalHead[0] * WIDTH, y = drawn.rivalHead[1] * tall;
    context.font = font(600, 12);
    const half = context.measureText(story.rivalTag).width / 2 + 7;
    panel(context, x - half, y - 22, 2 * half, 19, 9.5, RIVAL);
    write(context, story.rivalTag, x, y - 8.4, 600, 12, "#fff");
  }

  const line = credits.join(" · ");
  if (moment.card) {
    context.font = font(500, 8.6);
    const small = wrap(context, line, WIDTH - 2 * EDGE - 28), bottom = EDGE + 140 + small.length * 11.4;
    panel(context, EDGE, EDGE, WIDTH - 2 * EDGE, bottom - EDGE + 6, 18, PAPER);
    write(context, "เข้าเส้นชัย", WIDTH / 2, EDGE + 26, 500, 15, INK);
    write(context, clockText(elapsedSeconds), WIDTH / 2, EDGE + 70, 700, 46, INK);
    story.summary.forEach((text, i) => write(context, text, WIDTH / 2, EDGE + 95 + i * 23, 500, 16, INK, WIDTH - 2 * EDGE - 24));
    small.forEach((text, i) => write(context, text, WIDTH / 2, EDGE + 140 + i * 11.4, 500, 8.6, MUTED));
  } else {
    panel(context, EDGE, EDGE, WIDTH - 2 * EDGE, 50, 14, PAPER);
    const metres = course.distance[moment.place[0]]! + (course.distance[moment.place[0] + 1]! - course.distance[moment.place[0]]!) * moment.place[1];
    const pace = paceNow(course, moment.unixSeconds), cell = (WIDTH - 2 * EDGE) / 4;
    ([
      ["ระยะ (กม.)", (metres / 1000).toFixed(2)],
      ["เวลาแข่ง", clockText(Math.floor(moment.unixSeconds - course.recordedFrom))],
      ["นาฬิกา", clockFace(moment.unixSeconds)],
      ["เพซ /กม.", pace === null ? "–" : clockText(pace)],
    ] as const).forEach(([name, value], i) => {
      const x = EDGE + cell * (i + 0.5);
      write(context, name, x, EDGE + 18, 500, 12, MUTED, cell - 6);
      write(context, value, x, EDGE + 40, 600, 18, INK, cell - 6);
    });
    const lead = story.lead(moment.place), text = gapText(lead, story.rivalName);
    context.font = font(600, 15);
    const half = context.measureText(text).width / 2 + 14;
    panel(context, WIDTH / 2 - half, EDGE + 58, 2 * half, 28, 14, Math.round(lead) > 0 ? AHEAD : BEHIND);
    write(context, text, WIDTH / 2, EDGE + 77.4, 600, 15, "#fff");

    const caption = story.caption(moment);
    if (caption) {
      context.globalAlpha = caption.alpha;
      context.shadowColor = "rgba(0,0,0,0.75)";
      context.shadowBlur = 6 * scale;
      context.shadowOffsetY = scale;
      write(context, caption.text, WIDTH / 2, EDGE + 120, 700, 25, "#fff");
      if (caption.note) write(context, caption.note, WIDTH / 2, EDGE + 142, 500, 15, "#fff");
      context.globalAlpha = 1;
      context.shadowColor = "transparent";
    }
  }

  context.fillStyle = "rgba(255,253,248,0.78)";
  context.fillRect(0, tall - 20, WIDTH, 20);
  context.textAlign = "left";
  context.font = font(500, 9);
  const mark = context.measureText(BRAND_MARK).width;
  write(context, BRAND_MARK, EDGE, tall - 6.8, 500, 9, INK);
  context.textAlign = "right";
  write(context, "© OpenStreetMap · Overture · Copernicus · Meta/WRI", WIDTH - EDGE, tall - 6.8, 500, 9, MUTED, WIDTH - 3 * EDGE - mark);
  context.restore();
}
