// Animated forest background: layered pines, drifting fog and multicolour fireflies.
(() => {
  const canvas = document.getElementById('forest');
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0, dpr = 1, layers = [], flies = [], enabled = true, t = 0, mouseX = 0.5, smoothX = 0.5, last = 0;
  const sprites = {};
  // pre-rendered glow per colour: far cheaper than a radial gradient per firefly per frame
  function sprite(color) {
    if (sprites[color]) return sprites[color];
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, color); gr.addColorStop(0.25, color + '88'); gr.addColorStop(1, color + '00');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    return (sprites[color] = c);
  }

  const LAYERS = [
    { color: '#0c2a19', base: 0.50, height: 0.34, density: 26, speed: 0.04 },
    { color: '#0a2215', base: 0.62, height: 0.38, density: 20, speed: 0.09 },
    { color: '#071a10', base: 0.76, height: 0.42, density: 15, speed: 0.16 },
    { color: '#04110a', base: 0.92, height: 0.46, density: 11, speed: 0.26 },
  ];
  const FLY_COLORS = ['#a6e22e', '#f4c542', '#4fe0b0', '#ff5d8f', '#5cc8ff', '#a78bfa', '#ff9f43'];

  function rand(seed) { // deterministic so trees don't jump on resize
    let s = seed;
    return () => (s = (s * 16807) % 2147483647) / 2147483647;
  }

  function pine(g, x, baseY, h, w) {
    const tiers = 4;
    g.fillRect(x - w * 0.05, baseY - h * 0.15, w * 0.1, h * 0.15);
    for (let i = 0; i < tiers; i++) {
      const ty = baseY - h * 0.12 - (h * 0.88) * (i / tiers);
      const tw = w * (1 - i / (tiers + 0.6));
      g.beginPath();
      g.moveTo(x - tw / 2, ty);
      g.lineTo(x, ty - h * 0.42);
      g.lineTo(x + tw / 2, ty);
      g.closePath();
      g.fill();
    }
  }

  function buildLayers() {
    layers = LAYERS.map((L, li) => {
      const width = W * 1.3;
      const c = document.createElement('canvas');
      c.width = width; c.height = H;
      const g = c.getContext('2d');
      const r = rand(1234 + li * 999);
      g.fillStyle = L.color;
      const baseY = H * L.base;
      g.fillRect(0, baseY, width, H - baseY);
      const n = Math.round(L.density * (width / 1400));
      for (let i = 0; i < n; i++) {
        const x = (i / n) * width + (r() - 0.5) * (width / n);
        const h = H * L.height * (0.65 + r() * 0.5);
        pine(g, x, baseY + r() * 14, h, h * (0.38 + r() * 0.12));
      }
      // fog band above this layer
      const fog = g.createLinearGradient(0, baseY - H * 0.12, 0, baseY + 30);
      fog.addColorStop(0, 'rgba(120, 200, 150, 0)');
      fog.addColorStop(1, `rgba(120, 200, 150, ${0.035 + li * 0.01})`);
      g.fillStyle = fog;
      g.fillRect(0, baseY - H * 0.12, width, H * 0.12 + 30);
      return { img: c, speed: L.speed, width };
    });
  }

  function spawnFlies() {
    const n = Math.round((W * H) / 26000);
    flies = Array.from({ length: n }, () => ({
      x: Math.random() * W, y: H * (0.35 + Math.random() * 0.65),
      vx: (Math.random() - 0.5) * 0.25, vy: (Math.random() - 0.5) * 0.2,
      r: 1 + Math.random() * 2.2, phase: Math.random() * Math.PI * 2,
      color: FLY_COLORS[Math.floor(Math.random() * FLY_COLORS.length)],
    }));
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    W = Math.floor(innerWidth * dpr); H = Math.floor(innerHeight * dpr);
    canvas.width = W; canvas.height = H;
    buildLayers();
    spawnFlies();
    draw();
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);
    // moon glow
    const mg = ctx.createRadialGradient(W * 0.6, H * 0.1, 0, W * 0.6, H * 0.1, H * 0.35);
    mg.addColorStop(0, 'rgba(230, 255, 200, 0.16)');
    mg.addColorStop(1, 'rgba(230, 255, 200, 0)');
    ctx.fillStyle = mg; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(240, 255, 225, 0.55)';
    ctx.beginPath(); ctx.arc(W * 0.6, H * 0.1, H * 0.026, 0, Math.PI * 2); ctx.fill();

    for (const L of layers) {
      const drift = enabled ? (t * L.speed * 6) % (L.width - W) : 0;
      const parallax = (smoothX - 0.5) * 40 * L.speed * dpr * 4;
      const x = -((L.width - W) / 2) + Math.sin(drift / 400) * 30 * L.speed * 4 + parallax;
      ctx.drawImage(L.img, x, 0);
    }

    for (const f of flies) {
      const glow = 0.45 + 0.55 * Math.sin(t * 0.03 + f.phase);
      if (glow < 0.05) continue;
      const rad = f.r * dpr * 5;
      ctx.globalAlpha = glow * 0.9;
      ctx.drawImage(sprite(f.color), f.x - rad, f.y - rad, rad * 2, rad * 2);
      ctx.globalAlpha = Math.min(1, glow + 0.2);
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(f.x, f.y, f.r * dpr * 0.6, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function tick(now) {
    // time-based so motion is identical on 60 / 120 / 144 Hz screens
    const dt = Math.min(3, (now - last) / 16.667 || 1);
    last = now;
    if (enabled && !document.hidden) {
      t += dt;
      smoothX += (mouseX - smoothX) * Math.min(1, 0.06 * dt);
      const damp = Math.pow(0.98, dt);
      for (const f of flies) {
        f.vx += (Math.random() - 0.5) * 0.03 * dt; f.vy += (Math.random() - 0.5) * 0.03 * dt;
        f.vx *= damp; f.vy *= damp;
        f.x += f.vx * dpr * dt; f.y += f.vy * dpr * dt;
        if (f.x < -20) f.x = W + 20; if (f.x > W + 20) f.x = -20;
        if (f.y < H * 0.25) f.vy += 0.02; if (f.y > H + 10) f.y = H * 0.4;
      }
      draw();
    }
    requestAnimationFrame(tick);
  }

  addEventListener('resize', () => { clearTimeout(resize._t); resize._t = setTimeout(resize, 120); });
  addEventListener('mousemove', e => { mouseX = e.clientX / innerWidth; });
  window.forestFx = { setEnabled(v) { enabled = v; draw(); } };
  resize();
  requestAnimationFrame(tick);
})();
