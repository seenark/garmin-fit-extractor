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

export interface RacesSearch { when?: "past"; q?: string; provinces?: string; groups?: string }

const AREAS = new Set([ABROAD, ...PROVINCES.map(([iso]) => iso)]);
const GROUPS = new Set<string>(DISTANCE_GROUPS.map(([value]) => value));
const known = (value: unknown, allowed: ReadonlySet<string>) =>
  typeof value === "string" ? [...new Set(value.split(","))].filter((part) => allowed.has(part)) : [];

/** Every key is returned, so a dropped one does not survive from the raw address. */
export function validateRacesSearch(search: Record<string, unknown>): RacesSearch {
  // A typed address such as ?q=2026 arrives as a number.
  const q = typeof search.q === "string" || typeof search.q === "number" ? String(search.q).slice(0, SEARCH_MAX) : "";
  return { when: search.when === "past" ? "past" : undefined, q: q || undefined, provinces: known(search.provinces, AREAS).join(",") || undefined, groups: known(search.groups, GROUPS).join(",") || undefined };
}

export const raceQuery = ({ when, q, provinces, groups }: RacesSearch): RaceListQuery => ({
  when,
  q: q?.trim() ?? "",
  provinces: provinces?.split(",") ?? [],
  groups: (groups?.split(",") ?? []) as RaceDistanceGroup[],
});

export const raceListKey = ({ when, q, provinces, groups }: RaceListQuery) => JSON.stringify([when ?? "", q, [...provinces].sort(), [...groups].sort()]);

export interface HeldRaceList {
  events: ListedRaceEvent[]; nextCursor: string | null; today: string; frequentProvinces: string[];
  pages: number;
  writes: number; readOn: string;
  /** When it was asked for: by the clock, and in the order of this session's requests. */
  readAt: number; order: number;
}

/** A list held longer than this is shown and read again, for what other runners changed. */
const REREAD_AFTER_MS = 5_000;

const lists = new Map<string, HeldRaceList>();
let reads = 0;
let epoch = 0;
let owner: string | null | undefined;

export function keepRaceListsFor(user: string | null): void {
  if (owner !== undefined && owner !== user) { lists.clear(); epoch += 1; }
  owner = user;
}

const fresh = (list: HeldRaceList) => list.writes === raceWrites() && list.readOn === raceToday();
export const wantsReread = (list: HeldRaceList) => Date.now() - list.readAt > REREAD_AFTER_MS;

export function peekRaceList(query: RaceListQuery): HeldRaceList | null {
  const held = lists.get(raceListKey(query));
  return held && fresh(held) ? held : null;
}

const extend = (list: HeldRaceList, page: RaceEventList): HeldRaceList =>
  ({ ...list, events: [...list.events, ...page.events], nextCursor: page.nextCursor, pages: list.pages + 1 });

/** `reread` asks the server even when the held list could still be shown. */
export async function readRaceList(query: RaceListQuery, reread = false): Promise<HeldRaceList> {
  const key = raceListKey(query);
  const held = lists.get(key);
  if (!reread && held && fresh(held)) return held;
  const reader = epoch;
  const stamp = { writes: raceWrites(), readOn: raceToday(), readAt: Date.now(), order: ++reads };
  const first = await listRaces(query);
  let list: HeldRaceList = { ...stamp, events: first.events, nextCursor: first.nextCursor, today: first.today, frequentProvinces: first.frequentProvinces ?? [], pages: 1 };
  while (list.pages < (held?.pages ?? 1) && list.nextCursor) list = extend(list, await listRaces(query, list.nextCursor));
  // A slow answer never replaces one that was asked for later.
  if (reader === epoch && (lists.get(key)?.order ?? 0) < list.order) lists.set(key, list);
  return list;
}

export async function readMoreRaces(query: RaceListQuery, list: HeldRaceList): Promise<HeldRaceList> {
  const order = ++reads;
  const next = { ...extend(list, await listRaces(query, list.nextCursor)), order };
  const key = raceListKey(query);
  if (lists.get(key) === list) lists.set(key, next);
  return next;
}
