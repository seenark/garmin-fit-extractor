// The 3D part of the replay, drawn by three.js inside the MapLibre canvas: the runner, the rival, and the trees and buildings at
// their measured places and heights, lit by the real sun. World axes: x east, y up, z south, in metres.
import type { CustomLayerInterface, Map as MapLibreMap, MercatorCoordinate } from "maplibre-gl";
import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import type { Avatar } from "./runner";
import type { LonLat, RaceScene, Ring, SceneKit } from "./scenes/scene";

type Colour = readonly [number, number, number];
type HeightAt = (lon: number, lat: number) => number;

/** Trees and buildings are culled in squares of this many metres. */
const CELL = 250;
const FAR = 1500, NEAR = 260;
const RAD = Math.PI / 180;

/** Where and how large one figure is drawn. */
export interface Figure { lon: number; lat: number; up: number; facing: number; scale: number; pixels: number; hidden: boolean }

export interface Scenery {
  runner: Figure;
  rival: Figure;
  /** Seconds of running the legs have done. */
  stride: number;
  unixSeconds: number;
  /** Sky, horizon and light of the sun: red, green, blue from 0 to 255. */
  sky: Colour;
  horizon: Colour;
  sunlight: Colour;
  /** Degrees; `sunSeen` is the apparent altitude. */
  sunAltitude: number;
  sunSeen: number;
  sunAzimuth: number;
  sunStrength: number;
  sidereal: number;
  /** Metres around the runner that cast shadows. */
  reach: number;
}

export interface World {
  layer: CustomLayerInterface;
  update(scenery: Scenery): void;
  /** Where a place lands on the picture last drawn, as shares of its width and height. */
  project(place: LonLat, up: number): readonly [number, number];
  triangles(): number;
  dispose(): void;
}

/** Heights from the map's own elevation tiles, for objects outside the view. */
export async function loadHeights(read: (z: number, x: number, y: number) => Promise<ArrayBuffer | undefined>, zoom: number, [west, south, east, north]: readonly [number, number, number, number]): Promise<HeightAt> {
  const n = 2 ** zoom, size = 512;
  const tileX = (lon: number) => ((lon + 180) / 360) * n;
  const tileY = (lat: number) => ((1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2) * n;
  const tiles = new Map<string, Float32Array>(), jobs: Promise<void>[] = [];
  for (let x = Math.floor(tileX(west)); x <= Math.floor(tileX(east)); x++) {
    for (let y = Math.floor(tileY(north)); y <= Math.floor(tileY(south)); y++) {
      jobs.push((async () => {
        const bytes = await read(zoom, x, y);
        if (!bytes) return;
        const image = await createImageBitmap(new Blob([bytes]), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
        const data = pixels(image);
        tiles.set(`${x}/${y}`, Float32Array.from({ length: size * size }, (_, i) => data[4 * i]! * 256 + data[4 * i + 1]! + data[4 * i + 2]! / 256 - 32768));
      })());
    }
  }
  await Promise.all(jobs);
  return (lon, lat) => {
    const x = tileX(lon), y = tileY(lat), tile = tiles.get(`${Math.floor(x)}/${Math.floor(y)}`);
    if (!tile) return 0;
    const px = (x % 1) * size, py = (y % 1) * size, i = Math.floor(px), j = Math.floor(py), u = px - i, v = py - j;
    const at = (a: number, b: number) => tile[Math.min(size - 1, b) * size + Math.min(size - 1, a)]!;
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
  };
}

function pixels(image: ImageBitmap): Uint8ClampedArray {
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, image.width, image.height);
  image.close();
  return data;
}

/** The colour of the satellite image at a place. */
async function loadColours(url: string, corners: RaceScene["satelliteCorners"]): Promise<(lon: number, lat: number) => THREE.Color> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`satellite ${response.status}`);
  const image = await createImageBitmap(await response.blob()), { width, height } = image, data = pixels(image);
  const [[west, north], , [east, south]] = corners, mercator = (lat: number) => Math.asinh(Math.tan(lat * RAD));
  return (lon, lat) => {
    const x = Math.floor(((lon - west) / (east - west)) * width), y = Math.floor(((mercator(north) - mercator(lat)) / (mercator(north) - mercator(south))) * height);
    const i = 4 * (Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x)));
    return new THREE.Color().setRGB(data[i]! / 255, data[i + 1]! / 255, data[i + 2]! / 255, THREE.SRGBColorSpace);
  };
}

