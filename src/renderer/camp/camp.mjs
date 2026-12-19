// The 3D campsite behind the whole launcher. forest.js paints a flat version first; once this is
// ready it takes over, and hands back if the graphics card gives up or the user turns 3D off.
// lobby.js tells it who is here through window.camp.
import * as THREE from '../../../node_modules/three/build/three.module.js';
import { buildWorld, bakeLayout, distantTree, height, valley, lake, hash, BOUNDS, FIRE, MOON, WATER_Y } from './world.mjs';
import * as baked from './baked.mjs';
import { paint } from './textures.mjs';
import { SCENES } from './scenes.mjs';
import { Camper, plainSkin } from './people.mjs';
import { Lens } from './lens.mjs';
import { skyUniforms, makeSky, makeEnvScene, makeWater, makeFlames, makeSparks, makeSmoke, makeFireflies, makeFall, DISC } from './effects.mjs';

const canvas = document.getElementById('campView');
const flat = window.forestFx;
const still = matchMedia('(prefers-reduced-motion: reduce)');

// How hard to work, best first. "Auto" starts at the top and steps down if frames come late.
const LEVELS = [
  { scale: 1, mirror: 1, shafts: true, blur: true, shadow: 1024 },
  { scale: 0.85, mirror: 2, shafts: true, blur: true, shadow: 1024 },
  { scale: 0.7, mirror: 0, shafts: true, blur: true, shadow: 512 },
  { scale: 0.55, mirror: 0, shafts: false, blur: false, shadow: 512 },
];
const MAX_PIXELS = 2560 * 1440 * 1.15;

let renderer, lens, scene, camera, eye2, mirrorTarget, pmrem, env;
let site = null;           // everything that depends on the look: meshes, materials, weather
let level = 0, graphics = 'auto', look = null, paused = false, weather = true, active = false;
let broken = false, tired = false; // no 3D here at all / too slow in auto, until another setting is picked
const people = new Map();  // uuid -> { camper, spot, log, shade, key, label position }
const worlds = {};         // built once per kind of forest

// shared by every patched material
const U = { uTime: { value: 0 }, uSnow: { value: 0 }, uFireBounce: { value: new THREE.Color() }, uMoonBounce: { value: new THREE.Color() } };
const FIRE_COLOR = new THREE.Color(1, 0.47, 0.155), LAMP_COLOR = new THREE.Color(1, 0.60, 0.26);
const FIRE_POWER = 30;

// ───────────── materials ─────────────

/** Adds baked light, snow cover and wind to a standard material. */
function patch(material, { wind = 0, round = false, ember = false, fixed = null, grey = null } = {}) {
  material.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    if (grey) sh.uniforms.uGrey = grey;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${fixed ? '' : 'attribute vec3 bake;'}\nvarying vec3 vBake; varying vec3 vAt; varying float vUp; uniform float uTime;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vBake = ${fixed ? `vec3(${fixed.map(v => v.toFixed(3)).join(',')})` : 'bake * bake / vec3(1., 4., 4.) * vec3(.86, 1., 1.) + vec3(.14, 0., 0.)'}; vAt = position; vUp = normal.y;
        #ifdef USE_INSTANCING
          vec3 root = instanceMatrix[3].xyz; vAt = root + position;
        #else
          vec3 root = position;
        #endif
        ${wind ? `float sway = ${round ? '1.' : 'position.y * position.y * 3.'} * ${wind.toFixed(3)};
        transformed.x += (sin(uTime * 1.1 + root.x * .55 + root.z * .35) + .5 * sin(uTime * 2.7 + root.x * 1.9 + root.y)) * sway;
        transformed.z += cos(uTime * .9 + root.z * .6 + root.y * .8) * sway * .7;` : ''}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vBake; varying vec3 vAt; varying float vUp; uniform float uSnow, uTime; uniform vec3 uFireBounce, uMoonBounce; ${grey ? 'uniform float uGrey;' : ''}
        float cell(vec3 p) { p = fract(floor(p) * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        ${grey ? '' : `float lying = uSnow * smoothstep(.25, .6, vUp + (cell(vAt * 16. + .01) - .5) * .5);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.70, .79, .90) * (.9 + .14 * cell(vAt * 16. + 5.01)), lying);`}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.indirectDiffuse *= vBake.r; reflectedLight.indirectSpecular *= vBake.r;
        reflectedLight.indirectDiffuse += diffuseColor.rgb * RECIPROCAL_PI * (uFireBounce * vBake.g + uMoonBounce * vBake.b);
        ${ember ? `float burn = smoothstep(.62, .12, length(vAt.xz)) * smoothstep(.45, .05, vAt.y);
        float crack = smoothstep(.52, .8, cell(vAt * vec3(26., 26., 26.)) * .6 + cell(vAt * 11.) * .55);
        diffuseColor.rgb *= 1. - burn; reflectedLight.directDiffuse *= 1. - burn * .85;
        totalEmissiveRadiance += vec3(1., .20, .03) * crack * burn * (3.4 + 1.6 * sin(uTime * 2.3 + vAt.x * 17. + vAt.z * 13.));` : ''}`);
    if (round) { // leaf shading follows the tree, not whichever way a card happens to face
      sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''));
    }
    if (grey) {
      sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `
        outgoingLight = mix(outgoingLight, vec3(dot(outgoingLight, vec3(.3, .55, .15))) * vec3(.52, .56, .60), uGrey);
        #include <opaque_fragment>`);
    }
  };
  material.customProgramCacheKey = () => [wind, round, ember, fixed, !!grey].join('|');
  return material;
}

