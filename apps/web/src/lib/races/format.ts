// Words for a Race Event's distances and place, and reading a map pin a runner pasted.
import { shortDate } from "./dates";
import { provinceName } from "./provinces";
import type { RaceDistance, RaceEvent } from "./types";

const km = (meters: number) => String(Math.round(meters / 100) / 10);

/** "21.1 กม." */
export const distanceLabel = (meters: number) => `${km(meters)} กม.`;
/** "5 · 10 · 21.1 กม.", shortest first. */
export const distanceList = (distances: readonly { meters: number }[]) =>
  distances.length === 0 ? "" : `${distances.map((d) => d.meters).sort((a, b) => a - b).map(km).join(" · ")} กม.`;

/** The province, or "city, country" for a race abroad. */
export const areaName = (event: Pick<RaceEvent, "province" | "city" | "country">) =>
  event.province ? provinceName(event.province) : [event.city, event.country].filter(Boolean).join(", ");
export const placeName = (event: Pick<RaceEvent, "venue" | "province" | "city" | "country">) =>
  [event.venue, areaName(event)].filter(Boolean).join(" · ");

/** When a distance starts, as far as the organiser said; empty when they did not. */
export const startLabel = (distance: Pick<RaceDistance, "startDate" | "startTime">) =>
  [distance.startDate ? shortDate(distance.startDate) : null, distance.startTime ? `ปล่อยตัว ${distance.startTime} น.` : null].filter(Boolean).join(" · ");

/** A stable colour number below `tones` for an id. */
export const idTone = (id: string, tones: number) => [...id].reduce((hash, c) => (hash * 31 + c.charCodeAt(0)) >>> 0, 0) % tones;

/** The distance closest to a run's; undefined when the run has none. */
export const nearestDistance = (distances: readonly RaceDistance[], meters: number | null) =>
  meters === null ? undefined : distances.reduce<RaceDistance | undefined>((best, d) => (!best || Math.abs(d.meters - meters) < Math.abs(best.meters - meters) ? d : best), undefined);

export interface Pin { lat: number; lon: number }
const NUMBER = String.raw`(-?\d{1,3}(?:\.\d+)?)`;
// In order: a Google Maps place marker, a query parameter, the map's centre, then bare "lat, lon".
const PIN_PATTERNS = [
  `!3d${NUMBER}!4d${NUMBER}`,
  `[?&](?:q|query|ll|destination)=(?:loc:)?${NUMBER},\\s*\\+?${NUMBER}`,
  `@${NUMBER},${NUMBER}`,
  `^\\(?\\s*${NUMBER}\\s*[,\\s]\\s*${NUMBER}\\s*\\)?$`,
].map((source) => new RegExp(source));

/** Coordinates typed or pasted, or taken from a full Google Maps link. A short link holds none, so it reads as null. */
export function parsePin(text: string): Pin | null {
  let input = text.trim();
  try { input = decodeURIComponent(input); } catch { /* a stray % is not an escape: read the text as it is */ }
  for (const pattern of PIN_PATTERNS) {
    const found = pattern.exec(input);
    if (!found) continue;
    const lat = Number(found[1]), lon = Number(found[2]);
    return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
  }
  return null;
}

/** The name runners give the distance: "HALF" and "FULL" within the ranges personal bests group by, else "25K". */
export const distanceName = (meters: number) =>
  meters >= 21_000 && meters <= 21_200 ? "HALF" : meters >= 42_000 && meters <= 42_300 ? "FULL" : `${km(meters)}K`;

/** A finishing time, "1:45:09" or "45:09". */
export function raceTime(seconds: number): string {
  const total = Math.round(seconds);
  const two = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(total / 3600), minutes = Math.floor(total / 60) % 60;
  return hours ? `${hours}:${two(minutes)}:${two(total % 60)}` : `${minutes}:${two(total % 60)}`;
}
