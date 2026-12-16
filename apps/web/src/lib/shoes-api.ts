import { sharedGet } from "./prefetch";
import { responseOrError } from "./runs-api";

export interface Shoe {
  id: string; displayName: string; brand: string; model: string; nickname: string | null; size: string | null;
  startingDistanceMeters: number; retired: boolean; /** RFC 3339 UTC timestamp of when the shoe was retired; null while active. */ retiredAt: string | null; totalDistanceMeters: number; activityCount: number; lastUsedDate: string | null;
  photoUrl: string | null;
}
export interface ShoeInput { brand: string; model: string; nickname: string | null; size: string | null; startingDistanceMeters: number; retired?: boolean }
/** distanceMeters null = the whole activity, following its current distance. */
export interface ShoeUsage { shoeId: string; displayName: string; distanceMeters: number | null; source: "Auto" | "Manual" }

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  return (await responseOrError(await sharedGet(path, { credentials: "same-origin", cache: "no-store", ...init }))).json() as Promise<T>;
}
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const listShoes = () => request<{ shoes: Shoe[] }>("/api/v2/shoes").then(r => r.shoes);
export const saveShoe = (input: ShoeInput, id?: string) =>
  request<Shoe>(id ? `/api/v2/shoes/${id}` : "/api/v2/shoes", json(id ? "PUT" : "POST", input));
/** Replace-all: the posted list becomes the activity's usages, stored as Manual. */
export const setRunShoes = (activityId: string, usages: { shoeId: string; distanceMeters?: number | null }[]) =>
  request<{ shoeUsages: ShoeUsage[] }>(`/api/v2/runs/${activityId}/shoes`, json("PUT", { usages }));
const photoRequest = async (id: string, init: RequestInit) => { await responseOrError(await fetch(`/api/v2/shoes/${id}/photo`, { ...init, credentials: "same-origin" })); };
export const putShoePhoto = (id: string, photo: Blob) => photoRequest(id, { method: "PUT", headers: { "Content-Type": photo.type }, body: photo });
export const deleteShoePhoto = (id: string) => photoRequest(id, { method: "DELETE" });
/** What RunIcon draws; the API adds these to every list that shows a run. */
export interface RunIconFields { runType?: string | null; runTypeId?: string | null; runTypePattern?: string | null; runTypeColor?: string | null; iconRoute?: [number, number][] | null }
export interface ShoeActivity extends RunIconFields {
  id: string; startTime: string; localDate: string | null; distanceMeters: number | null;
  summary: { distanceMeters: number | null; averagePaceSecondsPerKm: number | null; averageHeartRateBpm: number | null };
}
/** usageCount = the Shoe Usages deleting this shoe removes. */
export interface ShoeDetail extends Shoe { usageCount: number; activities: ShoeActivity[] }
export const getShoe = (id: string) => request<ShoeDetail>(`/api/v2/shoes/${id}`);
export const deleteShoe = (id: string) => request<{ removedUsages: number }>(`/api/v2/shoes/${id}`, { method: "DELETE" });
export interface UnassignedPage { items: (RunIconFields & { id: string; startTime: string | null; summary: { distanceMeters: number | null }; shoeUsages: ShoeUsage[] })[]; total: number; limit: number; offset: number }
/** Activities with no Shoe Usage at all, newest first. */
export const listUnassigned = (offset: number, limit = 20) =>
  request<UnassignedPage>(`/api/v2/shoes/unassigned?limit=${limit}&offset=${offset}`);
/** Default Shoe per Run Type id; general = no Run Type. */
export interface ShoeDefaults { general: string | null; runTypes: Record<string, string> }
export const getShoeDefaults = () => request<ShoeDefaults>("/api/v2/shoe-defaults");
/** runTypeId null = general; shoeId null clears. */
export const setShoeDefault = (runTypeId: string | null, shoeId: string | null) =>
  request<{ runTypeId: string | null; shoeId: string | null }>("/api/v2/shoe-defaults", json("PUT", { runTypeId, shoeId }));
