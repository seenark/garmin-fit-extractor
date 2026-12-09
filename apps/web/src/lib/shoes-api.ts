import { sharedGet } from "./prefetch";
import { responseOrError } from "./runs-api";

export interface Shoe {
  id: string; displayName: string; brand: string; model: string; nickname: string | null; size: string | null;
  startingDistanceMeters: number; retired: boolean; totalDistanceMeters: number; activityCount: number; lastUsedDate: string | null;
}
export interface ShoeInput { brand: string; model: string; nickname: string | null; size: string | null; startingDistanceMeters: number }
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
