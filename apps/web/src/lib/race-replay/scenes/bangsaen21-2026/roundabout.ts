// The welcome sign on Bang Saen's roundabout: a giant open scroll. Shapes and lettering follow photos of both faces, and its
// size is judged from the traffic cones and the worker in a photo from December 2026.
import * as THREE from "three";
import type { Decal, GroundAt } from "../scene";
import { ball, begin, box, cyl, finish, inside, prim, put, quad, rgb, type Rgb, V } from "../../solids";

export const ROUNDABOUT = { origin: [100.9156841, 13.2837971] as const };

const C = {
  white: rgb(0xf3efe6), shade: rgb(0xd8d1c4), dark: rgb(0x1f2836), gold: rgb(0xe0a92c), step: rgb(0xd3c6b4), riser: rgb(0xa99a88),
  paving: rgb(0xb5a696), black: rgb(0x2c2b2b), hedge: rgb(0x3f6b2f), navy: rgb(0x1d2c4a),
};
// The front faces the road that comes down to the beach. Local axes: x to the right of somebody reading the front, z towards them.
const FACING = Math.atan2(0.884, -0.469), TURN = new THREE.Matrix4().makeRotationY(FACING);

// The scroll hangs as an arc of a circle: radius of its lower edge, height of the centre, half the angle before the ends curl.
const LOW = 9.64, CENTRE = 12.14, END = THREE.MathUtils.degToRad(37), DEPTH = 0.8;
const degrees = THREE.MathUtils.radToDeg;
const upper = (angle: number) => { const a = Math.abs(degrees(angle)); return a > 19 ? 7.95 : a > 15 ? 7.62 : a > 11 ? 7.3 : 6.6 + 0.5 * (a / 11) ** 2; };
const onArc = (angle: number, radius: number, z: number) => V(radius * Math.sin(angle), CENTRE - radius * Math.cos(angle), z);

/** A band with raised white rims and gold lines, dark on the side `n` points to. Each station: lower corner p, direction x across the band, its width w and depth d. */
interface Station { p: THREE.Vector3; x: THREE.Vector3; n: THREE.Vector3; w: number; d: number }
function band(stations: Station[]) {
  const strip = (a: Station, b: Station, [v0, h0]: number[], [v1, h1]: number[], colour: Rgb, out: THREE.Vector3) => {
    const corner = ({ p, x, n, w, d }: Station, v: number, h: number) => p.clone().addScaledVector(x, v < 0 ? w + v : v).addScaledVector(n, h < 0 ? -d / 2 : d / 2 + h);
    quad(corner(a, v0, h0), corner(b, v0, h0), corner(b, v1, h1), corner(a, v1, h1), colour, out);
  };
  for (let i = 0; i + 1 < stations.length; i++) {
    const a = stations[i], b = stations[i + 1], front = a.n.clone().add(b.n), back = front.clone().negate(), up = a.x, down = up.clone().negate();
    if (a.p.distanceTo(b.p) < 1e-4) {
      // A step in the upper edge.
      const [low, high] = a.w < b.w ? [a, b] : [b, a], side = (high === b ? V(-1, 0, 0) : V(1, 0, 0));
      const corner = (v: number, h: number) => a.p.clone().addScaledVector(a.x, v).addScaledVector(a.n, h);
      quad(corner(low.w, -a.d / 2), corner(high.w, -a.d / 2), corner(high.w, a.d / 2 + 0.1), corner(low.w, a.d / 2 + 0.1), C.white, side);
      continue;
    }
    strip(a, b, [0.5, 0], [-0.3, 0], C.dark, front);
    strip(a, b, [0, 0.1], [0.42, 0.1], C.white, front);
    strip(a, b, [0.42, 0.13], [0.5, 0.13], C.gold, front);
    strip(a, b, [0.5, 0.13], [0.5, 0], C.gold, up);
    strip(a, b, [-0.3, 0.13], [-0.23, 0.13], C.gold, front);
    strip(a, b, [-0.3, 0.13], [-0.3, 0], C.gold, down);
    strip(a, b, [-0.23, 0.1], [-1e-6, 0.1], C.white, front);
    strip(a, b, [0, -1], [0, 0.1], C.shade, down);
    strip(a, b, [-1e-6, -1], [-1e-6, 0.1], C.white, up);
    strip(a, b, [0.12, -1], [-0.12, -1], C.white, back);
    strip(a, b, [0, -1], [0.12, -1], C.gold, back);
    strip(a, b, [-0.12, -1], [-1e-6, -1], C.gold, back);
  }
}

