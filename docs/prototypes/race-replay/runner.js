// The runner's body in two styles on one skeleton and one running motion: the Rocketbox model with repainted clothes, and a
// cartoon modelled here. Both wear the same look.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { clone } from "three/addons/utils/SkeletonUtils.js";

export const LOOK = { style: "real", skin: "#dba379", shirt: "#e8481c", shorts: "#1e2134", shoes: "#fad63c", head: "short" };

/* ---------- Rocketbox: clothes and skin repainted on its textures ---------- */

const luma = (pixels, i) => 0.3 * pixels[i] + 0.59 * pixels[i + 1] + 0.11 * pixels[i + 2];
const bytes = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Returns a function that repaints the material's texture; folds and shading stay. `mask`: red shirt, green shorts, blue shoes. */
function painter(material, mask) {
  const { width, height } = material.map.image, canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  let area = null;
  if (mask) {
    context.drawImage(mask, 0, 0, width, height);
    area = context.getImageData(0, 0, width, height).data;
  }
  context.clearRect(0, 0, width, height);
  context.drawImage(material.map.image, 0, 0);
  const original = context.getImageData(0, 0, width, height).data;
  material.map = material.map.clone();
  material.map.source = new THREE.TextureSource(canvas);

  const parts = [0, 1, 2, 3].map(() => ({ light: 0, size: 0, colour: [0, 0, 0] }));
  const part = new Uint8Array(width * height).fill(4), weight = new Float32Array(width * height);
  for (let p = 0; p < part.length; p++) {
    const i = 4 * p, light = luma(original, i);
    const worn = area ? [0, 1, 2].findIndex((channel) => area[i + channel] > 128) : -1;
    const isSkin = original[i] > original[i + 1] && original[i + 1] > original[i + 2] && original[i] - original[i + 2] > 24;
    if (worn < 0 && !isSkin) continue;
    part[p] = worn < 0 ? 3 : worn;
    weight[p] = worn < 0 ? THREE.MathUtils.smoothstep(light, 48, 96) : 1;
    const sum = parts[part[p]];
    sum.light += light * weight[p];
    sum.size += weight[p];
    for (let c = 0; c < 3; c++) sum.colour[c] += original[i + c] * weight[p];
  }
  return ({ shirt, shorts, shoes, skin }) => {
    const picture = new ImageData(new Uint8ClampedArray(original), width, height), pixels = picture.data;
    const colours = [shirt, shorts, shoes, skin].map(bytes);
    for (let p = 0; p < part.length; p++) {
      if (part[p] > 3) continue;
      const i = 4 * p, { light, size, colour } = parts[part[p]], shade = (luma(original, i) * size) / light;
      // Skin is tinted, so lips and cheeks keep their own hue; clothes take the new colour outright.
      const painted = [0, 1, 2].map((c) => (part[p] === 3 ? (original[i + c] * colours[3][c] * size) / colour[c] : colours[part[p]][c] * shade));
      // Too bright for the screen: dim all three channels together, or the hue turns green.
      const fit = Math.min(1, 250 / Math.max(...painted));
      for (let c = 0; c < 3; c++) pixels[i + c] = original[i + c] + (painted[c] * fit - original[i + c]) * weight[p];
    }
    context.putImageData(picture, 0, 0);
    material.map.needsUpdate = true;
  };
}

/* ---------- cartoon: solids blended around the bones, then meshed ---------- */

const { min, max, hypot, sqrt } = Math;
const smoothMin = (a, b, k) => { const h = max(0, k - Math.abs(a - b)) / k; return min(a, b) - (h * h * k) / 4; };

