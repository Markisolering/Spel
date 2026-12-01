// Världskartan som tower defence.
// Dimvättar kliver i land från havet och vandrar längs stigen mot Hemmet.
// Köp torn för poängen från skejtrundorna och placera dem i rutorna längs stigen.
// Kartan ser alltid likadan ut (fast frö).
import { rng } from './textures.js';
import { saveProgress } from './skills.js';

export const COLS = 14, ROWS = 20, CELL = 54, MARGIN = 26;
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const cellName = (c, r) => `${LETTERS[c]}${r + 1}`;
const parseCell = (k) => ({ c: LETTERS.indexOf(k[0]), r: Number(k.slice(1)) - 1 });

// ---------------- Torn och fiender ----------------
// Varje lista har ett värde per nivå (1, 2, 3). cost[0] = köp, cost[1..] = uppgraderingar.
export const TOWERS = {
  sling: { name: 'Slangbella', icon: '🎯', color: '#c97a3a', desc: 'Billig och pålitlig. Skjuter sten på en fiende i taget.',
    cost: [50, 60, 120], range: [2.2, 2.5, 2.8], dmg: [4, 6.5, 10], rate: [1.2, 1.35, 1.5] },
  water: { name: 'Vattenkanon', icon: '💧', color: '#3f8fd8', desc: 'Sprutar vatten som bromsar fienderna.',
    cost: [90, 90, 160], range: [2.0, 2.3, 2.6], dmg: [1, 1.6, 2.5], rate: [2, 2.3, 2.6], slow: [0.4, 0.5, 0.6] },
  light: { name: 'Fyrtorn', icon: '🔦', color: '#e9c23a', desc: 'Lång räckvidd och kraftig ljusstråle, men laddar långsamt.',
    cost: [160, 150, 260], range: [4.5, 5.0, 5.6], dmg: [18, 30, 48], rate: [0.4, 0.45, 0.5] },
  fire: { name: 'Fyrverkeri', icon: '🎆', color: '#d9533a', desc: 'Raketer som exploderar och träffar flera fiender.',
    cost: [200, 180, 300], range: [2.6, 2.8, 3.1], dmg: [7, 11, 17], rate: [0.6, 0.65, 0.75], splash: [0.9, 1.0, 1.2] },
};
const ENEMIES = {
  fog: { name: 'Dimvätte', hp: 12, speed: 1.1, lives: 1, r: 0.22, color: '#dfe6f0' },
  fast: { name: 'Vindvätte', hp: 7, speed: 1.9, lives: 1, r: 0.17, color: '#f4f8ff' },
  heavy: { name: 'Stormvätte', hp: 45, speed: 0.7, lives: 2, r: 0.3, color: '#9aa6bd' },
  boss: { name: 'Ovädret', hp: 220, speed: 0.55, lives: 5, r: 0.42, color: '#5d6a85' },
};
const LIVES = 20;
const KILL_REWARD = 1;
const waveReward = (w) => 10 + 5 * w;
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

// ---------------- Terräng ----------------
const TERRAIN = {
  deep: { name: 'Djuphav', color: '#5f9fd0', water: true },
  sea: { name: 'Hav', color: '#86bde0', water: true },
  beach: { name: 'Strand', color: '#ecd9a0' },
  grass: { name: 'Äng', color: '#a9c96a' },
  forest: { name: 'Skog', color: '#6f9f4a' },
  hills: { name: 'Kullar', color: '#9fae62' },
  mountain: { name: 'Berg', color: '#b5a68a' },
  peak: { name: 'Bergstopp', color: '#e9e4dc' },
};
function makeNoise(seed) {
  const r = rng(seed), N = 64, g = new Float32Array(N * N);
  for (let i = 0; i < g.length; i++) g[i] = r();
  const at = (x, y) => g[((y % N + N) % N) * N + ((x % N + N) % N)];
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = at(xi, yi) + (at(xi + 1, yi) - at(xi, yi)) * sx;
    const b = at(xi, yi + 1) + (at(xi + 1, yi + 1) - at(xi, yi + 1)) * sx;
    return a + (b - a) * sy;
  };
}
const noise = makeNoise(7171), noise2 = makeNoise(9393);
const W = COLS * CELL, H = ROWS * CELL;
function height(px, py) {
  const x = px / W, y = py / H;
  let h = 0, amp = 0.55, f = 3;
  for (let o = 0; o < 5; o++) { h += noise(x * f * 1.4 + o * 13, y * f + o * 7) * amp; amp *= 0.5; f *= 2; }
  const d1 = Math.hypot((x - 0.45) * 1.25, (y - 0.56) * 0.95);
  const d2 = Math.hypot((x - 0.8) * 1.6, (y - 0.16) * 1.6);
  const island = Math.max(1 - d1 * 1.9, 0.75 - d2 * 3.2);
  return h * 0.75 + island * 0.6 - 0.25;
}
function terrainAt(h, px, py) {
  if (h < 0.2) return 'deep';
  if (h < 0.32) return 'sea';
  if (h < 0.35) return 'beach';
  if (h > 0.74) return 'peak';
  if (h > 0.62) return 'mountain';
  if (h > 0.52) return 'hills';
  return noise2((px / W) * 9, (py / H) * 13) > 0.55 ? 'forest' : 'grass';
}
const cellTerrain = [];
for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
  const px = (c + 0.5) * CELL, py = (r + 0.5) * CELL;
  cellTerrain.push(terrainAt(height(px, py), px, py));
}
export const terrainOf = (c, r) => cellTerrain[r * COLS + c];
const isWater = (c, r) => !!TERRAIN[terrainOf(c, r)].water;
const inside = (c, r) => c >= 0 && r >= 0 && c < COLS && r < ROWS;

