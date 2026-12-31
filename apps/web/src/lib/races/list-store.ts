import { listRaces, raceWrites, type RaceListQuery } from "./api";
import { raceToday } from "./dates";
import { PROVINCES } from "./provinces";
import type { ListedRaceEvent, RaceDistanceGroup, RaceEventList } from "./types";

export const ABROAD = "abroad";
export const DISTANCE_GROUPS: readonly (readonly [value: RaceDistanceGroup, name: string, range: string])[] = [
  ["5k", "5K", "ไม่เกิน 7 กม."],
  ["10k", "10K", "7–15 กม."],
  ["half", "ฮาล์ฟ", "15–25 กม."],
  ["marathon", "มาราธอน", "25–43 กม."],
  ["ultra", "อัลตรา", "เกิน 43 กม."],
];
export const SEARCH_MAX = 100;

export interface RacesSearch { q?: string; provinces?: string; groups?: string }

const AREAS = new Set([ABROAD, ...PROVINCES.map(([iso]) => iso)]);
const GROUPS = new Set<string>(DISTANCE_GROUPS.map(([value]) => value));
const known = (value: unknown, allowed: ReadonlySet<string>) =>
  typeof value === "string" ? [...new Set(value.split(","))].filter((part) => allowed.has(part)) : [];

/** Every key is returned, so a dropped one does not survive from the raw address. */
export function validateRacesSearch(search: Record<string, unknown>): RacesSearch {
  // A typed address such as ?q=2026 arrives as a number.
  const q = typeof search.q === "string" || typeof search.q === "number" ? String(search.q).slice(0, SEARCH_MAX) : "";
  return { q: q || undefined, provinces: known(search.provinces, AREAS).join(",") || undefined, groups: known(search.groups, GROUPS).join(",") || undefined };
}

export const raceQuery = ({ q, provinces, groups }: RacesSearch): RaceListQuery => ({
  q: q?.trim() ?? "",
  provinces: provinces?.split(",") ?? [],
  groups: (groups?.split(",") ?? []) as RaceDistanceGroup[],
});

export const raceListKey = ({ q, provinces, groups }: RaceListQuery) => JSON.stringify([q, [...provinces].sort(), [...groups].sort()]);

export interface HeldRaceList {
  events: ListedRaceEvent[]; nextCursor: string | null; today: string; frequentProvinces: string[];
  pages: number;
  writes: number; readOn: string;
}

const lists = new Map<string, HeldRaceList>();
let epoch = 0;
let owner: string | null | undefined;

export function keepRaceListsFor(user: string | null): void {
  if (owner !== undefined && owner !== user) { lists.clear(); epoch += 1; }
  owner = user;
}

const fresh = (list: HeldRaceList) => list.writes === raceWrites() && list.readOn === raceToday();

export function peekRaceList(query: RaceListQuery): HeldRaceList | null {
  const held = lists.get(raceListKey(query));
  return held && fresh(held) ? held : null;
}

const extend = (list: HeldRaceList, page: RaceEventList): HeldRaceList =>
  ({ ...list, events: [...list.events, ...page.events], nextCursor: page.nextCursor, pages: list.pages + 1 });

export async function readRaceList(query: RaceListQuery): Promise<HeldRaceList> {
  const key = raceListKey(query);
  const held = lists.get(key);
  if (held && fresh(held)) return held;
  const reader = epoch;
  const stamp = { writes: raceWrites(), readOn: raceToday() };
  const first = await listRaces(query);
  let list: HeldRaceList = { ...stamp, events: first.events, nextCursor: first.nextCursor, today: first.today, frequentProvinces: first.frequentProvinces ?? [], pages: 1 };
  while (list.pages < (held?.pages ?? 1) && list.nextCursor) list = extend(list, await listRaces(query, list.nextCursor));
  if (reader === epoch) lists.set(key, list);
  return list;
}

export async function readMoreRaces(query: RaceListQuery, list: HeldRaceList): Promise<HeldRaceList> {
  const next = extend(list, await listRaces(query, list.nextCursor));
  const key = raceListKey(query);
  if (lists.get(key) === list) lists.set(key, next);
  return next;
}