function toMesh(q, bakeValues, material, keep = null) {
  const n = q.pos.length / 12, pick = [];
  for (let i = 0; i < n; i++) if (!keep || keep((q.pos[i * 12] + q.pos[i * 12 + 6]) / 2, (q.pos[i * 12 + 2] + q.pos[i * 12 + 8]) / 2)) pick.push(i);
  if (!pick.length) return null;
  const take = (from, per, Type) => { const out = new Type(pick.length * per * 4); pick.forEach((f, i) => { for (let k = 0; k < per * 4; k++) out[i * per * 4 + k] = from[f * per * 4 + k]; }); return out; };
  const g = new THREE.BufferGeometry(), index = new Uint32Array(pick.length * 6);
  pick.forEach((_, i) => index.set([0, 1, 2, 0, 2, 3].map(k => k + i * 4), i * 6));
  g.setAttribute('position', new THREE.BufferAttribute(take(q.pos, 3, Float32Array), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(take(q.nrm, 3, Float32Array), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(take(q.uv, 2, Float32Array), 2));
  g.setAttribute('color', new THREE.BufferAttribute(take(q.tint, 3, Float32Array), 3));
  g.setAttribute('bake', new THREE.BufferAttribute(take(bakeValues, 3, Uint8Array), 3, true));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  const m = new THREE.Mesh(g, material);
  m.castShadow = m.receiveShadow = true;
  m.layers.enable(1); // still things: seen by the light-shaft camera
  return m;
}

function loadWorld(kind) {
  if (worlds[kind]) return worlds[kind];
  const world = buildWorld(kind), layout = bakeLayout(world);
  const bytes = Uint8Array.from(atob(baked[kind]), c => c.charCodeAt(0));
  if (bytes.length !== layout.total * 3) throw new Error('baked.mjs is out of date: run `npm run bake`');
  const part = name => { const p = layout.parts.find(q => q.name === name); return bytes.subarray(p.offset * 3, (p.offset + p.count) * 3); };
  const blocks = part('#blocks'), blk = world.mats.leaves.blk, leaves = new Uint8Array(blk.length * 3);
  blk.forEach((b, i) => { for (let k = 0; k < 3; k++) leaves[i * 3 + k] = blocks[b * 3 + k]; });
  return (worlds[kind] = { world, part, leaves });
}

// ───────────── plants ─────────────

/** Small clumps made of square blades, in the scene's own colours. */
function plantGeometry(type, s) {
  const base = new THREE.Color(s.blades[0]), tip = new THREE.Color(s.blades[1]);
  const q = { pos: [], nrm: [], col: [] };
  const up = new THREE.Vector3(0, 1, 0);
  function stick(x, z, w, h, leanX, leanZ, low, high, y0 = 0, w1 = w * 0.62, soft = 0.75) {
    const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    const lo = c.map(([a, b]) => [x + a * w / 2, y0, z + b * w / 2]), hi = c.map(([a, b]) => [x + leanX + a * w1 / 2, y0 + h, z + leanZ + b * w1 / 2]);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4, n = new THREE.Vector3((c[i][0] + c[j][0]) / 2, 0, (c[i][1] + c[j][1]) / 2).lerp(up, soft).normalize();
      for (const [p, k] of [[lo[j], low], [lo[i], low], [hi[i], high], [hi[j], high]]) { q.pos.push(...p); q.nrm.push(n.x, n.y, n.z); q.col.push(k.r, k.g, k.b); }
    }
    for (const p of [hi[3], hi[2], hi[1], hi[0]]) { q.pos.push(...p); q.nrm.push(0, 1, 0); q.col.push(high.r, high.g, high.b); }
  }
  const r = k => hash(type * 31 + 7, k, 5);
  if (type <= 3) {
    const n = type === 3 ? 10 : 8, tall = type === 3 ? 0.62 : 0.34;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.28 + r(i) * 1.4, d = 0.03 + r(i + 20) * 0.15, h = tall * (0.5 + r(i + 40) * 0.65), lean = 0.04 + r(i + 60) * 0.2 * (tall / 0.34);
      stick(Math.cos(a) * d, Math.sin(a) * d, 0.046, h, Math.cos(a) * lean, Math.sin(a) * lean, base, base.clone().lerp(tip, 0.55 + r(i + 80) * 0.45));
    }
  } else if (type === 4) {
    const petal = new THREE.Color('#ffffff'), heart = new THREE.Color('#e2a83c');
    stick(0, 0, 0.035, 0.34, 0.03, 0.01, base, tip);
    for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) stick(0.03 + x * 0.055, 0.01 + z * 0.055, 0.055, 0.035, 0, 0, petal, petal, 0.33, 0.055, 0.5);
    stick(0.03, 0.01, 0.055, 0.05, 0, 0, heart, heart, 0.33, 0.05, 0.5);
    for (let i = 0; i < 3; i++) stick(0, 0, 0.04, 0.14, Math.cos(i * 2.1) * 0.1, Math.sin(i * 2.1) * 0.1, base, tip);
  } else {
    const stem = new THREE.Color('#d9ccb0'), cap = new THREE.Color(s.cap), dot = new THREE.Color('#efe6d2');
    stick(0, 0, 0.07, 0.15, 0, 0, stem, stem, 0, 0.06, 0.3);
    stick(0, 0, 0.21, 0.06, 0, 0, cap, cap, 0.13, 0.2, 0.3); stick(0, 0, 0.14, 0.05, 0, 0, cap, cap, 0.19, 0.13, 0.4);
    stick(0.05, 0.06, 0.035, 0.075, 0, 0, dot, dot, 0.13, 0.035, 0.4); stick(-0.04, 0.02, 0.035, 0.03, 0, 0, dot, dot, 0.225, 0.035, 0.4);
  }
  const g = new THREE.BufferGeometry(), n = q.pos.length / 12, index = [];
  for (let i = 0; i < n; i++) index.push(...[0, 1, 2, 0, 2, 3].map(k => k + i * 4));
  g.setAttribute('position', new THREE.Float32BufferAttribute(q.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(q.nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(q.col, 3));
  g.setIndex(index);
  return g;
}

function addPlants(group, w, s) {
  const bake = w.part('#plants'), m4 = new THREE.Matrix4(), quat = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), tone = new THREE.Color();
  const material = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }), { wind: 0.075 });
  for (let type = 0; type <= 5; type++) {
    const list = [];
    w.world.plants.forEach((p, i) => { if (p.type === type && !(s.snow && hash(i, 3, 3) < 0.45)) list.push(i); });
    const g = plantGeometry(type, s), mesh = new THREE.InstancedMesh(g, material, list.length), b = new Uint8Array(list.length * 3);
    list.forEach((id, i) => {
      const p = w.world.plants[id], k = p.size * (type > 3 ? 1.25 : 1);
      m4.compose(new THREE.Vector3(p.x, p.y - 0.01, p.z), quat.setFromAxisAngle(up, p.turn), new THREE.Vector3(k, k, k));
      mesh.setMatrixAt(i, m4);
      if (type === 4) tone.set(s.flowers[Math.floor(hash(id, 1, 1) * s.flowers.length)]); else tone.setScalar(p.shade);
      mesh.setColorAt(i, tone);
      b.set(bake.subarray(id * 3, id * 3 + 3), i * 3);
    });
    g.setAttribute('bake', new THREE.InstancedBufferAttribute(b, 3, true));
    mesh.receiveShadow = true;
    mesh.castShadow = type >= 3;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
}

