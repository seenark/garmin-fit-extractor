// Small shapes collected into one vertex-coloured geometry, for the modelled landmarks.
import * as THREE from "three";

export const rgb = (hex) => new THREE.Color(hex).toArray();

let pos, nor, col, frame;

/** Starts a model whose shapes are all moved by `matrix`. */
export function begin(matrix) {
  pos = [];
  nor = [];
  col = [];
  frame = matrix;
}

/** Draws with an extra move inside the current one. */
export function inside(matrix, draw) {
  const whole = frame;
  frame = whole.clone().multiply(matrix);
  draw();
  frame = whole;
}

export function finish() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  geometry.computeBoundingSphere();
  pos = nor = col = null;
  return geometry;
}

export const V = (x, y, z) => new THREE.Vector3(x, y, z);
const m4 = new THREE.Matrix4(), n3 = new THREE.Matrix3(), quat = new THREE.Quaternion(), euler = new THREE.Euler(), v3 = new THREE.Vector3();

function vertex(p, n, color) {
  pos.push(p.x, p.y, p.z);
  nor.push(n.x, n.y, n.z);
  col.push(color[0], color[1], color[2]);
}

// Winding follows `out`, so callers never have to think about vertex order.
const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), fn = new THREE.Vector3();
export function tri(a, b, c, color, out) {
  fn.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a));
  if (fn.lengthSq() < 1e-10) return;
  fn.normalize();
  if (out && fn.dot(out) < 0) { [b, c] = [c, b]; fn.negate(); }
  for (const p of [a, b, c]) vertex(v3.copy(p).applyMatrix4(frame), e1.copy(fn).transformDirection(frame), color);
}
export const quad = (a, b, c, d, color, out) => { tri(a, b, c, color, out); tri(a, c, d, color, out); };

const prims = new Map();
export function prim(key, make) {
  if (!prims.has(key)) { const shape = make(); prims.set(key, shape.index ? shape.toNonIndexed() : shape); }
  return prims.get(key);
}
const local4 = new THREE.Matrix4(), scl = new THREE.Vector3(), at = new THREE.Vector3();
export function put(geo, x, y, z, sx, sy, sz, color, ry = 0, rx = 0, rz = 0) {
  m4.compose(at.set(x, y, z), quat.setFromEuler(euler.set(rx, ry, rz, "YXZ")), scl.set(sx, sy, sz));
  local4.multiplyMatrices(frame, m4);
  n3.getNormalMatrix(local4);
  const p = geo.attributes.position, n = geo.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    vertex(v3.fromBufferAttribute(p, i).applyMatrix4(local4), e1.fromBufferAttribute(n, i).applyMatrix3(n3).normalize(), color);
  }
}

// y is always the bottom of the shape.
export const box = (x, y, z, w, h, d, color, ry) => put(prim("box", () => new THREE.BoxGeometry(1, 1, 1)), x, y + h / 2, z, w, h, d, color, ry);
export const span = (x0, x1, y0, y1, z0, z1, color) => box((x0 + x1) / 2, y0, (z0 + z1) / 2, x1 - x0, y1 - y0, Math.abs(z1 - z0), color);
export const cyl = (x, y, z, r, h, color, seg = 8, top = 1) =>
  put(prim(`cyl${seg},${top}`, () => new THREE.CylinderGeometry(top, 1, 1, seg)), x, y + h / 2, z, r, h, r, color);
export const ball = (x, y, z, rx, ry, rz, color, detail = 0) =>
  put(prim(`ball${detail}`, () => new THREE.IcosahedronGeometry(1, detail)), x, y, z, rx, ry, rz, color);
export const cone = (p, dir, r, h, color) => {
  const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), dir.clone().normalize());
  const e = new THREE.Euler().setFromQuaternion(q, "YXZ");
  put(prim("cone", () => new THREE.ConeGeometry(1, 1, 4, 1, true).translate(0, 0.5, 0)), p.x, p.y, p.z, r, h, r, color, e.y, e.x, e.z);
};

// A tapering tube along a polyline; `colors` may be one colour or a list cycled per segment.
export function tube(points, r0, r1, sides, colors) {
  let ref = V(0, 1, 0);
  const rings = points.map((p, i) => {
    const t = V().subVectors(points[Math.min(i + 1, points.length - 1)], points[Math.max(i - 1, 0)]).normalize();
    const a = V().crossVectors(t, Math.abs(t.dot(ref)) > 0.95 ? V(1, 0, 0) : ref).normalize();
    const b = V().crossVectors(t, a);
    const r = r0 + (r1 - r0) * (i / (points.length - 1));
    return Array.from({ length: sides }, (_, k) => {
      const w = k / sides * Math.PI * 2;
      return p.clone().addScaledVector(a, Math.cos(w) * r).addScaledVector(b, Math.sin(w) * r);
    });
  });
  const out = V();
  for (let i = 0; i + 1 < points.length; i++) {
    const color = typeof colors[0] === "number" ? colors : colors[i % colors.length];
    for (let k = 0; k < sides; k++) {
      const j = (k + 1) % sides;
      out.addVectors(rings[i][k], rings[i][j]).multiplyScalar(0.5).sub(points[i]);
      quad(rings[i][k], rings[i][j], rings[i + 1][j], rings[i + 1][k], color, out);
    }
  }
}

