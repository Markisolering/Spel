// Målad himmel: djupblå toning, tecknade stackmoln och dimblå berg vid horisonten.
// Molnen målas på en panoramabild (canvas) som går runt hela horisonten.
import * as THREE from './vendor/three.min.js';
import { makeCanvas, rng } from './textures.js';

const W = 6144, H = 1152;
const AZ = Math.PI;            // panoramat täcker hela varvet (man kan åka åt alla håll)
const EL0 = -0.03, EL1 = 1.05; // och dessa höjdvinklar
const PX_AZ = W / (2 * AZ), PX_EL = H / (EL1 - EL0);
const xOf = (az) => (az + AZ) * PX_AZ;
const yOf = (el) => H - (el - EL0) * PX_EL;

const mixRGB = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const rgb = (a) => `rgb(${a.join(',')})`;

// Ett stackmoln i tecknad stil: stora bulor, mindre bulor på dem och små knoppar
// ("blomkål"), ljusa uppåt-vänster med blågrå skuggor, plus penseldrag.
function paintCumulus(r, w, h, { haze = 0, towers = 1, flat = 0 } = {}) {
  const pad = Math.ceil(h * 0.3);
  const cw = Math.ceil(w + pad * 2), ch = Math.ceil(h + pad * 2);
  const c = makeCanvas(cw, ch), g = c.getContext('2d');
  const cx = cw / 2, base = ch - pad;

  const peaks = [];
  for (let i = 0; i < towers; i++) peaks.push({ x: (r() - 0.5) * 0.8, s: 0.1 + r() * 0.18, a: (i === 0 ? 0.85 : 0.4) + r() * 0.3 });
  const env = (fx) => {
    const edge = Math.max(0, 1 - fx * fx);
    let e = (0.22 + flat * 0.3) * Math.pow(edge, 0.5);
    for (const p of peaks) e = Math.max(e, p.a * (1 - flat) * Math.exp(-((fx - p.x) ** 2) / (2 * p.s * p.s)) * Math.pow(edge, 0.3));
    return e;
  };

  // Grupper: en stor bula med sina mindre bulor, ritas nedifrån och upp
  const groups = [];
  const body = [];
  for (let i = 0; i < 8 + (w / h) * 8; i++) {
    const fx = r() * 2 - 1, top = env(fx) * h;
    if (top < h * 0.05) continue;
    body.push({ x: cx + fx * w / 2, y: base - r() * top * 0.5, r: Math.min(h * 0.15, Math.max(h * 0.06, top * 0.3)) });
  }
  for (let row = 0; row < 2; row++) {
    let fx = -1 + r() * 0.06;
    while (fx < 1) {
      const top = env(fx) * h;
      const rad = Math.min(h * 0.12, h * (0.035 + 0.09 * (top / h)) * (0.55 + r() * 0.9)) + 2;
      if (top > h * 0.04) {
        const L = { x: cx + fx * w / 2 + (r() - 0.5) * rad * 0.6, y: base - top + rad * (0.9 + row * (1.1 + r() * 0.8)), r: rad * (1 - row * 0.15), kids: [] };
        // bulor på bulan
        const nk = 3 + Math.floor(r() * 3);
        for (let k = 0; k < nk; k++) {
          const a = -Math.PI * (0.15 + 0.7 * (k + r() * 0.6) / nk);
          const sr = L.r * (0.28 + r() * 0.2);
          const K = { x: L.x + Math.cos(a) * L.r * 0.78, y: L.y + Math.sin(a) * L.r * 0.78, r: sr, kids: [] };
          // små knoppar
          if (sr > 4) for (let j = 0; j < 2; j++) {
            const b = -Math.PI * (0.25 + 0.5 * r());
            K.kids.push({ x: K.x + Math.cos(b) * sr * 0.8, y: K.y + Math.sin(b) * sr * 0.8, r: sr * (0.3 + r() * 0.2) });
          }
          L.kids.push(K);
        }
        groups.push(L);
      }
      fx += (rad * 1.05) / (w / 2);
    }
  }
  groups.sort((a, b) => b.y - a.y);

  const hz = [200, 224, 248];
  const cShadow = rgb(mixRGB([152, 180, 226], hz, haze));
  const cMid = rgb(mixRGB([214, 228, 247], hz, haze * 0.8));
  const cLight = rgb(mixRGB([255, 255, 255], hz, haze * 0.4));
  const puff = (k, deep = 1) => {
    g.fillStyle = cShadow; g.beginPath(); g.arc(k.x, k.y, k.r, 0, Math.PI * 2); g.fill();
    g.fillStyle = cMid; g.beginPath(); g.arc(k.x - k.r * 0.06 * deep, k.y - k.r * 0.1 * deep, k.r * 0.9, 0, Math.PI * 2); g.fill();
    g.fillStyle = cLight; g.beginPath(); g.arc(k.x - k.r * 0.15 * deep, k.y - k.r * 0.24 * deep, k.r * 0.7, 0, Math.PI * 2); g.fill();
  };

  g.save();
  g.beginPath(); g.rect(0, 0, cw, base + 1); g.clip(); // platt undersida
  for (const k of body) { g.fillStyle = cMid; g.beginPath(); g.arc(k.x, k.y, k.r, 0, Math.PI * 2); g.fill(); }
  for (const L of groups) {
    puff(L);
    for (const K of L.kids) { puff(K, 0.8); for (const T of K.kids) puff(T, 0.6); }
  }

  // Skuggor och penseldrag läggs bara på molnet (source-atop)
  g.globalCompositeOperation = 'source-atop';
  const shade = mixRGB([120, 152, 210], hz, haze);
  const grd = g.createLinearGradient(0, base - h * 0.45, 0, base);
  grd.addColorStop(0, `rgba(${shade},0)`);
  grd.addColorStop(1, `rgba(${shade},0.75)`);
  g.fillStyle = grd;
  g.fillRect(0, base - h * 0.45, cw, h * 0.45 + 1);
  const side = g.createLinearGradient(cx - w * 0.1, 0, cx + w * 0.55, 0);
  side.addColorStop(0, `rgba(${shade},0)`);
  side.addColorStop(1, `rgba(${shade},0.35)`);
  g.fillStyle = side;
  g.fillRect(0, 0, cw, ch);
  // penseldrag
  g.lineCap = 'round';
  const strokes = Math.min(5000, (w * h) / 160);
  for (let i = 0; i < strokes; i++) {
    const x = cx + (r() - 0.5) * w * 1.1, y = base - r() * h;
    const low = (base - y) / h < 0.3;
    g.strokeStyle = low || r() < 0.3 ? 'rgba(140,170,222,0.22)' : 'rgba(255,255,255,0.4)';
    g.lineWidth = 1 + r() * 2.2;
    const len = 3 + r() * 10, a = -0.4 + r() * 0.8;
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(x + len * 0.5, y - len * 0.25, x + Math.cos(a) * len, y + Math.sin(a) * len);
    g.stroke();
  }
  g.restore();
  return { canvas: c, ox: cx, oy: base };
}

