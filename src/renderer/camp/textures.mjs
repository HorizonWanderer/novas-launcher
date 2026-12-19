// Every surface in the camp, painted in code as 16x16 pixel tiles. Each tile is blown up eight
// times with a matching normal map, so each pixel is a tiny bevelled chip that catches the light.
import * as THREE from '../../../node_modules/three/build/three.module.js';
import { rng, hash } from './world.mjs';

const N = 16, UP = 8;
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const pick = (ramp, v) => ramp[Math.min(ramp.length - 1, Math.max(0, Math.floor(v * ramp.length)))];

/** Noise that tiles every 16 pixels. */
function tileNoise(seed, size) {
  const c = N / size, g = (x, y) => hash(((x % c) + c) % c, ((y % c) + c) % c, seed);
  return (x, y) => {
    const fx = x / size, fy = y / size, ix = Math.floor(fx), iy = Math.floor(fy);
    const u = fx - ix, v = fy - iy, s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v);
    return (g(ix, iy) * (1 - s) + g(ix + 1, iy) * s) * (1 - t) + (g(ix, iy + 1) * (1 - s) + g(ix + 1, iy + 1) * s) * t;
  };
}

// Each painter returns [colour, height 0..1, alpha] for a pixel; y runs down from the top.
const speckle = (ramp, seed, soft = 0.5) => {
  const n = tileNoise(seed, 4), r = (x, y) => hash(x, y, seed + 50);
  return (x, y) => { const v = n(x, y) * soft + r(x, y) * (1 - soft); return [pick(ramp, v), v]; };
};
function stones(ramp, gap, seed, count) {
  const r = rng(seed), pts = Array.from({ length: count }, () => [r() * N, r() * N, r()]);
  return (x, y) => {
    let a = 99, b = 99, id = 0;
    for (const p of pts) {
      const dx = Math.abs(x + 0.5 - p[0]), dy = Math.abs(y + 0.5 - p[1]);
      const d = Math.hypot(Math.min(dx, N - dx), Math.min(dy, N - dy));
      if (d < a) { b = a; a = d; id = p[2]; } else if (d < b) b = d;
    }
    if (b - a < 1.1) return [pick(gap, hash(x, y, seed)), 0.05];
    return [pick(ramp, id * 0.65 + hash(x, y, seed) * 0.35), 0.5 + Math.min(0.5, (b - a) * 0.12)];
  };
}
const cloth = (a, b) => (x, y) => {
  const stripe = x % 16 < 8, v = hash(x, y, 31), weave = (x + y) % 2;
  return [pick(stripe ? a : b, v * 0.6 + weave * 0.3), 0.4 + weave * 0.15];
};
const planks = ramp => {
  const n = tileNoise(77, 8);
  return (x, y) => {
    const board = Math.floor(y / 4), seam = y % 4 === 3 || (x + board * 7) % 16 === 0;
    const v = n(x * 0.5, y * 3) * 0.5 + hash(Math.floor(x / 3), y, 78) * 0.5;
    return seam ? [ramp[0], 0.05] : [pick(ramp.slice(1), v), 0.6 + v * 0.2];
  };
};

