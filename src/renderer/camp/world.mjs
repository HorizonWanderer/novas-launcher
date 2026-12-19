// The campsite as plain arrays: terrain, trees, tents and grass, in metres (one block = 1 m).
// Used twice, so it must stay deterministic and free of DOM or three.js: the renderer turns the
// arrays into meshes, and build/bake-camp.mjs ray traces light for exactly the same vertices.
// After any change here run `npm run bake`.
//
// +y is up, the fire burns at the origin, and the camera looks towards -z from (0, 3, 13).

const X0 = -36, X1 = 36, Y0 = -5, Y1 = 27, Z0 = -60, Z1 = 10;
const NX = X1 - X0, NY = Y1 - Y0, NZ = Z1 - Z0;
export const BOUNDS = { X0, X1, Y0, Y1, Z0, Z1 };
export const WATER_Y = -0.32;
export const FIRE = [0, 0.75, 0];
export const AIR = 0, GRASS = 1, DIRT = 2, STONE = 3, GRAVEL = 4, LOG = 5, LEAF = 6, PATH = 7, COBBLE = 8;

const norm = v => { const l = Math.hypot(...v) || 1; return v.map(c => c / l); };
/** Towards the moon (or the low sun): behind the camp, so it rims everyone with light. */
export const MOON = norm([0.34, 0.50, -0.80]);

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const hash = (x, y, z = 0) => {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 2147483647 - 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
function noise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz, 7), b = hash(ix + 1, iz, 7), c = hash(ix, iz + 1, 7), d = hash(ix + 1, iz + 1, 7);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}

/** < 1 is lake, 1 to about 1.3 is shore. */
export const lake = (x, z) => ((x - 4.5) / 14.5) ** 2 + ((z + 20.5) / 9) ** 2 + (noise(x * 0.22, z * 0.22) - 0.5) * 0.55;

/** Ground level, in whole blocks, at the middle of a column. */
export function height(x, z) {
  const l = lake(x, z);
  if (l < 1) return l < 0.6 ? -3 : -2;
  if (l < 1.16) return -1;
  const away = Math.hypot(x / 1.15, z);
  const sides = Math.max(0, Math.abs(x - 1) - 10) * 0.26;
  const back = Math.max(0, -z - 32) * (0.05 + 0.19 * (1 - valley(x, z)));
  const rough = (noise(x * 0.13 + 40, z * 0.13) * 2.6 - 0.8) * smooth(8, 15, away);
  return Math.round(Math.min(11, Math.max(0, sides + back + rough)));
}

/** Screen-space gap that keeps the lake, the far shore and the moon in view. */
const inGap = (x, z) => { const a = x / (13 - z); return a > -0.075 && a < 0.40; };
/** 1 in the middle of that gap, 0 outside it. */
export const valley = (x, z) => { const a = x / (13 - z); return smooth(-0.13, -0.02, a) * (1 - smooth(0.33, 0.46, a)); };

export function treeSpots() {
  const r = rng(20261), out = [];
  for (let gz = Z0 + 2; gz < 4; gz += 3) {
    for (let gx = X0 + 3; gx < X1 - 3; gx += 3) {
      const x = Math.floor(gx + r() * 2.6), z = Math.floor(gz + r() * 2.6), roll = r(), size = r();
      if (roll < 0.14) continue;
      if (lake(x + 0.5, z + 0.5) < 1.3) continue;
      if (z > -7 && Math.abs(x + 0.5) < 8.4) continue;        // the clearing
      if (z > -13 && inGap(x, z)) continue;                    // between camp and water
      if (z > -9 && Math.abs(x + 0.5) < 5) continue;
      out.push({ x, z, size, low: inGap(x, z) });
    }
  }
  out.push({ x: -5, z: 5, size: 0.75, near: true });           // dark, blurred, frames the left edge
  return out;
}