/** A limb from a to b with a radius at each end, `wide` times wider than deep. */
function limb(bone, a, b, ra, rb, wide = 1) {
  const bx = (b.x - a.x) / wide, by = b.y - a.y, bz = b.z - a.z, length = bx * bx + by * by + bz * bz;
  return { bone, at: (x, y, z) => {
    const px = (x - a.x) / wide, py = y - a.y, pz = z - a.z, h = min(1, max(0, (px * bx + py * by + pz * bz) / length));
    return hypot(px - bx * h, py - by * h, pz - bz * h) - (ra + (rb - ra) * h);
  } };
}
function egg(bone, c, rx, ry, rz) {
  return { bone, at: (x, y, z) => {
    const px = x - c.x, py = y - c.y, pz = z - c.z, k = hypot(px / rx, py / ry, pz / rz), g = hypot(px / (rx * rx), py / (ry * ry), pz / (rz * rz));
    return g < 1e-6 ? -min(rx, ry, rz) : (k * (k - 1)) / g;
  } };
}

/** Naive surface nets: one vertex in each cell the surface crosses, pulled onto the surface. */
const CORNERS = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => [n & 1, (n >> 1) & 1, n >> 2]);
const EDGES = CORNERS.flatMap((a) => [0, 1, 2].filter((axis) => !a[axis]).map((axis) => [a, a.map((value, i) => (i === axis ? 1 : value))]));
function mesh(solid, low, high, cell) {
  const nx = Math.ceil((high.x - low.x) / cell) + 1, ny = Math.ceil((high.y - low.y) / cell) + 1, nz = Math.ceil((high.z - low.z) / cell) + 1;
  const field = new Float32Array(nx * ny * nz), id = (i, j, k) => i + nx * (j + ny * k);
  // Blocks far from the surface take one value, which skips most of the work.
  const BLOCK = 6, far = cell * BLOCK * 1.5;
  for (let bk = 0; bk < nz; bk += BLOCK) for (let bj = 0; bj < ny; bj += BLOCK) for (let bi = 0; bi < nx; bi += BLOCK) {
    const middle = solid(low.x + (bi + BLOCK / 2) * cell, low.y + (bj + BLOCK / 2) * cell, low.z + (bk + BLOCK / 2) * cell), empty = Math.abs(middle) > far;
    for (let k = bk; k < min(nz, bk + BLOCK); k++) for (let j = bj; j < min(ny, bj + BLOCK); j++) for (let i = bi; i < min(nx, bi + BLOCK); i++) {
      field[id(i, j, k)] = empty ? middle : solid(low.x + i * cell, low.y + j * cell, low.z + k * cell);
    }
  }
  const positions = [], normals = [], index = [], vertex = new Int32Array(field.length).fill(-1), corners = CORNERS.map((corner) => id(...corner));
  const e = cell * 0.25;
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const base = id(i, j, k);
    let below = 0;
    for (let n = 0; n < 8; n++) if (field[base + corners[n]] < 0) below++;
    if (below === 0 || below === 8) continue;
    let sx = 0, sy = 0, sz = 0, crossings = 0;
    for (const [a, b] of EDGES) {
      const fa = field[base + id(...a)], fb = field[base + id(...b)];
      if (fa < 0 === fb < 0) continue;
      const t = fa / (fa - fb);
      sx += a[0] + (b[0] - a[0]) * t; sy += a[1] + (b[1] - a[1]) * t; sz += a[2] + (b[2] - a[2]) * t;
      crossings++;
    }
    let x = low.x + (i + sx / crossings) * cell, y = low.y + (j + sy / crossings) * cell, z = low.z + (k + sz / crossings) * cell, gx, gy, gz;
    for (let pass = 0; pass < 2; pass++) {
      gx = solid(x + e, y, z) - solid(x - e, y, z); gy = solid(x, y + e, z) - solid(x, y - e, z); gz = solid(x, y, z + e) - solid(x, y, z - e);
      const size = hypot(gx, gy, gz) || 1;
      gx /= size; gy /= size; gz /= size;
      if (pass) break;
      const step = max(-cell / 2, min(cell / 2, solid(x, y, z)));
      x -= gx * step; y -= gy * step; z -= gz * step;
    }
    vertex[id(i, j, k)] = positions.length / 3;
    positions.push(x, y, z);
    normals.push(gx, gy, gz);
  }
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const inside = field[id(i, j, k)] < 0;
    for (const [next, a, b, c] of [
      [id(i + 1, j, k), id(i, j - 1, k), id(i, j - 1, k - 1), id(i, j, k - 1)],
      [id(i, j + 1, k), id(i, j, k - 1), id(i - 1, j, k - 1), id(i - 1, j, k)],
      [id(i, j, k + 1), id(i - 1, j, k), id(i - 1, j - 1, k), id(i, j - 1, k)],
    ]) {
      if (inside === field[next] < 0) continue;
      const quad = [vertex[id(i, j, k)], vertex[a], vertex[b], vertex[c]];
      if (!inside) quad.reverse();
      index.push(quad[0], quad[1], quad[2], quad[0], quad[2], quad[3]);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(index);
  return geometry;
}

