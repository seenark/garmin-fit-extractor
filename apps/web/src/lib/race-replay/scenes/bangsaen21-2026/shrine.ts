// Na Ja Sa Tai Chue shrine, Ang Sila. Shapes and colours follow public photos of the place; positions follow the OSM plan.
import * as THREE from "three";
import type { Ring } from "../scene";
import { ball, begin, box, cone, cyl, finish, inside, prim, put, quad, rgb, type Rgb, span, tube, V } from "../../solids";

type Point = [number, number];
const RINGS: Record<"main" | "northWing" | "southWing" | "porch" | "northHall" | "southHall" | "northWest" | "northEast", Point[]> = {
  main: [[18.2, 2.2], [21.2, 2.6], [49.6, 6.9], [44.2, 41.9], [15.3, 37.7], [12.8, 37.0], [14.4, 26.9], [16.2, 16.3]],
  northWing: [[23.0, -12.4], [21.2, 2.6], [49.6, 6.9], [52.0, -8.5]],
  southWing: [[15.3, 37.7], [13.7, 48.7], [42.5, 53.0], [44.2, 41.9]],
  porch: [[5.8, 14.6], [16.2, 16.3], [14.4, 26.9], [4.1, 25.2]],
  northHall: [[-21.3, -18.0], [-22.7, -10.9], [-0.7, -6.5], [0.7, -13.7]],
  southHall: [[-36.3, 55.8], [-6.2, 59.0], [-7.2, 68.5], [-37.3, 65.3]],
  northWest: [[-4.1, -58.5], [4.0, -13.7], [0.7, -13.7], [-21.3, -18.0], [-25.9, -44.3]],
  northEast: [[4.0, -13.7], [18.1, -15.4], [14.5, -33.7], [13.3, -46.3], [13.1, -49.3], [11.8, -58.0], [10.4, -67.9], [-4.1, -58.5]],
};

// The gates and the tall pole by the road also show up as two small blocks in the building data.
const GATES: Point[] = [[-48, -32], [-25, -32], [-25, 32], [-48, 32]];

export const SHRINE: { origin: readonly [number, number]; covers: Ring[] } = { origin: [100.923122, 13.3289057], covers: [...Object.values(RINGS), GATES] };

// The whole site is turned by the same angle, so it is built square in a local frame: x = depth (east), z = south.
const TURN = THREE.MathUtils.degToRad(8.7), PIVOT = [15.3, 20];
const local = ([x, z]: Point): Point => {
  const dx = x - PIVOT[0], dz = z - PIVOT[1];
  return [dx * Math.cos(TURN) + dz * Math.sin(TURN), -dx * Math.sin(TURN) + dz * Math.cos(TURN)];
};

const C = {
  red: rgb(0xb8231f), darkRed: rgb(0x6e1a1c), maroon: rgb(0x8c3b42), pink: rgb(0xd98a94), palePink: rgb(0xe9b7b4),
  tan: rgb(0xc98f6a), jade: rgb(0xa9cdb4), green: rgb(0x1f8f5f), teal: rgb(0x1f9c98), blue: rgb(0x2a63a8),
  sky: rgb(0x9fc4cc), white: rgb(0xece8dc), gold: rgb(0xe8b023), paleGold: rgb(0xf6d263), oldGold: rgb(0xb57a12), orange: rgb(0xee8a12),
  amber: rgb(0xf6aa1c), yellow: rgb(0xf0c62c), dark: rgb(0x2a1c1c), stone: rgb(0xbdbab2),
  leaf: rgb(0x2f5f2c), water: rgb(0x21908e), rose: rgb(0xd8313f),
};
const PAINT = [C.sky, C.jade, C.white, C.sky];
const DABS = [C.green, C.gold, C.blue, C.red];

function dragonHead(p: THREE.Vector3, dir: THREE.Vector3, s: number) {
  const side = V(-dir.z, 0, dir.x).normalize();
  const yaw = Math.atan2(-dir.z, dir.x);
  ball(p.x, p.y, p.z, s * 0.33, s * 0.3, s * 0.33, C.gold);
  box(p.x + dir.x * s * 0.42, p.y - s * 0.17, p.z + dir.z * s * 0.42, s * 0.62, s * 0.26, s * 0.3, C.paleGold, yaw);
  box(p.x + dir.x * s * 0.55, p.y - s * 0.36, p.z + dir.z * s * 0.55, s * 0.45, s * 0.13, s * 0.3, C.red, yaw);
  for (const k of [-1, 1]) {
    cone(p.clone().addScaledVector(side, k * s * 0.18), V(-dir.x, 1.3, -dir.z).addScaledVector(side, k * 0.5), s * 0.11, s * 0.75, C.paleGold);
    cone(p.clone().addScaledVector(side, k * s * 0.2), V(-dir.x, 0.1, -dir.z).addScaledVector(side, k), s * 0.16, s * 0.6, C.green);
  }
}

// A serpent lying along `dir` from its tail at (x, y, z); the head rears up at the far end.
function dragon(x: number, y: number, z: number, dir: [number, number], len: number, r = len * 0.065) {
  const d = V(dir[0], 0, dir[1]).normalize();
  const pts = Array.from({ length: 13 }, (_, i) => {
    const t = i / 12;
    const up = len * (0.12 + 0.1 * Math.sin(t * Math.PI * 3.2) + 0.22 * t ** 4);
    return V(x, y + up, z).addScaledVector(d, t * len);
  });
  tube(pts, r * 0.35, r, 4, [C.gold, C.gold, C.paleGold]);
  for (let i = 1; i < 11; i += 3) cone(pts[i].clone().add(V(0, r * 0.6, 0)), V(-d.x * 0.6, 1, -d.z * 0.6), r * 0.8, r * 2.6, C.green);
  dragonHead(pts[12], d, r * 3.4);
}

// Upright flame crest: what ends every ridge on the site.
function crest(p: THREE.Vector3, s: number) {
  for (const [dx, h, color] of [[0, 1, C.teal], [-0.28, 0.7, C.green], [0.28, 0.7, C.white]] as const) {
    cone(p.clone().add(V(dx * s * 0.4, 0, dx * s)), V(dx * 0.3, 1, dx), s * 0.2, h * s, color);
  }
  ball(p.x, p.y + s * 0.3, p.z, s * 0.18, s * 0.18, s * 0.18, C.red);
}

