// The 3D part of the replay, drawn by three.js inside the MapLibre canvas: the runner, the ghost, and the trees and
// buildings at their measured places and heights, lit by the real sun. World axes: x east, y up, z south, in metres.
import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { ARCH, buildArch, buildArchClocks, buildArchFountains, buildArchWords } from "/arch.js";
import { buildCape, buildCapePictures, CAPE } from "/cape.js";
import { buildHeadland, buildHeadlandName, HEADLAND } from "/headland.js";
import { buildLettering, buildRoundabout, ROUNDABOUT } from "/roundabout.js";
import { buildShrine, SHRINE } from "/shrine.js";

const CELL = 250; // metres: trees and buildings are culled in squares of this size
const FAR = 1500, NEAR = 260;

/** Heights from the same elevation tiles as the map's terrain, for objects outside the view. */
async function loadGround(template, zoom, size, [west, south, east, north]) {
  const n = 2 ** zoom;
  const tileX = (lon) => ((lon + 180) / 360) * n;
  const tileY = (lat) => ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n;
  const tiles = new Map();
  const jobs = [];
  for (let x = Math.floor(tileX(west)); x <= Math.floor(tileX(east)); x++) {
    for (let y = Math.floor(tileY(north)); y <= Math.floor(tileY(south)); y++) {
      jobs.push((async () => {
        const response = await fetch(template.replace("{z}", zoom).replace("{x}", x).replace("{y}", y));
        if (!response.ok) throw new Error(`โหลดความสูงพื้นดินไม่ได้ (${response.status})`);
        const image = await createImageBitmap(await response.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
        const context = new OffscreenCanvas(size, size).getContext("2d", { willReadFrequently: true });
        context.drawImage(image, 0, 0);
        const { data } = context.getImageData(0, 0, size, size);
        tiles.set(`${x}/${y}`, Float32Array.from({ length: size * size }, (_, i) => data[4 * i] * 256 + data[4 * i + 1] + data[4 * i + 2] / 256 - 32768));
      })());
    }
  }
  await Promise.all(jobs);
  return (lon, lat) => {
    const x = tileX(lon), y = tileY(lat), tile = tiles.get(`${Math.floor(x)}/${Math.floor(y)}`);
    if (!tile) return 0;
    const px = (x % 1) * size, py = (y % 1) * size, i = Math.floor(px), j = Math.floor(py), u = px - i, v = py - j;
    const read = (a, b) => tile[Math.min(size - 1, b) * size + Math.min(size - 1, a)];
    return (read(i, j) * (1 - u) + read(i + 1, j) * u) * (1 - v) + (read(i, j + 1) * (1 - u) + read(i + 1, j + 1) * u) * v;
  };
}

/** The colour of the satellite image at a place. */
async function loadColours({ url, coordinates }) {
  const image = await createImageBitmap(await (await fetch(url)).blob()), { width, height } = image;
  const context = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, width, height);
  const [[west, north], , [east, south]] = coordinates, mercator = (lat) => Math.asinh(Math.tan((lat * Math.PI) / 180));
  return (lon, lat) => {
    const x = Math.floor(((lon - west) / (east - west)) * width), y = Math.floor(((mercator(north) - mercator(lat)) / (mercator(north) - mercator(south))) * height);
    const i = 4 * (Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x)));
    return new THREE.Color().setRGB(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255, THREE.SRGBColorSpace);
  };
}

// Crown clumps of the unit tree (height 1, crown radius 1): x, y, z, radius.
const CLUMPS = [[0, 0.68, 0, 0.7], [0.5, 0.58, 0.14, 0.5], [-0.4, 0.6, 0.38, 0.5], [-0.22, 0.56, -0.5, 0.5], [0.2, 0.8, -0.12, 0.46]];

function treeGeometry(clumps, trunk) {
  const parts = clumps.map(([x, y, z, radius]) => {
    const ball = mergeVertices(new THREE.IcosahedronGeometry(radius, 1).deleteAttribute("uv").deleteAttribute("normal")).scale(1, 0.42, 1).translate(x, y, z);
    ball.computeVertexNormals();
    return ball;
  });
  if (trunk) parts.push(mergeVertices(new THREE.CylinderGeometry(0.05, 0.08, 0.5, 6, 1, true).translate(0, 0.25, 0).deleteAttribute("uv")));
  parts.forEach((part, i) => {
    const { position } = part.attributes, colours = [];
    for (let v = 0; v < position.count; v++) {
      const light = 0.42 + 0.58 * THREE.MathUtils.smoothstep(position.getY(v), 0.36, 0.95);
      colours.push(...(i < clumps.length ? [light, light, light] : [0.75, 0.5, 0.42]));
    }
    part.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  });
  return mergeGeometries(parts);
}

