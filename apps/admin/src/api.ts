export type UserStatus = "Pending" | "Approved" | "Rejected" | "Suspended";
export const STATUSES: UserStatus[] = ["Pending", "Approved", "Rejected", "Suspended"];

/** Exactly the fields the admin API exposes. */
export interface AdminUser {
  id: string;
  email: string;
  displayName: string | null;
  status: UserStatus;
  createdAt: string;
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
    headers: init?.body ? { "content-type": "application/json" } : undefined,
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
export const auditLabel: Record<string, string> = { ...statusLabel, Deleted: "ลบ account แล้ว" };
