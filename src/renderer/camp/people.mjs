// Campers: a Minecraft skin on a jointed body. Elbows, knees and the back bend, and the skin's
// outer layer (hair, hats, jackets) is built from real little blocks instead of a flat shell.
import * as THREE from '../../../node_modules/three/build/three.module.js';
import { normalMap } from './textures.mjs';

const PX = 0.0585; // one skin pixel in metres: 32 of them make a 1.87 m person
const UP = 8, SIZE = 64 * UP;

// bone: [parent, pivot in pixels]
const BONES = {
  hips: [null, [0, 12, 0]], chest: ['hips', [0, 17, 0]], head: ['chest', [0, 24, 0]],
  armR: ['chest', [-5.5, 22, 0]], foreR: ['armR', [-6, 18, 0]], armL: ['chest', [5.5, 22, 0]], foreL: ['armL', [6, 18, 0]],
  legR: ['hips', [-2, 12, 0]], shinR: ['legR', [-2, 6, 0]], legL: ['hips', [2, 12, 0]], shinL: ['legL', [2, 6, 0]],
};
const NAMES = Object.keys(BONES);
const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

// part: skin corner of base and outer layer, box size, box centre, bones above and below a joint
const parts = slim => {
  const w = slim ? 3 : 4, ax = 4 + w / 2;
  return [
    { uv: [0, 0], over: [32, 0], s: [8, 8, 8], c: [0, 28, 0], puff: 0.55, bones: ['head'] },
    { uv: [16, 16], over: [16, 32], s: [8, 12, 4], c: [0, 18, 0], puff: 0.36, bones: ['chest', 'hips', 16] },
    { uv: [40, 16], over: [40, 32], s: [w, 12, 4], c: [-ax, 18, 0], puff: 0.34, bones: ['armR', 'foreR', 18] },
    { uv: [32, 48], over: [48, 48], s: [w, 12, 4], c: [ax, 18, 0], puff: 0.34, bones: ['armL', 'foreL', 18] },
    { uv: [0, 16], over: [0, 32], s: [4, 12, 4], c: [-2, 6, 0], puff: 0.3, bones: ['legR', 'shinR', 6] },
    { uv: [16, 48], over: [0, 48], s: [4, 12, 4], c: [2, 6, 0], puff: 0.3, bones: ['legL', 'shinL', 6] },
  ];
};

/** The six sides of a skin box: where each sits on the skin, and how its pixels map to space. */
const sides = ([u, v], [w, h, d]) => [
  { x: u + d, y: v, w, h: d, n: [0, 1, 0], a: [1, 0, 0], b: [0, 0, 1] },            // top: image down is towards the front
  { x: u + d + w, y: v, w, h: d, n: [0, -1, 0], a: [1, 0, 0], b: [0, 0, 1] },
  { x: u, y: v + d, w: d, h, n: [-1, 0, 0], a: [0, 0, 1], b: [0, -1, 0] },
  { x: u + d, y: v + d, w, h, n: [0, 0, 1], a: [1, 0, 0], b: [0, -1, 0] },
  { x: u + d + w, y: v + d, w: d, h, n: [1, 0, 0], a: [0, 0, -1], b: [0, -1, 0] },
  { x: u + d + w + d, y: v + d, w, h, n: [0, 0, -1], a: [-1, 0, 0], b: [0, -1, 0] },
];

