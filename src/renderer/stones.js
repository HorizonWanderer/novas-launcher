// Paints the headstones on the Graves page: a height map per stone, lit from the upper left, with
// moss, lichen, rain streaks and cracks. Each is painted once, the first time it's needed.
// window.headstone(id) -> { rock, ground } as data URLs, always the same for one tombstone.
(() => {
  const SCALE = 2, W = 124, H = 186, GROUND = 168; // in page pixels; below GROUND the earth hides it
  const CX = 58, HALF = 52, TOP = 6, DEPTH = 8;    // the face, and how thick the stone is
  const ROCKS = 8, GROUNDS = 5;
  const STONE = [[160, 162, 155], [168, 160, 146], [150, 156, 158], [164, 161, 152]]; // granite, sandstone, slate, limestone

  const clamp = v => v < 0 ? 0 : v > 1 ? 1 : v;
  const smooth = (a, b, v) => { v = clamp((v - a) / (b - a)); return v * v * (3 - 2 * v); };

  function hash(x, y, seed) {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1274126177);
    h = Math.imul(h ^ h >>> 13, 1103515245);
    return ((h ^ h >>> 16) >>> 0) / 4294967296;
  }
  function noise(x, y, seed) {
    const i = Math.floor(x), j = Math.floor(y);
    let u = x - i, v = y - j;
    u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
    const a = hash(i, j, seed), b = hash(i + 1, j, seed), c = hash(i, j + 1, seed), d = hash(i + 1, j + 1, seed);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function rough(x, y, seed, octaves = 4) {
    let sum = 0, size = 0.5;
    for (let i = 0; i < octaves; i++) { sum += noise(x, y, seed + i) * size; x *= 2; y *= 2; size /= 2; }
    return sum / (1 - size * 2);
  }

  /** How far inside the outline a point is, negative outside. */
  const SHAPES = [
    // round top
    (x, y) => y < TOP + HALF ? HALF - Math.hypot(x, y - TOP - HALF) : HALF - Math.abs(x),
    // an arch between shoulders
    (x, y) => {
      const r = 38, top = TOP + 24, q = 6;
      const bx = Math.abs(x) - HALF + q, by = top + q - y;
      const body = q - Math.hypot(Math.max(bx, 0), Math.max(by, 0)) - Math.min(Math.max(bx, by), 0);
      return Math.max(body, y < TOP + r ? r - Math.hypot(x, y - TOP - r) : y < top + 30 ? r - Math.abs(x) : -99);
    },
    // pointed
    (x, y) => {
      const r = 74, spring = TOP + Math.sqrt(r * r - (r - HALF) ** 2);
      return y < spring ? r - Math.hypot(Math.abs(x) + r - HALF, y - spring) : HALF - Math.abs(x);
    },
    // a low curve with square corners
    (x, y) => Math.min(HALF - Math.abs(x), 92 - Math.hypot(x, y - TOP - 92)),
  ];

  function canvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w * SCALE; c.height = h * SCALE;
    return c;
  }

  function paintRock(n) {
    const seed = 101 + n * 37, shape = SHAPES[n % SHAPES.length], base = STONE[(n + (n >> 2)) % STONE.length];
    const c = canvas(W, H), g = c.getContext('2d'), w = c.width, h = c.height;
    const img = g.createImageData(w, h), inside = new Float32Array(w * h), height = new Float32Array(w * h);
    const cracked = n % 3 === 1, crackX = CX - 30 + hash(n, 3, 5) * 60;
    const worn = (x, y) => shape(x - CX, y) - rough(x / 9, y / 9, seed) * 1.5 - smooth(0.74, 0.86, noise(x / 8, y / 8, seed + 9)) * 3.5;
    const crack = (x, y) => cracked && y < 92 ? Math.abs(x - crackX - (rough(y / 14, 1, seed + 20) - 0.5) * 34) : 9;

    for (let j = 0, i = 0; j < h; j++) {
      for (let k = 0; k < w; k++, i++) {
        const x = k / SCALE, y = j / SCALE, d = inside[i] = worn(x, y);
        if (d < -1) continue;
        const edge = 1 - clamp(d / 5), raw = 0.22 + 0.78 * (1 - smooth(7, 12, d)); // the middle was dressed smooth, for the words
        height[i] = -4 * edge * edge + (rough(x / 3, y / 3, seed + 30) * 1.3 + rough(x / 16, y / 16, seed + 40) * 3) * raw
          - 1.1 * Math.exp(-((d - 8) ** 2) / 0.7)           // the line cut along the edge
          - smooth(0.74, 0.85, noise(x / 1.6, y / 1.6, seed + 50)) * 0.9 * raw // pits
          - 1.5 * clamp(1 - crack(x, y) / 0.9);
      }
    }
    const at = (k, j) => height[Math.min(h - 1, Math.max(0, j)) * w + Math.min(w - 1, Math.max(0, k))];
    for (let j = 0, i = 0; j < h; j++) {
      for (let k = 0; k < w; k++, i++) {
        const x = k / SCALE, y = j / SCALE, d = inside[i], cover = clamp(d * SCALE + 0.5);
        let side = 0;
        if (cover < 1) for (let s = 1; s <= DEPTH && side < 1; s++) side = Math.max(side, clamp(worn(x - s, y + s * 0.35) * SCALE + 0.5));
        if (!cover && !side) continue;

        const grain = hash(k, j, seed), low = clamp((GROUND - y) / 40);
        const moss = (1 - 0.8 * smooth(8, 16, d) * smooth(0.25, 0.6, low)) * smooth(0.62, 0.78, rough(x / 11, y / 11, seed + 60) + 0.3 * (1 - low) ** 1.5 + 0.2 * Math.exp(-Math.max(d, 0) / 4));
        const lichen = smooth(0.7, 0.76, noise(x / 6, y / 6, seed + 70)) * smooth(0.5, 0.6, noise(x / 30, y / 30, seed + 71)) * (1 - 0.7 * smooth(8, 16, d));
        const rain = smooth(0.5, 0.85, rough(x / 4, y / 70, seed + 80)) * smooth(0, 30, y);
        const dirt = (0.86 + grain * 0.14 + (rough(x / 24, y / 24, seed + 90) - 0.5) * 0.3) * (1 - 0.2 * rain) * (0.72 + 0.28 * low);

        // light on the face
        const nx = at(k - 1, j) - at(k + 1, j), ny = at(k, j - 1) - at(k, j + 1);
        const light = 0.42 + 0.95 * Math.max(0, (nx * -0.52 + ny * -0.6 + 0.62) / Math.hypot(nx, ny, 1));
        const edge = 0.42 + 0.1 * clamp(1 - y / 60); // the thickness of the stone, turned away from it
        const lit = light * cover + edge * (1 - cover);
        const tint = [[78, 92, 50], [188, 190, 158]];
        for (let p = 0; p < 3; p++) {
          let v = base[p] * dirt;
          v += (tint[1][p] * (0.9 + grain * 0.1) - v) * lichen * 0.6;
          v += (tint[0][p] * (0.7 + grain * 0.5) - v) * moss * 0.85;
          img.data[i * 4 + p] = v * lit;
        }
        img.data[i * 4 + 3] = Math.max(cover, side) * 255;
      }
    }
    g.putImageData(img, 0, 0);
    return c.toDataURL();
  }

  /** The earth in front of a stone, with grass grown up around its foot. */
  function paintGround(n) {
    const gw = 200, gh = 64, foot = 30, c = canvas(gw, gh), g = c.getContext('2d');
    let i = 0;
    const roll = () => hash(i++, n, 77);
    g.scale(SCALE, SCALE);
    const oval = (x, y, rx, ry, stops) => {
      g.save(); g.translate(x, y); g.scale(rx, ry);
      const fill = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      stops.forEach(([at, colour]) => fill.addColorStop(at, colour));
      g.fillStyle = fill; g.beginPath(); g.arc(0, 0, 1, 0, 7); g.fill(); g.restore();
    };
    oval(gw / 2, foot + 10, gw / 2, 23, [[0, 'rgba(26,31,18,1)'], [0.62, 'rgba(26,33,19,.96)'], [1, 'rgba(22,30,18,0)']]);
    oval(gw / 2, foot + 1, 66, 7, [[0, 'rgba(6,9,5,.9)'], [0.7, 'rgba(6,9,5,.7)'], [1, 'rgba(6,9,5,0)']]);
    oval(gw / 2, foot + 13, 50, 12, [[0, '#4d3d2b'], [0.6, 'rgba(62,49,34,.95)'], [1, 'rgba(45,38,25,0)']]); // turned earth
    for (let s = 0; s < 260; s++) {
      const a = roll() * 7, r = Math.sqrt(roll());
      g.fillStyle = roll() < 0.5 ? 'rgba(20,15,9,.5)' : 'rgba(128,104,74,.4)';
      g.fillRect(gw / 2 + Math.cos(a) * r * 46, foot + 13 + Math.sin(a) * r * 10, 0.6 + roll(), 0.6 + roll() * 0.6);
    }
    const blades = Array.from({ length: 420 }, () => ({ x: roll() * gw, y: foot - 3 + roll() * 30, tall: 4 + roll() ** 2 * 11, lean: (roll() - 0.5) * 7, shade: roll() }))
      .sort((a, b) => a.y - b.y);
    for (const b of blades) {
      const out = Math.abs(b.x - gw / 2) / (gw / 2), down = (b.y - foot - 8) / 22;
      if (Math.hypot(out, down) > 0.97 || Math.hypot((b.x - gw / 2) / 44, (b.y - foot - 12) / 9) < 1 && b.shade < 0.93) continue;
      const l = 0.55 + b.shade * 0.75;
      g.strokeStyle = `rgba(${66 * l | 0},${88 * l | 0},${40 * l | 0},${1 - smooth(0.8, 1, out)})`;
      g.lineWidth = 0.7 + b.shade * 0.6;
      g.beginPath(); g.moveTo(b.x, b.y); g.quadraticCurveTo(b.x, b.y - b.tall * 0.6, b.x + b.lean, b.y - b.tall); g.stroke();
    }
    for (let s = 0; s < 5; s++) { // fallen leaves
      g.save(); g.translate(gw / 2 + (roll() - 0.5) * 120, foot + 6 + roll() * 14); g.rotate(roll() * 3); g.scale(1, 0.45);
      g.fillStyle = ['#8a5a26', '#6f3f20', '#947a35'][s % 3]; g.beginPath(); g.ellipse(0, 0, 3.2, 2.4, 0, 0, 7); g.fill(); g.restore();
    }
    return c.toDataURL();
  }

  const rocks = [], grounds = [];
  window.headstone = id => {
    const r = Math.abs(id * 5) % ROCKS, e = Math.abs(id) % GROUNDS; // neighbours differ
    return { rock: rocks[r] ||= paintRock(r), ground: grounds[e] ||= paintGround(e) };
  };
})();
