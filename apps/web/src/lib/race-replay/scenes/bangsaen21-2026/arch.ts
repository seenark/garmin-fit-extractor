// The Bangsaen21 arch of 2026. Start and finish use the same arch, and runners pass it in the same direction both times.
// Shape, words and colours follow photos of that morning; the sponsors' logos are left off.
import * as THREE from "three";
import type { Arch, GroundAt } from "../scene";
import { begin, box, decals, finish, rgb, span, V } from "../../solids";

// Placed so that the recorded track runs through it at the start and at the finish, about 4 m beside the middle of the road.
const AT = [-4.84, 1.96] as const, FACING = Math.atan2(0.626, 0.78);
// The right-hand clock counts from the first gun, 04:00:01 on the left-hand clock in the photos.
const GUN = Date.UTC(2026, 11, 19, 21, 0, 1) / 1000;

const C = { blue: rgb(0x58b4ea), shade: rgb(0x3b93cf), title: rgb(0x1c5fd2), white: rgb(0xf4f7fa), dark: rgb(0x16181d), red: rgb(0xd0333a), steel: rgb(0xaab2ba), orange: rgb(0xe8892b) };
const WIDE = 7.5, LEG = 1.2, UNDER = 4.05, TOP = 5.25, DEEP = 1.2;
const HALF_PILLAR = 0.575;
const CLOCKS = [-3.2, 3.5], BANNERS = [[-10, 3], [-10.4, 10]];

export const ARCH: Arch = { origin: [100.9086402, 13.2923028], at: AT, facing: FACING, openings: [[-WIDE + LEG, -HALF_PILLAR], [HALF_PILLAR, WIDE - LEG]] };

/** The middle of the arch, moved `shift` metres along its x. */
const middle = (shift: number): [number, number] => [AT[0] + shift * Math.cos(FACING), AT[1] - shift * Math.sin(FACING)];

const turn = (groundAt: GroundAt, at: [number, number]) => new THREE.Matrix4().makeRotationY(FACING).setPosition(at[0], groundAt(...at), at[1]);

/** `groundAt(east, south)`: height of the ground there, in metres from the origin. Local axes: x to the reader's right, z the way the race goes. */
export function buildArch(groundAt: GroundAt, shift = 0) {
  const here = middle(shift), place = turn(groundAt, here);
  begin(place);
  const lie = (x: number, z: number) => { const at = V(x, 0, z).applyMatrix4(place); return groundAt(at.x, at.z) - groundAt(...here); };
  for (const [x0, x1] of [[-WIDE, -WIDE + LEG], [-HALF_PILLAR, HALF_PILLAR], [WIDE - LEG, WIDE]]) {
    span(x0, x1, -1, UNDER, -DEEP, 0, C.blue);
    span(x0 - 0.12, x1 + 0.12, -1, 0.3, -DEEP - 0.12, 0.12, C.shade);
  }
  span(-WIDE, WIDE, UNDER, TOP, -DEEP, 0, C.blue);
  span(-2.7, 3.2, UNDER + 0.05, TOP + 0.36, 0, 0.12, C.title);
  for (const x of CLOCKS) {
    span(x - 0.84, x + 0.84, 3.36, 3.94, -0.5, -0.3, C.white);
    for (const side of [-0.6, 0.6]) span(x + side - 0.02, x + side + 0.02, 3.94, UNDER, -0.42, -0.38, C.steel);
  }
  // Red timing mats across the road on both sides of the arch.
  for (const z of [-3.2, 3.8, 4.5]) for (let x = -7; x < 7; x += 1) box(x + 0.5, lie(x + 0.5, z) + 0.06, z, 1, 0.1, 0.22, C.red);
  // The landward side is open in front of the arch, where the tents stood.
  for (const side of [-1, 1]) for (let i = -14; i < (side < 0 ? 15 : 0); i++) {
    const x = side * 8.6, z = i * 2.1 + 1, up = lie(x, z);
    box(x, up + 0.15, z, 0.06, 0.95, 2, i % 4 === 0 ? C.white : C.blue);
    box(x, up, z + 0.95, 0.5, 0.12, 0.08, C.orange);
  }
  for (const [x, z] of BANNERS) box(x + 0.72, lie(x, z), z, 0.07, 5.7, 0.07, C.steel);
  return finish();
}