/** One building as walls and a roof, appended to a cell's arrays. */
function raise({ positions, normals, colours }, outline, base, top, wall, roof) {
  const area = outline.reduce((sum, [x, z], i) => { const [nx, nz] = outline[(i + 1) % outline.length]; return sum + x * nz - nx * z; }, 0);
  const ring = area > 0 ? [...outline].reverse() : outline;
  const push = (x, y, z, nx, ny, nz, colour, shade) => { positions.push(x, y, z); normals.push(nx, ny, nz); colours.push(colour.r * shade, colour.g * shade, colour.b * shade); };
  ring.forEach(([ax, az], i) => {
    const [bx, bz] = ring[(i + 1) % ring.length], length = Math.hypot(bx - ax, bz - az) || 1, nx = -(bz - az) / length, nz = (bx - ax) / length;
    for (const [x, y, z] of [[ax, base, az], [bx, base, bz], [bx, top, bz], [ax, base, az], [bx, top, bz], [ax, top, az]]) push(x, y, z, nx, 0, nz, wall, y === base ? 0.6 : 1);
  });
  const flat = ring.map(([x, z]) => new THREE.Vector2(x, -z));
  for (const triangle of THREE.ShapeUtils.triangulateShape(flat, [])) for (const i of triangle) push(ring[i][0], top, ring[i][1], 0, 1, 0, roof, 1);
}