function painters(p) {
  const dirt = speckle(p.dirt, 3), grass = speckle(p.grass, 5, 0.45), path = speckle(p.path, 8, 0.35);
  const fringe = (top, seed) => (x, y) => (y < 3 + Math.floor(hash(x, 1, seed) * 3) ? top(x, y) : dirt(x, y));
  const wood = ['#2b1c12', '#6f4c2c', '#7d5733', '#8a623b', '#976d43'];
  const bark = tileNoise(21, 4);
  return {
    grass, dirt, path, grassSide: fringe(grass, 6), pathSide: fringe(path, 9),
    stone: speckle(['#4a4f52', '#54595c', '#5d6366', '#666c6f'], 12),
    gravel: stones(['#6b6660', '#7b756d', '#5c5a58', '#8a8378'], ['#3b3835', '#45413d'], 14, 22),
    cobble: stones(['#565c5c', '#666d6c', '#747a77', '#5b6a55'], ['#2c3130', '#343938'], 17, 9),
    bark: (x, y) => {
      const ridge = hash(x, Math.floor((y + Math.floor(hash(x, 0, 22) * 8)) / 6), 23), v = bark(x * 2, y * 0.5) * 0.4 + ridge * 0.6;
      return [pick(p.bark, v), ridge < 0.3 ? 0.05 : 0.4 + v * 0.5];
    },
    logTop: (x, y) => {
      const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
      if (d > 6.6) return [pick(p.bark, hash(x, y, 2)), 0.6];
      return [Math.floor(d + 0.5) % 2 ? '#a67c4e' : pick(['#bb9161', '#c79c6b'], hash(x, y, 4)), 0.4 + (Math.floor(d) % 2) * 0.1];
    },
    // two tiles side by side: a leafy block face, then a round ragged clump for the loose cards
    leaves: Object.assign((x, y) => {
      if (x < 32) { x >>= 1; y >>= 1; }
      const n = hash(x, y, 41), clump = hash(x >> 1, y >> 1, 42), v = n * 0.55 + clump * 0.45;
      const r = x < 32 ? 0 : Math.hypot(x - 47.5, y - 15.5) / 16, hole = x < 32 ? 0.33 : 0.26 + Math.pow(r, 2.2) * 0.62;
      return [pick(p.leaves, v), 0.2 + v * 0.8, v < hole ? 0 : 1];
    }, { w: 64, h: 32, up: 4 }),
    planks: planks(wood),
    crate: (x, y) => {
      const edge = x < 2 || y < 2 || x > 13 || y > 13, nail = (x === 1 || x === 14) && (y === 1 || y === 14), brace = Math.abs(x - y) < 2;
      if (nail) return ['#3b3f42', 0.9];
      if (edge || brace) return [pick(['#8f683d', '#9b7245', '#a67c4e'], hash(x, y, 61)), 0.85];
      return planks(wood)(y, x).map((c, i) => (i ? c * 0.5 : c));
    },
    clothGold: cloth(['#c48a2c', '#d49a38', '#dea848'], ['#d9cfb4', '#e4dbc2', '#eee6d0']),
    clothBerry: cloth(['#94394f', '#a3445b', '#b05068'], ['#d9cfb4', '#e4dbc2', '#eee6d0']),
    blanket: (x, y) => { const c = (x >> 2) + (y >> 2); return [pick(c % 2 ? ['#3f6258', '#48705f'] : ['#8c3d45', '#a14a50'], hash(x, y, 71)), 0.4 + ((x + y) % 2) * 0.15]; },
    pillow: speckle(['#d6ccb3', '#e0d7c0', '#e9e1cd'], 72),
    cheese: (x, y) => {
      const hole = [[3, 4, 2.1], [11, 3, 1.5], [8, 10, 2.5], [14, 12, 1.4], [2, 13, 1.3]].some(([a, b, r]) => Math.hypot(x - a, y - b) < r);
      return hole ? ['#b97816', 0] : [pick(['#e8a92c', '#f0b636', '#f6c347'], hash(x, y, 81)), 0.7];
    },
    iron: speckle(['#25282b', '#2d3134', '#363b3e'], 91),
  };
}

const DEPTH = { grass: 0.4, path: 0.3, dirt: 0.4, gravel: 0.6, leaves: 0.5, clothGold: 0.4, clothBerry: 0.4, pillow: 0.4, blanket: 0.4 };
const ROUGH = { iron: 0.45, cobble: 0.8, stone: 0.82, gravel: 0.85, cheese: 0.55, planks: 0.75, crate: 0.72, leaves: 0.8 };

function texture(data, w, h, srgb) {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** Normals from chip heights, with a bevel round every chip. `h(x, y)` is a pixel's height. */
export function normalMap(w, tall, up, h, strength) {
  const S = w * up, T = tall * up, field = new Float32Array(S * T), data = new Uint8Array(S * T * 4);
  for (let y = 0; y < T; y++) for (let x = 0; x < S; x++) {
    const ex = Math.min(x % up, up - 1 - (x % up)), ey = Math.min(y % up, up - 1 - (y % up));
    field[y * S + x] = h(Math.floor(x / up), Math.floor(y / up)) * 1.5 - (Math.min(ex, ey) === 0 ? 0.35 : 0);
  }
  const f = (x, y) => field[((y + T) % T) * S + ((x + S) % S)];
  for (let y = 0; y < T; y++) for (let x = 0; x < S; x++) {
    const dx = (f(x - 1, y) - f(x + 1, y)) * strength, dy = (f(x, y + 1) - f(x, y - 1)) * strength, l = Math.hypot(dx, dy, 1), o = ((T - 1 - y) * S + x) * 4;
    data[o] = (dx / l * 0.5 + 0.5) * 255; data[o + 1] = (dy / l * 0.5 + 0.5) * 255; data[o + 2] = (1 / l * 0.5 + 0.5) * 255; data[o + 3] = 255;
  }
  return texture(data, S, T, false);
}

export function paint(palette) {
  const out = {}, all = painters(palette);
  for (const [name, fn] of Object.entries(all)) {
    const { w = N, h = N, up = UP } = fn, S = w * up, T = h * up, data = new Uint8Array(S * T * 4), px = Array.from({ length: w * h }, (_, i) => fn(i % w, Math.floor(i / w)));
    for (let y = 0; y < T; y++) for (let x = 0; x < S; x++) {
      const [hex, , a = 1] = px[Math.floor(y / up) * w + Math.floor(x / up)], c = rgb(hex), o = ((T - 1 - y) * S + x) * 4;
      data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = a * 255;
    }
    out[name] = { map: texture(data, S, T, true), normalMap: normalMap(w, h, up, (x, y) => px[y * w + x][1], DEPTH[name] ?? 0.7), roughness: ROUGH[name] ?? 0.92 };
  }
  return out;
}