/** The words on the arch and the banners beside it. */
export function buildArchWords(groundAt: GroundAt, shift = 0) {
  const here = middle(shift), place = turn(groundAt, here), { context, stick, finish: done } = decals(1024, 1024, place);
  /** Bold letters squeezed to `wide` pixels, like the condensed type on the arch. */
  const write = (text: string, x: number, y: number, size: number, wide: number) => {
    context.save();
    context.font = `800 ${size}px "Helvetica Neue", Arial, system-ui, sans-serif`;
    context.translate(x, y);
    context.scale(wide / context.measureText(text).width, 1);
    context.fillText(text, 0, 0);
    context.restore();
  };
  Object.assign(context, { fillStyle: "#fff", strokeStyle: "#fff", textBaseline: "alphabetic", lineJoin: "round" });
  write("BANGSAEN21", 20, 150, 168, 680);
  write("THE FINEST RUNNING EVENT EVER", 20, 222, 64, 680);
  context.fillRect(722, 22, 5, 206);
  context.fillStyle = "#3a3d42";
  context.beginPath(); context.arc(880, 124, 112, 0, 7); context.fill();
  context.lineWidth = 7;
  context.strokeStyle = "#c9ced4";
  context.beginPath(); context.arc(880, 124, 106, 0, 7); context.stroke();
  context.fillStyle = "#e8ebee";
  write("PLATINUM LABEL", 800, 118, 36, 160);
  write("ROAD RACE 2026", 800, 160, 30, 160);
  stick([0, 0, 1000, 248], V(-2.66, UNDER + 0.1, 0.13), V(3.18, UNDER + 0.1, 0.13), V(3.18, TOP + 0.3, 0.13), V(-2.66, TOP + 0.3, 0.13));

  context.fillStyle = context.strokeStyle = "#fff";
  write("12", 40, 440, 190, 200);
  write("YEARS OF", 30, 500, 50, 220);
  write("GREATNESS", 30, 548, 50, 220);
  context.lineWidth = 5;
  context.beginPath();
  for (const [x, y] of [[40, 690], [85, 640], [105, 660], [145, 610], [180, 655], [200, 635], [240, 690]]) context.lineTo(x, y);
  context.stroke();
  stick([20, 270, 240, 440], V(-0.5, 1.9, 0.02), V(0.5, 1.9, 0.02), V(0.5, 3.75, 0.02), V(-0.5, 3.75, 0.02));

  // The banner lies on its side on the sheet and stands up on its pole.
  context.fillStyle = "#2f9fd8";
  context.fillRect(300, 300, 720, 190);
  context.fillStyle = "#fff";
  write("BANGSAEN21", 330, 430, 130, 560);
  write("THE FINEST RUNNING EVENT EVER", 330, 472, 32, 560);
  for (const [x, z] of BANNERS) {
    const up = groundAt(V(x, 0, z).applyMatrix4(place).x, V(x, 0, z).applyMatrix4(place).z) - groundAt(...here), low = up + 0.9, high = up + 5.6;
    for (const way of [1, -1]) {
      const a = x - way * 0.66, b = x + way * 0.66, face = z + way * 0.045;
      stick([300, 300, 720, 190], V(b, low, face), V(b, high, face), V(a, high, face), V(a, low, face));
    }
  }
  return done();
}

const clockTime = (seconds: number) => [Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60].map((value) => String(value).padStart(2, "0")).join(":");