// Placera ett moln (mått i radianer)
function cloud(g, r, az, el, wRad, hRad, opt) {
  const h = hRad * PX_EL, w = wRad * PX_EL; // måla i höjdskala, sträck i sidled vid utritning
  const img = paintCumulus(r, w, h, opt);
  const k = PX_AZ / PX_EL;
  // runt hela varvet: moln som går över kanten ritas även på andra sidan (ingen söm)
  const x = xOf(az) - img.ox * k, w2 = img.canvas.width * k;
  for (const dx of [-W, 0, W]) if (x + dx < W && x + dx + w2 > 0) g.drawImage(img.canvas, x + dx, yOf(el) - img.oy, w2, img.canvas.height);
}

function paintPanorama() {
  const c = makeCanvas(W, H), g = c.getContext('2d'), r = rng(2024);
  const hy = yOf(0);

  // Stora tornande stackmoln vid horisonten
  for (let i = 0; i < 12; i++) {
    const az = -AZ + 0.15 + (i / 11) * (AZ * 2 - 0.3) + (r() - 0.5) * 0.25;
    cloud(g, r, az, 0.01 + r() * 0.03, 0.35 + r() * 0.4, 0.3 + r() * 0.3, { haze: 0.12 + r() * 0.12, towers: 1 + Math.floor(r() * 3) });
  }
  // Två riktigt stora molntorn rakt fram (som i bild 1)
  cloud(g, r, 0.32, 0.015, 0.55, 0.62, { haze: 0.1, towers: 3 });
  cloud(g, r, -0.42, 0.03, 0.45, 0.5, { haze: 0.12, towers: 2 });
  // Molnbank längs horisonten (som i bild 3)
  for (let i = 0; i < 70; i++) {
    cloud(g, r, -AZ + r() * AZ * 2, 0.005 + r() * 0.03, 0.04 + r() * 0.1, 0.015 + r() * 0.03, { haze: 0.3, flat: 0.6 });
  }

  // Berg och en avlägsen kust på havssidan
  const ridge = (color, amp, baseH, seed, from, to) => {
    const rr = rng(seed), ph = [rr() * 9, rr() * 9, rr() * 9];
    const x0 = xOf(from), x1 = xOf(to);
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(x0, hy + 8);
    for (let x = x0; x <= x1; x += 4) {
      const u = x / W;
      const fade = Math.max(0, Math.min(1, (x - x0) / 260, (x1 - x) / 260));
      const hh = (baseH + amp * (0.5 + 0.3 * Math.sin(u * 23 + ph[0]) + 0.15 * Math.sin(u * 71 + ph[1]) + 0.08 * Math.sin(u * 190 + ph[2]))) * fade;
      g.lineTo(x, hy - hh);
    }
    g.lineTo(x1, hy + 8);
    g.closePath();
    g.fill();
  };
  ridge('#93b5e4', 95, 10, 1, -0.2, AZ);
  ridge('#7299d2', 50, 6, 2, 0.1, 1.5);
  ridge('#a3c0e8', 60, 8, 3, -AZ, -0.5);
  // avlägsen stad vid vattnet
  const pal = ['#eef2f7', '#dce2ea', '#cfae90', '#bccbe0', '#ece2d2', '#9fb4d0'];
  for (let i = 0; i < 1400; i++) {
    const x = xOf(0.15 + r() * 1.2);
    g.fillStyle = pal[Math.floor(r() * pal.length)];
    g.fillRect(x, hy - 1 - r() * 7, 1 + r() * 4, 2 + r() * 3);
  }

  // Mellanstora moln högre upp
  for (let i = 0; i < 30; i++) {
    cloud(g, r, -AZ + r() * AZ * 2, 0.14 + r() * 0.45, 0.12 + r() * 0.26, 0.06 + r() * 0.1, { haze: 0.04, towers: 1 + Math.floor(r() * 2) });
  }
  // Små molntussar utspridda högt upp
  for (let i = 0; i < 120; i++) {
    const el = 0.3 + r() * 0.4;
    const sz = 0.012 + r() * 0.03;
    cloud(g, r, -AZ + r() * AZ * 2, el, sz * (1.2 + r()), sz * (0.5 + r() * 0.3), { towers: 1 });
  }
  return c;
}

export function createSky() {
  const tex = new THREE.CanvasTexture(paintPanorama());
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.generateMipmaps = false;

  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
    uniforms: {
      map: { value: tex },
      zenith: { value: new THREE.Color('#0a37a3') },
      high: { value: new THREE.Color('#1858cc') },
      low: { value: new THREE.Color('#4a95e8') },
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
      const float EL0 = ${EL0.toFixed(4)}, EL1 = ${EL1.toFixed(4)}, AZ = ${AZ.toFixed(4)};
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
        vec2 uv = vec2((az + AZ) / (2.0 * AZ), (el - EL0) / (EL1 - EL0));
        if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) {
          vec4 t = texture2D(map, uv);
          float fade = smoothstep(1.0, 0.95, uv.y);
          c = mix(c, t.rgb, t.a * fade);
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
