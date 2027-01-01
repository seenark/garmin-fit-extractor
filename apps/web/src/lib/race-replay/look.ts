/** What the runner wears in the Race Replay. No three import: the wardrobe and storage must not load the 3D engine. */
export const STYLES = ["man", "woman", "cartoon"] as const;
export const HEADS = ["short", "tied", "cap"] as const;

export interface RunnerLook {
  style: (typeof STYLES)[number];
  /** Cartoon only; the two lifelike runners keep their own hair. */
  head: (typeof HEADS)[number];
  skin: string;
  shirt: string;
  shorts: string;
  shoes: string;
}

export interface Swatch { hex: string; name: string }

const swatches = (list: [string, string][]): Swatch[] => list.map(([hex, name]) => ({ hex, name }));

/** Light to deep. */
export const SKIN_SWATCHES = swatches([
  ["#f9dcc4", "ผิวขาวอมชมพู"], ["#f0bd94", "ผิวขาว"], ["#e8ae82", "ผิวขาวเหลือง"], ["#dba379", "ผิวสองสี"], ["#c98e63", "ผิวน้ำผึ้ง"],
  ["#b97b50", "ผิวแทน"], ["#a4693f", "ผิวคาราเมล"], ["#8d5a3b", "ผิวเข้ม"], ["#6f432b", "ผิวโกโก้"], ["#50301f", "ผิวเข้มจัด"],
]);

/** One ramp for shirt, shorts and shoes: warm to cool, then light to dark neutrals. */
export const CLOTHES_SWATCHES = swatches([
  ["#c81e2c", "แดง"], ["#7a2e3a", "แดงเลือดหมู"], ["#e8481c", "ส้ม"], ["#ff8a3d", "ส้มอ่อน"], ["#f5a623", "ส้มทอง"], ["#fad63c", "เหลือง"],
  ["#b7d53a", "เขียวมะนาว"], ["#3aa66b", "เขียว"], ["#274b3d", "เขียวเข้ม"], ["#1f8f8a", "เขียวหัวเป็ด"], ["#39c0c8", "ฟ้าน้ำทะเล"], ["#8fc7f0", "ฟ้าอ่อน"],
  ["#2f7de1", "ฟ้า"], ["#2a4fb0", "น้ำเงิน"], ["#1e2134", "กรมท่า"], ["#6d4ac4", "ม่วง"], ["#b79ce8", "ม่วงอ่อน"], ["#d6338a", "บานเย็น"],
  ["#ff6fa3", "ชมพู"], ["#ffc2d4", "ชมพูอ่อน"], ["#f4f1ea", "ขาว"], ["#a9a8a4", "เทาอ่อน"], ["#3c4048", "เทาเข้ม"], ["#17171a", "ดำ"],
]);

export const DEFAULT_LOOK: RunnerLook = { style: "man", head: "short", skin: "#dba379", shirt: "#e8481c", shorts: "#1e2134", shoes: "#fad63c" };

export const LOOK_KEY = "runner-garage.runner-look.v1";

const oneOf = <T extends string>(choices: readonly T[], value: unknown, fallback: T): T => choices.find((choice) => choice === value) ?? fallback;
const colour = (value: unknown, fallback: string): string => (typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback);

/** The saved look, field by field validated. */
export function loadLook(): RunnerLook {
  try {
    const stored = JSON.parse(localStorage.getItem(LOOK_KEY) ?? "{}") as Partial<Record<keyof RunnerLook, unknown>> | null;
    return {
      style: oneOf(STYLES, stored?.style, DEFAULT_LOOK.style),
      head: oneOf(HEADS, stored?.head, DEFAULT_LOOK.head),
      skin: colour(stored?.skin, DEFAULT_LOOK.skin),
      shirt: colour(stored?.shirt, DEFAULT_LOOK.shirt),
      shorts: colour(stored?.shorts, DEFAULT_LOOK.shorts),
      shoes: colour(stored?.shoes, DEFAULT_LOOK.shoes),
    };
  } catch {
    return { ...DEFAULT_LOOK };
  }
}

export function saveLook(look: RunnerLook): void {
  try {
    localStorage.setItem(LOOK_KEY, JSON.stringify(look));
  } catch {
    // Storage full or blocked (private mode): the look lasts for this visit only.
  }
}
