// The bend at the tip of Khao Sam Muk: the rock the road turns around, and the red shrine of Mae Sam Muk at its foot.
// Shapes follow photos from the road; heights are judged from the lamp posts beside the rock.
import * as THREE from "three";
import type { GroundAt } from "../scene";
import { ball, begin, box, crag, cyl, decals, finish, inside, quad, rgb, span, V } from "../../solids";

// `clear`: metres around the origin where the tree data saw the bushes on top of the rock.
export const HEADLAND = { origin: [100.9028799, 13.3172399] as const, clear: [[-9, -17], [8, -17], [10, 9], [-10, 9]] as const };

const C = {
  ochre: rgb(0xb08e5c), tan: rgb(0x9c8566), grey: rgb(0x857b6e), crack: rgb(0x6b5a46), bush: rgb(0x56693a), moss: rgb(0x74793f),
  red: rgb(0xc22b3c), deep: rgb(0x7d1f28), tile: rgb(0xb4472f), cream: rgb(0xe9dfcf), dark: rgb(0x331a1b), white: rgb(0xe8e6e1), gold: rgb(0xe6b62f),
  pink: rgb(0xe2718e), orange: rgb(0xef8a36), stone: rgb(0x9a8c90),
};

// The ridge runs from the tip into the hill, a little east of south. The spire stands towards the hill end.
const ROCK = new THREE.Matrix4().makeRotationY(0.12);
const LEVELS = [
  { y: -5, z: 0, rx: 7.8, rz: 16 }, { y: 0, z: -0.4, rx: 6.9, rz: 14.6 }, { y: 2.4, z: 0.8, rx: 6.4, rz: 12.8 }, { y: 4.6, z: 2, rx: 5.8, rz: 10.6 },
  { y: 6.6, z: 2.8, rx: 5.1, rz: 8.2 }, { y: 8.6, z: 4, rx: 4.5, rz: 5.8 }, { y: 10.4, z: 4.8, rx: 3.7, rz: 4.5 }, { y: 11.6, z: 4.9, rx: 2.8, rz: 3 },
  { y: 13, z: 4.7, rx: 2.5, rz: 2.5 }, { y: 14.6, z: 4.6, rx: 2.3, rz: 2.2 }, { y: 15.8, z: 4.6, rx: 1.5, rz: 1.5 },
];

// The shrine stands along the western road and faces the sea. Local axes: x to the right of somebody looking at its front, z towards them.
const FRONT = [-18, 20.7] as const, SHRINE = (up: number) => new THREE.Matrix4().makeRotationY(Math.atan2(-0.935, -0.354)).setPosition(FRONT[0], up, FRONT[1]);

function elephant(x: number, y: number, z: number, s: number) {
  ball(x, y + 0.95 * s, z, 0.75 * s, 0.5 * s, 0.48 * s, C.white, 2);
  ball(x - 0.85 * s, y + 1.15 * s, z, 0.38 * s, 0.38 * s, 0.34 * s, C.white, 2);
  for (const [dx, dz] of [[-0.45, -0.25], [-0.45, 0.25], [0.45, -0.25], [0.45, 0.25]]) cyl(x + dx * s, y, z + dz * s, 0.16 * s, 0.75 * s, C.white, 8);
  for (const side of [-1, 1]) ball(x - 0.72 * s, y + 1.15 * s, z + side * 0.36 * s, 0.2 * s, 0.3 * s, 0.06 * s, C.white, 1);
  cyl(x - 1.17 * s, y + 0.35 * s, z, 0.1 * s, 0.75 * s, C.white, 8);
}

