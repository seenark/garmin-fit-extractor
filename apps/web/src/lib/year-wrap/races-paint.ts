// Year Races straight onto a 2D canvas: the map underneath, the routes, the words. The preview swaps the map for the province boundaries.
import { formatNumber } from "../formatters";
import { mercatorX, mercatorY, perspective, project, smooth, type Camera } from "../real-map/camera";
import type { MapView } from "../real-map/map";
import { alpha, createMapPlayback } from "../real-map/playback";
import { BRAND_MARK } from "../share-card/model";
import { formatShareTimer } from "../share-card/metrics";
import { COLOR_THEMES, type ColorTheme } from "../share-card/themes";
import { thaiDay } from "../summary-card/model";
import { STORY_SIZE } from "./cards/contract";
import { clipFont, context2d, paintText, type ClipWeight } from "./clip-canvas";
import type { ClipPainter } from "./clips";
import { clamp, raceColors } from "./lines";
import type { WrapOptions } from "./options";
import { ENDING_SECONDS, layoutEnding, racesAt, racesSeconds, type EndingLayout, type Race, type RacesMoment, type RacesStory } from "./races";

const { width: W, height: H } = STORY_SIZE;
const MARGIN = 72;
const RIGHT = W - MARGIN;
const LINE_WIDTH = 11;
/** A finished route smaller than this on screen is a dot. */
const DOT_BELOW = 100;
const LABEL_SIZE = 34;
const NAME = { x: MARGIN + 32, size: 96, smallest: 60, twoLines: 72, baseline: 1540 };
/** On the ending every route is drawn by this second, and the picture rests. */
const ENDING_DRAWN = ENDING_SECONDS - 2;
const ENDING_DRAW = 0.8;
/** How far inside the edge of the map the fade reaches: less on the opening, which the map fills. */
const EDGE_FADE = { opening: 24, ending: 70 };

/** Text with a rim of the background, so it reads over the map. */
function rimmed(context: CanvasRenderingContext2D, value: string, x: number, y: number, weight: ClipWeight, size: number, color: string, rim: string, align: CanvasTextAlign): void {
  context.font = clipFont(weight, size);
  context.textAlign = align;
  context.lineJoin = "round";
  context.lineWidth = size / 4;
  context.strokeStyle = rim;
  context.strokeText(value, x, y);
  context.fillStyle = color;
  context.fillText(value, x, y);
}

/** Strokes the first `drawn` share of the line with a halo, and returns where it ends. `shares` are the route's own, so the pace is true on the ground. */
function strokeRoute(context: CanvasRenderingContext2D, points: readonly (readonly [number, number])[], shares: readonly number[], drawn: number, color: string, rim: string, width: number) {
  let head = points[0]!;
  context.beginPath();
  context.moveTo(head[0], head[1]);
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i]!;
    if (shares[i]! <= drawn) {
      head = points[i]!;
      context.lineTo(x, y);
      continue;
    }
    const [ax, ay] = points[i - 1]!;
    const t = (drawn - shares[i - 1]!) / (shares[i]! - shares[i - 1]!);
    head = [ax + (x - ax) * t, ay + (y - ay) * t];
    context.lineTo(head[0], head[1]);
    break;
  }
  context.lineCap = context.lineJoin = "round";
  const opacity = context.globalAlpha;
  context.globalAlpha = opacity * 0.85;
  context.strokeStyle = rim;
  context.lineWidth = width * 2;
  context.stroke();
  context.globalAlpha = opacity;
  context.strokeStyle = color;
  context.lineWidth = width;
  context.stroke();
  return head;
}

function dot(context: CanvasRenderingContext2D, [x, y]: readonly [number, number], radius: number, color: string, rim: string): void {
  context.beginPath();
  context.arc(x, y, radius, 0, 2 * Math.PI);
  context.fillStyle = color;
  context.fill();
  context.lineWidth = 5;
  context.strokeStyle = rim;
  context.stroke();
}

const words = new Intl.Segmenter("th", { granularity: "word" });

interface FittedName { lines: string[]; size: number }
/** A Race Name large on one line, or on two when one would make it small. Never cut. */
function fitName(context: CanvasRenderingContext2D, name: string): FittedName {
  const room = RIGHT - NAME.x;
  context.font = clipFont(800, NAME.size);
  const wide = (value: string) => context.measureText(value).width;
  const size = NAME.size * Math.min(1, room / wide(name));
  if (size >= NAME.smallest) return { lines: [name], size };
  let lines = [name], widest = wide(name);
  for (const { index } of words.segment(name)) {
    const halves = [name.slice(0, index).trim(), name.slice(index).trim()];
    if (!halves[0] || !halves[1]) continue;
    const width = Math.max(wide(halves[0]), wide(halves[1]));
    if (width < widest) { lines = halves; widest = width; }
  }
  return { lines, size: Math.min(NAME.twoLines, NAME.size * room / widest) };
}

