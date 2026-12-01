// Sparade vägar. Varje väg som byggs i skejtvärlden blir permanent och sparas här,
// så att vägnätet växer mellan rundorna och kan ritas på världskartan.
// Punkterna sparas glest (var 6:e meter) och kompakt (heltal i decimeter, som skillnader).
const KEY = 'spel.roads';

export function loadRoadStore() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s && s.v === 2) return s; // version 2: städat vägnät (äldre vägar slängs en gång)
  } catch { /* ignoreras */ }
  return { v: 2, next: 1, pieces: {}, side: [] };
}

let saveTimer = 0;
export function saveRoadStore(store, now = false) {
  const write = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* fullt eller privat läge */ } };
  clearTimeout(saveTimer);
  if (now) write(); else saveTimer = setTimeout(write, 400);
}

// Packa punkter: x, z och y i decimeter, var "every":e punkt, som skillnader
export function encodePoints(X, Z, Y, N, every = 3) {
  const idx = [];
  for (let i = 0; i < N - 1; i += every) idx.push(i);
  idx.push(N - 1);
  const out = [];
  let px = 0, pz = 0, py = 0;
  for (const i of idx) {
    const x = Math.round(X[i] * 10), z = Math.round(Z[i] * 10), y = Math.round(Y[i] * 10);
    out.push(x - px, z - pz, y - py);
    px = x; pz = z; py = y;
  }
  return out.join(',');
}

export function decodePoints(str) {
  const v = str.split(',').map(Number), pts = [];
  let x = 0, z = 0, y = 0;
  for (let i = 0; i + 2 < v.length; i += 3) {
    x += v[i]; z += v[i + 1]; y += v[i + 2];
    pts.push({ x: x / 10, z: z / 10, y: y / 10 });
  }
  return pts;
}

// Gles lista med polylinjer (för att rita vägarna på kartan)
export function roadPolylines(store) {
  return Object.values(store.pieces).map((p) => decodePoints(p.p));
}
