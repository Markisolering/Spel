// Skejtvärlden = ön på världskartan, i skala 1 ruta = 1000 x 1000 meter.
//
// Terrängen räknas fram ur kartans höjder (mapdata.js): ängar, skog, kullar, fjäll, strand
// och hav hamnar där de ligger på kartan. Vägarna växer fram runt spelaren åt alla håll och
// delar sig ofta (vänster / rakt fram / höger). Vättarnas stig finns som "Stora vägen".
// Koordinater: x = österut, z = söderut (meter). Riktning h: framåt = (-sin h, -cos h).
import * as THREE from './vendor/three.min.js';
import { rng } from './textures.js';
import { CELL, M_PER_CELL, COLS, ROWS, height, terrainAt, PATH } from './mapdata.js';

export const HW = 3.5;              // vanlig vägs halva bredd
export const BIG_HW = 5.5;          // stora vägens halva bredd
export const FLAT = HW + 2.5;       // platt zon runt en vanlig väg
export const BLEND = 28;            // hur långt ut terrängen formas efter vägen
export const STEP = 2;              // vägpunkter var 2:a meter

const PX = CELL / M_PER_CELL;       // kartpixlar per meter
const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const bearing = (x, z, tx, tz) => Math.atan2(-(tx - x), -(tz - z));
export const HOME = { x: (PATH.home.c + 0.5) * M_PER_CELL, z: (PATH.home.r + 0.5) * M_PER_CELL };

export const REGION_LABEL = {
  deep: 'Havet', sea: 'Havet', beach: 'Stranden', grass: 'Ängarna', forest: 'Skogen',
  hills: 'Kullarna', mountain: 'Fjället', peak: 'Toppen', village: 'Hemmet', big: 'Stora vägen',
};

// Vilken sorts mark (samma som på kartan)
export function regionAt(x, z) {
  if (Math.hypot(x - HOME.x, z - HOME.z) < 900) return 'village';
  const px = x * PX, pz = z * PX;
  return terrainAt(height(px, pz), px, pz);
}

// Markhöjd i meter ur kartans höjd (0..1), med små kullar ovanpå
export function baseH(x, z) {
  const h = height(x * PX, z * PX);
  let m;
  if (h < 0.32) m = (h - 0.32) * 120;          // hav (negativt = djup)
  else if (h < 0.35) m = (h - 0.32) * 80;      // strand 0–2,4 m
  else m = 2.4 + (h - 0.35) * 420;             // land: upp till ~170 m på topparna
  if (m > 2) m += Math.sin(x * 0.013 + z * 0.007) * Math.cos(z * 0.011 - x * 0.005) * 4 * Math.min(1, (m - 2) / 10);
  return m;
}

// Havsdjupet som en textur (för grunt vatten och skum i havets shader)
export function makeDepthTexture() {
  const x0 = -3000, z0 = -3000, x1 = COLS * M_PER_CELL + 3000, z1 = ROWS * M_PER_CELL + 3000;
  const w = 512, h = Math.round(w * (z1 - z0) / (x1 - x0));
  const data = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const m = baseH(x0 + (i + 0.5) / w * (x1 - x0), z0 + (j + 0.5) / h * (z1 - z0));
    data[j * w + i] = Math.max(0, Math.min(255, Math.round(((5 - m) / 30) * 255))); // djup -5..25 m
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RedFormat);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return { tex, bounds: new THREE.Vector4(x0, z0, x1 - x0, z1 - z0) };
}

