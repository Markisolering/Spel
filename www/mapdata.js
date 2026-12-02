// Öns gemensamma data: höjder, terräng och vättarnas stig.
// Används både av världskartan (ui-map.js) och av skejtvärlden (world.js),
// så att de visar exakt samma ö. Kartan ser alltid likadan ut (fast frö).
import { rng } from './textures.js';

export const COLS = 14, ROWS = 24, CELL = 54, MARGIN = 26;
export const M_PER_CELL = 1000; // en ruta på kartan = 1000 x 1000 meter i skejtvärlden
export const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const cellName = (c, r) => `${LETTERS[c]}${r + 1}`;
export const parseCell = (k) => ({ c: LETTERS.indexOf(k[0]), r: Number(k.slice(1)) - 1 });

// ---------------- Terräng ----------------
export const TERRAIN = {
  deep: { name: 'Djuphav', color: '#5f9fd0', water: true },
  sea: { name: 'Hav', color: '#86bde0', water: true },
  beach: { name: 'Strand', color: '#ecd9a0' },
  grass: { name: 'Äng', color: '#a9c96a' },
  forest: { name: 'Skog', color: '#6f9f4a' },
  hills: { name: 'Kullar', color: '#9fae62' },
  mountain: { name: 'Berg', color: '#b5a68a' },
  peak: { name: 'Bergstopp', color: '#e9e4dc' },
  birch: { name: 'Björkskog', color: '#93c45e' },
  flowers: { name: 'Blomsteräng', color: '#c9aede' },
  swamp: { name: 'Våtmark', color: '#7f9a6c' },
};
export function makeNoise(seed) {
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
export const noise = makeNoise(7171), noise2 = makeNoise(9393), noise3 = makeNoise(5151);
export const W = COLS * CELL, H = ROWS * CELL;
// ön ritades för 20 rader; kartan är längre nedåt (mer hav) men ön ska se likadan ut
const HI = 20 * CELL;
export function height(px, py) {
  const x = px / W, y = py / HI;
  let h = 0, amp = 0.55, f = 3;
  for (let o = 0; o < 5; o++) { h += noise(x * f * 1.4 + o * 13, y * f + o * 7) * amp; amp *= 0.5; f *= 2; }
  const d1 = Math.hypot((x - 0.45) * 1.25, (y - 0.56) * 0.95);
  const d2 = Math.hypot((x - 0.8) * 1.6, (y - 0.16) * 1.6);
  const island = Math.max(1 - d1 * 1.9, 0.75 - d2 * 3.2);
  return h * 0.75 + island * 0.6 - 0.25;
}
export function terrainAt(h, px, py) {
  if (h < 0.2) return 'deep';
  if (h < 0.32) return 'sea';
  if (h < 0.35) return 'beach';
  if (h > 0.74) return 'peak';
  if (h > 0.62) return 'mountain';
  if (h > 0.52) return 'hills';
  const n3 = noise3((px / W) * 11, (py / HI) * 15);
  if (noise2((px / W) * 9, (py / HI) * 13) > 0.55) return n3 > 0.6 ? 'birch' : 'forest';
  if (n3 > 0.68) return 'flowers';
  if (h < 0.43 && n3 < 0.3) return 'swamp';
  return 'grass';
}

// ---------------- Tornplatser: fyra per ruta ----------------
// Tornets nyckel är "E9:2" = ruta E9, plats 2 (0 uppe till vänster, 1 uppe till höger, 2 nere till vänster, 3 nere till höger)
export const QOFF = [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]];
export const QNAME = ['uppe till vänster', 'uppe till höger', 'nere till vänster', 'nere till höger'];
export function towerXY(key) {
  const [cell, qs] = String(key).split(':');
  const { c, r } = parseCell(cell);
  const q = Number(qs) || 0;
  return { c, r, q, cell, x: c + QOFF[q][0], y: r + QOFF[q][1] };
}

