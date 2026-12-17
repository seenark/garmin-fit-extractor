// The Year Wrap card contract. Every card lives in its own file under cards/, exports one WrapCardDef, and is listed once in registry.ts.
import type { TextMeasure } from "../../share-card/text";
import type { SummaryRow } from "../../summary-card/summary-api";
import type { SummaryMaps } from "../../summary-card/render";
import type { WrapShoe } from "../model";
import type { WrapOptions } from "../options";

/** Every card is a 9:16 story frame. */
export const STORY_SIZE = { width: 1080, height: 1920 } as const;

/** Everything a card may draw from. `rows` are Summary rows (any year; a card keeps the ones of `year`), `previousYears` the earlier years that were fetched. */
export interface WrapInput {
  year: number;
  /** The viewer's local date, YYYY-MM-DD. */
  today: string;
  rows: readonly SummaryRow[];
  previousYears: readonly { year: number; rows: readonly SummaryRow[] }[];
  /** The runner's Shoes; null when they were not fetched. */
  shoes: readonly WrapShoe[] | null;
}

/** One moment of a card. `progress` runs 0..1 over the intro (ordinary card) or over the current step (interactive card); 1 is the finished picture. */
export interface WrapFrame { progress: number; step: number }

export interface RenderCtx {
  options: WrapOptions;
  measure: TextMeasure;
  year: number;
  upToToday: boolean;
  /** Map Context rasters for cards that draw Route Shapes; absent draws no maps. */
  maps?: SummaryMaps;
  /** Photos of a card that draws several (see `photoUrls`) as `data:` URLs by source URL; a missing or null entry draws the emblem. */
  photoHrefs?: Readonly<Record<string, string | null>>;
  /** `@font-face` CSS with data-URL fonts for a standalone SVG; "" for inline display and tests. */
  fontFaceCss?: string;
  /** Replaces a transparent background with the theme's (a video has no alpha). */
  opaque?: boolean;
}

export interface WrapCardDef<Id extends string, Data> {
  id: Id;
  /** Thai heading; also the name the runner sees when hiding the card. */
  title: string;
  /** A fixed card (opening, summary) cannot be hidden. */
  fixed?: boolean;
  /** Whether the card is on until the runner turns it off. Default true. */
  defaultShown?: boolean;
  /**
   * 0 = ordinary: draws in, then auto-advances after 5 s.
   * N > 0 = interactive: `frame.step` runs 0..N, each tap steps once, a tap at N leaves the card; it never auto-advances.
   */
  steps: number;
  /** The step count for this data when it depends on it (at most `steps`); `steps` is the ceiling. */
  stepsOf?(data: Data): number;
  /** The card's data, or null to skip the card (no data to show). */
  build(input: WrapInput): Data | null;
  /** The SVG body (layout only; the backdrop and Brand Mark come from `renderWrapSvg`). */
  render(data: Data, frame: WrapFrame, ctx: RenderCtx): string;
  /** Images the card draws from `ctx.photoHrefs`. */
  photoUrls?(data: Data): string[];
}

/** A built card of one story, its data bound. */
export interface StoryCard<Id extends string = string> {
  id: Id;
  title: string;
  steps: number;
  photoUrls: string[];
  render(frame: WrapFrame, ctx: RenderCtx): string;
}

/** A card as the registry lists it, data type erased. */
export interface CardEntry<Id extends string = string> {
  id: Id;
  title: string;
  fixed: boolean;
  defaultShown: boolean;
  bind(input: WrapInput): StoryCard<Id> | null;
}

export function defineCard<Id extends string, Data>(def: WrapCardDef<Id, Data>): CardEntry<Id> {
  return {
    id: def.id, title: def.title, fixed: def.fixed ?? false, defaultShown: def.defaultShown ?? true,
    bind(input) {
      const data = def.build(input);
      if (data === null) return null;
      return { id: def.id, title: def.title, steps: def.stepsOf?.(data) ?? def.steps, photoUrls: def.photoUrls?.(data) ?? [], render: (frame, ctx) => def.render(data, frame, ctx) };
    },
  };
}
