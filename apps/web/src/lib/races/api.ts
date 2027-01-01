import { dropSpeculation, sharedGet } from "../prefetch";
import { responseOrError } from "../runs-api";
import type {
  CabinetPage, CalendarRaceEvent, MyCabinet, MyRaces, NextRace, RaceChange, RaceDistanceGroup, RaceEntry, RaceEntryFields, RaceEvent, RaceEventInput,
  RaceEventList, RaceEventPage, RaceEventReview, RaceFile, RaceFileCategory, RaceImage, RaceProposalReview, RunRace, SeenCabinet, SeenEntry,
} from "./types";

const BASE = "/api/v2";
const id = encodeURIComponent;
const get = async <T>(path: string): Promise<T> =>
  (await responseOrError(await sharedGet(`${BASE}${path}`, { credentials: "same-origin", cache: "no-store" }))).json() as Promise<T>;
let writes = 0;
export const raceWrites = () => writes;
async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  try {
    const response = await responseOrError(await fetch(`${BASE}${path}`, {
      method, credentials: "same-origin",
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    }));
    return (response.status === 204 ? undefined : await response.json()) as T;
  } finally {
    writes += 1;
    dropSpeculation();
  }
}
const query = (values: Record<string, string | number | null | undefined>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== null && value !== undefined && value !== "") search.set(key, String(value));
  return search.size ? `?${search}` : "";
};

export const listRaceEvents = (from: string, to: string) => get<{ events: CalendarRaceEvent[] }>(`/race-events${query({ from, to })}`).then((r) => r.events);
/** `provinces` holds ISO 3166-2 codes and "abroad". */
export interface RaceListQuery { q: string; provinces: readonly string[]; groups: readonly RaceDistanceGroup[]; when?: "past" }
export const listRaces = ({ q, provinces, groups, when }: RaceListQuery, cursor?: string | null) =>
  get<RaceEventList>(`/race-events/list${query({ q: q.trim(), provinces: provinces.join(","), groups: groups.join(","), when, cursor })}`);
export const getNextRace = () => get<{ next: NextRace | null }>("/race-events/next").then((r) => r.next);
export const searchRaceEvents = (q: string, around?: string | null) => get<{ events: RaceEvent[] }>(`/race-events/search${query({ q, around })}`).then((r) => r.events);
export const similarRaceEvents = (input: RaceEventInput) => send<{ events: RaceEvent[] }>("POST", "/race-events/similar", input).then((r) => r.events);
export const addRaceEvent = (input: RaceEventInput) => send<RaceEvent>("POST", "/race-events", input);
export const getRaceEvent = (event: string) => get<RaceEventPage>(`/race-events/${id(event)}`);
/** Sends only the changed fields. */
export const changeRaceEvent = (event: string, version: number, changes: Partial<RaceEventInput>) => send<RaceChange>("PATCH", `/race-events/${id(event)}`, { version, ...changes });
export const deleteRaceEvent = (event: string) => send<RaceChange>("DELETE", `/race-events/${id(event)}`);

export const getRunRace = (run: string) => get<RunRace>(`/runs/${id(run)}/race`);
/** `replace`: the runner agreed that this run takes the place of the one already on their entry. */
export const confirmRunRace = (run: string, eventId: string, distanceId: string | null, replace = false) => send<RunRace>("PUT", `/runs/${id(run)}/race`, { eventId, distanceId, ...(replace ? { replace } : {}) });
/** Says the run is not this event: undoes the runner's link, or turns down the app's choice. */
export const rejectRunRace = (run: string) => send<RunRace>("DELETE", `/runs/${id(run)}/race`);

export const getMyRaces = () => get<MyRaces>("/race-entries");
export const addRaceEntry = (eventId: string, fields: Partial<RaceEntryFields>) => send<RaceEntry>("POST", "/race-entries", { eventId, ...fields });
export const saveRaceEntry = (entry: string, fields: Partial<RaceEntryFields>) => send<RaceEntry>("PATCH", `/race-entries/${id(entry)}`, fields);
export const deleteRaceEntry = (entry: string) => send<void>("DELETE", `/race-entries/${id(entry)}`);

// Files. Uploads that report progress live in ./files.
export const saveRaceFile = (file: string, fields: { category?: RaceFileCategory; isPublic?: boolean; name?: string }) => send<RaceFile>("PATCH", `/race-files/${id(file)}`, fields);
export const deleteRaceFile = (file: string) => send<void>("DELETE", `/race-files/${id(file)}`);
export async function uploadRaceImage(image: Blob): Promise<RaceImage> {
  const form = new FormData();
  form.append("file", image);
  return (await responseOrError(await fetch(`${BASE}/race-images`, { method: "POST", credentials: "same-origin", body: form }))).json() as Promise<RaceImage>;
}

export const saveMyCabinet = (fields: { name?: string; isPublic?: boolean; pictureId?: string | null }) => send<MyCabinet>("PATCH", "/race-cabinet", fields);
export const listCabinets = (q: string, cursor?: string | null) => get<CabinetPage>(`/race-cabinets${query({ q, cursor })}`);
export const getCabinet = (cabinet: string) => get<SeenCabinet>(`/race-cabinets/${id(cabinet)}`);
export const getSeenEntry = (cabinet: string, entry: string) => get<SeenEntry>(`/race-cabinets/${id(cabinet)}/entries/${id(entry)}`);

export const listRaceProposals = () => get<{ proposals: RaceProposalReview[] }>("/race-moderation/proposals").then((r) => r.proposals);
export const decideRaceProposal = (proposal: string, decision: "approve" | "reject") => send<void>("POST", `/race-moderation/proposals/${id(proposal)}`, { decision });
export const listModeratedEvents = (q: string, hidden: boolean) => get<{ events: (RaceEvent & { hidden: boolean })[] }>(`/race-moderation/events${query({ q, hidden: hidden ? 1 : null })}`).then((r) => r.events);
export const reviewRaceEvent = (event: string) => get<RaceEventReview>(`/race-moderation/events/${id(event)}`);
export const hideRaceEvent = (event: string, hidden: boolean) => send<void>("POST", `/race-moderation/events/${id(event)}/hidden`, { hidden });
export const mergeRaceEvent = (event: string, into: string) => send<{ event: RaceEvent; conflicts: number }>("POST", `/race-moderation/events/${id(event)}/merge`, { into });
export const restoreRaceEvent = (event: string, historyId: string) => send<{ event: RaceEvent }>("POST", `/race-moderation/events/${id(event)}/restore`, { historyId });