// ───────────── the woods beyond ─────────────

function addDistance(group, s, mats) {
  const { X0, X1, Z0 } = BOUNDS, cell = 2, q = { pos: [], nrm: [], uv: [], tint: [] }, spots = [];
  const inside = (x, z) => x > X0 && x < X1 && z > Z0;
  const ground = (x, z) => height(x, z) + (z < -70 ? Math.floor((-70 - z) * 0.07) : 0);
  for (let x = -120; x < 130; x += cell) for (let z = -150; z < 8; z += cell) {
    const cx = x + 1, cz = z + 1;
    if (inside(cx, cz) || Math.abs(cx) > 26 + (13 - cz) * 1.05) continue;
    const open = valley(cx, cz); // keep the view over the lake clear
    const y = ground(cx, cz), b = 0.85 + hash(x, z, 1) * 0.25;
    const add = (p, n) => { p.forEach((c, i) => { q.pos.push(...c); q.nrm.push(...n); q.uv.push(i === 1 || i === 2 ? 2 : 0, i > 1 ? 2 : 0); q.tint.push(b, b, b); }); };
    add([[x, y, z + 2], [x + 2, y, z + 2], [x + 2, y, z], [x, y, z]], [0, 1, 0]);
    const f = ground(cx, cz + cell), l = ground(cx - cell, cz), r = ground(cx + cell, cz);
    if (f < y || inside(cx, cz + cell)) add([[x, y - 3, z + 2], [x + 2, y - 3, z + 2], [x + 2, y, z + 2], [x, y, z + 2]], [0, 0, 1]);
    if (l < y) add([[x, l, z], [x, l, z + 2], [x, y, z + 2], [x, y, z]], [-1, 0, 0]);
    if (r < y) add([[x + 2, r, z + 2], [x + 2, r, z], [x + 2, y, z], [x + 2, y, z + 2]], [1, 0, 0]);
    if (hash(x, z, 12) < 0.26 && lake(cx, cz) > 1.3) spots.push([cx + hash(x, z, 13) - 0.5, y, cz + hash(x, z, 14) - 0.5, hash(x, z, 15), 1 - open * 0.62]);
  }
  const land = toMesh(q, new Uint8Array(q.pos.length).fill(170).map((v, i) => (i % 3 ? 0 : v)), mats.grass);
  land.layers.disable(1); land.castShadow = land.receiveShadow = false;
  group.add(land);

  const m4 = new THREE.Matrix4(), quat = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), tone = new THREE.Color();
  for (let v = 0; v < 3; v++) {
    const t = distantTree(s.kind, 40 + v), mine = spots.filter((_, i) => i % 3 === v);
    const light = (at, n) => { const b = new Uint8Array(n * 3); for (let i = 0; i < n; i++) { const p = at(i); b[i * 3] = 70 + 150 * Math.pow(Math.min(1, Math.max(0, p[1] / t.top)), 1.2); b[i * 3 + 2] = 40; } return b; };
    const bits = [
      [t.leaves, mats.leaves, light(i => t.blocks.slice(t.leaves.blk[i] * 3, t.leaves.blk[i] * 3 + 3), t.leaves.blk.length)],
      [t.bark, mats.bark, light(i => t.bark.pos.slice(i * 3, i * 3 + 3), t.bark.pos.length / 3)],
    ];
    for (const [quads, material, bake] of bits) {
      const mesh = new THREE.InstancedMesh(toMesh(quads, bake, material).geometry, material, mine.length);
      mine.forEach(([x, y, z, r, size], i) => {
        const k = (0.8 + r * 0.55) * size;
        m4.compose(new THREE.Vector3(x, y - 0.3, z), quat.setFromAxisAngle(up, Math.floor(r * 4) * Math.PI / 2), new THREE.Vector3(k, k, k));
        mesh.setMatrixAt(i, m4);
        mesh.setColorAt(i, tone.setScalar(0.85 + hash(i, v, 8) * 0.3));
      });
      mesh.frustumCulled = false;
      group.add(mesh);
    }
  }
}

