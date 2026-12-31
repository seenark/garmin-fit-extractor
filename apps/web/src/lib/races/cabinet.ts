// How a Medal Cabinet reads its Race Entries: what is still ahead, which medal, and who can see one.
import { ApiError } from "../api";
import { formatApiError } from "../copy";
import { coversDay, daysUntil, shortDate } from "./dates";
import type { MyCabinet, NextRace, RaceEntry, RaceStatus } from "./types";

type Dated = { raceDate: string; status: RaceStatus };

/** Upcoming soonest first; everything else, raced or not, newest first. */
export function splitEntries<T extends Dated>(entries: readonly T[], today: string): { upcoming: T[]; past: T[] } {
  const ahead = (entry: T) => entry.status === "planned" && entry.raceDate >= today;
  return {
    upcoming: entries.filter(ahead).sort((a, b) => a.raceDate.localeCompare(b.raceDate)),
    past: entries.filter((entry) => !ahead(entry)).sort((a, b) => b.raceDate.localeCompare(a.raceDate)),
  };
}

type MedalTone = "five" | "ten" | "half" | "full" | "ultra" | "other";

export function medalTone(meters: number | null): MedalTone {
  if (meters === null) return "other";
  if (meters <= 5_500) return "five";
  if (meters >= 9_500 && meters <= 10_500) return "ten";
  if (meters >= 21_000 && meters <= 21_200) return "half";
  if (meters >= 42_000 && meters <= 42_300) return "full";
  return meters > 43_000 ? "ultra" : "other";
}

/** "1:45:09" or "45:09" to seconds; blank is null; anything else is undefined. */
export function parseRaceTime(text: string): number | null | undefined {
  const value = text.trim();
  if (!value) return null;
  const found = /^(?:(\d{1,3}):([0-5]\d)|(\d{1,3})):([0-5]\d)$/.exec(value);
  if (!found) return undefined;
  const [, hours = "0", minutes, shortMinutes, seconds] = found;
  return Number(hours) * 3600 + Number(minutes ?? shortMinutes) * 60 + Number(seconds) || undefined;
}

export function formatBytes(bytes: number): string {
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024, unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${Math.round(value * 10) / 10} ${units[unit]}`;
}

/** What other runners get of this entry right now, in one plain sentence. */
export function visibilitySentence(
  entry: Pick<RaceEntry, "isPublic" | "showBib" | "showBeforeRace" | "bib" | "raceDate">,
  cabinet: Pick<MyCabinet, "name" | "isPublic">,
  today: string,
): string {
  if (!cabinet.name) return "ยังไม่มีใครเห็น เพราะตู้เหรียญยังไม่มีชื่อ";
  if (!cabinet.isPublic) return "ยังไม่มีใครเห็น เพราะตู้เหรียญเป็น private";
  if (!entry.isPublic) return "มีแต่คุณที่เห็นการแข่งนี้";
  if (entry.raceDate >= today && !entry.showBeforeRace) return `ตอนนี้มีแต่คุณที่เห็น คนอื่นจะเห็นหลังวันแข่ง (${shortDate(entry.raceDate)})`;
  const bib = entry.bib ? (entry.showBib ? " รวมเลข BIB" : " ไม่รวมเลข BIB") : "";
  return `นักวิ่งที่เข้าสู่ระบบเห็นงาน ระยะ ผลแข่ง และไฟล์ที่เป็น public${bib}`;
}

/** "อีก 12 วัน" for a race still ahead. */
export function daysLeftText(day: string, today?: string): string {
  const days = daysUntil(day, today);
  return days === 0 ? "วันนี้" : days === 1 ? "พรุ่งนี้" : `อีก ${days} วัน`;
}

export function nextRaceDays(next: NextRace, today: string): string {
  const { firstDate, lastDate } = next.event;
  const underWay = firstDate !== lastDate && coversDay(next.event, today);
  // The runner's own day may differ from the event's days, so an entered race says both.
  if (next.reason === "entered") {
    const left = daysLeftText(next.entry.raceDate, today);
    return underWay ? `กำลังจัดอยู่ · แข่ง${left}` : left;
  }
  return underWay ? "กำลังจัดอยู่" : daysLeftText(firstDate, today);
}

export const raceFailure = (cause: unknown, fallback = "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง") =>
  cause instanceof ApiError ? formatApiError(cause) : fallback;
