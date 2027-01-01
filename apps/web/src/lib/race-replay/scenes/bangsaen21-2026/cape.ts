// Laem Thaen, the cape where the road turns to the beach: the plaza, the ASEAN flags on their lawn, both name signs and the
// great rock. Places follow the OSM plan, shapes follow photos taken after the 2021 renovation; the signs are placed by eye.
import * as THREE from "three";
import type { GroundAt } from "../scene";
import { ball, begin, box, crag, cyl, decals, finish, inside, prism, quad, rgb, span, tube, V } from "../../solids";

const SEA_WALL: [number, number][] = [[8, -50.6], [7.1, -46], [8, -44.6], [4.7, -40.9], [1.4, -38.5], [-5.5, -37.3], [-9.5, -34.2], [-14.1, -28.6], [-17.5, -20.8], [-18, -13.7], [-16.2, 8.3], [-14, 23], [-16, 29.8], [-14.9, 39.5], [-12.4, 42.7], [-3.9, 38.7], [5.8, 43.9], [16.7, 46.9]];
const PLAZA: [number, number][] = [...SEA_WALL, [28.5, 42], [30.2, 33.1], [30.4, 21.8], [29.2, 2.2], [28.3, -1], [25, -9.5], [23.9, -47.2], [17.3, -52]];

// `clear`: the tree data is older than the renovation, so its trees on the plaza and along its edge are gone.
export const CAPE: { origin: readonly [number, number]; clear: [number, number][] } = { origin: [100.8976963, 13.3022], clear: [...SEA_WALL, [36, 48], [36, -52], [17.3, -52]] };

const C = {
  paving: rgb(0xcfcbc4), band: rgb(0x96989b), wall: rgb(0xebe8e1), grass: rgb(0x3f8b3b), slope: rgb(0x2f6f30), steel: rgb(0xb9bfc6), black: rgb(0x23262b),
  trunk: rgb(0x8a7660), leaf: rgb(0x3d7a35), frond: rgb(0x58924a), rock: rgb(0xb9a07c), pale: rgb(0xcdb897), shade: rgb(0x8d7a60), red: rgb(0xd3232f),
};
const LAWNS: [[number, number][], number][] = [
  [[[14.2, -6], [19.5, -4.2], [24.1, -3.5], [24.3, -1], [19.5, 0], [14, 2.3]], 0.75],
  [[[8.7, -8.3], [12.6, -6.6], [12.4, 2.8], [8.6, 5.4]], 1.15],
  [[[-2.9, -7.7], [0, -9.9], [3.3, -7], [3.8, 3.2], [0.7, 6.8], [-2, 4.6]], 1.5],
];
// The eight poles on the plan from south to north, with the flags they carry in the photos, upper one first.
const POLES: [number, number, ...Flag[]][] = [[0.5, 1.1, "asean", "brunei"], [-1.1, 0.6, "cambodia", "vietnam"], [0.5, -1.2, "indonesia", "thailand"], [-1.3, -1.8, "singapore"], [0.4, -3.3, "laos"], [-1.3, -4.3, "philippines"], [0.4, -5.1, "malaysia"], [-1.1, -6.3, "myanmar"]];
const MOUND = 2.1, POLE = 10;