function dragonColumn(x: number, y: number, z: number, r: number, h: number, turns = 1.6, phase = 0) {
  cyl(x, y, z, r, h, C.red, 6);
  cyl(x, y, z, r * 1.35, 0.25, C.jade, 6);
  cyl(x, y + h - 0.3, z, r * 1.45, 0.3, C.gold, 6);
  const n = Math.round(turns * 6.5);
  const pts = Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n, w = phase + t * turns * Math.PI * 2;
    return V(x + Math.cos(w) * r * 1.45, y + h * (0.08 + 0.68 * t), z + Math.sin(w) * r * 1.45);
  });
  tube(pts, r * 0.3, r * 0.75, 4, [C.paleGold, C.gold, C.green]);
  const end = pts[n];
  const out = V(end.x - x, 0, end.z - z).normalize();
  dragonHead(end.clone().addScaledVector(out, r * 1.1).add(V(0, r * 0.5, 0)), out, r * 2.6);
}

// A curved tiled roof. `eave` is a loop of [x, z]; each eave corner climbs to the matching point in `top`.
// Slopes are concave and the corners sweep up and out.
interface Roof { lift?: number; flare?: number; tile?: number; ridges?: boolean; tips?: boolean; nu?: number }
function roof(eave: Point[], top: Point[], y: number, rise: number, { lift = 0.9, flare = 0.5, tile = 0.75, ridges = true, tips = true, nu = 3 }: Roof = {}) {
  const cx = eave.reduce((s, p) => s + p[0], 0) / eave.length;
  const cz = eave.reduce((s, p) => s + p[1], 0) / eave.length;
  const n = eave.length;
  const corner = eave.map(([x, z]) => {
    const l = Math.hypot(x - cx, z - cz);
    return [(x - cx) / l, (z - cz) / l];
  });
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a = eave[i], b = eave[j], ta = top[i], tb = top[j];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const ns = Math.max(4, Math.round(len / (tile * 1.85))) & ~1;
    const point = (s: number, u: number, drop = 0) => {
      const q = Math.abs(2 * s - 1) ** 5 * (1 - u) ** 2;
      const k = s < 0.5 ? i : j;
      const ex = a[0] + (b[0] - a[0]) * s, ez = a[1] + (b[1] - a[1]) * s;
      const ix = ta[0] + (tb[0] - ta[0]) * s, iz = ta[1] + (tb[1] - ta[1]) * s;
      return V(ex + (ix - ex) * u + corner[k][0] * flare * q, y + rise * u ** 1.7 + lift * q - drop, ez + (iz - ez) * u + corner[k][1] * flare * q);
    };
    const up = V(0, 1, 0), down = V(0, -1, 0);
    const out = V((a[0] + b[0]) / 2 - cx, 0, (a[1] + b[1]) / 2 - cz);
    for (let s = 0; s < ns; s++) {
      const s0 = s / ns, s1 = (s + 1) / ns;
      const color = s % 2 ? C.orange : C.amber;
      for (let u = 0; u < nu; u++) {
        quad(point(s0, u / nu), point(s1, u / nu), point(s1, (u + 1) / nu), point(s0, (u + 1) / nu), color, up);
      }
      // flat soffit: a sloped chord would poke through the concave tiles
      quad(point(s0, 0, 0.12), point(s1, 0, 0.12), point(s1, 1, rise + 0.12), point(s0, 1, rise + 0.12), C.red, down);
      quad(point(s0, 0, -0.06), point(s1, 0, -0.06), point(s1, 0, 0.14), point(s0, 0, 0.14), C.white, out);
      quad(point(s0, 0, 0.14), point(s1, 0, 0.14), point(s1, 0, 0.34), point(s0, 0, 0.34), s % 2 ? C.green : C.teal, out);
    }
    if (ridges) {
      const hip = Array.from({ length: nu + 1 }, (_, u) => point(0, u / nu, -0.14));
      tube(hip, 0.14, 0.14, 3, [C.white, C.teal]);
      if (tips) {
        const p = hip[0], [dx, dz] = corner[i];
        const curl = [p, p.clone().add(V(dx * 0.35, 0.18, dz * 0.35)), p.clone().add(V(dx * 0.55, 0.55, dz * 0.55)), p.clone().add(V(dx * 0.45, 0.95, dz * 0.45))];
        tube(curl, 0.17, 0.04, 3, [C.teal, C.white, C.green]);
        ball(p.x, p.y + 0.22, p.z, 0.2, 0.22, 0.2, C.gold);
      }
    }
  }
}

// Rectangle hip roof with its ridge along z (axis "z") or along x.
function hipRoof(x0: number, x1: number, z0: number, z1: number, y: number, rise: number, { axis = "z", ridgeAt = 0.5, hip = 0.12, ...o }: Roof & { axis?: "x" | "z"; ridgeAt?: number; hip?: number } = {}) {
  let top: Point[], ends: [THREE.Vector3, THREE.Vector3];
  if (axis === "z") {
    const x = x0 + (x1 - x0) * ridgeAt, a = z0 + (z1 - z0) * hip, b = z1 - (z1 - z0) * hip;
    top = [[x, a], [x, a], [x, b], [x, b]];
    ends = [V(x, y + rise, a), V(x, y + rise, b)];
  } else {
    const z = z0 + (z1 - z0) * ridgeAt, a = x0 + (x1 - x0) * hip, b = x1 - (x1 - x0) * hip;
    top = [[a, z], [b, z], [b, z], [a, z]];
    ends = [V(a, y + rise, z), V(b, y + rise, z)];
  }
  roof([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], top, y, rise, o);
  ridge(ends[0], ends[1], 0.9);
}

function ridge(a: THREE.Vector3, b: THREE.Vector3, sweep: number) {
  const pts = Array.from({ length: 11 }, (_, i) => {
    const t = i / 10;
    return a.clone().lerp(b, t).add(V(0, 0.15 + sweep * Math.abs(2 * t - 1) ** 4, 0));
  });
  tube(pts, 0.24, 0.24, 4, [C.white, C.teal]);
  crest(pts[0], 1.1);
  crest(pts[10], 1.1);
}