function pine(put, x, g, z, t, r) {
  const h = t.near ? 12 : t.low ? 3 + Math.floor(t.size * 3) : (Math.abs(x) > 10 ? 9 : 6) + Math.floor(t.size * 6); // short enough in the middle to see their tips
  const first = t.near ? 7 : t.low ? 1 : 2 + Math.floor(r() * 2);
  for (let y = 0; y < h; y++) put(x, g + y, z, LOG);
  let ring = 0;
  for (let y = h + 1; y >= first; y--) {                        // from the tip down
    const down = h + 1 - y, widest = t.low ? 1.9 : 3.2;
    ring = down < 2 ? down * 0.9 : Math.min(widest, 0.9 + (down / h) * 3.1) * (down % 2 ? 1 : 0.55);
    const R = Math.ceil(ring);
    for (let dx = -R; dx <= R; dx++) for (let dz = -R; dz <= R; dz++) {
      const d = Math.hypot(dx, dz);
      if (d > ring + 0.25 || (d > ring - 0.6 && r() < 0.2)) continue;
      put(x + dx, g + y, z + dz, LEAF, [x + 0.5, g + y - 1.2, z + 0.5]);
    }
  }
}

function broadleaf(put, x, g, z, t, r) {
  const h = t.near ? 9 : t.low ? 2 : 4 + Math.floor(t.size * 4);
  for (let y = 0; y < h; y++) put(x, g + y, z, LOG);
  const blobs = [[0, h + 0.6, 0, t.low ? 2 : 2.7]];
  const n = t.low ? 2 : 4, a0 = r() * 6.28;
  for (let i = 0; i < n; i++) {
    const a = a0 + (i / n) * 6.28, d = 1.5 + r() * 0.9;
    blobs.push([Math.cos(a) * d, h - 0.6 + r() * 1.5, Math.sin(a) * d, 1.6 + r() * 0.8]);
  }
  const c = [x + 0.5, g + h, z + 0.5];
  for (const [bx, by, bz, br] of blobs) {
    const R = Math.ceil(br);
    for (let dx = -R; dx <= R; dx++) for (let dy = -R; dy <= R; dy++) for (let dz = -R; dz <= R; dz++) {
      const d = Math.hypot(dx, dy * 1.25, dz);
      if (d > br || (d > br - 0.7 && r() < 0.22)) continue;
      put(Math.round(x + bx + dx), Math.round(g + by + dy), Math.round(z + bz + dz), LEAF, c);
    }
  }
}

// ───────────── mesh building ─────────────

class Quads {
  constructor() { this.pos = []; this.nrm = []; this.uv = []; this.tint = []; this.blk = null; }
  /** Corners run anticlockwise seen from the front. */
  add(p, n, uv, tint) {
    for (let i = 0; i < 4; i++) {
      this.pos.push(p[i][0], p[i][1], p[i][2]);
      const nn = Array.isArray(n[0]) ? n[i] : n;
      this.nrm.push(nn[0], nn[1], nn[2]);
      this.uv.push(uv[i][0], uv[i][1]);
      this.tint.push(tint[0], tint[1], tint[2]);
    }
  }
}