// ───────────── building a look ─────────────

const boxGeometry = (w, h, d, bake = [190, 90, 60]) => { // a turned log: uv follows its length
  const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv, n = g.attributes.normal, b = new Uint8Array(uv.count * 3);
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i), v = uv.getY(i);
    if (Math.abs(n.getX(i)) > 0.5) uv.setXY(i, u, v); else uv.setXY(i, v * h * 2, u * w);
    b.set(bake, i * 3);
  }
  g.setAttribute('bake', new THREE.BufferAttribute(b, 3, true));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(uv.count * 3).fill(1), 3));
  return g;
};

function buildSite(name) {
  const s = SCENES[name], w = loadWorld(s.kind), group = new THREE.Group(), textures = paint(s.paint);
  const mats = {};
  const material = n => (mats[n] ||= patch(new THREE.MeshStandardMaterial({
    ...textures[n], vertexColors: true, metalness: n === 'iron' ? 0.6 : 0,
    ...(n.startsWith('cloth') ? { emissive: LAMP_COLOR, emissiveMap: textures[n].map, emissiveIntensity: 0.42, side: THREE.DoubleSide } : {}), // lit from inside
    ...(n === 'leaves' ? { alphaTest: 0.45, alphaToCoverage: true, side: THREE.DoubleSide } : {}),
  }), n === 'leaves' ? { wind: 0.028, round: true } : {}));

  for (const [n, q] of Object.entries(w.world.mats)) {
    if (n === 'glow') continue;
    const light = n === 'leaves' ? w.leaves : w.part(n), big = q.pos.length / 12 > 1000;
    const near = (x, z) => Math.hypot(x, z) < 13.5;
    for (const keep of big ? [near, (x, z) => !near(x, z)] : [null]) { const m = toMesh(q, light, material(n), keep); if (m) group.add(m); }
  }
  addPlants(group, w, s);
  addDistance(group, s, { grass: material('grass'), leaves: material('leaves'), bark: material('bark') });

  // lanterns and string lights
  const glow = new THREE.MeshBasicMaterial({ color: LAMP_COLOR.clone().multiplyScalar(7), fog: false });
  group.add(Object.assign(toMesh(w.world.mats.glow, w.part('glow'), glow), { castShadow: false }));
  const bulbs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.062, 0.085, 0.062), glow, w.world.bulbs.length);
  w.world.bulbs.forEach((p, i) => bulbs.setMatrixAt(i, new THREE.Matrix4().makeTranslation(...p)));
  group.add(bulbs);

  // firewood, charred and cracked with embers in the middle
  const wood = patch(new THREE.MeshStandardMaterial({ ...textures.bark, vertexColors: true }), { ember: true });
  for (const [a, tilt, y, l] of [[0.3, 0.10, 0.12, 1.25], [1.9, -0.12, 0.15, 1.2], [2.75, 0.2, 0.25, 1.1], [1.1, -0.26, 0.28, 1.05], [0.15, 0.34, 0.33, 0.8]]) {
    const g = boxGeometry(l, 0.155, 0.155, [120, 160, 20]);
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(0, y, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.4 * a, a, tilt, 'YXZ')), new THREE.Vector3(1, 1, 1)));
    group.add(Object.assign(new THREE.Mesh(g, wood), { receiveShadow: true })); // casting would put the whole camp in shade
  }
  const ash = patch(new THREE.MeshStandardMaterial({ color: '#241d19', roughness: 1, vertexColors: true }), { ember: true });
  for (let i = 0; i < 70; i++) {
    const a = hash(i, 1, 70) * 6.28, d = Math.sqrt(hash(i, 2, 70)) * 0.74, k = 0.06 + hash(i, 3, 70) * 0.09;
    const g = boxGeometry(k, k * 0.7, k, [110, 120, 10]);
    g.applyMatrix4(new THREE.Matrix4().makeRotationY(a * 5).setPosition(Math.cos(a) * d, 0.03, Math.sin(a) * d));
    group.add(new THREE.Mesh(g, ash));
  }

  let fall = null;
  if (s.weather === 'firefly') fall = makeFireflies(s.count);
  else fall = makeFall(s.weather, s.count, s.weather === 'snow' ? ['#eef4fb', '#dce8f4'] : s.weather === 'leaf' ? ['#d98b3a', '#c4572f', '#d9ac45'] : ['#f2bfd2', '#e59ab6', '#f8dbe5']);
  fall.visible = weather;
  group.add(fall);
  return { s, group, mats: { ...mats, wood, ash, glow }, textures, fall, lanterns: w.world.lanterns };
}

function dropSite() {
  if (!site) return;
  scene.remove(site.group);
  site.group.traverse(o => { o.geometry?.dispose(); if (o.isInstancedMesh) o.dispose(); });
  Object.values(site.mats).forEach(m => m.dispose());
  site.fall.material.dispose();
  Object.values(site.textures).forEach(t => { t.map.dispose(); t.normalMap.dispose(); });
  site = null;
}

let sky, water, flames, sparks, smoke, fireLight, moonLight, lamps, envScene, groundColor, density, logGeometry, shadeGeometry, shadeMaterial;

