// Pure Summary Card model: totals, buckets, Run Type groups and Route Shapes for a Summary Range. No React, no I/O.
import { WEEKDAYS, addDays, isDay, shiftMonth, weekStart } from "../calendar-model";
import type { MapFrame } from "../share-card/map-context";
import type { ShareSize } from "../share-card/options";
import { SEPARATE_CELLS, pickRoutes } from "./route-pick";
import type { SummaryRow } from "./summary-api";

export interface SummaryRange { from: string; to: string }
export type SummaryRangeError = "missing" | "reversed" | "too_long";
export const MAX_SUMMARY_DAYS = 366;
export const UNSPECIFIED_RUN_TYPE = "ไม่ระบุ";

const DAY_MS = 86_400_000;
const utcMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const spanDays = (from: string, to: string) => Math.round((utcMs(to) - utcMs(from)) / DAY_MS) + 1;

// isDay throws on an impossible month such as "2026-13-01".
const validDay = (day: string | undefined): day is string => { try { return isDay(day); } catch { return false; } };

export function parseSummaryRange(from: string | undefined, to: string | undefined): { ok: true; range: SummaryRange } | { ok: false; error: SummaryRangeError } {
  if (!validDay(from) || !validDay(to)) return { ok: false, error: "missing" };
  if (to < from) return { ok: false, error: "reversed" };
  if (spanDays(from, to) > MAX_SUMMARY_DAYS) return { ok: false, error: "too_long" };
  return { ok: true, range: { from, to } };
}

export type RangeShortcut = "thisWeek" | "lastWeek" | "thisMonth" | "lastMonth";

/** Weeks run Monday to Sunday; months are whole calendar months. */
export function shortcutRange(shortcut: RangeShortcut, today: string): SummaryRange {
  if (shortcut === "thisWeek" || shortcut === "lastWeek") {
    const from = addDays(weekStart(today), shortcut === "lastWeek" ? -7 : 0);
    return { from, to: addDays(from, 6) };
  }
  const month = shiftMonth(today.slice(0, 7), shortcut === "lastMonth" ? -1 : 0);
  return { from: `${month}-01`, to: addDays(`${shiftMonth(month, 1)}-01`, -1) };
}

export type SummaryItem = "distance" | "time" | "count" | "pace" | "elevation" | "chart" | "runTypes" | "routes" | "brand";
export const SUMMARY_ITEMS: readonly SummaryItem[] = ["distance", "time", "count", "pace", "elevation", "chart", "runTypes", "routes", "brand"];

export interface SummaryRoute { id: string; localDate: string; distanceMeters: number; runTypeName: string | null; points: [number, number][]; frame: MapFrame; tilesUrl: string }
export interface SummaryModel {
  range: SummaryRange; days: number;
  header: string;
  dateLabel: string;
  runCount: number; distanceMeters: number; timerSeconds: number;
  paceSecondsPerKm: number | null;
  elevationGainMeters: number | null;
  bucketKind: "day" | "week";
  buckets: { start: string; end: string; distanceMeters: number; weekday: string | null }[];
  runTypes: { key: string; name: string; color: string | null; distanceMeters: number; count: number }[];
  separateRoutes: SummaryRoute[];
  overlay: { frame: MapFrame; tilesUrl: string; routes: { id: string; points: [number, number][] }[] } | null;
}

const dayFormat = new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", timeZone: "UTC" });
const dayYearFormat = new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** A calendar day (YYYY-MM-DD) in Thai, e.g. "5 ม.ค." or, with `year`, "5 ม.ค. 2569". */
export const thaiDay = (day: string, year = false) => (year ? dayYearFormat : dayFormat).format(new Date(`${day}T00:00:00Z`));

function headerFor({ from, to }: SummaryRange, days: number): string {
  if (days === 7 && weekStart(from) === from) return "WEEK";
  if (from.endsWith("-01") && addDays(`${shiftMonth(from.slice(0, 7), 1)}-01`, -1) === to) return "MONTH";
  return days === 1 ? "1 DAY" : `${days} DAYS`;
}

function bucketsFor({ from, to }: SummaryRange, days: number, rows: readonly SummaryRow[]): Pick<SummaryModel, "bucketKind" | "buckets"> {
  const bucketKind = days <= 31 ? "day" : "week";
  const buckets: SummaryModel["buckets"] = [];
  for (let start = bucketKind === "day" ? from : weekStart(from); start <= to; start = addDays(start, bucketKind === "day" ? 1 : 7)) {
    const end = bucketKind === "day" ? start : addDays(start, 6);
    const weekday = days === 7 ? WEEKDAYS[(new Date(`${start}T00:00:00Z`).getUTCDay() + 6) % 7]! : null;
    buckets.push({ start: start < from ? from : start, end: end > to ? to : end, distanceMeters: 0, weekday });
  }
  for (const row of rows) {
    const bucket = buckets.find((b) => row.localDate >= b.start && row.localDate <= b.end);
    if (bucket) bucket.distanceMeters += row.distanceMeters ?? 0;
  }
  return { bucketKind, buckets };
}