// face: normal, then u axis and v axis with cross(u, v) = normal
const FACES = [
  { n: [0, 1, 0], o: [0, 1, 1], u: [1, 0, 0], v: [0, 0, -1] },
  { n: [0, -1, 0], o: [0, 0, 0], u: [1, 0, 0], v: [0, 0, 1] },
  { n: [0, 0, 1], o: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
  { n: [0, 0, -1], o: [1, 0, 0], u: [-1, 0, 0], v: [0, 1, 0] },
  { n: [1, 0, 0], o: [1, 0, 1], u: [0, 0, -1], v: [0, 1, 0] },
  { n: [-1, 0, 0], o: [0, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
];
const UV = [[0, 0], [1, 0], [1, 1], [0, 1]];
const spin = (uv, k) => {
  let [u, v] = uv;
  if (k & 1) u = 1 - u;
  if (k & 2) v = 1 - v;
  return k & 4 ? [v, u] : [u, v];
};

/** Rotation matrix (rows) for Y, then X, then Z. */
function rotation(ry = 0, rx = 0, rz = 0) {
  const cy = Math.cos(ry), sy = Math.sin(ry), cx = Math.cos(rx), sx = Math.sin(rx), cz = Math.cos(rz), sz = Math.sin(rz);
  return [
    [cy * cz + sy * sx * sz, -cy * sz + sy * sx * cz, sy * cx],
    [cx * sz, cx * cz, -sx],
    [-sy * cz + cy * sx * sz, sy * sz + cy * sx * cz, cy * cx],
  ];
}
const mul = (m, v) => m.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
const mulM = (a, b) => a.map(r => [0, 1, 2].map(c => r[0] * b[0][c] + r[1] * b[1][c] + r[2] * b[2][c]));

/** Leaf cubes plus loose cards that break up their edges. Returns the middle of each block. */
function leafQuads(leafOf, at, leaves, cards) {
  leaves.blk = [];
  const blocks = [];
  for (const [key, c] of leafOf) {
    const [x, y, z] = key.split(',').map(Number);
    const open = FACES.filter(f => at(x + f.n[0], y + f.n[1], z + f.n[2]) === AIR);
    if (!open.length) continue;
    const id = blocks.length / 3, mid = [x + 0.5, y + 0.5, z + 0.5];
    blocks.push(...mid);
    // normals point away from the trunk, so a whole tree shades like one soft shape
    const out = norm([mid[0] - c[0], (mid[1] - c[1]) * 0.8 + 0.35, mid[2] - c[2]]);
    const s = 0.8 + hash(x, y, z) * 0.36, tint = [s * (0.94 + hash(z, x, y) * 0.14), s, s * 0.97];
    for (const f of open) {
      const uv = UV.map(p => spin(p, Math.floor(hash(x, y, z * 3 + f.n[0]) * 4))).map(([u, v]) => [0.01 + u * 0.48, v]); // left half of the tile
      leaves.add(UV.map(([u, v]) => [0, 1, 2].map(a => [x, y, z][a] + f.o[a] + f.u[a] * u + f.v[a] * v)), norm(f.n.map((v, i) => v * 0.5 + out[i])), uv, tint);
      leaves.blk.push(id, id, id, id);
    }
    for (let i = 0; i < cards(z); i++) {
      const m = rotation(hash(x, y * 3 + i, z) * 6.28, (hash(y, z, x + i) - 0.5) * 1.5, (hash(z, x * 5, y + i) - 0.5) * 1.2);
      const size = 0.98, p = [[-size, -size, 0], [size, -size, 0], [size, size, 0], [-size, size, 0]].map(v => mul(m, v).map((c2, a) => c2 + mid[a] + out[a] * 0.12));
      leaves.add(p, out, UV.map(([u, v]) => [0.51 + u * 0.48, v]), tint); // right half: a ragged clump
      leaves.blk.push(id, id, id, id);
    }
  }
  return blocks;
}

/** One free-standing tree around the origin, for the woods beyond the baked area. */
export function distantTree(kind, seed) {
  const cells = new Map(), leafOf = new Map(), r = rng(seed), leaves = new Quads(), bark = new Quads();
  const at = (x, y, z) => cells.get(`${x},${y},${z}`) || AIR;
  const put = (x, y, z, t, c) => {
    if (at(x, y, z) !== AIR) return;
    cells.set(`${x},${y},${z}`, t);
    if (t === LEAF) leafOf.set(`${x},${y},${z}`, c);
  };
  (kind === 'pine' ? pine : broadleaf)(put, 0, 0, 0, { size: 0.3 + (seed % 3) * 0.3 }, r);
  const blocks = leafQuads(leafOf, at, leaves, () => 1);
  let top = 1;
  for (let i = 1; i < blocks.length; i += 3) top = Math.max(top, blocks[i]);
  for (const f of FACES.slice(2)) bark.add(UV.map(([u, v]) => [0, 1, 2].map(a => f.o[a] + f.u[a] * u + f.v[a] * v * 5)), f.n, UV.map(([u, v]) => [u, v * 5]), [1, 1, 1]);
  return { leaves, bark, blocks, top };
}

export function buildWorld(kind) {
  const r = rng(kind === 'pine' ? 11 : 12);
  const grid = new Uint8Array(NX * NY * NZ);
  const at = (x, y, z) => (x < X0 || x >= X1 || y < Y0 || y >= Y1 || z < Z0 || z >= Z1 ? AIR : grid[(x - X0) + NX * ((z - Z0) + NZ * (y - Y0))]);
  const set = (x, y, z, t) => { if (x >= X0 && x < X1 && y >= Y0 && y < Y1 && z >= Z0 && z < Z1) grid[(x - X0) + NX * ((z - Z0) + NZ * (y - Y0))] = t; };
  const ground = (x, z) => height(x + 0.5, z + 0.5);

  // ── terrain ──
  for (let x = X0; x < X1; x++) for (let z = Z0; z < Z1; z++) {
    const g = ground(x, z), l = lake(x + 0.5, z + 0.5), d = Math.hypot(x + 0.5, z + 0.5);
    for (let y = Y0; y < g; y++) set(x, y, z, y < g - 3 ? STONE : DIRT);
    let top = GRASS;
    if (l < 1.16) top = hash(x, z, 3) < 0.75 ? GRAVEL : DIRT;
    else if (d < 2.5 + noise(x * 0.8, z * 0.8) * 1.5) top = PATH;
    else if (z < 0 && z > -12 && Math.abs(x - 0.5 - Math.sin(z * 0.5) * 0.9) < 0.9) top = hash(x, z, 5) < 0.75 ? PATH : GRASS; // down to the water
    set(x, g - 1, z, top);
  }
  for (const [bx, bz, s] of [[-9, -8, 2], [9, -9, 2], [-4, -11, 1], [13, -11, 2], [-13, -15, 3], [-7, 1, 1]]) {
    for (let dx = 0; dx < s; dx++) for (let dz = 0; dz < s; dz++) for (let dy = 0; dy < s; dy++) {
      if (s > 1 && hash(bx + dx, dy, bz + dz) < 0.32) continue;
      set(bx + dx, ground(bx + dx, bz + dz) + dy, bz + dz, COBBLE);
    }
  }

  // ── trees ──
  const leafOf = new Map();
  const put = (x, y, z, t, centre) => {
    if (at(x, y, z) !== AIR) return;
    set(x, y, z, t);
    if (t === LEAF && at(x, y, z) === LEAF) leafOf.set(`${x},${y},${z}`, centre);
  };
  for (const t of treeSpots()) {
    const g = ground(t.x, t.z);
    (kind === 'pine' || (hash(t.x, t.z, 9) < 0.22 && !t.near) ? pine : broadleaf)(put, t.x, g, t.z, t, r);
  }

  // ── blocks to quads ──
  const mats = {};
  const mat = name => (mats[name] ||= new Quads());
  const solid = t => t !== AIR && t !== LEAF;
  const TILE = {
    [GRASS]: ['grass', 'dirt', 'grassSide'], [DIRT]: ['dirt', 'dirt', 'dirt'], [STONE]: ['stone', 'stone', 'stone'],
    [GRAVEL]: ['gravel', 'gravel', 'gravel'], [LOG]: ['logTop', 'logTop', 'bark'], [PATH]: ['path', 'dirt', 'pathSide'], [COBBLE]: ['cobble', 'cobble', 'cobble'],
  };
  for (let y = Y0; y < Y1; y++) for (let z = Z0; z < Z1; z++) for (let x = X0; x < X1; x++) {
    const t = at(x, y, z);
    if (!solid(t)) continue;
    const near = Math.hypot(x + 0.5, z + 0.5) < 10;
    FACES.forEach((f, fi) => {
      const [nx, ny, nz] = f.n;
      if (fi === 1 && t !== LOG) return;
      if (x + nx < X0 || x + nx >= X1 || z + nz < Z0 || z + nz >= Z1 || y + ny < Y0) return;
      if (solid(at(x + nx, y + ny, z + nz))) return;
      const name = TILE[t][fi < 2 ? fi : 2];
      const h = hash(x * 7 + fi, y, z), patch = noise(x * 0.35 + 9, z * 0.35);
      const b = 0.88 + h * 0.2;
      const tint = t === GRASS ? [b * (0.84 + patch * 0.34), b * (0.93 + patch * 0.12), b * (1.04 - patch * 0.2)] : [b, b, b];
      const k = fi < 2 ? Math.floor(h * 8) : h < 0.5 ? 0 : 1;
      const n = near ? 2 : 1;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const c = UV.map(([u, v]) => [(i + u) / n, (j + v) / n]);
        mat(name).add(
          c.map(([u, v]) => [0, 1, 2].map(a => [x, y, z][a] + f.o[a] + f.u[a] * u + f.v[a] * v)),
          f.n, c.map(p => spin(p, k)), tint,
        );
      }
    });
  }

  // ── leaves ──
  const leaves = mat('leaves');
  const blocks = leafQuads(leafOf, at, leaves, z => (z < -34 ? 1 : 2));

  // ── props, built from turned boxes ──
  const boxes = []; // { inv: rotation transposed, c, half } for the light baker
  const lanterns = [], bulbs = [];
  function box(name, parent, c, size, rot = [0, 0, 0], opt = {}) {
    const m = mulM(parent.m, rotation(...rot)), centre = mul(parent.m, c).map((v, i) => v + parent.p[i]);
    const half = size.map(s => s / 2), b = opt.tint ?? 0.92 + hash(c[0] * 99, c[1] * 99, c[2] * 99) * 0.16;
    if (!opt.ghost) boxes.push({ inv: [0, 1, 2].map(i => [m[0][i], m[1][i], m[2][i]]), c: centre, half });
    for (const f of FACES) {
      const ax = f.u.findIndex(v => v), ay = f.v.findIndex(v => v);
      const cells = Math.max(size[ax], size[ay]) > 1.2 ? 4 : 1;
      for (let i = 0; i < cells; i++) for (let j = 0; j < cells; j++) {
        const c4 = UV.map(([u, v]) => [(i + u) / cells, (j + v) / cells]);
        const p = c4.map(([u, v]) => mul(m, [0, 1, 2].map(a => (f.o[a] + f.u[a] * u + f.v[a] * v - 0.5) * size[a])).map((v2, a) => v2 + centre[a]));
        const su = opt.fit ? 1 : size[ax], sv = opt.fit ? 1 : size[ay];
        mat(name).add(p, mul(m, f.n), c4.map(([u, v]) => (opt.turn ? [v * sv, u * su] : [u * su, v * sv])), [b, b, b]);
      }
    }
    return centre;
  }
  const group = (x, y, z, ry = 0) => ({ p: [x, y, z], m: rotation(ry) });

  function tent(x, z, ry, cloth) {
    const g = group(x, ground(Math.floor(x), Math.floor(z)), z, ry), W = 1.35, H = 2.05, L = 2.9;
    const slope = Math.hypot(W, H), a = Math.atan2(W, H);
    for (const s of [-1, 1]) {
      box(cloth, g, [s * W / 2, H / 2, 0], [0.07, slope + 0.1, L], [0, 0, s * a]);
      box('planks', g, [s * W / 2, H / 2 + 0.06, L / 2 - 0.02], [0.1, slope + 0.5, 0.1], [0, 0, s * a], { turn: true });
      box('planks', g, [s * (W + 0.42), 0.1, L / 2 - 0.3], [0.07, 0.34, 0.07], [0, 0, -s * 0.4]);
    }
    for (let i = 0; i < 10; i++) { // stepped back wall
      const w = W * 2 * (1 - (i + 0.5) / 10) - 0.06;
      if (w > 0.05) box(cloth, g, [0, (i + 0.5) * H / 10, -L / 2 + 0.1], [w, H / 10, 0.06]);
    }
    box('planks', g, [0, H + 0.02, 0], [0.09, 0.09, L + 0.3], [0, 0, 0], { turn: true });
    box('blanket', g, [0.42, 0.1, -0.05], [0.8, 0.2, 2.1]);
    box('pillow', g, [0.42, 0.26, -0.85], [0.62, 0.16, 0.4]);
  }
  tent(-5.15, -4.3, 0.62, 'clothGold');
  tent(5.5, -4.9, -0.55, 'clothBerry');

  function crate(x, z, ry, s = 0.86, y = 0) { box('crate', group(x, y, z, ry), [0, s / 2, 0], [s, s, s], [0, 0, 0], { fit: true }); }
  crate(-3.35, -3.75, 0.2);
  crate(-3.5, -4.75, -0.35, 0.8);
  crate(3.9, -2.7, 0.5, 0.82);
  // a cheese wheel with a wedge gone, because of course
  function cheese(x, y, z, ry, s) {
    const g = group(x, y, z, ry);
    const rows = [[-3, 4], [-2, 6], [-1, 6], [0, 6], [1, 6], [2, 4]];
    for (const [row, w] of rows) for (let i = 0; i < w; i++) {
      const cx = i - w / 2 + 0.5, cz = row + 0.5;
      if (cx > 0 && cz > 0 && cz < cx * 2.2 + 0.4) continue;
      box('cheese', g, [cx * s, s * 1.1, cz * s], [s, s * 2.2, s], [0, 0, 0], { tint: 1 });
    }
  }
  cheese(-3.35, 0.86, -3.75, 0.5, 0.115);
  cheese(3.9, 0.82, -2.7, -2.2, 0.095);

  function post(x, z, ry, h) {
    const g = group(x, ground(Math.floor(x), Math.floor(z)), z, ry);
    box('bark', g, [0, h / 2, 0], [0.2, h, 0.2]);
    box('planks', g, [0.3, h - 0.16, 0], [0.8, 0.12, 0.12]);
    box('iron', g, [0.58, h - 0.3, 0], [0.04, 0.2, 0.04]);
    lantern(g, 0.58, h - 0.62, 0);
    return mul(g.m, [0, h, 0]).map((v, i) => v + g.p[i]);
  }
  function lantern(g, x, y, z) {
    box('iron', g, [x, y + 0.2, z], [0.26, 0.07, 0.26]);
    box('iron', g, [x, y - 0.17, z], [0.28, 0.06, 0.28]);
    for (const a of [-1, 1]) for (const b of [-1, 1]) box('iron', g, [x + a * 0.11, y, z + b * 0.11], [0.035, 0.36, 0.035], [0, 0, 0], { ghost: true });
    lanterns.push(box('glow', g, [x, y - 0.01, z], [0.17, 0.27, 0.17], [0, 0, 0], { ghost: true, tint: 1 }));
  }
  const left = post(-3.75, -2.5, 0.5, 2.9), right = post(4.35, -3.55, 2.7, 3.0);
  lantern(group(0, 0, 0), 4.6, 0.2, -2.3);

  // string lights, sagging from the tree line to each post and across the back of the camp
  function string(a, b, sag, n) {
    let prev = a;
    for (let i = 1; i <= n; i++) {
      const t = i / n, p = [0, 1, 2].map(k => a[k] + (b[k] - a[k]) * t - (k === 1 ? Math.sin(t * Math.PI) * sag : 0));
      const d = p.map((v, k) => v - prev[k]), len = Math.hypot(...d);
      box('iron', { p: prev.map((v, k) => v + d[k] / 2), m: rotation(Math.atan2(-d[2], d[0]), 0, Math.asin(d[1] / len)) }, [0, 0, 0], [len, 0.022, 0.022], [0, 0, 0], { ghost: true });
      if (i < n) bulbs.push([p[0], p[1] - 0.09, p[2]]);
      prev = p;
    }
  }
  string([-8, 4.6, -5.5], left, 0.7, 8);
  string(left, right, 0.55, 15);
  string(right, [8.6, 4.8, -7], 0.6, 8);

  // the fire pit: a ring of stones (the logs and flames belong to the renderer)
  for (let i = 0; i < 17; i++) {
    const a = (i / 17) * Math.PI * 2, s = 0.17 + hash(i, 4, 4) * 0.09, d = 0.84 + hash(i, 1, 2) * 0.07;
    box('cobble', group(Math.cos(a) * d, 0, Math.sin(a) * d, -a), [0, s * 0.3, 0], [s * 1.1, s * 0.95, s * 1.4], [(hash(i, 2, 2) - 0.5) * 0.4, (hash(i, 3, 3) - 0.5) * 0.3, 0]);
  }
  // loose stones and firewood
  for (let i = 0; i < 46; i++) {
    const a = r() * 6.28, d = 2.4 + r() * 7, x = Math.cos(a) * d * 1.2, z = Math.sin(a) * d;
    if (z > 7 || z < -9 || ground(Math.floor(x), Math.floor(z)) !== 0) { r(); continue; }
    const s = 0.08 + r() * 0.16;
    box('cobble', group(x, 0, z, a * 3), [0, s * 0.25, 0], [s * 1.5, s * 0.9, s]);
  }
  const pile = group(2.95, 0, -3.75, 0.35);
  for (const [px, py] of [[-0.3, 0.12], [0, 0.12], [0.3, 0.12], [-0.15, 0.36], [0.15, 0.36], [0, 0.6]]) box('bark', pile, [px, py, 0], [0.24, 0.24, 1.05], [0, 0, 0], { turn: true });

  // ── grass, flowers and mushrooms: one entry per plant ──
  const plants = [];
  const blocked = (x, z) => boxes.some(b => b.half[0] + b.half[2] > 0.5 && b.c[1] < 1.4 && Math.hypot(b.c[0] - x, b.c[2] - z) < 0.62);
  for (let x = -17; x < 20; x++) for (let z = -13; z < 8; z++) {
    const g = ground(x, z), top = at(x, g - 1, z);
    if (at(x, g, z) !== AIR || (top !== GRASS && top !== PATH && top !== GRAVEL)) continue;
    if (Math.abs(x) > 4 + (13 - z) * 0.75) continue; // never on screen
    const lush = noise(x * 0.3 + 3, z * 0.3 + 8);
    const count = top === GRASS ? 5 + Math.floor(lush * 9) : r() < 0.3 ? 1 : 0;
    for (let i = 0; i < count; i++) {
      const px = x + r(), pz = z + r(), roll = r(), turn = r() * 6.28, size = r();
      if (Math.hypot(px, pz) < 1.3 || blocked(px, pz)) continue;
      const d = Math.hypot(px, pz);
      const type = roll < 0.018 ? 4 : roll < 0.028 && d > 4 ? 5 : roll < 0.1 && d > 4.5 ? 3 : Math.floor(roll * 997) % 3;
      const worn = smooth(1.5, 5.5, d); // trampled near the fire
      plants.push({ x: px, y: g, z: pz, turn, type, size: (0.5 + size * 0.55) * (0.5 + worn * 0.6), shade: 0.82 + lush * 0.3 });
    }
  }

  // reeds and tall grass along the far bank, so it isn't a ruler-straight line
  for (let x = -14; x < 22; x++) for (let z = -38; z < -25; z++) {
    const g = ground(x, z);
    if (lake(x + 0.5, z + 0.5) < 1.1 || at(x, g, z) !== AIR || at(x, g - 1, z) === AIR) continue;
    for (let i = 0; i < 3; i++) plants.push({ x: x + r(), y: g, z: z + r(), turn: r() * 6.28, type: 3, size: 0.9 + r() * 1.5, shade: 0.8 + r() * 0.3 });
  }

  return { kind, at, solid, mats, blocks, boxes, plants, lanterns, bulbs };
}

/** Everything the light baker fills in, in order: each material's vertices, leaf blocks, plants. */
export function bakeLayout(world) {
  const out = [];
  let at = 0;
  for (const name of Object.keys(world.mats).sort()) {
    const q = world.mats[name];
    if (q.blk) continue;
    out.push({ name, offset: at, count: q.pos.length / 3 });
    at += q.pos.length / 3;
  }
  out.push({ name: '#blocks', offset: at, count: world.blocks.length / 3 });
  at += world.blocks.length / 3;
  out.push({ name: '#plants', offset: at, count: world.plants.length });
  return { parts: out, total: at + world.plants.length };
}