function setup() {
  // refuses to start on a PC without a real graphics card: the painted forest is better than a slideshow
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, failIfMajorPerformanceCaveat: true });
  renderer.autoClear = false;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.info.autoReset = true;
  lens = new Lens(renderer);
  scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0, 0.015);
  density = { value: 0.015 };
  camera = new THREE.PerspectiveCamera(38, 1, 0.5, 420);
  eye2 = new THREE.PerspectiveCamera();
  eye2.matrixAutoUpdate = eye2.matrixWorldAutoUpdate = false;
  mirrorTarget = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 2 });

  sky = makeSky(scene.fog.color);
  water = makeWater({ color: scene.fog.color, density });
  water.material.uniforms.tMirror.value = mirrorTarget.texture;
  flames = makeFlames(); sparks = makeSparks(); smoke = makeSmoke();
  scene.add(sky, water, flames, sparks, smoke);

  fireLight = new THREE.PointLight(FIRE_COLOR, FIRE_POWER, 0, 2);
  fireLight.castShadow = true;
  Object.assign(fireLight.shadow, { bias: -0.004, normalBias: 0.03, radius: 3.5 });
  fireLight.shadow.camera.near = 0.15; fireLight.shadow.camera.far = 15;
  moonLight = new THREE.DirectionalLight('#ffffff', 1);
  moonLight.position.set(...MOON).multiplyScalar(45);
  moonLight.castShadow = true;
  moonLight.shadow.mapSize.set(2048, 2048);
  Object.assign(moonLight.shadow, { bias: -0.0006, normalBias: 0.04, radius: 2.2 });
  Object.assign(moonLight.shadow.camera, { left: -17, right: 17, top: 15, bottom: -10, near: 1, far: 95 });
  moonLight.target.position.set(0, 0, -3);
  lamps = [0, 1, 2].map(() => new THREE.PointLight(LAMP_COLOR, 2.6, 9, 2));
  scene.add(fireLight, moonLight, moonLight.target, ...lamps);

  pmrem = new THREE.PMREMGenerator(renderer);
  groundColor = new THREE.Color();
  envScene = makeEnvScene(groundColor);

  logGeometry = boxGeometry(1.0, 0.27, 0.3, [185, 130, 50]);
  shadeGeometry = new THREE.PlaneGeometry(1.5, 1.2).rotateX(-Math.PI / 2);
  shadeMaterial = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.MultiplyBlending, premultipliedAlpha: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: 'varying vec2 vUv; void main() { float r = length(vUv - .5) * 2.; gl_FragColor = vec4(vec3(1. - .62 * pow(max(0., 1. - r), 1.4)), 1.); }',
  });
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); broken = true; stop(); });
}

/** Colours and light for a look; meshes come from buildSite. */
function light(s) {
  const linear = c => new THREE.Color(c);
  skyUniforms.uTop.value.set(s.sky[0]); skyUniforms.uMid.value.set(s.sky[1]); skyUniforms.uLow.value.set(s.sky[2]);
  skyUniforms.uDisc.value.set(s.moon.disc); skyUniforms.uDiscSize.value = s.moon.size; skyUniforms.uGlow.value = s.moon.glow;
  skyUniforms.uStars.value = s.stars; skyUniforms.uClouds.value = s.clouds; skyUniforms.uMilky.value = s.milky || 0; skyUniforms.uCheese.value = s.moon.cheese ? 1 : 0; skyUniforms.uSunny.value = s.moon.sun ? 1 : 0;
  scene.fog.color.set(s.fog[0]); scene.fog.density = density.value = s.fog[1];
  moonLight.color.set(s.moon.light); moonLight.intensity = s.moon.power * 1.6;
  groundColor.copy(linear(s.fog[0])).multiplyScalar(0.35);
  env?.dispose();
  env = pmrem.fromScene(envScene, 0.02);
  scene.environment = env.texture;
  scene.environmentIntensity = s.ambient * 2.5;
  U.uSnow.value = s.snow || 0;
  U.uMoonBounce.value.copy(moonLight.color).multiplyScalar(moonLight.intensity * (s.snow ? 1.7 : 1));
  water.material.uniforms.uDeep.value.copy(scene.fog.color).multiplyScalar(0.22);
  lens.haze.uniforms.uMoon.value.copy(moonLight.color).lerp(skyUniforms.uLow.value, 0.45).multiplyScalar(moonLight.intensity); // mist takes on the sky's colour
  lens.haze.uniforms.uAmount.value = s.haze;
  lens.haze.uniforms.uLamp.value.copy(LAMP_COLOR).multiplyScalar(2.6);
  smoke.material.uniforms.uAir.value.copy(scene.fog.color).multiplyScalar(0.8);
}

let building = 0;
async function setLook(name) {
  look = SCENES[name] ? name : 'forest';
  if (!active) return;
  const turn = ++building;
  if (site?.name === look) { show(); return; } // already built: 3D was only switched off
  if (site) { canvas.classList.remove('on'); await new Promise(r => setTimeout(r, 260)); }
  if (turn !== building || !active) return;
  dropSite();
  site = buildSite(look);
  site.name = look;
  light(site.s);
  scene.add(site.group);
  lamps.forEach((l, i) => { const p = site.lanterns[i]; l.position.set(...p); lens.haze.uniforms.uLamps.value[i].set(...p); });
  for (const p of people.values()) p.log.material = site.mats.bark;
  arrange();
  resize();
  const auto = renderer.shadowMap.autoUpdate;
  renderer.shadowMap.autoUpdate = false;
  lens.shootSun(scene);
  renderer.shadowMap.autoUpdate = auto;
  await renderer.compileAsync(scene, camera);
  if (turn !== building || !active) return;
  show();
}

function show() {
  settle = 0;
  resize();
  frame(performance.now(), true);
  canvas.classList.add('on');
  flat.yield(true);
  dispatchEvent(new CustomEvent('camp:on'));
}

// ───────────── campers ─────────────

