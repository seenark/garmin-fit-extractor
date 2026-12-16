// Pure Shoe Card model: what one Shoe's page already knows, shaped for the card. No React, no I/O.
import type { ShoeDetail } from "../shoes-api";
import { todayIso } from "../calendar-model";
import { UNSPECIFIED_RUN_TYPE } from "../summary-card/model";
import { weightedPace } from "./pace";

export type ShoeCardItem = "photo" | "name" | "distance" | "count" | "pace" | "dates" | "longest" | "runTypes" | "retired" | "brand";
export const SHOE_CARD_ITEMS: readonly ShoeCardItem[] = ["photo", "name", "distance", "count", "pace", "dates", "longest", "runTypes", "retired", "brand"];

export interface ShoeCardModel {
  shoeId: string;
  displayName: string;
  /** Same-origin shoe photo endpoint; null draws the shoe emblem. */
  photoUrl: string | null;
  totalDistanceMeters: number;
  runCount: number;
  paceSecondsPerKm: number | null;
  firstDate: string | null;
  latestDate: string | null;
  /** The run with the most distance used in this shoe. */
  longest: { date: string | null; distanceMeters: number } | null;
  runTypes: { key: string; name: string; color: string | null; distanceMeters: number; count: number }[];
  retired: boolean;
  /** Local calendar date (YYYY-MM-DD) of the retirement. */
  retiredAt: string | null;
}

/** The browser's local calendar date (YYYY-MM-DD) of an RFC 3339 timestamp; null when it does not parse. */
export function localDay(timestamp: string): string | null {
  const at = new Date(timestamp);
  return Number.isNaN(at.getTime()) ? null : todayIso(at);
}

export function buildShoeCardModel(shoe: ShoeDetail): ShoeCardModel {
  const dates = shoe.activities.flatMap((a) => a.localDate === null ? [] : [a.localDate]).sort();
  let longest: ShoeCardModel["longest"] = null;
  const groups = new Map<string, ShoeCardModel["runTypes"][number]>();
  for (const activity of shoe.activities) {
    const used = activity.distanceMeters ?? 0;
    if (activity.distanceMeters !== null && activity.distanceMeters > (longest?.distanceMeters ?? 0)) longest = { date: activity.localDate, distanceMeters: activity.distanceMeters };
    const key = activity.runTypeId ?? "";
    const group = groups.get(key) ?? { key, name: activity.runType ?? UNSPECIFIED_RUN_TYPE, color: activity.runTypeColor ?? null, distanceMeters: 0, count: 0 };
    group.distanceMeters += used;
    group.count += 1;
    groups.set(key, group);
  }
  return {
    shoeId: shoe.id,
    displayName: shoe.displayName,
    photoUrl: shoe.photoUrl,
    totalDistanceMeters: shoe.totalDistanceMeters,
    runCount: shoe.activityCount,
    paceSecondsPerKm: weightedPace(shoe.activities),
    firstDate: dates[0] ?? null,
    latestDate: dates.at(-1) ?? null,
    longest,
    runTypes: [...groups.values()].sort((a, b) => b.distanceMeters - a.distanceMeters),
    retired: shoe.retired,
    retiredAt: shoe.retired && shoe.retiredAt ? localDay(shoe.retiredAt) : null,
  };
}
