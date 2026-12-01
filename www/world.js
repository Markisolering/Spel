// Världen: ett slumpat kustlandskap och ett vägnät som växer fram framför spelaren.
//
// Landskapet beskrivs av "u" = avstånd inåt land från strandlinjen:
//   u < 0 hav, 0–30 strand, sedan en sluttning (där staden ligger) upp mot ett krön.
// Vägarna går i "filer" på olika u (stranden, staden, kustvägen, krönet). Vid slumpmässiga
// ställen delar sig vägen och man väljer gren genom att styra. Varje start slumpar om allt.
import * as THREE from './vendor/three.min.js';
import { rng } from './textures.js';

export const HW = 3.5;              // vägens halva bredd
export const FLAT = HW + 2.5;       // platt zon runt vägen
export const BLEND = 28;            // hur långt ut terrängen formas efter vägen
export const STEP = 2;              // vägpunkter var 2:a meter (i z-led)

export const LANES = {
  beach: { u: 17, label: 'Stranden' },
  town: { u: 60, label: 'Staden' },
  coast: { u: 108, label: 'Kustvägen' },
  ridge: { u: 228, label: 'Krönet' },
  forest: { u: 335, label: 'Skogen' },
  farm: { u: 445, label: 'Ängarna' },
  mountain: { u: 565, label: 'Fjället' },
};
const LANE_LIST = ['beach', 'town', 'coast', 'ridge', 'forest', 'farm', 'mountain'];

// Vilken miljö hör ett u-värde (avstånd inåt land) till?
export function regionAt(u) {
  if (u < 30) return 'beach';
  if (u < 175) return 'town';
  if (u < 280) return 'ridge';
  if (u < 390) return 'forest';
  if (u < 500) return 'farm';
  return 'mountain';
}

const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