let cast = [];
const held = () => { // a stick with a lump of cheese on the end
  const g = new THREE.Group(), fixed = [0.6, 0.04, 0.05];
  const stick = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.028, 1.0), patch(new THREE.MeshStandardMaterial({ color: '#6b4a2c', roughness: 0.9 }), { fixed }));
  const cheese = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.1, 0.13), patch(new THREE.MeshStandardMaterial({ color: '#f0b235', roughness: 0.45 }), { fixed }));
  stick.position.z = 0.36; cheese.position.z = 0.84;
  for (const m of [stick, cheese]) m.castShadow = m.receiveShadow = true;
  g.add(stick, cheese);
  g.rotation.x = 0.95;
  return g;
};

function loadImage(url) {
  return new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = url; });
}

async function dress(p, who) {
  const key = who.skin ? who.skin + who.slim : 'plain:' + who.name;
  if (p.key === key) return;
  p.key = key;
  try { p.camper.wear(who.skin ? await loadImage(who.skin) : plainSkin(window.campColor?.(who.name) || '#7fa36a'), who.slim); }
  catch { p.camper.wear(plainSkin('#7fa36a'), false); }
}

function setPlayers(list) {
  cast = list;
  if (!renderer || broken) return;
  const here = new Set(list.map(p => p.uuid));
  for (const [id, p] of people) if (!here.has(id)) { scene.remove(p.camper.group, p.log, p.shade); p.camper.dispose(); people.delete(id); }
  for (const who of list) {
    let p = people.get(who.uuid);
    if (!p) {
      const camper = new Camper((m, grey) => patch(m, { fixed: [0.62, 0.03, 0.05], grey }));
      camper.seed = hash(parseInt(who.uuid.slice(0, 7), 16), parseInt(who.uuid.slice(8, 15), 16));
      camper.idle = Math.floor(camper.seed * 2.999);
      camper.hold(camper.idle === 2 ? held() : null);
      p = { camper, log: new THREE.Mesh(logGeometry, site?.mats.bark), shade: new THREE.Mesh(shadeGeometry, shadeMaterial), spot: null };
      p.log.castShadow = p.log.receiveShadow = true;
      people.set(who.uuid, p);
      scene.add(camper.group, p.log, p.shade);
    }
    p.camper.asleep = !who.online;
    if (p.camper.held) p.camper.held.visible = who.online;
    p.log.visible = !who.online;
    dress(p, who);
  }
  arrange();
  if (active && (paused || still.matches)) setTimeout(() => frame(performance.now(), true), 200);
}

/** A horseshoe behind the fire: awake in the middle, sleepers on logs towards the ends. */
function arrange() {
  const asleep = cast.filter(p => !p.online), awake = cast.filter(p => p.online);
  const order = [...asleep.filter((_, i) => i % 2 === 0).reverse(), ...awake, ...asleep.filter((_, i) => i % 2)];
  // nobody stands straight behind the flames, so the line splits around them
  const left = Math.ceil(order.length / 2), first = left > 4 ? 0.82 : 1.02, step = Math.min(1.12, (3.85 - first) / Math.max(1, left - 1));
  order.forEach((who, i) => {
    const side = i < left ? -1 : 1, out = side < 0 ? left - 1 - i : i - left, x = side * (first + out * step);
    // shoulder to shoulder, every other person takes half a step back
    const z = 0.2 - 2.1 * Math.sqrt(1 - (x / 4.3) ** 2) - (step < 0.85 && out % 2 ? 0.6 : 0) + (who.online ? 0 : 0.2);
    const p = people.get(who.uuid);
    if (!p) return;
    const face = Math.atan2(-x * 0.9, -z + (who.online ? 2.6 : 1.5)); // towards the fire, cheating to the camera
    p.target = { x, z, face };
    if (!p.spot) p.spot = { ...p.target };
  });
}

function movePeople(t, dt) {
  const k = 1 - Math.exp(-dt * 3);
  for (const p of people.values()) {
    if (!p.target) continue;
    for (const key of ['x', 'z', 'face']) p.spot[key] += (p.target[key] - p.spot[key]) * k;
    const { x, z, face } = p.spot;
    p.camper.group.position.set(x, 0, z);
    p.camper.group.rotation.y = face;
    p.log.position.set(x - Math.sin(face) * 0.1, 0.135, z - Math.cos(face) * 0.1);
    p.log.rotation.y = face;
    p.shade.position.set(x, 0.012, z);
    p.camper.grey.value += ((p.camper.asleep ? 1 : 0) - p.camper.grey.value) * k;
    p.camper.pose(t);
  }
}

// ───────────── framing ─────────────

const HOME = new THREE.Vector3(0, 2.35, 13), AWAY = new THREE.Vector3(0.6, 3.6, 13.6);
const frameBox = { x: 0.41, y: 0.62, h: 360, w: 800 };  // where the fire goes, as a share of the window
const mouse = { x: 0, y: 0, sx: 0, sy: 0 };
let away = 0, isHome = true;
addEventListener('mousemove', e => { mouse.x = e.clientX / innerWidth - 0.5; mouse.y = e.clientY / innerHeight - 0.5; });

