// Skejtvärlden = ön på världskartan, i skala 1 ruta = 1000 x 1000 meter.
//
// Terrängen räknas fram ur kartans höjder (mapdata.js): ängar, skog, kullar, fjäll, strand
// och hav hamnar där de ligger på kartan. Vägarna växer fram runt spelaren åt alla håll och
// delar sig ofta (vänster / rakt fram / höger). Vättarnas stig finns som "Stora vägen".
// Koordinater: x = österut, z = söderut (meter). Riktning h: framåt = (-sin h, -cos h).
import * as THREE from './vendor/three.min.js';
import { rng } from './textures.js';
import { CELL, M_PER_CELL, COLS, ROWS, height, terrainAt, PATH, TOWNS } from './mapdata.js';
import { saveRoadStore, encodePoints, decodePoints } from './roads.js';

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
  birch: 'Björkskogen', flowers: 'Blomsterängen', swamp: 'Våtmarken', town: 'Staden',
};
// städer: Hemmet och orterna på kartan
const TOWN_PTS = [{ name: 'Hemmet', x: HOME.x, z: HOME.z, r: 900 }, ...TOWNS.map((t) => ({ name: t.name, x: (t.c + 0.5) * M_PER_CELL, z: (t.r + 0.5) * M_PER_CELL, r: 650 }))];
export function townAt(x, z) { return TOWN_PTS.find((t) => Math.hypot(x - t.x, z - t.z) < t.r) || null; }

