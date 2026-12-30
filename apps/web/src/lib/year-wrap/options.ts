import { DEFAULT_SHARE_OPTIONS, parseShareOptions, type ShareBackground } from "../share-card/options";
import { graphemes } from "../share-card/text";
import { COLOR_THEMES, type ColorThemeId } from "../share-card/themes";
import type { SummaryOptions } from "../summary-card/options";
import { CARD_ENTRIES, DEFAULT_SHOW, type WrapCardId } from "./cards/registry";

/**
 * `story`: the cards. `lines`: Year Lines, every route piling up. `months`: Year Months, the routes by month and then on a globe.
 * `grid`: Year Grid, a cell per route. `cover`: Year Cover, the year over a photo. `art`: Year Art, routes around words over a photo. `provinces`: Year Provinces, the map of Thailand.
 * `races`: Year Races, the Races drawn on a real map.
 */
export type WrapFormat = "story" | "lines" | "months" | "grid" | "cover" | "art" | "provinces" | "races";
/** The formats that are one clip. */
export type ClipId = Exclude<WrapFormat, "story">;
export const CLIP_SECONDS = { min: 8, max: 30 } as const;
/** Longest closing line, its `*` markers included. */
export const TAGLINE_MAX = 40;
/** The words of Year Art: lines, and characters in each. */
export const ART_TEXT_MAX = { lines: 4, line: 16 } as const;
/** Seconds each Race of Year Races takes. */
export const RACE_SECONDS = { min: 3, max: 10, step: 0.5 } as const;
/** Longest Race Name, in Unicode code points as the API counts. */
export const RACE_NAME_MAX = 60;

/** Look of Year Lines. The Brand Mark is the story's own option. */
export interface LinesOptions {
  /** Whole seconds within CLIP_SECONDS. */
  seconds: number;
  /** One line; words between `*` take the accent colour. May be empty. */
  tagline: string;
  themeId: ColorThemeId;
  glow: boolean; month: boolean; elevation: boolean;
}

/** Look of Year Months. The Brand Mark is the story's own option. */
export interface MonthsOptions {
  /** Whole seconds within CLIP_SECONDS. */
  seconds: number;
  themeId: ColorThemeId;
  elevation: boolean;
  /** Ends on the globe; off, it ends on the twelve months. */
  globe: boolean;
}

/** Look of Year Grid. */
export interface GridOptions {
  /** Whole seconds within CLIP_SECONDS. */
  seconds: number;
  themeId: ColorThemeId;
  elevation: boolean;
}

/** Look of a clip with words over the runner's photo: Year Cover (one line) and Year Art (up to ART_TEXT_MAX.lines, split by a line feed). */
export interface PhotoClipOptions {
  /** Whole seconds within CLIP_SECONDS. */
  seconds: number;
  themeId: ColorThemeId;
  /** May be empty. */
  text: string;
  /** `photo` without a chosen photo draws the theme. */
  background: "theme" | "photo";
  cropX: number; cropY: number;
}

/** Look of Year Provinces. */
export interface ProvincesOptions {
  /** Whole seconds within CLIP_SECONDS. */
  seconds: number;
  themeId: ColorThemeId;
}

/** How much map Year Races shows near a route. `route`: the route alone, seen from straight above. */
export type MapDetail = "full" | "streets" | "route";

/** Look of Year Races. The Brand Mark is the story's own option. */
export interface RacesOptions {
  /** In steps of RACE_SECONDS. */
  secondsPerRace: number;
  detail: MapDetail;
  themeId: ColorThemeId;
  time: boolean;
}

export interface WrapOptions {
  lines: LinesOptions;
  months: MonthsOptions;
  grid: GridOptions;
  cover: PhotoClipOptions;
  art: PhotoClipOptions;
  provinces: ProvincesOptions;
  races: RacesOptions;
  /** Which cards are on. The opening and the summary are always true. */
  show: Record<WrapCardId, boolean>;
  brand: boolean;
  /** How the routes card lays out its Route Shapes, as on the Summary Card. */
  routeLayout: SummaryOptions["routeLayout"];
  style: SummaryOptions["style"];
  themeId: ColorThemeId; background: ShareBackground;
  cropX: number; cropY: number;
}