/** A flat-topped block on a ring of [x, z], from y0 up to y1. */
export function prism(ring, y0, y1, side, top) {
  const centre = ring.reduce(([x, z], [px, pz]) => [x + px / ring.length, z + pz / ring.length], [0, 0]);
  ring.forEach(([ax, az], i) => {
    const [bx, bz] = ring[(i + 1) % ring.length];
    quad(V(ax, y0, az), V(bx, y0, bz), V(bx, y1, bz), V(ax, y1, az), side, V((ax + bx) / 2 - centre[0], 0, (az + bz) / 2 - centre[1]));
  });
  for (const face of THREE.ShapeUtils.triangulateShape(ring.map(([x, z]) => new THREE.Vector2(x, z)), [])) tri(...face.map((i) => V(ring[i][0], y1, ring[i][1])), top, V(0, 1, 0));
}

const chance = (a, b, c) => { const value = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453; return value - Math.floor(value); };

/** A craggy rock through stacked oval levels { y, x, z, rx, rz }, lowest first. `paint(steepness 0-1, y, chance 0-1)` gives each face its colour. */
export function crag(levels, sides, rough, paint) {
  const rings = levels.map(({ y, x = 0, z = 0, rx, rz }, k) => Array.from({ length: sides }, (_, i) => {
    const angle = ((i + chance(i, k, 1) * 0.7) / sides) * 2 * Math.PI, reach = 1 + rough * (chance(i, k, 2) * 2 - 1);
    return V(x + Math.sin(angle) * rx * reach, y + (k ? (chance(i, k, 3) - 0.5) * rough * 6 : 0), z + Math.cos(angle) * rz * reach);
  }));
  const face = (a, b, c, k, i) => {
    const middle = a.clone().add(b).add(c).divideScalar(3), low = levels[k], out = middle.clone().sub(V(low.x ?? 0, middle.y - 0.4, low.z ?? 0));
    const slope = V().crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize();
    tri(a, b, c, paint(1 - Math.abs(slope.y), middle.y, chance(i, k, 4)), out);
  };
  for (let k = 0; k + 1 < rings.length; k++) for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    face(rings[k][i], rings[k][j], rings[k + 1][j], k, i);
    face(rings[k][i], rings[k + 1][j], rings[k + 1][i], k, i + 50);
  }
  const top = rings.at(-1), { x = 0, y, z = 0 } = levels.at(-1);
  top.forEach((a, i) => face(a, top[(i + 1) % sides], V(x, y + 0.3, z), levels.length - 1, i));
}

/** Pictures drawn on one canvas and stuck onto flat panels; `turn` moves every panel like the model it belongs to. */
export function decals(width, height, turn = new THREE.Matrix4()) {
  const canvas = document.createElement("canvas"), positions = [], normals = [], colours = [], uvs = [];
  Object.assign(canvas, { width, height });
  const context = canvas.getContext("2d");
  return {
    context,
    /** Shows the canvas area [x, y, w, h] on the panel with these corners: bottom left, bottom right, top right, top left. */
    stick([x, y, w, h], a, b, c, d) {
      const [p, q, r, s] = [a, b, c, d].map((corner) => corner.clone().applyMatrix4(turn));
      const normal = V().crossVectors(q.clone().sub(p), s.clone().sub(p)).normalize();
      const [left, right, low, high] = [x / width, (x + w) / width, 1 - (y + h) / height, 1 - y / height];
      for (const [corner, u, v] of [[p, left, low], [q, right, low], [r, right, high], [p, left, low], [r, right, high], [s, left, high]]) {
        positions.push(corner.x, corner.y, corner.z);
        normals.push(normal.x, normal.y, normal.z);
        colours.push(1, 1, 1);
        uvs.push(u, v);
      }
    },
    finish() {
      const geometry = new THREE.BufferGeometry(), texture = new THREE.CanvasTexture(canvas);
      for (const [name, values, size] of [["position", positions, 3], ["normal", normals, 3], ["color", colours, 3], ["uv", uvs, 2]]) geometry.setAttribute(name, new THREE.Float32BufferAttribute(values, size));
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 8;
      return { geometry, texture };
    },
  };
}