// Vilken sorts mark (samma som på kartan)
export function regionAt(x, z) {
  if (townAt(x, z)) return 'village';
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
export function createWorld({ seed, start, heading = 0, target = null, store }) {
  const R = rng(seed);
  const pieces = new Set();      // vägbitar som är laddade i världen just nu
  const loaded = new Map();      // id -> Piece
  const CELLH = 16, hash = new Map();
  const key = (i, j) => i * 100003 + j;

  // ---------- vägbitar: polylinjer med punkter var 2:a meter ----------
  // s / e = id:n på vägar som sitter ihop med början / slutet. bigS / bigE = index på stora vägen.
  class Piece {
    constructor(pts, { id = null, Y = null, y0 = 0, big = false, sibIndex = 0, offset = 0, s = [], e = [], bigS = null, bigE = null, ra = null, joinE = null, slip = false } = {}) {
      this.ra = ra; this.joinE = joinE; this.slip = slip; // slip = båtramp (slutar i vattnet) // rondellens mitt [x, z]; anslutning till annan väg i slutet { id, i }
      this.id = big ? 'big' : id;
      this.big = big; this.hw = big ? BIG_HW : HW; this.sibIndex = sibIndex; this.offset = offset;
      this.s = s; this.e = e; this.bigS = bigS; this.bigE = bigE;
      const N = this.N = pts.length;
      this.X = new Float32Array(N); this.Z = new Float32Array(N); this.Y = new Float32Array(N); this.HD = new Float32Array(N);
      this.curbL = new Uint8Array(N).fill(big ? 0 : 1); this.curbR = new Uint8Array(N).fill(big ? 0 : 1);
      for (let i = 0; i < N; i++) { this.X[i] = pts[i].x; this.Z[i] = pts[i].z; }
      for (let i = 0; i < N; i++) {
        const a = Math.max(0, i - 1), b = Math.min(N - 1, i + 1);
        this.HD[i] = bearing(this.X[a], this.Z[a], this.X[b], this.Z[b]);
      }
      if (Y) this.Y.set(Y); else this.setHeights(y0);
      this.boxes = [];
      for (let a = 0; a < N; a += 64) {
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (let i = a; i < Math.min(N, a + 65); i++) { x0 = Math.min(x0, this.X[i]); x1 = Math.max(x1, this.X[i]); z0 = Math.min(z0, this.Z[i]); z1 = Math.max(z1, this.Z[i]); }
        this.boxes.push({ a, b: Math.min(N - 1, a + 64), x0, x1, z0, z1 });
      }
      pieces.add(this);
      if (!big) loaded.set(this.id, this);
      this.hashKeys = [];
      for (let i = 0; i < N; i++) {
        const k = key(Math.floor(this.X[i] / CELLH), Math.floor(this.Z[i] / CELLH));
        let list = hash.get(k);
        if (!list) { list = []; hash.set(k, list); }
        list.push(this, i);
        if (this.hashKeys[this.hashKeys.length - 1] !== k) this.hashKeys.push(k);
      }
    }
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
    // ta bort ur världen (men den finns kvar sparad)
    unload() {
      if (!pieces.has(this)) return;
      pieces.delete(this);
      loaded.delete(this.id);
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

  // ---------- spara / ladda ----------
  function persist(p) {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.N; i++) { b[0] = Math.min(b[0], p.X[i]); b[1] = Math.min(b[1], p.Z[i]); b[2] = Math.max(b[2], p.X[i]); b[3] = Math.max(b[3], p.Z[i]); }
    store.pieces[p.id] = { p: encodePoints(p.X, p.Z, p.Y, p.N), b: b.map(Math.round), s: p.s, e: p.e, o: p.offset, k: p.sibIndex, bs: p.bigS, be: p.bigE, ra: p.ra, je: p.joinE, sl: p.slip ? 1 : 0 };
    saveRoadStore(store);
  }
  function relink(p) { const r = store.pieces[p.id]; if (r) { r.s = p.s; r.e = p.e; r.bs = p.bigS; r.be = p.bigE; saveRoadStore(store); } }
  function densify(sp) {
    const pts = [{ x: sp[0].x, z: sp[0].z, y: sp[0].y }];
    for (let i = 1; i < sp.length; i++) {
      const a = sp[i - 1], b = sp[i], L = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(1, Math.round(L / STEP));
      for (let k = 1; k <= n; k++) pts.push({ x: a.x + (b.x - a.x) * k / n, z: a.z + (b.z - a.z) * k / n, y: a.y + (b.y - a.y) * k / n });
    }
    return pts;
  }
  function loadPiece(id) {
    if (loaded.has(id)) return loaded.get(id);
    const r = store.pieces[id];
    if (!r) return null;
    const pts = densify(decodePoints(r.p));
    const p = new Piece(pts, { id, Y: pts.map((q) => q.y), sibIndex: r.k || 0, offset: r.o || 0, s: r.s || [], e: r.e || [], bigS: r.bs ?? null, bigE: r.be ?? null, ra: r.ra || null, joinE: r.je || null, slip: !!r.sl });
    fixCurbs(p);
    if (net.onLoad) net.onLoad(p);
    return p;
  }
  // ladda alla sparade vägar inom ett avstånd, släpp de som är långt borta
  function streamRoads(px, pz) {
    for (const [id, r] of Object.entries(store.pieces)) {
      const id2 = Number(id);
      const d = Math.hypot(Math.max(r.b[0] - px, 0, px - r.b[2]), Math.max(r.b[1] - pz, 0, pz - r.b[3]));
      if (d < 1300 && !loaded.has(id2)) loadPiece(id2);
    }
    for (const p of [...loaded.values()]) if (p !== net.cur && p.distTo(px, pz) > 1900) p.unload();
  }

  // kantsten tas bort där grenar som delar sig fortfarande ligger ihop
  function fixCurbs(p) {
    for (const oid of p.s) {
      const o = loaded.get(oid);
      if (!o || Math.hypot(o.X[0] - p.X[0], o.Z[0] - p.Z[0]) > 3) continue; // bara syskon (samma startpunkt)
      for (const [a, b] of [[p, o], [o, p]]) {
        for (let i = 0; i < Math.min(a.N, b.N); i++) {
          const dx = b.X[i] - a.X[i], dz = b.Z[i] - a.Z[i];
          if (Math.hypot(dx, dz) < HW * 2 + 1.6) {
            if (dx * Math.cos(a.HD[i]) - dz * Math.sin(a.HD[i]) > 0) a.curbR[i] = 0; else a.curbL[i] = 0;
          }
        }
      }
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
        const d = Math.hypot(p.X[k] - x, p.Z[k] - z) - (p.hw - HW);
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
  // goal = punkt att dra mot (tornet eller stora vägen); stopAtBig = sluta när man når stora vägen
  // goal = punkt att dra mot (tornet eller stora vägen); stopAtBig = sluta när man når stora vägen
  // mode: 'soft' (mjuk gren), 'sharp' (90-graderssväng direkt) eller { ring: radie, arc: vinkel } (rondell)
  // exclude = id:n på vägar man inte ska ansluta till (föräldern och syskonen)
  function grow(x, z, h, offset, len, r, goal = null, pull = 0, stopAtBig = false, mode = 'soft', exclude = new Set(), toWater = false) {
    const pts = [{ x, z }];
    let desired = h + offset, wander = 0, bigIdx = null, joinE = null, ra = null, slip = false;
    let i = 1;
    // skarp korsning: svängen tas i en kurva med ca 10 m radie (så att det går att svänga)
    const sharpTurn = mode === 'sharp' ? STEP / 10 : 0;
    if (mode && mode.ring) {
      // runt rondellens ö (ön till vänster), sedan ut åt höger
      const R = mode.ring, g = h - Math.PI / 2;
      ra = [x - Math.cos(g) * R, z + Math.sin(g) * R];
      h = g;
      const steps = Math.round(mode.arc * R / STEP);
      for (let k = 0; k < steps; k++) { h += STEP / R; x += -Math.sin(h) * STEP; z += -Math.cos(h) * STEP; pts.push({ x, z }); i++; }
      h -= Math.PI / 2; desired = h;
    }
    const n = Math.round(len / STEP);
    for (; i < n; i++) {
      if (i % 10 === 0) {
        wander = wander * 0.9 + (r() - 0.5) * 0.25;
        const look = 170;
        if (!toWater && land(x - Math.sin(h) * look, z - Math.cos(h) * look) < 4) {
          const L = land(x - Math.sin(h + 0.9) * look, z - Math.cos(h + 0.9) * look);
          const Rr = land(x - Math.sin(h - 0.9) * look, z - Math.cos(h - 0.9) * look);
          desired += L > Rr ? 0.45 : -0.45;
        }
        if (pull && goal && i * STEP > 40 && Math.hypot(goal.x - x, goal.z - z) > 150) desired += wrap(bearing(x, z, goal.x, goal.z) - desired) * pull;
        // båtramp: vägen går ner i vattnet och slutar där
        if (toWater && land(x, z) < -0.6) { slip = true; break; }
        if (i * STEP > 60 && !toWater) {
          const nb = nearestBig(x, z, stopAtBig ? 40 : 18, 2);
          if (nb !== null) { bigIdx = nb; pts.push({ x: big.X[nb], z: big.Z[nb] }); break; }
        }
        // en annan väg nära: anslut till den med en korsning i stället för att lägga en väg bredvid
        if (i * STEP > 90 && !toWater) {
          const nr = nearestRoad(x, z, 16);
          if (nr.piece && !nr.piece.big && !exclude.has(nr.piece.id) && nr.d < 14) {
            joinE = { id: nr.piece.id, i: nr.i };
            pts.push({ x: nr.piece.X[nr.i], z: nr.piece.Z[nr.i] });
            break;
          }
        }
      }
      const maxT = sharpTurn && i * STEP < 40 ? sharpTurn : 0.012;
      h += Math.max(-maxT, Math.min(maxT, wrap(desired + (sharpTurn && i * STEP < 40 ? 0 : wander * 0.3) - h)));
      x += -Math.sin(h) * STEP; z += -Math.cos(h) * STEP;
      pts.push({ x, z });
    }
    return { pts, bigIdx, joinE, ra, slip };
  }
  function nearestBig(x, z, maxD, stride = 1) {
    let bd = maxD, bi = null;
    for (let i = 0; i < big.N; i += stride) { const d = Math.hypot(big.X[i] - x, big.Z[i] - z); if (d < bd) { bd = d; bi = i; } }
    return bi;
  }

  // ---------- Stora vägen (vättarnas stig), med rundade hörn ----------
  const big = (() => {
    let pts = PATH.pts.slice(PATH.landIdx).map((p) => ({ x: p.x * M_PER_CELL, z: p.y * M_PER_CELL }));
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
    return new Piece(res, { big: true, y0: Math.max(1.4, baseH(res[0].x, res[0].z)) });
  })();
  // stora vägens längd i meter motsvarar stigen på kartan (för att placera vättarna)
  {
    // index -> sträcka längs kartans stig (i rutor), så att kartans vättar kan placeras i världen
    const D = new Float32Array(big.N);
    for (let i = 1; i < big.N; i++) D[i] = D[i - 1] + STEP;
    big.meters = D;
  }

  // Sjövägen (vättarna simmar in från havet): en enkel linje på vattnet, ingen väg
  const sea = (() => {
    const src = PATH.pts.slice(0, PATH.landIdx + 1).map((p) => ({ x: p.x * M_PER_CELL, z: p.y * M_PER_CELL }));
    const P = [src[0]];
    for (let i = 1; i < src.length; i++) {
      const a = src[i - 1], b = src[i], L = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(1, Math.round(L / STEP));
      for (let k = 1; k <= n; k++) P.push({ x: a.x + (b.x - a.x) * k / n, z: a.z + (b.z - a.z) * k / n });
    }
    const N = P.length, X = new Float32Array(N), Z = new Float32Array(N), Y = new Float32Array(N), HD = new Float32Array(N);
    for (let i = 0; i < N; i++) { X[i] = P[i].x; Z[i] = P[i].z; }
    for (let i = 0; i < N; i++) { const a = Math.max(0, i - 1), b = Math.min(N - 1, i + 1); HD[i] = bearing(X[a], Z[a], X[b], Z[b]); }
    return {
      sea: true, N, X, Z, Y, HD, hw: BIG_HW,
      sample(f, out) {
        f = Math.max(0, Math.min(N - 1.0001, f));
        const i = Math.floor(f), t = f - i;
        out.x = X[i] + (X[i + 1] - X[i]) * t; out.z = Z[i] + (Z[i + 1] - Z[i]) * t; out.y = 0;
        out.heading = HD[i] + wrap(HD[i + 1] - HD[i]) * t;
        return out;
      },
    };
  })();
  function seaIndexNear(x, z, maxD) {
    let bd = maxD, bi = null;
    for (let i = 0; i < sea.N; i += 2) { const d = Math.hypot(sea.X[i] - x, sea.Z[i] - z); if (d < bd) { bd = d; bi = i; } }
    return bi;
  }

  const net = { cur: null, idx: 0, dir: 1, lat: 0, switchT: 0, forkNotified: new Set(), atEnd: false, onBig: false };

  // ---------- nya vägar ----------
  function newPiece(pts, y0, opts) {
    const p = new Piece(pts, { id: store.next++, y0, ...opts });
    return p;
  }
  // grenar från en ändpunkt (pi = Piece, atEnd = true om slutet, annars början)
  function spawnAt(pi, atEnd) {
    const r = rng(seed ^ (pi.id * 2654435761) ^ (atEnd ? 77 : 99));
    const i = atEnd ? pi.N - 1 : 0, x = pi.X[i], z = pi.Z[i];
    const h = pi.HD[i] + (atEnd ? 0 : Math.PI);
    // korsningstyp: mjuk gren (Y), fyrvägskorsning, T-korsning, rondell eller rakt fram
    const roll = r();
    const Q = Math.PI / 2;
    let kind = 'fork', offs;
    if (roll < 0.4) offs = [[0.7, 0], [0, -0.7], [0.7, -0.7]][Math.floor(r() * 3)];
    else if (roll < 0.62) { kind = 'cross'; offs = [Q, 0, -Q]; }
    else if (roll < 0.74) { kind = 'tee'; offs = [Q, -Q]; }
    else if (roll < 0.88) { kind = 'round'; offs = [Q, 0, -Q]; }
    else offs = [0];
    const plans = offs.map((o) => ({ o, goal: null, pull: 0, stopAtBig: false }));
    // mot ett mål i närheten: en gren drar sig mot målet
    if (target && Math.hypot(target.x - x, target.z - z) < 2600) {
      const tb = wrap(bearing(x, z, target.x, target.z) - h);
      let best = plans[0], bd = Infinity;
      for (const pl of plans) { const d = Math.abs(wrap(tb - pl.o)); if (d < bd) { bd = d; best = pl; } }
      best.goal = target; best.pull = 0.35;
    }
    // stora vägen i närheten: en annan gren leder dit
    const nb = nearestBig(x, z, 1300, 8);
    if (nb !== null && Math.hypot(big.X[nb] - x, big.Z[nb] - z) > 60) {
      const bb = wrap(bearing(x, z, big.X[nb], big.Z[nb]) - h);
      const free = plans.filter((pl) => !pl.goal);
      if (free.length && Math.abs(bb) < 1.6) {
        let best = free[0], bd = Infinity;
        for (const pl of free) { const d = Math.abs(wrap(bb - pl.o)); if (d < bd) { bd = d; best = pl; } }
        best.goal = { x: big.X[nb], z: big.Z[nb] }; best.pull = 0.5; best.stopAtBig = true;
      }
    }
    // havet i närheten: ibland leder en gren ner till vattnet (båtramp)
    const free2 = plans.filter((pl) => !pl.goal);
    if (free2.length && r() < 0.6) {
      let best = null, bd = 1600;
      for (let a = 0; a < 16; a++) {
        const ang = h + (a / 16) * Math.PI * 2;
        if (Math.abs(wrap(ang - h)) > 1.7) continue;
        for (let dd = 60; dd < bd; dd += 40) {
          const qx = x - Math.sin(ang) * dd, qz = z - Math.cos(ang) * dd;
          if (land(qx, qz) < -1) { if (dd < bd) { bd = dd; best = { x: qx, z: qz, ang }; } break; }
        }
      }
      if (best) {
        let pl = free2[0], d0 = Infinity;
        for (const q of free2) { const dd = Math.abs(wrap(wrap(best.ang - h) - q.o)); if (dd < d0) { d0 = dd; pl = q; } }
        pl.goal = best; pl.pull = 0.5; pl.toWater = true;
      }
    }
    const len = 450 + r() * 350;
    const exclude = new Set([pi.id]);
    const kids = plans.map((pl, k) => {
      const mode = kind === 'round' ? { ring: 16, arc: pl.o + Math.PI } : kind === 'cross' || kind === 'tee' ? 'sharp' : 'soft';
      const g = grow(x, z, h, kind === 'round' ? 0 : pl.o, pl.toWater ? 1600 : len, r, pl.goal, pl.pull, pl.stopAtBig, mode, exclude, !!pl.toWater);
      const kid = newPiece(g.pts, pi.Y[i], { sibIndex: k, offset: pl.o, bigE: g.bigIdx, joinE: g.joinE, ra: g.ra, slip: g.slip });
      exclude.add(kid.id);
      return kid;
    });
    harmonize(kids);
    // koppla ihop: barnen sitter i ändpunkten, med varandra och med föräldern
    for (const k of kids) k.s = [pi.id, ...kids.filter((o) => o !== k).map((o) => o.id)];
    if (atEnd) pi.e = [...pi.e, ...kids.map((k) => k.id)]; else pi.s = [...pi.s, ...kids.map((k) => k.id)];
    relink(pi);
    for (const k of kids) persist(k);
    if (net.onSpawn) net.onSpawn(pi, kids, atEnd);
    return kids;
  }

  function harmonize(kids) {
    if (kids.length < 2) return;
    const N = Math.min(...kids.map((k) => k.N));
    const sepOf = (k, i) => { let s = Infinity; for (const o of kids) if (o !== k) s = Math.min(s, Math.hypot(o.X[i] - k.X[i], o.Z[i] - k.Z[i])); return s; };
    for (const a of kids) for (const b of kids) {
      if (a === b) continue;
      for (let i = 0; i < N; i++) {
        const dx = b.X[i] - a.X[i], dz = b.Z[i] - a.Z[i];
        if (Math.hypot(dx, dz) < HW * 2 + 1.6) {
          if (dx * Math.cos(a.HD[i]) - dz * Math.sin(a.HD[i]) > 0) a.curbR[i] = 0; else a.curbL[i] = 0;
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

  // sidoväg från stora vägen
  function spawnSide(j, dir) {
    const r = rng(seed ^ (j * 7919));
    const x = big.X[j], z = big.Z[j], h = big.HD[j] + (dir < 0 ? Math.PI : 0);
    // sväng av i en riktig korsning (nästan rätvinkligt), så att vägen inte ligger ovanpå Stora vägen
    const o = r() < 0.5 ? 1.35 : -1.35;
    const g = grow(x, z, h, o, 320 + r() * 200, r, null, 0, false, 'sharp');
    const p = newPiece(g.pts, big.Y[j], { offset: o, bigS: j });
    persist(p);
    if (net.onSpawn) net.onSpawn(null, [p], true);
  }

  // ---------- vart kan man fortsätta från en ändpunkt? ----------
  function continuations(p, atEnd) {
    const out = [];
    const ex = atEnd ? p.X[p.N - 1] : p.X[0], ez = atEnd ? p.Z[p.N - 1] : p.Z[0];
    const ids = atEnd ? p.e : p.s;
    for (const id of ids) {
      const q = loadPiece(id);
      if (!q || q === p) continue;
      const ds = Math.hypot(q.X[0] - ex, q.Z[0] - ez), de = Math.hypot(q.X[q.N - 1] - ex, q.Z[q.N - 1] - ez);
      if (ds <= de) out.push({ q, idx: 0, dir: 1 }); else out.push({ q, idx: q.N - 1, dir: -1 });
    }
    const bj = atEnd ? p.bigE : p.bigS;
    if (bj !== null && bj !== undefined) { out.push({ q: big, idx: bj, dir: 1 }); out.push({ q: big, idx: bj, dir: -1 }); }
    // anslutning mitt på en annan väg (korsning): åt båda hållen
    if (atEnd && p.joinE) {
      const q = loadPiece(p.joinE.id);
      if (q) { const ii = Math.min(q.N - 1, p.joinE.i); out.push({ q, idx: ii, dir: 1 }); out.push({ q, idx: ii, dir: -1 }); }
    }
    return out;
  }
  const S = {}, S2 = {};
  function headingOf(p, f, dir) { return p.sample(f, S).heading + (dir < 0 ? Math.PI : 0); }
  // vart en väg leder (vinkel i förhållande till färdriktningen), mätt 80 m in på vägen
  function relOf(c, travel) {
    const a = c.q.sample(c.idx, S), ax = a.x, az = a.z;
    const b = c.q.sample(c.idx + c.dir * 40, S2);
    return wrap(bearing(ax, az, b.x, b.z) - travel);
  }

  // ---------- start: på en sparad väg om det finns en nära, annars en ny ----------
  let sx = start.x, sz = start.z;
  const nearBigStart = nearestBig(sx, sz, 250, 2);
  for (let k = 0; k < 200 && nearBigStart === null && land(sx, sz) < 3; k++) { sx += (HOME.x - sx) * 0.05; sz += (HOME.z - sz) * 0.05; }
  streamRoads(sx, sz);
  if (nearBigStart !== null) {
    // nära Stora vägen: börja på den, i den riktning som passar bäst
    const fwd = Math.abs(wrap(headingOf(big, nearBigStart, 1) - heading)), back = Math.abs(wrap(headingOf(big, nearBigStart, -1) - heading));
    net.cur = big; net.idx = nearBigStart; net.dir = fwd <= back ? 1 : -1;
  } else {
    const n = nearestRoad(sx, sz, 80);
    if (n.piece) {
      const q = n.piece, pr = q.project(sx, sz, n.i, 30);
      const fwd = Math.abs(wrap(headingOf(q, pr.i, 1) - heading)), back = Math.abs(wrap(headingOf(q, pr.i, -1) - heading));
      net.cur = q; net.idx = pr.i; net.dir = fwd <= back ? 1 : -1;
    } else {
      const g = grow(sx, sz, heading, 0, 420, R, target, target ? 0.15 : 0);
      net.cur = newPiece(g.pts, Math.max(1.4, baseH(sx, sz)), {});
      persist(net.cur);
    }
  }

  function descendFront(p, dir, depth, out) {
    // ändpunkten framåt i färdriktningen och vägarna där
    const atEnd = dir > 0;
    out.push({ p, atEnd });
    if (depth <= 0) return;
    for (const c of continuations(p, atEnd)) if (!c.q.big) descendFront(c.q, c.dir, depth - 1, out);
  }

  // ---------- uppdatera utifrån spelarens position ----------
  function update(px, pz, playerHeading, dt = 0, steer = 0) {
    let cur = net.cur;
    net.turned = 0;
    net.switchT -= dt;
    streamRoads(px, pz);
    let pr = cur.project(px, pz, net.idx, 14);
    net.idx = pr.i; net.lat = pr.lat * net.dir;
    net.atEnd = false;
    // vid en ändpunkt: fortsätt på den väg som bäst stämmer med min riktning
    const atEndPt = net.dir > 0 ? net.idx >= cur.N - 1.05 : net.idx <= 0.05;
    if (atEndPt) {
      let cands = continuations(cur, net.dir > 0);
      if (!cands.length && !cur.big && !(cur.slip && net.dir > 0)) { spawnAt(cur, net.dir > 0); cands = continuations(cur, net.dir > 0); }
      if (cands.length) {
        // välj väg efter hur man styr: höger = vägen längst till höger, vänster = längst till vänster, annars rakast
        const travel = headingOf(cur, net.idx, net.dir);
        for (const c of cands) c.rel = relOf(c, travel);
        let best = cands[0];
        if (steer > 0.3) best = cands.reduce((a, c) => (c.rel < a.rel ? c : a));
        else if (steer < -0.3) best = cands.reduce((a, c) => (c.rel > a.rel ? c : a));
        else best = cands.reduce((a, c) => (Math.abs(c.rel) < Math.abs(a.rel) ? c : a));
        net.turned = Math.abs(wrap(headingOf(best.q, best.idx, best.dir) - travel));
        cur = best.q; net.dir = best.dir;
        pr = cur.project(px, pz, best.idx, 12); net.idx = pr.i; net.lat = pr.lat * net.dir;
        net.forkFrom = { x: px, z: pz, siblings: cands.filter((c) => !c.q.big && c.dir === best.dir && c.idx === best.idx).map((c) => c) };
      } else net.atEnd = true;
    }
    // strax efter en delning: byt till syskongrenen man ligger närmast
    if (net.forkFrom && Math.hypot(px - net.forkFrom.x, pz - net.forkFrom.z) < 200) {
      for (const c of net.forkFrom.siblings) {
        if (c.q === cur || !pieces.has(c.q)) continue;
        const q = c.q.project(px, pz, c.idx, 120);
        if (Math.abs(q.lat) < Math.abs(net.lat) - 0.01) { cur = c.q; net.idx = q.i; net.lat = q.lat * c.dir; net.dir = c.dir; }
      }
    }
    // korsningar: står man på en annan väg och styr åt dess håll byter man väg
    if (net.switchT <= 0) {
      const n = nearestRoad(px, pz, 12, cur);
      if (n.piece) {
        const q = n.piece, qp = q.project(px, pz, n.i, 8);
        if (Math.abs(qp.lat) < q.hw - 0.4) {
          let bestDir = 1, bestA = Infinity;
          for (const d of [1, -1]) { const a = Math.abs(wrap(playerHeading - headingOf(q, qp.i, d))); if (a < bestA) { bestA = a; bestDir = d; } }
          const curA = Math.abs(wrap(playerHeading - headingOf(cur, net.idx, net.dir)));
          if (bestA < curA - 0.08 && bestA < 1.2) { cur = q; net.idx = qp.i; net.dir = bestDir; net.lat = qp.lat * bestDir; net.switchT = 1.5; }
        }
      }
    }
    net.cur = cur;
    net.onBig = cur.big;

    // växa: vägar framför i färdriktningen, två led fram (med tak så att det aldrig skenar)
    if (!cur.big) {
      const front = [];
      descendFront(cur, net.dir, 2, front);
      for (const { p, atEnd } of front) {
        if (pieces.size > 90) break;
        const i = atEnd ? p.N - 1 : 0;
        if (Math.hypot(p.X[i] - px, p.Z[i] - pz) < 900 && !continuations(p, atEnd).length && !(p.slip && atEnd)) spawnAt(p, atEnd);
      }
    } else {
      const SP = 300; // en sidoväg ungefär var 600:e meter
      for (let k = 1; k <= 3; k++) {
        const j = Math.round((net.idx + net.dir * k * SP / 2) / SP) * SP;
        if (j <= 0 || j >= big.N - 1 || store.side.includes(j)) continue;
        store.side.push(j);
        spawnSide(j, net.dir);
      }
    }
    return net;
  }

  function roadHere(out) {
    net.cur.sample(net.idx, out);
    if (net.dir < 0) out.heading += Math.PI;
    out.hw = net.cur.hw; out.lat = net.lat; out.piece = net.cur;
    return out;
  }
  function roadAhead(meters, out) { return net.cur.sample(net.idx + net.dir * meters / STEP, out); }

  // nästa delning framför (för meddelande)
  function nextFork() {
    const c = net.cur;
    if (c.big) return null;
    const conts = continuations(c, net.dir > 0).filter((x) => !x.q.big || x.dir === 1);
    if (conts.length < 1) return null;
    const dist = (net.dir > 0 ? c.N - 1 - net.idx : net.idx) * STEP;
    const options = continuations(c, net.dir > 0), travel = headingOf(c, net.idx, net.dir);
    for (const o of options) o.rel = relOf(o, travel);
    return { piece: c, atEnd: net.dir > 0, dist, options };
  }

  function disposeAll() { for (const p of [...pieces]) p.unload(); }

  // fri körning (motorcykel, båt i vatten): ladda vägar runt omkring men följ ingen väg
  function stream(px, pz) { streamRoads(px, pz); }
  // hoppa upp på närmaste väg (t.ex. när båten kör upp på land vid en väg)
  function attach(px, pz, heading, maxD = 10) {
    const n = nearestRoad(px, pz, maxD);
    if (!n.piece || n.d > maxD) return false;
    const q = n.piece, pr = q.project(px, pz, n.i, 30);
    const fwd = Math.abs(wrap(headingOf(q, pr.i, 1) - heading)), back = Math.abs(wrap(headingOf(q, pr.i, -1) - heading));
    net.cur = q; net.idx = pr.i; net.dir = fwd <= back ? 1 : -1; net.lat = pr.lat * net.dir; net.switchT = 1; net.forkFrom = null;
    return true;
  }

  // ställ spelaren på Stora vägen (efter en strid)
  function placeOnBig(i, dir) { net.cur = big; net.idx = i; net.dir = dir; net.switchT = 1; net.forkFrom = null; }

  // var på stora vägen är en punkt (index), och hur långt längs stigen
  function bigIndexNear(x, z, maxD = 80) { return nearestBig(x, z, maxD, 2); }

  return {
    seed, pieces, net, big, update, roadHere, roadAhead, nextFork, nearestRoad, terrainH, shapeH, disposeAll,
    continuations, bigIndexNear, placeOnBig, sea, seaIndexNear, stream, attach, flush: () => saveRoadStore(store, true),
  };
}