// Crown clumps of the unit tree (height 1, crown radius 1): x, y, z, radius.
const CLUMPS = [[0, 0.68, 0, 0.7], [0.5, 0.58, 0.14, 0.5], [-0.4, 0.6, 0.38, 0.5], [-0.22, 0.56, -0.5, 0.5], [0.2, 0.8, -0.12, 0.46]] as const;

function treeGeometry(clumps: readonly (readonly [number, number, number, number])[], trunk: boolean): THREE.BufferGeometry {
  const parts = clumps.map(([x, y, z, radius]) => {
    const ball = mergeVertices(new THREE.IcosahedronGeometry(radius, 1).deleteAttribute("uv").deleteAttribute("normal")).scale(1, 0.42, 1).translate(x, y, z);
    ball.computeVertexNormals();
    return ball;
  });
  if (trunk) parts.push(mergeVertices(new THREE.CylinderGeometry(0.05, 0.08, 0.5, 6, 1, true).translate(0, 0.25, 0).deleteAttribute("uv")));
  parts.forEach((part, i) => {
    const position = part.getAttribute("position"), colours: number[] = [];
    for (let v = 0; v < position.count; v++) {
      const light = 0.42 + 0.58 * THREE.MathUtils.smoothstep(position.getY(v), 0.36, 0.95);
      colours.push(...(i < clumps.length ? [light, light, light] : [0.75, 0.5, 0.42]));
    }
    part.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  });
  return mergeGeometries(parts);
}

interface Solid { position: number[]; normal: number[]; color: number[] }

/** One building as walls and a roof, appended to a cell's arrays. */
function raise({ position, normal, color }: Solid, outline: [number, number][], base: number, top: number, wall: THREE.Color, roof: THREE.Color): void {
  const area = outline.reduce((sum, [x, z], i) => { const [nx, nz] = outline[(i + 1) % outline.length]!; return sum + x * nz - nx * z; }, 0);
  const ring = area > 0 ? [...outline].reverse() : outline;
  const push = (x: number, y: number, z: number, nx: number, ny: number, nz: number, colour: THREE.Color, shade: number) => {
    position.push(x, y, z);
    normal.push(nx, ny, nz);
    color.push(colour.r * shade, colour.g * shade, colour.b * shade);
  };
  ring.forEach(([ax, az], i) => {
    const [bx, bz] = ring[(i + 1) % ring.length]!, length = Math.hypot(bx - ax, bz - az) || 1, nx = -(bz - az) / length, nz = (bx - ax) / length;
    for (const [x, y, z] of [[ax, base, az], [bx, base, bz], [bx, top, bz], [ax, base, az], [bx, top, bz], [ax, top, az]] as const) push(x, y, z, nx, 0, nz, wall, y === base ? 0.6 : 1);
  });
  for (const triangle of THREE.ShapeUtils.triangulateShape(ring.map(([x, z]) => new THREE.Vector2(x, -z)), [])) for (const i of triangle) push(ring[i]![0], top, ring[i]![1], 0, 1, 0, roof, 1);
}

