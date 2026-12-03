import { formatDate } from "./formatters";
import { sharedGet } from "./prefetch";
import { responseOrError } from "./runs-api";

export type LtWindowMethod = "manual-lap-20" | "manual-lap-30-last-20" | "user-start";
export type LtStatus = "ok" | "ok-with-warnings" | "needs-confirmation" | "unusable";
/** Reason codes from the API; `ltCheckCopy` maps each to Thai text. */
export type LtCheck =
  | "no-window" | "no-heart-rate" | "no-pace" | "heart-rate-gaps" | "pace-slows-down" | "pace-varies"
  | { "pause-in-window": { offsetSeconds: number; lengthSeconds: number } };

export interface LtWindow { method: LtWindowMethod; startSeconds: number; endSeconds: number }
export interface LtPreview {
  window: LtWindow | null;
  lthrBpm: number | null;
  ltPaceSecondsPerKm: number | null;
  movingSeconds: number;
  checks: LtCheck[];
  status: LtStatus;
}
export interface LtPreviewResult { activityId: string; testedAt: string; preview: LtPreview }
export interface LtTest {
  id: string;
  activityId: string;
  testedAt: string;
  window: LtWindow;
  lthrBpm: number | null;
  ltPaceSecondsPerKm: number | null;
  movingSeconds: number;
  status: LtStatus;
  checks: LtCheck[];
  note: string | null;
  confirmed: boolean;
}

export type LtSource = "latest-test" | "average-of-two" | "manual" | "ai";

/** The Field-test Threshold in use, with where it came from. */
export interface LtCurrentValue {
  source: LtSource;
  lthrBpm: number | null;
  ltPaceSecondsPerKm: number | null;
  /** Run date for latest-test and average-of-two; null for typed or AI-set values. */
  testedAt: string | null;
  /** When a recorded choice was made; null for latest-test. */
  updatedAt: string | null;
  reason: string | null;
  /** The test's note (e.g. a result that needed confirmation); null when none. */
  note: string | null;
  activityIds: string[];
}
export interface LtCurrentState { current: LtCurrentValue | null; average: LtCurrentValue | null }
export type LtChoice = { source: "latest" | "average" } | { source: "manual"; lthrBpm?: number; ltPaceSecondsPerKm?: number; reason?: string };

const BASE = "/api/v2/lt";
async function call<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const init: RequestInit = { method, credentials: "same-origin", cache: "no-store" };
  if (body !== undefined) Object.assign(init, { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return (await responseOrError(await sharedGet(`${BASE}${path}`, init))).json() as Promise<T>;
}
/** `windowStartMinute`: the runner-chosen start of the 20 minutes, when the laps do not show it. */
export const previewLtTest = (activityId: string, windowStartMinute?: number) => call<LtPreviewResult>("/preview", "POST", { activityId, windowStartMinute });
export const saveLtTest = (activityId: string, confirm = false, windowStartMinute?: number) => call<{ test: LtTest }>("/tests", "POST", { activityId, confirm, windowStartMinute });
export const listLtTests = () => call<{ items: LtTest[] }>("/tests");
export const getLtCurrent = () => call<LtCurrentState>("/current");
export const chooseLtCurrent = (choice: LtChoice) => call<LtCurrentState>("/current", "PUT", choice);
export async function deleteLtTest(activityId: string): Promise<void> {
  await responseOrError(await fetch(`${BASE}/tests/${activityId}`, { method: "DELETE", credentials: "same-origin", cache: "no-store" }));
}

/** m:ss for a pace or an offset in seconds. */
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;

/** Where the current value came from; the one label used on the LT page and the dashboard. */
export function ltSourceLabel(current: LtCurrentValue): string {
  switch (current.source) {
    case "latest-test": return `คำนวณจาก run วันที่ ${formatDate(current.testedAt)}`;
    case "average-of-two": return `เฉลี่ยจาก 2 เทสต์ (ล่าสุด run วันที่ ${formatDate(current.testedAt)})`;
    case "manual": return `กรอกเอง เมื่อ ${formatDate(current.updatedAt)}`;
    case "ai": return `ตั้งค่าโดย AI เมื่อ ${formatDate(current.updatedAt)}`;
  }
}

export function ltCheckCopy(check: LtCheck): string {
  if (typeof check === "object") {
    const { offsetSeconds, lengthSeconds } = check["pause-in-window"];
    return `ช่วงเทสต์มีการหยุดพักที่นาที ${clock(offsetSeconds)} ของเทสต์ นาน ${Math.round(lengthSeconds)} วินาที ระบบตัดช่วงนี้ออกจากค่าเฉลี่ยแล้ว ครั้งหน้าลองเลือกเส้นทางที่ไม่ต้องรอไฟแดง`;
  }
  return {
    "no-window": "หาช่วง 20 นาทีของเทสต์ไม่เจอ ครั้งหน้าลองกด Lap เองเมื่อเริ่มและจบช่วง 20 นาที (Auto Lap ไม่นับ) หรือบอกนาทีที่เริ่มเทสต์ด้านล่างได้เลย",
    "no-heart-rate": "ช่วงนี้ไม่มีข้อมูลหัวใจ จึงได้เฉพาะเพซ ครั้งหน้าลองสวมนาฬิกาให้กระชับ หรือใช้สายรัดหน้าอก",
    "no-pace": "ช่วงนี้ไม่มีข้อมูลเพซ จึงได้เฉพาะ LTHR ครั้งหน้าลองเปิด GPS และรอให้จับสัญญาณได้ก่อนเริ่มวิ่ง",
    "heart-rate-gaps": "ข้อมูลหัวใจหายไปเกิน 10% ของช่วงเทสต์ ค่า LTHR จึงอาจไม่แม่นยำ ครั้งหน้าลองสวมนาฬิกาหรือสายรัดหน้าอกให้กระชับก่อนเริ่มวิ่ง",
    "pace-slows-down": "10 นาทีหลังช้ากว่า 10 นาทีแรกเกิน 5% แปลว่าออกตัวเร็วเกินไป LTHR และเพซ LT อาจอ่านต่ำกว่าความจริง ครั้งหน้าลองเทสต์ใหม่โดยออกตัวให้เบาลง แล้วคุมจังหวะให้คงที่ตลอด 20 นาที",
    "pace-varies": "เพซแกว่งค่อนข้างมาก ค่ายังใช้ได้ ครั้งหน้าลองเลือกเส้นทางเรียบ ๆ และคุมจังหวะให้สม่ำเสมอ",
  }[check];
}

export const ltWindowCopy: Record<LtWindowMethod, string> = {
  "manual-lap-20": "ระหว่าง Lap ที่กดเองครั้งที่ 2 และ 3",
  "manual-lap-30-last-20": "20 นาทีสุดท้ายของ Lap ที่กดเองยาวราว 30 นาที",
  "user-start": "ตามนาทีเริ่มที่คุณระบุเอง",
};