/** Everything on top of the map, for one moment. Holds only what never changes with the look. */
function createOverlay(context: CanvasRenderingContext2D, story: RacesStory) {
  context.font = clipFont(600, LABEL_SIZE);
  const ending: EndingLayout = layoutEnding(story, story.provinces.map((province) => context.measureText(province.name).width));
  const spans = story.races.map(({ points }) => {
    const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
    return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  });
  const names = new Map<string, FittedName>();

  const scrim = (from: number, to: number, solid: number, color: string) => {
    const gradient = context.createLinearGradient(0, from, 0, to);
    gradient.addColorStop(0, alpha(color, 0));
    gradient.addColorStop(solid, alpha(color, 0.95));
    context.fillStyle = gradient;
    context.fillRect(0, Math.min(from, to), W, Math.abs(to - from));
  };

  const route = (camera: Camera, race: Race, i: number, drawn: number, color: string, rim: string, current: boolean) => {
    if (drawn >= 1 && spans[i]! * camera.scale < DOT_BELOW) {
      dot(context, perspective(camera, race.points[0]!, STORY_SIZE), 13, color, rim);
      return;
    }
    const head = strokeRoute(context, race.points.map((point) => perspective(camera, point, STORY_SIZE)), race.shares, drawn, color, rim, LINE_WIDTH);
    if (current && drawn < 1) dot(context, head, LINE_WIDTH * 1.5, color, "#FFFFFF");
  };

  return (options: Pick<WrapOptions, "races" | "brand">, moment: RacesMoment) => {
    const theme = COLOR_THEMES[options.races.themeId];
    const { background, ink, muted, accent } = theme;
    const colors = raceColors(theme, story.races.length);
    const { camera, race: at, ending: since } = moment;
    // On BS21's blue a halo of the background lets the blue routes sink into the map and the sea.
    const halo = options.races.themeId === "bs21-2026" ? "#FFFFFF" : background;

    context.globalAlpha = clamp(1 - since / 0.5);
    if (context.globalAlpha > 0) {
      // The Race being drawn goes on top.
      for (let i = 0; i < moment.done; i++) if (i !== at) route(camera, story.races[i]!, i, 1, colors[i]!, halo, false);
      if (at !== null && moment.drawn > 0) route(camera, story.races[at]!, at, moment.drawn, colors[at]!, halo, true);
    }

    if (since > 0) {
      const step = Math.min(0.15, (ENDING_DRAWN - 0.2 - ENDING_DRAW) / Math.max(1, ending.routes.length - 1));
      context.globalAlpha = 1;
      ending.routes.forEach(({ race, points }, j) => {
        const drawn = smooth((since - 0.2 - j * step) / ENDING_DRAW);
        if (drawn > 0) strokeRoute(context, points, story.races[race]!.shares, drawn, colors[race]!, halo, 7);
      });
      context.globalAlpha = clamp((since - 0.8) / 0.5);
      for (const { province, x, y } of ending.labels) rimmed(context, province.name, x, y, 600, LABEL_SIZE, ink, background, "center");
    }

    context.globalAlpha = 1;
    scrim(400, 0, 0.6, background);
    paintText(context, "สนามที่ไปแข่ง", MARGIN, 236, 600, 56, ink);
    paintText(context, String(story.year), RIGHT, 236, 800, 56, accent, { align: "right" });
    if (at !== null && moment.close > 0) {
      context.globalAlpha = moment.close;
      rimmed(context, `${at + 1} / ${story.races.length}`, RIGHT, 294, 600, 38, muted, background, "right");
    }

    for (const caption of moment.captions) {
      const race = story.races[caption.race]!;
      const title = race.raceName?.name.trim() || race.province.name;
      let fitted = names.get(title);
      if (!fitted) names.set(title, fitted = fitName(context, title));
      const { lines, size } = fitted;
      const first = NAME.baseline - (lines.length - 1) * size * 1.2;
      context.globalAlpha = caption.alpha;
      scrim(first - size - 170, H, 0.34, background);
      context.fillStyle = colors[caption.race]!;
      context.fillRect(MARGIN, first - size * 0.85, 10, NAME.baseline - first + size * 0.95);
      lines.forEach((line, i) => paintText(context, line, NAME.x, first + i * size * 1.2, 800, size, ink, { max: RIGHT - NAME.x }));
      const day = thaiDay(race.localDate);
      paintText(context, race.raceName ? `${race.province.name}  ·  ${day}` : day, NAME.x, 1610, 500, 42, muted, { max: RIGHT - NAME.x });
      if (caption.distanceMeters !== null) paintText(context, `${(caption.distanceMeters / 1000).toFixed(1)} km`, MARGIN, 1724, 800, 72, accent);
      if (options.races.time && caption.timerSeconds !== null) paintText(context, formatShareTimer(caption.timerSeconds), RIGHT, 1724, 800, 72, ink, { align: "right" });
    }

    if (since > 0.4) {
      context.globalAlpha = clamp((since - 0.4) / 0.5);
      scrim(1420, H, 0.3, background);
      const totals = [
        [String(story.races.length), "สนาม"],
        [String(story.provinces.length), "จังหวัด"],
        [formatNumber(Math.round(story.distanceMeters / 1000)), "km"],
      ] as const;
      totals.forEach(([value, unit], i) => {
        const x = W / 2 + (i - 1) * 320;
        paintText(context, value, x, 1690, 800, 128, i ? ink : accent, { align: "center", max: 300 });
        paintText(context, unit, x, 1748, 500, 40, muted, { align: "center" });
      });
    }

    context.globalAlpha = 1;
    // The licence of the map and the boundaries asks for this; no option hides it.
    rimmed(context, "© OpenStreetMap", RIGHT, 1846, 500, 24, muted, background, "right");
    if (options.brand) rimmed(context, BRAND_MARK, MARGIN, 1846, 500, 24, muted, background, "left");
  };
}

