// How a race is told: which second of the clip shows which moment of the race, from where, and with what words. Pure, so the
// screen and the video tell the same story.
import type { Course } from "./course";
import { at, locate, mix, mixRig, ramp, smooth, type Place } from "./numbers";
import type { LonLat, RaceScene, Rig } from "./scenes/scene";
import { sunAt } from "./sun";
import { clockText, overtakeText, paceText, spanText, timeOfDay, widestText } from "./words";

export type CameraId = "auto" | "high" | "low" | "close";
export type RivalId = "average" | "best";
export type ClipSeconds = 30 | 60 | 120;
/** How strongly fast and slow stretches are told apart; 1 is as it was. */
export type Contrast = 1 | 2 | 3;
export interface StoryOptions { camera: CameraId; rival: RivalId; seconds: ClipSeconds; contrast: Contrast }

/** The runner's personal best as columns: seconds since its start, and metres. */
export interface Best { elapsedSeconds: number; seconds: number[]; distance: number[] }

export const CAMERAS: Record<Exclude<CameraId, "auto">, Rig> = {
  high: { height: 150, back: 280, y: 0.66, turn: 0 },
  low: { height: 50, back: 110, y: 0.68, turn: 0 },
  close: { height: 2.9, back: 7.5, y: 0.76, turn: 0 },
};
// The automatic camera's own rigs.
const FOLLOW: Rig = { height: 26, back: 62, y: 0.7, turn: 0 };
const SUNRISE: Rig = { height: 32, back: 90, y: 0.74, turn: 1 };

/** Seconds of the clip: at true speed through the arch twice, still before the card, and on the card. */
const ENDS: Record<ClipSeconds, { start: number; finish: number; still: number; card: number }> = {
  30: { start: 2, finish: 2.5, still: 1, card: 2 },
  60: { start: 3, finish: 4, still: 1.5, card: 2.5 },
  120: { start: 3, finish: 4, still: 1.5, card: 3 },
};

interface Event { f: number; rig: Rig; text: string; note?: string; toward?: LonLat; slow?: number; later?: string }
interface Found extends Omit<Event, "f"> { i: number }

export interface Moment {
  place: Place;
  unixSeconds: number;
  /** Share of the clip's even time that has passed; the camera and the captions are planned on it. */
  f: number;
  /** Seconds of running the legs have done. */
  stride: number;
  /** Legs are still at the finish; the card comes after. */
  card: boolean;
}

/** Words on the picture, and how strongly they show. */
export interface Caption { text: string; note?: string; alpha: number }

export interface View { rig: Rig; /** Radians to the right of the road ahead at which `turn` 1 looks; null: the sun. */ aside: number | null }

export interface Story {
  seconds: number;
  options: StoryOptions;
  rivalName: string;
  rivalTag: string;
  /** Lines of the result card under the time. */
  summary: readonly string[];
  /** Second and words of each stop, for tests and screen readers. */
  stops: readonly { at: number; text: string }[];
  moment(second: number): Moment;
  /** The second of the clip that shows a moment of the race. */
  secondOf(unixSeconds: number): number;
  view(moment: Moment): View;
  /** Seconds the runner is ahead of the rival; negative is behind. */
  lead(place: Place): number;
  /** Where the rival is drawn, as metres of the course. Real gaps are stretched up close and squeezed far away; who leads is always true. */
  rivalDistance(place: Place): number;
  /** Screen speed against real speed. */
  surge(place: Place): number;
  caption(moment: Moment): Caption | null;
  /** At true speed under the start arch, where the rival would stand in front of the runner. */
  opening(moment: Moment): boolean;
  /** The arch fills the picture: no place names over it. */
  underArch(moment: Moment): boolean;
}

