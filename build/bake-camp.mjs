// Ray traces soft light for the campsite and stores it in src/renderer/camp/baked.mjs.
// Run `npm run bake` after changing src/renderer/camp/world.mjs.
//
// Three values per vertex: how much sky it sees, how much firelight bounces onto it, and how
// much moonlight does. The renderer scales them live, so the fire can still flicker.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildWorld, bakeLayout, BOUNDS, FIRE, MOON, AIR, LEAF, rng } from '../src/renderer/camp/world.mjs';

const RAYS = Number(process.env.RAYS || 320);
const KINDS = ['pine', 'leafy'];

function tracer(world) {
  const { at, solid, boxes } = world;
  const { X0, X1, Y0, Y1, Z0, Z1 } = BOUNDS;
  const random = rng(5);

  function hitBoxes(o, d, max) {
    let best = max, normal = null;
    for (const b of boxes) {
      const rx = o[0] - b.c[0], ry = o[1] - b.c[1], rz = o[2] - b.c[2];
      let t0 = 1e-4, t1 = best, axis = -1, sign = 0;
      for (let i = 0; i < 3 && t0 < t1; i++) {
        const m = b.inv[i], p = m[0] * rx + m[1] * ry + m[2] * rz, v = m[0] * d[0] + m[1] * d[1] + m[2] * d[2];
        if (Math.abs(v) < 1e-9) { if (Math.abs(p) > b.half[i]) t0 = Infinity; continue; }
        let a = (-b.half[i] - p) / v, c = (b.half[i] - p) / v, s = -1;
        if (a > c) { [a, c] = [c, a]; s = 1; }
        if (a > t0) { t0 = a; axis = i; sign = s; }
        if (c < t1) t1 = c;
      }
      if (t0 < t1 && axis >= 0) { best = t0; normal = b.inv[axis].map(v => v * sign); }
    }
    return normal && { t: best, n: normal };
  }

  /** First surface along a ray; leaves let some of it through. */
  function trace(o, d, max = 70) {
    let x = Math.floor(o[0]), y = Math.floor(o[1]), z = Math.floor(o[2]);
    const step = d.map(Math.sign), inv = d.map(v => (v ? Math.abs(1 / v) : Infinity));
    const next = [0, 1, 2].map(i => (d[i] > 0 ? Math.floor(o[i]) + 1 - o[i] : o[i] - Math.floor(o[i])) * inv[i]);
    let t = 0, axis = 1, hit = null;
    for (let i = 0; i < 160; i++) {
      axis = next[0] < next[1] ? (next[0] < next[2] ? 0 : 2) : (next[1] < next[2] ? 1 : 2);
      t = next[axis];
      if (t > max) break;
      next[axis] += inv[axis];
      if (axis === 0) x += step[0]; else if (axis === 1) y += step[1]; else z += step[2];
      if (y >= Y1 || y < Y0 || x < X0 || x >= X1 || z < Z0 || z >= Z1) break;
      const b = at(x, y, z);
      if (b === AIR || (b === LEAF && random() < 0.3)) continue;
      const n = [0, 0, 0];
      n[axis] = -step[axis];
      hit = { t, n };
      break;
    }
    const near = Math.hypot(o[0], o[2]) < 16 ? hitBoxes(o, d, hit ? hit.t : max) : null;
    return near || hit;
  }

  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  function bounced(p, n) {
    const to = FIRE.map((v, i) => v - p[i]), d2 = dot(to, to), d = Math.sqrt(d2), l = to.map(v => v / d), c = dot(l, n);
    let fire = 0, moon = 0;
    if (c > 0 && d < 24 && !trace(p, l, d - 0.95)) fire = c / Math.max(d2, 0.5);
    const m = dot(MOON, n);
    if (m > 0 && !trace(p, MOON)) moon = m;
    return [fire, moon];
  }

  return function light(p, n, rays = RAYS) {
    let sky = 0, fire = 0, moon = 0;
    const t = n && (Math.abs(n[1]) < 0.9 ? [n[2], 0, -n[0]] : [1, 0, 0]);
    let tx, ty;
    if (n) {
      const k = dot(t, n), u = t.map((v, i) => v - n[i] * k), l = Math.hypot(...u);
      tx = u.map(v => v / l);
      ty = [n[1] * tx[2] - n[2] * tx[1], n[2] * tx[0] - n[0] * tx[2], n[0] * tx[1] - n[1] * tx[0]];
    }
    for (let i = 0; i < rays; i++) {
      const a = (i + random()) / rays, f = random() * Math.PI * 2;
      let d;
      if (n) { // cosine weighted
        const s = Math.sqrt(a), c = Math.sqrt(1 - a), x = Math.cos(f) * s, y = Math.sin(f) * s;
        d = [0, 1, 2].map(k => tx[k] * x + ty[k] * y + n[k] * c);
      } else {
        const c = 1 - 2 * a, s = Math.sqrt(1 - c * c);
        d = [Math.cos(f) * s, c, Math.sin(f) * s];
      }
      const hit = trace(p, d);
      if (!hit) { if (d[1] > -0.05) sky += 0.55 + 0.45 * Math.max(0, d[1]); continue; }
      const q = p.map((v, k) => v + d[k] * hit.t + hit.n[k] * 0.01);
      const b = bounced(q, hit.n);
      fire += b[0]; moon += b[1];
    }
    return [sky / rays, fire / rays * 0.4, moon / rays * 0.4];
  };
}

