// Världskartan som tower defence.
// Dimvättar kliver i land från havet och vandrar längs stigen mot Hemmet.
// Köp torn för poängen från skejtrundorna och placera dem i rutorna längs stigen.
// Kartan ser alltid likadan ut (fast frö).
import { rng } from './textures.js';
import { saveProgress } from './skills.js';
import { loadRoadStore, roadPolylines } from './roads.js';

import { QOFF, QNAME, towerXY, TOWNS, GARAGES, garageXY } from './mapdata.js';
import { COLS, ROWS, CELL, MARGIN, M_PER_CELL, LETTERS, cellName, parseCell, TERRAIN, noise, noise2, W, H, height, terrainAt, terrainOf, isWater, inside, PATH, pathPos, homeKey, buildable } from './mapdata.js';
export { COLS, ROWS, CELL, MARGIN, cellName, terrainOf };

// ---------------- Torn och fiender ----------------
// Varje lista har ett värde per nivå (1, 2, 3). cost[0] = köp, cost[1..] = uppgraderingar.
export const TOWERS = {
  sling: { name: 'Slangbella', icon: '🎯', color: '#c97a3a', desc: 'Billig och pålitlig. Skjuter sten på en fiende i taget.',
    cost: [50, 60, 120], range: [2.2, 2.5, 2.8], dmg: [4, 6.5, 10], rate: [1.2, 1.35, 1.5] },
  water: { name: 'Vattenkanon', icon: '💧', color: '#3f8fd8', desc: 'Sprutar vatten som bromsar vättarna där det träffar. Blöta vättar tar 30 % mer skada av andra torn.',
    cost: [70, 80, 140], range: [2.2, 2.5, 2.8], dmg: [1.5, 2.5, 4], rate: [1.6, 1.8, 2.0], slow: [0.45, 0.55, 0.65] },
  light: { name: 'Fyrtorn', icon: '🔦', color: '#e9c23a', desc: 'Lång räckvidd och kraftig ljusstråle, men laddar långsamt.',
    cost: [160, 150, 260], range: [4.5, 5.0, 5.6], dmg: [18, 30, 48], rate: [0.4, 0.45, 0.5] },
  fire: { name: 'Fyrverkeri', icon: '🎆', color: '#d9533a', desc: 'Raketer som exploderar och träffar flera fiender – bäst mot klungor.',
    cost: [140, 150, 260], range: [2.4, 2.7, 3.0], dmg: [9, 15, 25], rate: [0.6, 0.65, 0.7], splash: [1.0, 1.2, 1.4] },
  // --- i vatten ---
  mine: { name: 'Sjömina', icon: '💣', color: '#55606e', sea: true, desc: 'Flytande mina som exploderar och träffar flera vättar i vattnet.',
    cost: [70, 75, 140], range: [1.5, 1.7, 1.9], dmg: [10, 16, 25], rate: [0.5, 0.55, 0.6], splash: [0.9, 1.0, 1.1] },
  buoy: { name: 'Bojkanon', icon: '⚓', color: '#d64545', sea: true, desc: 'Kanon på en boj. Skjuter långt ut över vattnet.',
    cost: [140, 130, 240], range: [3.6, 4.0, 4.5], dmg: [8, 13, 20], rate: [0.8, 0.9, 1.0] },
};
// teleportör (låses upp i färdighetsträdet): byggs som ett torn men skjuter inte
TOWERS.tele = { name: 'Teleportör', icon: '🌀', color: '#8a5fd0', tele: true, desc: 'Står du vid en teleportör kan du teleportera dig till en annan.',
  cost: [150], range: [0], dmg: [0], rate: [0] };
export const isSeaTower = (type) => !!(TOWERS[type] && TOWERS[type].sea);
const CABLE_COST = 60, CABLE_MAX = 3; // kabel: pris och längsta avstånd (rutor)
const ENEMIES = {
  fog: { name: 'Dimvätte', hp: 12, speed: 1.1, lives: 1, r: 0.22, color: '#dfe6f0' },
  fast: { name: 'Vindvätte', hp: 7, speed: 1.9, lives: 1, r: 0.17, color: '#f4f8ff' },
  heavy: { name: 'Stormvätte', hp: 45, speed: 0.7, lives: 2, r: 0.3, color: '#9aa6bd' },
  boss: { name: 'Ovädret', hp: 220, speed: 0.55, lives: 5, r: 0.42, color: '#5d6a85' },
};
const LIVES = 20;
const KILL_REWARD = 1;
const waveReward = (w) => 5 + 3 * w; // bonus för klarad våg (huvudinkomsten ska vara skejtrundorna)
function waveList(w) {
  const list = [];
  const n = 6 + w * 2;
  for (let i = 0; i < n; i++) {
    let t = 'fog';
    if (w >= 3 && i % 3 === 1) t = 'fast';
    if (w >= 5 && i % 5 === 4) t = 'heavy';
    list.push(t);
  }
  if (w % 5 === 0) list.push('boss');
  return list;
}


// ---------------- Rita grundkartan (en gång) ----------------
// ---------------- Kartstilar (Inställningar → Grafik) ----------------
export const MAP_STYLES = {
  classic: { label: 'Klassisk', frame: '#efe3c4', grid: 'rgba(70, 55, 35, 0.3)', text: '#5a4630', road: ['#6b4f2e', '#d8b67e', 'rgba(120,90,50,.5)'], sea: 'rgba(255,255,255,.85)',
    tree: ['#4c7f33', '#2f4a22'], birch: ['#b5d77a', '#6f8a4a'], mtn: ['#cbbd9f', '#5a4c3a', '#ffffff'], house: ['#f3ece0', '#5a4630'] },
  treasure: { label: 'Skattkarta', frame: '#d6bf8e', grid: 'rgba(90, 60, 30, 0.35)', text: '#5a3a1a', road: ['#5a3416', '#c9a46a', 'rgba(90,52,22,.6)'], sea: 'rgba(90,52,22,.7)',
    tree: ['#7a6a3a', '#4a3a1a'], birch: ['#a89a62', '#5a4a2a'], mtn: ['#c9b27a', '#4a3216', '#efe2c0'], house: ['#efe0bc', '#4a3216'] },
  watercolor: { label: 'Akvarell', frame: '#f7f2e7', grid: 'rgba(90, 90, 120, 0.16)', text: '#4a5060', road: ['#a08060', '#efdcb4', 'rgba(150,120,90,.35)'], sea: 'rgba(255,255,255,.8)',
    tree: ['#6e9f5a', '#5a8048'], birch: ['#bcd99a', '#8aa870'], mtn: ['#d8ccb4', '#8a7c66', '#ffffff'], house: ['#fbf6ec', '#8a7a66'] },
  blueprint: { label: 'Ritning', frame: '#12325f', grid: 'rgba(255, 255, 255, 0.22)', text: '#dfe9ff', road: ['#ffffff', '#2a5ea8', 'rgba(255,255,255,.6)'], sea: 'rgba(255,255,255,.8)',
    tree: ['rgba(0,0,0,0)', '#cfe0ff'], birch: ['rgba(0,0,0,0)', '#cfe0ff'], mtn: ['rgba(0,0,0,0)', '#ffffff', 'rgba(255,255,255,.4)'], house: ['#2a5ea8', '#ffffff'] },
};
let mapStyle = 'classic';
try { mapStyle = JSON.parse(localStorage.getItem('spel.settings') || '{}').mapStyle || 'classic'; } catch { /* ignoreras */ }
if (!MAP_STYLES[mapStyle]) mapStyle = 'classic';
const ST = () => MAP_STYLES[mapStyle];