export function createWorld(seed) {
  const R = rng(seed);
  const ph = { c1: R() * 6.28, c2: R() * 6.28, h1: R() * 6.28, h2: R() * 6.28, w1: R() * 6.28 };

  // ---------------- Landskapet ----------------
  const coastX = (z) => 150 + 55 * Math.sin(z * 0.0024 + ph.c1) + 22 * Math.sin(z * 0.0091 + ph.c2);
  const wig = (z) => 7 * Math.sin(z * 0.011 + ph.w1) + 3 * Math.sin(z * 0.027 + ph.w1 * 2.3);
  const uAt = (x, z) => coastX(z) - x;

  function baseH(x, z) {
    const u = coastX(z) - x;
    if (u < 0) return -14 * (1 - Math.exp(u / 25));
    if (u < 30) return u * 0.06;
    const t = u - 30;
    const bumps = Math.sin(x * 0.031 + z * 0.013 + ph.h1) * Math.cos(z * 0.027 - x * 0.017 + ph.h2);
    // inåt land: skog och ängar på en högplatå, sedan fjället som reser sig
    const mtn = smooth((u - 470) / 170);
    return 1.8 + 85 * (1 - Math.exp(-t / 115)) + 22 * Math.exp(-(((u - 235) / 70) ** 2)) + 95 * mtn
      + bumps * Math.min(1, t / 40) * (5 + Math.min(t, 300) * 0.03) * (1 + 2.5 * mtn);
  }

  // Samma landskap i GLSL (för havets djup, skum och grunt vatten)
  const glsl = `
    uniform vec4 worldPh;  // c1, c2, h1, h2
    float coastX(float z) { return 150.0 + 55.0 * sin(z * 0.0024 + worldPh.x) + 22.0 * sin(z * 0.0091 + worldPh.y); }
    float baseH(float x, float z) {
      float u = coastX(z) - x;
      if (u < 0.0) return -14.0 * (1.0 - exp(u / 25.0));
      return u * 0.06;
    }`;
  const glslUniform = new THREE.Vector4(ph.c1, ph.c2, ph.h1, ph.h2);

  // ---------------- Vägbitar ----------------
  let nextId = 1;
  const pieces = new Set();
  // spatial hash med vägpunkter, för "närmaste väg"-frågor
  const CELL = 16, hash = new Map();
  const key = (i, j) => i * 100003 + j;

  class Piece {
    constructor(parent, laneFrom, laneTo, z0, y0, len, change, sibIndex) {
      this.id = nextId++;
      this.parent = parent;
      this.children = [];
      this.laneFrom = laneFrom; this.laneTo = laneTo;
      this.lane = laneTo;
      this.uFrom = LANES[laneFrom].u; this.uTo = LANES[laneTo].u;
      this.zStart = z0; this.zEnd = z0 - len;
      this.change = change;
      this.sibIndex = sibIndex;
      this.rand = rng(seed ^ (this.id * 2654435761));
      const N = Math.round(len / STEP) + 1;
      this.N = N;
      this.X = new Float32Array(N); this.Y = new Float32Array(N); this.SX = new Float32Array(N);
      this.curbL = new Uint8Array(N).fill(1); this.curbR = new Uint8Array(N).fill(1);
      for (let i = 0; i < N; i++) this.X[i] = this.xAt(z0 - i * STEP);
      for (let i = 0; i < N; i++) this.SX[i] = this.xAt(z0 - i * STEP + 0.5) - this.xAt(z0 - i * STEP - 0.5);
      // höjd: följ landskapet men med begränsad lutning, sedan utjämnad
      const Yr = new Float32Array(N);
      Yr[0] = y0;
      const maxGrade = 0.09;
      for (let i = 1; i < N; i++) {
        const ds = STEP * Math.hypot(1, this.SX[i]);
        const target = Math.max(1.4, baseH(this.X[i], z0 - i * STEP));
        Yr[i] = Yr[i - 1] + Math.max(-maxGrade * ds, Math.min(maxGrade * ds, target - Yr[i - 1]));
      }
      for (let i = 0; i < N; i++) {
        let s = 0, n = 0;
        for (let k = -6; k <= 6; k++) { const j = Math.min(N - 1, Math.max(0, i + k)); s += Yr[j]; n++; }
        const w = Math.min(1, i / 8); // första punkten måste matcha föregående bit exakt
        this.Y[i] = y0 * (1 - w) + (s / n) * w;
      }
      this.Y[0] = y0;
      pieces.add(this);
      this.hashKeys = [];
      for (let i = 0; i < N; i++) {
        const k = key(Math.floor(this.X[i] / CELL), Math.floor((z0 - i * STEP) / CELL));
        let list = hash.get(k);
        if (!list) { list = []; hash.set(k, list); }
        list.push(this, i);
        if (this.hashKeys[this.hashKeys.length - 1] !== k) this.hashKeys.push(k);
      }
    }
    uAtS(s) { return this.uFrom + (this.uTo - this.uFrom) * smooth(s / this.change); }
    xAt(z) { return coastX(z) - this.uAtS(this.zStart - z) + wig(z); }
    contains(z) { return z <= this.zStart + 0.01 && z >= this.zEnd - 0.01; }
    // värden vid ett z (interpolerat)
    sample(z, out) {
      const f = Math.max(0, Math.min(this.N - 1.0001, (this.zStart - z) / STEP));
      const i = Math.floor(f), t = f - i;
      out.x = this.X[i] + (this.X[i + 1] - this.X[i]) * t;
      out.y = this.Y[i] + (this.Y[i + 1] - this.Y[i]) * t;
      out.sx = this.SX[i] + (this.SX[i + 1] - this.SX[i]) * t;
      out.heading = Math.atan(out.sx);
      out.piece = this;
      return out;
    }
    lateral(x, z) {
      const s = this.sample(z, TMP);
      return (x - s.x) / Math.hypot(1, s.sx);
    }
    dispose() {
      pieces.delete(this);
      for (const k of this.hashKeys) {
        const list = hash.get(k);
        if (!list) continue;
        const out = [];
        for (let a = 0; a < list.length; a += 2) if (list[a] !== this) out.push(list[a], list[a + 1]);
        if (out.length) hash.set(k, out); else hash.delete(k);
      }
      if (this.onDispose) this.onDispose(this);
    }
  }
  const TMP = {};

  // Närmaste vägpunkt (för terräng, hus och kamera)
  const NEAR = { d: Infinity, y: 0, piece: null };
  function nearestRoad(x, z, maxDist = 40) {
    NEAR.d = Infinity; NEAR.piece = null;
    const r = Math.ceil(maxDist / CELL);
    const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
    for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) {
      const list = hash.get(key(i, j));
      if (!list) continue;
      for (let a = 0; a < list.length; a += 2) {
        const p = list[a], k = list[a + 1];
        const d = Math.hypot(p.X[k] - x, p.zStart - k * STEP - z);
        if (d < NEAR.d) { NEAR.d = d; NEAR.y = p.Y[k]; NEAR.piece = p; }
      }
    }
    return NEAR;
  }

  // Terränghöjd: landskapet, format efter närmaste väg
  function shapeH(b, d, ry) {
    if (d >= FLAT + BLEND) return b;
    const roadLevel = ry - 0.3;
    if (d <= FLAT) return roadLevel;
    return roadLevel + (b - roadLevel) * smooth((d - FLAT) / BLEND);
  }
  function terrainH(x, z) {
    const b = baseH(x, z);
    const n = nearestRoad(x, z, FLAT + BLEND + 4);
    return n.piece ? shapeH(b, n.d, n.y) : b;
  }

  // ---------------- Vägnätet ----------------
  const root = new Piece(null, 'coast', 'coast', 80, Math.max(1.4, baseH(coastX(80) - LANES.coast.u + wig(80), 80)), 560, 1, 0);
  const net = { current: root, forkNotified: new Set() };

  function lanesBusy(zTop, zBottom, except) {
    // filer (index) som används av andra vägbitar i z-intervallet
    const busy = new Set();
    for (const p of pieces) {
      if (except.has(p)) continue;
      if (p.zEnd > zTop || p.zStart < zBottom) continue;
      const a = LANE_LIST.indexOf(p.laneFrom), b = LANE_LIST.indexOf(p.laneTo);
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) busy.add(i);
    }
    return busy;
  }

  function spawnChildren(leaf) {
    const r = leaf.rand;
    const own = LANE_LIST.indexOf(leaf.laneTo);
    const len = 380 + r() * 320;
    const z0 = leaf.zEnd;
    const ancestors = new Set([leaf]);
    const busy = lanesBusy(z0, z0 - len - 400, ancestors);
    busy.delete(own);
    // tänkbara mål: filer man kan nå utan att korsa en upptagen fil
    const reachable = [];
    for (let dir of [-1, 1]) for (let i = own + dir; i >= 0 && i < LANE_LIST.length && Math.abs(i - own) <= 2; i += dir) {
      if (busy.has(i)) break;
      reachable.push(i);
    }
    // ingen delning ibland, annars två (ibland tre) grenar
    let targets = [own];
    if (reachable.length && r() < 0.8) {
      const pick = () => reachable.splice(Math.floor(r() * reachable.length), 1)[0];
      targets.push(pick());
      if (reachable.length && r() < 0.25) targets.push(pick());
    }
    targets = [...new Set(targets)].slice(0, 3);
    // samma omställningssträcka för alla grenar, så att de aldrig korsar varandra
    let maxDu = 0;
    for (const t of targets) maxDu = Math.max(maxDu, Math.abs(LANES[LANE_LIST[t]].u - leaf.uTo));
    const change = Math.max(160, maxDu * 3.2);
    const total = Math.max(len, change + 140);
    const kids = targets.map((t, i) => new Piece(leaf, leaf.laneTo, LANE_LIST[t], z0, leaf.Y[leaf.N - 1], total, change, i));
    // kantsten tas bort där grenarna fortfarande ligger ihop
    for (const a of kids) for (const b of kids) {
      if (a === b) continue;
      for (let i = 0; i < Math.min(a.N, b.N); i++) {
        const dx = b.X[i] - a.X[i];
        if (Math.abs(dx) < HW * 2 + 1.6) { if (dx < 0) a.curbL[i] = 0; else a.curbR[i] = 0; }
      }
    }
    // Höjder vid delningen: grenarna har samma höjd tills de glidit isär i sidled,
    // sedan får höjdskillnaden bara växa i takt med avståndet (annars ser en
    // uppförsgren ut som en ramp som reser sig ur den andra vägen).
    if (kids.length > 1) {
      const N = Math.min(...kids.map((k) => k.N));
      const C = new Float32Array(N);
      for (let i = 0; i < N; i++) { let sum = 0; for (const k of kids) sum += k.Y[i]; C[i] = sum / kids.length; }
      const maxDiff = (k, i) => {
        let sep = Infinity;
        for (const o of kids) if (o !== k) sep = Math.min(sep, Math.abs(o.X[i] - k.X[i]));
        return Math.max(0, (sep - (HW * 2 + 3)) * 0.4);
      };
      for (const k of kids) {
        const T = new Float32Array(k.N);
        for (let i = 0; i < k.N; i++) {
          if (i >= N) { T[i] = k.Y[i]; continue; }
          const m = maxDiff(k, i);
          T[i] = C[i] + Math.max(-m, Math.min(m, k.Y[i] - C[i]));
        }
        const Y = new Float32Array(k.N);
        Y[0] = T[0];
        for (let i = 1; i < k.N; i++) {
          const ds = STEP * Math.hypot(1, k.SX[i]) * 0.09;
          Y[i] = Y[i - 1] + Math.max(-ds, Math.min(ds, T[i] - Y[i - 1]));
          if (i < N) { const m = maxDiff(k, i); Y[i] = C[i] + Math.max(-m, Math.min(m, Y[i] - C[i])); }
        }
        for (let i = 1; i < k.N - 1; i++) k.Y[i] = (Y[i - 1] + Y[i] * 2 + Y[i + 1]) / 4;
        k.Y[0] = Y[0]; k.Y[k.N - 1] = Y[k.N - 1];
      }
    }
    leaf.children = kids;
    if (net.onSpawn) net.onSpawn(leaf, kids);
  }

  function descendants(p, out = []) {
    out.push(p);
    for (const c of p.children) descendants(c, out);
    return out;
  }

  // Uppdatera nätet utifrån spelarens position. Returnerar vägbiten man är på.
  function update(px, pz) {
    let cur = net.current;
    // passerat slutet: välj den gren man är närmast
    while (pz < cur.zEnd && cur.children.length) {
      let best = cur.children[0], bd = Infinity;
      for (const c of cur.children) { const d = Math.abs(c.lateral(px, pz)); if (d < bd) { bd = d; best = c; } }
      cur = best;
    }
    // i början av en gren kan man byta till en syskongren som man ligger närmare
    if (cur.parent && cur.parent.children.length > 1 && cur.zStart - pz < 200) {
      let bd = Math.abs(cur.lateral(px, pz));
      for (const c of cur.parent.children) {
        const d = Math.abs(c.lateral(px, pz));
        if (d < bd - 0.01) { bd = d; cur = c; }
      }
    }
    net.current = cur;

    // växa: se till att alla grenar framför har väg minst 900 m fram
    const front = descendants(cur);
    if (cur.parent) for (const s of cur.parent.children) if (s !== cur) descendants(s, front);
    for (const p of front) if (!p.children.length && p.zEnd > pz - 900) spawnChildren(p);

    // städa: bitar långt bakom, och grenar man inte valde
    for (const p of [...pieces]) {
      if (p.zEnd > pz + 260) { if (p.parent) p.parent = null; for (const c of p.children) c.parent = null; p.dispose(); continue; }
    }
    if (cur.parent && cur.zStart - pz > 260) {
      for (const s of cur.parent.children) if (s !== cur) for (const d of descendants(s)) d.dispose();
      cur.parent.children = [cur];
    }
    return cur;
  }

  // Nästa delning framför spelaren (för skyltar/HUD)
  function nextFork(pz) {
    let p = net.current;
    for (let n = 0; p && n < 6; n++) {
      if (p.children.length > 1) return { piece: p, dist: pz - p.zEnd };
      p = p.children[0];
    }
    return null;
  }

  function disposeAll() { for (const p of [...pieces]) p.dispose(); }

  return {
    disposeAll, seed, coastX, uAt, baseH, terrainH, shapeH, nearestRoad, update, nextFork,
    pieces, net, glsl, glslUniform, LANES,
  };
}
