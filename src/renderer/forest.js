// Static rolling hills with pines behind the UI. Flat colours, no animation.
(() => {
  const canvas = document.getElementById('forest');
  const ctx = canvas.getContext('2d');

  // far -> near. Each layer is a hill line with pines standing on it.
  const LAYERS = [
    { color: '#13211a', base: 0.50, amp: 0.045, height: 0.20, density: 34 },
    { color: '#101c16', base: 0.62, amp: 0.055, height: 0.26, density: 26 },
    { color: '#0c1611', base: 0.76, amp: 0.050, height: 0.32, density: 18 },
    { color: '#08100c', base: 0.90, amp: 0.040, height: 0.38, density: 12 },
  ];

  function rand(seed) { // deterministic, so the forest never changes between launches
    let s = seed;
    return () => (s = (s * 16807) % 2147483647) / 2147483647;
  }

  function pine(x, baseY, h, w) {
    const tiers = 4;
    ctx.fillRect(x - w * 0.04, baseY - h * 0.14, w * 0.08, h * 0.16);
    for (let i = 0; i < tiers; i++) {
      const ty = baseY - h * 0.12 - h * 0.88 * (i / tiers);
      const tw = w * (1 - i / (tiers + 0.6));
      ctx.beginPath();
      ctx.moveTo(x - tw / 2, ty);
      ctx.quadraticCurveTo(x - tw * 0.08, ty - h * 0.16, x, ty - h * 0.42);
      ctx.quadraticCurveTo(x + tw * 0.08, ty - h * 0.16, x + tw / 2, ty);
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
      const r = rand(777 + li * 313);
      const p1 = r() * 6, p2 = r() * 6;
      const hill = x => H * (L.base + L.amp * (Math.sin(x / W * 4.2 + p1) * 0.65 + Math.sin(x / W * 9.5 + p2) * 0.35));
      ctx.fillStyle = L.color;
      ctx.beginPath();
      ctx.moveTo(0, H);
      for (let x = 0; x <= W; x += 8) ctx.lineTo(x, hill(x));
      ctx.lineTo(W, H);
      ctx.closePath();
      ctx.fill();
      const n = Math.round(L.density * (W / 1400));
      for (let i = 0; i < n; i++) {
        const x = (i / n) * W + (r() - 0.5) * (W / n) * 1.2;
        const h = H * L.height * (0.6 + r() * 0.55);
        pine(x, hill(x) + 6, h, h * (0.36 + r() * 0.12));
      }
    });
  }

  addEventListener('resize', () => { clearTimeout(draw._t); draw._t = setTimeout(draw, 120); });
  draw();
})();