// Two dragons facing a flaming pearl, on a ridge running along z.
function pearlRidge(x: number, y: number, z: number, half: number, size: number) {
  dragon(x, y, z - half, [0, 1], size);
  dragon(x, y, z + half, [0, -1], size);
  ball(x, y + size * 0.36, z, size * 0.09, size * 0.09, size * 0.09, C.red);
  for (let i = 0; i < 7; i++) {
    const w = (i - 3) * 0.5;
    cone(V(x, y + size * 0.36 + Math.cos(w) * size * 0.1, z + Math.sin(w) * size * 0.1), V(0, Math.cos(w), Math.sin(w)), size * 0.035, size * 0.16, C.gold);
  }
  cone(V(x, y, z), V(0, 1, 0), size * 0.14, size * 0.28, C.blue);
}

// Pink balustrade with pale green carved panels and gold-capped posts, from (x0, z0) to (x1, z1).
function railing(x0: number, z0: number, x1: number, z1: number, y: number) {
  const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz), ry = Math.atan2(-dz, dx);
  const n = Math.max(1, Math.round(len / 2));
  box((x0 + x1) / 2, y + 0.88, (z0 + z1) / 2, len, 0.16, 0.22, C.palePink, ry);
  box((x0 + x1) / 2, y, (z0 + z1) / 2, len, 0.18, 0.2, C.pink, ry);
  box((x0 + x1) / 2, y + 0.18, (z0 + z1) / 2, len, 0.7, 0.07, C.pink, ry);
  for (let i = 0; i <= n; i++) {
    const x = x0 + dx * i / n, z = z0 + dz * i / n;
    box(x, y, z, 0.24, 1.2, 0.24, C.palePink, ry);
    cone(V(x, y + 1.2, z), V(0, 1, 0), 0.15, 0.42, C.gold);
    if (i < n) box(x + dx / n / 2, y + 0.28, z + dz / n / 2, len / n - 0.5, 0.5, 0.15, C.jade, ry);
  }
}

// Floor slab with brackets under it and a railing around the open edges (front and both ends).
function balcony(x0: number, x1: number, y: number, z0: number, z1: number, { back = x1, gap }: { back?: number; gap?: [number, number] } = {}) {
  span(x0, x1, y - 0.5, y, z0, z1, C.maroon);
  span(x0 - 0.06, x0, y - 0.22, y - 0.06, z0, z1, C.palePink);
  const n = Math.round((z1 - z0) / 4.4);
  for (let i = 0; i <= n; i++) {
    const z = z0 + 0.3 + (z1 - z0 - 0.6) * i / n;
    box(x0 + 0.05, y - 0.85, z, 0.4, 0.35, 0.55, C.red);
    box(x0 - 0.05, y - 0.68, z, 0.3, 0.16, 0.65, C.blue);
  }
  if (gap) {
    railing(x0 + 0.12, z0, x0 + 0.12, gap[0], y);
    railing(x0 + 0.12, gap[1], x0 + 0.12, z1, y);
  } else railing(x0 + 0.12, z0, x0 + 0.12, z1, y);
  railing(x0, z0 + 0.12, back, z0 + 0.12, y);
  railing(x0, z1 - 0.12, back, z1 - 0.12, y);
}

// A painted wall panel on a west-facing wall at depth x.
function mural(x: number, y: number, z: number, w: number, h: number, seed: number, round?: boolean) {
  box(x - 0.04, y, z, 0.1, h, w, C.gold);
  box(x - 0.08, y + 0.1, z, 0.1, h - 0.2, w - 0.2, PAINT[seed % 4]);
  if (round) {
    put(prim("disc", () => new THREE.CylinderGeometry(1, 1, 1, 10).rotateZ(Math.PI / 2)), x - 0.16, y + h / 2, z, 0.08, h * 0.4, h * 0.4, C.maroon);
    ball(x - 0.2, y + h / 2, z, 0.1, h * 0.25, h * 0.25, DABS[seed % 2], 1);
    return;
  }
  for (let i = 0; i < 4; i++) {
    const t = ((seed + 1) * (i + 2) * 0.37) % 1;
    ball(x - 0.13, y + 0.4 + t * (h - 0.8), z + (i - 1.5) * w * 0.2, 0.06, 0.28, w * 0.1, DABS[(seed + i) % 4]);
  }
}

function mainHall() {
  const mid = -0.3;
  // The back and the sides of the ground floor are not visible in any photo, so they stay plain.
  span(0.6, 31.9, 0, 3.4, -18, 17.4, C.tan);
  for (const z of [-15, -10.5, 10.5, 15]) {
    box(0.55, 1, z, 0.15, 1.6, 2.4, C.dark);
    for (let i = -2; i <= 2; i++) box(0.45, 1, z + i * 0.48, 0.06, 1.6, 0.08, C.tan);
  }
  balcony(-1.2, 31.9, 3.9, -18, 17.4, { back: 4, gap: [-1.4, 4.4] });
  const floors = [
    { y: 3.9, h: 4.6, wall: 2.2, half: 17, col: -0.2, cols: [5.4, 8.6, 12, 15.6] },
    { y: 8.5, h: 4.6, wall: 3.4, half: 14.6, col: 0.9, cols: [3, 7.6, 12.6] },
    { y: 13.1, h: 3.9, wall: 4.2, half: 12.2, col: 1.9, cols: [2.8, 7, 11.2] },
  ];
  floors.forEach(({ y, h, wall, half, col: cx, cols }, level) => {
    span(wall, 30, y, y + h, mid - half, mid + half, C.maroon);
    // painted beam under the floor above
    span(wall - 0.1, wall, y + h - 1.25, y + h - 0.55, mid - half, mid + half, C.darkRed);
    for (let z = mid - half + 0.7, i = 0; z < mid + half - 0.4; z += 0.95, i++) box(wall - 0.16, y + h - 1.12, z, 0.06, 0.45, 0.7, i % 2 ? C.gold : i % 4 ? C.blue : C.green);
    const edges = [...cols.map((c) => mid - c).reverse(), ...cols.map((c) => mid + c)];
    for (const [i, z] of edges.entries()) {
      dragonColumn(cx, y, z, 0.34, h - 0.5, 1.5, Math.PI + (z < mid ? 0.9 : -0.9));
      if (i + 1 < edges.length && i !== cols.length - 1) mural(wall, y + 0.4, (z + edges[i + 1]) / 2, edges[i + 1] - z - 0.9, h - 1.8, i + level, level === 0);
    }
    // central doorway, curtain and, on the top floor, the name plaque
    box(wall - 0.05, y, mid, 0.15, h - 1.6, 4.4, C.dark);
    box(wall - 0.15, y + h - 1.9, mid, 0.12, 0.55, 5.2, C.red);
    for (let i = -4; i <= 4; i++) box(wall - 0.18, y + h - 2.05, mid + i * 0.55, 0.08, 0.18, 0.3, C.gold);
  });
  balcony(0, 31.5, 8.5, -16.3, 15.7, { back: 7 });
  balcony(1.1, 31, 13.1, -14.1, 13.5, { back: 8 });
  span(1.5, 2.1, 16, 17, mid - 12.2, mid + 12.2, C.darkRed);
  box(1.35, 16.05, mid, 0.2, 0.8, 9, C.red);
  for (let i = -8; i <= 8; i++) box(1.22, 16.27, mid + i * 0.48, 0.06, 0.34, 0.26, C.paleGold);

  // Ridge near the front, as seen from the court; the long rear slope is plain.
  const x0 = 0.4, x1 = 30.6, z0 = mid - 13.2, z1 = mid + 13.2, y = 17, rise = 2.6, rx = 7.5;
  const a = mid - 10.8, b = mid + 10.8;
  roof([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], [[rx, a], [rx, a], [rx, b], [rx, b]], y, rise, { lift: 1.7, flare: 0.8, tile: 0.75 });
  ridge(V(rx, y + rise, a), V(rx, y + rise, b), 1.1);
  ridge(V(rx - 0.3, y + rise + 0.6, mid - 6.5), V(rx - 0.3, y + rise + 0.6, mid + 6.5), 0.35);
  span(rx - 0.45, rx - 0.15, y + rise, y + rise + 0.65, mid - 6.5, mid + 6.5, C.blue);
  pearlRidge(rx - 0.3, y + rise + 0.75, mid, 6, 5.2);
  for (const k of [-1, 1]) {
    dragon(rx, y + rise + 0.45, mid + k * 10.6, [0, -k], 3.6);
    crest(V(rx, y + rise + 0.25, mid + k * 6.9), 1.6);
    // eave-corner dragons, part of the skyline in every photo
    dragon(x0 + 0.5, y + 0.7, mid + k * 10, [0, k], 2.8, 0.17);
    dragonColumn(-0.2, 3.9, mid + k * 17.4, 0.22, 4.1, 1.4);
    cyl(0.9, 8.5, mid + k * 14.6, 0.24, 4.1, C.red);
  }
}