function shrine() {
  const LEFT = -11, RIGHT = 11, FLOOR = 1.3, EAVE = 3.9, BAY = 2.75;
  span(LEFT, RIGHT, -4, FLOOR, -5.5, 0, C.tile);
  span(-7, 4, -4, FLOOR - 0.45, 0, 0.35, C.stone);
  span(LEFT + 0.2, RIGHT - 0.2, FLOOR, EAVE, -5.5, -3.2, C.dark);
  span(LEFT, LEFT + 0.2, FLOOR, EAVE, -5.5, -3, C.cream);
  span(RIGHT - 0.2, RIGHT, FLOOR, EAVE, -5.5, -0.1, C.cream);
  span(LEFT - 0.5, RIGHT + 0.4, EAVE, EAVE + 0.55, -5.9, 0.6, C.red);
  span(LEFT - 0.45, RIGHT + 0.35, EAVE + 0.55, EAVE + 0.6, -5.85, 0.55, C.deep);
  for (let i = 0; i <= 8; i++) {
    const x = LEFT + 0.15 + i * (BAY - 0.04);
    box(x, FLOOR, -0.18, 0.28, EAVE - FLOOR, 0.28, i % 2 ? C.red : C.cream);
    if (i === 8) break;
    if (i < 2 || i === 5) {
      // Folding gates of thin red bars.
      for (let bar = 1; bar < 12; bar++) box(x + (bar * BAY) / 12, FLOOR, -0.2, 0.07, EAVE - FLOOR - 0.3, 0.06, C.red);
    } else {
      for (const up of [0.35, 0.62, 0.89]) box(x + BAY / 2, FLOOR + up, -0.2, BAY - 0.3, 0.1, 0.1, C.red);
      // Cloth offerings hang from the eave.
      for (let k = 0; k < 6; k++) box(x + 0.5 + k * 0.36, EAVE - 0.35 - (k % 3) * 0.14, -0.25, 0.26, 0.34 + (k % 3) * 0.14, 0.05, [C.pink, C.orange, C.cream, C.gold, C.pink, C.red][k]);
    }
  }
  // Terrace with the white elephant and the steps down at the rock end, and the stair at the other end.
  span(LEFT - 3.2, LEFT, -4, FLOOR - 0.1, -4, 0, C.tile);
  elephant(LEFT - 1.4, FLOOR - 0.1, -0.9, 0.95);
  for (let i = 0; i < 4; i++) span(LEFT - 3.2 - (i + 1) * 0.35, LEFT - 3.2 - i * 0.35, -4, FLOOR - 0.35 - i * 0.28, -3, -0.4, C.tile);
  for (let i = 0; i < 5; i++) span(6.2 + i * 0.4, 6.6 + i * 0.4, -4, FLOOR - 0.15 - i * 0.26, 0, 1.3, C.tile);
  for (const x of [6.1, 7.2, 8.2]) box(x, FLOOR - 0.3 - (x - 6.1) * 0.55, 1.25, 0.1, 1.05, 0.1, C.gold);
}

const spot = (groundAt: GroundAt) => SHRINE(groundAt(...FRONT));

/** `groundAt(east, south)`: height of the ground there, in metres from the middle of the rock. */
export function buildHeadland(groundAt: GroundAt) {
  begin(new THREE.Matrix4());
  inside(ROCK, () => crag(LEVELS, 30, 0.17, (steep, y, luck) => {
    if (y > 5 && steep < 0.5 && luck > 0.25) return luck > 0.5 ? C.bush : C.moss;
    return luck < 0.14 ? C.crack : luck < 0.45 ? C.grey : luck < 0.75 ? C.tan : C.ochre;
  }));
  inside(ROCK, () => { for (const [x, y, z, r] of [[-1.5, 11.5, 2.6, 0.9], [1.8, 11.3, 6.6, 1], [0.3, 15.9, 4.3, 0.8], [-3.4, 7.6, -2.4, 1], [2.9, 7.2, -2.6, 1.1], [-1, 6.4, -5.4, 1.1]]) ball(x, y, z, r, r * 0.6, r, C.bush, 1); });
  inside(spot(groundAt), shrine);
  return finish();
}

/** The name board on the shrine's eave. */
export function buildHeadlandName(groundAt: GroundAt) {
  const { context, stick, finish: done } = decals(1024, 128, spot(groundAt));
  context.fillStyle = "#4a2a20";
  context.fillRect(0, 0, 1024, 128);
  Object.assign(context, { fillStyle: "#f0cf7a", textAlign: "center", textBaseline: "middle", font: '700 92px "Thonburi", "Noto Sans Thai", system-ui, sans-serif' });
  context.fillText("ศาลเจ้าแม่สามมุข", 512, 70);
  stick([0, 0, 1024, 128], V(-2.2, 3.85, 0.64), V(2.2, 3.85, 0.64), V(2.2, 4.4, 0.64), V(-2.2, 4.4, 0.64));
  return done();
}
