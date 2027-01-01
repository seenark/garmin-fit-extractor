// What the replay says, in Thai. Every gap names what it is measured against.
const pad = (value: number) => String(value).padStart(2, "0");

/** 75 is 1:15, 8865 is 2:27:45. */
export function clockText(value: number): string {
  const seconds = Math.round(value), hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60) % 60;
  return hours ? `${hours}:${pad(minutes)}:${pad(seconds % 60)}` : `${minutes}:${pad(seconds % 60)}`;
}
/** Seconds per kilometre of a speed in metres a second. */
export const paceText = (speed: number) => clockText(1000 / speed);
/** 47 is "47 วิ", 107 is "1:47 นาที". */
export const spanText = (seconds: number) => {
  const whole = Math.round(seconds);
  return whole < 60 ? `${whole} วิ` : whole < 3600 ? `${clockText(whole)} นาที` : `${clockText(whole)} ชม.`;
};
/** Thai needs no space between words; a Latin name keeps one on each side. */
const beside = (word: string, name: string) => (/^[A-Za-z]/.test(name) ? `${word} ${name}` : `${word}${name}`);

/** `lead`: seconds ahead of the rival, negative when behind. */
export function gapText(lead: number, rival: string): string {
  const whole = Math.round(lead);
  if (whole === 0) return beside("เท่า", rival);
  return `${beside(whole > 0 ? "นำหน้า" : "ตามหลัง", rival)} ${spanText(Math.abs(whole))}`;
}
export const overtakeText = (rival: string) => `${beside("แซง", rival)}${/^[A-Za-z]/.test(rival) ? " " : ""}แล้ว`;
export const widestText = (seconds: number) => `ตามหลังมากสุด ${spanText(seconds)}`;

const clock = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", hourCycle: "h23", ...options });
const hourMinute = clock({ hour: "2-digit", minute: "2-digit" }), hourMinuteSecond = clock({ hour: "2-digit", minute: "2-digit", second: "2-digit" });
export const timeOfDay = (unixSeconds: number) => hourMinute.format(unixSeconds * 1000);
export const clockFace = (unixSeconds: number) => hourMinuteSecond.format(unixSeconds * 1000);
