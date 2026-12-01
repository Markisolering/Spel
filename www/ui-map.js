// Världskartan: en fiktiv ö-värld i rutnät. Tryck på en ruta för att se den och
// köpa något att placera där för poängen. Kartan ser alltid likadan ut (fast frö).
import { rng } from './textures.js';
import { saveProgress } from './skills.js';

export const COLS = 14, ROWS = 20, CELL = 54, MARGIN = 26;
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const cellName = (c, r) => `${LETTERS[c]}${r + 1}`;

// Saker att köpa. EXEMPEL tills vi bestämmer vad som ska finnas på kartan.
export const MAP_ITEMS = [
  { id: 'flag', name: 'Flagga', icon: '🚩', cost: 20, on: 'land' },
  { id: 'tree', name: 'Träd', icon: '🌳', cost: 40, on: 'land' },
  { id: 'house', name: 'Hus', icon: '🏠', cost: 100, on: 'land' },
  { id: 'boat', name: 'Båt', icon: '⛵', cost: 60, on: 'sea' },
];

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

// ---------- terräng (brus) ----------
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

// höjd 0..1 i kartkoordinater (px)
function height(px, py) {
  const x = px / W, y = py / H;
  let h = 0, amp = 0.55, f = 3;
  for (let o = 0; o < 5; o++) { h += noise(x * f * 1.4 + o * 13, y * f + o * 7) * amp; amp *= 0.5; f *= 2; }
  // en stor ö med en mindre ö i nordost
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

// terräng per ruta (mitten av rutan)
const cellTerrain = [];
for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
  const px = (c + 0.5) * CELL, py = (r + 0.5) * CELL;
  cellTerrain.push(terrainAt(height(px, py), px, py));
}
export const terrainOf = (c, r) => cellTerrain[r * COLS + c];

// ---------- rita kartan (en gång) ----------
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
    // skuggning från nordväst (ljus uppe till vänster)
    const dx = hs[Math.min(i + 1, hs.length - 1)] - h, dy = hs[Math.min(i + W, hs.length - 1)] - h;
    const shade = TERRAIN[t].water ? 0 : Math.max(-0.25, Math.min(0.25, -(dx + dy) * 60));
    // papper: lite brus
    const n = (Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1 * 0.04;
    const k = 1 + shade + n;
    // kustlinje (bläck)
    const coast = (h >= 0.32) !== (hs[Math.min(i + 1, hs.length - 1)] >= 0.32) || (h >= 0.32) !== (hs[Math.min(i + W, hs.length - 1)] >= 0.32);
    if (coast) { R = 60; G = 55; B = 50; } else { R *= k; G *= k; B *= k; }
    // vågstreck i havet
    if (TERRAIN[t].water && !coast && (y % 9 === 0) && ((x + Math.floor(y / 9) * 17) % 26 < 7)) { R += 25; G += 25; B += 25; }
    img.data.set([R, G, B, 255], i * 4);
  }
  g.putImageData(img, 0, 0);
  // symboler: träd och berg
  const r = rng(55);
  for (let i = 0; i < 2600; i++) {
    const x = r() * W, y = r() * H, t = terrainAt(height(x, y), x, y);
    if (t === 'forest') {
      g.fillStyle = '#4c7f33'; g.strokeStyle = '#2f4a22'; g.lineWidth = 1;
      g.beginPath(); g.arc(x, y, 3.2, 0, Math.PI * 2); g.fill(); g.stroke();
    } else if ((t === 'mountain' || t === 'peak') && r() < 0.5) {
      g.strokeStyle = '#5a4c3a'; g.lineWidth = 1.4; g.fillStyle = t === 'peak' ? '#ffffff' : '#cbbd9f';
      g.beginPath(); g.moveTo(x - 7, y + 5); g.lineTo(x, y - 7); g.lineTo(x + 7, y + 5); g.closePath(); g.fill(); g.stroke();
    }
  }
  baseCanvas = c;
}