const RES = 2; // grundkartan ritas i dubbel upplösning
let baseCanvas = null;
function paintBase() {
  const st = ST(), style = mapStyle;
  const c = document.createElement('canvas');
  const PW = W * RES, PH = H * RES;
  c.width = PW; c.height = PH;
  const g = c.getContext('2d');
  const img = g.createImageData(PW, PH);
  const hex = (s) => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
  const cols = Object.fromEntries(Object.entries(TERRAIN).map(([k, v]) => [k, hex(v.color)]));
  // höjden räknas i vanlig upplösning och interpoleras (det dyra är höjdfunktionen)
  const W1 = W + 1, H1 = H + 1, hb = new Float32Array(W1 * H1);
  for (let y = 0; y < H1; y++) for (let x = 0; x < W1; x++) hb[y * W1 + x] = height(x, y);
  const hAt = (fx, fy) => {
    const x0 = Math.min(W - 1, Math.floor(fx)), y0 = Math.min(H - 1, Math.floor(fy)), tx = fx - x0, ty = fy - y0;
    const a = hb[y0 * W1 + x0], b = hb[y0 * W1 + x0 + 1], c2 = hb[(y0 + 1) * W1 + x0], d = hb[(y0 + 1) * W1 + x0 + 1];
    return (a + (b - a) * tx) * (1 - ty) + (c2 + (d - c2) * tx) * ty;
  };
  const hs = new Float32Array(PW * PH);
  for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) hs[y * PW + x] = hAt(x / RES, y / RES);
  const sepia = (R, G, B) => { const l = 0.3 * R + 0.59 * G + 0.11 * B; return [l * 0.95 + 48, l * 0.82 + 30, l * 0.58 + 12]; };
  for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) {
    const i = y * PW + x, h = hs[i];
    const t = terrainAt(h, x / RES, y / RES), water = !!TERRAIN[t].water;
    let [R, G, B] = cols[t];
    const hr = hs[Math.min(i + 1, hs.length - 1)], hd = hs[Math.min(i + PW, hs.length - 1)];
    const shade = water ? 0 : Math.max(-0.25, Math.min(0.25, -((hr - h) + (hd - h)) * 60 * RES));
    const n = Math.abs((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1);
    const coast = (h >= 0.32) !== (hr >= 0.32) || (h >= 0.32) !== (hd >= 0.32);
    const waveLine = water && (y % (9 * RES) < RES) && ((x + Math.floor(y / (9 * RES)) * 17 * RES) % (26 * RES) < 7 * RES);
    if (style === 'blueprint') {
      // ritning: djupblått hav, ljusare land, vita höjdkurvor
      if (water) { const dd = Math.max(0, Math.min(1, (0.32 - h) / 0.2)); R = 26 - dd * 10; G = 70 - dd * 25; B = 130 - dd * 30; }
      else { R = 38; G = 92; B = 160; }
      const band = Math.floor(h / 0.045), bandR = Math.floor(hr / 0.045), bandD = Math.floor(hd / 0.045);
      if (!water && (band !== bandR || band !== bandD)) { R = G = B = 170; R = 150; G = 190; B = 240; }
      if (coast) { R = 235; G = 245; B = 255; }
      if (n < 0.02) { R += 10; G += 10; B += 12; }
    } else if (style === 'treasure') {
      // skattkarta: gulnat papper, bruna toner, streckat hav
      const k = 1 + shade * 1.3 + n * 0.06;
      if (water) { const dd = Math.max(0, Math.min(1, (0.32 - h) / 0.15)); R = 196 - dd * 30; G = 190 - dd * 28; B = 160 - dd * 20; if (waveLine) { R -= 40; G -= 40; B -= 35; } }
      else { [R, G, B] = sepia(R * k, G * k, B * k); }
      if (coast) { R = 70; G = 42; B = 20; }
    } else if (style === 'watercolor') {
      // akvarell: ljusa, mjuka färger och en mörkare kant längs vattnet
      const k = 1 + shade * 0.7;
      R = R * k * 0.75 + 70; G = G * k * 0.75 + 70; B = B * k * 0.75 + 72;
      if (water && h > 0.28) { R -= 25; G -= 15; B -= 5; }
      if (coast) { R -= 30; G -= 30; B -= 25; }
      const paper = (n - 0.5) * 14; R += paper; G += paper; B += paper;
    } else {
      const k = 1 + shade + n * 0.04;
      if (coast) { R = 60; G = 55; B = 50; } else { R *= k; G *= k; B *= k; }
      if (waveLine) { R += 25; G += 25; B += 25; }
    }
    img.data.set([R, G, B, 255], i * 4);
  }
  g.putImageData(img, 0, 0);
  if (style === 'watercolor') {
    // mjuka upp kanterna (som våt färg) och lägg tillbaka lite skärpa
    const tmp = document.createElement('canvas'); tmp.width = PW; tmp.height = PH;
    const tg = tmp.getContext('2d'); tg.filter = 'blur(3px)'; tg.drawImage(c, 0, 0);
    g.globalAlpha = 0.65; g.drawImage(tmp, 0, 0); g.globalAlpha = 1;
  }
  g.scale(RES, RES);
  const r = rng(55);
  for (let i = 0; i < 2600; i++) {
    const x = r() * W, y = r() * H, t = terrainAt(height(x, y), x, y);
    if (PATH.set.has(cellName(Math.floor(x / CELL), Math.floor(y / CELL)))) continue;
    if (t === 'forest' || t === 'birch') {
      const [fc, sc] = t === 'birch' ? st.birch : st.tree;
      g.fillStyle = fc; g.strokeStyle = sc; g.lineWidth = 1;
      g.beginPath(); g.arc(x, y, 3.2, 0, Math.PI * 2); g.fill(); g.stroke();
    } else if (t === 'flowers' && r() < 0.6 && style !== 'blueprint') {
      g.fillStyle = style === 'treasure' ? '#8a5a2a' : ['#e5533d', '#f2d43a', '#ffffff', '#9a5fd0'][Math.floor(r() * 4)];
      g.beginPath(); g.arc(x, y, 1.6, 0, Math.PI * 2); g.fill();
    } else if (t === 'swamp' && r() < 0.5) {
      g.strokeStyle = style === 'blueprint' ? '#cfe0ff' : style === 'treasure' ? '#5a4220' : '#4f6a3f'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(x, y + 3); g.lineTo(x - 1, y - 3); g.moveTo(x + 2, y + 3); g.lineTo(x + 3, y - 2); g.stroke();
    } else if ((t === 'mountain' || t === 'peak') && r() < 0.5) {
      g.strokeStyle = st.mtn[1]; g.lineWidth = 1.4; g.fillStyle = t === 'peak' ? st.mtn[2] : st.mtn[0];
      g.beginPath(); g.moveTo(x - 7, y + 5); g.lineTo(x, y - 7); g.lineTo(x + 7, y + 5); g.closePath(); g.fill(); g.stroke();
    }
  }
  // stigen
  g.lineJoin = g.lineCap = 'round';
  const land = PATH.pts.slice(PATH.landIdx - 1), seaPts = PATH.pts.slice(0, PATH.landIdx);
  const trace = (pts) => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p.x * CELL, p.y * CELL) : g.moveTo(p.x * CELL, p.y * CELL))); };
  trace(seaPts); g.setLineDash([10, 8]); g.strokeStyle = st.sea; g.lineWidth = 5; g.stroke(); g.setLineDash([]);
  trace(land); g.strokeStyle = st.road[0]; g.lineWidth = 24; g.stroke();
  trace(land); g.strokeStyle = st.road[1]; g.lineWidth = 19; g.stroke();
  trace(land); g.setLineDash([3, 9]); g.strokeStyle = st.road[2]; g.lineWidth = 2; g.stroke(); g.setLineDash([]);
  // städer: små hus
  const tr = rng(808);
  for (const t of TOWNS) {
    for (let k = 0; k < 14; k++) {
      const x = (t.c + 0.5 + (tr() - 0.5) * 0.75) * CELL, y = (t.r + 0.5 + (tr() - 0.5) * 0.75) * CELL;
      g.fillStyle = st.house[0]; g.strokeStyle = st.house[1]; g.lineWidth = 1;
      g.fillRect(x - 3, y - 2, 6, 5); g.strokeRect(x - 3, y - 2, 6, 5);
      g.fillStyle = style === 'classic' || style === 'watercolor' ? ['#c4532f', '#2b8f8c', '#d96a2b'][k % 3] : st.house[1];
      g.beginPath(); g.moveTo(x - 4, y - 2); g.lineTo(x, y - 6); g.lineTo(x + 4, y - 2); g.closePath(); g.fill(); g.stroke();
    }
  }
  // skattkarta: kompassros och mörka hörn
  if (style === 'treasure') {
    const cx = W - 70, cy = H - 90;
    g.strokeStyle = '#4a3216'; g.fillStyle = '#4a3216'; g.lineWidth = 1.5;
    g.beginPath(); g.arc(cx, cy, 34, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.arc(cx, cy, 28, 0, Math.PI * 2); g.stroke();
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4, L = k % 2 ? 22 : 40;
      g.beginPath(); g.moveTo(cx + Math.sin(a) * L, cy - Math.cos(a) * L);
      g.lineTo(cx + Math.sin(a + 0.25) * 7, cy - Math.cos(a + 0.25) * 7); g.lineTo(cx + Math.sin(a - 0.25) * 7, cy - Math.cos(a - 0.25) * 7);
      g.closePath(); k % 2 ? g.stroke() : g.fill();
    }
    g.font = 'bold 14px Georgia, serif'; g.textAlign = 'center'; g.fillText('N', cx, cy - 46);
    const vg = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
    vg.addColorStop(0, 'rgba(90,55,20,0)'); vg.addColorStop(1, 'rgba(90,55,20,0.45)');
    g.fillStyle = vg; g.fillRect(0, 0, W, H);
  }
  baseCanvas = c;
}
export function setMapStyle(style) { if (MAP_STYLES[style] && style !== mapStyle) { mapStyle = style; baseCanvas = null; } }

