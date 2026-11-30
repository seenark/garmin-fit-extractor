import { ApiError } from "./api";
import type { ApiErrorDetail } from "./api-types";

export type WorkoutKind = "Run" | "Strength" | "Rest";
export type Author = "User" | "AI";
export interface PlannedWorkout {
  id: string; date: string; kind: WorkoutKind; slot: string | null; title: string;
  targetDurationSeconds: number | null; targetDistanceMeters: number | null;
  intensity: string | null; notes: string | null; author: Author; completedManually: boolean;
  matchedRunActivityId: string | null; matchSource: "Auto" | "Manual" | "None";
  matchedActivity: { id: string; startTime: string | null; distanceMeters: number | null; durationSeconds: number | null } | null;
}
export interface TrainingPhase { id: string; name: string; startDate: string; endDate: string; notes: string | null; author: Author }
export interface PlanWeek {
  weekStart: string; plannedRuns: number; plannedDistanceMeters: number; plannedDurationSeconds: number;
  actualRuns: number; actualDistanceMeters: number; actualDurationSeconds: number;
}
export interface PlanRange { workouts: PlannedWorkout[]; phases: TrainingPhase[]; weeks: PlanWeek[] }
export type WorkoutInput = Omit<PlannedWorkout, "id" | "author" | "matchedRunActivityId" | "matchSource" | "matchedActivity">;
export type PhaseInput = Omit<TrainingPhase, "id" | "author">;

const BASE = "/api/v2/plan";
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { credentials: "same-origin", cache: "no-store", ...init });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: ApiErrorDetail } | null;
    throw new ApiError(response.status, body?.error ?? { code: "REQUEST_FAILED", message: "The request could not be completed." });
  }
  return response.status === 204 ? (undefined as T) : response.json() as Promise<T>;
}
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const getPlan = (from: string, to: string) => request<PlanRange>(`${BASE}?from=${from}&to=${to}`);
export const saveWorkout = (input: WorkoutInput, id?: string) =>
  request<PlannedWorkout>(id ? `${BASE}/workouts/${id}` : `${BASE}/workouts`, json(id ? "PUT" : "POST", input));
export const setWorkoutMatch = (id: string, activityId: string | null) =>
  request<PlannedWorkout>(`${BASE}/workouts/${id}/match`, json("PUT", { activityId }));
export const deleteWorkout = (id: string) => request<void>(`${BASE}/workouts/${id}`, { method: "DELETE" });
export const savePhase = (input: PhaseInput, id?: string) =>
  request<TrainingPhase>(id ? `${BASE}/phases/${id}` : `${BASE}/phases`, json(id ? "PUT" : "POST", input));
export const deletePhase = (id: string) => request<void>(`${BASE}/phases/${id}`, { method: "DELETE" });