/** Both clocks, and `show(unixSeconds)` to set them: the time of day on the left, the time since the first gun on the right. */
export function buildArchClocks(groundAt: GroundAt, shift = 0) {
  const { context, stick, finish: done } = decals(512, 256, turn(groundAt, middle(shift)));
  CLOCKS.forEach((x, i) => stick([0, i * 128, 512, 128], V(x - 0.78, 3.42, -0.29), V(x + 0.78, 3.42, -0.29), V(x + 0.78, 3.88, -0.29), V(x - 0.78, 3.88, -0.29)));
  const made = done();
  let last: number | null = null;
  return {
    ...made,
    show(unixSeconds: number) {
      const now = Math.floor(unixSeconds);
      if (now === last) return;
      last = now;
      context.fillStyle = "#1a0d0d";
      context.fillRect(0, 0, 512, 256);
      Object.assign(context, { fillStyle: "#ff3b2f", font: '700 104px "Courier New", ui-monospace, monospace', textAlign: "center", textBaseline: "middle" });
      [clockTime(now + 7 * 3600), clockTime(Math.max(0, now - GUN))].forEach((text, i) => context.fillText(text, 256, i * 128 + 68));
      made.texture.needsUpdate = true;
    },
  };
}

// For how many seconds the fountains on the beam burn. In the photos they go off at each wave's gun; here they greet this runner, lit LEAD seconds before the start line.
const BURN = 12, LEAD = 3;

/** The fountains of sparks and their lit smoke, and `show(unixSeconds)`: every spark's place follows from the time alone. */
export function buildArchFountains(groundAt: GroundAt, shift: number, startsAt: number) {
  const place = turn(groundAt, middle(shift)), from: number[] = [], seeds: number[] = [];
  for (let i = 0; i < 11; i++) for (let j = 0; j < 320; j++) {
    from.push(...V(-6.9 + i * 1.38, TOP + 0.05, -DEEP / 2).applyMatrix4(place).toArray());
    seeds.push(Math.random(), Math.random(), Math.random(), j < 36 ? 1 : 0);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(from, 3));
  geometry.setAttribute("seed", new THREE.Float32BufferAttribute(seeds, 4));
  const material = new THREE.ShaderMaterial({
    uniforms: { age: { value: 0 }, density: { value: 1 } },
    vertexShader: `uniform float age, density; attribute vec4 seed; varying float glow, old, smoke;
      void main() {
        smoke = seed.w;
        float life = mix(0.95, 2.4, smoke) * (0.65 + 0.35 * seed.z), beat = age / life + seed.x, flown = fract(beat) * life, left = age - flown;
        vec2 dice = fract(sin(vec2(floor(beat) * 12.99 + seed.x * 78.2, floor(beat) * 39.3 + seed.y * 11.1)) * 43758.5);
        float rise = mix((7.0 + 3.4 * seed.y) * flown - 4.9 * flown * flown, 2.5 * flown, smoke);
        float wide = sqrt(dice.y) * mix(0.9, 0.35, smoke) * flown;
        vec4 seen = modelViewMatrix * vec4(position + vec3(cos(dice.x * 6.283) * wide, rise, sin(dice.x * 6.283) * wide), 1.0);
        gl_Position = projectionMatrix * seen;
        old = flown / life;
        gl_PointSize = density * max(1.4, mix(0.085, 0.9 + 1.1 * flown, smoke) * 650.0 / -seen.z);
        glow = step(0.0, left) * step(left, ${BURN.toFixed(1)}) * mix(1.0 - old * old, 0.3 * smoothstep(0.0, 0.12, old) * (1.0 - old), smoke);
      }`,
    fragmentShader: `varying float glow, old, smoke;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0, soft = max(0.0, 1.0 - r);
        vec3 spark = mix(vec3(1.0, 0.96, 0.82), vec3(1.0, 0.58, 0.2), old);
        gl_FragColor = vec4(mix(spark * smoothstep(1.0, 0.3, r), vec3(1.0, 0.88, 0.76) * soft * soft, smoke) * glow, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return {
    points,
    show(unixSeconds: number) {
      const age = unixSeconds - (startsAt - LEAD);
      points.visible = age > 0 && age < BURN + 2.4;
      material.uniforms.age.value = age;
      material.uniforms.density.value = window.devicePixelRatio;
    },
  };
}