const within = (x: number, z: number, ring: Ring) => ring.reduce((inside, [ax, az], i) => {
  const [bx, bz] = ring[(i + 1) % ring.length]!;
  return (az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax ? !inside : inside;
}, false);

interface Cell {
  centre: THREE.Vector3;
  trees: { point: THREE.Vector3; height: number; radius: number; colour: THREE.Color }[];
  solid: Solid;
  full?: THREE.InstancedMesh;
  simple?: THREE.InstancedMesh;
  block?: THREE.Mesh;
}

export type Trees = readonly (readonly [lon: number, lat: number, height: number, radius: number])[];
export type Buildings = readonly (readonly [height: number, outline: LonLat[]])[];
/** Right ascension and declination in degrees, and magnitude. */
export type Stars = readonly (readonly [number, number, number])[];

export async function createWorld({ map, Mercator, origin, height: heightAt, scene, trees, buildings, stars, avatar, run }: {
  map: MapLibreMap;
  Mercator: typeof MercatorCoordinate;
  origin: LonLat;
  height: HeightAt;
  scene: RaceScene;
  trees: Trees;
  buildings: Buildings;
  stars: Stars;
  avatar: Avatar;
  run: { archShift: number; startsAt: number };
}): Promise<World> {
  const start = Mercator.fromLngLat([origin[0], origin[1]]), unit = start.meterInMercatorCoordinateUnits();
  const place = ([lon, lat]: LonLat, up = 0) => { const point = Mercator.fromLngLat([lon, lat]); return new THREE.Vector3((point.x - start.x) / unit, up, (point.y - start.y) / unit); };
  const colourAt = await loadColours(scene.files.satellite, scene.satelliteCorners);

  const world = new THREE.Scene();
  const skyLight = new THREE.HemisphereLight(0xffffff, 0x8a8378, 1), sun = new THREE.DirectionalLight(0xffffff, 1);
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.05;
  world.add(skyLight, sun, sun.target);

  // Anything between the camera and the runner opens up, so the runner is never hidden.
  const hero = { value: new THREE.Vector3(0, 0, -10) };
  const cutaway = <M extends THREE.Material>(material: M): M => {
    material.onBeforeCompile = (shader) => {
      shader.uniforms.hero = hero;
      shader.fragmentShader = `uniform vec3 hero;\n${shader.fragmentShader}`.replace("#include <emissivemap_fragment>", "totalEmissiveRadiance *= diffuseColor.rgb;").replace("#include <clipping_planes_fragment>", `#include <clipping_planes_fragment>
        {
          vec3 seen = -vViewPosition, axis = normalize(hero);
          float reach = length(hero), along = dot(seen, axis), gap = max(2.4, reach * 0.09);
          float solid = max(smoothstep(gap * 0.7, gap * 1.5, length(seen - axis * along)), smoothstep(reach - 1.5, reach + 0.3, along));
          if (solid < fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;
        }`);
    };
    return material;
  };

  /* ---------- the scene's own models ---------- */
  const lacquer = cutaway(new THREE.MeshLambertMaterial({ vertexColors: true, emissive: "#ffffff" }));
  const inks: THREE.MeshLambertMaterial[] = [];
  const stand = (at: LonLat, geometry: THREE.BufferGeometry, material: THREE.Material) => {
    const model = new THREE.Mesh(geometry, material);
    model.position.copy(place(at, heightAt(at[0], at[1])));
    model.castShadow = model.receiveShadow = true;
    world.add(model);
    return model;
  };
  const kit: SceneKit = {
    around([lon, lat]) {
      const eastward = unit * 360, northward = eastward * Math.cos(lat * RAD), level = heightAt(lon, lat);
      return (east, south) => heightAt(lon + east * eastward, lat - south * northward) - level;
    },
    stand: (at, geometry) => { stand(at, geometry, lacquer); },
    label(at, { geometry, texture }) {
      const ink = cutaway(new THREE.MeshLambertMaterial({ vertexColors: true, emissive: "#ffffff", map: texture, transparent: true, depthWrite: false }));
      inks.push(ink);
      stand(at, geometry, ink).castShadow = false;
    },
    add(at, object) {
      object.position.copy(place(at, heightAt(at[0], at[1])));
      world.add(object);
    },
  };
  const built = scene.build(kit, run);

  /* ---------- trees and buildings, in cells ---------- */
  const cleared = scene.cleared.map(({ origin: at, trees: wood, buildings: plans }) => ({ at: place(at), wood, plans }));
  const cells = new Map<string, Cell>();
  const cellAt = (point: THREE.Vector3): Cell => {
    const i = Math.floor(point.x / CELL), j = Math.floor(point.z / CELL), key = `${i},${j}`;
    let cell = cells.get(key);
    if (!cell) cells.set(key, cell = { centre: new THREE.Vector3((i + 0.5) * CELL, 0, (j + 0.5) * CELL), trees: [], solid: { position: [], normal: [], color: [] } });
    return cell;
  };
  for (const [lon, lat, height, radius] of trees) {
    const point = place([lon, lat], heightAt(lon, lat));
    if (cleared.some(({ at, wood }) => wood && within(point.x - at.x, point.z - at.z, wood))) continue;
    cellAt(point).trees.push({ point, height, radius, colour: colourAt(lon, lat) });
  }
  const white = new THREE.Color("#efe8dc");
  for (const [height, outline] of buildings) {
    const low = Math.min(...outline.map(([lon, lat]) => heightAt(lon, lat)));
    const ring = outline.map((corner): [number, number] => { const point = place(corner); return [point.x, point.z]; });
    const middle = ring.reduce<[number, number]>(([x, z], [px, pz]) => [x + px / ring.length, z + pz / ring.length], [0, 0]);
    if (cleared.some(({ at, plans }) => plans?.some((plan) => within(middle[0] - at.x, middle[1] - at.z, plan)))) continue;
    // The roof takes its colour from the satellite image; the walls are not in any data and stay plain.
    const roof = colourAt(outline.reduce((sum, [lon]) => sum + lon, 0) / outline.length, outline.reduce((sum, [, lat]) => sum + lat, 0) / outline.length);
    raise(cellAt(new THREE.Vector3(ring[0]![0], 0, ring[0]![1])).solid, ring, low - 1, low + height, white, roof.lerp(white, 0.35));
  }
  const leaves = cutaway(new THREE.MeshLambertMaterial({ vertexColors: true })), plaster = cutaway(new THREE.MeshLambertMaterial({ vertexColors: true }));
  const fullTree = treeGeometry(CLUMPS, true), simpleTree = treeGeometry([[0, 0.66, 0, 0.92]], false), green = new THREE.Color("#5f9150"), dummy = new THREE.Object3D();
  for (const cell of cells.values()) {
    if (cell.trees.length) {
      const full = cell.full = new THREE.InstancedMesh(fullTree, leaves, cell.trees.length), simple = cell.simple = new THREE.InstancedMesh(simpleTree, leaves, cell.trees.length);
      cell.trees.forEach(({ point, height, radius, colour }, i) => {
        dummy.position.copy(point);
        dummy.rotation.y = (point.x * 12.9898 + point.z * 78.233) % (2 * Math.PI);
        dummy.scale.set(radius, height, radius);
        dummy.updateMatrix();
        full.setMatrixAt(i, dummy.matrix);
        full.setColorAt(i, colour.lerp(green, 0.65).offsetHSL(0, 0, ((Math.abs(point.x * 7.13 + point.z * 3.7) % 1) - 0.5) * 0.06));
      });
      simple.instanceMatrix = full.instanceMatrix;
      simple.instanceColor = full.instanceColor;
      for (const mesh of [full, simple]) { mesh.castShadow = mesh.receiveShadow = true; mesh.computeBoundingSphere(); world.add(mesh); }
    }
    if (cell.solid.position.length) {
      const geometry = new THREE.BufferGeometry();
      for (const name of ["position", "normal", "color"] as const) geometry.setAttribute(name, new THREE.Float32BufferAttribute(cell.solid[name], 3));
      cell.block = new THREE.Mesh(geometry, plaster);
      cell.block.castShadow = cell.block.receiveShadow = true;
      world.add(cell.block);
    }
    cell.trees = [];
    cell.solid = { position: [], normal: [], color: [] };
  }

  /* ---------- runners ---------- */
  const spirit = new THREE.MeshStandardMaterial({ color: "#cfc3ff", emissive: "#7a63e6", emissiveIntensity: 0.7, transparent: true, opacity: 0.62, roughness: 0.5 });
  // Drawn on the ground first, over the terrain whatever its depth; the opaque pass with its own blending keeps them under the
  // models. The canvas keeps its own alpha: a hole in it would let the page shine through.
  const onGround = <M extends THREE.Material>(material: M): M => Object.assign(material, {
    transparent: false, depthTest: false, depthWrite: false, blending: THREE.CustomBlending,
    blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
  const spot = document.createElement("canvas");
  spot.width = spot.height = 64;
  const spotContext = spot.getContext("2d")!, fade = spotContext.createRadialGradient(32, 32, 0, 32, 32, 32);
  fade.addColorStop(0, "rgba(8,10,28,0.75)");
  fade.addColorStop(1, "rgba(8,10,28,0)");
  spotContext.fillStyle = fade;
  spotContext.fillRect(0, 0, 64, 64);
  const spotMaterial = onGround(new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(spot) }));
  const figure = ({ object, pose }: ReturnType<Avatar["figure"]>, ringColour: string) => {
    const holder = new THREE.Group();
    const contact = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.7).rotateX(-Math.PI / 2), spotMaterial);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.72, 0.86, 48).rotateX(-Math.PI / 2), onGround(new THREE.MeshBasicMaterial({ color: ringColour })));
    contact.renderOrder = -9;
    ring.renderOrder = -8;
    holder.add(object, contact, ring);
    world.add(holder);
    return { holder, pose, ring };
  };
  const runner = figure(avatar.figure(), "#ffffff"), rival = figure(avatar.figure(spirit), "#a996ff");
  const put = ({ holder, pose, ring }: typeof runner, { lon, lat, up, facing, scale, hidden }: Figure, stride: number) => {
    holder.visible = !hidden;
    if (hidden) return;
    holder.position.copy(place([lon, lat], up));
    // The model faces south (+z); `facing` is clockwise from north.
    holder.rotation.y = Math.PI - facing;
    holder.scale.setScalar(scale);
    ring.visible = scale > 1.3;
    pose(stride);
  };

  /* ---------- shadows on the map's ground ---------- */
  const STEPS = 40;
  const carpetMaterial = onGround(new THREE.ShadowMaterial({ color: "#141a3c", opacity: 0.42 }));
  const carpet = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, STEPS, STEPS).rotateX(-Math.PI / 2), carpetMaterial);
  carpet.renderOrder = -10;
  carpet.receiveShadow = true;
  carpet.frustumCulled = false;
  world.add(carpet);
  const flat = Float32Array.from(carpet.geometry.getAttribute("position").array);
  const layCarpet = ({ lon, lat }: Figure, reach: number) => {
    const centre = place([lon, lat]), position = carpet.geometry.getAttribute("position");
    const eastward = unit * 360, northward = eastward * Math.cos(lat * RAD);
    for (let i = 0; i < position.count; i++) {
      const dx = flat[3 * i]! * 2 * reach, dz = flat[3 * i + 2]! * 2 * reach;
      position.setXYZ(i, centre.x + dx, heightAt(lon + dx * eastward, lat - dz * northward), centre.z + dz);
    }
    position.needsUpdate = true;
  };

  // The sun, larger than life, at the far end of the depth range: land, trees and buildings stand in front of it.
  const discMaterial = new THREE.ShaderMaterial({
    uniforms: { towards: { value: new THREE.Vector3() }, strength: { value: 0 }, risen: { value: 0 } },
    vertexShader: `uniform vec3 towards; varying vec2 at;
      void main() {
        at = position.xy;
        vec4 centre = viewMatrix * vec4(cameraPosition + towards * 1000.0, 1.0);
        centre.xy += position.xy * 460.0;
        gl_Position = projectionMatrix * centre;
        gl_Position.z = gl_Position.w * 0.99999;
      }`,
    fragmentShader: `uniform float strength, risen; varying vec2 at;
      void main() {
        float r = length(at);
        vec3 glow = vec3(1.0, 0.56, 0.28) * pow(max(0.0, 1.0 - r), 2.2) * 0.55 * strength + vec3(1.0, 0.8, 0.5) * exp(-r * r * 90.0) * 0.6 * strength;
        gl_FragColor = vec4(glow + vec3(1.0, 0.95, 0.82) * risen * smoothstep(0.052, 0.046, r), 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const disc = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), discMaterial);
  disc.frustumCulled = false;
  disc.renderOrder = -20;
  world.add(disc);

  // The real night sky: stars by right ascension and declination, turned to the runner's place and time.
  const starMaterial = new THREE.ShaderMaterial({
    uniforms: { sidereal: { value: 0 }, latitude: { value: 0 }, strength: { value: 0 }, density: { value: 1 } },
    vertexShader: `uniform float sidereal, latitude, strength, density; attribute float magnitude; varying float light;
      void main() {
        float along = position.x * cos(sidereal) + position.y * sin(sidereal), across = position.x * sin(sidereal) - position.y * cos(sidereal);
        vec3 seen = vec3(-across, position.z * sin(latitude) + along * cos(latitude), along * sin(latitude) - position.z * cos(latitude));
        gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + seen * 1000.0, 1.0);
        gl_Position.z = gl_Position.w * 0.99999;
        // Haze dims the stars near the horizon.
        light = strength * clamp(1.15 - magnitude * 0.17, 0.25, 1.0) * smoothstep(0.0, 0.16, seen.y);
        gl_PointSize = density * clamp(4.4 - magnitude * 0.62, 1.4, 4.6);
      }`,
    fragmentShader: `varying float light;
      void main() { gl_FragColor = vec4(vec3(0.92, 0.95, 1.0) * light * smoothstep(0.5, 0.1, length(gl_PointCoord - 0.5)), 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const starGeometry = new THREE.BufferGeometry();
  starGeometry.setAttribute("position", new THREE.Float32BufferAttribute(stars.flatMap(([ascension, declination]) =>
    [Math.cos(declination * RAD) * Math.cos(ascension * RAD), Math.cos(declination * RAD) * Math.sin(ascension * RAD), Math.sin(declination * RAD)]), 3));
  starGeometry.setAttribute("magnitude", new THREE.Float32BufferAttribute(stars.map(([, , magnitude]) => magnitude), 1));
  const heavens = new THREE.Points(starGeometry, starMaterial);
  heavens.frustumCulled = false;
  heavens.renderOrder = -21;
  world.add(heavens);

  const camera = new THREE.PerspectiveCamera(), view = new THREE.Matrix4(), toMap = new THREE.Matrix4();
  camera.matrixAutoUpdate = camera.matrixWorldAutoUpdate = false;
  const chest = new THREE.Vector3(), eye = new THREE.Vector3();
  let renderer: THREE.WebGLRenderer | undefined;
  const paint = (colour: THREE.Color, [r, g, b]: Colour) => colour.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);

  return {
    update({ runner: me, rival: other, stride, unixSeconds, sky, horizon, sunlight, sunAltitude, sunSeen, sunAzimuth, sunStrength, sidereal, reach }) {
      put(runner, me, stride);
      put(rival, other, stride + 0.31);
      const day = THREE.MathUtils.smoothstep(sunAltitude, -7, 4);
      paint(skyLight.color, sky).lerp(new THREE.Color("#ffffff"), 0.35 + 0.35 * day);
      paint(skyLight.groundColor, horizon).multiplyScalar(0.55);
      skyLight.intensity = 2.1 + 0.3 * day;
      heavens.visible = sunAltitude < -5;
      starMaterial.uniforms.sidereal!.value = (sidereal % 360) * RAD;
      starMaterial.uniforms.latitude!.value = me.lat * RAD;
      starMaterial.uniforms.strength!.value = 1 - THREE.MathUtils.smoothstep(sunAltitude, -13, -5);
      starMaterial.uniforms.density!.value = map.getPixelRatio();
      const seen = sunSeen * RAD, azimuth = sunAzimuth * RAD;
      discMaterial.uniforms.towards!.value.set(Math.sin(azimuth) * Math.cos(seen), Math.sin(seen), -Math.cos(azimuth) * Math.cos(seen));
      discMaterial.uniforms.strength!.value = sunStrength;
      discMaterial.uniforms.risen!.value = sunAltitude > -0.84 ? 1 : 0;
      disc.visible = sunStrength > 0;
      paint(sun.color, sunlight);
      sun.intensity = 0.35 + 2.6 * THREE.MathUtils.smoothstep(sunAltitude, -5, 3);
      // Under 9 degrees real shadows cover everything, so the light never comes from lower than that.
      const height = Math.max(9, sunAltitude) * RAD;
      sun.target.position.copy(runner.holder.position);
      sun.position.set(Math.sin(azimuth) * Math.cos(height), Math.sin(height), -Math.cos(azimuth) * Math.cos(height)).multiplyScalar(reach * 3).add(sun.target.position);
      sun.castShadow = carpet.visible = sunAltitude > -0.9;
      if (sun.castShadow) {
        Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: reach * 6 });
        sun.shadow.camera.updateProjectionMatrix();
        carpetMaterial.opacity = 0.42 * THREE.MathUtils.smoothstep(sunAltitude, -0.9, 0.6);
        layCarpet(me, reach);
      }
      built.show(unixSeconds);
      avatar.glow(0.42 - 0.34 * day);
      // The models stay readable before dawn; how they are lit at that hour is not in any data.
      for (const material of [lacquer, ...inks]) material.emissiveIntensity = 0.4 - 0.36 * day;
      spirit.emissiveIntensity = 0.75 - 0.35 * day;
      chest.copy(runner.holder.position).y += me.scale;
    },
    layer: {
      id: "scene", type: "custom", renderingMode: "3d",
      onAdd(_, gl) {
        renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl as WebGL2RenderingContext, antialias: true });
        renderer.autoClear = false;
        renderer.shadowMap.enabled = true;
      },
      render(gl, { defaultProjectionData }) {
        if (!renderer) return;
        const at = map.transform.getCameraLngLat();
        eye.copy(place([at.lng, at.lat], map.transform.getCameraAltitude()));
        camera.matrixWorld.lookAt(eye, chest, THREE.Object3D.DEFAULT_UP).setPosition(eye);
        camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
        // World metres to the map's 0-1 Mercator square.
        toMap.set(unit, 0, 0, start.x, 0, 0, unit, start.y, 0, unit, 0, 0, 0, 0, 0, 1);
        camera.projectionMatrix.fromArray(defaultProjectionData.mainMatrix as unknown as number[]).multiply(toMap).multiply(camera.matrixWorld);
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        hero.value.copy(chest).applyMatrix4(view.copy(camera.matrixWorldInverse));
        for (const { centre, full, simple, block } of cells.values()) {
          const away = Math.hypot(centre.x - eye.x, centre.z - eye.z) - CELL * 0.7;
          if (full && simple) { full.visible = away < NEAR; simple.visible = !full.visible && away < FAR; }
          if (block) block.visible = away < FAR;
        }
        renderer.resetState();
        renderer.setViewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        renderer.render(world, camera);
        renderer.resetState();
      },
    },
    project(at, up) {
      const point = place(at, up).applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
      return [(point.x + 1) / 2, (1 - point.y) / 2];
    },
    triangles: () => renderer?.info.render.triangles ?? 0,
    dispose() {
      world.traverse((object) => {
        if (!(object instanceof THREE.Mesh || object instanceof THREE.Points)) return;
        (object.geometry as THREE.BufferGeometry).dispose();
        for (const material of [object.material].flat() as THREE.Material[]) {
          (material as THREE.MeshBasicMaterial).map?.dispose();
          material.dispose();
        }
      });
      sun.dispose();
      renderer?.dispose();
    },
  };
}