// Cartoon proportions: each bone keeps its direction and takes this share of its real length.
const SHORTER = [[/Spine|Neck$/, 0.84], [/Thigh|Clavicle|UpperArm/, 0.95], [/Calf|Foot$/, 0.74], [/Forearm|Hand$/, 0.8]];

function buildCartoon(model, clip, paint) {
  const body = clone(model), bones = new Map();
  body.traverse((part) => { if (part.isBone) bones.set(part.name.replace("Bip01_", ""), part); });
  const meshes = [];
  body.traverse((part) => { if (part.isMesh) meshes.push(part); });
  meshes.forEach((part) => part.removeFromParent());
  for (const [name, bone] of bones) bone.position.multiplyScalar(SHORTER.find(([pattern]) => pattern.test(name))?.[1] ?? 1);

  // The hips come down by what the legs lost, and the bounce shrinks with them.
  const hips = body.getObjectByName("Bip01"), run = clip.clone(), track = run.tracks.find(({ name }) => name === "Bip01.position");
  const ankle = 10, lower = (y) => ankle + (y - ankle) * 0.74;
  for (let i = 1; i < track.values.length; i += 3) track.values[i] = lower(track.values[i]);
  hips.position.y = lower(hips.position.y);
  body.updateMatrixWorld(true);
  const p = (name, x = 0, y = 0, z = 0) => new THREE.Vector3().setFromMatrixPosition(bones.get(name).matrixWorld).add(new THREE.Vector3(x, y, z));
  const sides = ["L", "R"], sign = { L: 1, R: -1 };

  const skull = p("Head", 0, 0.2, 0.02), face = (x, y, z) => skull.clone().add(new THREE.Vector3(x, y, z));
  const dome = (grow) => egg("Head", skull, 0.212 + grow, 0.222 + grow, 0.215 + grow);
  const torso = (grow) => [
    limb("Spine1", p("Pelvis", 0, 0.04), p("Spine2", 0, -0.02, 0.01), 0.108 + grow, 0.126 + grow, 1.24),
    limb("Spine2", p("Spine2", 0, -0.02, 0.01), p("Neck", 0, -0.07), 0.126 + grow, 0.096 + grow, 1.42),
  ];
  const arms = sides.flatMap((s) => [
    limb(`${s}_UpperArm`, p(`${s}_UpperArm`, -0.02 * sign[s]), p(`${s}_Forearm`), 0.056, 0.045),
    limb(`${s}_Forearm`, p(`${s}_Forearm`), p(`${s}_Hand`), 0.046, 0.037),
    egg(`${s}_Hand`, p(`${s}_Hand`).lerp(p(`${s}_Forearm`), -0.28), 0.053, 0.056, 0.053),
  ]);
  const legs = sides.flatMap((s) => [
    limb(`${s}_Thigh`, p(`${s}_Thigh`), p(`${s}_Calf`), 0.092, 0.062),
    limb(`${s}_Calf`, p(`${s}_Calf`), p(`${s}_Calf`, 0, -0.1, -0.016).lerp(p(`${s}_Foot`), 0.25), 0.06, 0.064),
    limb(`${s}_Calf`, p(`${s}_Calf`, 0, -0.1, -0.016).lerp(p(`${s}_Foot`), 0.25), p(`${s}_Foot`), 0.064, 0.042),
  ]);
  const feet = (grow) => sides.flatMap((s) => [
    limb(`${s}_Foot`, p(`${s}_Foot`, 0, -0.038, -0.022), p(`${s}_Toe0`, -0.012 * sign[s], 0.052, 0), 0.062 + grow, 0.06 + grow, 1.06),
    limb(`${s}_Toe0`, p(`${s}_Toe0`, -0.012 * sign[s], 0.052, -0.01), p(`${s}_Toe0`, -0.006 * sign[s], 0.046, 0.05), 0.061 + grow, 0.052 + grow, 1.12),
  ]);

  const union = (solids, k) => (x, y, z) => { let d = 9; for (const { at } of solids) d = k ? smoothMin(d, at(x, y, z), k) : min(d, at(x, y, z)); return d; };
  const smoothMax = (a, b) => -smoothMin(-a, -b, 0.014);
  const cut = (solid, ...others) => (x, y, z) => { let d = solid(x, y, z); for (const other of others) d = smoothMax(d, -other(x, y, z)); return d; };
  const keep = (solid, ...others) => (x, y, z) => { let d = solid(x, y, z); for (const other of others) d = smoothMax(d, other(x, y, z)); return d; };

  const parts = [];
  /** One smooth part: its solid, the solids that carry it on the bones, and its paint. */
  function add(name, material, solid, carriers, cell, centre, room = carriers.every(({ bone }) => bone === "Head") ? 0.42 : 0.34) {
    const low = new THREE.Vector3(9, 9, 9), high = low.clone().negate();
    for (const at of centre ? [centre] : carriers.map(({ bone }) => p(bone))) { low.min(at); high.max(at); }
    const geometry = mesh(solid, low.subScalar(room), high.addScalar(room), cell), { position } = geometry.attributes;
    const joints = new Uint16Array(position.count * 4), weights = new Float32Array(position.count * 4);
    for (let v = 0; v < position.count; v++) {
      const near = new Map();
      for (const { bone, at } of carriers) near.set(bone, min(near.get(bone) ?? 9, at(position.getX(v), position.getY(v), position.getZ(v))));
      const nearest = min(...near.values());
      const pulls = [...near].map(([bone, d]) => [order.indexOf(bones.get(bone)), Math.exp(-(d - nearest) / 0.016)]).sort((a, b) => b[1] - a[1]).slice(0, 4);
      const sum = pulls.reduce((total, [, pull]) => total + pull, 0);
      pulls.forEach(([joint, pull], i) => { joints[4 * v + i] = joint; weights[4 * v + i] = pull / sum; });
    }
    geometry.setAttribute("skinIndex", new THREE.BufferAttribute(joints, 4));
    geometry.setAttribute("skinWeight", new THREE.BufferAttribute(weights, 4));
    const part = new THREE.SkinnedMesh(geometry, material);
    part.name = name;
    parts.push(part);
  }
  const order = [...bones.values()];

  const neck = limb("Neck", p("Neck", 0, -0.05), p("Head", 0, 0.06), 0.06, 0.056);
  const ears = sides.map((s) => egg("Head", face(0.212 * sign[s], -0.035, -0.005), 0.03, 0.045, 0.036));
  const nose = egg("Head", face(0, -0.045, 0.212), 0.024, 0.02, 0.024);
  const flesh = [...torso(0), ...arms, ...legs, neck];
  add("skin", paint.skin, union(flesh, 0.035), flesh, 0.025);
  add("face", paint.skin, union([dome(0), ...ears, nose], 0.03), [dome(0)], 0.022, skull);

  // A running singlet: wide armholes and a scooped neck.
  const singlet = [...torso(0.016), limb("Pelvis", p("Pelvis", 0, 0.1), p("Pelvis", 0, -0.02), 0.13, 0.15, 1.2)];
  const holes = sides.map((s) => egg("Spine2", p(`${s}_UpperArm`, 0.022 * sign[s], 0.012), 0.088, 0.128, 0.2).at);
  const hem = p("Pelvis").y - 0.012;
  add("shirt", paint.shirt, cut(keep(union(singlet, 0.09), (x, y) => hem - y), ...holes, egg("Spine2", p("Neck", 0, 0.015, 0.02), 0.098, 0.115, 0.15).at), singlet, 0.018);

  const hems = Object.fromEntries(sides.map((s) => {
    const a = p(`${s}_Thigh`), down = p(`${s}_Calf`).sub(a), length = down.length();
    down.divideScalar(length);
    return [s, (x, y, z) => (x - a.x) * down.x + (y - a.y) * down.y + (z - a.z) * down.z - length * 0.6];
  }));
  const seat = limb("Pelvis", p("Pelvis", 0, 0.065), p("Pelvis", 0, -0.005), 0.122, 0.13, 1.2);
  const cuffs = sides.map((s) => limb(`${s}_Thigh`, p(`${s}_Thigh`, 0, -0.02), p(`${s}_Calf`), 0.112, 0.116));
  add("shorts", paint.shorts, union([seat, ...cuffs.map((cuff, i) => ({ at: keep(cuff.at, hems[sides[i]]) }))], 0.02), [seat, ...cuffs], 0.02);

  const socks = sides.map((s) => limb(`${s}_Foot`, p(`${s}_Foot`, 0, -0.03), p(`${s}_Foot`, 0, 0.055).lerp(p(`${s}_Calf`), 0.06), 0.05, 0.05));
  add("socks", paint.white, union(socks), socks, 0.022);
  const shoe = union(feet(0), 0.02), floor = 0.034;
  add("shoes", paint.shoes, keep(shoe, (x, y) => floor - y), feet(0), 0.018);
  add("soles", paint.white, keep(union(feet(0.008), 0.02), (x, y) => y - floor, (x, y) => 0.002 - y), feet(0), 0.018);

  // Hair grows over the crown and the back; the front line rises over the forehead.
  const front = (x, y, z) => (z - skull.z) * 0.9 - (y - skull.y) * 0.62 - 0.03;
  const nape = (x, y) => skull.y - 0.125 - y;
  const crown = keep(dome(0.022).at, front, nape);
  const tufts = [[0.05, 0.19, 0.115, 0.06], [-0.06, 0.185, 0.115, 0.058], [0.125, 0.15, 0.08, 0.05], [-0.01, 0.218, 0.0, 0.07]];
  add("hair", paint.hair, union([{ at: crown }, ...tufts.map(([x, y, z, r]) => egg("Head", face(x, y, z), r * 1.35, r * 0.72, r * 1.1))], 0.035), [dome(0)], 0.021, skull);
  add("tied", paint.hair, union([{ at: crown }, limb("Head", face(0, 0.1, -0.215), face(0, 0.075, -0.265), 0.045, 0.06), limb("Head", face(0, 0.075, -0.265), face(0, -0.12, -0.315), 0.066, 0.026)], 0.03), [dome(0)], 0.021, skull);
  const brow = (x, y, z) => skull.y + 0.035 - 0.1 * (z - skull.z) - y;
  add("under", paint.hair, keep(crown, (x, y) => y - skull.y - 0.06), [dome(0)], 0.022, skull);
  const peak = egg("Head", face(0, 0.075, 0.235), 0.165, 0.016, 0.135);
  add("cap", paint.shirt, union([{ at: keep(dome(0.034).at, brow) }, peak, egg("Head", face(0, 0.258, 0), 0.022, 0.012, 0.022)], 0.012), [dome(0)], 0.019, skull);
  // The face is drawn on the head's surface: eyes, and a smile.
  const onFace = (x, y) => face(x, y, 0.215 * sqrt(1 - (x / 0.212) ** 2 - (y / 0.222) ** 2));
  const smile = [-0.045, -0.023, 0, 0.023, 0.045].map((x) => onFace(x, -0.105 + 9 * x * x));
  const features = [...sides.map((s) => egg("Head", onFace(0.076 * sign[s], 0.005), 0.022, 0.036, 0.016)), ...smile.slice(1).map((to, i) => limb("Head", smile[i], to, 0.0065, 0.0065))];
  add("eyes", paint.ink, union(features), [dome(0)], 0.008, face(0, -0.04, 0.19), 0.13);

  const skeleton = new THREE.Skeleton(order), root = new THREE.Group();
  for (const part of parts) { root.add(part); part.bind(skeleton, new THREE.Matrix4()); }
  body.add(root);
  return { body, run };
}

