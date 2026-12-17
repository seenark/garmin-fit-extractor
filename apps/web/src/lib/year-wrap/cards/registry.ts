// The story order. A card is added by creating its file and listing it here, nowhere else.
import type { CardEntry, StoryCard, WrapInput } from "./contract";
import { defineCard } from "./contract";
import { yearFacts } from "../model";
import { distance } from "./distance";
import { firstRun } from "./first-run";
import { interlude } from "./interlude";
import { opening } from "./opening";
import { persona } from "./persona";
import { rhythm } from "./rhythm";
import { routes } from "./routes";
import { races } from "./races";
import { shoes } from "./shoes";
import { summary } from "./summary";
import { timeMachine } from "./time-machine";
import { topRuns } from "./top-runs";

export const CARDS = [
  defineCard(opening), defineCard(firstRun), defineCard(distance), defineCard(rhythm), defineCard(persona),
  defineCard(interlude), defineCard(topRuns), defineCard(races), defineCard(shoes), defineCard(routes), defineCard(timeMachine),
  defineCard(summary),
] as const;

export type WrapCardId = (typeof CARDS)[number]["id"];
export const CARD_ENTRIES: readonly CardEntry<WrapCardId>[] = CARDS;
/** The opening starts the story and the summary closes it; neither can be hidden. */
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
