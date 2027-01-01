// One runner's race as columns, one value per recorded second, with the smoothed lines the camera hangs off.
import { at, gaussian, locate, type Place } from "./numbers";
import type { Arch, LonLat } from "./scenes/scene";

/** Columns of equal length: Unix seconds, degrees, and metres since the recording began. */
export interface Track { time: number[]; lon: number[]; lat: number[]; distance: number[] }

export const METRES_PER_DEGREE = 111195;

/** How far from either end of the recording the arch is looked for. */
const WARM_UP_METRES = 400;
/** The picture stops this far past the arch. */
const PAST_ARCH_METRES = 10;
/** A runner keeps this far from a pillar. */
const ELBOW_ROOM = 0.8;

/** A place against the arch: metres along the race from its plane, and along its x. */
function against(arch: Arch, lon: number, lat: number): { along: number; x: number } {
  const east = (lon - arch.origin[0]) * METRES_PER_DEGREE * Math.cos((arch.origin[1] * Math.PI) / 180) - arch.at[0];
  const south = (arch.origin[1] - lat) * METRES_PER_DEGREE - arch.at[1];
  const sin = Math.sin(arch.facing), cos = Math.cos(arch.facing);
  return { along: east * sin + south * cos, x: east * cos - south * sin };
}

/** Where the track passes the arch the way the race goes: the sample before, and the x it passes at. */
function crossings({ lon, lat }: Track, arch: Arch): { i: number; x: number }[] {
  const found: { i: number; x: number }[] = [];
  let before = against(arch, lon[0]!, lat[0]!);
  for (let i = 1; i < lon.length; i++) {
    const now = against(arch, lon[i]!, lat[i]!);
    if (before.along <= 0 && now.along > 0) {
      const x = before.x + (now.x - before.x) * (-before.along / (now.along - before.along));
      if (Math.abs(x) < 40) found.push({ i: i - 1, x });
    }
    before = now;
  }
  return found;
}

/** The smallest sideways move of the arch that lets every crossing through an opening. */
export function archShift(xs: readonly number[], openings: Arch["openings"]): number {
  const edges = openings.map(([from, to]) => [from + ELBOW_ROOM, to - ELBOW_ROOM] as const);
  const clear = (shift: number) => xs.every((x) => edges.some(([from, to]) => x - shift >= from - 1e-6 && x - shift <= to + 1e-6));
  const moves = [0, ...xs.flatMap((x) => edges.flatMap(([from, to]) => [x - from, x - to]))].filter(clear);
  // Two crossings too far apart for any arch: the one the picture ends on goes through the middle of an opening.
  if (moves.length === 0) return xs.at(-1)! - (edges[0]![0] + edges[0]![1]) / 2;
  return moves.reduce((best, move) => (Math.abs(move) < Math.abs(best) ? move : best));
}

/** The track as shown: from the arch to the arch when the watch ran before or after it. Its times and distances stay as recorded. */
export function atArch(track: Track, arch: Arch): { track: Track; shift: number } {
  const { distance, time } = track, last = time.length - 1;
  const passes = crossings(track, arch);
  const first = passes.find(({ i }) => distance[i]! - distance[0]! < WARM_UP_METRES);
  const final = [...passes].reverse().find(({ i }) => distance[last]! - distance[i]! < WARM_UP_METRES && i !== first?.i);
  let end = last;
  if (final) while (end > final.i + 1 && distance[end]! - distance[final.i]! > PAST_ARCH_METRES) end--;
  const from = first?.i ?? 0;
  // A start just past the arch counts as a passage too.
  const start = against(arch, track.lon[from]!, track.lat[from]!);
  const xs = [first?.x ?? (Math.abs(start.along) < 12 ? start.x : null), final?.x ?? null].filter((x) => x !== null);
  const cut = (column: number[]) => column.slice(from, end + 1);
  return {
    track: from === 0 && end === last ? track : { time: cut(time), lon: cut(track.lon), lat: cut(track.lat), distance: cut(distance) },
    shift: xs.length ? archShift(xs, arch.openings) : 0,
  };
}

export interface Course extends Track {
  /** When and where the recording itself began. */
  recordedFrom: number;
  count: number;
  duration: number;
  /** Metres covered in the picture, and their average speed in metres a second. */
  metres: number;
  average: number;
  /** Speed as a multiple of the average, smoothed over about 30 s, and over two minutes. */
  ratio: number[];
  effort: number[];
  /** Radians clockwise from north: for the camera, and for the runner's body. */
  heading: number[];
  facing: number[];
  /** The camera's lines in metres from the first sample: lightly smoothed, and barely for a close camera. */
  anchor: { x: number[]; y: number[] };
  close: { x: number[]; y: number[] };
  /** Metres of one degree of longitude here. */
  eastward: number;
  position(place: Place): LonLat;
  /** Degrees of a point of the metre grid. */
  lonLat(x: number, y: number): LonLat;
}

export function createCourse(track: Track, recordedFrom: number): Course {
  const { time, lon, lat, distance } = track, count = time.length;
  const eastward = METRES_PER_DEGREE * Math.cos((lat[0]! * Math.PI) / 180);
  const x = lon.map((value) => (value - lon[0]!) * eastward), y = lat.map((value) => (value - lat[0]!) * METRES_PER_DEGREE);
  const pathX = gaussian(x, 8), pathY = gaussian(y, 8);
  let previous = 0;
  const bearings = pathX.map((_, i) => {
    const a = Math.max(0, i - 10), b = Math.min(count - 1, i + 10), dx = pathX[b]! - pathX[a]!, dy = pathY[b]! - pathY[a]!;
    // Standing still keeps the last direction.
    if (Math.hypot(dx, dy) >= 8) {
      const raw = Math.atan2(dx, dy);
      previous = raw + 2 * Math.PI * Math.round((previous - raw) / (2 * Math.PI));
    }
    return previous;
  });
  const duration = time[count - 1]! - time[0]!, metres = distance[count - 1]! - distance[0]!, average = metres / duration;
  const ratio = gaussian(distance.map((_, i) => {
    const a = Math.max(0, i - 1), b = Math.min(count - 1, i + 1);
    return (distance[b]! - distance[a]!) / (time[b]! - time[a]!);
  }), 15).map((value) => Math.max(0.02, value / average));
  return {
    ...track, recordedFrom, count, duration, metres, average, ratio, effort: gaussian(ratio, 60),
    heading: gaussian(bearings, 35), facing: gaussian(bearings, 6),
    anchor: { x: gaussian(x, 4), y: gaussian(y, 4) }, close: { x: gaussian(x, 1.2), y: gaussian(y, 1.2) },
    eastward,
    position: (place) => [at(lon, place), at(lat, place)],
    lonLat: (mx, my) => [lon[0]! + mx / eastward, lat[0]! + my / METRES_PER_DEGREE],
  };
}

/** Seconds per kilometre over the last 30 s; near the start the window looks forward instead. Null while standing. */
export function paceNow({ time, distance, count }: Course, unixSeconds: number): number | null {
  const from = Math.max(time[0]!, unixSeconds - 30), to = Math.min(time[count - 1]!, Math.max(unixSeconds, from + 30));
  const covered = at(distance, locate(time, to)) - at(distance, locate(time, from));
  const pace = covered > 1 ? ((to - from) * 1000) / covered : Infinity;
  return pace < 3600 ? pace : null;
}