const PROFILE = [[0, 0], [0.62, 0], [0.62, 0.12], [0.42, 0.2], [0.78, 0.36], [1, 0.62], [0.92, 0.9], [0.55, 1.15], [0.5, 1.28], [0.3, 1.4], [0.26, 1.55], [0, 2.1]];
const finial = (x: number, y: number, z: number, size: number) => put(prim("finial", () => new THREE.LatheGeometry(PROFILE.map(([r, h]) => new THREE.Vector2(r, h)), 12)), x, y, z, size, size, size, C.gold);

/** One rolled end: out, forward and back over itself, forward again, and out to the roller. `side` is 1 on the right. */
function curl(side: number) {
  const angle = side * END, foot = onArc(angle, LOW, 0), x = V(-Math.sin(angle), Math.cos(angle), 0), away = V(Math.cos(angle), Math.sin(angle), 0).multiplyScalar(side);
  const path: [number, number][] = [[0, 0], [0.45, 0], [0.9, 0]];
  for (let i = 1; i <= 8; i++) { const turn = -Math.PI / 2 + (i / 8) * Math.PI; path.push([0.9 + 0.55 * Math.cos(turn), 0.55 + 0.55 * Math.sin(turn)]); }
  for (let i = 0; i <= 8; i++) { const turn = -Math.PI / 2 - (i / 8) * Math.PI; path.push([0.3 + 0.5 * Math.cos(turn), 1.6 + 0.5 * Math.sin(turn)]); }
  path.push([0.95, 2.1]);
  const stations = path.map(([a, b], i) => {
    const [a0, b0] = path[Math.max(0, i - 1)], [a1, b1] = path[Math.min(path.length - 1, i + 1)], length = Math.hypot(a1 - a0, b1 - b0);
    const n = away.clone().multiplyScalar(-(b1 - b0) / length).addScaledVector(V(0, 0, 1), (a1 - a0) / length);
    return { p: foot.clone().addScaledVector(away, a).add(V(0, 0, b)), x, n, w: LOW - 7.95, d: i === 0 ? DEPTH : 0.34 };
  });
  band(stations);
  const middle = foot.clone().addScaledVector(away, 1.15).add(V(0, 0, 2.1)).addScaledVector(x, (LOW - 7.95) / 2);
  inside(new THREE.Matrix4().makeBasis(x.clone().cross(V(0, 0, 1)), x, V(0, 0, 1)).setPosition(middle), () => {
    cyl(0, -1.05, 0, 0.33, 2.1, C.white, 16);
    for (const end of [-1.05, -0.72, 0.6, 0.93]) cyl(0, end, 0, 0.39, 0.12, C.gold, 16);
    finial(0, 1.05, 0, 0.36);
    inside(new THREE.Matrix4().makeRotationX(Math.PI), () => finial(0, 1.05, 0, 0.36));
  });
}

