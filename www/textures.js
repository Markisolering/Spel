// Procedurella texturer som målas med canvas när spelet startar (inga bildfiler behövs).
import * as THREE from './vendor/three.min.js';

export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function toTexture(canvas, { repeat = true, srgb = true } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// Tecknad ljussättning: få, tydliga ljusnivåer
export function toonRamp(levels) {
  const t = new THREE.DataTexture(new Uint8Array(levels), levels.length, 1, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
}

// Ritar en sak flera gånger så att texturen går sömlöst att upprepa
function wrapDraw(w, h, x, y, pad, fn) {
  for (const dx of [-w, 0, w]) for (const dy of [-h, 0, h]) {
    if (x + dx < -pad || x + dx > w + pad || y + dy < -pad || y + dy > h + pad) continue;
    fn(x + dx, y + dy);
  }
}

// Gräs/mark: penseldrag i ljusa gråtoner som multipliceras med markens färg
export function detailTexture() {
  const S = 512, c = makeCanvas(S, S), g = c.getContext('2d'), r = rng(7);
  g.fillStyle = '#f2f2ec';
  g.fillRect(0, 0, S, S);
  g.lineCap = 'round';
  for (let i = 0; i < 4200; i++) {
    const x = r() * S, y = r() * S;
    const len = 6 + r() * 18, ang = -Math.PI / 2 + (r() - 0.5) * 0.9;
    const v = 190 + Math.floor(r() * 65);
    g.strokeStyle = `rgba(${v},${Math.min(255, v + 8)},${Math.floor(v * 0.86)},0.55)`;
    g.lineWidth = 1.5 + r() * 2.5;
    wrapDraw(S, S, x, y, 30, (px, py) => {
      g.beginPath();
      g.moveTo(px, py);
      g.quadraticCurveTo(px + Math.cos(ang) * len * 0.5 + 3, py + Math.sin(ang) * len * 0.5, px + Math.cos(ang) * len, py + Math.sin(ang) * len);
      g.stroke();
    });
  }
  return toTexture(c);
}

// Betongväg med skarvar, sprickor och fläckar (som trottoaren i bild 1)
export function roadTexture() {
  const W = 256, H = 512, c = makeCanvas(W, H), g = c.getContext('2d'), r = rng(11);
  g.fillStyle = '#d3cfc4';
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < 2500; i++) {
    const v = 175 + Math.floor(r() * 70);
    g.fillStyle = `rgba(${v},${v - 3},${v - 10},0.35)`;
    g.fillRect(r() * W, r() * H, 1 + r() * 3, 1 + r() * 3);
  }
  for (let i = 0; i < 26; i++) {
    const x = r() * W, y = r() * H, rad = 10 + r() * 40;
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, 'rgba(120,115,105,0.12)');
    grd.addColorStop(1, 'rgba(120,115,105,0)');
    g.fillStyle = grd;
    wrapDraw(W, H, x, y, rad, (px, py) => { g.save(); g.translate(px - x, py - y); g.fillRect(x - rad, y - rad, rad * 2, rad * 2); g.restore(); });
  }
  // skarvar tvärs över
  g.strokeStyle = 'rgba(95,92,86,0.75)';
  g.lineWidth = 2;
  for (let y = 0; y < H; y += 128) { g.beginPath(); g.moveTo(0, y + 1); g.lineTo(W, y + 1); g.stroke(); }
  // sprickor
  g.strokeStyle = 'rgba(80,78,72,0.55)';
  g.lineWidth = 1.2;
  for (let i = 0; i < 12; i++) {
    let x = r() * W, y = r() * H;
    g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < 8; k++) { x += (r() - 0.5) * 24; y += (r() - 0.3) * 18; g.lineTo(x, y); }
    g.stroke();
  }
  return toTexture(c);
}

// Husvägg med fönster (färgen kommer från varje hus)
export function wallTexture() {
  const S = 256, c = makeCanvas(S, S), g = c.getContext('2d'), r = rng(5);
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 600; i++) {
    const v = 225 + Math.floor(r() * 30);
    g.fillStyle = `rgba(${v},${v},${v - 5},0.5)`;
    g.fillRect(r() * S, r() * S, 2 + r() * 6, 2 + r() * 6);
  }
  const cols = 3, rows = 2;
  for (let cx = 0; cx < cols; cx++) for (let ry = 0; ry < rows; ry++) {
    const x = 22 + cx * 78, y = 34 + ry * 108;
    g.fillStyle = '#5b6672'; g.fillRect(x - 4, y - 4, 46, 64);
    g.fillStyle = '#2f4a66'; g.fillRect(x, y, 38, 56);
    g.fillStyle = '#6f9cc4'; g.fillRect(x + 3, y + 3, 14, 22);
    g.fillStyle = '#e9edf0'; g.fillRect(x + 18, y, 2, 56); g.fillRect(x, y + 27, 38, 2);
  }
  g.fillStyle = 'rgba(60,55,50,0.35)';
  g.fillRect(0, S - 10, S, 10);
  return toTexture(c, { repeat: false });
}

// Grästuva med strån (genomskinlig bakgrund)
export function tuftTexture() {
  const W = 128, H = 128, c = makeCanvas(W, H), g = c.getContext('2d'), r = rng(3);
  const cols = ['#5d8f2c', '#7aab38', '#94c04a', '#b5cf62', '#4f7f28'];
  for (let i = 0; i < 46; i++) {
    const x = 10 + r() * (W - 20), h = 40 + r() * 80, lean = (r() - 0.5) * 50, w = 3 + r() * 4;
    g.fillStyle = cols[Math.floor(r() * cols.length)];
    g.beginPath();
    g.moveTo(x - w, H);
    g.quadraticCurveTo(x + lean * 0.3, H - h * 0.5, x + lean, H - h);
    g.quadraticCurveTo(x + lean * 0.3 + w * 0.5, H - h * 0.5, x + w, H);
    g.closePath();
    g.fill();
  }
  return toTexture(c, { repeat: false });
}
