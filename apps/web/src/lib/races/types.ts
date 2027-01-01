// What the race endpoints send and take. Terms: CONTEXT.md (Race Event, Race Distance, Race Entry, Medal Cabinet).

export interface RaceImage { id: string; url: string; width: number; height: number }
export interface RaceDistance { id: string; meters: number; name: string | null; startDate: string | null; /** HH:MM, local clock */ startTime: string | null }
export interface RaceEvent {
  id: string; name: string; /** YYYY-MM-DD */ firstDate: string; lastDate: string;
  /** ISO 3166-2 code ("TH-20"); null for a race abroad, which has a country and a city. */
  province: string | null; country: string | null; city: string | null;
  venue: string | null; pin: { lat: number; lon: number } | null;
  surface: "road" | "trail" | null; link: string | null; cover: RaceImage | null;
  version: number; distances: RaceDistance[];
}
/** `mine`: the runner has a Race Entry. `near`: in a province where they often run. */
export interface CalendarRaceEvent extends RaceEvent { mine: boolean; near: boolean }
export type RaceDistanceGroup = "5k" | "10k" | "half" | "marathon" | "ultra";
/** `past`: its last day is over. Past events come only with a search, after every upcoming one. */
export interface ListedRaceEvent extends RaceEvent { mine: boolean; past: boolean }
export interface RaceEventList {
  events: ListedRaceEvent[]; nextCursor: string | null;
  /** The Bangkok date the list was read for; later pages keep the first page's. */
  today: string;
  /** Up to three provinces where the runner runs most, most often first. Null on later pages. */
  frequentProvinces: string[] | null;
}
/** The race on Home. `entered`: the runner's own soonest one. */
export type NextRace =
  | { reason: "entered"; event: RaceEvent; entry: { id: string; raceDate: string } }
  | { reason: "near" | "anywhere"; event: RaceEvent; entry: null };
export interface RaceDistanceInput { id?: string; meters: number; name?: string | null; startDate?: string | null; startTime?: string | null }
export interface RaceEventInput {
  name: string; firstDate: string; lastDate: string;
  province?: string | null; country?: string | null; city?: string | null;
  venue?: string | null; pin?: { lat: number; lon: number } | null;
  surface?: "road" | "trail" | null; link?: string | null; coverId?: string | null;
  distances: RaceDistanceInput[];
}
export interface RaceProposal { id: string; kind: "edit" | "delete"; status: "pending" | "approved" | "rejected"; createdAt: string }
/** What became of an edit or delete: done, or waiting for a Race Editor. */
export type RaceChange = { result: "applied"; event: RaceEvent } | { result: "deleted" } | { result: "proposed"; proposal: RaceProposal };
interface RaceRunner { cabinetId: string; name: string; pictureUrl: string | null; distanceMeters: number | null; timeSeconds: number | null; status: RaceStatus }
export interface RaceEventPage {
  event: RaceEvent; entry: { id: string } | null;
  canEditDirectly: boolean; canModerate: boolean; proposal: RaceProposal | null; runners: RaceRunner[];
}

/** The name on a Race: typed by the runner for themselves, or the Race Event's. */
export interface RaceName { name: string; source: "own" | "event" }
export interface RaceSuggestion { event: RaceEvent; distanceId: string | null; reasons: string[] }
/** A run's place in the race library. `link`: confirmed by the runner, or chosen by the app. */
export interface RunRace {
  raceName: RaceName | null; event: RaceEvent | null; distanceId: string | null; entryId: string | null;
  link: "confirmed" | "auto" | null; suggestions: RaceSuggestion[];
  /** Asked about a run that is not marked as a Race. */
  question: { event: RaceEvent; distanceId: string | null } | null;
  /** The run has a Race Replay, whether or not it is linked to an event. */
  raceReplay: boolean;
}

export type RaceStatus = "planned" | "finished" | "dnf" | "dns";
export type RaceFileCategory = "photo" | "certificate" | "document";
export interface RaceFile {
  id: string; name: string; category: RaceFileCategory; contentType: string; sizeBytes: number; isPublic: boolean;
  /** Whether others can be shown it: false for a HEIC nobody could convert. A PDF needs no copy. */
  hasCopy: boolean; width: number | null; height: number | null; url: string; createdAt: string;
}
export interface RaceEntryFields {
  distanceId: string | null; status: RaceStatus; bib: string | null; officialTimeSeconds: number | null;
  rankOverall: number | null; rankGender: number | null; rankAgeGroup: number | null;
  isPublic: boolean; showBib: boolean; showBeforeRace: boolean; coverFileId: string | null;
}
export interface RaceEntry extends RaceEntryFields {
  id: string; event: RaceEvent; distance: RaceDistance | null; raceDate: string; activityId: string | null;
  timeSeconds: number | null; timeSource: "official" | "watch" | null; files: RaceFile[]; isPb: boolean;
  /** The linked run has a Race Replay. */
  raceReplay: boolean;
}
export interface RacePb { label: string; meters: number; timeSeconds: number; entryId: string }
export interface UnlinkedRace { activityId: string; localDate: string; distanceMeters: number | null; timerSeconds: number | null; race: RunRace }
export interface MyCabinet { id: string; name: string | null; isPublic: boolean; picture: RaceImage | null }
export interface MyRaces { entries: RaceEntry[]; unlinkedRaces: UnlinkedRace[]; pbs: RacePb[]; usage: { bytes: number; limitBytes: number }; cabinet: MyCabinet }

/** Another runner's entry: only what they made public. */
interface SeenFile { id: string; category: RaceFileCategory; contentType: string; width: number | null; height: number | null; url: string }
export interface SeenEntry {
  id: string; event: RaceEvent; distance: RaceDistance | null; raceDate: string; status: RaceStatus;
  bib: string | null; timeSeconds: number | null; timeSource: "official" | "watch" | null; paceSecondsPerKm: number | null;
  rankOverall: number | null; rankGender: number | null; rankAgeGroup: number | null;
  coverUrl: string | null; files: SeenFile[]; isPb: boolean;
}
export interface SeenCabinet { cabinet: { id: string; name: string; picture: RaceImage | null }; entries: SeenEntry[]; pbs: RacePb[] }
export interface CabinetRow {
  id: string; name: string; picture: RaceImage | null; finishedCount: number; finishedThisYear: number; pbs: RacePb[];
  covers: { entryId: string; coverUrl: string | null; event: RaceEvent }[];
  latest: { name: string; date: string }; updatedAt: string;
}
export interface CabinetPage { cabinets: CabinetRow[]; nextCursor: string | null }

export interface RacePerson { email: string; displayName: string | null }
export interface RaceProposalReview {
  id: string; kind: "edit" | "delete"; createdAt: string; proposer: RacePerson | null; event: RaceEvent;
  changes: Record<string, { from: unknown; to: unknown }>;
}
export interface RaceHistoryRow { id: string; action: "added" | "edited" | "hidden" | "restored" | "merged" | "reverted"; at: string; actor: RacePerson | null; byAdmin: boolean; snapshot: RaceEventInput }
export interface RaceEventReview { event: RaceEvent; hidden: boolean; adder: RacePerson | null; history: RaceHistoryRow[] }
