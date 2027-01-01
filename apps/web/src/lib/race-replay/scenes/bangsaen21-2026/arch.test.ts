import { afterAll, beforeAll, expect, test } from "bun:test";
import type { BufferGeometry, Object3D } from "three";
import type { SceneKit } from "../scene";

// Bun has no canvas: every drawing call is a no-op, and text has some width.
const context = new Proxy({}, { get: () => () => ({ width: 1 }), set: () => true });
const globals = globalThis as { document?: unknown; window?: unknown };
const before = { document: globals.document, window: globals.window };
beforeAll(() => {
  globals.document = { createElement: () => ({ getContext: () => context }) };
  globals.window = { devicePixelRatio: 2 };
});
afterAll(() => Object.assign(globals, before));

const flat = (geometry: BufferGeometry) => geometry.attributes.position.array as Float32Array;

async function build(archShift: number) {
  const { default: scene } = await import("./index");
  const models: BufferGeometry[] = [], objects: Object3D[] = [];
  const kit: SceneKit = {
    around: () => () => 0,
    stand: (_, geometry) => void models.push(geometry),
    label: (_, decal) => void models.push(decal.geometry),
    add: (_, object) => void objects.push(object),
  };
  const built = scene.build(kit, { archShift, startsAt: 1000 });
  return { scene, built, models, fountains: objects[0] };
}

test("every model has finite geometry and the fountains light three seconds before the start", async () => {
  const { built, models, fountains } = await build(0);
  expect(models.length).toBe(10);
  for (const geometry of models) {
    expect(flat(geometry).length).toBeGreaterThan(0);
    expect(flat(geometry).every(Number.isFinite)).toBe(true);
  }
  built.show(996);
  expect(fountains.visible).toBe(false);
  built.show(997.5);
  expect(fountains.visible).toBe(true);
});

test("the openings are the gaps between the pillars, and the whole arch moves with archShift", async () => {
  const [{ scene, models }, moved] = [await build(0), await build(2)];
  const { at: [east, south], facing, openings } = scene.arch;
  const [cos, sin] = [Math.cos(facing), Math.sin(facing)];
  // The three models before the fountains: arch, words, clocks.
  const arch = flat(models.at(-3)!), shifted = flat(moved.models.at(-3)!);
  const edges = new Set<number>();
  for (let i = 0; i < arch.length; i += 3) {
    const dx = arch[i] - east, dz = arch[i + 2] - south, x = dx * cos - dz * sin, z = dx * sin + dz * cos;
    // Only the pillars and the beam have corners under the beam on its two faces.
    if (Math.abs(arch[i + 1] - 4.05) < 1e-3 && (Math.abs(z) < 1e-3 || Math.abs(z + 1.2) < 1e-3)) edges.add(Math.round(x * 1000) / 1000);
    expect(shifted[i] - arch[i]).toBeCloseTo(2 * cos, 4);
    expect(shifted[i + 2] - arch[i + 2]).toBeCloseTo(-2 * sin, 4);
  }
  const [, leftLeg, leftPillar, rightPillar, rightLeg] = [...edges].sort((a, b) => a - b);
  expect(edges.size).toBe(6);
  expect(openings.flat()).toEqual([leftLeg, leftPillar, rightPillar, rightLeg].map((x) => expect.closeTo(x, 2)));
});