function geometry(pixels, slim) {
  const pos = [], nrm = [], uvs = [], skinI = [], skinW = [], index = [];
  const alpha = (x, y) => pixels[(y * 64 + x) * 4 + 3];

  function quad(part, corners, n, uv) {
    const at = pos.length / 3;
    const flip = (() => { // keep the winding facing outwards whatever the side's axes are
      const [a, b, c] = corners, e = [0, 1, 2].map(i => b[i] - a[i]), f = [0, 1, 2].map(i => c[i] - a[i]);
      return (e[1] * f[2] - e[2] * f[1]) * n[0] + (e[2] * f[0] - e[0] * f[2]) * n[1] + (e[0] * f[1] - e[1] * f[0]) * n[2] < 0;
    })();
    corners.forEach((c, i) => {
      pos.push(c[0] * PX, c[1] * PX, c[2] * PX); nrm.push(...n); uvs.push(uv[i][0] / 64, 1 - uv[i][1] / 64);
      const [upper, lower, joint] = part.bones, k = lower ? 1 - smooth(joint - 1.6, joint + 1.6, c[1]) : 0;
      skinI.push(NAMES.indexOf(upper), lower ? NAMES.indexOf(lower) : 0, 0, 0); skinW.push(1 - k, k, 0, 0);
    });
    index.push(...(flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]).map(i => i + at));
  }

  for (const part of parts(slim)) {
    const { s, c, puff: t } = part, half = s.map(v => v / 2);
    for (const f of sides(part.uv, s)) {
      // plain box, cut into rows so it can bend
      const dot = v => f.n[0] * v[0] + f.n[1] * v[1] + f.n[2] * v[2];
      const reach = Math.abs(dot(half)), rows = f.h;
      const p = (i, j, out = 0) => [0, 1, 2].map(k => c[k] + f.n[k] * (reach + out) + f.a[k] * (i - f.w / 2) + f.b[k] * (j - f.h / 2));
      for (let j = 0; j < rows; j++) {
        const e = 0.05;
        quad(part, [p(0, j), p(f.w, j), p(f.w, j + 1), p(0, j + 1)], f.n, [[f.x + e, f.y + j], [f.x + f.w - e, f.y + j], [f.x + f.w - e, f.y + j + 1], [f.x + e, f.y + j + 1]]);
      }
    }
    sides(part.over, s).forEach((f, side) => {
      const dot = v => Math.abs(f.n[0] * v[0] + f.n[1] * v[1] + f.n[2] * v[2]);
      const reach = dot(half), on = (i, j) => i >= 0 && j >= 0 && i < f.w && j < f.h && alpha(f.x + i, f.y + j) > 110;
      const p = (i, j, out) => [0, 1, 2].map(k => c[k] + f.n[k] * (reach + out) + f.a[k] * (i - f.w / 2) + f.b[k] * (j - f.h / 2));
      // fronts, backs, tops and bottoms reach round the corner so the sides meet cleanly
      const ga = side === 2 || side === 4 ? 0 : t, gb = side < 2 ? t : 0;
      for (let j = 0; j < f.h; j++) for (let i = 0; i < f.w; i++) {
        if (!on(i, j)) continue;
        const i0 = i === 0 ? -ga : i, i1 = i === f.w - 1 ? f.w + ga : i + 1, j0 = j === 0 ? -gb : j, j1 = j === f.h - 1 ? f.h + gb : j + 1;
        const x = f.x + i, y = f.y + j, e = 0.04, mid = [x + 0.5, y + 0.5], flat = [mid, mid, mid, mid];
        quad(part, [p(i0, j0, t), p(i1, j0, t), p(i1, j1, t), p(i0, j1, t)], f.n, [[x + e, y + e], [x + 1 - e, y + e], [x + 1 - e, y + 1 - e], [x + e, y + 1 - e]]);
        const neg = v => v.map(k => -k);
        if (!on(i - 1, j)) quad(part, [p(i0, j0, 0), p(i0, j0, t), p(i0, j1, t), p(i0, j1, 0)], neg(f.a), flat);
        if (!on(i + 1, j)) quad(part, [p(i1, j0, 0), p(i1, j0, t), p(i1, j1, t), p(i1, j1, 0)], f.a, flat);
        if (!on(i, j - 1)) quad(part, [p(i0, j0, 0), p(i0, j0, t), p(i1, j0, t), p(i1, j0, 0)], neg(f.b), flat);
        if (!on(i, j + 1)) quad(part, [p(i0, j1, 0), p(i0, j1, t), p(i1, j1, t), p(i1, j1, 0)], f.b, flat);
      }
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinI, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinW, 4));
  g.setIndex(index);
  return g;
}

