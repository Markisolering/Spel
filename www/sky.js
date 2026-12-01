// Målad himmel: djupblå toning, tecknade stackmoln och dimblå berg vid horisonten.
// Molnen målas på en panoramabild (canvas) som läggs runt hela världen.
import * as THREE from './vendor/three.min.js';
import { makeCanvas, rng } from './textures.js';

const W = 4096, H = 1024;
const EL0 = -0.04, EL1 = 1.15; // höjdvinklar (radianer) som panoramat täcker
const yOf = (el) => H * (1 - (el - EL0) / (EL1 - EL0));
const xOf = (az) => ((az / (Math.PI * 2) + 0.5) % 1) * W; // az 0 = framåt (-z), +π/2 = höger (+x)

// Ett stackmoln: många överlappande klot, ljusa uppåt-vänster och blågrå skuggor nedtill
function paintCumulus(r, w, h, { haze = 0, towers = 1 } = {}) {
  const pad = Math.ceil(h * 0.25);
  const cw = Math.ceil(w + pad * 2), ch = Math.ceil(h + pad * 2);
  const c = makeCanvas(cw, ch), g = c.getContext('2d');
  const cx = cw / 2, base = ch - pad;

  // höjdprofil med några "torn"
  const peaks = [];
  for (let i = 0; i < towers; i++) peaks.push({ x: (r() - 0.5) * 0.8, s: 0.1 + r() * 0.16, a: (i === 0 ? 0.85 : 0.45) + r() * 0.3 });
  const env = (fx) => {
    let e = 0.2 * Math.pow(Math.max(0, 1 - fx * fx), 0.5);
    for (const p of peaks) e = Math.max(e, p.a * Math.exp(-((fx - p.x) ** 2) / (2 * p.s * p.s)) * Math.pow(Math.max(0, 1 - fx * fx), 0.3));
    return e;
  };

  // 1) stora klot som fyller kroppen
  const body = [];
  const n = Math.round(10 + (w / h) * 10);
  for (let i = 0; i < n; i++) {
    const fx = r() * 2 - 1;
    const top = env(fx) * h;
    if (top < h * 0.05) continue;
    const rad = Math.min(h * 0.16, Math.max(h * 0.07, top * 0.3)) * (0.75 + r() * 0.35);
    body.push({ x: cx + fx * w / 2, y: base - r() * top * 0.55, r: rad });
  }
  // 2) bulor längs ovankanten (ger den typiska tecknade molnformen)
  const lobes = [];
  for (let row = 0; row < 2; row++) {
    let fx = -1 + r() * 0.08 + row * 0.05;
    while (fx < 1) {
      const top = env(fx) * h;
      const rad = Math.min(h * 0.11, h * (0.035 + 0.08 * (top / h)) * (0.55 + r() * 0.9)) + 2;
      if (top > h * 0.04) lobes.push({ x: cx + fx * w / 2 + (r() - 0.5) * rad * 0.6, y: base - top + rad * (0.85 + row * (1.1 + r() * 0.8)), r: rad * (1 - row * 0.15) });
      fx += (rad * 1.1) / (w / 2);
    }
  }
  // 3) några små knoppar på toppen
  for (let i = 0; i < lobes.length * 0.25; i++) {
    const fx = r() * 2 - 1;
    const top = env(fx) * h;
    if (top < h * 0.1) continue;
    lobes.push({ x: cx + fx * w / 2, y: base - top + h * 0.01, r: h * (0.025 + r() * 0.03) + 1.5 });
  }
  body.sort((a, b) => b.y - a.y);
  lobes.sort((a, b) => b.y - a.y);

  const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  const hz = [196, 222, 248];
  const shadow = `rgb(${mix([150, 180, 224], hz, haze)})`;
  const mid = `rgb(${mix([228, 238, 250], hz, haze)})`;
  const light = `rgb(${mix([255, 255, 255], hz, haze * 0.5)})`;

  g.save();
  g.beginPath(); g.rect(0, 0, cw, base + 1); g.clip(); // platt undersida
  // kroppen fylls jämnt, bulorna får skuggkant nedtill till höger
  for (const k of body) { g.fillStyle = mid; g.beginPath(); g.arc(k.x, k.y, k.r, 0, Math.PI * 2); g.fill(); }
  for (const k of lobes) {
    g.fillStyle = shadow; g.beginPath(); g.arc(k.x, k.y, k.r, 0, Math.PI * 2); g.fill();
    g.fillStyle = light; g.beginPath(); g.arc(k.x - k.r * 0.12, k.y - k.r * 0.2, k.r * 0.8, 0, Math.PI * 2); g.fill();
  }
  // blågrå skugga mot undersidan
  g.globalCompositeOperation = 'source-atop';
  const grd = g.createLinearGradient(0, base - h * 0.5, 0, base);
  grd.addColorStop(0, 'rgba(110,145,205,0)');
  grd.addColorStop(1, `rgba(${mix([110, 145, 205], hz, haze).join(',')},0.8)`);
  g.fillStyle = grd;
  g.fillRect(0, base - h * 0.5, cw, h * 0.5 + 1);
  // skuggsida åt höger ger volym
  const side = g.createLinearGradient(cx - w * 0.1, 0, cx + w * 0.55, 0);
  side.addColorStop(0, 'rgba(140,170,220,0)');
  side.addColorStop(1, 'rgba(140,170,220,0.45)');
  g.fillStyle = side;
  g.fillRect(0, 0, cw, ch);
  g.restore();
  return { canvas: c, ox: cx, oy: base };
}

