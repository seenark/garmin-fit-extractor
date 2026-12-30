// Race Event dates: plain YYYY-MM-DD strings, shown in Thai with the Buddhist year.
const MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

export const dayOfMonth = (day: string) => Number(day.slice(8));
export const shortMonth = (day: string) => MONTHS[Number(day.slice(5, 7)) - 1]!;
const year = (day: string) => Number(day.slice(0, 4)) + 543;

/** "12 ม.ค. 2570" */
export const shortDate = (day: string) => `${dayOfMonth(day)} ${shortMonth(day)} ${year(day)}`;

/** One day, or a range that says each month and year only once: "12–13 ม.ค. 2570", "30 ธ.ค. 2569 – 2 ม.ค. 2570". */
export function dateRange(first: string, last: string): string {
  if (first === last) return shortDate(first);
  if (first.slice(0, 7) === last.slice(0, 7)) return `${dayOfMonth(first)}–${shortDate(last)}`;
  if (first.slice(0, 4) === last.slice(0, 4)) return `${dayOfMonth(first)} ${shortMonth(first)} – ${shortDate(last)}`;
  return `${shortDate(first)} – ${shortDate(last)}`;
}

/** Whether an event runs on this day. */
export const coversDay = (event: { firstDate: string; lastDate: string }, day: string) => event.firstDate <= day && day <= event.lastDate;

const bangkokDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" });
/** Today where the races are: the server counts race days in Bangkok. */
export const raceToday = (now = new Date()) => bangkokDay.format(now);
/** Whole days from today until `day`; negative once it has passed. */
export const daysUntil = (day: string, today = raceToday()) => Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000);