function porch() {
  const mid = 1.45;
  // stair up to the first balcony, with the painted ramp in its middle
  for (let i = 0; i < 15; i++) span(-9.4 + i * 0.55, -1.15, i * 0.26, (i + 1) * 0.26, mid - 3, mid + 3, i % 2 ? C.maroon : C.darkRed);
  const a = V(-9.5, 0.3, mid - 1), b = V(-9.5, 0.3, mid + 1), c = V(-1.2, 4.25, mid + 1), d = V(-1.2, 4.25, mid - 1);
  quad(a, b, c, d, C.gold, V(-1, 1, 0));
  const lift = V(-0.04, 0.04, 0);
  quad(...[a, b, c, d].map((p) => p.clone().lerp(V(-5.35, 2.275, mid), 0.18).add(lift)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3], C.blue, V(-1, 1, 0));
  dragon(-6, 2.6, mid, [-1, 0], 2.4);
  for (const k of [-1, 1]) {
    const z = mid + k * 4.5;
    box(-8.9, 0, z, 1.7, 0.9, 1.7, C.jade);
    dragonColumn(-8.9, 0.9, z, 0.62, 5.6, 1.8, Math.PI + k * 0.6);
    cyl(-8.9, 6.3, z, 0.65, 0.5, C.gold, 8, 0.6);
    cyl(-2.2, 3.9, z, 0.35, 3.2, C.red);
    span(-9.2, -1.4, 6.6, 7.2, z - 0.25, z + 0.25, C.red);
    span(-9, -6, 3.9, 4.05, mid + k * 3.1, mid + k * 3.35, C.pink);
    tube([V(-9.4, 0.4, mid + k * 3.15), V(-1.3, 4.6, mid + k * 3.15)], 0.18, 0.18, 4, C.pink);
  }
  span(-9.35, -8.6, 5.9, 7.3, mid - 4.3, mid + 4.3, C.red);
  for (const k of [-1, 0, 1]) {
    mural(-9.38, 6.1, mid + k * 2.75, k ? 2.4 : 1.1, 1, k + 2, false);
    if (!k) box(-9.52, 6.15, mid, 0.08, 0.9, 1, C.red);
  }
  ball(-6, 5.9, mid, 0.5, 0.75, 0.5, C.gold);
  hipRoof(-10.4, -3.2, mid - 5.6, mid + 5.6, 7.3, 1.9, { lift: 1.25, flare: 0.7, tile: 0.55, hip: 0.14 });
  span(-7, -6.6, 8.6, 10, mid - 3.8, mid + 3.8, C.blue);
  ridge(V(-6.8, 9.8, mid - 4), V(-6.8, 9.8, mid + 4), 0.5);
  pearlRidge(-6.8, 10, mid, 4, 3.5);
}

// Three-storey side wing: `door` is the side (±1 in z) that faces the court.
function wing(z0: number, z1: number, door: number) {
  const zm = (z0 + z1) / 2, front = 2.7;
  span(front + 0.6, 31.8, 0, 3.4, z0, z1, C.tan);
  box(front + 0.55, 0.9, zm, 0.15, 1.5, 3, C.dark);
  balcony(front - 1, 31.8, 3.9, z0, z1, { back: 12 });
  span(front + 1, 31.8, 3.9, 8, z0 + 0.4, z1 - 0.4, C.tan);
  balcony(front - 0.4, 31.8, 8.5, z0 + 0.2, z1 - 0.2, { back: 12 });
  span(front + 1.6, 31.8, 8.5, 12, z0 + 0.8, z1 - 0.8, C.tan);
  for (const k of [-1, 0, 1]) {
    const z = zm + k * (z1 - z0) * 0.28;
    for (const [x, y] of [[front + 1, 3.9], [front + 1.6, 8.5]] as const) {
      box(x - 0.05, y, z, 0.1, 1.9, 1.6, C.dark);
      put(prim("disc", () => new THREE.CylinderGeometry(1, 1, 1, 10).rotateZ(Math.PI / 2)), x - 0.05, y + 1.9, z, 0.1, 0.8, 0.8, C.dark);
    }
    mural(front + 1.6, 10.9, z, 2.6, 0.9, k + 1, false);
  }
  for (const z of [z0 + 0.8, z0 + (z1 - z0) / 3, z1 - (z1 - z0) / 3, z1 - 0.8]) {
    cyl(front - 0.2, 3.9, z, 0.2, 4.1, C.red);
    cyl(front + 0.6, 8.5, z, 0.2, 3.5, C.red);
  }
  hipRoof(front - 0.6, 32.4, z0 - 0.9, z1 + 0.9, 11.9, 2.8, { axis: "x", hip: 0.07, lift: 1.3, flare: 0.6, tile: 0.9 });
  dragon(4, 14.8, zm, [1, 0], 3.4);
  // little two-tier canopy on the first balcony, beside the main hall
  const z = door > 0 ? z1 - 2.4 : z0 + 2.4;
  for (const k of [-1, 1]) dragonColumn(1.9, 3.9, z + k * 1.3, 0.16, 2.3, 1.5);
  hipRoof(0.9, 3.9, z - 2.2, z + 2.2, 6.1, 0.6, { lift: 0.5, flare: 0.25, tile: 0.55 });
  hipRoof(1.4, 3.7, z - 1.3, z + 1.3, 7.1, 0.7, { lift: 0.45, flare: 0.2, tile: 0.55 });
}

