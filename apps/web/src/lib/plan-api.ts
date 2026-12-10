import { sharedGet } from "./prefetch";
import { responseOrError } from "./runs-api";

export type WorkoutKind = "Run" | "Strength" | "Rest";
export type Author = "User" | "AI";
export const AUTHOR_LABEL: Record<Author, string> = { User: "ผู้ใช้", AI: "AI" };
export interface PlannedWorkout {
  id: string; date: string; kind: WorkoutKind; slot: string | null; title: string; purpose: string | null; runTypeId: string | null; runTypeName: string | null; /** Colour key of the Run Type; tints the kind emblem. */ runTypeColor?: string | null;
  targetDurationSeconds: number | null; targetDistanceMeters: number | null;
  intensity: string | null; notes: string | null; author: Author; completedManually: boolean;
  matchedRunActivityId: string | null; matchSource: "Auto" | "Manual" | "None";
  matchedActivity: { id: string; startTime: string | null; distanceMeters: number | null; timerTimeSeconds: number | null } | null;
}
export interface TrainingPhase { id: string; name: string; startDate: string; endDate: string; notes: string | null; author: Author }
export interface PlanWeek {
  weekStart: string; plannedRuns: number; plannedDistanceMeters: number; plannedDurationSeconds: number;
  actualRuns: number; actualDistanceMeters: number; actualTimerTimeSeconds: number;
}
/** A live Run Activity on its local date; matchedWorkoutId is null for an unmatched run. */
export interface PlanRun { id: string; localDate: string; startTime: string | null; distanceMeters: number | null; timerTimeSeconds: number | null; matchedWorkoutId: string | null }
/** The runner's current HR zone edges (same source choice as the run pages); boundariesBpm is null when no source has edges. */
export interface PlanHrZones { source: "device" | "user" | "lthr" | "unknown"; boundariesBpm: number[] | null }
export interface PlanRange { workouts: PlannedWorkout[]; phases: TrainingPhase[]; weeks: PlanWeek[]; runs: PlanRun[]; hrZones: PlanHrZones }
export type WorkoutInput = Omit<PlannedWorkout, "id" | "author" | "matchedRunActivityId" | "matchSource" | "matchedActivity" | "runTypeName">;
export type PhaseInput = Omit<TrainingPhase, "id" | "author">;

const BASE = "/api/v2/plan";
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await responseOrError(await sharedGet(path, { credentials: "same-origin", cache: "no-store", ...init }));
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

export interface RunType { id: string; name: string; position: number; pattern: string; color: string }
/** Fields left out keep their stored value; a new Run Type without a style gets the first pair no other type uses. */
export type RunTypeStyleInput = { pattern?: string; color?: string };
export const listRunTypes = () => request<{ items: RunType[] }>("/api/v2/run-types").then(r => r.items);
export const createRunType = (name: string, style: RunTypeStyleInput = {}) => request<RunType>("/api/v2/run-types", json("POST", { name, ...style }));
export const updateRunType = (id: string, changes: { name?: string } & RunTypeStyleInput) => request<RunType>(`/api/v2/run-types/${id}`, json("PUT", changes));
export const deleteRunType = (id: string) => request<void>(`/api/v2/run-types/${id}`, { method: "DELETE" });
