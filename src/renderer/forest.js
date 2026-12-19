// Rolling hills and trees behind the UI, in a choice of scenes. The landscape is painted once
// per change on #forest; only falling snow, leaves and fireflies animate, on #weather.
(() => {
  const canvas = document.getElementById('forest');
  const ctx = canvas.getContext('2d');
  const sky = document.getElementById('weather');
  const air = sky.getContext('2d');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  // far -> near. Each layer is a hill line with trees standing on it.
  const LAYERS = [
    { base: 0.50, amp: 0.045, height: 0.20, density: 34 },
    { base: 0.62, amp: 0.055, height: 0.26, density: 26 },
    { base: 0.76, amp: 0.050, height: 0.32, density: 18 },
    { base: 0.90, amp: 0.040, height: 0.38, density: 12 },
  ];

  // hills: one colour per layer. snow: what lies on the branches and ridges. crowns: leafy trees,
  // [colours per layer], mixed in with pines. weather: the moving part.
  const SCENES = {
    forest: { hills: ['#13211a', '#101c16', '#0c1611', '#08100c'] },
    winter: {
      sky: ['#0e151d', '#1d3044'], hills: ['#24384a', '#1b2c3c', '#14222f', '#0e1924'],
      snow: ['#6f889d', '#7f98ac', '#93aabc', '#a9bdcc'], weather: 'snow',
    },
    autumn: {
      sky: ['#17110d', '#2b1c12'], hills: ['#2a1d13', '#21170f', '#19110c', '#110c09'],
      crowns: [['#5c3419', '#66471c', '#4f2517'], ['#53301a', '#5e4119', '#481f14'], ['#3f2515', '#493314', '#38180f'], ['#2d1b10', '#35250f', '#28110b']],
      weather: 'leaf',
    },
    blossom: {
      sky: ['#171016', '#2e1c2c'], hills: ['#2a1d28', '#21171f', '#191118', '#110b10'],
      crowns: [['#6b3f55', '#7b4a63'], ['#603749', '#714358'], ['#4d2c3c', '#5c3548'], ['#38202c', '#452836']],
      weather: 'petal',
    },
    sunset: {
      sky: ['#161019', '#3d2343', '#8c4258', '#c8734a'], hills: ['#3a2238', '#2a192b', '#1c111f', '#100a13'],
      orb: { x: 0.52, y: 0.44, r: 0.075, color: '#f0a95c', glow: 'rgba(240,160,90,.28)' },
    },
    night: {
      sky: ['#080b17', '#111a34', '#1d2a4e'], hills: ['#141d36', '#10172b', '#0c1121', '#080b17'],
      orb: { x: 0.47, y: 0.17, r: 0.055, color: '#ecd283', glow: 'rgba(236,210,131,.18)', cheese: true },
      stars: 170, weather: 'firefly',
    },
  };

  let scene = SCENES.forest;
  let enabled = true, paused = false;
  let covered = false; // the 3D campsite (camp/camp.mjs) is showing instead

  function rand(seed) { // deterministic, so the forest never changes between launches
    let s = seed;
    return () => (s = (s * 16807) % 2147483647) / 2147483647;
  }

  // Snow lying along one side of a pine tier: the branch edge itself, thickened downward.
  function snowEdge(x, ty, h, tw, side, depth) {
    const x0 = x + side * tw / 2, cx = x + side * tw * 0.08, cy = ty - h * 0.16, y1 = ty - h * 0.42;
    ctx.beginPath();
    ctx.moveTo(x0, ty);
    ctx.quadraticCurveTo(cx, cy, x, y1);
    ctx.quadraticCurveTo(cx, cy + depth * 1.8, x0 - side * tw * 0.05, ty + depth * 0.35);
    ctx.closePath();
    ctx.fill();
  }

  function pine(x, baseY, h, w, color, snow) {
    const tiers = 4;
    ctx.fillStyle = color;
    ctx.fillRect(x - w * 0.04, baseY - h * 0.14, w * 0.08, h * 0.16);
    for (let i = 0; i < tiers; i++) {
      const ty = baseY - h * 0.12 - h * 0.88 * (i / tiers);
      const tw = w * (1 - i / (tiers + 0.6));
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(x - tw / 2, ty);
      ctx.quadraticCurveTo(x - tw * 0.08, ty - h * 0.16, x, ty - h * 0.42);
      ctx.quadraticCurveTo(x + tw * 0.08, ty - h * 0.16, x + tw / 2, ty);
      ctx.closePath();
      ctx.fill();
      if (!snow) continue;
      ctx.fillStyle = snow;
      snowEdge(x, ty, h, tw, -1, h * 0.06);
      snowEdge(x, ty, h, tw, 1, h * 0.06);
      if (i < tiers - 1) continue;
      ctx.beginPath(); // cap on the very tip
      ctx.moveTo(x, ty - h * 0.42);
      ctx.quadraticCurveTo(x + tw * 0.06, ty - h * 0.24, x + tw * 0.2, ty - h * 0.12);
      ctx.quadraticCurveTo(x, ty - h * 0.19, x - tw * 0.2, ty - h * 0.12);
      ctx.quadraticCurveTo(x - tw * 0.06, ty - h * 0.24, x, ty - h * 0.42);
      ctx.fill();
    }
  }

  // A round leafy tree, for autumn colours and blossom.
  function crown(x, baseY, h, trunk, color, r) {
    ctx.fillStyle = trunk;
    ctx.fillRect(x - h * 0.022, baseY - h * 0.45, h * 0.044, h * 0.47);
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2, rr = h * (0.13 + r() * 0.04);
      const px = x + Math.cos(a) * h * 0.13, py = baseY - h * 0.55 + Math.sin(a) * h * 0.14;
      ctx.moveTo(px + rr, py);
      ctx.arc(px, py, rr, 0, Math.PI * 2);
    }
    ctx.moveTo(x + h * 0.17, baseY - h * 0.55);
    ctx.arc(x, baseY - h * 0.55, h * 0.17, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawSky(W, H) {
    if (scene.sky) {
      const g = ctx.createLinearGradient(0, 0, 0, H * 0.75);
      scene.sky.forEach((c, i) => g.addColorStop(i / (scene.sky.length - 1), c));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    if (scene.stars) {
      const r = rand(4242);
      for (let i = 0; i < scene.stars; i++) {
        ctx.fillStyle = `rgba(226,232,255,${0.15 + r() * 0.5})`;
        const s = (r() < 0.1 ? 2 : 1.2) * (W / innerWidth);
        ctx.fillRect(r() * W, r() * H * 0.6, s, s);
      }
    }
    const o = scene.orb;
    if (!o) return;
    const x = W * o.x, y = H * o.y, rad = H * o.r;
    const halo = ctx.createRadialGradient(x, y, rad, x, y, rad * 3.5);
    halo.addColorStop(0, o.glow);
    halo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(x - rad * 4, y - rad * 4, rad * 8, rad * 8);
    ctx.fillStyle = o.color;
    ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill();
    if (o.cheese) { // the moon is, of course, cheese
      ctx.fillStyle = '#c9a955';
      for (const [dx, dy, s] of [[-0.4, -0.25, 0.2], [0.3, 0.1, 0.27], [-0.15, 0.48, 0.14], [0.35, -0.48, 0.11], [-0.62, 0.24, 0.09]]) {
        ctx.beginPath(); ctx.arc(x + dx * rad, y + dy * rad, s * rad, 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.width = sky.width = Math.floor(innerWidth * dpr);
    const H = canvas.height = sky.height = Math.floor(innerHeight * dpr);
    ctx.clearRect(0, 0, W, H);
    drawSky(W, H);
    LAYERS.forEach((L, li) => {
      const r = rand(777 + li * 313);
      const p1 = r() * 6, p2 = r() * 6;
      const hill = x => H * (L.base + L.amp * (Math.sin(x / W * 4.2 + p1) * 0.65 + Math.sin(x / W * 9.5 + p2) * 0.35));
      const color = scene.hills[li];
      const snow = scene.snow?.[li];
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(0, H);
      for (let x = 0; x <= W; x += 8) ctx.lineTo(x, hill(x));
      ctx.lineTo(W, H);
      ctx.closePath();
      ctx.fill();
      if (snow) { // a soft drift along the ridge, fading into the hillside
        for (let x = 0; x <= W; x += 8) {
          const top = hill(x), g = ctx.createLinearGradient(0, top, 0, top + H * 0.07);
          g.addColorStop(0, snow);
          g.addColorStop(1, color);
          ctx.fillStyle = g;
          ctx.fillRect(x, top, 8, H * 0.07);
        }
      }
      const n = Math.round(L.density * (W / 1400));
      const leafy = rand(99 + li);
      for (let i = 0; i < n; i++) {
        const x = (i / n) * W + (r() - 0.5) * (W / n) * 1.2;
        const h = H * L.height * (0.6 + r() * 0.55);
        const w = h * (0.36 + r() * 0.12);
        const crowns = scene.crowns?.[li];
        if (crowns && leafy() < 0.6) crown(x, hill(x) + 6, h * 0.85, color, crowns[Math.floor(leafy() * crowns.length)], leafy);
        else pine(x, hill(x) + 6, h, w, color, snow);
      }
    });
  }

  // ───────────── weather ─────────────
  const KINDS = {
    snow: { count: 140, colors: ['#eef5fb', '#cfdfec'], size: [1, 3], fall: [18, 45], sway: 14 },
    leaf: { count: 34, colors: ['#d98b3a', '#c4572f', '#d9ac45'], size: [4, 7], fall: [22, 42], sway: 40 },
    petal: { count: 46, colors: ['#f2bfd2', '#e59ab6', '#f8dbe5'], size: [3, 5], fall: [18, 34], sway: 34 },
    firefly: { count: 30, colors: ['#e8f08a', '#f6dc7c'], size: [1.5, 2.5], fall: [0, 0], sway: 26 },
  };
  let bits = [], raf = 0, last = 0;

  function seed() {
    const k = KINDS[scene.weather];
    const span = ([a, b]) => a + Math.random() * (b - a);
    bits = !k ? [] : Array.from({ length: k.count }, () => ({
      x: Math.random(), y: scene.weather === 'firefly' ? 0.4 + Math.random() * 0.55 : Math.random(),
      size: span(k.size), fall: span(k.fall), phase: Math.random() * 6.28, rate: 0.3 + Math.random() * 0.8,
      color: k.colors[Math.floor(Math.random() * k.colors.length)],
    }));
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (now - last < 32) return; // ~30 fps is plenty for drifting flakes
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const dpr = window.devicePixelRatio || 1, W = sky.width, H = sky.height;
    const kind = KINDS[scene.weather], t = now / 1000;
    air.clearRect(0, 0, W, H);
    for (const b of bits) {
      b.y += (b.fall * dt * dpr) / H;
      if (b.y > 1.02) { b.y = -0.02; b.x = Math.random(); }
      const x = b.x * W + Math.sin(t * b.rate + b.phase) * kind.sway * dpr;
      let y = b.y * H;
      const s = b.size * dpr;
      air.fillStyle = b.color;
      air.beginPath();
      if (scene.weather === 'firefly') {
        y += Math.cos(t * b.rate * 0.7 + b.phase) * 18 * dpr;
        const glow = 0.5 + 0.5 * Math.sin(t * b.rate * 2 + b.phase);
        air.globalAlpha = glow * 0.18;
        air.arc(x, y, s * 3.5, 0, Math.PI * 2); air.fill();
        air.beginPath();
        air.globalAlpha = glow;
        air.arc(x, y, s, 0, Math.PI * 2);
      } else if (scene.weather === 'snow') {
        air.globalAlpha = 0.35 + b.size / 6;
        air.arc(x, y, s, 0, Math.PI * 2);
      } else {
        air.globalAlpha = 0.7;
        air.ellipse(x, y, s, s * 0.55, t * b.rate + b.phase, 0, Math.PI * 2);
      }
      air.fill();
    }
    air.globalAlpha = 1;
  }

  function animate() {
    cancelAnimationFrame(raf);
    raf = 0;
    air.clearRect(0, 0, sky.width, sky.height);
    if (!enabled || paused || covered || reduced.matches || !bits.length) return;
    last = performance.now() - 33;
    raf = requestAnimationFrame(frame);
  }

  // What the app asked for. camp.mjs loads later, so it reads this and then follows the event.
  const state = { scene: null, enabled, paused, graphics: 'auto' };
  const tell = () => dispatchEvent(new CustomEvent('forest:change', { detail: { ...state } }));
  window.forestFx = {
    state,
    setScene(name) { state.scene = SCENES[name] ? name : 'forest'; scene = SCENES[state.scene]; seed(); if (!covered) draw(); animate(); tell(); },
    setEnabled(on) { state.enabled = enabled = !!on; animate(); tell(); },
    setPaused(on) { state.paused = paused = !!on; animate(); tell(); }, // e.g. while Minecraft runs
    setGraphics(mode) { state.graphics = mode; tell(); },
    yield(on) { covered = on; if (!on) draw(); animate(); },
  };

  addEventListener('resize', () => { clearTimeout(draw._t); draw._t = setTimeout(() => { if (!covered) draw(); animate(); }, 120); });
  reduced.addEventListener('change', animate);
  draw();
})();