/** Any skin image as 64x64 pixels; old 64x32 skins get their left limbs mirrored from the right. */
function readSkin(image) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d', { willReadFrequently: true }), k = image.width / 64;
  g.imageSmoothingEnabled = false;
  g.drawImage(image, 0, 0, 64, image.height / k);
  if (image.height * 2 === image.width) {
    const flip = (sx, sy, w, h, dx, dy) => { g.save(); g.translate(dx + w, dy); g.scale(-1, 1); g.drawImage(c, sx, sy, w, h, 0, 0, w, h); g.restore(); };
    for (const [sx, dx] of [[0, 16], [40, 32]]) {
      flip(sx + 4, 16, 4, 4, dx + 4, 48); flip(sx + 8, 16, 4, 4, dx + 8, 48);
      flip(sx, 20, 4, 12, dx + 8, 52); flip(sx + 4, 20, 4, 12, dx + 4, 52); flip(sx + 8, 20, 4, 12, dx, 52); flip(sx + 12, 20, 4, 12, dx + 12, 52);
    }
    // a solid hat area on these skins means "no hat"
    const hat = g.getImageData(32, 0, 32, 16).data;
    let clear = false;
    for (let i = 3; i < hat.length; i += 4) if (hat[i] < 128) { clear = true; break; }
    if (!clear) g.clearRect(32, 0, 32, 16);
  }
  return g.getImageData(0, 0, 64, 64).data;
}

function skinTexture(pixels) {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const s = (Math.floor(y / UP) * 64 + Math.floor(x / UP)) * 4, o = ((SIZE - 1 - y) * SIZE + x) * 4;
    data[o] = pixels[s]; data[o + 1] = pixels[s + 1]; data[o + 2] = pixels[s + 2]; data[o + 3] = 255;
  }
  const t = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}

let bevel;

// Standing people differ a little: warm their hands, hang about, or toast some cheese.
const IDLES = [
  (b, t, k) => { // warming hands
    const rub = Math.sin(t * 5) * 0.05 * smooth(0.2, 0.8, Math.sin(t * 0.35 + k));
    b.armR.rotation.set(-0.85 + rub, 0, 0.16); b.armL.rotation.set(-0.85 - rub, 0, -0.16);
    b.foreR.rotation.set(-0.5, 0, 0); b.foreL.rotation.set(-0.5, 0, 0);
    b.chest.rotation.x = 0.1; b.head.rotation.x = 0.12;
  },
  (b, t) => { // relaxed, weight on one leg
    b.armR.rotation.set(0.06 + Math.sin(t * 0.8) * 0.04, 0, -0.07); b.armL.rotation.set(-0.1 - Math.sin(t * 0.8) * 0.04, 0, 0.09);
    b.foreR.rotation.set(-0.22, 0, 0); b.foreL.rotation.set(-0.35, 0, 0);
    b.legL.rotation.set(-0.12, 0, 0.06); b.shinL.rotation.set(0.2, 0, 0);
    b.head.rotation.x = 0.04;
  },
  (b, t) => { // toasting cheese on a stick
    b.armR.rotation.set(-0.75 + Math.sin(t * 0.9) * 0.04, 0.1, -0.02); b.foreR.rotation.set(-0.42 + Math.sin(t * 1.3) * 0.03, 0, 0);
    b.armL.rotation.set(0.02, 0, 0.1); b.foreL.rotation.set(-0.3, 0, 0);
    b.chest.rotation.x = 0.05; b.head.rotation.x = 0.14;
  },
];

export class Camper {
  constructor(patch) {
    this.group = new THREE.Group();
    this.grey = { value: 0 };
    this.bones = {};
    for (const n of NAMES) this.bones[n] = new THREE.Bone();
    for (const n of NAMES) {
      const [parent, p] = BONES[n], q = parent ? BONES[parent][1] : [0, 0, 0];
      this.bones[n].position.set((p[0] - q[0]) * PX, (p[1] - q[1]) * PX, (p[2] - q[2]) * PX);
      if (parent) this.bones[parent].add(this.bones[n]);
    }
    bevel ||= normalMap(64, 64, UP, () => 0, 0.32);
    this.material = new THREE.MeshStandardMaterial({ roughness: 0.72, normalMap: bevel });
    patch(this.material, this.grey);
    this.group.add(this.bones.hips);
    this.bones.hips.updateMatrixWorld(true);
    this.skeleton = new THREE.Skeleton(NAMES.map(n => this.bones[n]));
    this.seed = 0; this.idle = 0; this.asleep = null; this.mesh = null;
  }