function resize() {
  if (!renderer) return;
  const L = LEVELS[level], W = innerWidth, H = innerHeight;
  const lobby = document.getElementById('lobby').getBoundingClientRect();
  if (lobby.width) Object.assign(frameBox, { x: (lobby.left + lobby.width / 2) / W, y: (lobby.bottom - Math.max(30, lobby.height * 0.1)) / H, h: lobby.height, w: lobby.width });
  let ratio = Math.min(devicePixelRatio || 1, 2) * L.scale;
  ratio = Math.min(ratio, Math.sqrt(MAX_PIXELS / (W * H)));
  renderer.setPixelRatio(ratio);
  renderer.setSize(W, H, false);
  const w = canvas.width, h = canvas.height;
  if (lens.w !== w || lens.h !== h) lens.size(w, h);
  lens.print.uniforms.uRail.value = 100 / W; // the sidebar
  lens.shafts = L.shafts; lens.blur = L.blur;
  mirrorTarget.setSize(Math.max(2, w >> 1), Math.max(2, h >> 1));
  water.material.uniforms.uRes.value.set(w, h);
  water.material.uniforms.uMirror.value = L.mirror ? 1 : 0;
  if (fireLight.shadow.mapSize.x !== L.shadow) { fireLight.shadow.mapSize.set(L.shadow, L.shadow); fireLight.shadow.map?.dispose(); fireLight.shadow.map = null; }
  const scale = h / (2 * Math.tan(camera.fov * Math.PI / 360));
  for (const p of [sparks, smoke, site?.fall]) if (p?.material.uniforms.uScale) p.material.uniforms.uScale.value = scale;
}

const v = new THREE.Vector3();
/** Point the lens so the fire lands in the middle of the lobby, whatever the window's shape. */
function aim(t, dt) {
  const W = innerWidth, H = innerHeight;
  away += ((isHome ? 0 : 1) - away) * (still.matches ? 1 : 1 - Math.exp(-dt * 4));
  if (Math.abs(away - (isHome ? 0 : 1)) < 0.002) away = isHome ? 0 : 1;
  const ease = 1 - Math.exp(-dt * 2.5);
  mouse.sx += (mouse.x - mouse.sx) * ease; mouse.sy += (mouse.y - mouse.sy) * ease;
  const drift = still.matches ? 0 : 1;
  camera.position.lerpVectors(HOME, AWAY, away);
  camera.position.x += (Math.sin(t * 0.11) * 0.14 + mouse.sx * 0.75) * drift;
  camera.position.y += (Math.sin(t * 0.17 + 1) * 0.05 - mouse.sy * 0.28) * drift;
  camera.rotation.set(-0.055, 0, 0);
  // pixels per metre at the fire: as big as fits
  const perMetre = Math.min(frameBox.h * 0.238, H * 0.118, frameBox.w / 8.6);
  camera.fov = 2 * Math.atan(H / (2 * camera.position.z * perMetre)) * 180 / Math.PI;
  camera.aspect = W / H;
  camera.clearViewOffset();
  camera.updateMatrixWorld();
  v.set(0, 0, 0).project(camera);
  const x = (v.x * 0.5 + 0.5) * W, y = (0.5 - v.y * 0.5) * H;
  camera.setViewOffset(W, H, x - frameBox.x * W, y - (frameBox.y - away * 0.02) * H, W, H);
  camera.updateMatrixWorld();
  lens.focus.uniforms.uFocus.value = camera.position.z;
}

const plane = new THREE.Plane(), clip = new THREE.Vector4(), q4 = new THREE.Vector4();
const MIRROR = new THREE.Matrix4().set(1, 0, 0, 0, 0, -1, 0, 2 * WATER_Y, 0, 0, 1, 0, 0, 0, 0, 1), FLIP = new THREE.Matrix4().makeScale(-1, 1, 1);
/** The world seen from under the lake. The picture comes out left-right flipped; the water undoes it. */
function shootMirror() {
  eye2.matrixWorld.copy(camera.matrixWorld).premultiply(MIRROR).multiply(FLIP);
  eye2.matrixWorldInverse.copy(eye2.matrixWorld).invert();
  eye2.projectionMatrix.copy(camera.projectionMatrix);
  const e = eye2.projectionMatrix.elements;
  e[8] = -e[8];
  plane.set(v.set(0, 1, 0), -WATER_Y + 0.02).applyMatrix4(eye2.matrixWorldInverse); // cut off what's under water
  clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
  q4.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
  clip.multiplyScalar(2 / clip.dot(q4));
  e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1; e[14] = clip.w;
  eye2.projectionMatrixInverse.copy(eye2.projectionMatrix).invert();
  water.visible = false;
  renderer.shadowMap.autoUpdate = false;
  renderer.setRenderTarget(mirrorTarget);
  renderer.clear();
  renderer.render(scene, eye2);
  renderer.shadowMap.autoUpdate = true;
  water.visible = true;
}

// ───────────── the loop ─────────────

let raf = 0, last = 0, clock = 0, count = 0, onFrame = null;
let settle = 0, span = 0, shots = 0, slow = 0, stuck = false; // for judge()