// ---------------- Stigen: från en strand till Hemmet ----------------
const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
// Kartan är alltid densamma, så stigen får fasta vägpunkter (kolumn, rad från 0) som
// får den att slingra sig i sicksack över ön: från norra stranden ner till Hemmet.
const WAYPOINTS = [[5, 4], [2, 5], [2, 7], [7, 7], [7, 9], [2, 9], [2, 11], [9, 11], [9, 13], [2, 13], [3, 15], [8, 15]];
const PATH = (() => {
  const pr = rng(4711);
  const wobble = new Float32Array(COLS * ROWS).map(() => pr());
  const used = new Set();
  const passable = (c, r) => inside(c, r) && !isWater(c, r) && terrainOf(c, r) !== 'peak' && !used.has(r * COLS + c);
  const cost = (c, r) => 1 + wobble[r * COLS + c] * 0.2 + (terrainOf(c, r) === 'mountain' ? 0.5 : 0);
  function leg(a, b) {
    const dist = new Float64Array(COLS * ROWS).fill(Infinity), prev = new Int32Array(COLS * ROWS).fill(-1);
    const ai = a[1] * COLS + a[0], bi = b[1] * COLS + b[0];
    dist[ai] = 0;
    const open = [[0, a[0], a[1]]];
    while (open.length) {
      open.sort((x, y) => x[0] - y[0]);
      const [d, c, r] = open.shift();
      if (r * COLS + c === bi) break;
      if (d > dist[r * COLS + c]) continue;
      for (const [dc, dr] of N4) {
        const nc = c + dc, nr = r + dr;
        if (!passable(nc, nr)) continue;
        const nd = d + cost(nc, nr);
        if (nd < dist[nr * COLS + nc]) { dist[nr * COLS + nc] = nd; prev[nr * COLS + nc] = r * COLS + c; open.push([nd, nc, nr]); }
      }
    }
    if (!isFinite(dist[bi])) return null;
    const out = [];
    for (let i = bi; i !== ai; i = prev[i]) out.push({ c: i % COLS, r: Math.floor(i / COLS) });
    return out.reverse();
  }
  const cells = [{ c: WAYPOINTS[0][0], r: WAYPOINTS[0][1] }];
  used.add(WAYPOINTS[0][1] * COLS + WAYPOINTS[0][0]);
  for (let w = 1; w < WAYPOINTS.length; w++) {
    const last = cells[cells.length - 1];
    used.delete(WAYPOINTS[w][1] * COLS + WAYPOINTS[w][0]);
    const part = leg([last.c, last.r], WAYPOINTS[w]);
    if (!part) continue; // vägpunkten gick inte att nå – hoppa över den
    for (const p of part) { cells.push(p); used.add(p.r * COLS + p.c); }
  }
  const start = cells[0], home = cells[cells.length - 1];
  // börja ute i vattnet
  const sea = N4.map(([dc, dr]) => ({ c: start.c + dc, r: start.r + dr })).find((p) => inside(p.c, p.r) && isWater(p.c, p.r)) || start;
  const pts = [{ x: sea.c + 0.5, y: sea.r + 0.5 }, ...cells.map((p) => ({ x: p.c + 0.5, y: p.r + 0.5 }))];
  const seg = [0];
  for (let i = 1; i < pts.length; i++) seg.push(seg[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  return { pts, seg, len: seg[seg.length - 1], cells, home, set: new Set(cells.map((p) => cellName(p.c, p.r))) };
})();
function pathPos(d, out) {
  let i = 1;
  while (i < PATH.pts.length - 1 && PATH.seg[i] < d) i++;
  const a = PATH.pts[i - 1], b = PATH.pts[i];
  const t = Math.max(0, Math.min(1, (d - PATH.seg[i - 1]) / (PATH.seg[i] - PATH.seg[i - 1] || 1)));
  out.x = a.x + (b.x - a.x) * t; out.y = a.y + (b.y - a.y) * t;
  return out;
}
const homeKey = () => cellName(PATH.home.c, PATH.home.r);
const buildable = (c, r) => !isWater(c, r) && !PATH.set.has(cellName(c, r)) && terrainOf(c, r) !== 'peak';

// ---------------- Rita grundkartan (en gång) ----------------
let baseCanvas = null;
function paintBase() {
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const img = g.createImageData(W, H);
  const hex = (s) => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
  const cols = Object.fromEntries(Object.entries(TERRAIN).map(([k, v]) => [k, hex(v.color)]));
  const hs = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) hs[y * W + x] = height(x, y);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, h = hs[i];
    const t = terrainAt(h, x, y);
    let [R, G, B] = cols[t];
    const dx = hs[Math.min(i + 1, hs.length - 1)] - h, dy = hs[Math.min(i + W, hs.length - 1)] - h;
    const shade = TERRAIN[t].water ? 0 : Math.max(-0.25, Math.min(0.25, -(dx + dy) * 60));
    const n = Math.abs((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1) * 0.04;
    const k = 1 + shade + n;
    const coast = (h >= 0.32) !== (hs[Math.min(i + 1, hs.length - 1)] >= 0.32) || (h >= 0.32) !== (hs[Math.min(i + W, hs.length - 1)] >= 0.32);
    if (coast) { R = 60; G = 55; B = 50; } else { R *= k; G *= k; B *= k; }
    if (TERRAIN[t].water && !coast && (y % 9 === 0) && ((x + Math.floor(y / 9) * 17) % 26 < 7)) { R += 25; G += 25; B += 25; }
    img.data.set([R, G, B, 255], i * 4);
  }
  g.putImageData(img, 0, 0);
  const r = rng(55);
  for (let i = 0; i < 2600; i++) {
    const x = r() * W, y = r() * H, t = terrainAt(height(x, y), x, y);
    if (PATH.set.has(cellName(Math.floor(x / CELL), Math.floor(y / CELL)))) continue;
    if (t === 'forest') {
      g.fillStyle = '#4c7f33'; g.strokeStyle = '#2f4a22'; g.lineWidth = 1;
      g.beginPath(); g.arc(x, y, 3.2, 0, Math.PI * 2); g.fill(); g.stroke();
    } else if ((t === 'mountain' || t === 'peak') && r() < 0.5) {
      g.strokeStyle = '#5a4c3a'; g.lineWidth = 1.4; g.fillStyle = t === 'peak' ? '#ffffff' : '#cbbd9f';
      g.beginPath(); g.moveTo(x - 7, y + 5); g.lineTo(x, y - 7); g.lineTo(x + 7, y + 5); g.closePath(); g.fill(); g.stroke();
    }
  }
  // stigen
  g.lineJoin = g.lineCap = 'round';
  const trace = () => { g.beginPath(); PATH.pts.forEach((p, i) => (i ? g.lineTo(p.x * CELL, p.y * CELL) : g.moveTo(p.x * CELL, p.y * CELL))); };
  trace(); g.strokeStyle = '#6b4f2e'; g.lineWidth = 24; g.stroke();
  trace(); g.strokeStyle = '#d8b67e'; g.lineWidth = 19; g.stroke();
  trace(); g.setLineDash([3, 9]); g.strokeStyle = 'rgba(120,90,50,.5)'; g.lineWidth = 2; g.stroke(); g.setLineDash([]);
  baseCanvas = c;
}

// ---------------- Själva tower defence-spelet ----------------
export const METERS_PER_CELL = 50; // så långt man måste skejta per ruta på kartan

export function createWorldMap({ scroller, panel, bar, progress, onChange, onSkate, onJourney }) {
  // sparat läge
  if (!progress.td) {
    // byt ut gamla exempelsaker mot poäng
    const old = { flag: 20, tree: 40, house: 100, boat: 60 };
    for (const id of Object.values(progress.map || {})) progress.points += old[id] || 0;
    progress.map = {};
    progress.td = { wave: 1, lives: LIVES, towers: {} };
  }
  const td = progress.td;
  // min position (i rutor) – börjar vid Hemmet
  if (td.px === undefined) { td.px = PATH.home.c + 0.5; td.py = PATH.home.r + 0.5; }
  // gamla torn räknas som byggda
  for (const t of Object.values(td.towers)) if (t.built === undefined) t.built = true;
  saveProgress(progress);

  const canvas = document.createElement('canvas');
  canvas.className = 'wmap';
  scroller.innerHTML = '';
  scroller.appendChild(canvas);
  let sel = null, message = null;
  let visible = false, raf = 0, last = 0, speed = 1;
  let zoom = 0; // sätts när kartan visas första gången (utzoomad)
  let run = null; // pågående våg (sparas inte – avbryts man börjar vågen om)

  const towerAt = (key) => td.towers[key];
  const towerStat = (t, k) => TOWERS[t.type][k][t.lvl - 1];
  const distTo = (key) => { const { c, r } = parseCell(key); return Math.hypot(c + 0.5 - td.px, r + 0.5 - td.py); };
  const metersTo = (key) => Math.max(0, Math.round(distTo(key) * METERS_PER_CELL));

  function startWave(auto) {
    if (run) return;
    const mul = Math.pow(1.17, td.wave - 1);
    run = { queue: waveList(td.wave), spawnT: 0, enemies: [], shots: [], fx: [], mul, kills: 0 };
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
      run.enemies.push({ type, d: 0, hp: E.hp * run.mul, max: E.hp * run.mul, slowT: 0, slow: 0, x: 0, y: 0 });
      run.spawnT = type === 'boss' ? 2 : 0.8;
    }
    for (const e of run.enemies) {
      const E = ENEMIES[e.type];
      e.slowT -= dt;
      e.d += E.speed * (e.slowT > 0 ? 1 - e.slow : 1) * dt;
      pathPos(e.d, e);
      if (e.d >= PATH.len) { e.done = true; td.lives -= E.lives; }
    }
    for (const [key, t] of Object.entries(td.towers)) {
      if (!t.built) continue;
      t.cd = (t.cd || 0) - dt;
      if (t.cd > 0) continue;
      const { c, r } = parseCell(key), tx = c + 0.5, ty = r + 0.5;
      const range = towerStat(t, 'range');
      let target = null;
      for (const e of run.enemies) {
        if (e.done || e.hp <= 0) continue;
        if (Math.hypot(e.x - tx, e.y - ty) <= range && (!target || e.d > target.d)) target = e;
      }
      if (!target) continue;
      t.cd = 1 / towerStat(t, 'rate');
      const dmg = towerStat(t, 'dmg');
      if (t.type === 'light') {
        target.hp -= dmg;
        run.fx.push({ kind: 'beam', x1: tx, y1: ty, x2: target.x, y2: target.y, t: 0.18 });
      } else {
        run.shots.push({ type: t.type, x: tx, y: ty, target, dmg, speed: t.type === 'fire' ? 5 : 8,
          slow: t.type === 'water' ? towerStat(t, 'slow') : 0, splash: t.type === 'fire' ? towerStat(t, 'splash') : 0 });
      }
    }
    for (const s of run.shots) {
      const dx = s.target.x - s.x, dy = s.target.y - s.y, d = Math.hypot(dx, dy);
      const step = s.speed * dt;
      if (d <= step || s.target.done) {
        s.hit = true;
        if (s.splash) {
          for (const e of run.enemies) if (Math.hypot(e.x - s.target.x, e.y - s.target.y) <= s.splash) e.hp -= s.dmg;
          run.fx.push({ kind: 'boom', x: s.target.x, y: s.target.y, r: s.splash, t: 0.3 });
        } else if (!s.target.done) {
          s.target.hp -= s.dmg;
          if (s.slow) { s.target.slow = s.slow; s.target.slowT = 1.2; }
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
  const minZoom = () => Math.min(1, (scroller.clientWidth || 360) / (W + MARGIN));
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
    g.fillStyle = '#efe3c4'; g.fillRect(0, 0, W + MARGIN, H + MARGIN);
    g.drawImage(baseCanvas, MARGIN, MARGIN);
    g.save();
    g.translate(MARGIN, MARGIN);
    g.strokeStyle = 'rgba(70, 55, 35, 0.3)'; g.lineWidth = 1 / zoom;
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
      g.beginPath(); g.arc(X(sel.c + 0.5), X(sel.r + 0.5), X(towerStat(t, 'range')), 0, Math.PI * 2); g.fill(); g.stroke();
    }
    // streckad linje från mig till vald byggplats
    if (sel && towerAt(sel.key) && !towerAt(sel.key).built) {
      g.setLineDash([6, 6]); g.strokeStyle = '#ff8a1f'; g.lineWidth = 3;
      g.beginPath(); g.moveTo(X(td.px), X(td.py)); g.lineTo(X(sel.c + 0.5), X(sel.r + 0.5)); g.stroke(); g.setLineDash([]);
    }
    for (const [key, t] of Object.entries(td.towers)) {
      const { c, r } = parseCell(key), x = X(c + 0.5), y = X(r + 0.5), T = TOWERS[t.type];
      g.globalAlpha = t.built ? 1 : 0.55;
      g.fillStyle = T.color; g.strokeStyle = '#2a2018'; g.lineWidth = 2.5;
      g.beginPath(); g.arc(x, y, 20, 0, Math.PI * 2); g.fill(); g.stroke();
      g.fillStyle = '#fff8e8'; g.beginPath(); g.arc(x, y, 15, 0, Math.PI * 2); g.fill();
      g.font = '19px system-ui, sans-serif'; g.fillText(T.icon, x, y + 1);
      g.globalAlpha = 1;
      if (!t.built) { g.font = '16px system-ui, sans-serif'; g.fillText('🚧', x + 15, y - 15); continue; }
      for (let i = 0; i < t.lvl; i++) { g.fillStyle = '#ffd23f'; g.strokeStyle = '#2a2018'; g.lineWidth = 1; g.beginPath(); g.arc(x - 8 + i * 8, y + 22, 3.5, 0, Math.PI * 2); g.fill(); g.stroke(); }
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
      g.strokeStyle = '#ff8a1f'; g.lineWidth = 3;
      g.strokeRect(sel.c * CELL + 1.5, sel.r * CELL + 1.5, CELL - 3, CELL - 3);
    }
    g.restore();
    g.fillStyle = '#5a4630'; g.font = '600 13px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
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
    bar.querySelectorAll('[data-zoom]').forEach((b) => b.addEventListener('click', () => setZoom(zoom * (b.dataset.zoom > 0 ? 1.35 : 1 / 1.35))));
    onChange && onChange();
  }

  function renderPanel() {
    let html = '';
    if (message) {
      html += `<div class="td-msg ${message.won ? 'won' : 'lost'}"><p>${message.text}</p>
        ${message.noSkate ? '' : '<button class="btn" data-skate>🛹 Åk skateboard för fler poäng</button>'}</div>`;
    }
    if (!sel) {
      if (!message) html += `<p class="spanel-hint">Dimvättarna kliver i land vid 🌫️ och går mot 🏰. Köp ett torn i en ruta bredvid stigen – sedan måste du åka dit (🛹) för att bygga det.</p>`;
    } else {
      const key = sel.key, t = terrainOf(sel.c, sel.r), tw = towerAt(key);
      const head = (icon, title, sub) => `<div class="spanel-head"><span class="spanel-icon">${icon}</span><div><strong>${title}</strong><div class="spanel-lvl">${sub}</div></div></div>`;
      if (tw && !tw.built) {
        const T = TOWERS[tw.type], m = metersTo(key);
        html += head('🚧', `${T.name} · byggplats`, `Ruta ${key}`);
        html += `<p>Åk dit med skateboarden för att bygga tornet. Det är <strong>${m} m</strong> dit. Hinner du inte fram kommer en våg medan du är på väg, men nästa gång fortsätter du från där du kom.</p>`;
        html += `<div class="td-actions"><button class="btn" data-go ${run ? 'disabled' : ''}>🛹 Åk till tornet · ${m} m</button>
          <button class="btn btn-ghost" data-cancel>Ångra · +${T.cost[0]} p</button></div>`;
      } else if (tw) {
        const T = TOWERS[tw.type];
        html += head(T.icon, `${T.name} · nivå ${tw.lvl}`, `Ruta ${key}`);
        html += `<p>${T.desc}</p><p>Skada ${towerStat(tw, 'dmg')} · räckvidd ${towerStat(tw, 'range')} · ${towerStat(tw, 'rate')} skott/s</p>`;
        const spent = T.cost.slice(0, tw.lvl).reduce((a, b) => a + b, 0);
        html += '<div class="td-actions">';
        if (tw.lvl < 3) html += `<button class="btn" data-up ${progress.points >= T.cost[tw.lvl] ? '' : 'disabled'}>Uppgradera · ${T.cost[tw.lvl]} p</button>`;
        else html += '<p class="spanel-note">Max nivå ✓</p>';
        html += `<button class="btn btn-ghost" data-sell>Sälj · +${Math.floor(spent / 2)} p</button></div>`;
      } else if (key === homeKey()) {
        html += head('🏰', 'Hemmet', `Ruta ${key}`) + `<p>Hit vill dimvättarna. Hemmet har ${td.lives} av ${LIVES} hjärtan.</p>`;
      } else if (PATH.set.has(key)) {
        html += head('🥾', 'Stigen', `Ruta ${key}`) + '<p>Här går dimvättarna. Bygg tornen bredvid stigen.</p>';
      } else if (!buildable(sel.c, sel.r)) {
        html += head(isWater(sel.c, sel.r) ? '🌊' : '🏔️', TERRAIN[t].name, `Ruta ${key}`) + '<p>Här går det inte att bygga.</p>';
      } else {
        html += head('🗺️', `Ruta ${key}`, `${TERRAIN[t].name} · ${metersTo(key)} m härifrån`) + '<div class="shop">' + Object.entries(TOWERS).map(([id, T]) =>
          `<button class="shop-item" data-buy="${id}" ${progress.points >= T.cost[0] ? '' : 'disabled'}>
            <span>${T.icon}</span><strong>${T.name}</strong><small>${T.cost[0]} p</small></button>`).join('') + '</div>';
      }
    }
    panel.innerHTML = html;
    const commit = () => { saveProgress(progress); onChange && onChange(); renderPanel(); };
    panel.querySelector('[data-skate]')?.addEventListener('click', () => onSkate && onSkate());
    panel.querySelectorAll('[data-buy]').forEach((b) => b.addEventListener('click', () => {
      const T = TOWERS[b.dataset.buy];
      if (progress.points < T.cost[0]) return;
      progress.points -= T.cost[0];
      // står man redan där byggs det direkt, annars blir det en byggplats
      td.towers[sel.key] = { type: b.dataset.buy, lvl: 1, built: distTo(sel.key) < 0.6 };
      commit();
    }));
    panel.querySelector('[data-go]')?.addEventListener('click', () => {
      td.journey = sel.key;
      saveProgress(progress);
      onJourney && onJourney(metersTo(sel.key), TOWERS[towerAt(sel.key).type].name);
    });
    panel.querySelector('[data-cancel]')?.addEventListener('click', () => {
      progress.points += TOWERS[towerAt(sel.key).type].cost[0];
      delete td.towers[sel.key];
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
      const c = Math.floor(((ev.clientX - rect.left) / zoom - MARGIN) / CELL), r = Math.floor(((ev.clientY - rect.top) / zoom - MARGIN) / CELL);
      if (inside(c, r)) { sel = { c, r, key: cellName(c, r) }; message = null; renderPanel(); }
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
    // resultatet av en skejtrunda mot en byggplats
    journeyResult(meters, success) {
      const key = td.journey;
      td.journey = null;
      const tw = key && towerAt(key);
      if (!tw) return null;
      const { c, r } = parseCell(key);
      const total = distTo(key) * METERS_PER_CELL;
      if (success || meters >= total) {
        td.px = c + 0.5; td.py = r + 0.5;
        tw.built = true;
        sel = { c, r, key };
        message = { won: true, text: `Framme! ${TOWERS[tw.type].name} är byggt i ruta ${key}.`, noSkate: true };
      } else {
        // flytta pluppen så långt man hann, och en våg kommer
        const f = total > 0 ? meters / total : 0;
        td.px += (c + 0.5 - td.px) * f;
        td.py += (r + 0.5 - td.py) * f;
        td.pendingWave = true;
        sel = { c, r, key };
      }
      saveProgress(progress);
      return { success: !!tw.built, left: metersTo(key) };
    },
    journeyMeters: () => (td.journey && towerAt(td.journey) ? metersTo(td.journey) : 0),
    _debug: { startWave, update: (dt) => update(dt), get run() { return run; }, td, PATH },
  };
}
