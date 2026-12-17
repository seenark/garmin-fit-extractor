// Fixed Thai copy of the Year Wrap cards: tables keyed by number range, no generated text.
import { THAI_MONTHS } from "./layout";

/** "2025-03-01" -> "1 มี.ค." */
export const thaiDate = (localDate: string) => `${Number(localDate.slice(8, 10))} ${THAI_MONTHS[Number(localDate.slice(5, 7)) - 1]}`;

/** Playful caption of the year's distance; each row holds for km below `below`. */
const CAPTIONS: readonly { below: number; text: string }[] = [
  { below: 300, text: "ดีเลย" },
  { below: 700, text: "เริ่มจริงจังแล้วนะ" },
  { below: 1200, text: "ขาแรงสุด ๆ" },
  { below: 2000, text: "ระดับตำนาน" },
  { below: Infinity, text: "บ้าไปแล้ว" },
];
export const distanceCaption = (km: number) => CAPTIONS.find((row) => km < row.below)!.text;

/** Trips a runner can "run", shortest first. */
const TRIPS: readonly { name: string; km: number }[] = [
  { name: "กรุงเทพ–พัทยา", km: 147 },
  { name: "กรุงเทพ–เชียงใหม่", km: 685 },
  { name: "ความยาวประเทศไทย", km: 1650 },
  { name: "กรุงเทพ–โตเกียว", km: 4600 },
  { name: "เส้นรอบวงโลก", km: 40075 },
];

/** The comparison line for the largest trip the distance reaches; null below the shortest trip. Laps round down so it never overstates. */
export function tripComparison(km: number): string | null {
  const trip = TRIPS.filter((t) => km >= t.km).at(-1);
  if (!trip) return null;
  const laps = Math.floor(km / trip.km * 10) / 10;
  return `เท่ากับวิ่ง${trip.name} ${laps.toFixed(1).replace(/\.0$/, "")} รอบ`;
}

/** Mood lines of the interlude card, none with a number. */
export const INTERLUDE_LINES: readonly string[] = [
  "ทุกก้าวคือเรื่องราวของเรา",
  "วันที่ไม่อยากวิ่ง ก็ยังออกไปวิ่ง",
  "เหนื่อยก็จริง แต่ใจฟูมาก",
  "ขอบคุณขาคู่นี้ที่พาไปไกล",
];