const hexagon = (x: number, z: number, r: number) => Array.from({ length: 6 }, (_, i): Point => [x + r * Math.cos(i * Math.PI / 3), z + r * Math.sin(i * Math.PI / 3)]);

// The two hexagonal towers by the road: open dragon-column ground floor, six roofs.
function pagoda(x: number, z: number) {
  for (const [r, y] of [[6.7, 0], [6.1, 0.35], [5.5, 0.7]]) cyl(x, y, z, r, 0.35, C.jade, 6);
  for (const [px, pz] of hexagon(x, z, 4.6)) dragonColumn(px, 1.05, pz, 0.32, 3.9, 1.7, Math.atan2(pz - z, px - x));
  cyl(x, 1.05, z, 1.3, 1.3, C.darkRed, 6);
  ball(x, 3, z, 0.7, 0.9, 0.7, C.gold);
  cyl(x, 4.9, z, 4.9, 0.5, C.red, 6);
  let y = 5.3;
  for (let i = 0; i < 6; i++) {
    const r = 6.4 - i * 0.45, top = i === 5;
    roof(hexagon(x, z, r), hexagon(x, z, top ? 0.25 : r - 1.6), y, top ? 2.3 : 0.55, { lift: 0.6, flare: 0.35, tile: top ? 0.8 : 1.1, nu: 3 });
    if (top) break;
    cyl(x, y + 0.4, z, r - 1.6, 1.4, i % 2 ? C.sky : C.jade, 6);
    for (const [px, pz] of hexagon(x, z, r - 1.58)) {
      box(px, y + 0.45, pz, 0.34, 1.3, 0.34, C.red);
    }
    for (const [px, pz] of hexagon(x, z, r - 0.4)) ball(px, y + 0.75, pz, 0.24, 0.3, 0.24, i % 2 ? C.green : C.blue);
    // one painted panel per face
    hexagon(x, z, (r - 1.6) * 0.9).forEach((_, k) => {
      const w = (k + 0.5) * Math.PI / 3, d = (r - 1.6) * Math.cos(Math.PI / 6) + 0.06;
      box(x + Math.cos(w) * d, y + 0.7, z + Math.sin(w) * d, 0.08, 0.75, (r - 1.6) * 0.55, DABS[(i + k) % 4], -w);
    });
    y += 1.6;
  }
  cyl(x, y + 2.2, z, 0.35, 0.5, C.green, 6);
  ball(x, y + 3.05, z, 0.5, 0.5, 0.5, C.gold, 1);
  cone(V(x, y + 3.4, z), V(0, 1, 0), 0.18, 0.9, C.gold);
}

// Bell and drum pavilions flanking the front of the hall.
function pavilion(x: number, z: number, r: number) {
  cyl(x, 0, z, r * 0.8, 0.6, C.jade, 6);
  for (const [px, pz] of hexagon(x, z, r * 0.6)) dragonColumn(px, 0.6, pz, 0.24, 3.6, 1.5, Math.atan2(pz - z, px - x));
  roof(hexagon(x, z, r), hexagon(x, z, r * 0.55), 4.2, 1.1, { lift: 0.8, flare: 0.45, nu: 3 });
  cyl(x, 5, z, r * 0.62, 0.5, C.red, 6);
  for (const [px, pz] of hexagon(x, z, r * 0.52)) dragonColumn(px, 5.5, pz, 0.22, 3.5, 1.5, Math.atan2(pz - z, px - x));
  cyl(x, 6.4, z, 0.85, 1.8, C.gold, 8, 0.55);
  box(x, 8.2, z, 0.2, 0.9, 0.2, C.dark);
  cyl(x, 8.9, z, r * 0.62, 0.5, C.sky, 6);
  roof(hexagon(x, z, r * 0.86), hexagon(x, z, r * 0.45), 9.2, 0.9, { lift: 0.8, flare: 0.4, nu: 3 });
  cyl(x, 9.9, z, r * 0.45, 0.7, C.maroon, 6);
  roof(hexagon(x, z, r * 0.65), hexagon(x, z, 0.2), 10.6, 1.5, { lift: 0.7, flare: 0.35, nu: 3 });
  crest(V(x, 12.2, z), 1.3);
}

