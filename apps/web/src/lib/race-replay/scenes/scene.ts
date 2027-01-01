// What a Race Scene is: the places of one race, their data files and how the camera visits them. The stage knows no race by name.
import type { BufferGeometry, Object3D, Texture } from "three";

export type LonLat = readonly [lon: number, lat: number];
/** Corners in metres east and south of an origin. */
export type Ring = readonly (readonly [east: number, south: number])[];
/** Height of the ground at metres east and south of an origin, against the origin itself. */
export type GroundAt = (east: number, south: number) => number;

/**
 * Where the camera stands. `height`: metres above the ground. `back`: metres behind the runner. `y`: the runner's feet as a
 * share of the picture's height from the top. `turn`: 0 looks along the route, 1 looks at the target.
 */
export interface Rig { height: number; back: number; y: number; turn: number }

/** A place runners know, with the kilometre where it comes into view. `slow`: how much the replay slows there, 0 to 1. */
export interface Spot {
  km: number;
  /** Where on the course it is seen from; `km` only tells which passage is meant. */
  from: LonLat;
  text: string; note: string; toward: LonLat;
  rig: Rig;
  slow?: number;
}

/** Pictures and words on flat panels, sharing one texture. */
export interface Decal { geometry: BufferGeometry; texture: Texture }

/** What the stage lends a scene to put its models up. Every model is built in metres around its origin: x east, y up, z south. */
export interface SceneKit {
  around(origin: LonLat): GroundAt;
  /** A vertex-coloured model. Where it would hide the runner it opens up. */
  stand(origin: LonLat, geometry: BufferGeometry): void;
  label(origin: LonLat, decal: Decal): void;
  /** Anything with a material of its own. */
  add(origin: LonLat, object: Object3D): void;
}

/** The start and finish arch. Local axes: x to the right of someone who looks back at the runners, z the way the race goes. */
export interface Arch {
  origin: LonLat;
  /** Its middle, in metres east and south of the origin. */
  at: readonly [east: number, south: number];
  /** Rotation about the vertical, as in three.js. */
  facing: number;
  /** The gaps runners pass through, as ranges of x. */
  openings: readonly (readonly [from: number, to: number])[];
}

export interface RaceScene {
  id: string;
  name: string;
  /** URLs of the data files. */
  files: { trees: string; buildings: string; landmarks: string; terrain: string; satellite: string };
  /** Corners of the satellite image: north-west, north-east, south-east, south-west. */
  satelliteCorners: readonly [LonLat, LonLat, LonLat, LonLat];
  /** What the licences ask to be shown. */
  credits: readonly string[];
  /** Where the picture comes from and what was judged by eye, in Thai, one paragraph each. */
  notes: readonly string[];
  /** Areas where a model replaces the measured trees and buildings. */
  cleared: readonly { origin: LonLat; trees?: Ring; buildings?: readonly Ring[] }[];
  /** Place names the models already say. */
  named: RegExp;
  arch: Arch;
  spots: readonly Spot[];
  /** The rigs at the arch, and how far to the right of the road ahead they look, in radians. */
  opening: { rig: Rig; aside: number };
  finish: { rig: Rig; aside: number };
  /**
   * Puts the models up. `archShift`: metres to move the arch along its x. `startsAt`: Unix seconds when this runner crosses
   * the start line. `show` sets everything that changes with time.
   */
  build(kit: SceneKit, run: { archShift: number; startsAt: number }): { show(unixSeconds: number): void };
}
