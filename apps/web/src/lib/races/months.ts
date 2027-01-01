import { monthLabel } from "../runs-list";
import type { ListedRaceEvent } from "./types";

export interface RaceSection { key: string; label: string; events: ListedRaceEvent[] }

/** `pastList` is the "ผ่านมาแล้ว" list: by month of the last day, which the server orders it by, so a month is headed once. */
export function raceSections(events: readonly ListedRaceEvent[], today: string, pastList = false): RaceSection[] {
  const sections: RaceSection[] = [];
  for (const event of events) {
    const day = pastList ? event.lastDate : event.firstDate < today ? today : event.firstDate;
    // Past events that a search of what is ahead also finds share one heading.
    const together = event.past && !pastList;
    const key = together ? "past" : day.slice(0, 7);
    const last = sections.at(-1);
    if (last?.key === key) last.events.push(event);
    else sections.push({ key, label: together ? "ผ่านมาแล้ว" : monthLabel(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1), events: [event] });
  }
  return sections;
}