export function createStory(course: Course, scene: Pick<RaceScene, "spots" | "opening" | "finish">, options: StoryOptions, elapsedSeconds: number, best: Best | null): Story {
  const { time, distance, lon, lat, count, ratio, effort, average, duration } = course;
  const { camera, contrast } = options, auto = camera === "auto", ends = ENDS[options.seconds];
  const began = time[0]!, ended = time[count - 1]!, from = distance[0]!, finishLine = distance[count - 1]!;
  /** The length that is told evenly, in seconds. */
  const clip = options.seconds - ends.still - ends.card - (auto ? ends.start + ends.finish : 0);
  /** Camera moves are planned for a minute; a shorter clip moves faster, down to a limit. */
  const tempo = Math.min(1, Math.max(0.7, clip / 60));
  const s = (seconds: number) => (seconds * tempo) / clip;

  /* ---------- the rival ---------- */
  const usesBest = options.rival === "best" && best !== null;
  const rivalName = usesBest ? "PB" : "เพซเฉลี่ย";
  let rivalSeconds: number[], rivalMetres: number[];
  if (usesBest) {
    const lastSecond = best.seconds.at(-1)!, firstMetre = best.distance[0]!, lastMetre = best.distance.at(-1)!;
    // Stretched to the whole time of that race, and to end on this finish line.
    rivalSeconds = best.seconds.map((value) => (value * best.elapsedSeconds) / lastSecond);
    rivalMetres = best.distance.map((value) => from + ((value - firstMetre) * (finishLine - from)) / (lastMetre - firstMetre));
  } else {
    rivalSeconds = [0, duration];
    rivalMetres = [from, finishLine];
  }
  const gap = distance.map((value, i) => value - at(rivalMetres, locate(rivalSeconds, time[i]! - began)));
  const lead = distance.map((value, i) => at(rivalSeconds, locate(rivalMetres, value)) - (time[i]! - began));
  const screenGap = (metres: number) => {
    if (contrast === 1) return metres;
    const room = metres < 0 ? 100 : 40;
    return Math.sign(metres) * room * Math.log1p((contrast * Math.abs(metres)) / room);
  };

  /* ---------- even time: multiplying the ratio, not the difference, so a slow part never runs backwards ---------- */
  const passed = [0];
  for (let i = 1; i < count; i++) passed.push(passed[i - 1]! + (time[i]! - time[i - 1]!) * ((ratio[i]! + ratio[i - 1]!) / 2) ** (1 - contrast));
  const total = passed[count - 1]!;
  const share = passed.map((value) => value / total);
  const surge = ratio.map((value) => (value ** (contrast - 1) * total) / duration);

  /* ---------- moments worth a camera move, most important first; one too near a better one is dropped ---------- */
  const found: Found[] = [];
  let deepest = 0;
  gap.forEach((metres, i) => {
    if (metres < 0) { deepest = Math.min(deepest, metres); return; }
    if (deepest < -10) found.push({ i, rig: CAMERAS.close, text: overtakeText(rivalName), slow: 0.85 });
    deepest = 0;
  });
  for (const { km, from: seenFrom, ...spot } of scene.spots) {
    const i = nearest(seenFrom, km * 1000);
    if (i !== null) found.push({ i, slow: 0.85, ...spot });
  }
  const sunrise = time.findIndex((unix, i) => sunAt(unix, lon[i]!, lat[i]!).altitude >= -0.833);
  if (sunrise > 0) {
    const text = `พระอาทิตย์ขึ้น ${timeOfDay(time[sunrise]!)}`;
    // A place reached at sunrise comes first; the sun gets its words once the road turns towards it.
    const beside = found.find((event) => event.note && Math.abs(distance[event.i]! - distance[sunrise]!) < 800);
    if (beside) beside.later = text;
    else found.push({ i: sunrise, rig: SUNRISE, slow: 0.85, text });
  }
  const widest = lead.indexOf(Math.min(...lead));
  if (lead[widest]! < -20) found.push({ i: widest, rig: CAMERAS.high, text: widestText(-lead[widest]!) });

  /** The sample that passes closest to a place, on the passage near `metres`; null when this runner was never there. */
  function nearest([spotLon, spotLat]: LonLat, metres: number): number | null {
    let pick: number | null = null, least = 120;
    for (let i = 0; i < count; i++) {
      if (Math.abs(distance[i]! - from - metres) > 1500) continue;
      const away = Math.hypot((lon[i]! - spotLon) * course.eastward, (lat[i]! - spotLat) * 111195);
      if (away < least) { least = away; pick = i; }
    }
    return pick;
  }

  const events: Event[] = [];
  const free = (f: number) => f > s(3) && f < 1 - s(3.5) && events.every((other) => Math.abs(other.f - f) > s(4.85));
  for (const { i, ...event } of found) if (free(share[i]!)) events.push({ ...event, f: share[i]! });
  // The hardest and the easiest stretch in what is left of the clip.
  for (const [text, sign] of [["ช่วงเร่ง", 1], ["ช่วงผ่อน", -1]] as const) {
    const i = effort.reduce((pick, value, j) => (free(share[j]!) && (pick < 0 || value * sign > effort[pick]! * sign) ? j : pick), -1);
    if (i >= 0) events.push({ f: share[i]!, rig: CAMERAS.close, slow: 0.85, text: `${text} ${paceText(average * effort[i]!)} /กม.` });
  }
  events.sort((a, b) => a.f - b.f);

  /* ---------- the automatic camera: behind the runner, a move for each event, an overview in the long quiet parts ---------- */
  const { opening, finish } = scene, high = CAMERAS.high, low = FOLLOW;
  const keys: [number, Rig][] = [[0, opening.rig], [s(0.2), opening.rig], [s(0.7), { ...opening.rig, turn: 0 }], [s(1), low]];
  let idle = s(1);
  const quiet = (until: number) => {
    const overviews = Math.floor((until - idle) / s(9)), step = (until - idle) / overviews;
    for (let i = 0; i < overviews; i++) {
      const middle = idle + step * (i + 0.5);
      keys.push([middle - s(2.6), low], [middle - s(1), high], [middle + s(1), high], [middle + s(2.6), low]);
    }
  };
  for (const { f, rig } of events) {
    quiet(f - s(2.4));
    // The last event hands over to the finish a little sooner.
    idle = Math.min(f + s(2.4), 1 - s(1.6));
    // The camera faces the road again before it pulls back, or it would sweep through the houses on the other side.
    keys.push([f - s(2.4), low], [f - s(0.8), rig], [f + s(0.8), rig], [mix(f + s(0.8), idle, 0.5), { ...rig, turn: 0 }], [idle, low]);
  }
  quiet(1 - s(1.6));
  keys.push([1 - s(1.6), low], [1 - s(0.75), { ...finish.rig, turn: 0 }], [1 - s(0.12), finish.rig], [1, finish.rig]);

  /* ---------- clip seconds to even time ---------- */
  const startUntil = auto ? at(share, locate(time, began + ends.start)) : 0, finishFrom = auto ? at(share, locate(time, ended - ends.finish)) : 1;
  // Slow motion at the arch and the events seen up close.
  const slow = auto ? [[0, 0.95], ...events.filter((event) => event.slow).map(({ f, slow: depth }) => [f, depth!]), [1, 0.95]] as [number, number][] : [];
  const pulse = (f: number) => Math.max(0.05, slow.reduce((rate, [moment, depth]) => rate - depth * Math.exp(-(((f - moment) / s(0.55)) ** 2)), 1));
  const STEPS = 3000, even = [startUntil], wall = [0], legs = [0];
  const step = (finishFrom - startUntil) / STEPS;
  for (let k = 1; k <= STEPS; k++) {
    even.push(startUntil + k * step);
    wall.push(wall[k - 1]! + 1 / pulse(startUntil + (k - 0.5) * step));
  }
  // The middle lasts exactly what the ends leave.
  const middle = clip, scaleWall = middle / wall[STEPS]!;
  for (let k = 1; k <= STEPS; k++) {
    wall[k]! *= scaleWall;
    const spent = wall[k]! - wall[k - 1]!, rate = (step * clip) / spent;
    legs.push(legs[k - 1]! + spent * Math.min(1, 0.4 + 0.6 * rate));
  }
  const startSeconds = auto ? ends.start : 0, finishSeconds = auto ? ends.finish : 0;
  const running = startSeconds + middle + finishSeconds;
  const secondAt = (f: number) => (f <= startUntil && auto ? at(time, locate(share, f)) - began
    : f >= finishFrom && auto ? running - (ended - at(time, locate(share, f)))
      : startSeconds + at(wall, locate(even, f)));

  function moment(second: number): Moment {
    const now = Math.min(options.seconds, Math.max(0, second)), left = running - now;
    let place: Place, stride: number;
    if (now < startSeconds) {
      place = locate(time, began + now);
      stride = now;
    } else if (left <= finishSeconds) {
      place = locate(time, ended - Math.max(0, left));
      stride = startSeconds + legs[STEPS]! + finishSeconds - Math.max(0, left);
    } else {
      const spent = locate(wall, now - startSeconds);
      place = locate(share, at(even, spent));
      stride = startSeconds + at(legs, spent);
    }
    return { place, unixSeconds: at(time, place), f: at(share, place), stride, card: now >= options.seconds - ends.card };
  }

  const near = (f: number) => events.reduce<Event | null>((pick, event) => (!pick || Math.abs(event.f - f) < Math.abs(pick.f - f) ? event : pick), null);
  const halfTurn = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

  const deficit = Math.max(0, -Math.min(...lead)), last = lead[count - 1]!;
  return {
    seconds: options.seconds, options, rivalName,
    rivalTag: usesBest ? `PB ${clockText(best.elapsedSeconds)}` : `เพซเฉลี่ย ${paceText(average)}`,
    summary: [
      `${(finishLine / 1000).toFixed(2)} กม. · เฉลี่ย ${paceText(finishLine / elapsedSeconds)} /กม.`,
      usesBest ? (Math.round(best.elapsedSeconds - elapsedSeconds) > 0 ? `PB ใหม่! เร็วกว่าเดิม ${spanText(best.elapsedSeconds - elapsedSeconds)}`
        : Math.round(best.elapsedSeconds - elapsedSeconds) === 0 ? "เท่า PB" : `ช้ากว่า PB ${spanText(elapsedSeconds - best.elapsedSeconds)}`)
        : deficit >= 20 && last > -1 ? `เคยตามหลังเพซเฉลี่ย ${spanText(deficit)} แล้วไล่ทัน` : `จบงาน ${timeOfDay(ended)}`,
    ],
    stops: [...events.map(({ f, text }) => ({ at: secondAt(f), text }))],
    moment,
    secondOf: (unixSeconds) => secondAt(at(share, locate(time, unixSeconds))),
    view({ f, place }) {
      if (camera !== "auto") return { rig: CAMERAS[camera], aside: null };
      const rig = ramp(keys, f, (a, b, k) => mixRig(a, b, smooth(k)));
      if (f < s(1)) return { rig, aside: opening.aside };
      if (1 - f < s(0.9)) return { rig, aside: finish.aside };
      const event = near(f);
      if (!event?.toward || Math.abs(event.f - f) >= s(2.6)) return { rig, aside: null };
      // Follows the place until just after the runner is beside it, then lets it go instead of turning backwards.
      const seen = f < event.f + s(0.25) ? place : locate(share, event.f + s(0.25));
      const east = (event.toward[0] - at(lon, seen)) * course.eastward, north = (event.toward[1] - at(lat, seen)) * 111195;
      return { rig, aside: halfTurn(Math.atan2(east, north) - at(course.heading, seen)) };
    },
    lead: (place) => at(lead, place),
    rivalDistance: (place) => at(distance, place) - screenGap(at(gap, place)),
    surge: (place) => at(surge, place) * at(ratio, place),
    caption({ f }) {
      const fade = (left: number) => Math.min(1, Math.max(0, left / 0.25));
      if (f < s(1)) return { text: `ออกตัว ${timeOfDay(began)}`, alpha: fade((s(1) - f) / s(1)) };
      const event = near(f);
      if (!event) return null;
      const since = (f - event.f) / s(1);
      if (event.later && since > 0.9) return since < 2.1 ? { text: event.later, alpha: fade(2.1 - since) } : null;
      return Math.abs(since) < 1.5 ? { text: event.text, note: event.note, alpha: fade(1.5 - Math.abs(since)) } : null;
    },
    opening: ({ f }) => auto && f < startUntil,
    underArch: ({ f }) => auto && (f < s(0.35) || 1 - f < s(0.2)),
  };
}