const within = (x: number, z: number, ring: [number, number][]) => ring.reduce((inner, [ax, az], i) => { const [bx, bz] = ring[(i + 1) % ring.length]; return (az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax ? !inner : inner; }, false);

// Roadside sign: middle of its foot and the way it faces. Local axes: x to the reader's right, z towards them.
const facing = (x: number, z: number, east: number, south: number, up: number) => new THREE.Matrix4().makeRotationY(Math.atan2(east, south)).setPosition(x, up, z);
type Place = [x: number, z: number, east: number, south: number];
const ROADSIDE: Place = [26.4, -3.8, 0.97, 0.24], BY_ROCK: Place = [8.6, -37.2, 0.7, 0.71], ROCK_AT = [4, -43] as const;

function palm(x: number, z: number, ground: number, height: number, spread: number) {
  const lean = 0.05 * height * Math.sin(x * 7 + z), top = V(x + lean, ground + height, z + lean * 0.5);
  tube([V(x, ground - 0.3, z), V(x + lean * 0.4, ground + height * 0.5, z), top], 0.24, 0.15, 6, C.trunk);
  for (let i = 0; i < 13; i++) {
    const angle = (i / 13) * 2 * Math.PI + x, rise = 0.2 + 0.55 * ((i * 5) % 3) / 2, out = V(Math.cos(angle), 0, Math.sin(angle)), side = V(-out.z, 0, out.x);
    const spine = [0, 0.35, 0.7, 1].map((t) => top.clone().addScaledVector(out, spread * t).add(V(0, spread * (rise * t - (rise + 0.55) * t * t), 0)));
    for (let k = 0; k < 3; k++) for (const way of [-1, 1]) {
      const wide = [0.12, 0.42, 0.34, 0.03].map((w) => w * spread * 0.55), colour = (i + k) % 2 ? C.leaf : C.frond;
      const a = spine[k], b = spine[k + 1], droop = (v: THREE.Vector3, w: number) => v.clone().addScaledVector(side, way * w).add(V(0, -w * 0.5, 0));
      for (const face of [1, -1]) quad(a, b, droop(b, wide[k + 1]), droop(a, wide[k]), colour, V(0, face, 0));
    }
  }
}

function signWall(length: number) {
  span(-length / 2 - 0.4, length / 2 + 0.4, -1, 0.3, -0.9, 0.9, C.wall);
  span(-length / 2, length / 2, 0.3, 1.15, -0.35, 0.35, C.black);
}

/** `groundAt(east, south)`: height of the ground there, in metres from the origin. */
export function buildCape(groundAt: GroundAt) {
  begin(new THREE.Matrix4());
  const CELL = 1.5, lie = (x: number, z: number, up: number) => V(x, groundAt(x, z) + up, z);
  for (let x = -18; x < 31; x += CELL) for (let z = -52; z < 47; z += CELL) {
    if (!within(x + CELL / 2, z + CELL / 2, PLAZA)) continue;
    const band = Math.abs(((x * 0.35 + z + 200) % 9) - 1) < 0.8;
    quad(lie(x, z, 0.14), lie(x + CELL, z, 0.14), lie(x + CELL, z + CELL, 0.14), lie(x, z + CELL, 0.14), band ? C.band : C.paving, V(0, 1, 0));
  }
  SEA_WALL.slice(0, -1).forEach(([ax, az], i) => {
    const [bx, bz] = SEA_WALL[i + 1], length = Math.hypot(bx - ax, bz - az), steps = Math.ceil(length / 4);
    for (let k = 0; k < steps; k++) {
      const t = (k + 0.5) / steps, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      box(x, groundAt(x, z) - 1.2, z, length / steps + 0.15, 1.75, 0.45, C.wall, Math.atan2(-(bz - az), bx - ax));
      box(x, groundAt(x, z) + 1.35, z, length / steps, 0.06, 0.06, C.steel, Math.atan2(-(bz - az), bx - ax));
      box(x, groundAt(x, z) + 0.55, z, 0.06, 0.82, 0.06, C.steel);
    }
  });
  for (const [ring, up] of LAWNS) {
    const middle = ring.reduce(([x, z], [px, pz]) => [x + px / ring.length, z + pz / ring.length], [0, 0]), shrink = (k: number) => ring.map(([x, z]): [number, number] => [middle[0] + (x - middle[0]) * k, middle[1] + (z - middle[1]) * k]);
    prism(shrink(1.06), -2, up - 0.05, C.wall, C.wall);
    prism(shrink(0.98), up - 0.1, up, C.grass, C.grass);
    if (up === 1.5) prism(shrink(0.72), up, MOUND, C.slope, C.grass);
  }
  for (const [x, z] of POLES) { cyl(x, MOUND - 0.3, z, 0.09, POLE + 0.3, C.steel, 8, 0.6); ball(x, MOUND + POLE, z, 0.12, 0.12, 0.12, C.steel, 1); }
  box(3.9, 1.3, -2.3, 0.3, 3, 1, C.black);

  const stone = (_steep: number, _y: number, luck: number) => (luck < 0.2 ? C.shade : luck < 0.6 ? C.rock : C.pale);
  inside(new THREE.Matrix4().makeTranslation(ROCK_AT[0], groundAt(...ROCK_AT), ROCK_AT[1]), () => crag([{ y: -3, rx: 4.4, rz: 3.4 }, { y: 0.4, rx: 4.3, rz: 3.3 }, { y: 2.2, x: -0.2, rx: 4, rz: 3.2 }, { y: 4, x: -0.5, rx: 3.5, rz: 2.8 }, { y: 5.3, x: -0.8, rx: 2.7, rz: 2.2 }, { y: 5.9, x: -1, rx: 1.5, rz: 1.3 }], 15, 0.12, stone));
  inside(facing(...ROADSIDE, groundAt(ROADSIDE[0], ROADSIDE[1])), () => signWall(9.4));
  inside(facing(...BY_ROCK, groundAt(BY_ROCK[0], BY_ROCK[1])), () => {
    signWall(5.6);
    // The red map pin beside the letters.
    for (let i = 0; i < 20; i++) {
      const [a, b] = [i, i + 1].map((k) => (k / 20) * 2 * Math.PI), at = (angle: number, r: number, z: number) => V(-3.5 + r * Math.sin(angle), 2.15 + r * Math.cos(angle), z);
      for (const z of [-0.12, 0.12]) quad(at(a, 0.38, z), at(b, 0.38, z), at(b, 0.8, z), at(a, 0.8, z), C.red, V(0, 0, z));
      quad(at(a, 0.8, -0.12), at(b, 0.8, -0.12), at(b, 0.8, 0.12), at(a, 0.8, 0.12), C.red, V(Math.sin(a), Math.cos(a), 0));
    }
    for (const z of [-0.12, 0.12]) quad(V(-4.18, 1.72, z), V(-3.5, 0.3, z), V(-3.5, 0.3, z), V(-2.82, 1.72, z), C.red, V(0, 0, z));
    for (const z of [-0.12, 0.12]) quad(V(-4.18, 1.72, z), V(-2.82, 1.72, z), V(-3.1, 1.6, z), V(-3.9, 1.6, z), C.red, V(0, 0, z));
  });
  for (const [x, z, height, spread] of [[22.3, -13.5, 4.6, 3.1], [19.5, -19.5, 8.5, 3], [15.5, -27, 9, 3.1], [26.5, 12, 8, 3], [22.5, 19, 9.2, 3.2], [27.5, 26.5, 7.6, 3], [18.5, 28, 8.8, 3.1]]) palm(x, z, groundAt(x, z), height, spread);
  return finish();
}

const star = (context: CanvasRenderingContext2D, x: number, y: number, r: number, points = 5) => {
  context.beginPath();
  for (let i = 0; i < points * 2; i++) { const a = (i * Math.PI) / points - Math.PI / 2, d = i % 2 ? r * (points > 5 ? 0.6 : 0.382) : r; context.lineTo(x + d * Math.cos(a), y + d * Math.sin(a)); }
  context.fill();
};
// Each flag on a 120 x 80 field.
type Bar = (colour: string, from: number, to: number) => void;
type Disc = (colour: string, x: number, y: number, r: number) => void;
type Flag = "asean" | "brunei" | "cambodia" | "vietnam" | "indonesia" | "thailand" | "singapore" | "laos" | "philippines" | "malaysia" | "myanmar";
const FLAGS: Record<Flag, (c: CanvasRenderingContext2D, bar: Bar, disc: Disc) => void> = {
  asean: (c, bar, disc) => { bar("#0a3c8c", 0, 80); disc("#fff", 60, 40, 25); disc("#d9202f", 60, 40, 22); c.strokeStyle = "#f8d312"; c.lineWidth = 2; for (let i = -4; i <= 4; i++) { c.beginPath(); c.moveTo(60 + i * 3.4, 25); c.quadraticCurveTo(60 + i * 0.8, 40, 60 + i * 3.4, 55); c.stroke(); } },
  brunei: (c, bar, disc) => { bar("#f7e017", 0, 80); for (const [colour, low, high] of [["#fff", 0, 30], ["#111", 30, 56]] as const) { c.fillStyle = colour; c.beginPath(); c.moveTo(0, low); c.lineTo(120, low + 26); c.lineTo(120, high + 26); c.lineTo(0, high); c.fill(); } disc("#c8102e", 60, 40, 11); },
  cambodia: (c, bar) => { bar("#032ea1", 0, 80); bar("#e00025", 20, 60); c.fillStyle = "#fff"; c.fillRect(38, 50, 44, 5); for (const [x, top] of [[44, 38], [60, 30], [76, 38]] as const) { c.beginPath(); c.moveTo(x - 6, 50); c.lineTo(x, top); c.lineTo(x + 6, 50); c.fill(); } },
  vietnam: (c, bar) => { bar("#da251d", 0, 80); c.fillStyle = "#ff0"; star(c, 60, 41, 24); },
  indonesia: (c, bar) => { bar("#e70011", 0, 40); bar("#fff", 40, 80); },
  thailand: (c, bar) => { bar("#a51931", 0, 80); bar("#f4f5f8", 13.3, 66.7); bar("#2d2a4a", 26.7, 53.3); },
  singapore: (c, bar, disc) => { bar("#ee2536", 0, 40); bar("#fff", 40, 80); disc("#fff", 24, 20, 14); disc("#ee2536", 30, 20, 13); c.fillStyle = "#fff"; for (let i = 0; i < 5; i++) { const a = (i * 2 * Math.PI) / 5 - Math.PI / 2; star(c, 36 + 7 * Math.cos(a), 21 + 7 * Math.sin(a), 3); } },
  laos: (c, bar, disc) => { bar("#ce1126", 0, 80); bar("#002868", 20, 60); disc("#fff", 60, 40, 16); },
  philippines: (c, bar) => { bar("#0038a8", 0, 40); bar("#ce1126", 40, 80); c.fillStyle = "#fff"; c.beginPath(); c.moveTo(0, 0); c.lineTo(69, 40); c.lineTo(0, 80); c.fill(); c.fillStyle = "#fcd116"; star(c, 23, 40, 13, 8); for (const [x, y] of [[6, 11], [6, 69], [58, 40]] as const) star(c, x, y, 5); },
  malaysia: (c, bar, disc) => { for (let i = 0; i < 14; i++) bar(i % 2 ? "#fff" : "#cc0001", (i * 80) / 14, ((i + 1) * 80) / 14); c.fillStyle = "#010066"; c.fillRect(0, 0, 60, (80 * 8) / 14); disc("#fc0", 24, 23, 15); disc("#010066", 29, 23, 13); c.fillStyle = "#fc0"; star(c, 41, 23, 11, 14); },
  myanmar: (c, bar) => { bar("#fecb00", 0, 26.7); bar("#34b233", 26.7, 53.3); bar("#ea2839", 53.3, 80); c.fillStyle = "#fff"; star(c, 60, 42, 33); },
};

/** The flags and the lettering of both signs. */
export function buildCapePictures(groundAt: GroundAt) {
  const { context, stick, finish: done } = decals(1024, 1024), names = Object.keys(FLAGS) as Flag[], SCALE = 2;
  names.forEach((name, i) => {
    context.save();
    context.translate((i % 4) * 250 + 5, Math.floor(i / 4) * 170 + 5);
    context.scale(SCALE, SCALE);
    context.beginPath();
    context.rect(0, 0, 120, 80);
    context.clip();
    FLAGS[name](context, (colour, from, to) => { context.fillStyle = colour; context.fillRect(0, from, 120, to - from); }, (colour, x, y, r) => { context.fillStyle = colour; context.beginPath(); context.arc(x, y, r, 0, 7); context.fill(); });
    context.restore();
  });
  for (const [x, z, ...flown] of POLES) flown.forEach((name, row) => {
    const i = names.indexOf(name), cell = [(i % 4) * 250 + 5, Math.floor(i / 4) * 170 + 5], top = MOUND + POLE - 0.15 - row * 1.35, PARTS = 5, LONG = 1.75, TALL = 1.17;
    const at = (k: number, up: number) => V(x + 0.28 * Math.sin(k * 1.5 + z) * (k / PARTS), top - up - 0.05 * k, z - 0.1 - (k / PARTS) * LONG);
    for (let k = 0; k < PARTS; k++) {
      const area = [cell[0] + (k / PARTS) * 240, cell[1], 240 / PARTS, 160];
      stick(area, at(k, TALL), at(k + 1, TALL), at(k + 1, 0), at(k, 0));
      // The back of the cloth shows the same flag in reverse.
      stick([area[0] + area[2], area[1], -area[2], area[3]], at(k + 1, TALL), at(k, TALL), at(k, 0), at(k + 1, 0));
    }
  });

  const write = (text: string, x: number, y: number, size: number, colour: string) => {
    Object.assign(context, { fillStyle: colour, textAlign: "center", textBaseline: "alphabetic", font: `700 ${size}px "Thonburi", "Noto Sans Thai", system-ui, sans-serif`, lineWidth: 14, strokeStyle: "#3b4148", lineJoin: "round" });
    context.strokeText(text, x, y);
    context.fillText(text, x, y);
  };
  write("แหลมแท่น", 300, 660, 130, "#f4f6f8");
  write("Laem Thaen", 300, 790, 84, "#dfe4e9");
  context.fillStyle = "#8f959b";
  context.fillRect(640, 560, 230, 230);
  for (const [colour, r] of [["#fff", 104], ["#d9202f", 98]] as const) { context.fillStyle = colour; context.beginPath(); context.arc(755, 675, r, 0, 7); context.fill(); }
  Object.assign(context, { strokeStyle: "#f8d312", lineWidth: 9 });
  for (let i = -4; i <= 4; i++) { context.beginPath(); context.moveTo(755 + i * 14, 612); context.quadraticCurveTo(755 + i * 4, 675, 755 + i * 14, 738); context.stroke(); }

  for (const [place, shift, logo] of [[ROADSIDE, 0.5, true], [BY_ROCK, 0.3, false]] as const) {
    const turn = facing(...place, groundAt(place[0], place[1])), at = (x: number, y: number, z: number) => V(x, y, z).applyMatrix4(turn);
    const panel = (area: number[], x0: number, x1: number, y0: number, y1: number, z: number) => stick(area, at(x0, y0, z), at(x1, y0, z), at(x1, y1, z), at(x0, y1, z));
    panel([0, 520, 600, 190], shift - 2.5, shift + 2.5, 0.85, 2.43, 0.38);
    panel([40, 715, 520, 100], shift - 1.95, shift + 1.95, 0.38, 1.13, 0.37);
    if (logo) { panel([640, 560, 230, 230], -4.6, -3.1, 0.3, 1.8, 0.42); }
  }
  return done();
}