function sign() {
  const stops = [19, 15, 11].map(THREE.MathUtils.degToRad), stations: Station[] = [], parts = 48;
  const add = (angle: number, radius: number) => stations.push({ p: onArc(angle, LOW, 0), x: V(-Math.sin(angle), Math.cos(angle), 0), n: V(0, 0, 1), w: LOW - radius, d: DEPTH });
  const angles = [...Array.from({ length: parts + 1 }, (_, i) => -END + (2 * END * i) / parts), ...stops.flatMap((stop) => [-stop, stop])].sort((a, b) => a - b);
  for (const angle of angles) {
    if (stops.includes(Math.abs(angle))) { add(angle, upper(angle - 1e-6)); add(angle, upper(angle + 1e-6)); } else add(angle, upper(angle));
  }
  band(stations);
  curl(1);
  curl(-1);
  // Gold leaf ornament along the lower rim, and the finials on the steps of the upper edge.
  for (let i = -14; i <= 14; i++) {
    const at = onArc((i / 14) * 0.36, LOW - 0.21, DEPTH / 2 + 0.12);
    ball(at.x, at.y, at.z, i % 2 ? 0.13 : 0.18, i % 2 ? 0.08 : 0.13, 0.07, C.gold, 1);
  }
  for (const angle of [-17, -13, 0, 13, 17].map(THREE.MathUtils.degToRad)) {
    const at = onArc(angle, upper(angle), 0), size = angle ? 0.25 : 0.3;
    cyl(at.x, at.y - 0.08, 0, size * 0.9, 0.26, C.white, 12);
    finial(at.x, at.y + 0.18, 0, size);
  }
  for (const side of [-1, 1]) {
    const ring = (y: number, w: number, d: number) => [[-w, d], [w, d], [w, -d], [-w, -d]].map(([x, z]) => V(side * 1.62 + x, y, z));
    for (const [y0, y1, w0, w1, d0, d1] of [[1.42, 2.6, 0.64, 0.5, 0.75, 0.55], [2.6, 3, 0.58, 0.58, 0.62, 0.62]]) {
      const low = ring(y0, w0, d0), high = ring(y1, w1, d1), out = [V(0, 0, 1), V(1, 0, 0), V(0, 0, -1), V(-1, 0, 0)];
      for (let k = 0; k < 4; k++) quad(low[k], low[(k + 1) % 4], high[(k + 1) % 4], high[k], C.white, out[k]);
      quad(low[0], low[1], low[2], low[3], C.shade, V(0, -1, 0));
    }
  }
}

function island(groundAt: GroundAt) {
  // The paving and the kerb lie on the slope of the ground; only the steps and the sign stand level.
  const lie = (x: number, z: number, up: number) => { const world = V(x, 0, z).applyMatrix4(TURN); return V(x, groundAt(world.x, world.z) + up, z); };
  for (let ring = 0; ring < 4; ring++) for (let i = 0; i < 32; i++) {
    const [a, b] = [i, i + 1].map((k) => (k / 32) * 2 * Math.PI), at = (angle: number, r: number) => lie(r * Math.sin(angle), r * Math.cos(angle), 0.16);
    quad(at(a, 2.4 * ring), at(b, 2.4 * ring), at(b, 2.4 * ring + 2.4), at(a, 2.4 * ring + 2.4), C.paving, V(0, 1, 0));
  }
  const disc = (r: number, y0: number, y1: number, colour: Rgb, depth = r, z = 0) => put(prim("disc", () => new THREE.CylinderGeometry(1, 1, 1, 48)), 0, (y0 + y1) / 2, z, r, y1 - y0, depth, colour);
  for (let i = 0; i < 64; i++) {
    const angle = (i / 64) * 2 * Math.PI;
    const { x, y, z } = lie(9.55 * Math.sin(angle), 9.55 * Math.cos(angle), -0.5);
    box(x, y, z, 0.95, 0.75, 0.3, i % 2 ? C.white : C.black, angle);
  }
  // Rounded steps up to the sign.
  for (let i = 0; i < 7; i++) {
    const top = 0.16 + (i + 1) * 0.18, wide = 6.3 - i * 0.56;
    disc(wide, i ? top - 0.18 : -1, top - 0.04, C.riser, wide * 0.95, 0.5);
    disc(wide + 0.05, top - 0.04, top, C.step, wide * 0.95 + 0.05, 0.5);
  }
  for (const [x, y, z, rx, ry] of [[-3.8, 1.1, 1.9, 1, 0.45], [-5.2, 0.55, 2.7, 1.35, 0.5], [3.9, 1.15, 1.9, 1, 0.45], [6, 0.6, 2.5, 1.7, 0.5], [2.9, 1.5, 0.6, 0.5, 0.35], [-2.9, 1.5, 0.6, 0.5, 0.35]]) {
    ball(x, y, z, rx, ry, rx * 0.72, C.hedge, 2);
    cyl(x, 0, z, rx * 0.8, y, C.hedge, 10);
  }
}

/** `groundAt(east, south)`: height of the ground there, in metres from the middle. */
export function buildRoundabout(groundAt: GroundAt) {
  begin(TURN);
  island(groundAt);
  sign();
  return finish();
}

// Unrolled pictures of both faces: how far they reach along the arc and across it, in degrees and metres from the lower edge.
const FRONT = { reach: 22, from: 0.5, to: 2.75 }, BACK = { reach: 36, from: 0.15, to: 2.85 };