// The turquoise pool with its lotus-petal wall and the gilded Na Ja group on three round steps.
function pool(x: number, z: number) {
  const R = 7.5;
  for (let i = 0; i < 40; i++) {
    const w = i / 40 * Math.PI * 2;
    ball(x + Math.cos(w) * (R + 1.3), 0.25, z + Math.sin(w) * (R + 1.3), 0.75, 0.4, 0.75, C.leaf);
  }
  cyl(x, 0, z, R, 0.45, C.water, 36);
  const rim = Array.from({ length: 37 }, (_, i) => V(x + Math.cos(i / 36 * Math.PI * 2) * R, 0.86, z + Math.sin(i / 36 * Math.PI * 2) * R));
  tube(rim, 0.14, 0.14, 4, C.teal);
  for (let i = 0; i < 56; i++) {
    const w = i / 56 * Math.PI * 2, ry = -w;
    const px = x + Math.cos(w) * (R + 0.05), pz = z + Math.sin(w) * (R + 0.05);
    put(prim("petal", () => new THREE.SphereGeometry(1, 5, 3)), px, 0.43, pz, 0.24, 0.44, 0.41, i % 2 ? C.rose : C.pink, ry);
    ball(px + Math.cos(w) * 0.2, 0.42, pz + Math.sin(w) * 0.2, 0.1, 0.22, 0.18, C.palePink);
  }
  for (const [r, y] of [[3.9, 0.4], [3.2, 0.85], [2.5, 1.3]]) {
    cyl(x, y, z, r, 0.45, C.maroon, 24);
    cyl(x, y + 0.39, z, r + 0.08, 0.08, C.gold, 24);
  }
  // gold creatures and attendants standing round the steps
  for (let i = 0; i < 14; i++) {
    const w = i / 14 * Math.PI * 2 + 0.1, c = Math.cos(w), s = Math.sin(w);
    const r = i % 2 ? 3.55 : 2.85, y = i % 2 ? 0.9 : 1.35;
    if (i % 4 === 0) {
      cyl(x + c * r, y, z + s * r, 0.22, 0.85, C.gold, 5, 0.6);
      ball(x + c * r, y + 1.05, z + s * r, 0.17, 0.2, 0.17, C.paleGold);
    } else {
      const p = (d: number, h: number) => V(x + c * (r + d), y + h, z + s * (r + d));
      tube([p(0, 0), p(0.1, 0.45), p(0.35, 0.75), p(0.7, 0.65)], 0.22, 0.1, 4, C.gold);
      dragonHead(p(0.65, 0.75), V(c, 0, s), 0.4);
    }
    if (i % 2 === 0) dragonHead(V(x + c * (R - 0.35), 0.85, z + s * (R - 0.35)), V(-c, 0, -s), 0.6);
  }
  const Y = 1.75;
  // the gilded group is modelled a little large, then shrunk onto the top step
  inside(new THREE.Matrix4().makeTranslation(x, Y, z).scale(V(0.8, 0.8, 0.8)).multiply(new THREE.Matrix4().makeTranslation(-x, -Y, -z)), () => {
    // rolling waves and the ring of dragons that rise behind and beside the child god
    for (let i = 0; i < 16; i++) {
      const w = i / 16 * Math.PI * 2, c = Math.cos(w), s = Math.sin(w);
      const p = (r: number, y: number) => V(x + c * r - s * (2 - r) * 0.5, Y + y, z + s * r + c * (2 - r) * 0.5);
      tube([p(2.25, 0), p(2.1, 0.45), p(1.7, 0.6), p(1.55, 0.35)], 0.2, 0.05, 4, [i % 2 ? C.gold : C.oldGold]);
    }
    cyl(x, Y, z, 1.7, 0.9, C.oldGold, 10, 0.75);
    cyl(x + 0.4, Y + 0.8, z, 0.9, 1.4, C.oldGold, 8, 0.7);
    // angles measured from west (the front), so nothing crosses the face
    [[1.3, 2.1], [1.75, 3.6], [2.45, 4.5], [Math.PI, 5.1], [-2.45, 4.3], [-1.75, 3.3], [-1.3, 1.9]].forEach(([a, h]) => {
      const w = Math.PI + a;
      const p = (da: number, r: number, y: number) => V(x + Math.cos(w + da) * r, Y + y, z + Math.sin(w + da) * r);
      const neck = [p(-0.5, 1.2, 0.5), p(-0.1, 1.7, h * 0.4), p(0.2, 1.05, h * 0.65), p(0.1, 1.35, h * 0.9), p(0, 1.9, h)];
      tube(neck, 0.24, 0.15, 5, [C.oldGold, C.gold]);
      dragonHead(neck[4], V(neck[4].x - x, 0, neck[4].z - z).normalize(), 0.62);
    });
    // Na Ja: seated on the cluster, facing west, ring in hand, two hair knots
    const fx = x - 0.5;
    for (const k of [-1, 1]) tube([V(fx, Y + 1.8, z + k * 0.3), V(fx - 0.9, Y + 2, z + k * 0.65), V(fx - 0.85, Y + 0.9, z + k * 0.55)], 0.34, 0.2, 5, [C.gold]);
    cyl(fx, Y + 1.6, z, 0.68, 1.6, C.paleGold, 8, 0.75);
    box(fx - 0.6, Y + 2, z, 0.2, 0.25, 1.25, C.gold);
    ball(fx, Y + 3.15, z, 0.55, 0.42, 0.9, C.gold);
    ball(fx - 0.15, Y + 3.9, z, 0.5, 0.58, 0.5, C.paleGold, 1);
    for (const k of [-1, 1]) {
      ball(fx, Y + 4.5, z + k * 0.32, 0.21, 0.26, 0.21, C.gold);
      tube([V(fx, Y + 3.1, z + k * 0.7), V(fx - 0.2, Y + 2.4, z + k * 1.1), V(fx - 0.75, Y + 2.8, z + k * 0.7)], 0.24, 0.13, 5, [C.gold]);
    }
    const ring = (r: number) => Array.from({ length: 13 }, (_, i) => V(fx - 0.9, Y + 2.4 + Math.sin(i / 12 * Math.PI * 2) * r, z - 0.95 + Math.cos(i / 12 * Math.PI * 2) * r));
    tube(ring(0.45), 0.08, 0.08, 4, [C.gold]);
    tube([V(fx - 0.5, Y + 1.5, z + 1.2), V(fx - 0.7, Y + 4.8, z + 0.75)], 0.07, 0.07, 4, [C.paleGold]);
    cone(V(fx - 0.7, Y + 4.8, z + 0.75), V(-0.1, 1, -0.1), 0.16, 0.6, C.gold);
    // flame halo
    for (let i = 0; i < 11; i++) {
      const w = (i - 5) * 0.28;
      cone(V(fx + 0.5, Y + 3.6 + Math.cos(w) * 0.75, z + Math.sin(w) * 0.95), V(0.1, Math.cos(w), Math.sin(w)), 0.22, 0.65, C.gold);
    }
  });
}