export function createWorldMap({ scroller, panel, progress, onChange }) {
  const canvas = document.createElement('canvas');
  canvas.className = 'wmap';
  scroller.innerHTML = '';
  scroller.appendChild(canvas);
  let sel = null;

  function draw() {
    if (!baseCanvas) paintBase();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const TW = W + MARGIN, TH = H + MARGIN;
    canvas.width = TW * dpr; canvas.height = TH * dpr;
    canvas.style.width = `${TW}px`; canvas.style.height = `${TH}px`;
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#efe3c4'; g.fillRect(0, 0, TW, TH);
    g.drawImage(baseCanvas, MARGIN, MARGIN);
    // rutnät
    g.strokeStyle = 'rgba(70, 55, 35, 0.35)'; g.lineWidth = 1;
    for (let c = 0; c <= COLS; c++) { g.beginPath(); g.moveTo(MARGIN + c * CELL + 0.5, MARGIN); g.lineTo(MARGIN + c * CELL + 0.5, TH); g.stroke(); }
    for (let r = 0; r <= ROWS; r++) { g.beginPath(); g.moveTo(MARGIN, MARGIN + r * CELL + 0.5); g.lineTo(TW, MARGIN + r * CELL + 0.5); g.stroke(); }
    g.fillStyle = '#5a4630'; g.font = '600 13px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let c = 0; c < COLS; c++) g.fillText(LETTERS[c], MARGIN + (c + 0.5) * CELL, MARGIN / 2);
    for (let r = 0; r < ROWS; r++) g.fillText(String(r + 1), MARGIN / 2, MARGIN + (r + 0.5) * CELL);
    // placerade saker
    g.font = '28px system-ui, sans-serif';
    for (const [key, id] of Object.entries(progress.map)) {
      const item = MAP_ITEMS.find((m) => m.id === id);
      const c = LETTERS.indexOf(key[0]), r = Number(key.slice(1)) - 1;
      if (item) g.fillText(item.icon, MARGIN + (c + 0.5) * CELL, MARGIN + (r + 0.5) * CELL + 1);
    }
    // vald ruta
    if (sel) {
      g.strokeStyle = '#ff8a1f'; g.lineWidth = 3;
      g.strokeRect(MARGIN + sel.c * CELL + 1.5, MARGIN + sel.r * CELL + 1.5, CELL - 3, CELL - 3);
    }
  }

  function renderPanel() {
    if (!sel) { panel.innerHTML = '<p class="spanel-hint">Tryck på en ruta på kartan.</p>'; return; }
    const key = cellName(sel.c, sel.r), t = terrainOf(sel.c, sel.r), water = !!TERRAIN[t].water;
    const placed = MAP_ITEMS.find((m) => m.id === progress.map[key]);
    let html = `<div class="spanel-head"><span class="spanel-icon">${placed ? placed.icon : water ? '🌊' : '🗺️'}</span>
      <div><strong>Ruta ${key}</strong><div class="spanel-lvl">${TERRAIN[t].name}</div></div></div>`;
    if (placed) html += `<p>Här står: ${placed.name}.</p><button class="btn btn-ghost" data-remove>Ta bort</button>`;
    else {
      const items = MAP_ITEMS.filter((m) => (m.on === 'sea') === water);
      html += `<p>Köp något att placera här:</p><div class="shop">` + items.map((m) =>
        `<button class="shop-item" data-buy="${m.id}" ${progress.points >= m.cost ? '' : 'disabled'}>
          <span>${m.icon}</span><strong>${m.name}</strong><small>${m.cost} p</small></button>`).join('') + '</div>';
    }
    panel.innerHTML = html;
    panel.querySelectorAll('[data-buy]').forEach((b) => b.addEventListener('click', () => {
      const m = MAP_ITEMS.find((x) => x.id === b.dataset.buy);
      if (!m || progress.points < m.cost) return;
      progress.points -= m.cost;
      progress.map[key] = m.id;
      saveProgress(progress);
      onChange && onChange();
      draw(); renderPanel();
    }));
    const rm = panel.querySelector('[data-remove]');
    rm && rm.addEventListener('click', () => { delete progress.map[key]; saveProgress(progress); draw(); renderPanel(); });
  }

  canvas.addEventListener('click', (ev) => {
    const rect = canvas.getBoundingClientRect();
    const c = Math.floor((ev.clientX - rect.left - MARGIN) / CELL), r = Math.floor((ev.clientY - rect.top - MARGIN) / CELL);
    if (c < 0 || r < 0 || c >= COLS || r >= ROWS) return;
    sel = { c, r };
    draw(); renderPanel();
  });

  return {
    render() {
      draw(); renderPanel();
      // börja med kartans mitt i bild
      if (!scroller.dataset.centered) {
        scroller.dataset.centered = '1';
        scroller.scrollLeft = (W + MARGIN - scroller.clientWidth) / 2;
        scroller.scrollTop = (H + MARGIN - scroller.clientHeight) / 2;
      }
    },
  };
}