export const DEFAULT_WRAP_OPTIONS: Readonly<WrapOptions> = Object.freeze({
  lines: Object.freeze({ seconds: 12, tagline: "ทุกเส้นคือ *หนึ่งวันที่ออกไปวิ่ง*", themeId: "sand", glow: true, month: true, elevation: true }),
  months: Object.freeze({ seconds: 14, themeId: "sand", elevation: true, globe: true }),
  grid: Object.freeze({ seconds: 12, themeId: "sand", elevation: true }),
  cover: Object.freeze({ seconds: 8, themeId: "sand", text: "สรุปการวิ่งปีนี้", background: "photo", cropX: .5, cropY: .5 }),
  art: Object.freeze({ seconds: 10, themeId: "sand", text: "I\nDREW\nTHIS\nRUNNING", background: "photo", cropX: .5, cropY: .5 }),
  provinces: Object.freeze({ seconds: 8, themeId: "sand" }),
  races: Object.freeze({ secondsPerRace: 5.5, detail: "full", themeId: "sand", time: true }),
  show: Object.freeze({ ...DEFAULT_SHOW }),
  brand: true,
  routeLayout: "separate",
  style: "paper",
  themeId: DEFAULT_SHARE_OPTIONS.theme, background: DEFAULT_SHARE_OPTIONS.background,
  cropX: DEFAULT_SHARE_OPTIONS.cropX, cropY: DEFAULT_SHARE_OPTIONS.cropY,
});

const STYLES = ["paper", "glass", "minimal"] as const;
const LAYOUTS = ["separate", "overlay"] as const;
const DETAILS = ["full", "streets", "route"] as const;

/** One line of at most TAGLINE_MAX characters; a Thai cluster is never split. */
export const cleanTagline = (text: string): string => graphemes(text.replace(/\s+/g, " ")).slice(0, TAGLINE_MAX).join("");

/** At most ART_TEXT_MAX.lines lines of ART_TEXT_MAX.line characters; a Thai cluster is never split. */
export const cleanArtText = (text: string): string => text.split(/\r\n?|\n/).slice(0, ART_TEXT_MAX.lines)
  .map((line) => graphemes(line.replace(/\s+/g, " ")).slice(0, ART_TEXT_MAX.line).join("")).join("\n");

/** Whitespace runs become one space, cut to RACE_NAME_MAX code points without splitting a grapheme. The end is not trimmed, so typing a space works. */
export function cleanRaceName(text: string): string {
  let name = "", length = 0;
  for (const grapheme of graphemes(text.replace(/\s+/g, " "))) {
    length += [...grapheme].length;
    if (length > RACE_NAME_MAX) break;
    name += grapheme;
  }
  return name;
}

const record = (value: unknown) => typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
const parseSeconds = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isInteger(value) && value >= CLIP_SECONDS.min && value <= CLIP_SECONDS.max ? value : fallback;
const parseTheme = (value: unknown, fallback: ColorThemeId) =>
  typeof value === "string" && Object.hasOwn(COLOR_THEMES, value) ? value as ColorThemeId : fallback;

function parseMonthsOptions(value: unknown): MonthsOptions {
  const input = record(value);
  const fallback = DEFAULT_WRAP_OPTIONS.months;
  return {
    seconds: parseSeconds(input.seconds, fallback.seconds),
    themeId: parseTheme(input.themeId, fallback.themeId),
    elevation: typeof input.elevation === "boolean" ? input.elevation : fallback.elevation,
    globe: typeof input.globe === "boolean" ? input.globe : fallback.globe,
  };
}