// A paifang on the road line: five (or three) bays, the roofs stepping up to the middle.
function gate(z: number, bays: number, grand: boolean) {
  const x = -55.6;
  const widths = bays === 5 ? [2.9, 3.2, 4.8, 3.2, 2.9] : [2.2, 3.6, 2.2];
  const heights = grand ? [7.2, 9.6, 12.6, 9.6, 7.2] : bays === 5 ? [5.4, 7.2, 9.2, 7.2, 5.4] : [4.4, 6, 4.4];
  let left = z - widths.reduce((a, b) => a + b, 0) / 2;
  widths.forEach((w, i) => {
    const h = heights[i], zm = left + w / 2;
    for (const e of [left, left + w]) {
      const ph = Math.max(h, heights[e === left ? Math.max(i - 1, 0) : Math.min(i + 1, widths.length - 1)]);
      if (e === left && i) continue;
      box(x, 0, e, 0.9, 1, 0.9, grand ? C.jade : C.stone);
      if (grand) dragonColumn(x, 1, e, 0.3, ph - 1, 2.4);
      else box(x, 1, e, 0.65, ph - 1, 0.65, C.tan);
    }
    // gilded grille, open enough to see through
    for (let b = left + 0.45; b < left + w - 0.3; b += 0.55) box(x, 0, b, 0.08, h * 0.48 + (1 - Math.abs(b - zm) / w) * 0.7, 0.08, C.gold);
    for (const y of [0.25, 1.4, h * 0.42]) box(x, y, zm, 0.1, 0.14, w, C.gold);
    const lintel = h * 0.58;
    span(x - 0.3, x + 0.3, lintel, h - 0.2, left, left + w, grand ? C.sky : C.red);
    for (const f of [-0.34, 0.34]) {
      box(x + f, lintel, zm, 0.06, 0.3, w - 0.5, C.gold);
      box(x + f, h - 1.5, zm, 0.08, 1.05, w * 0.62, C.red);
      for (let k = -1.5; k <= 1.5; k++) box(x + f * 1.14, h - 1.25, zm + k * w * 0.13, 0.06, 0.5, w * 0.08, C.paleGold);
      if (grand) for (let k = 0; k < 5; k++) ball(x + f, lintel + 0.75, zm + (k - 2) * w * 0.17, 0.08, 0.4, 0.25, DABS[(i + k) % 4]);
    }
    for (const f of [-0.55, 0.55]) for (const k of [-0.3, 0.3]) ball(x + f, lintel - 0.35, zm + k * w, 0.26, 0.3, 0.26, C.red);
    const ov = i === (widths.length - 1) / 2 ? 0.9 : 0.35;
    hipRoof(x - 1.4, x + 1.4, left - ov, left + w + ov, h, 1, { lift: 0.9, flare: 0.45, tile: 0.65, hip: 0.18, nu: 3 });
    if (i === (widths.length - 1) / 2) {
      if (grand) {
        span(x - 0.25, x + 0.25, h + 0.8, h + 2.2, zm - 1.7, zm + 1.7, C.red);
        for (const f of [-0.28, 0.28]) box(x + f, h + 1.2, zm, 0.06, 0.6, 2.4, C.gold);
        hipRoof(x - 1.2, x + 1.2, zm - 2.4, zm + 2.4, h + 2.2, 1, { lift: 0.9, flare: 0.45, tile: 0.65, hip: 0.2, nu: 3 });
        pearlRidge(x, h + 3.35, zm, 2.4, 2);
      } else pearlRidge(x, h + 1.15, zm, w / 2, 2);
    } else dragon(x, h + 1.05, zm + Math.sign(zm - z) * w * 0.35, [0, Math.sign(z - zm)], w * 0.75);
    left += w;
  });
}

// Ochre boundary wall with its scalloped top.
function wall(z0: number, z1: number) {
  const x = -56.2, n = Math.max(1, Math.round((z1 - z0) / 3)), w = (z1 - z0) / n;
  span(x - 0.2, x + 0.2, 0, 1.9, z0, z1, C.yellow);
  for (let i = 0; i < n; i++) {
    const z = z0 + (i + 0.5) * w;
    const arc = Array.from({ length: 7 }, (_, k) => V(x, 1.9 + Math.sin(k / 6 * Math.PI) * 0.75, z - w / 2 + k / 6 * w));
    for (let k = 0; k < 6; k++) {
      for (const f of [-0.2, 0.2]) quad(V(x + f, 1.9, arc[k].z), V(x + f, 1.9, arc[k + 1].z), V(x + f, arc[k + 1].y, arc[k + 1].z), V(x + f, arc[k].y, arc[k].z), C.yellow, V(Math.sign(f), 0, 0));
    }
    tube(arc, 0.22, 0.22, 4, C.tan);
    for (const f of [-0.23, 0.23]) box(x + f, 0.7, z, 0.06, 0.7, 1, C.maroon);
  }
}

// The red dragon pole that stands above everything else.
function pole(x: number, z: number) {
  cyl(x, 0, z, 1.2, 1, C.jade, 8);
  cyl(x, 1, z, 0.55, 27, C.red, 8, 0.75);
  const pts = Array.from({ length: 97 }, (_, i) => {
    const t = i / 96, w = t * 11 * Math.PI, r = 0.66 - t * 0.17;
    return V(x + Math.cos(w) * r, 2 + t * 24, z + Math.sin(w) * r);
  });
  tube(pts, 0.17, 0.14, 3, [C.gold, C.green, C.gold]);
  for (let i = 0; i < 5; i++) {
    const w = i * 2.4, y = 9 + i * 4;
    dragon(x + Math.cos(w) * 0.4, y, z + Math.sin(w) * 0.4, [Math.cos(w), Math.sin(w)], 2.7);
  }
  cyl(x, 28, z, 0.75, 0.35, C.gold, 8);
  ball(x, 29.1, z, 0.65, 0.95, 0.65, C.rose, 1);
}

// One-storey tiled hall, ridge along x.
function hall(x0: number, x1: number, z0: number, z1: number, courtZ: number) {
  span(x0 + 0.5, x1 - 0.5, 0, 3.3, z0 + 0.5, z1 - 0.5, C.tan);
  span(x0 + 0.45, x0 + 0.5, 0.4, 2.8, z0 + 1, z1 - 1, C.blue);
  for (let x = x0 + 1; x < x1; x += 3.6) cyl(x, 0, courtZ, 0.2, 3.3, C.red);
  hipRoof(x0 - 0.2, x1 + 0.2, z0 - 0.2, z1 + 0.2, 3.3, 2.3, { axis: "x", hip: 0.08, lift: 0.8, flare: 0.4, tile: 0.9, nu: 3 });
  const zm = (z0 + z1) / 2;
  dragon(x0 + 4, 5.7, zm, [1, 0], 4);
  dragon(x1 - 4, 5.7, zm, [-1, 0], 4);
}