/** The ending on the province boundaries alone: no map code, no tiles. */
export function createRacesPreview(canvas: HTMLCanvasElement, story: RacesStory): Pick<ClipPainter, "draw"> {
  const context = context2d(canvas);
  const overlay = createOverlay(context, story);
  return {
    draw(options) {
      const theme: ColorTheme = COLOR_THEMES[options.races.themeId];
      const moment = racesAt(story, options.races, racesSeconds(story, options.races));
      const land = (share: number) => `color-mix(in srgb, ${theme.ink} ${share}%, ${theme.background})`;
      context.globalAlpha = 1;
      context.fillStyle = theme.background;
      context.fillRect(0, 0, W, H);
      context.lineJoin = "round";
      context.lineWidth = 2;
      context.strokeStyle = land(35);
      for (const province of story.map.provinces) {
        context.beginPath();
        for (const { rings } of province.polygons) {
          for (const ring of rings) {
            ring.forEach(([lon, lat], i) => {
              const [x, y] = project(moment.camera, [mercatorX(lon), mercatorY(lat)], STORY_SIZE);
              if (i) context.lineTo(x, y);
              else context.moveTo(x, y);
            });
            context.closePath();
          }
        }
        context.fillStyle = land(8);
        context.fill("evenodd");
        if (story.provinces.includes(province)) {
          context.globalAlpha = 0.42;
          context.fillStyle = theme.accent;
          context.fill("evenodd");
          context.globalAlpha = 1;
        }
        context.stroke();
      }
      overlay(options, moment);
    },
  };
}

export async function createRacesPainter(canvas: HTMLCanvasElement, story: RacesStory, tilesUrl: string): Promise<ClipPainter> {
  const context = context2d(canvas);
  const overlay = createOverlay(context, story);
  // Named nowhere else: the map's code is fetched only when a clip is played or saved.
  const { createRealMap } = await import("../real-map/map");
  const map = await createRealMap({ provinces: story.map, lit: story.provinces, tilesUrl, size: STORY_SIZE });
  /** The first Race raced in each province: its colour comes on as that Race is reached. */
  const firsts = story.provinces.map((province) => story.races.findIndex((race) => race.province === province));

  const viewOf = (options: WrapOptions, moment: RacesMoment): MapView => ({
    camera: moment.camera, close: moment.close, theme: COLOR_THEMES[options.races.themeId], detail: options.races.detail,
    lit: firsts.map((first) => (moment.race === null || first > moment.race ? 0 : first < moment.race ? 1 : moment.lit)),
  });

  /** Those of the call under way: the map's script reads them. */
  let chosen: WrapOptions;
  const playback = createMapPlayback(map, STORY_SIZE, () => ({
    key: `${chosen.races.secondsPerRace} ${chosen.races.detail}`,
    seconds: racesSeconds(story, chosen.races),
    viewAt: (seconds) => viewOf(chosen, racesAt(story, chosen.races, seconds)),
    fade: (seconds) => (racesAt(story, chosen.races, seconds).done ? EDGE_FADE.ending : EDGE_FADE.opening),
  }));

  return {
    ready(options, seconds, playing) {
      chosen = options;
      return playback.ready(seconds, playing);
    },
    whenReady(options, seconds, signal) {
      chosen = options;
      return playback.whenReady(seconds, signal);
    },
    draw(options, seconds) {
      chosen = options;
      playback.draw(context, seconds);
      overlay(options, racesAt(story, options.races, seconds));
    },
    dispose: () => playback.dispose(),
  };
}