export async function createScene({ map, MercatorCoordinate, origin, bounds, elevation, satellite, trees, buildings, stars, avatar }) {
  const start = MercatorCoordinate.fromLngLat(origin), unit = start.meterInMercatorCoordinateUnits();
  const place = (lon, lat, up = 0) => { const point = MercatorCoordinate.fromLngLat([lon, lat]); return new THREE.Vector3((point.x - start.x) / unit, up, (point.y - start.y) / unit); };
  const [ground, colourAt] = await Promise.all([loadGround(elevation.tiles[0], elevation.maxzoom, elevation.tileSize, bounds), loadColours(satellite)]);

  const scene = new THREE.Scene();
  const sky = new THREE.HemisphereLight(0xffffff, 0x8a8378, 1);
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.05;
  scene.add(sky, sun, sun.target);

  // Trees and buildings between the camera and the runner open up, so the runner is never hidden.
  const hero = { value: new THREE.Vector3(0, 0, -10) };
  const cutaway = (material) => {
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

  /* ---------- landmarks modelled from photos; the shrine stands in for the plain blocks on its plan ---------- */
  const lacquer = cutaway(new THREE.MeshLambertMaterial({ vertexColors: true, emissive: "#ffffff" }));
  const stand = ([lon, lat], geometry, material) => {
    const model = new THREE.Mesh(geometry, material);
    model.position.copy(place(lon, lat, ground(lon, lat)));
    model.castShadow = model.receiveShadow = true;
    scene.add(model);
    return model;
  };
  // Words and flags are drawn on sheets laid over the models.
  const inks = [];
  const label = (origin, { geometry, texture }) => {
    const ink = cutaway(new THREE.MeshLambertMaterial({ vertexColors: true, emissive: "#ffffff", map: texture, transparent: true, depthWrite: false }));
    inks.push(ink);
    stand(origin, geometry, ink).castShadow = false;
  };
  /** Height of the ground at metres east and south of a place, against the place itself. */
  const around = ([lon, lat]) => {
    const eastward = unit * 360, northward = eastward * Math.cos((lat * Math.PI) / 180), level = ground(lon, lat);
    return (x, z) => ground(lon + x * eastward, lat - z * northward) - level;
  };
  const shrineAt = stand(SHRINE.origin, buildShrine(), lacquer).position;
  stand(ROUNDABOUT.origin, buildRoundabout(around(ROUNDABOUT.origin)), lacquer);
  label(ROUNDABOUT.origin, buildLettering());
  const cleared = [HEADLAND, CAPE].map(({ origin, clear }) => ({ at: place(...origin), clear }));
  for (const [{ origin }, build, pictures] of [[HEADLAND, buildHeadland, buildHeadlandName], [CAPE, buildCape, buildCapePictures], [ARCH, buildArch, buildArchWords]]) {
    stand(origin, build(around(origin)), lacquer);
    label(origin, pictures(around(origin)));
  }
  const clocks = buildArchClocks(around(ARCH.origin));
  label(ARCH.origin, clocks);
  const fountains = buildArchFountains(around(ARCH.origin));
  fountains.points.position.copy(place(...ARCH.origin, ground(...ARCH.origin)));
  scene.add(fountains.points);
  const within = (x, z, ring) => ring.reduce((inside, [ax, az], i) => { const [bx, bz] = ring[(i + 1) % ring.length]; return (az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax ? !inside : inside; }, false);

  /* ---------- trees and buildings, in cells ---------- */
  const cells = new Map();
  const cellAt = (point) => {
    const key = `${Math.floor(point.x / CELL)},${Math.floor(point.z / CELL)}`;
    if (!cells.has(key)) cells.set(key, { centre: new THREE.Vector3((Math.floor(point.x / CELL) + 0.5) * CELL, 0, (Math.floor(point.z / CELL) + 0.5) * CELL), trees: [], buildings: { positions: [], normals: [], colours: [] } });
    return cells.get(key);
  };
  for (const [lon, lat, height, radius] of trees) {
    const point = place(lon, lat, ground(lon, lat));
    if (cleared.some(({ at, clear }) => within(point.x - at.x, point.z - at.z, clear))) continue;
    cellAt(point).trees.push({ point, height, radius, colour: colourAt(lon, lat) });
  }
  const white = new THREE.Color("#efe8dc");
  for (const [height, outline] of buildings) {
    const heights = outline.map(([lon, lat]) => ground(lon, lat)), low = Math.min(...heights);
    const ring = outline.map(([lon, lat]) => { const point = place(lon, lat); return [point.x, point.z]; });
    const middle = ring.reduce(([x, z], [px, pz]) => [x + px / ring.length, z + pz / ring.length], [-shrineAt.x, -shrineAt.z]);
    if (SHRINE.covers.some((cover) => within(...middle, cover))) continue;
    // The roof takes its colour from the satellite image; the walls are not in any data and stay plain.
    const roof = colourAt(outline.reduce((sum, [lon]) => sum + lon, 0) / outline.length, outline.reduce((sum, [, lat]) => sum + lat, 0) / outline.length);
    raise(cellAt(new THREE.Vector3(ring[0][0], 0, ring[0][1])).buildings, ring, low - 1, low + height, white, roof.lerp(white, 0.35));
  }

  const leaves = cutaway(new THREE.MeshLambertMaterial({ vertexColors: true }));
  const plaster = cutaway(new THREE.MeshLambertMaterial({ vertexColors: true }));
  const fullTree = treeGeometry(CLUMPS, true), simpleTree = treeGeometry([[0, 0.66, 0, 0.92]], false), green = new THREE.Color("#5f9150"), dummy = new THREE.Object3D();
  for (const cell of cells.values()) {
    if (cell.trees.length) {
      cell.full = new THREE.InstancedMesh(fullTree, leaves, cell.trees.length);
      cell.simple = new THREE.InstancedMesh(simpleTree, leaves, cell.trees.length);
      cell.trees.forEach(({ point, height, radius, colour }, i) => {
        dummy.position.copy(point);
        dummy.rotation.y = (point.x * 12.9898 + point.z * 78.233) % (2 * Math.PI);
        dummy.scale.set(radius, height, radius);
        dummy.updateMatrix();
        cell.full.setMatrixAt(i, dummy.matrix);
        cell.full.setColorAt(i, colour.lerp(green, 0.65).offsetHSL(0, 0, ((Math.abs(point.x * 7.13 + point.z * 3.7) % 1) - 0.5) * 0.06));
      });
      cell.simple.instanceMatrix = cell.full.instanceMatrix;
      cell.simple.instanceColor = cell.full.instanceColor;
      for (const mesh of [cell.full, cell.simple]) { mesh.castShadow = mesh.receiveShadow = true; mesh.computeBoundingSphere(); scene.add(mesh); }
    }
    if (cell.buildings.positions.length) {
      const geometry = new THREE.BufferGeometry();
      for (const [name, key] of [["position", "positions"], ["normal", "normals"], ["color", "colours"]]) geometry.setAttribute(name, new THREE.Float32BufferAttribute(cell.buildings[key], 3));
      cell.block = new THREE.Mesh(geometry, plaster);
      cell.block.castShadow = cell.block.receiveShadow = true;
      scene.add(cell.block);
    }
    delete cell.trees;
    delete cell.buildings;
  }

  /* ---------- runners ---------- */
  const spirit = new THREE.MeshStandardMaterial({ color: "#cfc3ff", emissive: "#7a63e6", emissiveIntensity: 0.7, transparent: true, opacity: 0.62, roughness: 0.5 });

  // Drawn on the ground first, over the terrain whatever its depth; opaque pass with its own blending keeps them under the
  // models. The canvas keeps its own alpha: a hole in it would let the white page shine through.
  const onGround = (material) => Object.assign(material, {
    transparent: false, depthTest: false, depthWrite: false, blending: THREE.CustomBlending,
    blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
  const spot = new OffscreenCanvas(64, 64), spotContext = spot.getContext("2d"), fade = spotContext.createRadialGradient(32, 32, 0, 32, 32, 32);
  fade.addColorStop(0, "rgba(8,10,28,0.75)");
  fade.addColorStop(1, "rgba(8,10,28,0)");
  spotContext.fillStyle = fade;
  spotContext.fillRect(0, 0, 64, 64);
  const spotMaterial = onGround(new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(spot) }));

  const figure = ({ object, pose }, ringColour) => {
    const holder = new THREE.Group();
    const contact = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.7).rotateX(-Math.PI / 2), spotMaterial);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.72, 0.86, 48).rotateX(-Math.PI / 2), onGround(new THREE.MeshBasicMaterial({ color: ringColour })));
    contact.renderOrder = -9;
    ring.renderOrder = -8;
    holder.add(object, contact, ring);
    scene.add(holder);
    return { holder, pose, ring };
  };
  const runner = figure(avatar.figure(), "#ffffff"), ghost = figure(avatar.figure(spirit), "#a996ff");

  /* ---------- shadows on the map's ground ---------- */
  const STEPS = 40;
  const carpet = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, STEPS, STEPS).rotateX(-Math.PI / 2), onGround(new THREE.ShadowMaterial({ color: "#141a3c", opacity: 0.42 })));
  carpet.renderOrder = -10;
  carpet.receiveShadow = true;
  carpet.frustumCulled = false;
  scene.add(carpet);
  const flat = carpet.geometry.attributes.position.array.slice();

  function layCarpet(lon, lat, reach) {
    const centre = place(lon, lat), position = carpet.geometry.attributes.position;
    const eastward = unit * 360, northward = eastward * Math.cos((lat * Math.PI) / 180);
    for (let i = 0; i < position.count; i++) {
      const dx = flat[3 * i] * 2 * reach, dz = flat[3 * i + 2] * 2 * reach;
      position.setXYZ(i, centre.x + dx, ground(lon + dx * eastward, lat - dz * northward), centre.z + dz);
    }
    position.needsUpdate = true;
  }

  // The sun, larger than life, at the far end of the depth range: land, trees and buildings stand in front of it.
  const disc = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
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
  }));
  disc.frustumCulled = false;
  disc.renderOrder = -20;
  scene.add(disc);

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
  const starGeometry = new THREE.BufferGeometry(), rad = Math.PI / 180;
  starGeometry.setAttribute("position", new THREE.Float32BufferAttribute(stars.flatMap(([ascension, declination]) => [Math.cos(declination * rad) * Math.cos(ascension * rad), Math.cos(declination * rad) * Math.sin(ascension * rad), Math.sin(declination * rad)]), 3));
  starGeometry.setAttribute("magnitude", new THREE.Float32BufferAttribute(stars.map(([, , magnitude]) => magnitude), 1));
  const heavens = new THREE.Points(starGeometry, starMaterial);
  heavens.frustumCulled = false;
  heavens.renderOrder = -21;
  scene.add(heavens);

  function put({ holder, pose, ring }, { lon, lat, up, facing, scale, hidden }, seconds) {
    holder.visible = !hidden;
    if (hidden) return;
    holder.position.copy(place(lon, lat, up));
    // The model faces south (+z); facing is clockwise from north.
    holder.rotation.y = Math.PI - facing;
    holder.scale.setScalar(scale);
    ring.visible = scale > 1.3;
    pose(seconds);
  }

  const camera = new THREE.PerspectiveCamera(), view = new THREE.Matrix4(), toMap = new THREE.Matrix4();
  camera.matrixAutoUpdate = camera.matrixWorldAutoUpdate = false;
  const chest = new THREE.Vector3(), eye = new THREE.Vector3();
  let renderer;

  return {
    ground,
    /** `sky`, `horizon`, `sunlight`: [r, g, b] 0-255. `sunSeen`: apparent altitude; altitudes and `sidereal` in degrees. `reach`: metres of shadow around the runner. `seconds`: of running motion. */
    update({ runner: me, ghost: other, seconds, unixSeconds, sunAltitude, sunSeen, sunStrength, sunAzimuth, sidereal, sky: skyColour, horizon, sunlight, reach }) {
      put(runner, me, seconds);
      put(ghost, other, seconds + 0.31);
      const day = THREE.MathUtils.smoothstep(sunAltitude, -7, 4), rgb = (colour, [r, g, b]) => colour.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
      rgb(sky.color, skyColour).lerp(new THREE.Color("#ffffff"), 0.35 + 0.35 * day);
      rgb(sky.groundColor, horizon).multiplyScalar(0.55);
      sky.intensity = 2.1 + 0.3 * day;
      heavens.visible = sunAltitude < -5;
      starMaterial.uniforms.sidereal.value = (sidereal % 360) * rad;
      starMaterial.uniforms.latitude.value = me.lat * rad;
      starMaterial.uniforms.strength.value = 1 - THREE.MathUtils.smoothstep(sunAltitude, -13, -5);
      starMaterial.uniforms.density.value = window.devicePixelRatio;
      const seen = (sunSeen * Math.PI) / 180;
      disc.material.uniforms.towards.value.set(Math.sin(sunAzimuth) * Math.cos(seen), Math.sin(seen), -Math.cos(sunAzimuth) * Math.cos(seen));
      disc.material.uniforms.strength.value = sunStrength;
      disc.material.uniforms.risen.value = sunAltitude > -0.84 ? 1 : 0;
      disc.visible = sunStrength > 0;
      rgb(sun.color, sunlight);
      sun.intensity = 0.35 + 2.6 * THREE.MathUtils.smoothstep(sunAltitude, -5, 3);
      // Under 9 degrees real shadows cover everything, so the light never comes from lower than that.
      const height = (Math.max(9, sunAltitude) * Math.PI) / 180;
      sun.target.position.copy(runner.holder.position);
      sun.position.set(Math.sin(sunAzimuth) * Math.cos(height), Math.sin(height), -Math.cos(sunAzimuth) * Math.cos(height)).multiplyScalar(reach * 3).add(sun.target.position);
      sun.castShadow = carpet.visible = sunAltitude > -0.9;
      if (sun.castShadow) {
        Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: reach * 6 });
        sun.shadow.camera.updateProjectionMatrix();
        carpet.material.opacity = 0.42 * THREE.MathUtils.smoothstep(sunAltitude, -0.9, 0.6);
        layCarpet(me.lon, me.lat, reach);
      }
      clocks.show(unixSeconds);
      fountains.show(unixSeconds);
      avatar.glow(0.42 - 0.34 * day);
      // The landmarks stay readable before dawn; how they are lit at that hour is not in any data.
      for (const material of [lacquer, ...inks]) material.emissiveIntensity = 0.4 - 0.36 * day;
      spirit.emissiveIntensity = 0.75 - 0.35 * day;
      chest.copy(runner.holder.position).y += me.scale;
    },
    layer: {
      id: "scene", type: "custom", renderingMode: "3d",
      onAdd(_, gl) {
        renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
        renderer.autoClear = false;
        renderer.shadowMap.enabled = true;
      },
      render(gl, { defaultProjectionData }) {
        const at = map.transform.getCameraLngLat();
        eye.copy(place(at.lng, at.lat, map.transform.getCameraAltitude()));
        camera.matrixWorld.lookAt(eye, chest, THREE.Object3D.DEFAULT_UP).setPosition(eye);
        camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
        // World metres to the map's 0-1 Mercator square.
        toMap.set(unit, 0, 0, start.x, 0, 0, unit, start.y, 0, unit, 0, 0, 0, 0, 0, 1);
        camera.projectionMatrix.fromArray(defaultProjectionData.mainMatrix).multiply(toMap).multiply(camera.matrixWorld);
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        hero.value.copy(chest).applyMatrix4(view.copy(camera.matrixWorldInverse));
        for (const { centre, full, simple, block } of cells.values()) {
          const away = Math.hypot(centre.x - eye.x, centre.z - eye.z) - CELL * 0.7;
          if (full) { full.visible = away < NEAR; simple.visible = !full.visible && away < FAR; }
          if (block) block.visible = away < FAR;
        }
        renderer.resetState();
        renderer.setViewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        renderer.render(scene, camera);
        renderer.resetState();
      },
    },
    /** Where a world place lands on the canvas, in the drawing the 3D layer made; for checks. */
    project(lon, lat, up) {
      const point = place(lon, lat, up).applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix), { clientWidth, clientHeight } = map.getCanvas();
      return [((point.x + 1) / 2) * clientWidth, ((1 - point.y) / 2) * clientHeight];
    },
    info: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles }),
  };
}