// ---------------- Själva tower defence-spelet ----------------
export const METERS_PER_CELL = M_PER_CELL; // en ruta = 1000 m i skejtvärlden
export const fmtDist = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);

export function createWorldMap({ scroller, panel, bar, progress, onChange, onSkate, onJourney, isDev = () => false, hasTele = () => false }) {
  // sparat läge
  if (!progress.td) {
    // byt ut gamla exempelsaker mot poäng
    const old = { flag: 20, tree: 40, house: 100, boat: 60 };
    for (const id of Object.values(progress.map || {})) progress.points += old[id] || 0;
    progress.map = {};
    progress.td = { wave: 1, lives: LIVES, towers: {} };
  }
  const td = progress.td;
  // min position (i rutor) – börjar mitt på kartan
  if (td.posV !== 2) { td.px = COLS / 2; td.py = ROWS / 2; td.posV = 2; td.journey = null; }
  // gamla torn räknas som byggda
  for (const t of Object.values(td.towers)) if (t.built === undefined) t.built = true;
  // gamla torn (en hel ruta) flyttas till plats 0 i sin ruta
  for (const k of Object.keys(td.towers)) if (!k.includes(':')) { td.towers[`${k}:0`] = td.towers[k]; delete td.towers[k]; }
  if (td.journey && !td.journey.includes(':')) td.journey = `${td.journey}:0`;
  saveProgress(progress);

  const canvas = document.createElement('canvas');
  canvas.className = 'wmap';
  scroller.innerHTML = '';
  scroller.appendChild(canvas);
  let sel = null, message = null;
  let visible = false, raf = 0, last = 0, speed = 1;
  let zoom = 0; // sätts när kartan visas första gången (utzoomad)
  let run = null; // pågående våg (sparas inte – avbryts man börjar vågen om)
  let roads = [];  // vägar från skejtvärlden
  let intercept = null; // { d, onArrive } när jag slåss i skejtvyn

  const towerAt = (key) => td.towers[key];
  // vättens plats: på stigen, men ute i havet förskjuten åt sidan (minskar mot landstigningen)
  const SEA_LEN = PATH.seg[PATH.landIdx];
  const seaDir = (() => { const a = PATH.pts[0], b = PATH.pts[PATH.landIdx]; const L = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (b.x - a.x) / L, y: (b.y - a.y) / L }; })();
  function enemyPos(e) {
    pathPos(e.d, e);
    if (e.spread === undefined || e.d >= SEA_LEN) return;
    const f = 1 - e.d / SEA_LEN, k = f * f * (3 - 2 * f); // mjukt in mot landstigningen
    e.x += (-seaDir.y * e.spread - seaDir.x * e.along) * k;
    e.y += (seaDir.x * e.spread - seaDir.y * e.along) * k;
    e.x = Math.max(0.2, Math.min(COLS - 0.2, e.x)); e.y = Math.max(0.2, Math.min(ROWS - 0.2, e.y));
  }
  const towerStat = (t, k) => TOWERS[t.type][k][t.lvl - 1];
  for (const k of Object.keys(td.towers)) if (!TOWERS[td.towers[k].type]) delete td.towers[k];
  if (!td.links) td.links = [];
  td.links = td.links.filter(([a, b]) => td.towers[a] && td.towers[b]);
  let linkFrom = null; // när man drar en kabel: tornet man började från
  let aim = null;      // sikte för det styrda tornet
  const linksOf = (key) => td.links.filter((l) => l[0] === key || l[1] === key).map((l) => (l[0] === key ? l[1] : l[0]));
  // stå vid ett torn (inom ca 250 m)
  const atTower = (key) => distTo(key) < 0.26;
  if (td.manual && (!td.towers[td.manual] || !atTower(td.manual))) td.manual = null; // flyttat iväg: kontrollen släpps
  // hjälp från kablar: { rate, range, dmg, slow, splash }
  function boosts(key) {
    const b = { rate: 1, range: 1, dmg: 1, slow: 0, splash: 0 };
    for (const o of linksOf(key)) {
      const t = td.towers[o];
      if (!t || !t.built || TOWERS[t.type].tele) continue;
      b.rate *= 1.15;
      if (t.type === 'light') b.range *= 1.2;
      if (t.type === 'water') b.slow = Math.max(b.slow, 0.3);
      if (t.type === 'fire') b.splash = Math.max(b.splash, 0.5);
      if (t.type === 'mine' || t.type === 'buoy') b.dmg *= 1.15;
    }
    if (td.manual === key) { b.rate *= 1.5; b.dmg *= 1.5; }
    return b;
  }
  const distTo = (key) => { const p = key.includes(':') ? towerXY(key) : { ...parseCell(key), x: parseCell(key).c + 0.5, y: parseCell(key).r + 0.5 }; return Math.hypot(p.x - td.px, p.y - td.py); };
  const metersTo = (key) => Math.max(0, Math.round(distTo(key) * METERS_PER_CELL));

  function startWave(auto) {
    if (run) return;
    const mul = Math.pow(1.17, td.wave - 1);
    // vättarna kommer i klungor (3–6 st), med en paus mellan klungorna
    run = { queue: waveList(td.wave), spawnT: 0, spawned: 0, burst: Math.min(6, 3 + Math.floor(td.wave / 4)), enemies: [], shots: [], fx: [], mul, kills: 0 };
    for (const t of Object.values(td.towers)) t.cd = 0;
    message = auto ? { won: false, text: 'Medan du var på väg kom dimvättarna! Försvara Hemmet.', noSkate: true } : null;
    renderBar(); renderPanel();
  }

  function endWave(won) {
    if (won) {
      const bonus = waveReward(td.wave);
      progress.points += bonus;
      message = { won: true, text: `Våg ${td.wave} klarad! +${bonus} poäng (och ${run.kills} p för vättarna).` };
      td.wave++;
    } else {
      message = { won: false, text: `Hemmet föll i våg ${td.wave}! Vågorna börjar om, men dina torn står kvar.` };
      td.wave = 1;
      td.lives = LIVES;
    }
    run = null;
    saveProgress(progress);
    onChange && onChange();
    renderBar(); renderPanel();
  }

  function update(dt) {
    if (!run) return;
    run.spawnT -= dt;
    if (run.queue.length && run.spawnT <= 0) {
      const type = run.queue.shift(), E = ENEMIES[type];
      // varje vätte börjar på sin egen plats ute i havet (brett) och simmar in mot landstigningen
      const spread = (Math.random() * 2 - 1) * 2.4, along = Math.random() * 0.8;
      run.enemies.push({ type, d: 0, hp: E.hp * run.mul, max: E.hp * run.mul, slowT: 0, slow: 0, x: 0, y: 0, spread, along });
      run.spawned++;
      run.spawnT = type === 'boss' ? 2.5 : run.spawned % run.burst === 0 ? 2.4 : 0.35;
    }
    for (const e of run.enemies) {
      const E = ENEMIES[e.type];
      e.slowT -= dt;
      if (e.wet > 0) e.wet -= dt;
      if (e.hold) { enemyPos(e); continue; } // hålls kvar där jag slåss i skejtvyn
      e.d += E.speed * (e.slowT > 0 ? 1 - e.slow : 1) * dt;
      // når den platsen där jag står och slåss? då tar striden i skejtvyn över
      if (intercept && !e.intercepted && e.d >= intercept.d) { e.d = intercept.d; e.hold = true; e.intercepted = true; intercept.onArrive(e); }
      enemyPos(e);
      if (e.d >= PATH.len) { e.done = true; td.lives -= E.lives; }
    }
    for (const [key, t] of Object.entries(td.towers)) {
      if (!t.built || TOWERS[t.type].tele) continue;
      t.cd = (t.cd || 0) - dt;
      if (t.cd > 0) continue;
      const { x: tx, y: ty } = towerXY(key);
      const B = boosts(key);
      const range = towerStat(t, 'range') * B.range;
      let target = null;
      const manual = td.manual === key && aim;
      for (const e of run.enemies) {
        if (e.done || e.hp <= 0) continue;
        if (Math.hypot(e.x - tx, e.y - ty) > range) continue;
        // styrt torn: närmast siktet; annars den som kommit längst
        if (manual) { if (!target || Math.hypot(e.x - aim.x, e.y - aim.y) < Math.hypot(target.x - aim.x, target.y - aim.y)) target = e; }
        else if (!target || e.d > target.d) target = e;
      }
      if (!target) continue;
      t.cd = 1 / (towerStat(t, 'rate') * B.rate);
      const dmg = towerStat(t, 'dmg') * B.dmg;
      if (t.type === 'light') {
        target.hp -= dmg * (target.wet > 0 ? 1.3 : 1);
        if (B.slow) { target.slow = B.slow; target.slowT = 1.2; }
        run.fx.push({ kind: 'beam', x1: tx, y1: ty, x2: target.x, y2: target.y, t: 0.18 });
      } else {
        run.shots.push({ type: t.type, x: tx, y: ty, target, dmg, speed: t.type === 'fire' ? 5 : 8,
          slow: Math.max(t.type === 'water' ? towerStat(t, 'slow') : 0, B.slow), splash: Math.max(TOWERS[t.type].splash ? towerStat(t, 'splash') : 0, B.splash) });
      }
    }
    for (const s of run.shots) {
      const dx = s.target.x - s.x, dy = s.target.y - s.y, d = Math.hypot(dx, dy);
      const step = s.speed * dt;
      if (d <= step || s.target.done) {
        s.hit = true;
        if (s.splash) {
          for (const e of run.enemies) if (Math.hypot(e.x - s.target.x, e.y - s.target.y) <= s.splash) e.hp -= s.dmg * (e.wet > 0 && s.type !== 'water' ? 1.3 : 1);
          run.fx.push({ kind: 'boom', x: s.target.x, y: s.target.y, r: s.splash, t: 0.3 });
        } else if (!s.target.done) {
          s.target.hp -= s.dmg * (s.target.wet > 0 && s.type !== 'water' ? 1.3 : 1);
          // vatten bromsar (och blöter ner) alla vättar runt träffen
          if (s.slow) for (const e of run.enemies) if (Math.hypot(e.x - s.target.x, e.y - s.target.y) <= 0.7) { e.slow = Math.max(e.slowT > 0 ? e.slow : 0, s.slow); e.slowT = 2.5; if (s.type === 'water') e.wet = 3; }
        }
      } else { s.x += (dx / d) * step; s.y += (dy / d) * step; }
    }
    run.shots = run.shots.filter((s) => !s.hit);
    for (const f of run.fx) f.t -= dt;
    run.fx = run.fx.filter((f) => f.t > 0);
    for (const e of run.enemies) if (e.hp <= 0 && !e.done) { e.done = true; run.kills++; progress.points += KILL_REWARD; }
    run.enemies = run.enemies.filter((e) => !e.done);
    if (td.lives <= 0) { td.lives = 0; endWave(false); return; }
    if (!run.queue.length && !run.enemies.length) endWave(true);
  }

  // ---------------- zoom ----------------
  // utzoomad: kartan fyller hela ytan (ingen tom yta under)
  const minZoom = () => Math.min(1, Math.max((scroller.clientWidth || 360) / (W + MARGIN), (scroller.clientHeight || 600) / (H + MARGIN)));
  const maxZoom = 2;
  function setZoom(z, fx = scroller.clientWidth / 2, fy = scroller.clientHeight / 2) {
    z = Math.max(minZoom(), Math.min(maxZoom, z));
    // behåll punkten under fingrarna/mitten på samma ställe
    const cx = (scroller.scrollLeft + fx) / zoom, cy = (scroller.scrollTop + fy) / zoom;
    zoom = z;
    draw();
    scroller.scrollLeft = cx * zoom - fx;
    scroller.scrollTop = cy * zoom - fy;
  }

  // ---------------- rita ----------------
  function draw() {
    if (!baseCanvas) paintBase();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const TW = (W + MARGIN) * zoom, TH = (H + MARGIN) * zoom;
    const pw = Math.round(TW * dpr), ph = Math.round(TH * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw; canvas.height = ph;
      canvas.style.width = `${TW}px`; canvas.style.height = `${TH}px`;
    }
    const g = canvas.getContext('2d');
    g.setTransform(dpr * zoom, 0, 0, dpr * zoom, 0, 0);
    g.fillStyle = ST().frame; g.fillRect(0, 0, W + MARGIN, H + MARGIN);
    scroller.style.background = ST().frame;
    g.drawImage(baseCanvas, MARGIN, MARGIN, W, H);
    g.save();
    g.translate(MARGIN, MARGIN);
    // vägar som byggts i skejtvärlden (mindre vägar)
    if (roads.length) {
      const k = CELL / M_PER_CELL;
      g.lineJoin = g.lineCap = 'round';
      for (const [w, col] of [[4.2, '#5b4a36'], [2.4, '#f3ead6']]) {
        g.strokeStyle = col; g.lineWidth = w;
        g.beginPath();
        for (const line of roads) line.forEach((q, i) => (i ? g.lineTo(q.x * k, q.z * k) : g.moveTo(q.x * k, q.z * k)));
        g.stroke();
      }
    }
    g.strokeStyle = ST().grid; g.lineWidth = 1 / zoom;
    for (let c = 0; c <= COLS; c++) { g.beginPath(); g.moveTo(c * CELL, 0); g.lineTo(c * CELL, H); g.stroke(); }
    for (let r = 0; r <= ROWS; r++) { g.beginPath(); g.moveTo(0, r * CELL); g.lineTo(W, r * CELL); g.stroke(); }
    const X = (v) => v * CELL;
    g.font = '34px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('🏰', X(PATH.home.c + 0.5), X(PATH.home.r + 0.5));
    g.font = '24px system-ui, sans-serif';
    g.fillText('🌫️', X(PATH.pts[0].x), X(PATH.pts[0].y));
    if (sel && towerAt(sel.key) && towerAt(sel.key).built) {
      const t = towerAt(sel.key);
      g.fillStyle = 'rgba(255,255,255,.18)'; g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = 2;
      const tp = towerXY(sel.key);
      if (!TOWERS[t.type].tele) { g.beginPath(); g.arc(X(tp.x), X(tp.y), X(towerStat(t, 'range') * boosts(sel.key).range), 0, Math.PI * 2); g.fill(); g.stroke(); }
    }
    // streckad linje från mig till vald byggplats
    if (sel && towerAt(sel.key) && !towerAt(sel.key).built) {
      g.setLineDash([6, 6]); g.strokeStyle = '#ff8a1f'; g.lineWidth = 3;
      const tp = towerXY(sel.key);
      g.beginPath(); g.moveTo(X(td.px), X(td.py)); g.lineTo(X(tp.x), X(tp.y)); g.stroke(); g.setLineDash([]);
    }
    // kablar mellan torn
    g.lineCap = 'round';
    for (const [a, b] of td.links) {
      const pa = towerXY(a), pb = towerXY(b);
      const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2 + Math.hypot(pb.x - pa.x, pb.y - pa.y) * 0.12; // hänger lite
      for (const [w, col] of [[4, '#1d2433'], [2, '#f2b632']]) {
        g.strokeStyle = col; g.lineWidth = w;
        g.beginPath(); g.moveTo(X(pa.x), X(pa.y)); g.quadraticCurveTo(X(mx), X(my), X(pb.x), X(pb.y)); g.stroke();
      }
    }
    if (linkFrom) {
      const pa = towerXY(linkFrom);
      g.setLineDash([4, 5]); g.strokeStyle = '#f2b632'; g.lineWidth = 2;
      g.beginPath(); g.arc(X(pa.x), X(pa.y), X(CABLE_MAX), 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
    }
    for (const [key, t] of Object.entries(td.towers)) {
      const tp = towerXY(key), x = X(tp.x), y = X(tp.y), T = TOWERS[t.type];
      if (!T) continue;
      if (td.manual === key) { g.strokeStyle = '#5ad19a'; g.lineWidth = 3; g.beginPath(); g.arc(x, y, 15, 0, Math.PI * 2); g.stroke(); }
      g.globalAlpha = t.built ? 1 : 0.55;
      g.fillStyle = T.color; g.strokeStyle = '#2a2018'; g.lineWidth = 2;
      g.beginPath(); g.arc(x, y, 11, 0, Math.PI * 2); g.fill(); g.stroke();
      g.fillStyle = '#fff8e8'; g.beginPath(); g.arc(x, y, 8, 0, Math.PI * 2); g.fill();
      g.font = '11px system-ui, sans-serif'; g.fillText(T.icon, x, y + 1);
      g.globalAlpha = 1;
      if (!t.built) { g.font = '10px system-ui, sans-serif'; g.fillText('🚧', x + 8, y - 8); continue; }
      for (let i = 0; i < t.lvl; i++) { g.fillStyle = '#ffd23f'; g.strokeStyle = '#2a2018'; g.lineWidth = 1; g.beginPath(); g.arc(x - 5 + i * 5, y + 12, 2.2, 0, Math.PI * 2); g.fill(); g.stroke(); }
    }
    if (run) {
      for (const e of run.enemies) {
        const E = ENEMIES[e.type], x = X(e.x), y = X(e.y), rad = X(E.r);
        g.fillStyle = e.slowT > 0 ? '#bfe3ff' : E.color; g.strokeStyle = '#3b4456'; g.lineWidth = 2;
        g.beginPath(); g.arc(x, y, rad, Math.PI, 0); g.lineTo(x + rad, y + rad * 0.7);
        for (let k = 3; k >= 0; k--) g.quadraticCurveTo(x - rad + (k + 0.5) * rad * 0.5, y + rad * 1.1, x - rad + k * rad * 0.5, y + rad * 0.7);
        g.closePath(); g.fill(); g.stroke();
        g.fillStyle = '#1d2433';
        g.beginPath(); g.arc(x - rad * 0.35, y - rad * 0.1, rad * 0.15, 0, Math.PI * 2); g.arc(x + rad * 0.35, y - rad * 0.1, rad * 0.15, 0, Math.PI * 2); g.fill();
        if (e.hp < e.max) {
          g.fillStyle = '#3b1d1d'; g.fillRect(x - rad, y - rad - 8, rad * 2, 4);
          g.fillStyle = '#5ad19a'; g.fillRect(x - rad, y - rad - 8, rad * 2 * Math.max(0, e.hp / e.max), 4);
        }
      }
      for (const s of run.shots) {
        g.fillStyle = s.type === 'water' ? '#3f8fd8' : s.type === 'fire' ? '#ff8a1f' : '#6b5a48';
        g.beginPath(); g.arc(X(s.x), X(s.y), s.type === 'fire' ? 5 : 4, 0, Math.PI * 2); g.fill();
      }
      for (const f of run.fx) {
        if (f.kind === 'beam') {
          g.strokeStyle = `rgba(255, 230, 120, ${f.t / 0.18})`; g.lineWidth = 5;
          g.beginPath(); g.moveTo(X(f.x1), X(f.y1)); g.lineTo(X(f.x2), X(f.y2)); g.stroke();
        } else {
          g.fillStyle = `rgba(255, 150, 60, ${f.t / 0.3 * 0.6})`;
          g.beginPath(); g.arc(X(f.x), X(f.y), X(f.r) * (1.2 - f.t), 0, Math.PI * 2); g.fill();
        }
      }
    }
    // min position: en plupp med skateboard
    {
      // står man på ett torn hamnar pluppen i hörnet så att tornet syns
      const onTower = Object.keys(td.towers).some((k) => distTo(k) < 0.3);
      const x = X(td.px) + (onTower ? 16 : 0), y = X(td.py) - (onTower ? 16 : 0), pulse = 1 + 0.15 * Math.sin(performance.now() / 250);
      g.fillStyle = 'rgba(255, 138, 31, 0.25)';
      g.beginPath(); g.arc(x, y, 22 * pulse, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#ff8a1f'; g.strokeStyle = '#ffffff'; g.lineWidth = 3;
      g.beginPath(); g.arc(x, y, 14, 0, Math.PI * 2); g.fill(); g.stroke();
      g.font = '15px system-ui, sans-serif'; g.fillText('🛹', x, y + 1);
    }
    if (sel) {
      g.strokeStyle = 'rgba(255,138,31,.55)'; g.lineWidth = 2;
      g.strokeRect(sel.c * CELL + 1, sel.r * CELL + 1, CELL - 2, CELL - 2);
      g.strokeStyle = '#ff8a1f'; g.lineWidth = 2.5;
      const o = QOFF[sel.q];
      g.strokeRect((sel.c + o[0] - 0.25) * CELL + 1.5, (sel.r + o[1] - 0.25) * CELL + 1.5, CELL / 2 - 3, CELL / 2 - 3);
    }
    // sikte för det styrda tornet
    if (td.manual && aim && run) {
      g.strokeStyle = '#5ad19a'; g.lineWidth = 2.5;
      g.beginPath(); g.arc(X(aim.x), X(aim.y), 12, 0, Math.PI * 2); g.moveTo(X(aim.x) - 18, X(aim.y)); g.lineTo(X(aim.x) + 18, X(aim.y)); g.moveTo(X(aim.x), X(aim.y) - 18); g.lineTo(X(aim.x), X(aim.y) + 18); g.stroke();
    }
    // garage
    for (const gar of GARAGES) {
      const p = garageXY(gar);
      g.fillStyle = '#fff8e8'; g.strokeStyle = '#2a2018'; g.lineWidth = 1.5;
      g.beginPath(); g.arc(X(p.x), X(p.y), 9, 0, Math.PI * 2); g.fill(); g.stroke();
      g.font = '11px system-ui, sans-serif'; g.fillText('🔧', X(p.x), X(p.y) + 1);
    }
    // städernas namn
    g.font = '600 10px system-ui, sans-serif'; g.fillStyle = mapStyle === 'blueprint' ? '#ffffff' : '#3b2a18';
    for (const t of TOWNS) g.fillText(t.name, X(t.c + 0.5), X(t.r + 0.95));
    g.restore();
    g.fillStyle = ST().text; g.font = '600 13px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let c = 0; c < COLS; c++) g.fillText(LETTERS[c], MARGIN + (c + 0.5) * CELL, MARGIN / 2);
    for (let r = 0; r < ROWS; r++) g.fillText(String(r + 1), MARGIN / 2, MARGIN + (r + 0.5) * CELL);
  }

  function loop(now) {
    if (!visible) { raf = 0; return; }
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (run) { for (let i = 0; i < speed; i++) update(dt); renderBar(true); }
    draw();
    raf = requestAnimationFrame(loop);
  }

  // ---------------- list och panel ----------------
  let barCache = '';
  function renderBar(soft) {
    const left = run ? run.queue.length + run.enemies.length : 0;
    const html = `
      <span class="td-chip">Våg <strong>${td.wave}</strong></span>
      <span class="td-chip">❤️ <strong>${td.lives}</strong></span>
      ${run ? `<span class="td-chip">🌫️ ${left} kvar</span>` : ''}
      ${isDev() && !run ? '<button class="btn btn-small btn-ghost td-zoom" data-wave="-1" aria-label="Föregående våg">⏮</button><button class="btn btn-small btn-ghost td-zoom" data-wave="1" aria-label="Nästa våg">⏭</button>' : ''}
      <span class="td-spacer"></span>
      <button class="btn btn-small btn-ghost td-zoom" data-zoom="-1" aria-label="Zooma ut">−</button>
      <button class="btn btn-small btn-ghost td-zoom" data-zoom="1" aria-label="Zooma in">+</button>
      ${run ? `<button class="btn btn-small btn-ghost" data-speed>×${speed}</button>` : `<button class="btn btn-small" data-start>Starta våg ${td.wave}</button>`}`;
    if (soft) onChange && onChange();
    if (soft && html === barCache) return;
    barCache = html;
    bar.innerHTML = html;
    bar.querySelector('[data-start]')?.addEventListener('click', () => startWave(false));
    bar.querySelector('[data-speed]')?.addEventListener('click', () => { speed = speed === 1 ? 2 : speed === 2 ? 3 : 1; renderBar(); });
    bar.querySelectorAll('[data-wave]').forEach((b) => b.addEventListener('click', () => {
      td.wave = Math.max(1, td.wave + Number(b.dataset.wave)); td.lives = LIVES; saveProgress(progress); renderBar();
    }));
    bar.querySelectorAll('[data-zoom]').forEach((b) => b.addEventListener('click', () => setZoom(zoom * (b.dataset.zoom > 0 ? 1.35 : 1 / 1.35))));
    onChange && onChange();
  }

  function closePanel() { sel = null; message = null; linkFrom = null; renderPanel(); }
  function renderPanel() {
    if (td.manual && (!td.towers[td.manual] || !atTower(td.manual))) { td.manual = null; aim = null; } // har flyttat iväg
    let html = '';
    if (message) {
      html += `<div class="td-msg ${message.won ? 'won' : 'lost'}"><p>${message.text}</p>
        ${message.noSkate ? '' : '<button class="btn" data-skate>🛹 Åk skateboard för fler poäng</button>'}</div>`;
    }
    if (!sel) {
      // inget valt: ingen ruta nederst, så att kartan får hela skärmen
    } else {
      const key = sel.key, cell = cellName(sel.c, sel.r), t = terrainOf(sel.c, sel.r), tw = towerAt(key);
      const T_ = (x) => TOWERS[x.type];
      const where = `Ruta ${cell}, ${QNAME[sel.q]}`;
      const garageHere = () => GARAGES.find((gg) => { const gp = garageXY(gg); return Math.floor(gp.x) === sel.c && Math.floor(gp.y) === sel.r && (gp.x - sel.c < 0.5 ? 0 : 1) + (gp.y - sel.r < 0.5 ? 0 : 2) === sel.q && !tw; });
      const head = (icon, title, sub) => `<div class="spanel-head"><span class="spanel-icon">${icon}</span><div><strong>${title}</strong><div class="spanel-lvl">${sub}</div></div></div>`;
      if (tw && !tw.built) {
        const T = TOWERS[tw.type], m = metersTo(key);
        html += head('🚧', `${T.name} · byggplats`, where);
        html += `<p>Åk dit för att bygga tornet – det är <strong>${fmtDist(m)}</strong> fågelvägen. Följ kompassen och välj rätt vägar${T.sea ? ' (i vattnet behövs amfibiebåten)' : ''}. Hinner du inte fram kommer en våg medan du är på väg, men nästa gång fortsätter du från där du kom.</p>`;
        html += `<div class="td-actions"><button class="btn" data-go ${run ? 'disabled' : ''}>🛹 Åk dit · ${fmtDist(m)}</button>
          <button class="btn btn-ghost" data-cancel>Ångra · +${T.cost[0]} p</button></div>`;
      } else if (tw && T_(tw).tele) {
        // teleportör
        const here = Object.keys(td.towers).find((k) => k !== key && td.towers[k].built && TOWERS[td.towers[k].type].tele && atTower(k));
        html += head('🌀', 'Teleportör', where) + `<p>${TOWERS.tele.desc}</p>`;
        if (atTower(key)) html += '<p class="spanel-note">Du står här. Tryck på en annan teleportör för att åka dit.</p>';
        else if (here) html += `<button class="btn" data-teleport>🌀 Teleportera hit</button>`;
        else html += '<p class="spanel-note">Åk till en teleportör först, så kan du teleportera dig hit.</p>';
        html += `<div class="td-actions"><button class="btn btn-ghost" data-sell>Sälj · +${Math.floor(TOWERS.tele.cost[0] / 2)} p</button></div>`;
      } else if (tw) {
        const T = TOWERS[tw.type], B = boosts(key);
        html += head(T.icon, `${T.name} · nivå ${tw.lvl}${td.manual === key ? ' · 🎮 styrs av dig' : ''}`, where);
        html += `<p>${T.desc}</p><p>Skada ${+(towerStat(tw, 'dmg') * B.dmg).toFixed(1)} · räckvidd ${+(towerStat(tw, 'range') * B.range).toFixed(1)} · ${+(towerStat(tw, 'rate') * B.rate).toFixed(2)} skott/s</p>`;
        // kablar
        const links = linksOf(key);
        if (links.length) {
          const help = [];
          if (B.rate > 1) help.push('snabbare');
          if (B.range > 1) help.push('längre räckvidd');
          if (B.slow) help.push('bromsar');
          if (B.splash) help.push('träffar fler');
          if (B.dmg > 1 && td.manual !== key) help.push('mer skada');
          html += `<p>🔌 Kopplad till: ${links.map((o) => `${TOWERS[td.towers[o].type].icon} <button class="link-x" data-unlink="${o}" aria-label="Ta bort kabel">✕</button>`).join(' ')}${help.length ? ` – ${help.join(', ')}` : ''}</p>`;
        }
        const spent = T.cost.slice(0, tw.lvl).reduce((a, b) => a + b, 0);
        html += '<div class="td-actions">';
        if (tw.lvl < 3) html += `<button class="btn" data-up ${progress.points >= T.cost[tw.lvl] ? '' : 'disabled'}>Uppgradera · ${T.cost[tw.lvl]} p</button>`;
        else html += '<p class="spanel-note">Max nivå ✓</p>';
        html += `<button class="btn btn-ghost" data-sell>Sälj · +${Math.floor(spent / 2)} p</button></div>`;
        html += '<div class="td-actions">';
        html += linkFrom === key ? '<button class="btn btn-ghost" data-linkcancel>Avbryt kabeln</button>'
          : `<button class="btn btn-ghost" data-link ${progress.points >= CABLE_COST ? '' : 'disabled'}>🔌 Dra kabel · ${CABLE_COST} p</button>`;
        if (td.manual === key) html += '<button class="btn btn-ghost" data-manualoff>Släpp kontrollen</button>';
        else if (atTower(key)) html += '<button class="btn" data-manual>🎮 Ta kontroll</button>';
        else html += '<button class="btn btn-ghost" disabled>🎮 Åk hit för kontroll</button>';
        html += '</div>';
        if (linkFrom === key) html += `<p class="spanel-note">Tryck på ett annat byggt torn inom ${CABLE_MAX} rutor.</p>`;
        if (td.manual === key) html += '<p class="spanel-note">Under vågen: tryck på kartan där tornet ska sikta. Tornet är 1,5 × så kraftfullt.</p>';
      } else if (garageHere()) {
        const gar = garageHere(), gp = garageXY(gar), G = progress.garage || { at: {}, sel: 'skate' };
        const parked = Object.entries(G.at || {}).filter(([, gid]) => gid === gar.id).map(([id]) => ({ moto: '🏍️ Krossmotorcykel', boat: '🚤 Amfibiebåt' })[id]);
        const dist = Math.hypot(gp.x - td.px, gp.y - td.py) * M_PER_CELL;
        html += head('🔧', `Garaget i ${gar.name}`, `Ruta ${cell}`) + `<p>Här kan du byta fordon. ${parked.length ? `Här står: ${parked.join(', ')}.` : 'Inga fordon står här just nu.'}</p>`;
        html += dist < 450 ? '<p class="spanel-note">Du är här – byt fordon i Garaget (huvudmenyn).</p>'
          : `<button class="btn" data-gogarage="${gar.id}">Åk dit · ${fmtDist(dist)}</button>`;
      } else if (cell === homeKey()) {
        html += head('🏰', 'Hemmet', `Ruta ${cell}`) + `<p>Hit vill dimvättarna. Hemmet har ${td.lives} av ${LIVES} hjärtan.</p>`;
      } else if (PATH.set.has(cell)) {
        const wet = isWater(sel.c, sel.r);
        html += head(wet ? '🌊' : '🥾', wet ? 'Sjövägen' : 'Stigen', `Ruta ${cell}`) + `<p>Här ${wet ? 'simmar' : 'går'} dimvättarna. Bygg tornen bredvid.</p>`;
      } else if (!buildable(sel.c, sel.r)) {
        html += head('🏔️', TERRAIN[t].name, `Ruta ${cell}`) + '<p>Här går det inte att bygga.</p>';
      } else {
        const wet = isWater(sel.c, sel.r), town = TOWNS.find((tt) => tt.c === sel.c && tt.r === sel.r);
        html += head(wet ? '🌊' : '🗺️', where, `${town ? `${town.name} · ` : ''}${TERRAIN[t].name} · ${fmtDist(metersTo(key))} härifrån`)
          + `<p>${wet ? 'I vattnet kan du bygga sjötorn.' : 'Fyra torn får plats i varje ruta – tryck på en annan del av rutan för en annan plats.'}</p>`
          + '<div class="shop">' + Object.entries(TOWERS).filter(([, T]) => !!T.sea === wet && (!T.tele || hasTele())).map(([id, T]) =>
          `<button class="shop-item" data-buy="${id}" ${progress.points >= T.cost[0] ? '' : 'disabled'}>
            <span>${T.icon}</span><strong>${T.name}</strong><small>${T.cost[0]} p</small></button>`).join('') + '</div>';
      }
    }
    if (sel && isDev()) html += `<div class="spanel-dev"><span>Utvecklare</span><button class="btn btn-ghost" data-devmove>📍 Flytta hit</button></div>`;
    if (html) html = `<button class="spanel-close" data-close aria-label="Stäng">✕</button>` + html;
    panel.innerHTML = html;
    panel.hidden = !html;
    panel.querySelector('[data-close]')?.addEventListener('click', closePanel);
    panel.querySelector('[data-devmove]')?.addEventListener('click', () => {
      const o = QOFF[sel.q];
      td.px = sel.c + o[0]; td.py = sel.r + o[1];
      saveProgress(progress);
      message = { won: true, text: `Gubben står nu i ruta ${cellName(sel.c, sel.r)}.`, noSkate: true };
      renderPanel();
    });
    const commit = () => { saveProgress(progress); onChange && onChange(); renderPanel(); };
    panel.querySelector('[data-skate]')?.addEventListener('click', () => onSkate && onSkate());
    panel.querySelector('[data-link]')?.addEventListener('click', () => { linkFrom = sel.key; renderPanel(); });
    panel.querySelector('[data-linkcancel]')?.addEventListener('click', () => { linkFrom = null; renderPanel(); });
    panel.querySelectorAll('[data-unlink]').forEach((b) => b.addEventListener('click', () => {
      const o = b.dataset.unlink;
      td.links = td.links.filter(([a, c]) => !((a === sel.key && c === o) || (a === o && c === sel.key)));
      commit();
    }));
    panel.querySelector('[data-manual]')?.addEventListener('click', () => { td.manual = sel.key; aim = null; commit(); });
    panel.querySelector('[data-manualoff]')?.addEventListener('click', () => { td.manual = null; aim = null; commit(); });
    panel.querySelector('[data-teleport]')?.addEventListener('click', () => {
      const tp = towerXY(sel.key);
      td.px = tp.x; td.py = tp.y;
      message = { won: true, text: '🌀 Du teleporterades!', noSkate: true };
      commit();
    });
    panel.querySelector('[data-gogarage]')?.addEventListener('click', (ev) => {
      const gar = GARAGES.find((gg) => gg.id === ev.currentTarget.dataset.gogarage), gp = garageXY(gar);
      onJourney && onJourney({ kind: 'garage', key: null, name: gar.name, x: gp.x * M_PER_CELL, z: gp.y * M_PER_CELL });
    });
    panel.querySelectorAll('[data-buy]').forEach((b) => b.addEventListener('click', () => {
      const T = TOWERS[b.dataset.buy];
      if (progress.points < T.cost[0]) return;
      progress.points -= T.cost[0];
      // står man redan där byggs det direkt, annars blir det en byggplats
      td.towers[sel.key] = { type: b.dataset.buy, lvl: 1, built: distTo(sel.key) < 0.2 || !Object.keys(td.towers).length } // första tornet byggs direkt;
      commit();
    }));
    panel.querySelector('[data-go]')?.addEventListener('click', () => {
      td.journey = sel.key;
      saveProgress(progress);
      const tp = towerXY(sel.key);
      onJourney && onJourney({ key: sel.key, name: TOWERS[towerAt(sel.key).type].name, sea: !!TOWERS[towerAt(sel.key).type].sea, x: tp.x * M_PER_CELL, z: tp.y * M_PER_CELL });
    });
    panel.querySelector('[data-cancel]')?.addEventListener('click', () => {
      progress.points += TOWERS[towerAt(sel.key).type].cost[0];
      delete td.towers[sel.key];
      td.links = td.links.filter(([a, b]) => a !== sel.key && b !== sel.key);
      if (td.manual === sel.key) td.manual = null;
      commit();
    });
    panel.querySelector('[data-up]')?.addEventListener('click', () => {
      const tw = towerAt(sel.key), T = TOWERS[tw.type];
      if (tw.lvl >= 3 || progress.points < T.cost[tw.lvl]) return;
      progress.points -= T.cost[tw.lvl];
      tw.lvl++;
      commit();
    });
    panel.querySelector('[data-sell]')?.addEventListener('click', () => {
      const tw = towerAt(sel.key), T = TOWERS[tw.type];
      progress.points += Math.floor(T.cost.slice(0, tw.lvl).reduce((a, b) => a + b, 0) / 2);
      delete td.towers[sel.key];
      td.links = td.links.filter(([a, b]) => a !== sel.key && b !== sel.key);
      if (td.manual === sel.key) td.manual = null;
      commit();
    });
    if (!visible || !run) draw();
  }

  // ---------------- touch: dra för att flytta, nyp för att zooma, tryck för att välja ----------------
  const pointers = new Map();
  let pinch = null, tap = null;
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', (ev) => {
    canvas.setPointerCapture(ev.pointerId);
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pointers.size === 1) tap = { x: ev.clientX, y: ev.clientY, sl: scroller.scrollLeft, st: scroller.scrollTop, moved: false };
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const rect = scroller.getBoundingClientRect();
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: zoom, fx: (a.x + b.x) / 2 - rect.left, fy: (a.y + b.y) / 2 - rect.top };
      tap = null;
    }
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (!pointers.has(ev.pointerId)) return;
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      setZoom(pinch.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, pinch.fx, pinch.fy);
    } else if (tap) {
      const dx = ev.clientX - tap.x, dy = ev.clientY - tap.y;
      if (Math.hypot(dx, dy) > 8) tap.moved = true;
      scroller.scrollLeft = tap.sl - dx; scroller.scrollTop = tap.st - dy;
    }
  });
  const up = (ev) => {
    if (!pointers.has(ev.pointerId)) return;
    pointers.delete(ev.pointerId);
    if (pinch && pointers.size < 2) { pinch = null; return; }
    if (tap && !tap.moved && pointers.size === 0) {
      const rect = canvas.getBoundingClientRect();
      const fx = ((ev.clientX - rect.left) / zoom - MARGIN) / CELL, fy = ((ev.clientY - rect.top) / zoom - MARGIN) / CELL;
      const c = Math.floor(fx), r = Math.floor(fy);
      if (inside(c, r)) {
        const q = (fx - c < 0.5 ? 0 : 1) + (fy - r < 0.5 ? 0 : 2);
        const key = `${cellName(c, r)}:${q}`;
        // dra kabel: tryck på det andra tornet
        if (linkFrom) {
          const o = td.towers[key];
          const dist = o ? Math.hypot(towerXY(key).x - towerXY(linkFrom).x, towerXY(key).y - towerXY(linkFrom).y) : 0;
          if (o && o.built && key !== linkFrom && !TOWERS[o.type].tele && dist <= CABLE_MAX && progress.points >= CABLE_COST
            && !td.links.some(([a, b]) => (a === key && b === linkFrom) || (a === linkFrom && b === key))) {
            progress.points -= CABLE_COST;
            td.links.push([linkFrom, key]);
            message = { won: true, text: `🔌 Kabel dragen: ${TOWERS[td.towers[linkFrom].type].name} ↔ ${TOWERS[o.type].name}.`, noSkate: true };
            saveProgress(progress); onChange && onChange();
          } else message = { won: false, text: o && dist > CABLE_MAX ? `För långt – högst ${CABLE_MAX} rutor.` : 'Tryck på ett annat byggt torn.', noSkate: true };
          linkFrom = null;
          sel = { c, r, q, key }; renderPanel();
          tap = null;
          return;
        }
        // styrt torn under en våg: trycket blir siktet (om det inte är på ett torn)
        if (td.manual && run && !td.towers[key]) { aim = { x: fx, y: fy }; tap = null; return; }
        sel = { c, r, q, key }; message = null; renderPanel();
      }
    }
    tap = null;
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', (ev) => { pointers.delete(ev.pointerId); pinch = null; tap = null; });
  canvas.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const rect = scroller.getBoundingClientRect();
    setZoom(zoom * (ev.deltaY < 0 ? 1.12 : 1 / 1.12), ev.clientX - rect.left, ev.clientY - rect.top);
  }, { passive: false });

  return {
    show() {
      visible = true;
      roads = roadPolylines(loadRoadStore()).map((l) => l.filter((_, i) => i % 3 === 0 || i === l.length - 1));
      if (!zoom) {
        // börja utzoomad så att man ser hela ön, centrerad på min position
        zoom = minZoom();
        draw();
        scroller.scrollLeft = td.px * CELL * zoom - scroller.clientWidth / 2;
        scroller.scrollTop = td.py * CELL * zoom - scroller.clientHeight / 2;
      }
      renderBar(); renderPanel();
      if (td.pendingWave) { td.pendingWave = false; saveProgress(progress); startWave(true); }
      last = performance.now();
      if (!raf) raf = requestAnimationFrame(loop);
    },
    hide() {
      visible = false;
      if (run) { run = null; message = { won: false, text: 'Vågen avbröts. Starta den igen när du är redo.' }; td.lives = Math.max(td.lives, 1); saveProgress(progress); }
    },
    // efter en skejtrunda: var man hamnade (i rutor) och om man kom fram till byggplatsen
    runResult({ px, py, arrived }) {
      td.px = Math.max(0.2, Math.min(COLS - 0.2, px));
      td.py = Math.max(0.2, Math.min(ROWS - 0.2, py));
      const key = td.journey;
      td.journey = null;
      const tw = key && towerAt(key);
      let res = null;
      if (tw) {
        const tp = towerXY(key);
        sel = { c: tp.c, r: tp.r, q: tp.q, key };
        if (arrived) {
          tw.built = true;
          td.px = tp.x; td.py = tp.y;
          message = { won: true, text: `Framme! ${TOWERS[tw.type].name} är byggt i ruta ${tp.cell}.`, noSkate: true };
        } else td.pendingWave = true; // en våg kommer medan man är på väg
        res = { success: arrived, left: metersTo(key) };
      }
      saveProgress(progress);
      return res;
    },
    // stäng rutan nederst (✕ eller bakåtknappen); true om den var öppen
    closePanel() { const open = !panel.hidden; if (open) closePanel(); return open; },
    // visa ett meddelande på kartan (t.ex. efter en strid)
    notify(text, won = true) { message = { won, text }; sel = null; },
    // strid i skejtvyn: vågen körs i bakgrunden och vättarna stannar där jag står
    fight: {
      begin(pathD, onArrive) { intercept = { d: pathD, onArrive }; if (!run) startWave(false); },
      step(dt) { update(dt); },
      end() {
        intercept = null;
        if (run) for (const e of run.enemies) e.hold = false;
      },
      // spela klart vågen direkt (utan att visa kartan)
      finish() { let n = 0; while (run && n < 60000) { update(1 / 30); n++; } saveProgress(progress); },
      get run() { return run; },
      get message() { return message; },
      lives: () => td.lives,
      wave: () => td.wave,
      ENEMIES,
    },
    _debug: { startWave, update: (dt) => update(dt), get run() { return run; }, td, PATH },
  };
}
