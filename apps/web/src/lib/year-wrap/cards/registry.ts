// The story order. A card is added by creating its file and listing it here, nowhere else.
import type { CardEntry, StoryCard, WrapInput } from "./contract";
import { defineCard } from "./contract";
import { yearFacts } from "../model";
import { consistency } from "./consistency";
import { cover } from "./cover";
import { longest } from "./longest";
import { monthly } from "./monthly";
import { routes } from "./routes";
import { runTypes } from "./run-types";
import { shoe } from "./shoe";
import { summary } from "./summary";
import { totals } from "./totals";

export const CARDS = [
  defineCard(cover), defineCard(totals), defineCard(monthly), defineCard(longest), defineCard(consistency),
  defineCard(runTypes), defineCard(shoe), defineCard(routes), defineCard(summary),
] as const;

export type WrapCardId = (typeof CARDS)[number]["id"];
export const CARD_ENTRIES: readonly CardEntry<WrapCardId>[] = CARDS;
/** The cover opens the story and the summary closes it; neither can be hidden. */
export const HIDEABLE_CARDS = CARD_ENTRIES.filter((card) => !card.fixed);
export const DEFAULT_SHOW = Object.freeze(Object.fromEntries(CARD_ENTRIES.map((card) => [card.id, card.defaultShown])) as Record<WrapCardId, boolean>);

export interface StoryOptions { show: Readonly<Partial<Record<WrapCardId, boolean>>> }

/** The visible cards with data, in story order. A year without runs has none. This list is what the player, the PNG export and the video all walk. */
export function buildStory(input: WrapInput, options: StoryOptions): StoryCard<WrapCardId>[] {
  if (yearFacts(input).rows.length === 0) return [];
  const story: StoryCard<WrapCardId>[] = [];
  for (const entry of CARD_ENTRIES) {
    if (!entry.fixed && (options.show[entry.id] ?? entry.defaultShown) === false) continue;
    const built = entry.bind(input);
    if (built) story.push(built);
  }
  return story;
}