function stamp(g, img, x, y) {
  for (const dx of [-W, 0, W]) {
    const px = x + dx - img.ox;
    if (px > W || px + img.canvas.width < 0) continue;
    g.drawImage(img.canvas, px, y - img.oy);
  }
}

function paintPanorama() {
  const c = makeCanvas(W, H), g = c.getContext('2d'), r = rng(2024);
  const hy = yOf(0);

  // Berg och en avlägsen kust på havssidan (framåt och åt höger)
  const ridge = (color, amp, base, seed, from, to) => {
    const rr = rng(seed);
    const ph = [rr() * 9, rr() * 9, rr() * 9];
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(from, hy + 6);
    for (let x = from; x <= to; x += 4) {
      const u = x / W;
      const fade = Math.min(1, (x - from) / 300, (to - x) / 300);
      const h = (base + amp * (0.5 + 0.3 * Math.sin(u * 37 + ph[0]) + 0.15 * Math.sin(u * 113 + ph[1]) + 0.08 * Math.sin(u * 301 + ph[2]))) * Math.max(0, fade);
      g.lineTo(x, hy - h);
    }
    g.lineTo(to, hy + 6);
    g.closePath();
    g.fill();
  };
  ridge('#8fb2e2', 70, 8, 1, W * 0.38, W * 1.0);
  ridge('#6f96d0', 38, 4, 2, W * 0.45, W * 0.95);
  ridge('#9cbbe6', 50, 6, 3, 0, W * 0.12);
  // avlägsen stad vid vattnet
  for (let i = 0; i < 900; i++) {
    const x = W * (0.55 + r() * 0.35);
    const pal = ['#e9eef4', '#d7dde6', '#c9a98d', '#b9c8dc', '#eadfcf'];
    g.fillStyle = pal[Math.floor(r() * pal.length)];
    g.fillRect(x, hy - 1 - r() * 5, 1 + r() * 3, 2 + r() * 2);
  }

  // Stora stackmoln vid horisonten
  for (let i = 0; i < 7; i++) {
    const w = 380 + r() * 520, h = 330 + r() * 260;
    const img = paintCumulus(r, w, h, { haze: 0.12 + r() * 0.15, towers: 1 + Math.floor(r() * 3) });
    stamp(g, img, (i / 7) * W + r() * 250, hy - 4 - r() * 30);
  }
  // Mellanstora moln högre upp
  for (let i = 0; i < 10; i++) {
    const el = 0.15 + r() * 0.4;
    const w = 120 + r() * 220, h = 60 + r() * 100;
    const img = paintCumulus(r, w, h, { haze: 0.05, towers: 1 + Math.floor(r() * 2) });
    stamp(g, img, r() * W, yOf(el));
  }
  // Små molntussar utspridda över himlen
  for (let i = 0; i < 90; i++) {
    const el = 0.25 + r() * 0.85;
    const s = 1 - (el - 0.25) / 1.2;
    const w = (20 + r() * 70) * (0.6 + s * 0.6), h = w * (0.35 + r() * 0.25);
    const img = paintCumulus(r, w, h, { haze: 0, towers: 1 });
    stamp(g, img, r() * W, yOf(el));
  }
  return c;
}

export function createSky() {
  const tex = new THREE.CanvasTexture(paintPanorama());
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;

  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
    uniforms: {
      map: { value: tex },
      zenith: { value: new THREE.Color('#0b3aa6') },
      high: { value: new THREE.Color('#1a5fd0') },
      low: { value: new THREE.Color('#4f98e8') },
      horizon: { value: new THREE.Color('#cfe6fb') },
      seaFar: { value: new THREE.Color('#2f78cc') },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: `
      uniform sampler2D map;
      uniform vec3 zenith, high, low, horizon, seaFar;
      varying vec3 vDir;
      const float EL0 = ${EL0.toFixed(4)}, EL1 = ${EL1.toFixed(4)};
      void main() {
        vec3 d = normalize(vDir);
        float el = asin(clamp(d.y, -1.0, 1.0));
        float az = atan(d.x, -d.z);
        vec3 c;
        if (el < 0.0) c = mix(horizon, seaFar, smoothstep(0.0, 0.02, -el));
        else {
          c = mix(horizon, low, smoothstep(0.0, 0.09, el));
          c = mix(c, high, smoothstep(0.09, 0.45, el));
          c = mix(c, zenith, smoothstep(0.45, 1.3, el));
        }
        float v = (el - EL0) / (EL1 - EL0);
        if (v > 0.0 && v < 1.0) {
          vec4 t = texture2D(map, vec2(az / 6.2831853 + 0.5, v));
          c = mix(c, t.rgb, t.a);
        }
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(100, 48, 24), mat);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  return sky;
}
