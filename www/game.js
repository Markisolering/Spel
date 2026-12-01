// Platshållare för spelet. Byt ut innehållet här när du börjar bygga spelet.
// Just nu: en enkel canvas som ritar ringar där du trycker, så att du ser att appen lever.
(() => {
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const ripples = [];

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    const { width, height } = canvas.getBoundingClientRect();
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resize);
  resize();

  canvas.addEventListener('pointerdown', (e) => {
    const r = canvas.getBoundingClientRect();
    ripples.push({ x: e.clientX - r.left, y: e.clientY - r.top, t: 0 });
  });

  let last = performance.now();
  function frame(now) {
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    const { width: w, height: h } = canvas.getBoundingClientRect();

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#9aa0b8';
    ctx.textAlign = 'center';
    ctx.font = '600 18px system-ui, sans-serif';
    ctx.fillText('Spelet kommer här', w / 2, h / 2 - 8);
    ctx.font = '14px system-ui, sans-serif';
    ctx.fillText('Tryck på skärmen', w / 2, h / 2 + 18);

    for (let i = ripples.length - 1; i >= 0; i--) {
      const p = ripples[i];
      p.t += dt;
      const a = 1 - p.t / 0.8;
      if (a <= 0) { ripples.splice(i, 1); continue; }
      ctx.strokeStyle = `rgba(255, 181, 71, ${a})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 10 + p.t * 120, 0, Math.PI * 2);
      ctx.stroke();
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