function frame(now, once = false) {
  if (!once) raf = requestAnimationFrame(frame);
  if (!site || broken) return;
  // 60 a second is plenty, and half that when nobody is looking straight at it
  const every = isHome && document.hasFocus() ? 1000 / 60 : 1000 / 30, since = now - last;
  if (!once && since < every - 3) return;
  last = now;
  const dt = Math.min(0.1, since / 1000);
  if (!once) clock += dt;
  const t = U.uTime.value = skyUniforms.uTime.value = clock + 40;

  const flick = 1 + (Math.sin(t * 11.3) + Math.sin(t * 17.9 + 1) + Math.sin(t * 5.1 + 2) * 1.5) * 0.035 + (hash(Math.floor(t * 14), 1) - 0.5) * 0.07;
  fireLight.intensity = FIRE_POWER * flick;
  fireLight.position.set(FIRE[0] + Math.sin(t * 7.1) * 0.035, FIRE[1] + 0.22 + Math.sin(t * 9.7) * 0.04, FIRE[2] + 0.1 + Math.cos(t * 8.3) * 0.035);
  U.uFireBounce.value.copy(FIRE_COLOR).multiplyScalar(FIRE_POWER * flick * 1.35);
  lens.haze.uniforms.uFire.value.copy(FIRE_COLOR).multiplyScalar(FIRE_POWER * flick);
  smoke.material.uniforms.uFire.value.copy(FIRE_COLOR).multiplyScalar(flick);
  for (const m of [flames, sparks, smoke, site.fall]) m.material.uniforms.uTime.value = t;
  if (site.fall.material.uniforms.uFire) {
    const u = site.fall.material.uniforms;
    u.uFire.value.copy(FIRE_COLOR).multiplyScalar(FIRE_POWER * 0.3); u.uMoon.value.copy(moonLight.color).multiplyScalar(moonLight.intensity * 0.3); u.uAir.value.copy(scene.fog.color).multiplyScalar(1.1);
  }

  aim(t, once ? 1 : dt);
  movePeople(t, once ? 1 : dt);
  flames.material.uniforms.uEye.value.copy(camera.position);
  sky.position.copy(camera.position);

  const every2 = LEVELS[level].mirror;
  if (every2 && (count % every2 === 0 || once)) shootMirror();
  sky.position.copy(camera.position);
  lens.render(scene, camera, t, away);
  count++;
  onFrame?.(tags());
  if (!once) judge(since);
}

/** In auto, drop a level when the last couple of seconds ran clearly late on average. */
function judge(since) {
  if (graphics !== 'auto' || !isHome || !document.hasFocus()) { settle = 0; return; }
  const hiccup = since > 400 && !stuck; // once is the window being dragged; twice in a row is the PC
  stuck = since > 400;
  if (hiccup) return;
  settle += since;
  if (settle < 1200) { span = shots = 0; return; } // let a fresh start or a new level warm up
  span += since; shots++;
  if (span < 2500) return;
  slow = span / shots;
  span = shots = 0;
  if (slow < 23.5) return;
  settle = 0;
  if (level < LEVELS.length - 1) { level++; resize(); }
  else if (slow > 45) { tired = true; stop(); } // even the lightest level crawls: go back to the painted forest
}

/** Screen positions for the name tags. */
function tags() {
  const out = [];
  for (const [uuid, p] of people) {
    v.set(0, p.camper.crown, p.camper.asleep ? 0.28 : 0.04).applyMatrix4(p.camper.group.matrixWorld);
    const depth = v.distanceTo(camera.position);
    v.project(camera);
    out.push({ uuid, x: (v.x * 0.5 + 0.5) * innerWidth, y: (0.5 - v.y * 0.5) * innerHeight, depth, tall: 1.9 * innerHeight / (2 * Math.tan(camera.fov * Math.PI / 360) * depth) });
  }
  return out;
}

// ───────────── switching on and off ─────────────

const moving = () => active && !paused && !document.hidden && !still.matches;
function sync() {
  cancelAnimationFrame(raf);
  raf = 0;
  if (moving()) { last = performance.now(); settle = 0; raf = requestAnimationFrame(frame); }
  else if (active && !document.hidden) frame(performance.now(), true);
}

function start() {
  if (active || broken || tired) return;
  try {
    if (!renderer) setup();
    active = true;
    setPlayers(cast);
    setLook(look || flat.state.scene).then(sync).catch(fail);
  } catch (e) { fail(e); }
}
function fail(e) { console.error('3D campsite:', e); broken = true; stop(); }
function stop() {
  active = false;
  building++;
  cancelAnimationFrame(raf);
  canvas.classList.remove('on');
  flat.yield(false);
  dispatchEvent(new CustomEvent('camp:off'));
}

function apply({ scene: name, enabled, paused: p, graphics: g }) {
  weather = enabled;
  if (site) site.fall.visible = weather;
  if (g !== graphics) { graphics = g; tired = false; level = g === 'low' ? 2 : 0; settle = 0; if (active) resize(); }
  if (graphics === 'flat') { if (active) stop(); look = name; return; }
  if (p !== paused) { paused = p; if (active) sync(); }
  if (!active) { look = name; start(); } else if (name !== look) setLook(name).then(sync).catch(fail);
}

addEventListener('forest:change', e => apply(e.detail));
document.addEventListener('visibilitychange', sync);
still.addEventListener('change', sync);
new MutationObserver(() => {
  isHome = document.getElementById('view-home').classList.contains('active');
  if (isHome) resize();
  if (active && !moving()) frame(performance.now(), true);
}).observe(document.getElementById('view-home'), { attributes: true, attributeFilter: ['class'] });
let sizing;
new ResizeObserver(() => { clearTimeout(sizing); sizing = setTimeout(() => { if (active && site) { resize(); if (!moving()) frame(performance.now(), true); } }, 60); }).observe(document.getElementById('lobby'));

window.camp = {
  get active() { return active && !!site; },
  setPlayers,
  set onFrame(fn) { onFrame = fn; },
  stats: () => ({ level, fps: slow ? 1000 / slow : 0, calls: renderer?.info.render.calls, size: [canvas.width, canvas.height] }),
  /** Dev: average GPU milliseconds per frame. */
  async measure(n = 40) {
    const gl = renderer.getContext(), px = new Uint8Array(4);
    cancelAnimationFrame(raf);
    const t0 = performance.now();
    for (let i = 0; i < n; i++) { clock += 1 / 60; last = performance.now() - 16; frame(performance.now(), true); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
    const ms = (performance.now() - t0) / n;
    sync();
    return ms;
  },
};
dispatchEvent(new CustomEvent('camp:ready'));
if (flat.state.scene) apply(flat.state);
