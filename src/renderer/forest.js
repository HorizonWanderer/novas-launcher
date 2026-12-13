// Static pine silhouettes behind the UI. Flat colours, no animation.
(() => {
  const canvas = document.getElementById('forest');
  const ctx = canvas.getContext('2d');

  const LAYERS = [
    { color: '#10241a', base: 0.52, height: 0.34, density: 26 },
    { color: '#0e2017', base: 0.64, height: 0.38, density: 20 },
    { color: '#0b1a12', base: 0.78, height: 0.42, density: 15 },
    { color: '#08130d', base: 0.93, height: 0.46, density: 11 },
  ];

  function rand(seed) { // deterministic, so the forest never changes between launches
    let s = seed;
    return () => (s = (s * 16807) % 2147483647) / 2147483647;
  }

  function pine(x, baseY, h, w) {
    const tiers = 4;
    ctx.fillRect(x - w * 0.05, baseY - h * 0.15, w * 0.1, h * 0.15);
    for (let i = 0; i < tiers; i++) {
      const ty = baseY - h * 0.12 - (h * 0.88) * (i / tiers);
      const tw = w * (1 - i / (tiers + 0.6));
      ctx.beginPath();
      ctx.moveTo(x - tw / 2, ty);
      ctx.lineTo(x, ty - h * 0.42);
      ctx.lineTo(x + tw / 2, ty);
      ctx.closePath();
      ctx.fill();
    }
  }

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.width = Math.floor(innerWidth * dpr);
    const H = canvas.height = Math.floor(innerHeight * dpr);
    ctx.clearRect(0, 0, W, H);
    LAYERS.forEach((L, li) => {
      const r = rand(1234 + li * 999);
      const baseY = H * L.base;
      ctx.fillStyle = L.color;
      ctx.fillRect(0, baseY, W, H - baseY);
      const n = Math.round(L.density * (W / 1400));
      for (let i = 0; i < n; i++) {
        const x = (i / n) * W + (r() - 0.5) * (W / n);
        const h = H * L.height * (0.65 + r() * 0.5);
        pine(x, baseY + r() * 14, h, h * (0.38 + r() * 0.12));
      }
    });
  }

  addEventListener('resize', () => { clearTimeout(draw._t); draw._t = setTimeout(draw, 120); });
  draw();
})();