// ---------------------------------------------------------------
export function createWorld({ seed, start, heading = 0, target = null }) {
  const R = rng(seed);
  let nextId = 1;
  const pieces = new Set();
  const CELLH = 16, hash = new Map();
  const key = (i, j) => i * 100003 + j;

  // ---------- vägbitar: polylinjer med punkter var 2:a meter ----------
  class Piece {
    constructor(pts, y0, { parent = null, big = false, sibIndex = 0, offset = 0 } = {}) {
      this.id = nextId++;
      this.parent = parent; this.children = [];
      this.big = big; this.hw = big ? BIG_HW : HW; this.sibIndex = sibIndex; this.offset = offset;
      const N = this.N = pts.length;
      this.X = new Float32Array(N); this.Z = new Float32Array(N); this.Y = new Float32Array(N); this.HD = new Float32Array(N);
      this.curbL = new Uint8Array(N).fill(big ? 0 : 1); this.curbR = new Uint8Array(N).fill(big ? 0 : 1);
      for (let i = 0; i < N; i++) { this.X[i] = pts[i].x; this.Z[i] = pts[i].z; }
      for (let i = 0; i < N; i++) {
        const a = Math.max(0, i - 1), b = Math.min(N - 1, i + 1);
        this.HD[i] = bearing(this.X[a], this.Z[a], this.X[b], this.Z[b]);
      }
      this.setHeights(y0);
      // grov omgivande ruta per 64 punkter (för snabba avståndsfrågor)
      this.boxes = [];
      for (let a = 0; a < N; a += 64) {
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (let i = a; i < Math.min(N, a + 65); i++) { x0 = Math.min(x0, this.X[i]); x1 = Math.max(x1, this.X[i]); z0 = Math.min(z0, this.Z[i]); z1 = Math.max(z1, this.Z[i]); }
        this.boxes.push({ a, b: Math.min(N - 1, a + 64), x0, x1, z0, z1 });
      }
      pieces.add(this);
      this.hashKeys = [];
      for (let i = 0; i < N; i++) {
        const k = key(Math.floor(this.X[i] / CELLH), Math.floor(this.Z[i] / CELLH));
        let list = hash.get(k);
        if (!list) { list = []; hash.set(k, list); }
        list.push(this, i);
        if (this.hashKeys[this.hashKeys.length - 1] !== k) this.hashKeys.push(k);
      }
    }
    // höjd: följ marken med högst 9 % lutning, utjämnad
    setHeights(y0) {
      const N = this.N, Yr = new Float32Array(N);
      Yr[0] = y0;
      for (let i = 1; i < N; i++) {
        const t = Math.max(1.4, baseH(this.X[i], this.Z[i]));
        Yr[i] = Yr[i - 1] + Math.max(-0.09 * STEP, Math.min(0.09 * STEP, t - Yr[i - 1]));
      }
      for (let i = 0; i < N; i++) {
        let s = 0, n = 0;
        for (let k = -6; k <= 6; k++) { s += Yr[Math.min(N - 1, Math.max(0, i + k))]; n++; }
        const w = Math.min(1, i / 8);
        this.Y[i] = y0 * (1 - w) + (s / n) * w;
      }
      this.Y[0] = y0;
    }
    sample(f, out) {
      f = Math.max(0, Math.min(this.N - 1.0001, f));
      const i = Math.floor(f), t = f - i;
      out.x = this.X[i] + (this.X[i + 1] - this.X[i]) * t;
      out.z = this.Z[i] + (this.Z[i + 1] - this.Z[i]) * t;
      out.y = this.Y[i] + (this.Y[i + 1] - this.Y[i]) * t;
      out.heading = this.HD[i] + wrap(this.HD[i + 1] - this.HD[i]) * t;
      return out;
    }
    // närmaste punkt på vägen nära index "hint": index (decimal) och sidavstånd (+ = höger)
    project(x, z, hint = 0, win = this.N) {
      let best = Infinity, bi = 0, bl = 0;
      const a = Math.max(0, Math.floor(hint) - win), b = Math.min(this.N - 2, Math.floor(hint) + win);
      for (let k = a; k <= b; k++) {
        const ax = this.X[k], az = this.Z[k], dx = this.X[k + 1] - ax, dz = this.Z[k + 1] - az;
        const L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
        const qx = ax + dx * t, qz = az + dz * t;
        const d = (x - qx) ** 2 + (z - qz) ** 2;
        if (d < best) {
          best = d; bi = k + t;
          const h = this.HD[k];
          bl = (x - qx) * Math.cos(h) - (z - qz) * Math.sin(h);
        }
      }
      return { i: bi, lat: bl, dist: Math.sqrt(best) };
    }
    distTo(x, z) {
      let d = Infinity;
      for (const bx of this.boxes) d = Math.min(d, Math.hypot(Math.max(bx.x0 - x, 0, x - bx.x1), Math.max(bx.z0 - z, 0, z - bx.z1)));
      return d;
    }
    dispose() {
      if (!pieces.has(this)) return;
      pieces.delete(this);
      for (const k of this.hashKeys) {
        const list = hash.get(k);
        if (!list) continue;
        const out = [];
        for (let a = 0; a < list.length; a += 2) if (list[a] !== this) out.push(list[a], list[a + 1]);
        if (out.length) hash.set(k, out); else hash.delete(k);
      }
      if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
      if (this.onDispose) this.onDispose(this);
    }
  }

  // närmaste vägpunkt (för terräng, hus och kamera)
  const NEAR = { d: Infinity, y: 0, piece: null, i: 0 };
  function nearestRoad(x, z, maxDist = 40, exclude = null) {
    NEAR.d = Infinity; NEAR.piece = null;
    const r = Math.ceil(maxDist / CELLH);
    const ci = Math.floor(x / CELLH), cj = Math.floor(z / CELLH);
    for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) {
      const list = hash.get(key(i, j));
      if (!list) continue;
      for (let a = 0; a < list.length; a += 2) {
        const p = list[a], k = list[a + 1];
        if (p === exclude) continue;
        const d = Math.hypot(p.X[k] - x, p.Z[k] - z) - (p.hw - HW); // breda vägar räknas som närmare
        if (d < NEAR.d) { NEAR.d = d; NEAR.y = p.Y[k]; NEAR.piece = p; NEAR.i = k; }
      }
    }
    return NEAR;
  }
  function shapeH(b, d, ry) {
    if (d >= FLAT + BLEND) return b;
    const level = ry - 0.3;
    if (d <= FLAT) return level;
    return level + (b - level) * smooth((d - FLAT) / BLEND);
  }
  function terrainH(x, z) {
    const b = baseH(x, z);
    const n = nearestRoad(x, z, FLAT + BLEND + 8);
    return n.piece ? shapeH(b, n.d, n.y) : b;
  }

  // ---------- vägen växer fram som en "sköldpadda" ----------
  const land = (x, z) => {
    if (x < 300 || z < 300 || x > COLS * M_PER_CELL - 300 || z > ROWS * M_PER_CELL - 300) return -50;
    return baseH(x, z);
  };
  function grow(x, z, h, offset, len, r, pull = 0) {
    const pts = [{ x, z }];
    let desired = h + offset, wander = 0;
    const n = Math.round(len / STEP);
    for (let i = 1; i < n; i++) {
      if (i % 10 === 0) {
        wander = wander * 0.9 + (r() - 0.5) * 0.25;
        // undvik havet: titta framåt och sväng mot det håll där det finns land
        const look = 170;
        if (land(x - Math.sin(h) * look, z - Math.cos(h) * look) < 4) {
          const L = land(x - Math.sin(h + 0.9) * look, z - Math.cos(h + 0.9) * look);
          const Rr = land(x - Math.sin(h - 0.9) * look, z - Math.cos(h - 0.9) * look);
          desired += L > Rr ? 0.45 : -0.45;
        }
        // dra mot målet, men inte när man redan är framme (annars går vägen i cirklar)
        if (pull && target && i * STEP > 40 && Math.hypot(target.x - x, target.z - z) > 150) desired += wrap(bearing(x, z, target.x, target.z) - desired) * pull;
      }
      h += Math.max(-0.012, Math.min(0.012, wrap(desired + wander * 0.3 - h)));
      x += -Math.sin(h) * STEP; z += -Math.cos(h) * STEP;
      pts.push({ x, z });
    }
    return pts;
  }

  // ---------- Stora vägen (vättarnas stig), med rundade hörn ----------
  const big = (() => {
    let pts = PATH.pts.slice(1).map((p) => ({ x: p.x * M_PER_CELL, z: p.y * M_PER_CELL }));
    for (let it = 0; it < 4; it++) {
      const out = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        out.push({ x: a.x * 0.75 + b.x * 0.25, z: a.z * 0.75 + b.z * 0.25 }, { x: a.x * 0.25 + b.x * 0.75, z: a.z * 0.25 + b.z * 0.75 });
      }
      out.push(pts[pts.length - 1]);
      pts = out;
    }
    const res = [pts[0]];
    let carry = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], L = Math.hypot(b.x - a.x, b.z - a.z);
      let t = STEP - carry;
      while (t <= L) { res.push({ x: a.x + (b.x - a.x) * t / L, z: a.z + (b.z - a.z) * t / L }); t += STEP; }
      carry = L - (t - STEP);
    }
    return new Piece(res, Math.max(1.4, baseH(res[0].x, res[0].z)), { big: true });
  })();

  // ---------- startvägen och nätet ----------
  let sx = start.x, sz = start.z;
  // står man i vattnet (eller utanför kartan): flytta mot Hemmet tills det är land
  for (let k = 0; k < 200 && land(sx, sz) < 3; k++) { sx += (HOME.x - sx) * 0.05; sz += (HOME.z - sz) * 0.05; }
  const root = new Piece(grow(sx, sz, heading, 0, 420, R, target ? 0.15 : 0), Math.max(1.4, baseH(sx, sz)));
  const net = { cur: root, idx: 0, dir: 1, lat: 0, switchT: 0, forkNotified: new Set(), sideSpawned: new Set(), atEnd: false };

  function spawnChildren(leaf) {
    const r = rng(seed ^ (leaf.id * 2654435761));
    const i = leaf.N - 1, x = leaf.X[i], z = leaf.Z[i], h = leaf.HD[i];
    // vänster / rakt fram / höger – oftast två eller tre val
    const roll = r();
    let offs = roll < 0.12 ? [0] : roll < 0.75 ? [[0.7, 0], [0, -0.7], [0.7, -0.7]][Math.floor(r() * 3)] : [0.7, 0, -0.7];
    // mot ett mål i närheten: en av grenarna drar sig mot målet (det gäller att välja den)
    let pullIdx = -1;
    if (target && Math.hypot(target.x - x, target.z - z) < 2600) {
      const tb = wrap(bearing(x, z, target.x, target.z) - h);
      let bd = Infinity;
      offs.forEach((o, k) => { const d = Math.abs(wrap(tb - o)); if (d < bd) { bd = d; pullIdx = k; } });
    }
    const len = 300 + r() * 260;
    const kids = offs.map((o, k) => new Piece(grow(x, z, h, o, len, r, k === pullIdx ? 0.35 : 0), leaf.Y[i], { parent: leaf, sibIndex: k, offset: o }));
    harmonize(kids);
    leaf.children = kids;
    if (net.onSpawn) net.onSpawn(leaf, kids);
  }

  // grenar som delar sig: samma höjd tills de glidit isär, ingen kantsten där de överlappar
  function harmonize(kids) {
    if (kids.length < 2) return;
    const N = Math.min(...kids.map((k) => k.N));
    const sepOf = (k, i) => { let s = Infinity; for (const o of kids) if (o !== k) s = Math.min(s, Math.hypot(o.X[i] - k.X[i], o.Z[i] - k.Z[i])); return s; };
    for (const a of kids) for (const b of kids) {
      if (a === b) continue;
      for (let i = 0; i < N; i++) {
        const dx = b.X[i] - a.X[i], dz = b.Z[i] - a.Z[i];
        if (Math.hypot(dx, dz) < HW * 2 + 1.6) {
          const side = dx * Math.cos(a.HD[i]) - dz * Math.sin(a.HD[i]);
          if (side > 0) a.curbR[i] = 0; else a.curbL[i] = 0;
        }
      }
    }
    const C = new Float32Array(N);
    for (let i = 0; i < N; i++) { let s = 0; for (const k of kids) s += k.Y[i]; C[i] = s / kids.length; }
    for (const k of kids) {
      const Y = new Float32Array(k.N);
      Y[0] = k.Y[0];
      for (let i = 1; i < k.N; i++) {
        let t = k.Y[i];
        if (i < N) { const m = Math.max(0, (sepOf(k, i) - (HW * 2 + 3)) * 0.4); t = C[i] + Math.max(-m, Math.min(m, t - C[i])); }
        Y[i] = Y[i - 1] + Math.max(-0.18, Math.min(0.18, t - Y[i - 1]));
      }
      for (let i = 1; i < k.N - 1; i++) k.Y[i] = (Y[i - 1] + Y[i] * 2 + Y[i + 1]) / 4;
    }
  }

  // sidovägar från stora vägen
  function spawnSide(j, dir) {
    const r = rng(seed ^ (j * 7919));
    const x = big.X[j], z = big.Z[j], h = big.HD[j] + (dir < 0 ? Math.PI : 0);
    const o = r() < 0.5 ? 0.9 : -0.9;
    const p = new Piece(grow(x, z, h, o, 320 + r() * 200, r), big.Y[j], { offset: o });
    if (net.onSpawn) net.onSpawn(null, [p]);
  }

  const S = {};
  function headingOf(p, f, dir) { return p.sample(f, S).heading + (dir < 0 ? Math.PI : 0); }
  function descendants(p, out = [], depth = 99) { out.push(p); if (depth > 0) for (const c of p.children) descendants(c, out, depth - 1); return out; }

  // ---------- uppdatera utifrån spelarens position ----------
  function update(px, pz, playerHeading, dt = 0) {
    let { cur } = net;
    net.switchT -= dt;
    let pr = cur.project(px, pz, net.idx, 14);
    net.idx = pr.i; net.lat = pr.lat * net.dir;
    net.atEnd = false;
    // slutet av en bit: fortsätt på den gren man är närmast
    if (!cur.big && net.idx >= cur.N - 1.05) {
      if (cur.children.length) {
        let best = null, bp = null;
        for (const c of cur.children) { const q = c.project(px, pz, 0, 12); if (!bp || Math.abs(q.lat) < Math.abs(bp.lat)) { bp = q; best = c; } }
        cur = best; pr = bp; net.idx = bp.i; net.dir = 1; net.lat = bp.lat;
      } else net.atEnd = true;
    }
    if (cur.big && ((net.dir > 0 && net.idx >= cur.N - 1.05) || (net.dir < 0 && net.idx <= 0.05))) net.atEnd = true;
    // i början av en gren: byt till syskongrenen man ligger närmast
    if (!cur.big && cur.parent && cur.parent.children.length > 1 && net.idx * STEP < 200) {
      for (const s of cur.parent.children) {
        if (s === cur) continue;
        const q = s.project(px, pz, net.idx, 10);
        if (Math.abs(q.lat) < Math.abs(net.lat) - 0.01) { cur = s; net.idx = q.i; net.lat = q.lat; net.dir = 1; }
      }
    }
    // korsningar: står man på en annan väg och styr åt dess håll byter man väg
    if (net.switchT <= 0) {
      const n = nearestRoad(px, pz, 12);
      if (n.piece && n.piece !== cur && n.piece !== cur.parent && !cur.children.includes(n.piece) && !(cur.parent && cur.parent === n.piece.parent)) {
        const q = n.piece, qp = q.project(px, pz, n.i, 8);
        if (Math.abs(qp.lat) < q.hw - 0.4) {
          const dirs = q.big ? [1, -1] : [1];
          let bestDir = 1, bestA = Infinity;
          for (const d of dirs) { const a = Math.abs(wrap(playerHeading - headingOf(q, qp.i, d))); if (a < bestA) { bestA = a; bestDir = d; } }
          const curA = Math.abs(wrap(playerHeading - headingOf(cur, net.idx, net.dir)));
          if (bestA < curA - 0.08 && bestA < 1.2) {
            cur = q; net.idx = qp.i; net.dir = bestDir; net.lat = qp.lat * bestDir; net.switchT = 1.5;
          }
        }
      }
    }
    net.cur = cur;

    // växa: grenar framför ska ha väg minst 900 m bort
    // (högst två generationer framåt och ett tak för antalet bitar, så att det aldrig skenar)
    const front = cur.big ? [] : descendants(cur, [], 2);
    if (!cur.big && cur.parent) for (const s of cur.parent.children) if (s !== cur) descendants(s, front, 1);
    for (const p of front) {
      if (pieces.size > 70) break;
      if (!p.children.length && Math.hypot(p.X[p.N - 1] - px, p.Z[p.N - 1] - pz) < 900) spawnChildren(p);
    }
    if (cur.big) {
      const SP = 300; // en sidoväg ungefär var 600:e meter
      for (let k = 1; k <= 3; k++) {
        const j = Math.round((net.idx + net.dir * k * SP / 2) / SP) * SP;
        if (j <= 0 || j >= big.N - 1 || net.sideSpawned.has(j)) continue;
        net.sideSpawned.add(j);
        spawnSide(j, net.dir);
      }
    }
    // städa: bitar långt bort, och grenar man inte valde
    for (const p of [...pieces]) {
      if (p === big || p === cur) continue;
      if (p.distTo(px, pz) > 1500) { p.dispose(); continue; }
    }
    if (!cur.big && cur.parent && net.idx * STEP > 260) {
      for (const s of [...cur.parent.children]) if (s !== cur) for (const d of descendants(s)) d.dispose();
    }
    return net;
  }

  // vägens mitt, höjd och riktning där spelaren är
  function roadHere(out) {
    net.cur.sample(net.idx, out);
    if (net.dir < 0) out.heading += Math.PI;
    out.hw = net.cur.hw; out.lat = net.lat; out.piece = net.cur;
    return out;
  }
  function roadAhead(meters, out) { return net.cur.sample(net.idx + net.dir * meters / STEP, out); }

  // nästa delning framför (för meddelande och skylt)
  function nextFork() {
    const c = net.cur;
    if (c.big || c.children.length < 2) return null;
    return { piece: c, dist: (c.N - 1 - net.idx) * STEP };
  }

  function disposeAll() { for (const p of [...pieces]) p.dispose(); }

  return {
    seed, pieces, net, big, update, roadHere, roadAhead, nextFork, nearestRoad, terrainH, shapeH, disposeAll,
  };
}
