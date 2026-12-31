import { monthLabel } from "../runs-list";
import type { ListedRaceEvent } from "./types";

export interface RaceSection { key: string; label: string; events: ListedRaceEvent[] }

export function raceSections(events: readonly ListedRaceEvent[], today: string): RaceSection[] {
  const sections: RaceSection[] = [];
  for (const event of events) {
    const day = event.firstDate < today ? today : event.firstDate;
    const key = event.past ? "past" : day.slice(0, 7);
    const last = sections.at(-1);
    if (last?.key === key) last.events.push(event);
    else sections.push({ key, label: event.past ? "ผ่านมาแล้ว" : monthLabel(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1), events: [event] });
  }
  return sections;
}