// ---------------- Städer ----------------
export const TOWNS = [
  { name: 'Hamnstad', c: 9, r: 11 },
  { name: 'Ängby', c: 4, r: 15 },
  { name: 'Skogsby', c: 3, r: 6 },
  { name: 'Öby', c: 10, r: 3 },
];
const cellTerrain = [];
for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
  const px = (c + 0.5) * CELL, py = (r + 0.5) * CELL;
  cellTerrain.push(terrainAt(height(px, py), px, py));
}
export const terrainOf = (c, r) => cellTerrain[r * COLS + c];
export const isWater = (c, r) => !!TERRAIN[terrainOf(c, r)].water;
export const inside = (c, r) => c >= 0 && r >= 0 && c < COLS && r < ROWS;

// ---------------- Stigen: från en strand till Hemmet ----------------
export const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
// Kartan är alltid densamma, så stigen får fasta vägpunkter (kolumn, rad från 0) som
// får den att slingra sig i sicksack över ön: från norra stranden ner till Hemmet.
export const WAYPOINTS = [[5, 4], [2, 5], [2, 7], [7, 7], [7, 9], [2, 9], [2, 11], [9, 11], [9, 13], [2, 13], [3, 15], [8, 15]];
export const PATH = (() => {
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
  // sjövägen: vättarna kommer från öppet hav och simmar in till landstigningen
  // (åt det håll där det finns mest öppet vatten)
  let seaCells = [];
  for (const [dc, dr] of N4) {
    const run = [];
    for (let k = 1, cc = start.c, rr = start.r; k <= 5; k++) {
      cc += dc; rr += dr;
      if (!inside(cc, rr) || !isWater(cc, rr)) break;
      run.unshift({ c: cc, r: rr });
    }
    if (run.length > seaCells.length) seaCells = run;
  }
  if (!seaCells.length) seaCells = [start];
  const pts = [...seaCells.map((p) => ({ x: p.c + 0.5, y: p.r + 0.5 })), ...cells.map((p) => ({ x: p.c + 0.5, y: p.r + 0.5 }))];
  const seg = [0];
  for (let i = 1; i < pts.length; i++) seg.push(seg[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const landIdx = seaCells.length;
  return { pts, seg, len: seg[seg.length - 1], cells, seaCells, landIdx, home, set: new Set([...cells, ...seaCells].map((p) => cellName(p.c, p.r))) };
})();
export function pathPos(d, out) {
  let i = 1;
  while (i < PATH.pts.length - 1 && PATH.seg[i] < d) i++;
  const a = PATH.pts[i - 1], b = PATH.pts[i];
  const t = Math.max(0, Math.min(1, (d - PATH.seg[i - 1]) / (PATH.seg[i] - PATH.seg[i - 1] || 1)));
  out.x = a.x + (b.x - a.x) * t; out.y = a.y + (b.y - a.y) * t;
  return out;
}
export const homeKey = () => cellName(PATH.home.c, PATH.home.r);
export const buildable = (c, r) => !PATH.set.has(cellName(c, r)) && terrainOf(c, r) !== 'peak';
// Garage (där motorfordonen står): i Hemmet, Skogsby och Hamnstad
export const GARAGES = [
  { id: 'home', name: 'Hemmet', get c() { return PATH.home.c; }, get r() { return PATH.home.r; }, dx: 0.3, dy: -0.25 },
  { id: 'skog', name: 'Skogsby', c: 3, r: 6, dx: 0.3, dy: 0.25 },
  { id: 'hamn', name: 'Hamnstad', c: 9, r: 11, dx: 0.3, dy: 0.25 },
];
export const garageXY = (gar) => ({ x: gar.c + 0.5 + gar.dx, y: gar.r + 0.5 + gar.dy });
export const garageNear = (px, py, radius = 0.45) => GARAGES.find((gar) => { const p = garageXY(gar); return Math.hypot(p.x - px, p.y - py) < radius; }) || null;
export const townAt = (cx, cy, radius = 0.7) => TOWNS.find((t) => Math.hypot(t.c + 0.5 - cx, t.r + 0.5 - cy) < radius) || null;