function parseLinesOptions(value: unknown): LinesOptions {
  const input = record(value);
  const fallback = DEFAULT_WRAP_OPTIONS.lines;
  const flag = (key: "glow" | "month" | "elevation") => typeof input[key] === "boolean" ? input[key] : fallback[key];
  const { tagline } = input;
  return {
    seconds: parseSeconds(input.seconds, fallback.seconds),
    tagline: typeof tagline === "string" && cleanTagline(tagline) === tagline ? tagline : fallback.tagline,
    themeId: parseTheme(input.themeId, fallback.themeId),
    glow: flag("glow"), month: flag("month"), elevation: flag("elevation"),
  };
}

function parseGridOptions(value: unknown): GridOptions {
  const input = record(value);
  const fallback = DEFAULT_WRAP_OPTIONS.grid;
  return {
    seconds: parseSeconds(input.seconds, fallback.seconds),
    themeId: parseTheme(input.themeId, fallback.themeId),
    elevation: typeof input.elevation === "boolean" ? input.elevation : fallback.elevation,
  };
}

function parsePhotoClipOptions(value: unknown, fallback: PhotoClipOptions, clean: (text: string) => string): PhotoClipOptions {
  const input = record(value);
  const { text, background } = input;
  const crop = (key: "cropX" | "cropY") => {
    const at = input[key];
    return typeof at === "number" && at >= 0 && at <= 1 ? at : fallback[key];
  };
  return {
    seconds: parseSeconds(input.seconds, fallback.seconds),
    themeId: parseTheme(input.themeId, fallback.themeId),
    text: typeof text === "string" && clean(text) === text ? text : fallback.text,
    background: background === "theme" || background === "photo" ? background : fallback.background,
    cropX: crop("cropX"), cropY: crop("cropY"),
  };
}

function parseProvincesOptions(value: unknown): ProvincesOptions {
  const input = record(value);
  const fallback = DEFAULT_WRAP_OPTIONS.provinces;
  return { seconds: parseSeconds(input.seconds, fallback.seconds), themeId: parseTheme(input.themeId, fallback.themeId) };
}

function parseRacesOptions(value: unknown): RacesOptions {
  const input = record(value);
  const fallback = DEFAULT_WRAP_OPTIONS.races;
  const { secondsPerRace: seconds } = input;
  return {
    secondsPerRace: typeof seconds === "number" && seconds >= RACE_SECONDS.min && seconds <= RACE_SECONDS.max && Number.isInteger(seconds / RACE_SECONDS.step) ? seconds : fallback.secondsPerRace,
    detail: DETAILS.find((detail) => detail === input.detail) ?? fallback.detail,
    themeId: parseTheme(input.themeId, fallback.themeId),
    time: typeof input.time === "boolean" ? input.time : fallback.time,
  };
}

/** Each field validates alone so one bad stored value never resets the rest. A stored `size` from the old editor is ignored: every card is 9:16. */
export function parseWrapOptions(value: unknown): WrapOptions {
  const input = record(value);
  const shown = record(input.show);
  const show = { ...DEFAULT_WRAP_OPTIONS.show };
  for (const { id, fixed } of CARD_ENTRIES) if (!fixed && typeof shown[id] === "boolean") show[id] = shown[id];
  const shared = parseShareOptions({ theme: input.themeId, background: input.background, cropX: input.cropX, cropY: input.cropY });
  return {
    lines: parseLinesOptions(input.lines),
    months: parseMonthsOptions(input.months),
    grid: parseGridOptions(input.grid),
    cover: parsePhotoClipOptions(input.cover, DEFAULT_WRAP_OPTIONS.cover, cleanTagline),
    art: parsePhotoClipOptions(input.art, DEFAULT_WRAP_OPTIONS.art, cleanArtText),
    provinces: parseProvincesOptions(input.provinces),
    races: parseRacesOptions(input.races),
    show,
    brand: typeof input.brand === "boolean" ? input.brand : DEFAULT_WRAP_OPTIONS.brand,
    routeLayout: LAYOUTS.find((layout) => layout === input.routeLayout) ?? DEFAULT_WRAP_OPTIONS.routeLayout,
    style: STYLES.find((style) => style === input.style) ?? DEFAULT_WRAP_OPTIONS.style,
    themeId: shared.theme, background: shared.background, cropX: shared.cropX, cropY: shared.cropY,
  };
}
