export type UserStatus = "Pending" | "Approved" | "Rejected" | "Suspended";
export interface UserProfile { id: string; email: string; displayName: string | null; status: UserStatus; privacyVersion: string | null; privacyConsentRequired: boolean; /** Looks after the Race Event library. */ raceEditor: boolean; }
export interface CurrentUserResponse { user: UserProfile | null; }

export interface Metric { value: number | null; unit: string; }
export interface ApiErrorDetail { code: string; message: string; fileName?: string; }