/** The gold words on the front and the navy ones on the back, as a thin curved sheet on each face. */
export function buildLettering(): Decal {
  const canvas = document.createElement("canvas"), context = canvas.getContext("2d")!;
  Object.assign(canvas, { width: 2048, height: 1280 });
  const half = canvas.height / 2;
  Object.assign(context, { fillStyle: "#fff", strokeStyle: "#fff", textAlign: "center", textBaseline: "alphabetic" });
  /** `along` in degrees, `up` and `size` in metres; the letters keep their true proportions on the sign. */
  const write = ({ reach, from, to }: typeof FRONT, shift: number, text: string | (() => void), along: number, up: number, size = 0) => {
    const metresAcross = 2 * THREE.MathUtils.degToRad(reach) * (LOW - up), sx = canvas.width / metresAcross, sy = half / (to - from);
    context.save();
    context.translate(canvas.width / 2 + (along / reach) * (canvas.width / 2), shift + half - (up - from) * sy);
    context.scale(sx, sy);
    if (typeof text === "function") text(); else {
      context.scale(size / 100, size / 100);
      context.font = '700 130px "Thonburi", "Noto Sans Thai", system-ui, sans-serif';
      context.fillText(text, 0, 0);
    }
    context.restore();
  };
  write(FRONT, 0, "WELCOME TO BANGSAEN BEACH", 0, 0.62, 0.3);
  write(FRONT, 0, "ด้วยความยินดียิ่ง", 0, 1.03, 0.3);
  write(FRONT, 0, "ขอต้อนรับสู่หาดบางแสน", 0, 1.5, 0.31);
  write(FRONT, 0, "เทศบาลเมืองแสนสุข", 0, 1.98, 0.2);
  write(FRONT, 0, () => { context.beginPath(); context.moveTo(0, -0.42); context.bezierCurveTo(0.2, -0.2, 0.17, 0, 0, 0); context.bezierCurveTo(-0.17, 0, -0.2, -0.2, 0, -0.42); context.fill(); }, 0, 2.25);
  write(BACK, half, "พ.ศ.๒๕๓๖", 0, 0.42, 0.22);
  write(BACK, half, "สามมุขลือนาม", 0, 1.02, 0.34);
  write(BACK, half, "เทศบาล เมืองแสนสุข", 0, 1.62, 0.28);
  write(BACK, half, () => {
    context.lineWidth = 0.05;
    context.beginPath(); context.arc(0, -0.28, 0.2, 0, 7); context.stroke();
    for (let i = 0; i < 4; i++) { const a = (i * Math.PI) / 4; context.beginPath(); context.moveTo(-0.31 * Math.cos(a), -0.28 - 0.31 * Math.sin(a)); context.lineTo(0.31 * Math.cos(a), -0.28 + 0.31 * Math.sin(a)); context.stroke(); }
  }, 0, 2.1);
  for (const [along, upperLine, lowerLine] of [[-24.5, "บางแสนแสนสุข", "ประชาชนสามัคคี"], [24.5, "ข้าวหลามหนองมน", "ประเพณีวันไหล"]] as const) {
    write(BACK, half, upperLine, along, 1.02, 0.3);
    write(BACK, half, lowerLine, along, 0.5, 0.3);
  }

  const positions: number[] = [], normals: number[] = [], colours: number[] = [], uvs: number[] = [], index: number[] = [], parts = 32;
  for (const [{ reach, from, to }, side, colour, v0] of [[FRONT, 1, C.gold, 0.5], [BACK, -1, C.navy, 0]] as const) {
    const first = positions.length / 3;
    for (let i = 0; i <= parts; i++) for (const row of [0, 1]) {
      const at = onArc(side * THREE.MathUtils.degToRad(reach) * ((2 * i) / parts - 1), LOW - (row ? to : from), side * (DEPTH / 2 + 0.03)).applyMatrix4(TURN);
      positions.push(at.x, at.y, at.z);
      normals.push(side * Math.sin(FACING), 0, side * Math.cos(FACING));
      colours.push(...colour);
      uvs.push(i / parts, v0 + row * 0.5);
      if (i < parts && !row) { const a = first + 2 * i; index.push(a, a + 2, a + 3, a, a + 3, a + 1); }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 8;
  return { geometry, texture };
}
