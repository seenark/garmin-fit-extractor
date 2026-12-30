import type { RaceChange, RaceEvent, RaceEventInput, RaceEventReview, RaceImage, RaceProposalReview } from "../../web/src/lib/races/types";

export type UserStatus = "Pending" | "Approved" | "Rejected" | "Suspended";
export const STATUSES: UserStatus[] = ["Pending", "Approved", "Rejected", "Suspended"];

/** Exactly the fields the admin API exposes. */
export interface AdminUser {
  id: string;
  email: string;
  displayName: string | null;
  status: UserStatus;
  createdAt: string;
  raceEditor: boolean;
}

export class AdminApiError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/admin${path}`, {
    credentials: "same-origin",
    ...init,
    // A FormData body sets its own multipart content type.
    headers: typeof init?.body === "string" ? { "content-type": "application/json" } : undefined,
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
    throw new AdminApiError(response.status, body?.error?.code ?? "REQUEST_FAILED");
  }
  return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
}

export const adminMe = () => call<{ username: string }>("/me");
export const adminLogin = (username: string, password: string) =>
  call<void>("/login", { method: "POST", body: JSON.stringify({ username, password }) });
export const adminLogout = () => call<void>("/logout", { method: "POST" });
export const listUsers = (status?: UserStatus) =>
  call<{ users: AdminUser[] }>(`/users${status ? `?status=${status}` : ""}`).then((r) => r.users);
export const decideUser = (id: string, decision: "approve" | "reject") =>
  call<AdminUser>(`/users/${encodeURIComponent(id)}/${decision}`, { method: "POST" });

export const lifecycle = (id: string, action: "suspend" | "reactivate") =>
  call<AdminUser>(`/users/${encodeURIComponent(id)}/${action}`, { method: "POST" });
export const deleteUser = (id: string, confirmEmail: string) =>
  call<void>(`/users/${encodeURIComponent(id)}`, { method: "DELETE", body: JSON.stringify({ confirmEmail }) });
export const setRaceEditor = (id: string, raceEditor: boolean) =>
  call<AdminUser>(`/races/users/${encodeURIComponent(id)}/race-editor`, { method: "PUT", body: JSON.stringify({ raceEditor }) });

const eventPath = (id: string) => `/races/events/${encodeURIComponent(id)}`;
const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });
export const listProposals = () => call<{ proposals: RaceProposalReview[] }>("/races/proposals").then((r) => r.proposals);
export const decideProposal = (id: string, decision: "approve" | "reject") =>
  call<void>(`/races/proposals/${encodeURIComponent(id)}`, json("POST", { decision }));
export const searchEvents = (q: string, hidden: boolean) => {
  const query = new URLSearchParams({ q, ...(hidden ? { hidden: "1" } : {}) });
  return call<{ events: (RaceEvent & { hidden: boolean })[] }>(`/races/events?${query}`).then((r) => r.events);
};
export const reviewEvent = (id: string) => call<RaceEventReview>(eventPath(id));
export const addEvent = (input: RaceEventInput) => call<RaceEvent>("/races/events", json("POST", input));
export const changeEvent = (id: string, version: number, changes: Partial<RaceEventInput>) =>
  call<RaceChange>(eventPath(id), json("PATCH", { version, ...changes }));
export const deleteEvent = (id: string) => call<RaceChange>(eventPath(id), { method: "DELETE" });
export const hideEvent = (id: string, hidden: boolean) => call<void>(`${eventPath(id)}/hidden`, json("POST", { hidden }));
export const mergeEvent = (id: string, into: string) =>
  call<{ event: RaceEvent; conflicts: number }>(`${eventPath(id)}/merge`, json("POST", { into }));
export const restoreEvent = (id: string, historyId: string) =>
  call<{ event: RaceEvent }>(`${eventPath(id)}/restore`, json("POST", { historyId }));
export function uploadImage(file: File) {
  const body = new FormData();
  body.append("file", file);
  return call<RaceImage>("/races/images", { method: "POST", body });
}
export const imageUrl = (id: string) => `/api/admin/races/images/${encodeURIComponent(id)}`;

export interface AuditEntry {
  id: string;
  adminUsername: string;
  userId: string;
  userEmail: string;
  fromStatus: string;
  toStatus: string;
  createdAt: string;
}
export const listAudit = (before?: string) =>
  call<{ entries: AuditEntry[]; nextBefore?: string | null }>(`/audit?limit=50${before ? `&before=${encodeURIComponent(before)}` : ""}`);

const messages: Record<string, string> = {
  ADMIN_INVALID_CREDENTIALS: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง",
  ADMIN_LOCKED: "ลองผิดหลายครั้งเกินไป รอ 15 นาทีแล้วลองใหม่",
  ADMIN_NOT_CONFIGURED: "เซิร์ฟเวอร์ยังไม่ได้ตั้งค่า admin (ADMIN_USERNAME และ ADMIN_PASSWORD_HASH)",
  ADMIN_AUTH_REQUIRED: "เซสชันหมดอายุ เข้าสู่ระบบอีกครั้ง",
  USER_NOT_PENDING: "ผู้ใช้คนนี้ไม่ได้อยู่ในสถานะรออนุมัติแล้ว รีเฟรชรายการ",
  USER_NOT_APPROVED: "ผู้ใช้คนนี้ไม่ได้อยู่ในสถานะอนุมัติแล้ว รีเฟรชรายการ",
  USER_NOT_SUSPENDED: "ผู้ใช้คนนี้ไม่ได้อยู่ในสถานะระงับแล้ว รีเฟรชรายการ",
  CONFIRM_EMAIL_MISMATCH: "อีเมลที่พิมพ์ไม่ตรงกับอีเมลของผู้ใช้",
  USER_NOT_FOUND: "ไม่พบผู้ใช้คนนี้",
  NOT_FOUND: "ไม่พบรายการนี้แล้ว อาจถูกลบหรือรวมกับงานอื่น รีเฟรชรายการ",
  INVALID_RACE_EVENT: "ข้อมูลงานวิ่งไม่ถูกต้อง ตรวจแล้วลองใหม่อีกครั้ง",
  INVALID_RACE_EVENT_NAME: "ใส่ชื่องาน 1–100 ตัวอักษรแล้วลองใหม่",
  INVALID_RACE_EVENT_DATES: "วันที่ของงานไม่ถูกต้อง วันสุดท้ายต้องไม่ก่อนวันแรก และงานยาวได้ไม่เกิน 14 วัน",
  INVALID_RACE_EVENT_PLACE: "สถานที่ไม่ถูกต้อง เลือกจังหวัด หรือใส่ประเทศกับเมือง แล้วตรวจชื่อสถานที่และพิกัด",
  INVALID_RACE_DISTANCES: "ระยะแข่งไม่ถูกต้อง ต้องมี 1–10 ระยะ ระยะละ 0.5–500 กม. และวันปล่อยตัวอยู่ในช่วงวันของงาน",
  INVALID_RACE_LINK: "ลิงก์งานต้องขึ้นต้นด้วย http:// หรือ https:// และยาวไม่เกิน 500 ตัวอักษร",
  RACE_EVENT_CHANGED: "มีคนแก้งานนี้ไปก่อนแล้ว ปิดแล้วเปิดแก้ใหม่อีกครั้ง",
  RACE_RESTORE_CONFLICT: "ย้อนกลับเวอร์ชันนี้ไม่ได้ เพราะระยะที่มีคนลงแข่งจะเกิน 10 ระยะหรืออยู่นอกวันแข่ง",
  RACE_NOT_YET: "งานนี้ยังไม่ถึงวันแข่ง บันทึกผลได้ตั้งแต่วันแข่งเป็นต้นไป",
  RACE_EVENT_IN_USE: "มีคนลงแข่งงานนี้แล้ว จึงลบไม่ได้ ใช้การซ่อนหรือรวมงานแทน",
  RACE_DISTANCE_IN_USE: "มีคนลงแข่งระยะที่จะเอาออกแล้ว จึงเอาออกไม่ได้",
  RACE_HISTORY_NOT_FOUND: "ไม่พบเวอร์ชันนี้ในประวัติของงาน รีเฟรชแล้วลองใหม่",
  RACE_MERGE_DISTANCES: "รวมแล้วจะมีเกิน 10 ระยะ แก้ระยะของงานให้ตรงกันก่อนแล้วลองใหม่",
  RACE_MERGE_SAME: "รวมงานเข้ากับตัวเองไม่ได้ เลือกงานอื่น",
  RACE_PROPOSAL_DECIDED: "ข้อเสนอนี้ถูกตัดสินไปแล้ว รีเฟรชรายการ",
  RACE_PROPOSAL_NOT_FOUND: "ไม่พบข้อเสนอนี้แล้ว งานอาจถูกลบไปแล้ว รีเฟรชรายการ",
  RACE_FILES_NOT_CONFIGURED: "เซิร์ฟเวอร์ยังไม่ได้ตั้งค่าที่เก็บไฟล์ จึงอัปโหลดภาพปกไม่ได้",
  RACE_FILE_TOO_LARGE: "ไฟล์ใหญ่เกิน 20 MB",
  RACE_FILE_TYPE: "ภาพปกต้องเป็นไฟล์รูปภาพ JPEG, PNG หรือ WebP",
  RACE_STORAGE_FULL: "พื้นที่เก็บไฟล์ของระบบเต็ม",
  RACE_UPLOAD_BUSY: "ระบบกำลังรับไฟล์จำนวนมาก รอสักครู่แล้วลองใหม่",
  RACE_UPLOAD_TIMEOUT: "การส่งไฟล์หยุดกลางทางหรือช้าเกินไป ตรวจอินเทอร์เน็ตแล้วลองใหม่",
  RACE_IMAGE_LIMIT: "อัปโหลดภาพปกหรือรูปประจำตู้มากเกินกำหนดแล้ว ลองใหม่พรุ่งนี้หรือใช้ภาพเดิม",
};

export function thaiError(error: unknown): string {
  return (
    (error instanceof AdminApiError && messages[error.code]) ||
    "ระบบไม่สามารถดำเนินการตามคำขอได้ ลองใหม่อีกครั้ง"
  );
}

export const statusLabel: Record<UserStatus, string> = {
  Pending: "รออนุมัติ",
  Approved: "อนุมัติแล้ว",
  Rejected: "ปฏิเสธ",
  Suspended: "ระงับ",
};
export const auditLabel: Record<string, string> = {
  ...statusLabel,
  Deleted: "ลบ account แล้ว",
  "RaceEditor:off": "ไม่ได้ดูแลงานวิ่ง",
  "RaceEditor:on": "ผู้ดูแลงานวิ่ง",
};