/** Values are stored as square roots, so dim light keeps its detail in 8 bits. */
const pack = (v, scale) => Math.min(255, Math.round(Math.sqrt(Math.max(0, v) * scale) * 255));
export const SCALE = [1, 4, 4];

function points(world) {
  const { parts, total } = bakeLayout(world);
  const pos = new Float32Array(total * 3), nrm = new Float32Array(total * 3);
  for (const { name, offset, count } of parts) {
    if (name === '#blocks') { pos.set(world.blocks, offset * 3); continue; }
    if (name === '#plants') { world.plants.forEach((p, i) => { pos.set([p.x, p.y + 0.12, p.z], (offset + i) * 3); nrm.set([0, 1, 0], (offset + i) * 3); }); continue; }
    const q = world.mats[name];
    for (let i = 0; i < count; i++) {
      const quad = Math.floor(i / 4) * 4, v = [0, 1, 2];
      const mid = v.map(k => (q.pos[quad * 3 + k] + q.pos[(quad + 2) * 3 + k]) / 2), n = v.map(k => q.nrm[i * 3 + k]);
      // pull each corner a little towards the middle of its face, so it isn't buried in a neighbour
      v.forEach(k => { pos[(offset + i) * 3 + k] = q.pos[i * 3 + k] * 0.88 + mid[k] * 0.12 + n[k] * 0.015; nrm[(offset + i) * 3 + k] = n[k]; });
    }
  }
  return { pos, nrm, total };
}

if (!isMainThread) {
  const { kind, part, of } = workerData;
  const world = buildWorld(kind), light = tracer(world), { pos, nrm, total } = points(world);
  const from = Math.floor(total * part / of), to = Math.floor(total * (part + 1) / of), out = new Uint8Array((to - from) * 3);
  for (let i = from; i < to; i++) {
    const p = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], n = [nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]];
    const far = Math.hypot(p[0], p[2]) > 22;
    const v = light(p, n[0] || n[1] || n[2] ? n : null, far ? RAYS >> 2 : RAYS);
    v.forEach((c, k) => { out[(i - from) * 3 + k] = pack(c, SCALE[k]); });
  }
  parentPort.postMessage({ part, out });
} else {
  const t0 = Date.now(), self = fileURLToPath(import.meta.url), of = Math.max(1, Math.min(16, availableParallelism() - 4));
  const result = {};
  for (const kind of KINDS) {
    const parts = await Promise.all(Array.from({ length: of }, (_, part) => new Promise((ok, fail) => {
      new Worker(self, { workerData: { kind, part, of } }).on('message', ok).on('error', fail);
    })));
    const all = Buffer.concat(parts.sort((a, b) => a.part - b.part).map(p => p.out));
    result[kind] = all.toString('base64');
    console.log(`${kind}: ${all.length / 3} points, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }
  const file = new URL('../src/renderer/camp/baked.mjs', import.meta.url);
  writeFileSync(file, `// Generated by build/bake-camp.mjs (npm run bake). Do not edit.\nexport const SCALE = ${JSON.stringify(SCALE)};\n${KINDS.map(k => `export const ${k} = '${result[k]}';`).join('\n')}\n`);
}