// The two-storey buildings north of the court follow their irregular plan; little of them is visible in photos.
function block(quadRing: Point[], ridgeEnds: [Point, Point]) {
  const ring = quadRing.map(local);
  const cx = ring.reduce((s, p) => s + p[0], 0) / 4, cz = ring.reduce((s, p) => s + p[1], 0) / 4;
  for (let i = 0; i < 4; i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % 4];
    const out = V((ax + bx) / 2 - cx, 0, (az + bz) / 2 - cz);
    const band = (y0: number, y1: number, color: Rgb) => quad(V(ax, y0, az), V(bx, y0, bz), V(bx, y1, bz), V(ax, y1, az), color, out);
    band(0, 3.4, C.tan);
    band(3.4, 4, C.maroon);
    band(4, 7, C.tan);
    band(7, 7.6, C.maroon);
    // face normal of the edge, used to stand the panels just proud of the wall
    const len = Math.hypot(bx - ax, bz - az), ry = Math.atan2(az - bz, bx - ax);
    const nv = V(bz - az, 0, ax - bx).normalize();
    if (nv.dot(out) < 0) nv.negate();
    if (nv.z < 0.7) continue; // only the court side shows in photos; the rest stays plain
    const bays = Math.max(1, Math.round(len / 5));
    for (let k = 0; k < bays; k++) {
      const t = (k + 0.5) / bays, x = ax + (bx - ax) * t + nv.x * 0.08, z = az + (bz - az) * t + nv.z * 0.08;
      box(x, 0.8, z, len / bays - 1.6, 2, 0.1, C.dark, ry);
      box(x, 4.5, z, len / bays - 1, 2, 0.1, PAINT[k % 4], ry);
      cyl(ax + (bx - ax) * k / bays + nv.x * 0.25, 0, az + (bz - az) * k / bays + nv.z * 0.25, 0.22, 7.6, C.red, 6);
    }
  }
  const mids = ridgeEnds.map(([i, j]): Point => [(ring[i][0] + ring[j][0]) / 2, (ring[i][1] + ring[j][1]) / 2]);
  const ends = [0.15, 0.85].map((t): Point => [mids[0][0] + (mids[1][0] - mids[0][0]) * t, mids[0][1] + (mids[1][1] - mids[0][1]) * t]);
  const top = ring.map((_, i) => ends[ridgeEnds[0].includes(i) ? 0 : 1]);
  const eave = ring.map(([x, z]): Point => [x + Math.sign(x - cx) * 0.6, z + Math.sign(z - cz) * 0.6]);
  roof(eave, top, 7.6, 2.8, { lift: 1, flare: 0.5, tile: 1.4, nu: 3 });
  ridge(V(ends[0][0], 10.4, ends[0][1]), V(ends[1][0], 10.4, ends[1][1]), 0.8);
}

// Stone guardians, lions and clipped shrubs along the front of the hall.
function forecourt() {
  for (const [z, color] of [[-16, C.stone], [-9.5, C.stone], [12.5, C.stone], [19, C.stone]] as const) {
    box(-4, 0, z, 1.4, 1, 1.4, C.stone);
    cyl(-4, 1, z, 0.6, 1.9, color, 7, 0.55);
    ball(-4, 3.25, z, 0.35, 0.4, 0.35, C.white);
    ball(-4.4, 2.2, z, 0.16, 0.2, 0.16, C.red);
    tube([V(-4.2, 2.2, z - 0.7), V(-4.2, 4.2, z - 0.35)], 0.08, 0.08, 4, C.white);
  }
  for (const [z, color] of [[-13, C.maroon], [16, C.maroon], [-5.6, C.dark], [8.6, C.stone]] as const) {
    box(-5, 0, z, 1.5, 1.1, 1.3, color);
    ball(-5, 1.7, z, 0.75, 0.65, 0.55, color);
    ball(-5.45, 2.4, z, 0.45, 0.5, 0.45, color, 1);
  }
  for (const z of [-7.5, -6, 10, 11.4]) for (const x of [-8, -6.6]) {
    cyl(x, 0, z, 0.12, 0.6, C.dark, 5);
    ball(x, 0.95, z, 0.75, 0.55, 0.75, C.leaf, 1);
  }
  // gilded incense pagoda between the pool and the road gate
  for (let i = 0; i < 3; i++) {
    const y = i * 1.25, r = 1.5 - i * 0.3;
    cyl(-36, y, 1, r * 0.6, 1, C.gold, 6);
    roof(hexagon(-36, 1, r), hexagon(-36, 1, r * 0.3), y + 0.9, 0.5, { lift: 0.3, flare: 0.15, ridges: false, nu: 2 });
  }
}

export function buildShrine() {
  begin(new THREE.Matrix4().makeRotationY(-TURN).setPosition(PIVOT[0], 0, PIVOT[1]));

  mainHall();
  porch();
  wing(-33.4, -18, 1);
  wing(17.4, 28.6, -1);
  pagoda(-43, -14);
  pagoda(-43, 15.2);
  pavilion(-8.7, -24.3, 5.5);
  pavilion(-8.2, 26.7, 4.3);
  pool(-21, 1.2);
  forecourt();
  gate(1.2, 5, true);
  gate(-33, 5, false);
  gate(37, 3, false);
  wall(-51, -41.6);
  wall(-24.4, -8.8);
  wall(11.2, 32.5);
  wall(41.5, 70);
  pole(-53.4, -21);
  hall(-42, -20, -32, -24, -24.4);
  hall(-45.5, -15, 42.2, 51.5, 42.6);
  // yellow metal awning along the court side of the south hall
  for (let x = -43; x < -17; x += 5) {
    quad(V(x, 3, 42.4), V(x + 4.9, 3, 42.4), V(x + 4.9, 2.5, 39.6), V(x, 2.5, 39.6), C.yellow, V(0, 1, 0));
    quad(V(x, 2.9, 42.4), V(x + 4.9, 2.9, 42.4), V(x + 4.9, 2.4, 39.6), V(x, 2.4, 39.6), C.yellow, V(0, -1, 0));
    box(x, 0, 39.7, 0.14, 2.5, 0.14, C.stone);
  }
  block([RINGS.northWest[0], RINGS.northWest[1], RINGS.northWest[3], RINGS.northWest[4]], [[3, 0], [1, 2]]);
  block([RINGS.northEast[0], RINGS.northEast[1], RINGS.northEast[6], RINGS.northEast[7]], [[0, 1], [2, 3]]);

  return finish();
}