const WORN = { short: ["hair"], tied: ["tied"], cap: ["under", "cap"] }, HEADWEAR = Object.values(WORN).flat();

export async function loadRunner() {
  const [model, mask] = await Promise.all([new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync("/runner/runner.glb"), new THREE.ImageLoader().loadAsync("/runner/mask.png")]);
  const clip = model.animations.find(({ name }) => name === "run");
  const textured = [];
  model.scene.traverse((part) => { if (part.isMesh) textured.push(part.material); });
  const painters = textured.map((material) => painter(material, material.name === "body" ? mask : null));
  // The runner is never lost in the dark: a little of the texture glows, more at night.
  for (const material of textured) { material.emissiveMap = material.map; material.emissive.set("#ffffff"); material.roughness = 0.85; }

  const paint = Object.fromEntries(["skin", "shirt", "shorts", "shoes", "white", "hair", "ink"].map((name) => [name, new THREE.MeshStandardMaterial({ roughness: 0.62 })]));
  const plain = (name, colour) => { paint[name].color.set(colour); paint[name].emissive.set(colour); };
  plain("white", "#f4f1ea");
  plain("hair", "#3a2a24");
  plain("ink", "#1b1a22");

  let cartoon = null, look = LOOK, glow = 0.1;
  const figures = [];
  function dressFigure(figure) {
    const drawn = look.style === "cartoon";
    if (!figure.bodies[look.style]) {
      const source = drawn ? cartoon : { body: model.scene, run: clip }, object = clone(source.body), mixer = new THREE.AnimationMixer(object);
      object.traverse((part) => {
        if (!part.isMesh) return;
        part.frustumCulled = false;
        part.castShadow = true;
        if (figure.material) part.material = figure.material;
      });
      mixer.clipAction(source.run).play();
      figure.bodies[look.style] = { object, mixer };
      figure.object.add(object);
    }
    for (const [style, { object }] of Object.entries(figure.bodies)) object.visible = style === look.style;
    if (drawn) figure.bodies.cartoon.object.traverse((part) => { if (HEADWEAR.includes(part.name)) part.visible = WORN[look.head].includes(part.name); });
  }

  return {
    /** A body to place in a scene; `material` replaces all of its own. */
    figure(material) {
      const figure = { object: new THREE.Group(), bodies: {}, material };
      figures.push(figure);
      dressFigure(figure);
      return { object: figure.object, pose: (seconds) => figure.bodies[look.style].mixer.setTime(seconds) };
    },
    wear(next) {
      look = next;
      if (look.style === "cartoon") {
        cartoon ??= buildCartoon(model.scene, clip, paint);
        for (const name of ["skin", "shirt", "shorts", "shoes"]) plain(name, look[name]);
      } else painters.forEach((repaint) => repaint(look));
      figures.forEach(dressFigure);
      this.glow(glow);
    },
    /** How much the runner shines by itself, 0-1. */
    glow(strength) {
      glow = strength;
      for (const material of [...textured, ...Object.values(paint)]) material.emissiveIntensity = strength;
    },
  };
}