/** The rows that can be drawn (a Route Shape and an available map frame), in the order given. */
export function drawableRoutes(rows: readonly SummaryRow[]): SummaryRoute[] {
  const routes: SummaryRoute[] = [];
  for (const row of rows) {
    if (row.mapFrame.status === "available" && row.routeShape) {
      routes.push({ id: row.id, localDate: row.localDate, distanceMeters: row.distanceMeters ?? 0, runTypeName: row.runType?.name ?? null, points: row.routeShape.points, frame: row.mapFrame.frame, tilesUrl: row.mapFrame.tilesUrl });
    }
  }
  return routes;
}

/**
 * Overlay projection. A run's routeShape lives in its own unit square whose edges are its MapFrame, equirectangular (see route_shape.rs
 * `outline`): lon = west + x·(east−west), lat = north − y·(north−south). The union frame is the bounding box of all frames, grown
 * around its centre to a square in that same space (lon scaled by cos(mid latitude)), which is the square `mapCamera` expects.
 * Points go unit → lon/lat through their own frame → unit of the union frame.
 */
export function overlayFor(routes: readonly SummaryRoute[]): SummaryModel["overlay"] {
  if (routes.length === 0) return null;
  const west = Math.min(...routes.map((r) => r.frame.west)), east = Math.max(...routes.map((r) => r.frame.east));
  const south = Math.min(...routes.map((r) => r.frame.south)), north = Math.max(...routes.map((r) => r.frame.north));
  const scale = Math.cos(((north + south) / 2) * Math.PI / 180);
  const side = Math.max((east - west) * scale, north - south);
  const lonHalf = side / scale / 2, latHalf = side / 2;
  const [cx, cy] = [(west + east) / 2, (north + south) / 2];
  const frame: MapFrame = { north: cy + latHalf, south: cy - latHalf, west: cx - lonHalf, east: cx + lonHalf };
  return {
    frame,
    tilesUrl: routes[0]!.tilesUrl,
    routes: routes.map(({ id, points, frame: f }) => ({
      id,
      points: points.map(([x, y]) => [
        (f.west + x * (f.east - f.west) - frame.west) / (frame.east - frame.west),
        (frame.north - (f.north - y * (f.north - f.south))) / (frame.north - frame.south),
      ] as [number, number]),
    })),
  };
}

export function buildSummaryModel(rows: readonly SummaryRow[], range: SummaryRange, size: ShareSize): SummaryModel {
  const days = spanDays(range.from, range.to);
  const sorted = [...rows].sort((a, b) => (a.localDate < b.localDate ? -1 : a.localDate > b.localDate ? 1 : 0));

  let distanceMeters = 0, timerSeconds = 0, paceDistance = 0, paceTime = 0;
  let elevationGainMeters: number | null = null;
  const groups = new Map<string, SummaryModel["runTypes"][number]>();
  for (const row of sorted) {
    distanceMeters += row.distanceMeters ?? 0;
    timerSeconds += row.timerTimeSeconds ?? 0;
    if (row.distanceMeters !== null && row.timerTimeSeconds !== null) { paceDistance += row.distanceMeters; paceTime += row.timerTimeSeconds; }
    if (row.elevationGainMeters !== null) elevationGainMeters = (elevationGainMeters ?? 0) + row.elevationGainMeters;
    const key = row.runType?.id ?? "none";
    const group = groups.get(key) ?? { key, name: row.runType?.name ?? UNSPECIFIED_RUN_TYPE, color: row.runType?.color ?? null, distanceMeters: 0, count: 0 };
    group.distanceMeters += row.distanceMeters ?? 0;
    group.count += 1;
    groups.set(key, group);
  }

  const routes = drawableRoutes(sorted);

  return {
    range, days,
    header: headerFor(range, days),
    dateLabel: range.from === range.to ? thaiDay(range.from) : `${thaiDay(range.from)} – ${thaiDay(range.to)}`,
    runCount: sorted.length, distanceMeters, timerSeconds,
    paceSecondsPerKm: paceDistance > 0 ? paceTime / (paceDistance / 1000) : null,
    elevationGainMeters,
    ...bucketsFor(range, days, sorted),
    runTypes: [...groups.values()].sort((a, b) => b.distanceMeters - a.distanceMeters || b.count - a.count),
    separateRoutes: pickRoutes(routes, SEPARATE_CELLS[size]),
    overlay: overlayFor(routes),
  };
}