  wear(image, slim) {
    const pixels = readSkin(image), g = geometry(pixels, slim);
    this.material.map?.dispose();
    const had = !!this.material.map;
    this.material.map = skinTexture(pixels);
    if (!had) this.material.needsUpdate = true;
    if (this.mesh) { this.mesh.geometry.dispose(); this.mesh.geometry = g; return; }
    this.mesh = new THREE.SkinnedMesh(g, this.material);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);
    this.mesh.bind(this.skeleton, new THREE.Matrix4());
  }

  /** Something to hold, attached to the right hand. */
  hold(object) {
    if (this.held) this.bones.foreR.remove(this.held);
    this.held = object;
    if (object) { object.position.set(0, -5.2 * PX, 0); this.bones.foreR.add(object); }
  }

  pose(t) {
    const b = this.bones, k = this.seed;
    for (const n of NAMES) b[n].rotation.set(0, 0, 0);
    t += k * 10;
    if (this.asleep) { // sitting on a log, chin on chest
      const breath = Math.sin(t * 1.1), nod = Math.pow(Math.max(0, Math.sin(t * 0.23)), 24) * 0.25;
      b.hips.position.y = 6.6 * PX;
      b.hips.rotation.x = 0.1;
      b.chest.rotation.set(0.34 + breath * 0.025, 0, (k - 0.5) * 0.16);
      b.head.rotation.set(0.5 + breath * 0.03 + nod, (k - 0.5) * 0.3, (k > 0.5 ? 1 : -1) * 0.2);
      for (const [s, leg, shin, arm, fore] of [[1, 'legL', 'shinL', 'armL', 'foreL'], [-1, 'legR', 'shinR', 'armR', 'foreR']]) {
        b[leg].rotation.set(-1.62, 0, s * (0.12 + k * 0.08)); b[shin].rotation.set(1.5 - k * 0.25, 0, 0);
        b[arm].rotation.set(-0.72, 0, s * 0.05); b[fore].rotation.set(-0.55, 0, -s * 0.28);
      }
      return;
    }
    b.hips.position.y = (12 + Math.sin(t * 1.5) * 0.05) * PX;
    b.legR.rotation.z = -0.05; b.legL.rotation.z = 0.05;
    b.head.rotation.set(0, 0, 0);
    IDLES[this.idle](b, t, k);
    b.chest.rotation.x += Math.sin(t * 1.5) * 0.018;
    b.chest.rotation.y = Math.sin(t * 0.31) * 0.07;
    // glance around: mostly at the fire, now and then at a neighbour or the camera
    const look = Math.sin(t * 0.21) + Math.sin(t * 0.13 + 2);
    b.head.rotation.y = smooth(0.6, 1.1, look) * 0.6 - smooth(0.6, 1.1, -look) * 0.6;
    b.head.rotation.x += Math.sin(t * 0.5) * 0.04;
  }

  /** Where the name tag goes, in the group's own space. */
  get crown() { return (this.asleep ? 24.5 : 33.5) * PX; }

  dispose() {
    this.mesh?.geometry.dispose();
    this.material.map?.dispose();
    this.material.dispose();
    this.skeleton.dispose();
  }
}

export function plainSkin(colour) { // for players whose skin couldn't be fetched
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const box = (fill, x, y, w, h) => { g.fillStyle = fill; g.fillRect(x, y, w, h); };
  box('#c99a74', 0, 0, 32, 16);
  box('#4a3426', 8, 0, 8, 8); box('#4a3426', 0, 8, 32, 2); box('#4a3426', 24, 8, 8, 5);
  box('#f1ede4', 9, 12, 2, 1); box('#f1ede4', 13, 12, 2, 1); box('#23303a', 10, 12, 1, 1); box('#23303a', 13, 12, 1, 1);
  box(colour, 16, 16, 24, 16); box(colour, 40, 16, 16, 16); box(colour, 32, 48, 16, 16);
  box('#c99a74', 40, 29, 16, 3); box('#c99a74', 32, 61, 16, 3);
  box('#3a4556', 0, 16, 16, 16); box('#3a4556', 16, 48, 16, 16);
  box('#2a221c', 0, 29, 16, 3); box('#2a221c', 16, 61, 16, 3);
  return c;
}
