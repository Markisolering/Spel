// Skejtspelet: åk genom ett slumpat kustlandskap där vägen delar sig mot staden,
// krönet, stranden eller fortsätter längs kusten. Varje start blir olika.
// Styrning: ◀ ▶ (eller svep / piltangenter) för att svänga,
//           Hoppa (eller tryck på skärmen / mellanslag) för att hoppa.
import * as THREE from './vendor/three.min.js';
import { rng, makeCanvas, toonRamp, detailTexture, roadTexture, wallTexture, tuftTexture } from './textures.js';
import { outlineMaterial, addOutline } from './outline.js';
import { createSky } from './sky.js';
import { createRider } from './rider.js';
import { createPost } from './post.js';
import { createWorld, HW, BIG_HW, FLAT, STEP, REGION_LABEL, regionAt, baseH, makeDepthTexture, HOME, townAt } from './world.js';
import { M_PER_CELL, parseCell, COLS, ROWS, PATH, towerXY } from './mapdata.js';
import { garageOf, selectedVehicle, canStart, renderGarage, ecoFactor, tankSize } from './garage.js';
import { fmtDist, isSeaTower, setMapStyle } from './ui-map.js';
import { loadRoadStore } from './roads.js';
let roadStore = null;
import { POINTS_PER_METER, loadProgress, saveProgress, effects, weaponOf } from './skills.js';
import { createSkillTree } from './ui-skills.js';
import { createWorldMap } from './ui-map.js';

// ============================================================
//  Inställningar (lätta att skruva på)
// ============================================================
const CFG = {
  startSpeed: 18,          // knuffen man får när rundan börjar (m/s)
  rollFriction: 0.25,      // rullmotstånd (m/s²) – minskas av färdigheten Bättre hjul
  drag: 0.0012,            // luftmotstånd
  maxKickSpeed: 24,        // skjut hjälper bara upp till den här farten
  maxSpeed: 40,
  gravity: 28,
  jumpSpeed: 10,
  maxTurn: 0.45,           // största vinkel (radianer) ut från vägens riktning
  slopeEffect: 10,         // hur mycket backar påverkar farten (≈ tyngdkraften)
};

// Ny slumpad värld vid varje start
let SEED = (Math.random() * 0xffffffff) >>> 0;
const SEED_TILES = 99173; // saker på marken ser alltid likadana ut på samma plats
let world = null;     // skapas när man vet var man står (se startRun)

// ============================================================
//  Grundläggande three.js-uppsättning
// ============================================================
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog('#c4def7', 160, 1700);
const camera = new THREE.PerspectiveCamera(65, 1, 0.3, 9000);

const ramp = toonRamp([125, 200, 255]);
const toon = (color, extra = {}) => new THREE.MeshToonMaterial({ color, gradientMap: ramp, ...extra });

scene.add(new THREE.HemisphereLight('#cfe6ff', '#7d9150', 1.25));
const sun = new THREE.DirectionalLight('#fff1d8', 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 220 });
sun.shadow.bias = -0.0006;
scene.add(sun, sun.target);
const SUN_OFFSET = new THREE.Vector3(-35, 70, 25);

const sky = createSky();
scene.add(sky);

// ============================================================
//  Havet: grunt turkost vid stranden, skum, glitter och djupblått längre ut.
//  Djupet kommer från en textur som räknas fram ur kartan.
// ============================================================
const depthMap = makeDepthTexture();
const seaMat = new THREE.ShaderMaterial({
  fog: false,
  uniforms: {
    time: { value: 0 },
    depthTex: { value: depthMap.tex },
    depthBounds: { value: depthMap.bounds },
    shallow: { value: new THREE.Color('#43c6d6') },
    mid: { value: new THREE.Color('#1f86d8') },
    deep: { value: new THREE.Color('#0d52b8') },
    far: { value: new THREE.Color('#2f78cc') },
    foam: { value: new THREE.Color('#ffffff') },
  },
  vertexShader: `
    varying vec3 vW;
    void main() {
      vec4 w = modelMatrix * vec4(position, 1.0);
      vW = w.xyz;
      gl_Position = projectionMatrix * viewMatrix * w;
    }`,
  fragmentShader: `
    uniform float time;
    uniform sampler2D depthTex;
    uniform vec4 depthBounds;
    uniform vec3 shallow, mid, deep, far, foam;
    varying vec3 vW;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    void main() {
      vec2 uv = (vW.xz - depthBounds.xy) / depthBounds.zw;
      float depth = (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) ? 25.0 : texture2D(depthTex, uv).r * 30.0 - 5.0;
      float dist = length(vW.xz - cameraPosition.xz);
      vec3 c = mix(shallow, mid, smoothstep(0.5, 5.0, depth));
      c = mix(c, deep, smoothstep(5.0, 13.0, depth));
      float w = sin(vW.z * 0.09 + sin(vW.x * 0.03) * 3.0 + time * 0.6) * sin(vW.x * 0.05 - time * 0.4);
      c += smoothstep(0.6, 1.0, w) * 0.06 * (1.0 - smoothstep(200.0, 900.0, dist));
      float edge = depth + 0.35 * sin(time * 1.4 + vW.x * 0.25 + vW.z * 0.17);
      float f = 1.0 - smoothstep(0.15, 0.7, edge);
      float line = 1.0 - smoothstep(0.0, 0.18, abs(depth - (1.6 + 0.6 * sin(time * 0.9 + vW.z * 0.05))));
      c = mix(c, foam, clamp(f + line * 0.6, 0.0, 1.0) * (1.0 - smoothstep(300.0, 1200.0, dist)));
      vec2 cell = floor(vW.xz * 0.7 + vec2(time * 0.7, time * 0.3));
      float s = step(0.992, hash(cell)) * (1.0 - smoothstep(60.0, 500.0, dist));
      c = mix(c, vec3(1.0), s * 0.9);
      c = mix(c, far, smoothstep(700.0, 5000.0, dist));
      gl_FragColor = vec4(c, 1.0);
      #include <colorspace_fragment>
    }`,
});
const sea = new THREE.Mesh(new THREE.PlaneGeometry(16000, 16000).rotateX(-Math.PI / 2), seaMat);
sea.frustumCulled = false;
scene.add(sea);

// ============================================================
//  Terräng: ett detaljerat rutnät nära och ett grövre långt bort.
//  Höjder och färger kommer från kartan; vägarna formar marken (skärningar, vallar).
// ============================================================
const terrainMat = toon('#ffffff', { vertexColors: true, map: detailTexture() });
const C = (c) => new THREE.Color(c);
const PAL = {
  sand: C('#f3e2b0'), wetSand: C('#d9c48e'),
  meadow: C('#b2d65a'), meadow2: C('#94c84a'), meadowDark: C('#6aa438'), dry: C('#cdd36c'), flower: C('#f4e66a'),
  verge: C('#a9c955'), village: C('#86b64a'), yard: C('#ddd3a8'),
  forest: C('#4f7f30'), forestDark: C('#3d6a28'), hills: C('#a2c25a'), hillsDry: C('#c4c46c'),
  rock: C('#9b968a'), rockDark: C('#7d786e'), snow: C('#f4f6f8'),
  birch: C('#a3cf62'), swamp: C('#7d9460'), swampDark: C('#5f7448'), pond: C('#5d8fa8'),
  lavender: C('#a77fd0'), poppy: C('#e0553c'),
};
const tmpC = new THREE.Color();

function terrainColor(x, z, h, d, reg) {
  if (h < 0.2) return tmpC.copy(PAL.wetSand);
  if (h < 2.6 || reg === 'beach' || reg === 'sea' || reg === 'deep') return tmpC.copy(PAL.sand);
  if (d < FLAT + 1.5) return tmpC.copy(PAL.verge);
  const n1 = 0.5 + 0.5 * Math.sin(x * 0.021 + Math.cos(z * 0.017) * 2.0) * Math.cos(z * 0.019 - x * 0.011);
  const n2 = 0.5 + 0.5 * Math.sin(x * 0.13 + Math.cos(z * 0.11) * 2.5) * Math.cos(z * 0.09 + x * 0.05);
  if (reg === 'peak' || h > 150) {
    tmpC.copy(PAL.rock).lerp(PAL.rockDark, n1);
    if (h > 150 + n2 * 14) tmpC.copy(PAL.snow);
    return tmpC;
  }
  if (reg === 'mountain') return tmpC.copy(PAL.rock).lerp(PAL.rockDark, n1).lerp(PAL.hills, Math.max(0, 0.5 - n2) * 0.8);
  if (reg === 'forest') return tmpC.copy(PAL.forest).lerp(PAL.forestDark, n1);
  if (reg === 'birch') return tmpC.copy(PAL.birch).lerp(PAL.meadowDark, n1 * 0.45);
  if (reg === 'swamp') { tmpC.copy(PAL.swamp).lerp(PAL.swampDark, n1); if (n2 > 0.7) tmpC.lerp(PAL.pond, 0.85); return tmpC; }
  if (reg === 'flowers') {
    // blomsteräng: rader av lavendel och vallmo
    tmpC.copy(PAL.meadow).lerp(PAL.meadow2, n1);
    const row = Math.sin(x * 0.5 + Math.sin(z * 0.01) * 4);
    if (row > 0.35) tmpC.lerp(n2 > 0.5 ? PAL.lavender : PAL.poppy, 0.75);
    return tmpC;
  }
  if (reg === 'hills') return tmpC.copy(PAL.hills).lerp(PAL.hillsDry, n1).lerp(PAL.meadowDark, Math.max(0, n2 - 0.6));
  // ängar (och byn): ljust gröna med fläckar och gula blommor
  tmpC.copy(PAL.meadow).lerp(PAL.meadow2, n1).lerp(PAL.meadowDark, Math.max(0, n2 - 0.5) * 0.9);
  if (n1 < 0.22) tmpC.lerp(PAL.dry, (0.22 - n1) * 2.5);
  if (Math.sin(x * 1.7) * Math.sin(z * 1.9) > 0.93) tmpC.lerp(PAL.flower, 0.6);
  if (reg === 'village') { tmpC.lerp(PAL.village, 0.4); if (Math.sin(x * 0.31) * Math.sin(z * 0.29) > 0.55) tmpC.lerp(PAL.yard, 0.6); }
  return tmpC;
}

function makeTerrain(size, segs, far) {
  const geo = new THREE.PlaneGeometry(size, size, segs, segs).rotateX(-Math.PI / 2);
  const n = geo.attributes.position.count;
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  const mesh = new THREE.Mesh(geo, terrainMat);
  mesh.frustumCulled = false;
  mesh.userData = { size, segs, cell: size / segs, far, center: null, dist: new Float32Array(n), ry: new Float32Array(n) };
  scene.add(mesh);
  return mesh;
}
const nearTerrain = makeTerrain(640, 160, false);
const farTerrain = makeTerrain(3000, 150, true);
nearTerrain.receiveShadow = true;

function rebuildTerrain(mesh, cx, cz) {
  const U = mesh.userData, geo = mesh.geometry;
  const { size, segs, cell, far, dist, ry } = U;
  const n1 = segs + 1, x0 = cx - size / 2, z0 = cz - size / 2;
  dist.fill(1e9);
  // stämpla in vägarna: avstånd till närmaste vägpunkt och vägens höjd
  const R = FLAT + 28 + (far ? 24 : 4), rr = Math.ceil(R / cell);
  const every = far ? 5 : 2;
  for (const p of world.pieces) {
    const widen = p.hw - HW;
    for (const bx of p.boxes) {
      if (bx.x1 < x0 - R || bx.x0 > x0 + size + R || bx.z1 < z0 - R || bx.z0 > z0 + size + R) continue;
      for (let i = bx.a; i <= bx.b; i += every) {
        const px = p.X[i], pz = p.Z[i];
        if (px < x0 - R || px > x0 + size + R || pz < z0 - R || pz > z0 + size + R) continue;
        const ic = Math.round((px - x0) / cell), jc = Math.round((pz - z0) / cell);
        for (let j = Math.max(0, jc - rr); j <= Math.min(segs, jc + rr); j++) {
          const vz = z0 + j * cell - pz;
          for (let k = Math.max(0, ic - rr); k <= Math.min(segs, ic + rr); k++) {
            const vx = x0 + k * cell - px;
            const d = Math.sqrt(vx * vx + vz * vz) - widen;
            const idx = j * n1 + k;
            if (d < dist[idx]) { dist[idx] = d; ry[idx] = p.Y[i]; }
          }
        }
      }
    }
  }
  const pos = geo.attributes.position.array, col = geo.attributes.color.array, uv = geo.attributes.uv.array;
  for (let j = 0, idx = 0; j <= segs; j++) {
    const z = z0 + j * cell;
    for (let k = 0; k <= segs; k++, idx++) {
      const x = x0 + k * cell;
      const b = baseH(x, z);
      const d = dist[idx];
      let h = d < 1e8 ? world.shapeH(b, d, ry[idx]) : b;
      if (d < FLAT + cell * 1.6) h = Math.min(h, ry[idx] - 0.3);
      if (far) h = (d < 45 ? Math.min(h, ry[idx] - 2) : h) - 1.6;
      pos[idx * 3] = x; pos[idx * 3 + 1] = h; pos[idx * 3 + 2] = z;
      uv[idx * 2] = x / 7; uv[idx * 2 + 1] = z / 7;
      const c = terrainColor(x, z, h + (far ? 1.6 : 0), d, regionAt(x, z));
      col[idx * 3] = c.r; col[idx * 3 + 1] = c.g; col[idx * 3 + 2] = c.b;
    }
  }
  geo.attributes.position.needsUpdate = true;
  geo.attributes.color.needsUpdate = true;
  geo.attributes.uv.needsUpdate = true;
  geo.computeVertexNormals();
  U.center = { x: cx, z: cz };
}

let farDirty = false, farTimer = 0;
function updateTerrain(mesh, ahead, threshold, force) {
  const cell = mesh.userData.cell;
  const cx = Math.round((state.x - Math.sin(state.heading) * ahead) / cell) * cell;
  const cz = Math.round((state.z - Math.cos(state.heading) * ahead) / cell) * cell;
  const c = mesh.userData.center;
  if (force || !c || Math.hypot(cx - c.x, cz - c.z) > threshold) rebuildTerrain(mesh, cx, cz);
}

// ============================================================
//  Vägar: mesh per vägbit (stora vägen i bitar nära spelaren)
// ============================================================
const roadTex = roadTexture();
const roadMats = [0, 1, 2].map((i) => toon('#ffffff', { vertexColors: true, map: roadTex, polygonOffset: true, polygonOffsetFactor: -1 - i, polygonOffsetUnits: -2 - i * 2 }));
const bigRoadMat = toon('#ffffff', { vertexColors: true, map: roadTex, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
const ROAD_PROFILE = [
  [-HW - 0.55, 0.22, '#f1eee6', 'L'], [-HW, 0.22, '#e6e2d8', 'L'], [-HW, 0.02, '#ffffff', ''],
  [HW, 0.02, '#ffffff', ''], [HW, 0.12, '#e6e2d8', 'R'], [HW + 0.35, 0.12, '#f1eee6', 'R'],
];
const BIG_PROFILE = [
  [-BIG_HW - 0.8, 0.0, '#b39062', ''], [-BIG_HW, 0.05, '#d4b27c', ''], [BIG_HW, 0.05, '#d4b27c', ''], [BIG_HW + 0.8, 0.0, '#b39062', ''],
];
const PROFILE_COLORS = ROAD_PROFILE.map((p) => new THREE.Color(p[2]));
const BIG_COLORS = BIG_PROFILE.map((p) => new THREE.Color(p[2]));

function roadMesh(p, a, b) {
  const PROF = p.big ? BIG_PROFILE : ROAD_PROFILE, COLS_ = p.big ? BIG_COLORS : PROFILE_COLORS;
  const P = PROF.length, N = b - a + 1;
  const pos = new Float32Array(N * P * 3), uv = new Float32Array(N * P * 2), col = new Float32Array(N * P * 3), idx = [];
  // där vägen korsar en annan väg ritas den inte (Stora vägen och äldre vägar vinner),
  // annars sticker kantsten och betong upp ur den andra vägen
  const skip = new Uint8Array(N);
  if (!p.big) {
    const linked = new Set([...(p.s || []), ...(p.e || [])]);
    for (let r = 0; r < N; r++) {
      const i = a + r, n = world.nearestRoad(p.X[i], p.Z[i], 10, p);
      if (!n.piece || n.d > HW + 0.6) continue;
      const q = n.piece;
      if (linked.has(q.id) || (q.s || []).includes(p.id) || (q.e || []).includes(p.id)) continue; // ihopkopplade vid ändarna
      if (q.big || q.id < p.id) skip[r] = 1;
    }
  }
  for (let r = 0; r < N; r++) {
    const i = a + r, h = p.HD[i], nx = Math.cos(h), nz = -Math.sin(h);
    for (let k = 0; k < P; k++) {
      const [o, hgt, , side] = PROF[k];
      const curbOn = side === 'L' ? p.curbL[i] : side === 'R' ? p.curbR[i] : 1;
      const vI = r * P + k;
      pos[vI * 3] = p.X[i] + nx * o; pos[vI * 3 + 1] = p.Y[i] + (curbOn ? hgt : 0.02); pos[vI * 3 + 2] = p.Z[i] + nz * o;
      uv[vI * 2] = (o + p.hw) / (p.hw * 2); uv[vI * 2 + 1] = (i * STEP) / 14;
      const c = curbOn ? COLS_[k] : COLS_[2];
      col[vI * 3] = c.r; col[vI * 3 + 1] = c.g; col[vI * 3 + 2] = c.b;
      if (r < N - 1 && k < P - 1 && !skip[r] && !skip[r + 1]) { const A = vI, B = vI + 1, C2 = vI + P, D2 = C2 + 1; idx.push(A, B, C2, B, D2, C2); }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, p.big ? bigRoadMat : roadMats[p.sibIndex % 3]);
  mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}
// rondellens ö: gräs, kantsten och ett träd i mitten
const islands = new Map();
const islandGrass = toon('#7fb544'), islandCurb = toon('#e6e2d8');
function addIsland(p) {
  const k = `${Math.round(p.ra[0])},${Math.round(p.ra[1])}`;
  const it = islands.get(k);
  if (it) { it.n++; p.islandKey = k; return; }
  const g = new THREE.Group();
  const y = world.terrainH(p.ra[0], p.ra[1]);
  const curb = new THREE.Mesh(new THREE.CylinderGeometry(11.8, 12, 0.5, 32), islandCurb); curb.position.y = 0.2;
  const grass = new THREE.Mesh(new THREE.CylinderGeometry(11.4, 11.4, 0.6, 32), islandGrass); grass.position.y = 0.3;
  addOutline(curb, 0.03);
  const trunk = new THREE.Mesh(trunkGeo, toon('#6e4b2e')); trunk.scale.set(0.45, 4, 0.45); trunk.position.y = 2.4;
  const crown = new THREE.Mesh(crownGeo, MAT.crown); crown.material = toon('#6fab3a'); crown.scale.set(3.4, 2.6, 3.4); crown.position.y = 5.6; addOutline(crown, 0.04);
  g.add(curb, grass, trunk, crown);
  g.position.set(p.ra[0], y, p.ra[1]);
  scene.add(g);
  islands.set(k, { g, n: 1 });
  p.islandKey = k;
}
function removeIsland(p) {
  const it = p.islandKey && islands.get(p.islandKey);
  if (!it) return;
  if (--it.n <= 0) { scene.remove(it.g); islands.delete(p.islandKey); }
  p.islandKey = null;
}

function buildRoadMesh(p) {
  p.onDispose = disposePiece;
  if (p.ra && !p.islandKey) addIsland(p);
  if (p.big) { p.meshes = new Map(); return; } // byggs i bitar nära spelaren
  p.mesh = roadMesh(p, 0, p.N - 1);
}

// Vägvisare vid en delning: pilar och vad man kommer till
const REGION_COLORS = { birch: '#7fae3c', flowers: '#9a5fd0', swamp: '#5f7448', beach: '#d9a441', grass: '#5d9a32', forest: '#2f5e2c', hills: '#8a8f3a', mountain: '#6b6f78', peak: '#8f96a3', village: '#c8553a', sea: '#2f78c4', deep: '#2f78c4', big: '#9a6b3a' };
const signPostMat = toon('#56636f');
// beskriv vägval från en ändpunkt: pil (vänster/rakt/höger) och vart vägen leder
function describeOptions(refHeading, opts) {
  return opts.map((c) => {
    const q = c.q, f = c.idx + c.dir * 40, i = Math.max(0, Math.min(q.N - 1, Math.round(f)));
    const ex = q.X[Math.round(c.idx)], ez = q.Z[Math.round(c.idx)];
    const rel = wrapA(bearingTo(ex, ez, q.X[i], q.Z[i]) - refHeading);
    const arrow = rel > 0.25 ? '←' : rel < -0.25 ? '→' : '↑';
    const far = c.dir > 0 ? q.N - 1 : 0, farBig = c.dir > 0 ? q.bigE : q.bigS;
    const reg = q.big || (farBig !== null && farBig !== undefined) ? 'big' : regionAt(q.X[far], q.Z[far]);
    return { arrow, reg, label: REGION_LABEL[reg], rel };
  }).sort((a, b) => b.rel - a.rel);
}
const optText = (o) => (o.arrow === '→' ? `${o.label} →` : `${o.arrow} ${o.label}`);
function makeSign(leaf, kids, atEnd = true) {
  const g = new THREE.Group();
  const i = atEnd ? Math.max(0, leaf.N - 10) : Math.min(leaf.N - 1, 9);
  const h = leaf.HD[i] + (atEnd ? 0 : Math.PI), o = HW + 2.2;
  g.position.set(leaf.X[i] + Math.cos(h) * o, leaf.Y[i], leaf.Z[i] - Math.sin(h) * o);
  g.rotation.y = h;
  const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 4.4, 0.18), signPostMat);
  post.position.y = 2.2;
  addOutline(post, 0.02, 'normal');
  g.add(post);
  const infos = describeOptions(h, kids.map((k) => ({ q: k, idx: 0, dir: 1 })));
  infos.forEach((info, n) => {
    const { arrow, reg } = info, text = optText(info);
    const c = makeCanvas(512, 128), x = c.getContext('2d');
    x.fillStyle = REGION_COLORS[reg] || '#2f78c4'; x.fillRect(0, 0, 512, 128);
    x.strokeStyle = '#f4efe2'; x.lineWidth = 10; x.strokeRect(8, 8, 496, 112);
    x.fillStyle = '#ffffff'; x.font = 'bold 66px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(text, 256, 68);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const board = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.8, 0.1), [signPostMat, signPostMat, signPostMat, signPostMat,
      new THREE.MeshBasicMaterial({ map: tex }), signPostMat]);
    board.position.set(arrow === '→' ? 0.7 : arrow === '←' ? -0.7 : 0, 4.0 - n * 0.95, 0);
    addOutline(board, 0.02, 'center');
    g.add(board);
  });
  scene.add(g);
  leaf.sign = g;
}

// ============================================================
//  Saker i världen ritas med "instancing": en ritning per sorts sak.
//  Varje vägavsnitt (30 m) och varje markruta (64 m) får egna platser (slots).
// ============================================================
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const WHITE = new THREE.Color('#ffffff');

class Pool {
  constructor(geo, mat, perSlot, maxSlots, { outline = 0, mode = 'normal', shadow = false } = {}) {
    this.per = perSlot; this.max = maxSlots;
    this.used = new Uint8Array(maxSlots);
    const cap = perSlot * maxSlots;
    this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = shadow;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < cap; i++) { this.mesh.setMatrixAt(i, ZERO); this.mesh.setColorAt(i, WHITE); }
    this.mesh.count = 0;
    scene.add(this.mesh);
    if (outline) {
      this.outline = new THREE.InstancedMesh(geo, outlineMaterial(outline, '#1d2a3a', mode), cap);
      this.outline.instanceMatrix = this.mesh.instanceMatrix;
      this.outline.frustumCulled = false;
      this.outline.count = 0;
      scene.add(this.outline);
    }
  }
  alloc() {
    for (let s = 0; s < this.max; s++) if (!this.used[s]) { this.used[s] = 1; this.recount(); return s; }
    return -1;
  }
  free(s) {
    if (s < 0) return;
    this.used[s] = 0;
    for (let n = 0; n < this.per; n++) this.mesh.setMatrixAt(s * this.per + n, ZERO);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.recount();
  }
  recount() {
    let top = -1;
    for (let s = this.max - 1; s >= 0; s--) if (this.used[s]) { top = s; break; }
    this.mesh.count = (top + 1) * this.per;
    if (this.outline) this.outline.count = this.mesh.count;
  }
  begin(s) { this.slot = s; this.n = 0; }
  add(m, color) {
    if (this.slot < 0 || this.n >= this.per) return;
    const i = this.slot * this.per + this.n++;
    this.mesh.setMatrixAt(i, m);
    this.mesh.setColorAt(i, color || WHITE);
  }
  end() {
    if (this.slot < 0) return;
    for (let n = this.n; n < this.per; n++) this.mesh.setMatrixAt(this.slot * this.per + n, ZERO);
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

// geometrier
const boxGeo = new THREE.BoxGeometry(1, 1, 1);
const roofGeo = new THREE.ConeGeometry(0.75, 1, 4, 1).rotateY(Math.PI / 4);
const umbrellaGeo = new THREE.ConeGeometry(1, 0.5, 10, 1, true);
const poleGeo = new THREE.CylinderGeometry(1, 1, 1, 6);
const trunkGeo = new THREE.CylinderGeometry(0.6, 1, 1, 7);
const coneGeo = new THREE.ConeGeometry(1, 1, 8);
const rockGeo = new THREE.DodecahedronGeometry(1, 0);
const hayGeo = new THREE.CylinderGeometry(0.7, 0.7, 1.2, 12).rotateZ(Math.PI / 2);
const gableGeo = (() => {
  const sh = new THREE.Shape();
  sh.moveTo(-0.5, -0.25); sh.lineTo(0.5, -0.25); sh.lineTo(0, 0.25); sh.closePath();
  return new THREE.ExtrudeGeometry(sh, { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5);
})();
const crownGeo = (() => {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.attributes.position, n = g.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + 0.16 * Math.sin(x * 5.1 + y * 3.3) * Math.cos(z * 4.7 - y * 2.1) + 0.08 * Math.sin(x * 11 + z * 9);
    p.setXYZ(i, x * k, y * k * 0.9, z * k);
    n.setXYZ(i, x, y, z);
  }
  return g;
})();
const tuftGeo = (() => {
  const a = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  const b = a.clone().rotateY(Math.PI / 2);
  const g = new THREE.BufferGeometry();
  const cat = (n) => { const x = a.attributes[n].array, y = b.attributes[n].array; const o = new Float32Array(x.length + y.length); o.set(x); o.set(y, x.length); return o; };
  g.setAttribute('position', new THREE.BufferAttribute(cat('position'), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(cat('uv'), 2));
  const nrm = new Float32Array(cat('position').length);
  for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setIndex([...a.index.array, ...Array.from(a.index.array, (v) => v + 4)]);
  return g;
})();

const MAT = {
  wall: toon('#ffffff', { map: wallTexture() }), roof: toon('#ffffff'), trunk: toon('#ffffff'), crown: toon('#ffffff'),
  pole: toon('#56636f'), lamp: toon('#3a444e'), rail: toon('#efece4'), hull: toon('#ffffff'),
  tuft: toon('#ffffff', { map: tuftTexture(), alphaTest: 0.5, side: THREE.DoubleSide }),
  umbrella: toon('#ffffff', { side: THREE.DoubleSide }), umbPole: toon('#f2f0ea'),
  conifer: toon('#ffffff'), rock: toon('#ffffff'), hay: toon('#dcbc5c'), barn: toon('#ffffff'),
};
const CH = 200, TL = 170; // max antal vägavsnitt och markrutor samtidigt
const pools = {
  // längs vägen
  pole: new Pool(boxGeo, MAT.pole, 2, CH, { outline: 0.02, mode: 'center', shadow: true }),
  lampHead: new Pool(boxGeo, MAT.lamp, 1, CH, { outline: 0.02, mode: 'center' }),
  railPost: new Pool(boxGeo, MAT.rail, 16, CH, { outline: 0.015, mode: 'center' }),
  rail: new Pool(boxGeo, MAT.rail, 30, CH, { outline: 0.015, mode: 'center' }),
  tuft: new Pool(tuftGeo, MAT.tuft, 26, CH),
  cWall: new Pool(boxGeo, MAT.wall, 6, CH, { outline: 0.035, mode: 'center' }),
  cRoof: new Pool(roofGeo, MAT.roof, 6, CH, { outline: 0.035, mode: 'center' }),
  cTrunk: new Pool(trunkGeo, MAT.trunk, 2, CH, { outline: 0.03, shadow: true }),
  cCrown: new Pool(crownGeo, MAT.crown, 18, CH, { outline: 0.025, shadow: true }),
  umbrella: new Pool(umbrellaGeo, MAT.umbrella, 3, CH, { outline: 0.02 }),
  umbPole: new Pool(poleGeo, MAT.umbPole, 3, CH),
  cConifer: new Pool(coneGeo, MAT.conifer, 18, CH, { outline: 0.025, shadow: true }),
  cRock: new Pool(rockGeo, MAT.rock, 6, CH, { outline: 0.03, mode: 'center', shadow: true }),
  cHay: new Pool(hayGeo, MAT.hay, 3, CH, { outline: 0.02, mode: 'center' }),
  // i markrutorna
  tWall: new Pool(boxGeo, MAT.wall, 14, TL, { outline: 0.035, mode: 'center' }),
  tRoof: new Pool(roofGeo, MAT.roof, 14, TL, { outline: 0.035, mode: 'center' }),
  tTrunk: new Pool(trunkGeo, MAT.trunk, 3, TL, { outline: 0.03 }),
  tCrown: new Pool(crownGeo, MAT.crown, 27, TL, { outline: 0.025 }),
  hull: new Pool(boxGeo, MAT.hull, 1, TL, { outline: 0.03, mode: 'center' }),
  tConifer: new Pool(coneGeo, MAT.conifer, 24, TL, { outline: 0.025 }),
  tRock: new Pool(rockGeo, MAT.rock, 5, TL, { outline: 0.03, mode: 'center' }),
  tHay: new Pool(hayGeo, MAT.hay, 5, TL, { outline: 0.02, mode: 'center' }),
  barnWall: new Pool(boxGeo, MAT.barn, 1, TL, { outline: 0.035, mode: 'center' }),
  barnRoof: new Pool(gableGeo, MAT.barn, 1, TL, { outline: 0.035, mode: 'center' }),
};
const CHUNK_POOLS = ['pole', 'lampHead', 'railPost', 'rail', 'tuft', 'cWall', 'cRoof', 'cTrunk', 'cCrown', 'umbrella', 'umbPole', 'cConifer', 'cRock', 'cHay'];
const TILE_POOLS = ['tWall', 'tRoof', 'tTrunk', 'tCrown', 'hull', 'tConifer', 'tRock', 'tHay', 'barnWall', 'barnRoof'];

const COLORS = (list) => list.map((c) => new THREE.Color(c));
const WALLS = COLORS(['#f6f3ea', '#efe4cf', '#dde5ea', '#f5e2c7', '#d9cdb8', '#f3f0f5']);
const ROOFS = COLORS(['#2b8f8c', '#35a7a2', '#2f7fa8', '#d96a2b', '#c4532f', '#e8e2d5']);
const LEAVES = COLORS(['#3d7728', '#548f30', '#6fab3a', '#8ec64a', '#a7d258']);
const TUFTS = COLORS(['#ffffff', '#e8f0d8', '#f5f0c8', '#d8e8c0']);
const UMBRELLAS = COLORS(['#e5533d', '#f2b632', '#3f8fd8', '#ffffff', '#45b58f']);
const NEEDLES = COLORS(['#2f5e2c', '#3a6d31', '#457a36', '#2a5228']);
const ROCKS = COLORS(['#9a958b', '#878278', '#aba69b', '#767168']);
const TRUNK = new THREE.Color('#6e4b2e'), BIRCH_BARK = new THREE.Color('#f1ede2');
const BIRCH_LEAVES = COLORS(['#8fbf3f', '#a6cf4f', '#bcd95f', '#c9df6f', '#d8e88a']);
const FLOWERS = COLORS(['#b48ae0', '#e05a48', '#f2d43a', '#ffffff', '#e07ab8']);
const REEDS = COLORS(['#8a8a4a', '#9b9a55', '#7d8a45']);
const WOOD = new THREE.Color('#8a6a48'), BARN_RED = new THREE.Color('#b0382c'), BARN_ROOF = new THREE.Color('#3b3634');

// gran: stam och tre koner
function addConifer(trunkPool, conePool, x, z, sc, r, y = world.terrainH(x, z)) {
  trunkPool.add(mat(x, y + 0.8 * sc, z, 0.22 * sc, 1.6 * sc, 0.22 * sc), TRUNK);
  const col = NEEDLES[Math.floor(r() * NEEDLES.length)];
  for (let i = 0; i < 3; i++) {
    const w = (1.9 - i * 0.5) * sc, hh = (2.6 - i * 0.4) * sc;
    conePool.add(mat(x, y + (1.6 + i * 1.5) * sc + hh / 2, z, w, hh, w, r() * 3), col);
  }
}
function addRock(pool, x, z, sc, r, y = world.terrainH(x, z)) {
  pool.add(mat(x, y + sc * 0.35, z, sc * (1 + r() * 0.6), sc * (0.6 + r() * 0.5), sc * (1 + r() * 0.5), r() * 6, r() * 0.5, r() * 0.5), ROCKS[Math.floor(r() * ROCKS.length)]);
}

const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), eu = new THREE.Euler(), v3 = new THREE.Vector3(), s3 = new THREE.Vector3();
function mat(x, y, z, sx, sy, sz, ry = 0, rx = 0, rz = 0) {
  eu.set(rx, ry, rz, 'YXZ');
  q.setFromEuler(eu);
  return m4.compose(v3.set(x, y, z), q, s3.set(sx, sy, sz));
}

function addTree(trunkPool, crownPool, x, z, sc, r, birch = false) {
  const y = world.terrainH(x, z);
  const lean = (r() - 0.5) * 0.3;
  trunkPool.add(mat(x, y + 1.6 * sc, z, (birch ? 0.2 : 0.28) * sc, 3.4 * sc, (birch ? 0.2 : 0.28) * sc, 0, 0, lean), birch ? BIRCH_BARK : TRUNK);
  const top = y + 3.6 * sc;
  for (let i = 0; i < 9; i++) {
    const layer = i < 4 ? 0 : i < 7 ? 1 : 2;
    const a = r() * Math.PI * 2, rad = [2.0, 1.3, 0.5][layer] * (0.7 + r() * 0.5) * sc;
    const s = [1.5, 1.4, 1.3][layer] * (0.8 + r() * 0.4) * sc;
    const col = (birch ? BIRCH_LEAVES : LEAVES)[Math.min(4, layer * 2 + Math.floor(r() * 2))];
    crownPool.add(mat(x + Math.cos(a) * rad - lean * 3 * sc, top + (layer * 0.9 + r() * 0.4) * sc, z + Math.sin(a) * rad, s * 1.2, s * 0.8, s * 1.1, r() * 3), col);
  }
}

// fri plats från vägar? (den egna vägen "self" räknas inte)
function clearOfRoads(x, z, need, self = null) {
  const n = world.nearestRoad(x, z, need + 6, self);
  return !n.piece || n.d > need;
}

// ---------- Vägavsnitt (30 m av en vägbit) ----------
const CHUNK = 15; // vägpunkter per avsnitt
const chunks = new Map();

function buildChunk(p, c) {
  const r = rng(SEED ^ (p.id * 7919) ^ (c * 104729));
  const slots = {};
  for (const name of CHUNK_POOLS) { slots[name] = pools[name].alloc(); pools[name].begin(slots[name]); }
  const i0 = c * CHUNK, i1 = Math.min(p.N - 1, i0 + CHUNK);
  const at = (i, o) => {
    const h = p.HD[i];
    return { x: p.X[i] + Math.cos(h) * o, z: p.Z[i] - Math.sin(h) * o, y: p.Y[i], h };
  };
  const nearFork = p.parent && p.parent.children.length > 1 && i0 * STEP < 70;
  const region = regionAt(p.X[i0], p.Z[i0]);
  const hw = p.hw;
  const pick = () => i0 + Math.floor(r() * (i1 - i0 + 1));

  // lyktstolpar i byn
  if (region === 'village' && p.curbL[i0] && !nearFork && !p.big) {
    const a = at(i0, -HW - 0.9);
    pools.pole.add(mat(a.x, a.y + 3.6, a.z, 0.16, 7.2, 0.16, a.h, 0, -0.04));
    const b = at(i0, -HW - 0.15);
    pools.pole.add(mat(b.x, a.y + 7.45, b.z, 0.12, 0.12, 1.9, Math.PI / 2 + a.h, -0.5, 0));
    const hd = at(i0, -HW + 0.7);
    pools.lampHead.add(mat(hd.x, a.y + 7.9, hd.z, 0.7, 0.14, 0.38, a.h, 0, 0));
  }

  // räcke på den sida där det sluttar brant
  if (!p.big && region !== 'beach') {
    for (const side of [-1, 1]) {
      const pr = at(i0, side * (hw + 15));
      if (baseH(pr.x, pr.z) > p.Y[i0] - 3) continue;
      for (let i = i0; i <= i1; i++) {
        if (!(side < 0 ? p.curbL[i] : p.curbR[i])) continue;
        const a = at(i, side * (hw + 1.1));
        pools.railPost.add(mat(a.x, a.y + 0.5, a.z, 0.09, 1.0, 0.09));
        if (i < i1 && (side < 0 ? p.curbL[i + 1] : p.curbR[i + 1])) {
          const b = at(i + 1, side * (hw + 1.1));
          const seg = Math.hypot(b.x - a.x, b.z - a.z), ry = Math.atan2(a.x - b.x, a.z - b.z), pitch = Math.atan2(b.y - a.y, seg);
          pools.rail.add(mat((a.x + b.x) / 2, (a.y + b.y) / 2 + 0.95, (a.z + b.z) / 2, 0.07, 0.07, seg, ry, pitch));
          pools.rail.add(mat((a.x + b.x) / 2, (a.y + b.y) / 2 + 0.55, (a.z + b.z) / 2, 0.05, 0.05, seg, ry, pitch));
        }
      }
    }
  }

  // grästuvor en bit ut från vägkanten
  if (region !== 'beach' && region !== 'peak') {
    for (let k = 0; k < 26; k++) {
      const a = at(pick(), (r() < 0.5 ? -1 : 1) * (hw + 2.6 + r() * r() * 12));
      if (!clearOfRoads(a.x, a.z, HW + 2.4, p)) continue;
      const y = world.terrainH(a.x, a.z);
      if (y < 2.6) continue;
      const sc = 0.6 + r() * 0.7;
      pools.tuft.add(mat(a.x, y - 0.05, a.z, sc * 1.4, sc, sc * 1.4, r() * 3), TUFTS[Math.floor(r() * TUFTS.length)]);
    }
  }

  // byn: hus längs gatan
  if (region === 'village' && !p.big) {
    for (let k = 0; k < 6; k++) {
      const side = k % 2 ? 1 : -1;
      const w = 5 + r() * 3, dep = 5 + r() * 3, ht = 4 + r() * 5;
      const a = at(pick(), side * (FLAT + 2 + dep / 2 + r() * 6));
      if (!clearOfRoads(a.x, a.z, FLAT + dep * 0.6, p)) continue;
      const y = world.terrainH(a.x, a.z);
      pools.cWall.add(mat(a.x, y - 3 + (ht + 3) / 2, a.z, w, ht + 3, dep, a.h), WALLS[Math.floor(r() * WALLS.length)]);
      const rh = 1.4 + r() * 1.6;
      pools.cRoof.add(mat(a.x, y + ht + rh / 2, a.z, w * 1.2, rh, dep * 1.2, a.h), ROOFS[Math.floor(r() * ROOFS.length)]);
    }
  }

  // björkskogen: vita björkar längs vägen
  if (region === 'birch') {
    for (let k = 0; k < 6; k++) {
      const a = at(pick(), (r() < 0.5 ? -1 : 1) * (hw + 4 + r() * 16));
      if (clearOfRoads(a.x, a.z, FLAT + 1, p)) addTree(pools.cTrunk, pools.cCrown, a.x, a.z, 0.8 + r() * 0.4, r, true);
    }
  }
  // blomsterängen och våtmarken: färgglada blommor / vass
  if (region === 'flowers' || region === 'swamp') {
    for (let k = 0; k < 22; k++) {
      const a = at(pick(), (r() < 0.5 ? -1 : 1) * (hw + 2.6 + r() * 14));
      if (!clearOfRoads(a.x, a.z, HW + 2.4, p)) continue;
      const y = world.terrainH(a.x, a.z), sc = region === 'swamp' ? 1 + r() * 1.2 : 0.5 + r() * 0.4;
      pools.tuft.add(mat(a.x, y - 0.05, a.z, sc * (region === 'swamp' ? 0.7 : 1.4), sc, sc * 1.2, r() * 3), (region === 'swamp' ? REEDS : FLOWERS)[Math.floor(r() * 5) % (region === 'swamp' ? 3 : 5)]);
    }
  }
  // skogen: granar och lövträd tätt längs vägen
  if (region === 'forest') {
    for (let k = 0; k < 6; k++) {
      const a = at(pick(), (r() < 0.5 ? -1 : 1) * (hw + 4 + r() * 16));
      if (!clearOfRoads(a.x, a.z, FLAT + 1, p)) continue;
      if (r() < 0.7) addConifer(pools.cTrunk, pools.cConifer, a.x, a.z, 0.9 + r() * 0.6, r);
      else addTree(pools.cTrunk, pools.cCrown, a.x, a.z, 0.9 + r() * 0.4, r);
    }
  }
  // ängarna: enstaka lövträd, ibland trästaket och höbalar
  if (region === 'grass' || region === 'hills') {
    if (r() < (region === 'hills' ? 0.5 : 0.3)) {
      const a = at(pick(), (r() < 0.5 ? -1 : 1) * (FLAT + 3 + r() * 14));
      if (clearOfRoads(a.x, a.z, FLAT + 1.5, p)) addTree(pools.cTrunk, pools.cCrown, a.x, a.z, 1 + r() * 0.4, r);
    }
    if (region === 'hills' && r() < 0.4) {
      const a = at(pick(), (r() < 0.5 ? -1 : 1) * (FLAT + 2 + r() * 14));
      if (clearOfRoads(a.x, a.z, FLAT + 0.5, p)) addRock(pools.cRock, a.x, a.z, 0.6 + r() * 1.2, r);
    }
    // gårdsstaket på vissa sträckor
    if (region === 'grass' && !p.big && (Math.floor((p.X[i0] + p.Z[i0]) / 400) % 3 === 0)) {
      for (const side of [-1, 1]) for (let i = i0; i + 2 <= i1; i += 2) {
        if (!(side < 0 ? p.curbL[i] : p.curbR[i])) continue;
        const a = at(i, side * (hw + 1.6)), b = at(i + 2, side * (hw + 1.6));
        pools.railPost.add(mat(a.x, a.y + 0.45, a.z, 0.12, 0.9, 0.12), WOOD);
        const seg = Math.hypot(b.x - a.x, b.z - a.z), ry = Math.atan2(a.x - b.x, a.z - b.z), pitch = Math.atan2(b.y - a.y, seg);
        pools.rail.add(mat((a.x + b.x) / 2, (a.y + b.y) / 2 + 0.75, (a.z + b.z) / 2, 0.08, 0.1, seg, ry, pitch), WOOD);
        pools.rail.add(mat((a.x + b.x) / 2, (a.y + b.y) / 2 + 0.4, (a.z + b.z) / 2, 0.08, 0.1, seg, ry, pitch), WOOD);
      }
      if (r() < 0.5) {
        const a = at(pick(), (r() < 0.5 ? -1 : 1) * (FLAT + 4 + r() * 12));
        if (clearOfRoads(a.x, a.z, FLAT + 1, p)) pools.cHay.add(mat(a.x, world.terrainH(a.x, a.z) + 0.65, a.z, 1, 1, 1, r() * 3));
      }
    }
  }
  // fjället: stenblock och enstaka granar
  if (region === 'mountain' || region === 'peak') {
    for (let k = 0; k < 5; k++) {
      const a = at(pick(), (r() < 0.5 ? -1 : 1) * (hw + 2 + r() * 18));
      if (clearOfRoads(a.x, a.z, FLAT + 0.5, p)) addRock(pools.cRock, a.x, a.z, 0.6 + r() * 1.6, r);
    }
    if (region === 'mountain' && r() < 0.5) {
      const a = at(pick(), (r() < 0.5 ? -1 : 1) * (FLAT + 3 + r() * 10));
      if (clearOfRoads(a.x, a.z, FLAT + 1, p) && a.y < 150) addConifer(pools.cTrunk, pools.cConifer, a.x, a.z, 0.7 + r() * 0.4, r);
    }
  }
  // stranden: parasoll
  if (region === 'beach') {
    for (let k = 0; k < 3; k++) {
      if (r() < 0.4) continue;
      const a = at(pick(), (r() < 0.5 ? -1 : 1) * (hw + 5 + r() * 14));
      const y = world.terrainH(a.x, a.z);
      if (y < 0.3 || !clearOfRoads(a.x, a.z, FLAT, p)) continue;
      pools.umbPole.add(mat(a.x, y + 1.1, a.z, 0.05, 2.2, 0.05));
      pools.umbrella.add(mat(a.x, y + 2.3, a.z, 1.5, 1, 1.5, r() * 3, (r() - 0.5) * 0.3), UMBRELLAS[Math.floor(r() * UMBRELLAS.length)]);
    }
  }

  for (const name of CHUNK_POOLS) pools[name].end();
  chunks.set(`${p.id}:${c}`, { p, slots });
}
function freeChunk(k) {
  const ch = chunks.get(k);
  for (const name of CHUNK_POOLS) pools[name].free(ch.slots[name]);
  chunks.delete(k);
}

// ---------- Markrutor (64 m): saker som hör till marken ----------
const TILE = 64;
const tiles = new Map();
function buildTile(ti, tj) {
  const r = rng(SEED_TILES ^ (ti * 73856093) ^ (tj * 19349663));
  const slots = {};
  for (const name of TILE_POOLS) { slots[name] = pools[name].alloc(); pools[name].begin(slots[name]); }
  const cx = (ti + 0.5) * TILE, cz = (tj + 0.5) * TILE;
  const region = regionAt(cx, cz);
  const rp = () => ({ x: ti * TILE + r() * TILE, z: tj * TILE + r() * TILE });
  if (region === 'village') {
    for (let k = 0; k < 10; k++) {
      const { x, z } = rp();
      const w = 4 + r() * 5, dep = 4 + r() * 5, ht = 3.5 + r() * (r() < 0.12 ? 9 : 5);
      if (!clearOfRoads(x, z, FLAT + 3 + Math.max(w, dep) * 0.75)) continue;
      const y = world.terrainH(x, z);
      if (y < 2.6) continue;
      const ry = (r() - 0.5) * 0.5 + Math.round(r()) * Math.PI / 2;
      pools.tWall.add(mat(x, y - 3 + (ht + 3) / 2, z, w, ht + 3, dep, ry), WALLS[Math.floor(r() * WALLS.length)]);
      const rh = 1.4 + r() * 2;
      pools.tRoof.add(mat(x, y + ht + rh / 2, z, w * 1.2, rh, dep * 1.2, ry), ROOFS[Math.floor(r() * ROOFS.length)]);
    }
  }
  if (region === 'birch') {
    for (let k = 0; k < 7; k++) { const { x, z } = rp(); if (clearOfRoads(x, z, FLAT + 3)) addTree(pools.tTrunk, pools.tCrown, x, z, 0.8 + r() * 0.5, r, true); }
  }
  if (region === 'swamp' && r() < 0.5) { const { x, z } = rp(); if (clearOfRoads(x, z, FLAT + 4)) addTree(pools.tTrunk, pools.tCrown, x, z, 0.7 + r() * 0.3, r, r() < 0.5); }
  if (region === 'forest') {
    for (let k = 0; k < 8; k++) {
      const { x, z } = rp();
      if (!clearOfRoads(x, z, FLAT + 3)) continue;
      if (r() < 0.75) addConifer(pools.tTrunk, pools.tConifer, x, z, 0.9 + r() * 0.8, r);
      else addTree(pools.tTrunk, pools.tCrown, x, z, 0.9 + r() * 0.5, r);
    }
  }
  if (region === 'grass') {
    if (r() < 0.5) { const { x, z } = rp(); if (clearOfRoads(x, z, FLAT + 4)) addTree(pools.tTrunk, pools.tCrown, x, z, 0.9 + r() * 0.6, r); }
    if (r() < 0.06) {
      const { x, z } = rp();
      if (clearOfRoads(x, z, FLAT + 12)) {
        const y = world.terrainH(x, z), ry = Math.round(r()) * Math.PI / 2 + (r() - 0.5) * 0.3;
        pools.barnWall.add(mat(x, y + 2.2, z, 9, 6.4, 13, ry), BARN_RED);
        pools.barnRoof.add(mat(x, y + 5.4 + 2.2, z, 10, 8.8, 14, ry), BARN_ROOF);
      }
    }
    if (r() < 0.2) for (let k = 0; k < 3; k++) { const { x, z } = rp(); if (clearOfRoads(x, z, FLAT + 3)) pools.tHay.add(mat(x, world.terrainH(x, z) + 0.65, z, 1, 1, 1, r() * 3)); }
  }
  if (region === 'hills') {
    for (let k = 0; k < 2; k++) { const { x, z } = rp(); if (clearOfRoads(x, z, FLAT + 4)) addTree(pools.tTrunk, pools.tCrown, x, z, 0.8 + r() * 0.6, r); }
    if (r() < 0.6) { const { x, z } = rp(); if (clearOfRoads(x, z, FLAT + 3)) addRock(pools.tRock, x, z, 1 + r() * 2, r); }
  }
  if (region === 'mountain' || region === 'peak') {
    for (let k = 0; k < 4; k++) { const { x, z } = rp(); if (clearOfRoads(x, z, FLAT + 3)) addRock(pools.tRock, x, z, 1 + r() * 3, r); }
    if (region === 'mountain') { const { x, z } = rp(); const y = world.terrainH(x, z); if (y < 150 && clearOfRoads(x, z, FLAT + 3)) addConifer(pools.tTrunk, pools.tConifer, x, z, 0.8 + r() * 0.5, r, y); }
  }
  if ((region === 'sea' || region === 'deep') && r() < 0.04) {
    const { x, z } = rp();
    pools.hull.add(mat(x, 0.2, z, 1.8, 0.7, 4.5, r() * Math.PI));
  }
  for (const name of TILE_POOLS) pools[name].end();
  tiles.set(`${ti},${tj}`, { slots });
}
function freeTile(k) {
  const t = tiles.get(k);
  for (const name of TILE_POOLS) pools[name].free(t.slots[name]);
  tiles.delete(k);
}

const BIGCH = 256; // stora vägen byggs i bitar om 512 m
function updateProps(budget = 6) {
  // vägavsnitt i närheten (åt alla håll)
  const want = new Map();
  for (const p of world.pieces) {
    for (const bx of p.boxes) {
      if (Math.hypot(Math.max(bx.x0 - state.x, 0, state.x - bx.x1), Math.max(bx.z0 - state.z, 0, state.z - bx.z1)) > 620) continue;
      for (let c = Math.floor(bx.a / CHUNK); c <= Math.floor(bx.b / CHUNK) && c * CHUNK < p.N - 1; c++) {
        const i = Math.min(p.N - 1, c * CHUNK + 7);
        if (Math.hypot(p.X[i] - state.x, p.Z[i] - state.z) < 600) want.set(`${p.id}:${c}`, [p, c]);
      }
    }
    // stora vägens mesh i bitar
    if (p.big) {
      for (let a = 0; a < p.N - 1; a += BIGCH) {
        const m = Math.min(p.N - 1, a + BIGCH / 2);
        const near = Math.hypot(p.X[m] - state.x, p.Z[m] - state.z) < 1500;
        if (near && !p.meshes.has(a)) p.meshes.set(a, roadMesh(p, a, Math.min(p.N - 1, a + BIGCH)));
        if (!near && p.meshes.has(a)) { const mm = p.meshes.get(a); scene.remove(mm); mm.geometry.dispose(); p.meshes.delete(a); }
      }
    }
  }
  for (const k of [...chunks.keys()]) if (!want.has(k)) freeChunk(k);
  let built = 0;
  for (const [k, [p, c]] of want) if (!chunks.has(k) && built < budget) { buildChunk(p, c); built++; }
  // markrutor runt spelaren (lite förskjutet framåt)
  const cx = state.x - Math.sin(state.heading) * 150, cz = state.z - Math.cos(state.heading) * 150;
  const tw = new Set();
  for (let ti = Math.floor((cx - 380) / TILE); ti <= Math.floor((cx + 380) / TILE); ti++)
    for (let tj = Math.floor((cz - 380) / TILE); tj <= Math.floor((cz + 380) / TILE); tj++) tw.add(`${ti},${tj}`);
  for (const k of [...tiles.keys()]) if (!tw.has(k)) freeTile(k);
  for (const k of tw) if (!tiles.has(k) && built < budget + 4) {
    const [ti, tj] = k.split(',').map(Number);
    buildTile(ti, tj); built++;
  }
  return built;
}

// när vägbitar skapas och tas bort
function disposePiece(p) {
  if (p.mesh) { scene.remove(p.mesh); p.mesh.geometry.dispose(); p.mesh = null; }
  if (p.meshes) { for (const m of p.meshes.values()) { scene.remove(m); m.geometry.dispose(); } p.meshes.clear(); }
  if (p.sign) { scene.remove(p.sign); p.sign = null; }
  removeIsland(p);
  for (const k of [...chunks.keys()]) if (chunks.get(k).p === p) freeChunk(k);
}
function hookWorld() {
  world.net.onSpawn = (leaf, kids, atEnd) => {
    for (const k of kids) buildRoadMesh(k);
    if (leaf && kids.length > 1) makeSign(leaf, kids, atEnd);
    farDirty = true;
  };
  // sparade vägar som laddas in när man kommer nära
  world.net.onLoad = (p) => { buildRoadMesh(p); farDirty = true; };
  for (const p of world.pieces) buildRoadMesh(p);
}

// ---------- Tornen från kartan syns i världen ----------
const towerGroup = new THREE.Group();
scene.add(towerGroup);
const stoneMat = toon('#cfc6b4'), roofMatT = toon('#c4532f'), woodMat = toon('#9a7550'), flagMat = toon('#ff8a1f', { side: THREE.DoubleSide });
const beaconMat = new THREE.MeshBasicMaterial({ color: '#ffb02e', transparent: true, opacity: 0.6, depthWrite: false, fog: false, blending: THREE.AdditiveBlending });
const TOWER_COLORS = { tele: '#8a5fd0', sling: '#c97a3a', water: '#3f8fd8', light: '#ffd23f', fire: '#ff6a2a', mine: '#55606e', buoy: '#d64545' };
let arrivalTower = null;
function buildTowers(targetKey, builtNow = null) {
  for (const c of [...towerGroup.children]) towerGroup.remove(c);
  arrivalTower = null;
  const towers = (progress.td && progress.td.towers) || {};
  for (const [key, t] of Object.entries(towers)) {
    const tp = towerXY(key);
    const x = tp.x * M_PER_CELL, z = tp.y * M_PER_CELL, y = isSeaTower(t.type) ? 0 : Math.max(1, baseH(x, z));
    const g = new THREE.Group();
    g.position.set(x, y, z);
    if ((t.built || key === builtNow) && t.type === 'tele') {
      // teleportör: en stående ring som lyser lila
      if (key === builtNow) { arrivalTower = g; g.scale.y = 0.05; }
      const base = new THREE.Mesh(new THREE.CylinderGeometry(5, 5.6, 1, 20), stoneMat); base.position.y = 0.5; addOutline(base, 0.05);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(5, 0.8, 12, 32), toon('#8a5fd0')); ring.position.y = 6.5; addOutline(ring, 0.05);
      const portal = new THREE.Mesh(new THREE.CircleGeometry(4.3, 32), new THREE.MeshBasicMaterial({ color: '#c9a6ff', transparent: true, opacity: 0.55, side: THREE.DoubleSide, fog: false }));
      portal.position.y = 6.5;
      const glow = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 260, 10, 1, true),
        new THREE.MeshBasicMaterial({ color: '#b48aff', transparent: true, opacity: 0.22, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }));
      glow.position.y = 140;
      g.add(base, ring, portal, glow);
    } else if (t.built || key === builtNow) {
      if (key === builtNow) { arrivalTower = g; g.scale.y = 0.05; }
      // högt stentorn med en lysande lykta i tornets färg (syns långt bort)
      const col = TOWER_COLORS[t.type] || '#ff8a1f';
      const body = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 4.4, 26, 14), stoneMat); body.position.y = 13; addOutline(body, 0.05);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(3.75, 3.75, 1.2, 14), toon(col)); band.position.y = 22; addOutline(band, 0.04);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(2.4, 16, 12), new THREE.MeshBasicMaterial({ color: col, fog: false }));
      lamp.position.y = 28.5;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(4.8, 7, 14), roofMatT); roof.position.y = 33.5; addOutline(roof, 0.05);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 6, 6), woodMat); pole.position.y = 40;
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(3, 1.8), toon(col, { side: THREE.DoubleSide })); flag.position.set(1.5, 42, 0);
      const glow = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 260, 10, 1, true),
        new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.22, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }));
      glow.position.y = 160;
      g.add(body, band, lamp, roof, pole, flag, glow);
      g.userData = { type: t.type, top: 28.5 };
    } else {
      // byggplats: ställning av trä
      for (const [dx, dz] of [[-3, -3], [3, -3], [-3, 3], [3, 3]]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.3, 10, 0.3), woodMat); post.position.set(dx, 5, dz); addOutline(post, 0.03, 'center'); g.add(post);
      }
      for (const yy of [3, 6.5, 10]) {
        const ring = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.3, 6.6), woodMat); ring.position.y = yy; addOutline(ring, 0.03, 'center'); g.add(ring);
      }
    }
    if (key === targetKey && key !== builtNow) {
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 400, 16, 1, true), beaconMat);
      beam.position.y = 200;
      g.add(beam);
    }
    towerGroup.add(g);
  }
}

// ============================================================
//  Skejtaren
// ============================================================
const rider = createRider(ramp);
scene.add(rider.root);

// ============================================================
//  Spelets tillstånd
// ============================================================
const progress = loadProgress();
let perks = effects(progress);
const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const bearingTo = (x, z, tx, tz) => Math.atan2(-(tx - x), -(tz - z));
// var på ön man står (från kartan), i meter
function startPos() {
  const td = progress.td;
  return td && td.posV === 2 ? { x: td.px * M_PER_CELL, z: td.py * M_PER_CELL } : { x: (COLS / 2) * M_PER_CELL, z: (ROWS / 2) * M_PER_CELL };
}
roadStore = loadRoadStore();
world = createWorld({ seed: SEED, start: startPos(), heading: 0, store: roadStore });
hookWorld();
const S0 = world.roadHere({});
const state = {
  x: S0.x, z: S0.z, y: S0.y,
  vy: 0, speed: CFG.startSpeed, heading: S0.heading,
  grounded: true, distance: 0, crouch: 0, air: 0, time: 0,
  kicksLeft: 0, kickT: 0, lowTime: 0, kickHinted: false,
};

// ============================================================
//  Fordon: skateboard, krossmotorcykel och amfibiebåt
// ============================================================
const garage = garageOf(progress);
let veh = selectedVehicle(progress);
const vehicleModels = (() => {
  const T = (c) => toon(c);
  const part = (g, geo, m, x, y, z, sx = 1, sy = 1, sz = 1, rot = null, ol = 0.012) => {
    const mesh = new THREE.Mesh(geo, m); mesh.position.set(x, y, z); mesh.scale.set(sx, sy, sz);
    if (rot) mesh.rotation.set(...rot);
    mesh.castShadow = true; if (ol) addOutline(mesh, ol, 'center'); g.add(mesh); return mesh;
  };
  const box = new THREE.BoxGeometry(1, 1, 1), cyl = new THREE.CylinderGeometry(1, 1, 1, 18);
  // krossmotorcykel: röd ram, stora knobbiga hjul
  const moto = new THREE.Group();
  for (const z of [-0.75, 0.7]) part(moto, cyl, T('#26272b'), 0, 0.36, z, 0.36, 0.16, 0.36, [0, 0, Math.PI / 2]);
  for (const z of [-0.75, 0.7]) part(moto, cyl, T('#b9c2cb'), 0, 0.36, z, 0.14, 0.18, 0.14, [0, 0, Math.PI / 2], 0);
  part(moto, box, T('#e5533d'), 0, 0.72, 0, 0.26, 0.22, 1.1);
  part(moto, box, T('#e5533d'), 0, 0.9, -0.38, 0.32, 0.2, 0.45);       // tank
  part(moto, box, T('#2b2d33'), 0, 0.9, 0.25, 0.28, 0.1, 0.6);         // sadel
  part(moto, box, T('#b9c2cb'), 0, 0.85, -0.68, 0.06, 0.6, 0.06, [0.35, 0, 0]); // gaffel
  part(moto, box, T('#2b2d33'), 0, 1.15, -0.78, 0.7, 0.05, 0.05);      // styre
  part(moto, box, T('#f2f2ee'), 0, 0.62, -0.95, 0.26, 0.06, 0.3);      // stänkskärm
  // amfibiebåt: orange skrov med vita kanter, vindruta och hjul
  const boat = new THREE.Group();
  part(boat, box, T('#f08a2a'), 0, 0.35, 0.1, 1.3, 0.55, 2.6);
  part(boat, new THREE.ConeGeometry(0.75, 1.1, 4), T('#f08a2a'), 0, 0.35, -1.6, 1.25, 1, 0.5, [-Math.PI / 2, Math.PI / 4, 0]);
  part(boat, box, T('#f4f1ea'), 0, 0.66, 0.1, 1.36, 0.08, 2.66);
  part(boat, box, T('#9fd3ec'), 0, 0.95, -0.55, 1.1, 0.5, 0.06, [-0.35, 0, 0]);
  for (const [x, z] of [[-0.68, -0.8], [0.68, -0.8], [-0.68, 0.9], [0.68, 0.9]]) part(boat, cyl, T('#26272b'), x, 0.22, z, 0.26, 0.14, 0.26, [0, 0, Math.PI / 2]);
  moto.visible = boat.visible = false;
  rider.tilt.add(moto, boat);
  return { moto, boat };
})();
function applyVehicle() {
  veh = selectedVehicle(progress);
  rider.board.visible = veh.id === 'skate';
  vehicleModels.moto.visible = veh.id === 'moto';
  vehicleModels.boat.visible = veh.id === 'boat';
}
applyVehicle();
const RIDER_Y = { skate: 0, moto: 0.55, boat: 0.32 };

// bensin: liter per km
function burnFuel(meters, inWater) {
  if (!veh.fuel) return;
  const rate = inWater ? veh.water : veh.land;
  garage.fuel = Math.max(0, garage.fuel - meters / 1000 * rate * ecoFactor(garage));
}
const inWaterAt = (x, z) => baseH(x, z) < 0.25;

// fri körning (motorcykeln överallt på land, båten i vattnet)
function stepFree(dt) {
  let steer = (input.right || input.keyR ? 1 : 0) - (input.left || input.keyL ? 1 : 0) + input.drag;
  steer = Math.max(-1, Math.min(1, steer));
  const water = inWaterAt(state.x, state.z);
  const reg = regionAt(state.x, state.z);
  const nr = world.nearestRoad(state.x, state.z, 12);
  const onRoad = !!(nr.piece && nr.d < nr.piece.hw);
  state.heading -= steer * (veh.id === 'boat' ? 0.9 : 1.5) * dt * Math.min(1, 0.4 + state.speed / 10);
  // gasen: automatisk så länge det finns bensin
  const rough = { forest: 0.7, birch: 0.75, mountain: 0.6, peak: 0.5, swamp: 0.55, hills: 0.85 }[reg] || 1;
  const top = veh.id === 'boat' ? (water ? veh.max : 6) : onRoad ? veh.roadMax : veh.max * rough;
  if (garage.fuel > 0) state.speed += Math.sign(top - state.speed) * Math.min(Math.abs(top - state.speed), 7 * dt);
  else state.speed = Math.max(0, state.speed - 5 * dt);
  // hopp (motorcykeln)
  if (input.jumpQueued) { input.jumpQueued = false; if (state.grounded && veh.id === 'moto') { state.vy = CFG.jumpSpeed; state.grounded = false; state.crouch = 1; } }
  // dit man kan köra: motorcykeln inte ut i vattnet, båten inte upp på land utanför vägarna
  const ok = (x, z) => {
    if (x < 50 || z < 50 || x > COLS * M_PER_CELL - 50 || z > ROWS * M_PER_CELL - 50) return veh.id === 'boat' && inWaterAt(x, z);
    if (veh.id === 'moto') return !inWaterAt(x, z);
    if (baseH(x, z) < 2.4) return true;
    const n = world.nearestRoad(x, z, 10);
    return !!(n.piece && n.d < n.piece.hw);
  };
  const step = state.speed * dt;
  const nx = state.x - Math.sin(state.heading) * step, nz = state.z - Math.cos(state.heading) * step;
  if (ok(nx, nz)) { state.x = nx; state.z = nz; state.distance += step; burnFuel(step, water); }
  else {
    // studsa längs kanten: vrid mot det håll där det går att köra
    const L = ok(state.x - Math.sin(state.heading + 0.5) * 4, state.z - Math.cos(state.heading + 0.5) * 4);
    state.heading += (L ? 1 : -1) * 2.2 * dt;
    state.speed *= 1 - 2 * dt;
    if (!state.edgeHinted) { state.edgeHinted = true; flash(veh.id === 'moto' ? 'Motorcykeln kan inte köra i vattnet!' : 'Båten kan bara köra på vägarna på land.', 1.6); }
  }
  state.time += dt;
  // höjd
  const ground = veh.id === 'boat' ? Math.max(0.05, world.terrainH(state.x, state.z)) : world.terrainH(state.x, state.z) + 0.02;
  if (state.grounded) { state.vy = 0; state.y += (ground - state.y) * Math.min(1, dt * 12); if (water) state.y = 0.05 + Math.sin(state.time * 2) * 0.06; }
  else { state.vy -= CFG.gravity * dt; state.y += state.vy * dt; if (state.y <= ground) { state.y = ground; state.grounded = true; state.vy = 0; } }
  world.stream(state.x, state.z);
  // båten kör upp på en väg på land: följ vägen
  if (veh.id === 'boat' && !water && onRoad && baseH(state.x, state.z) > 1.6 && world.attach(state.x, state.z, state.heading, 10)) {
    state.free = false; lastRoadHeading = world.roadHere(RS).heading; flash('Upp på vägen!', 1.2);
  }
  commonChecks(dt);
  if (mode === 'play') animateRider(dt, steer);
}

// gemensamt för båda körsätten: framme vid tornet? slut på farten/bensinen?
function commonChecks(dt) {
  if (journey && !arrival && Math.hypot(journey.x - state.x, journey.z - state.z) < ARRIVE) { if (journey.kind === 'garage') endRun(false, true); else startArrival(); return; }
  if (state.grounded && state.speed < 0.4) {
    state.lowTime += dt;
    if (veh.fuel && garage.fuel <= 0 && !state.fuelHinted) { state.fuelHinted = true; flash('Bensinen är slut!', 2); }
    if (state.kicksLeft > 0 && !state.kickHinted) { state.kickHinted = true; flash('Tryck Sparka för att få fart!', 2); }
    if (state.lowTime > (state.kicksLeft > 0 ? 3 : 1.2)) endRun(false);
  } else state.lowTime = 0;
  if (state.speed > 3) state.kickHinted = false;
}

// ============================================================
//  Styrning: knappar, tangentbord och touch
// ============================================================
const input = { left: false, right: false, keyL: false, keyR: false, drag: 0, jumpQueued: false, kickQueued: false };

function bindHold(el, key) {
  if (!el) return;
  const on = (ev) => { ev.preventDefault(); input[key] = true; el.classList.add('down'); };
  const off = () => { input[key] = false; el.classList.remove('down'); };
  el.addEventListener('pointerdown', on);
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(ev, off);
}
bindHold(document.getElementById('btnLeft'), 'left');
bindHold(document.getElementById('btnRight'), 'right');
const btnJump = document.getElementById('btnJump');
btnJump && btnJump.addEventListener('pointerdown', (ev) => { ev.preventDefault(); input.jumpQueued = true; });
const btnKick = document.getElementById('btnKick'), kickCount = document.getElementById('kickCount');
btnKick && btnKick.addEventListener('pointerdown', (ev) => { ev.preventDefault(); input.kickQueued = true; });

window.addEventListener('keydown', (ev) => {
  if (ev.code === 'ArrowLeft' || ev.code === 'KeyA') input.keyL = true;
  else if (ev.code === 'ArrowRight' || ev.code === 'KeyD') input.keyR = true;
  else if (ev.code === 'Space' || ev.code === 'ArrowUp' || ev.code === 'KeyW') { if (fight) input.shootKey = true; else input.jumpQueued = true; ev.preventDefault(); }
  else if (ev.code === 'KeyF') startFight();
  else if (ev.code === 'ArrowDown' || ev.code === 'KeyS') { input.kickQueued = true; ev.preventDefault(); }
  else if (ev.code === 'Escape' && mode === 'play') pauseGame();
});
window.addEventListener('keyup', (ev) => {
  if (ev.code === 'ArrowLeft' || ev.code === 'KeyA') input.keyL = false;
  else if (ev.code === 'ArrowRight' || ev.code === 'KeyD') input.keyR = false;
  else if (ev.code === 'Space' || ev.code === 'ArrowUp' || ev.code === 'KeyW') input.shootKey = false;
});

let touch = null;
canvas.addEventListener('pointerdown', (ev) => {
  touch = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, t: performance.now(), jumped: false };
  canvas.setPointerCapture(ev.pointerId);
});
canvas.addEventListener('pointermove', (ev) => {
  if (!touch || ev.pointerId !== touch.id) return;
  if (fight) {
    // i striden: dra för att sikta
    fight.yaw -= (ev.clientX - (touch.lx ?? touch.x)) * 0.006;
    fight.pitch = Math.max(-0.45, Math.min(0.5, fight.pitch - (ev.clientY - (touch.ly ?? touch.y)) * 0.004));
    touch.lx = ev.clientX; touch.ly = ev.clientY;
    return;
  }
  const dx = ev.clientX - touch.x, dy = ev.clientY - touch.y;
  input.drag = Math.max(-1, Math.min(1, dx / 70));
  // svep upp/ned: byt kameravinkel (mer ovanifrån / mer bakifrån)
  if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 12) {
    touch.jumped = true; // inget hopp på det här trycket
    camView = Math.max(0, Math.min(1, camView - (ev.clientY - (touch.vy ?? touch.y)) * 0.004));
    try { localStorage.setItem('spel.camView', String(camView)); } catch { /* ignoreras */ }
  }
  touch.vy = ev.clientY;
});
const endTouch = (ev) => {
  if (!touch || ev.pointerId !== touch.id) return;
  const moved = Math.hypot(ev.clientX - touch.x, ev.clientY - touch.y);
  if (!fight && !touch.jumped && moved < 15 && performance.now() - touch.t < 250) input.jumpQueued = true;
  touch = null;
  input.drag = 0;
};
canvas.addEventListener('pointerup', endTouch);
canvas.addEventListener('pointercancel', endTouch);

// ============================================================
//  HUD
// ============================================================
const hud = {
  dist: document.getElementById('hudDist'),
  speed: document.getElementById('hudSpeed'),
  road: document.getElementById('hudRoad'),
  msg: document.getElementById('hudMsg'),
  hint: document.getElementById('hint'),
  goal: document.getElementById('hudGoal'),
};
let msgTimer = 0;
function flash(text, secs = 1.5) {
  if (!hud.msg) return;
  hud.msg.textContent = text;
  hud.msg.hidden = false;
  msgTimer = secs;
}
setTimeout(() => hud.hint && hud.hint.classList.add('fade'), 5000);

// ============================================================
//  Fysik
// ============================================================
const RS = {}, RA = {};
let wasOnBig = false, lastRoadHeading = 0;

function step(dt) {
  let steer = (input.right || input.keyR ? 1 : 0) - (input.left || input.keyL ? 1 : 0) + input.drag;
  steer = Math.max(-1, Math.min(1, steer));

  world.roadHere(RS);
  const target = RS.heading - steer * CFG.maxTurn;
  // i snäva kurvor (rondeller) följer man vägen snabbare
  const curv = Math.abs(wrapA(world.roadAhead(3, RA).heading + (world.net.dir < 0 ? Math.PI : 0) - RS.heading));
  state.heading += wrapA(target - state.heading) * Math.min(1, dt * (state.grounded ? 3 + curv * 40 : 1));

  if (input.jumpQueued) {
    input.jumpQueued = false;
    if (state.grounded) { state.vy = CFG.jumpSpeed * perks.jumpFactor; state.grounded = false; state.crouch = 1; }
  }
  // skjut med foten (färdighet)
  if (input.kickQueued) {
    input.kickQueued = false;
    if (state.grounded && state.kicksLeft > 0 && state.kickT <= 0) {
      state.kicksLeft--;
      state.kickT = 0.6;
      if (state.speed < CFG.maxKickSpeed) state.speed = Math.min(CFG.maxKickSpeed, state.speed + perks.kickBoost);
      updateKickButton();
    }
  }
  state.kickT = Math.max(0, state.kickT - dt);

  state.x += -Math.sin(state.heading) * state.speed * dt;
  state.z += -Math.cos(state.heading) * state.speed * dt;
  state.distance += state.speed * dt;
  state.time += dt;
  burnFuel(state.speed * dt, false);

  // vilken väg är vi på? (delningar, korsningar och stora vägen)
  world.update(state.x, state.z, state.heading, dt, steer);
  world.roadHere(RS);
  // skarp sväng (korsning, rondell): kostar fart (mindre med färdigheten Skarpa svängar)
  const kink = Math.max(world.net.turned || 0, Math.abs(wrapA(RS.heading - lastRoadHeading)));
  if (kink > 0.5) {
    state.speed *= 1 - perks.turnLoss * Math.min(1, kink / (Math.PI / 2));
    state.heading = RS.heading - steer * 0.2;
  }
  lastRoadHeading = RS.heading;
  // håll dig på vägen (kanterna studsar tillbaka)
  const d = RS.lat, lim = RS.hw - 0.3;
  // båten kan köra av vägen ner i vattnet (där det är strand eller hav bredvid)
  if (veh.id === 'boat' && Math.abs(d) > lim && steer * Math.sign(d) > 0.3) {
    const sg = Math.sign(d), ox = RS.x + Math.cos(RS.heading) * sg * (lim + 5), oz = RS.z - Math.sin(RS.heading) * sg * (lim + 5);
    if (baseH(ox, oz) < 2.4) { state.free = true; state.x = ox; state.z = oz; flash('Ut i vattnet!', 1.2); animateRider(dt, steer); return; }
  }
  if (Math.abs(d) > lim) {
    const sgn = Math.sign(d);
    state.x = RS.x + Math.cos(RS.heading) * sgn * lim;
    state.z = RS.z - Math.sin(RS.heading) * sgn * lim;
    state.heading = RS.heading + sgn * 0.12;
    state.speed -= state.speed * 1.5 * perks.curbLoss * dt;
  }
  // vägen tar slut (stora vägen vid Hemmet eller stranden)
  if (world.net.atEnd) {
    // båten vid en båtramp: ut i vattnet
    const ax = state.x - Math.sin(RS.heading) * 6, az = state.z - Math.cos(RS.heading) * 6;
    if (veh.id === 'boat' && baseH(ax, az) < 2.4) { state.free = true; flash('Ut i vattnet!', 1.2); animateRider(dt, steer); return; }
    state.speed = Math.max(0, state.speed - 12 * dt);
  }

  const ground = RS.y + (RS.piece.big ? 0.05 : 0.02);
  if (state.grounded) {
    const ahead = world.roadAhead(1, RA).y + (RS.piece.big ? 0.05 : 0.02);
    // backar: nedför ger fart, uppför bromsar. Rullmotstånd och luftmotstånd bromsar alltid.
    const slope = ahead - ground;
    if (veh.fuel) {
      // motorfordon: gasar själv upp till toppfarten så länge det finns bensin
      state.speed -= slope * CFG.slopeEffect * 0.3 * dt;
      if (garage.fuel > 0) state.speed += Math.sign(veh.roadMax - state.speed) * Math.min(Math.abs(veh.roadMax - state.speed), 6 * dt);
      else state.speed -= 4 * dt;
    } else {
      state.speed -= slope * CFG.slopeEffect * (slope < 0 ? perks.downhillFactor : 1) * dt;
      if (state.speed > 0) state.speed -= (CFG.rollFriction * perks.rollFactor + CFG.drag * perks.dragFactor * state.speed * state.speed) * dt;
    }
    const vyGround = (ground - state.y) / dt;
    if (vyGround < state.vy - CFG.gravity * dt * 6 && state.speed > 20) {
      state.grounded = false;
      state.y += state.vy * dt;
    } else {
      state.vy = vyGround;
      state.y = ground;
    }
  } else {
    state.vy -= CFG.gravity * dt;
    state.y += state.vy * dt;
    state.air += dt;
    if (state.y <= ground) {
      state.y = ground; state.vy = 0; state.grounded = true;
      // landningsfart (Luft-grenen): högst en gång var 2:a sekund och bara upp till sparkfarten + 6
      if (state.air > 0.45 && state.boostsLeft > 0) {
        state.boostsLeft--;
        state.speed = Math.max(state.speed, Math.min(CFG.maxKickSpeed + 6, state.speed + 3));
        flash(`Fartlandning! (${state.boostsLeft} kvar)`, 1);
      }
      if (state.air > 0.9) flash(state.air > 1.6 ? 'Snyggt!' : 'Landat!', 1);
      state.air = 0; state.crouch = 0.7;
    }
  }
  state.speed = Math.max(0, Math.min(CFG.maxSpeed, state.speed));

  commonChecks(dt);
  if (mode !== 'play' || arrival) return;

  // tala om när vägen delar sig
  const fork = world.nextFork();
  if (fork && fork.dist < 150 && !world.net.forkNotified.has(`${fork.piece.id}:${fork.atEnd}`)) {
    world.net.forkNotified.add(`${fork.piece.id}:${fork.atEnd}`);
    const opts = describeOptions(RS.heading, fork.options).map(optText);
    const round = fork.options.some((o) => o.q.ra), sharp = fork.options.some((o) => Math.abs(o.rel) > 1.1);
    const head = round ? '⭕ Rondell! Styr mot den avfart du vill ta.' : sharp ? '⚠️ Skarp korsning – styr åt det håll du vill!' : 'Vägen delar sig!';
    if (fork.options.length > 1 || sharp) flash(`${head}\n${[...new Set(opts)].join('\n')}`, 3.2);
  }
  // ut på stora vägen?
  if (world.net.onBig !== wasOnBig) {
    wasOnBig = world.net.onBig;
    if (wasOnBig) flash('Du är på Stora vägen!\nHär går vättarna mot Hemmet.', 2.5);
  }

  animateRider(dt, steer);
}

function animateRider(dt, steer) {
  const r = rider, t = state.time, sp = Math.min(1, state.speed / 25);
  r.root.position.set(state.x, state.y, state.z);
  r.root.rotation.y = state.heading;
  const lean = -steer * 0.3 * Math.min(1, state.speed / 14);
  r.tilt.rotation.z += (lean - r.tilt.rotation.z) * Math.min(1, dt * 8);
  r.tilt.rotation.x = state.grounded ? 0 : Math.max(-0.35, Math.min(0.35, -state.vy * 0.03));
  state.crouch = Math.max(0, state.crouch - dt * 3);
  const bend = 0.1 + state.crouch * 0.22 + (state.grounded ? Math.sin(state.distance * 0.5) * 0.015 : 0);
  r.body.position.y = -bend + RIDER_Y[veh.id];
  r.legs.forEach((l) => { l.scale.y = 1 - bend * 0.55; });
  // skjut: bakre foten trycker bakåt mot marken
  const kp = state.kickT > 0 ? Math.sin((1 - state.kickT / 0.6) * Math.PI) : 0;
  r.legs[1].position.z = 0.08 + kp * 0.4;
  r.legs[1].position.y = 0.24 - kp * 0.2;
  r.legs[1].position.x = 0.13 + kp * 0.06;
  r.torso.rotation.x = -0.12 - bend * 0.5 - sp * 0.08;
  const spread = state.grounded ? 0.2 + Math.abs(steer) * 0.8 + sp * 0.15 + kp * 0.4 : 1.25;
  r.arms[0].rotation.z += (-spread - r.arms[0].rotation.z) * Math.min(1, dt * 6);
  r.arms[1].rotation.z += (spread - r.arms[1].rotation.z) * Math.min(1, dt * 6);
  r.arms.forEach((a, i) => { a.rotation.x = Math.sin(t * 2 + i) * 0.08 + 0.15; });
  r.head.rotation.y = steer * 0.3;
  r.tail.rotation.x = 0.12 * sp + Math.sin(t * 14) * 0.05 * sp;
  r.tail.scale.z = 0.24 + Math.sin(t * 11) * 0.015 * sp;
  r.hairTufts.forEach((h, i) => { h.rotation.x = 1.9 - sp * 0.3 + Math.sin(t * 13 + i) * 0.12 * sp; });
  if (veh.id === 'moto' || veh.id === 'boat') {
    // framåtlutad, händerna på styret/ratten, böjda ben
    const moto = veh.id === 'moto';
    r.torso.rotation.x = moto ? -0.55 - sp * 0.1 : -0.3;
    r.arms.forEach((a, i) => { a.rotation.x = moto ? 1.05 : 0.9; a.rotation.z = (i ? 1 : -1) * (moto ? 0.32 : 0.2); });
    r.legs.forEach((l) => { l.scale.y = moto ? 0.78 : 0.9; });
    r.head.rotation.x = moto ? 0.35 : 0.15;
    r.body.position.y = RIDER_Y[veh.id] + (moto ? Math.sin(t * 9) * 0.015 * sp : 0);
    r.tilt.rotation.z += (-steer * (moto ? 0.35 : 0.12) - r.tilt.rotation.z) * Math.min(1, dt * 8);
  } else r.head.rotation.x = 0;
}

// ============================================================
//  Strid: stanna vid Stora vägen och skjut på vättarna.
//  En vätte på kartan = 15 vättar här. Tornen gör sitt som vanligt (syns om man står nära).
// ============================================================
const V3 = {
  fog: { hp: 1.6, speed: 5, dps: 2, scale: 1, color: '#eef3fa' },
  fast: { hp: 1, speed: 7, dps: 1.6, scale: 0.8, color: '#ffffff' },
  heavy: { hp: 5, speed: 3.5, dps: 4, scale: 1.4, color: '#b9c3d6' },
  boss: { hp: 25, speed: 2.6, dps: 10, scale: 2.4, color: '#6f7d99' },
};
const PER_ENEMY = 15;
const FIGHT_KILL_POINTS = 0.6;
// profilen nedifrån och upp, så att ytorna vänder utåt (annars blir vättarna svarta)
const vatteGeo = new THREE.LatheGeometry([[0.5, 0.0], [0.72, 0.12], [0.6, 0.6], [0.55, 1.1], [0.48, 1.5], [0.3, 1.7], [0.001, 1.75]].map(([x, y]) => new THREE.Vector2(x, y)), 14);
const VMAX = 260;
const vBody = new THREE.InstancedMesh(vatteGeo, toon('#ffffff', { side: THREE.DoubleSide }), VMAX);
const vOutline = new THREE.InstancedMesh(vatteGeo, outlineMaterial(0.025, '#1d2a3a'), VMAX);
vOutline.instanceMatrix = vBody.instanceMatrix;
const vEyes = new THREE.InstancedMesh(new THREE.SphereGeometry(0.09, 8, 6), new THREE.MeshBasicMaterial({ color: '#1d2433' }), VMAX * 2);
const shotMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), toon('#ffffff'), 80);
for (const m of [vBody, vOutline, vEyes, shotMesh]) { m.count = 0; m.frustumCulled = false; scene.add(m); }
vBody.setColorAt(0, WHITE); shotMesh.setColorAt(0, WHITE);
const fxGroup = new THREE.Group();
scene.add(fxGroup);

const FIGHT_RANGE = 30;  // man måste vara på Stora vägen för att slåss
const FIGHT_RANGE_SEA = 90; // med båten: nära sjövägen
let fight = null;
let arrival = null;
const fightUI = {
  btn: document.getElementById('btnFight'), hud: document.getElementById('fightHud'), hp: document.getElementById('fightHp'),
  hpText: document.getElementById('fightHpText'), info: document.getElementById('fightInfo'), cross: document.getElementById('crosshair'),
  shoot: document.getElementById('btnShoot'), end: document.getElementById('btnEndFight'),
};
fightUI.btn.addEventListener('click', () => startFight());
fightUI.end.addEventListener('click', () => endFight('quit'));
const shootOn = (ev) => { ev.preventDefault(); if (fight) fight.shoot = true; fightUI.shoot.classList.add('down'); };
const shootOff = () => { if (fight) fight.shoot = false; fightUI.shoot.classList.remove('down'); };
fightUI.shoot.addEventListener('pointerdown', shootOn);
for (const e of ['pointerup', 'pointercancel', 'pointerleave']) fightUI.shoot.addEventListener(e, shootOff);

// kameran i striden: över axeln, i siktets riktning
function updateFightCamera(dt) {
  const f = fight, P = playerPos(PP);
  const fx_ = -Math.sin(f.yaw), fz_ = -Math.cos(f.yaw), rx = Math.cos(f.yaw), rz = -Math.sin(f.yaw);
  const target = new THREE.Vector3(P.x - fx_ * 3.4 + rx * 0.8, P.y + 2.1, P.z - fz_ * 3.4 + rz * 0.8);
  camera.position.lerp(target, Math.min(1, dt * 10));
  camLook.set(P.x + fx_ * 30 * Math.cos(f.pitch) + rx * 0.8, P.y + 1.6 + Math.sin(f.pitch) * 30, P.z + fz_ * 30 * Math.cos(f.pitch) + rz * 0.8);
  camera.lookAt(camLook);
  camHeading = f.yaw;
  const baseFov = camera.aspect < 1 ? 70 : 58;
  camera.fov += (baseFov - camera.fov) * Math.min(1, dt * 3);
  camera.updateProjectionMatrix();
}

function bigPoint(i, lat, out = {}) {
  const big = fight ? fight.route : world.big, f = Math.max(0, Math.min(big.N - 1.001, i));
  big.sample(f, out);
  out.x += Math.cos(out.heading) * lat; out.z -= Math.sin(out.heading) * lat;
  return out;
}
const pathDOf = (bi, route) => route.sea ? bi * STEP / M_PER_CELL
  : PATH.seg[PATH.landIdx] + (bi / (world.big.N - 1)) * (PATH.len - PATH.seg[PATH.landIdx]);
// var kan man slåss? vid Stora vägen, eller ute på sjövägen med båten
function fightSpot() {
  const bi = world.bigIndexNear(state.x, state.z, FIGHT_RANGE);
  if (bi !== null) return { route: world.big, i: bi };
  if (veh.id === 'boat' && state.free) { const si = world.seaIndexNear(state.x, state.z, FIGHT_RANGE_SEA); if (si !== null) return { route: world.sea, i: si }; }
  return null;
}

function startFight() {
  if (mode !== 'play' || fight || arrival) return;
  const spot = fightSpot();
  if (!spot) return;
  const bi = spot.i, big = spot.route, h = big.HD[bi];
  const lat = Math.max(-(BIG_HW + 12), Math.min(BIG_HW + 12, (state.x - big.X[bi]) * Math.cos(h) - (state.z - big.Z[bi]) * Math.sin(h)));
  fight = {
    route: big, bi, lat, hp: 100, max: 100, earned: 0, vattar: [], groups: [], pending: [], towerShots: [], lastRelease: -99, shots: [], kills: 0, cd: 0, t: 0,
    yaw: h + Math.PI, pitch: -0.04, weapon: weaponOf(progress), shoot: false, msgShown: false,
  };
  state.speed = 0;
  worldMap.fight.begin(pathDOf(bi, big), spawnGroup);
  document.body.classList.add('fighting');
  fightUI.hud.hidden = false; fightUI.cross.hidden = false; fightUI.shoot.hidden = false; fightUI.btn.hidden = true;
  if (hud.hint) hud.hint.classList.add('fade');
  flash(`Vättarna kommer!\nDra för att sikta, tryck Skjut.\n${fight.weapon.icon} ${fight.weapon.name}`, 3);
}

// en vätte på kartan har nått min plats: 15 vättar dyker upp längre upp på vägen
function spawnGroup(e) {
  if (!fight) return;
  // en grupp i taget (nästa släpps när de flesta i förra är borta), annars blir det övermäktigt
  fight.pending.push(e);
}
function releaseGroup(e) {
  const T = V3[e.type] || V3.fog, mul = Math.sqrt(worldMap.fight.run ? worldMap.fight.run.mul : 1);
  const g = { e, alive: 0, done: 0 };
  fight.groups.push(g);
  for (let k = 0; k < PER_ENEMY; k++) {
    const i = Math.max(Math.random() * 3, fight.bi - 22 - k * 1.2 - Math.random() * 3); // alltid på vägen, 45–70 m bort
    const lat = (Math.random() * 2 - 1) * (BIG_HW - 0.8);
    const p = bigPoint(i, lat);
    fight.vattar.push({ g, type: e.type, T, i, lat, x: p.x, z: p.z, y: p.y, hp: T.hp * mul, alive: true, bob: Math.random() * 6 });
    g.alive++;
  }
}

function killVatte(v, byTower = false) {
  if (!v.alive || !v.g) return;
  v.alive = false;
  v.g.alive--; v.g.done++;
  if (!byTower) {
    fight.kills++;
    fight.earned += FIGHT_KILL_POINTS; // poäng för varje vätte man själv skjuter
    // en av femton: kartans vätte tar motsvarande skada
    if (v.g.e && v.g.e.hp > 0) v.g.e.hp -= v.g.e.max / PER_ENEMY + 1e-6;
  }
  fx('poof', v.x, v.y + 1, v.z);
}

// ett torn skjuter på en vätte (syns när man står nära)
const towerShotMats = {
  sling: toon('#7d7468'), water: new THREE.MeshBasicMaterial({ color: '#5fb8ff', transparent: true, opacity: 0.85 }),
  fire: new THREE.MeshBasicMaterial({ color: '#ff7a1f' }),
  light: new THREE.MeshBasicMaterial({ color: '#fff1a0', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
};
function towerShot(tw, v) {
  v.doomed = true;
  const from = { x: tw.x, y: tw.y + 28.5, z: tw.z };
  const dist = Math.hypot(v.x - from.x, v.y - from.y, v.z - from.z);
  const ts = { type: tw.type, from, v, t: 0, dist, dur: tw.type === 'light' ? 0.35 : dist / (tw.type === 'fire' ? 45 : 60) };
  if (tw.type === 'light') {
    // ljusstråle från lyktan till vätten
    const len = dist, geo = new THREE.CylinderGeometry(0.5, 0.5, len, 8, 1, true).translate(0, len / 2, 0).rotateX(Math.PI / 2);
    ts.mesh = new THREE.Mesh(geo, towerShotMats.light.clone());
    ts.mesh.position.set(from.x, from.y, from.z);
    ts.mesh.lookAt(v.x, v.y + 1, v.z);
    ts.beam = true;
    killVatte(v, true);
    ts.v = { x: v.x, y: v.y, z: v.z, alive: false };
  } else {
    const r = tw.type === 'fire' ? 0.8 : tw.type === 'sling' ? 0.6 : 0.5;
    ts.mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), towerShotMats[tw.type]);
    if (tw.type !== 'sling') ts.trail = [0, 1, 2, 3].map((n) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r * (0.8 - n * 0.15), 8, 6), towerShotMats[tw.type]); fxGroup.add(m); m.userData = { keep: true }; return m; });
  }
  ts.mesh.userData = { keep: true };
  fxGroup.add(ts.mesh);
  fight.towerShots.push(ts);
}

function fx(kind, x, y, z, x2, y2, z2) {
  const t = kind === 'tracer' ? 0.25 : 0.4;
  let obj;
  if (kind === 'tracer') {
    obj = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x, y, z), new THREE.Vector3(x2, y2, z2)]), new THREE.LineBasicMaterial({ color: '#ffd23f' }));
  } else {
    obj = new THREE.Mesh(new THREE.SphereGeometry(kind === 'boom' ? 1 : 0.6, 10, 8), new THREE.MeshBasicMaterial({ color: kind === 'boom' ? '#ff9a3a' : '#ffffff', transparent: true, opacity: 0.8 }));
    obj.position.set(x, y, z);
  }
  obj.userData = { t, max: t, kind };
  fxGroup.add(obj);
}

const playerPos = (out = {}) => {
  const p = bigPoint(fight.bi, fight.lat, out);
  p.y = fight.route.sea ? 0.05 : Math.abs(fight.lat) <= BIG_HW ? p.y + 0.05 : Math.max(0.05, world.terrainH(p.x, p.z));
  return p;
};
const PP = {}, VP = {};

function fightStep(dt) {
  const f = fight;
  f.t += dt;
  const W = f.weapon;
  // kliv åt sidan
  const side = (input.right || input.keyR ? 1 : 0) - (input.left || input.keyL ? 1 : 0);
  // sidled räknas i förhållande till vägen; sikta åt andra hållet = byt håll på knapparna
  const facing = Math.cos(wrapA(f.yaw - f.route.HD[f.bi])) > 0 ? 1 : -1;
  f.lat = Math.max(-(BIG_HW + 12), Math.min(BIG_HW + 12, f.lat + side * facing * 4 * dt));
  const P = playerPos(PP);
  state.x = P.x; state.z = P.z; state.y = P.y; state.heading = f.yaw; state.speed = 0;

  // kartans våg går vidare i bakgrunden (tornen skjuter som vanligt)
  const run = worldMap.fight.run;
  worldMap.fight.step(dt);
  // släpp fram nästa grupp när det är lugnare
  while (f.pending.length && (f.pending[0].hp <= 0 || !run || !run.enemies.includes(f.pending[0]))) f.pending.shift();
  if (f.pending.length && (f.vattar.length < 5 || f.t - f.lastRelease > 25)) { releaseGroup(f.pending.shift()); f.lastRelease = f.t; }

  // torn som skadat en kartvätte: lika många vättar här träffas av tornets projektiler
  for (const g of f.groups) {
    if (!g.e) continue;
    const gone = !run || !run.enemies.includes(g.e) || g.e.hp <= 0;
    const shouldLive = gone ? 0 : Math.ceil(Math.max(0, g.e.hp) / g.e.max * PER_ENEMY);
    let living = 0;
    for (const v of f.vattar) if (v.g === g && v.alive && !v.doomed) living++;
    let extra = living - Math.min(living, shouldLive);
    for (const v of f.vattar) {
      if (extra <= 0) break;
      if (v.g !== g || !v.alive || v.doomed) continue;
      const tw = nearestTowerTo(v.x, v.z);
      if (tw && Math.hypot(tw.x - P.x, tw.z - P.z) < 1500) towerShot(tw, v); else killVatte(v, true);
      extra--;
    }
  }
  // tornens projektiler
  for (const ts of f.towerShots) {
    ts.t += dt;
    const k = Math.min(1, ts.t / ts.dur), v = ts.v;
    const tx = v.x, ty = v.y + 1, tz = v.z;
    if (ts.beam) { ts.mesh.material.opacity = 0.9 * (1 - k); }
    else {
      const arc = ts.type === 'sling' ? Math.sin(k * Math.PI) * ts.dist * 0.15 : 0;
      ts.mesh.position.set(ts.from.x + (tx - ts.from.x) * k, ts.from.y + (ty - ts.from.y) * k + arc, ts.from.z + (tz - ts.from.z) * k);
      if (ts.trail) for (let n = 0; n < ts.trail.length; n++) { const kk = Math.max(0, k - (n + 1) * 0.04); ts.trail[n].position.set(ts.from.x + (tx - ts.from.x) * kk, ts.from.y + (ty - ts.from.y) * kk, ts.from.z + (tz - ts.from.z) * kk); }
    }
    if (k >= 1) {
      ts.done = true;
      if (ts.type === 'fire') fx('boom', tx, ty, tz);
      if (ts.type === 'water') fx('poof', tx, ty, tz);
      killVatte(v, true);
    }
  }
  for (const ts of f.towerShots) if (ts.done) { for (const m of [ts.mesh, ...(ts.trail || [])]) { fxGroup.remove(m); m.geometry.dispose(); } }
  f.towerShots = f.towerShots.filter((ts) => !ts.done);

  // vättarna går längs vägen. Står man på vägen går de rakt mot en; annars bara om man är nära.
  const onRoad = Math.abs(f.lat) < BIG_HW + 2;
  let attackers = 0;
  for (const v of f.vattar) {
    if (!v.alive) continue;
    const dP = Math.hypot(v.x - P.x, v.z - P.z);
    const ahead = v.i < f.bi + 2; // har inte passerat mig än
    let tx, tz;
    if ((onRoad && ahead && dP < 90) || dP < 8) { tx = P.x; tz = P.z; v.i = Math.max(v.i, f.bi - dP / STEP); }
    else { v.i += (v.T.speed / STEP) * dt; const q = bigPoint(v.i + 2, v.lat, VP); tx = q.x; tz = q.z; }
    let dx = tx - v.x, dz = tz - v.z;
    // knuffa isär så att de inte står i en hög
    for (const u of f.vattar) {
      if (u === v || !u.alive) continue;
      const ox = v.x - u.x, oz = v.z - u.z, od = Math.hypot(ox, oz), min = 0.9 * (v.T.scale + u.T.scale);
      if (od > 0.001 && od < min) { dx += ox / od * (min - od) * 4; dz += oz / od * (min - od) * 4; }
    }
    const d = Math.hypot(dx, dz);
    const reach = 1.3 + v.T.scale * 0.4;
    if (dP < reach && attackers < 4) { f.hp -= v.T.dps * dt; attackers++; v.attack = true; } // nära: den skadar mig
    else v.attack = false;
    if (d > 0.01 && !(v.attack && dP < reach * 0.8)) { const sp = Math.min(d, v.T.speed * dt); v.x += dx / d * sp; v.z += dz / d * sp; }
    v.y = Math.max(f.route.sea ? 0.05 : -50, world.terrainH(v.x, v.z));
    const n = world.nearestRoad(v.x, v.z, 8);
    if (n.piece && n.d < BIG_HW) v.y = Math.max(v.y, n.y + 0.05);
    // efter en stund vid mig går den vidare förbi (och det kostar mig lite hp)
    if (dP < reach) { v.stay = (v.stay || 0) + dt; if (v.stay > 6) { v.i = f.bi + 4; v.stay = -99; } }
    if (v.i > f.bi + 3 && dP > 3 && !v.passing) { v.passing = true; }
    if (v.passing) { v.i += (v.T.speed / STEP) * dt; }
    if (v.i > f.bi + 18 && dP > 10) { v.alive = false; v.g.alive--; v.g.done++; f.hp -= 3 * v.T.scale; f.passed = (f.passed || 0) + 1; }
  }
  // grupper som är klara: kartans vätte fortsätter (med den hälsa den har kvar)
  for (const g of f.groups) {
    if (g.e && g.alive === 0) { g.e.hold = false; g.e = null; }
  }

  // skjut
  f.cd -= dt;
  if ((f.shoot || input.shootKey) && f.cd <= 0) {
    f.cd = 1 / W.rate;
    const dir = new THREE.Vector3(-Math.sin(f.yaw) * Math.cos(f.pitch), Math.sin(f.pitch), -Math.cos(f.yaw) * Math.cos(f.pitch));
    f.shots.push({ x: P.x, y: P.y + 1.5, z: P.z, vx: dir.x * W.speed, vy: dir.y * W.speed + 1.5, vz: dir.z * W.speed, t: 0 });
    rider.arms[1].rotation.x = -1.6;
  }
  for (const s of f.shots) {
    s.t += dt;
    s.vy -= 6 * dt; // lite båge
    s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
    for (const v of f.vattar) {
      if (!v.alive) continue;
      const r = 0.65 * v.T.scale, cy = v.y + 1.0 * v.T.scale;
      if ((v.x - s.x) ** 2 + (cy - s.y) ** 2 + (v.z - s.z) ** 2 < r * r) {
        s.hit = true;
        if (W.splash) {
          fx('boom', s.x, s.y, s.z);
          for (const u of f.vattar) if (u.alive && Math.hypot(u.x - s.x, u.z - s.z) < W.splash) { u.hp -= W.dmg; if (u.hp <= 0) killVatte(u); }
        } else { v.hp -= W.dmg; if (v.hp <= 0) killVatte(v); }
        break;
      }
    }
    if (s.t > 2.5 || s.y < world.terrainH(s.x, s.z) - 0.5) s.hit = true;
  }
  f.shots = f.shots.filter((s) => !s.hit);
  f.vattar = f.vattar.filter((v) => v.alive);

  // effekter
  for (const o of [...fxGroup.children]) {
    if (o.userData.keep) continue;
    o.userData.t -= dt;
    if (o.material.opacity !== undefined && o.userData.kind !== 'tracer') { o.material.opacity = 0.8 * o.userData.t / o.userData.max; o.scale.setScalar(1 + (1 - o.userData.t / o.userData.max) * 1.5); }
    if (o.userData.t <= 0) { fxGroup.remove(o); o.geometry.dispose(); o.material.dispose(); }
  }

  drawVattar();
  // gubben: står på marken, vänd mot siktet
  rider.root.position.set(P.x, P.y, P.z);
  rider.root.rotation.y = f.yaw;
  rider.tilt.rotation.set(0, 0, 0);
  rider.body.position.y = -0.05;
  rider.arms[1].rotation.x += (-0.6 - rider.arms[1].rotation.x) * Math.min(1, dt * 6);
  rider.arms[0].rotation.z = -0.3;

  if (f.hp <= 0) { f.hp = 0; endFight('ko'); return; }
  if (!worldMap.fight.run) endFight('done');
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _c = new THREE.Color();
function drawVattar() {
  const f = fight;
  let n = 0, ne = 0;
  const t = performance.now() / 1000;
  for (const v of f.vattar) {
    if (n >= VMAX) break;
    const sc = v.T.scale, face = Math.atan2(-(state.x - v.x), -(state.z - v.z));
    _q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), face);
    _p.set(v.x, v.y + Math.sin(t * 4 + v.bob) * 0.08, v.z);
    vBody.setMatrixAt(n, _m.compose(_p, _q, _s.set(sc, sc, sc)));
    vBody.setColorAt(n, _c.set(v.T.color));
    // ögonen sitter på framsidan (mot spelaren)
    const fx_ = -Math.sin(face), fz_ = -Math.cos(face), rx = Math.cos(face), rz = -Math.sin(face);
    for (const side of [-1, 1]) {
      const ex = v.x + rx * side * 0.18 * sc + fx_ * 0.46 * sc, ez = v.z + rz * side * 0.18 * sc + fz_ * 0.46 * sc;
      vEyes.setMatrixAt(ne++, _m.compose(_p.set(ex, v.y + 1.38 * sc, ez), _q, _s.set(sc, sc * 1.3, sc)));
    }
    n++;
  }
  vBody.count = vOutline.count = n; vEyes.count = ne;
  vBody.instanceMatrix.needsUpdate = true; vEyes.instanceMatrix.needsUpdate = true;
  if (vBody.instanceColor) vBody.instanceColor.needsUpdate = true;
  let k = 0;
  for (const s of f.shots) {
    if (k >= 80) break;
    const r = f.weapon.size;
    shotMesh.setMatrixAt(k, _m.compose(_p.set(s.x, s.y, s.z), _q.identity(), _s.set(r, r, r)));
    shotMesh.setColorAt(k, _c.set(f.weapon.color));
    k++;
  }
  shotMesh.count = k;
  shotMesh.instanceMatrix.needsUpdate = true;
  if (shotMesh.instanceColor) shotMesh.instanceColor.needsUpdate = true;
}

function nearestTowerTo(x, z) {
  let best = null, bd = Infinity;
  for (const [key, t] of Object.entries((progress.td && progress.td.towers) || {})) {
    if (!t.built || t.type === 'tele') continue;
    const tp = towerXY(key);
    const tx = tp.x * M_PER_CELL, tz = tp.y * M_PER_CELL, d = Math.hypot(tx - x, tz - z);
    if (d < bd) { bd = d; best = { x: tx, z: tz, y: isSeaTower(t.type) ? 0 : Math.max(1, baseH(tx, tz)), type: ({ mine: 'fire', buoy: 'sling' })[t.type] || t.type }; }
  }
  return best;
}

function endFight(reason) {
  if (!fight) return;
  const kills = fight.kills, bi = fight.bi, yaw = fight.yaw, earned = Math.floor(fight.earned);
  progress.points += earned;
  worldMap.fight.end();
  if (worldMap.fight.run) worldMap.fight.finish(); // resten av vågen avgörs på kartan
  const msg = worldMap.fight.message;
  fight = null;
  vBody.count = vOutline.count = vEyes.count = shotMesh.count = 0;
  for (const o of [...fxGroup.children]) fxGroup.remove(o);
  document.body.classList.remove('fighting');
  fightUI.hud.hidden = true; fightUI.cross.hidden = true; fightUI.shoot.hidden = true;
  const summary = `Du besegrade ${kills} vättar (+${earned} p). ${msg ? msg.text : ''}`;
  const title = reason === 'ko' ? 'Du blev omkullknuffad!' : reason === 'done' ? 'Vågen är över!' : 'Striden avslutad.';
  // efter en strid: tillbaka till kartan
  endRun(reason === 'quit', false, { title, note: summary, toMap: true });
}

// ---------- framme vid tornet: stanna och se det byggas ----------
function startArrival() {
  const tp = towerXY(journey.key);
  const tx = tp.x * M_PER_CELL, tz = tp.y * M_PER_CELL;
  arrival = { t: 0, tx, tz, ty: journey.sea ? 0 : Math.max(1, baseH(tx, tz)), built: false, v0: state.speed };
  if (hud.goal) hud.goal.hidden = true;
  flash('Framme! Tornet byggs…', 2);
}
const camVantage = new THREE.Vector3(), camTowerLook = new THREE.Vector3();
function arrivalStep(dt) {
  const a = arrival;
  a.t += dt;
  // bromsa in
  state.speed = Math.max(0, a.v0 * (1 - a.t / 1.4));
  state.x += -Math.sin(state.heading) * state.speed * dt;
  state.z += -Math.cos(state.heading) * state.speed * dt;
  if (state.free) state.y = veh.id === 'boat' ? Math.max(0.05, world.terrainH(state.x, state.z)) : world.terrainH(state.x, state.z) + 0.02;
  else { world.update(state.x, state.z, state.heading, dt); world.roadHere(RS); state.y = RS.y + 0.02; }
  animateRider(dt, 0);
  // tornet växer upp ur byggställningen
  if (!a.built && a.t > 1.2) { a.built = true; buildTowers(journey.key, journey.key); }
  if (a.built && arrivalTower) arrivalTower.scale.y = Math.min(1, 0.05 + (a.t - 1.2) / 1.6);
  // kameran glider ut och visar tornet
  const dx = state.x - a.tx, dz = state.z - a.tz, d = Math.hypot(dx, dz) || 1;
  camVantage.set(a.tx + dx / d * 48, a.ty + 16, a.tz + dz / d * 48);
  camTowerLook.set(a.tx, a.ty + 11, a.tz);
  const k = Math.min(1, dt * 1.6);
  camera.position.lerp(camVantage, k);
  camLook.lerp(camTowerLook, k);
  camera.lookAt(camLook);
  if (a.t > 4.6) { arrival = null; endRun(false, true); }
}

// ============================================================
//  Kamera (lågt bakom, som i bild 1)
// ============================================================
let camHeading = state.heading;
let camView = 0.15;
try { camView = Number(localStorage.getItem('spel.camView') ?? 0.15); } catch { /* ignoreras */ }
const camPos = new THREE.Vector3(), camTarget = new THREE.Vector3(), camLook = new THREE.Vector3();
function updateCamera(dt, snap = false) {
  camHeading += wrapA(state.heading - camHeading) * (snap ? 1 : Math.min(1, dt * 2.5));
  // camView 0 = lågt bakom, 1 = högt ovanifrån (svep upp och ned)
  const back = (3.4 + state.speed * 0.03) * (1 + camView * 0.7), up = 1.65 + camView * 7;
  const tx = state.x + Math.sin(camHeading) * back;
  const tz = state.z + Math.cos(camHeading) * back;
  let ty = Math.max(state.y + up, world.terrainH(tx, tz) + 1.0);
  // se till att siktlinjen mot figuren går fri från terrängen
  const headY = state.y + 1.2;
  for (const f of [0.33, 0.66]) {
    const gy = world.terrainH(tx + (state.x - tx) * f, tz + (state.z - tz) * f) + 0.6;
    if (ty * (1 - f) + headY * f < gy) ty = (gy - headY * f) / (1 - f);
  }
  camTarget.set(tx, ty, tz);
  if (snap) camPos.copy(camTarget); else camPos.lerp(camTarget, Math.min(1, dt * 6));
  camera.position.copy(camPos);
  camLook.set(state.x - Math.sin(camHeading) * (12 - camView * 6), state.y + 1.15 - camView * 0.6, state.z - Math.cos(camHeading) * (12 - camView * 6));
  camera.lookAt(camLook);
  const baseFov = camera.aspect < 1 ? 70 : 58;
  camera.fov += (baseFov + state.speed * 0.25 - camera.fov) * Math.min(1, dt * 2);
  camera.updateProjectionMatrix();
}

// ============================================================
//  Världsuppdatering
// ============================================================
function updateWorld(dt, force = false) {
  updateTerrain(nearTerrain, 240, 30, force);
  farTimer -= dt;
  if (force || (farDirty && farTimer <= 0)) { updateTerrain(farTerrain, 1100, 0, true); farDirty = false; farTimer = 0.8; }
  else updateTerrain(farTerrain, 1100, 150, false);
  updateProps();
  sky.position.copy(camera.position);
  sea.position.set(state.x, 0, state.z);
  sun.position.set(state.x + SUN_OFFSET.x, state.y + SUN_OFFSET.y, state.z + SUN_OFFSET.z);
  sun.target.position.set(state.x, state.y, state.z);
}

// ============================================================
//  Grafikinställningar (från menyn)
// ============================================================
const post = createPost(renderer);
function applySettings(s) {
  post.setLines(s.lines !== false);
  document.body.classList.toggle('hide-ctl', s.buttons === false);
  setMapStyle(s.mapStyle || 'classic');
}
// ögat bredvid paus: visa/dölj knapparna nere i bild
document.getElementById('ctlToggle').addEventListener('click', () => {
  let st = {};
  try { st = JSON.parse(localStorage.getItem('spel.settings') || '{}'); } catch { /* ignoreras */ }
  st.buttons = st.buttons === false;
  try { localStorage.setItem('spel.settings', JSON.stringify(st)); } catch { /* ignoreras */ }
  window.dispatchEvent(new CustomEvent('spel-settings', { detail: st }));
});
try { applySettings(JSON.parse(localStorage.getItem('spel.settings') || '{}')); } catch { applySettings({}); }
window.addEventListener('spel-settings', (ev) => applySettings(ev.detail || {}));

// ============================================================
//  Huvudloop
// ============================================================
function resize() {
  const { width, height } = canvas.getBoundingClientRect();
  renderer.setSize(width, height, false);
  post.setSize(width, height, renderer.getPixelRatio());
  camera.aspect = width / Math.max(1, height);
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

world.update(state.x, state.z, state.heading, 0);
updateCamera(0, true);
updateWorld(0, true);
for (let i = 0; i < 60 && updateProps(20) > 0; i++); // fyll världen direkt vid start

// ============================================================
//  Rundor och menyer: huvudmeny → spel → paus / slut → färdigheter
// ============================================================
let mode = 'menu';
const $ = (id) => document.getElementById(id);
const screens = { menu: $('screenMenu'), pause: $('screenPause'), over: $('screenOver'), skills: $('screenSkills'), map: $('screenMap'), garage: $('screenGarage') };
let skillsReturn = 'menu';

let current = 'menu';
function show(name) {
  if (current === 'map' && name !== 'map') worldMap.hide();
  current = name;
  for (const [k, el] of Object.entries(screens)) if (el) el.hidden = k !== name;
  document.body.className = `mode-${name === 'play' ? 'play' : 'menu'}`;
  if (name === 'menu') { $('menuPoints').textContent = progress.points; $('menuBest').textContent = `${progress.best} m`; }
  if (name === 'skills') { $('skillPoints').textContent = progress.points; skillTree.render(); }
  if (name === 'map') { $('mapPoints').textContent = progress.points; worldMap.show(); }
  if (name === 'garage') { const upd = () => { $('garagePoints').textContent = progress.points; applyVehicle(); $('menuVehicle').textContent = veh.icon; }; renderGarage($('garageBody'), progress, upd); upd(); }
  if (name === 'menu') $('menuVehicle').textContent = selectedVehicle(progress).icon;
}

function updateKickButton() {
  if (!btnKick) return;
  btnKick.hidden = perks.kicks === 0 || veh.id !== 'skate';
  kickCount.textContent = state.kicksLeft;
  btnKick.disabled = state.kicksLeft === 0;
}

const ARRIVE = 220; // så nära tornet (m) man måste komma
function resetRun(start, heading, target) {
  // ny värld från där man står
  for (const k of [...tiles.keys()]) freeTile(k);
  world.disposeAll();
  for (const k of [...chunks.keys()]) freeChunk(k);
  SEED = (Math.random() * 0xffffffff) >>> 0;
  world = createWorld({ seed: SEED, start, heading, target, store: roadStore });
  wasOnBig = false;
  hookWorld();
  world.update(start.x, start.z, heading, 0);
  const s0 = world.roadHere({});
  Object.assign(state, { x: s0.x, z: s0.z, y: s0.y, heading: s0.heading });
  camHeading = state.heading;
  lastRoadHeading = s0.heading;
  updateCamera(0, true);
  updateWorld(0, true);
  for (let i = 0; i < 60 && updateProps(20) > 0; i++);
}

let journey = null; // { key, name, x, z } när man åker mot en byggplats på kartan
function startRun(opts = {}) {
  applyVehicle();
  if (!canStart(progress)) {
    // tom tank: till garaget
    show('garage');
    $('garageBody').insertAdjacentHTML('afterbegin', `<p class="g-warn">Tanken är tom! Köp bensin eller välj skateboarden.</p>`);
    return;
  }
  journey = opts.journey || null;
  const start = startPos();
  // mot tornet om man ska dit, annars mot öns mitt
  const heading = journey ? bearingTo(start.x, start.z, journey.x, journey.z)
    : bearingTo(start.x, start.z, (COLS / 2) * M_PER_CELL + (Math.random() - 0.5) * 6000, (ROWS / 2) * M_PER_CELL + (Math.random() - 0.5) * 8000);
  resetRun(start, heading, journey);
  buildTowers(journey && journey.key);
  perks = effects(progress);
  Object.assign(state, {
    vy: 0, speed: veh.fuel ? 6 : CFG.startSpeed + perks.startBoost, grounded: true, distance: 0, crouch: 0, air: 0,
    kicksLeft: veh.id === 'skate' ? perks.kicks : 0, boostsLeft: veh.id === 'skate' ? perks.landingBoosts : 0, kickT: 0, lowTime: 0, kickHinted: false, fuelHinted: false, edgeHinted: false, free: false,
  });
  // motorcykeln kör fritt; båten börjar i vattnet om man står där
  if (veh.id === 'moto') state.free = true;
  if (veh.id === 'boat' && inWaterAt(start.x, start.z)) {
    Object.assign(state, { free: true, x: start.x, z: start.z, y: 0.05 });
    camHeading = state.heading; updateCamera(0, true); updateWorld(0, true);
  }
  $('hudFuel').hidden = !veh.fuel;
  updateKickButton();
  if (hud.goal) hud.goal.hidden = !journey;
  if (hud.hint) { hud.hint.classList.remove('fade'); setTimeout(() => hud.hint.classList.add('fade'), 5000); }
  mode = 'play';
  last = performance.now();
  show('play');
}

function pauseGame() { if (mode === 'play') { mode = 'pause'; show('pause'); } }
function resumeGame() { mode = 'play'; last = performance.now(); show('play'); }

function endRun(quit, arrived = false, fightInfo = null) {
  if (mode !== 'play' && mode !== 'pause') return;
  if (fight) { endFight('quit'); return; }
  arrival = null;
  const meters = Math.floor(state.distance);
  // bara skateboarden ger poäng för sträckan
  const gain = veh.id === 'skate' ? Math.floor(meters * POINTS_PER_METER * perks.pointsFactor) : 0;
  progress.points += gain;
  progress.runs++;
  if (meters > progress.best) progress.best = meters;
  saveProgress(progress);
  $('overTitle').textContent = quit ? 'Rundan avslutad' : 'Farten tog slut!';
  $('overJourney').hidden = !journey;
  $('btnOverMap').className = journey ? 'btn' : 'btn btn-ghost';
  world.flush(); // vägarna sparas direkt
  // var man hamnade sparas som ens position på kartan
  const res = worldMap.runResult({ px: state.x / M_PER_CELL, py: state.z / M_PER_CELL, arrived });
  if (fightInfo) {
    $('overTitle').textContent = fightInfo.title;
    $('overJourney').hidden = false;
    $('overJourney').textContent = fightInfo.note;
    $('btnOverMap').className = 'btn';
  }
  if (journey) {
    const gar = journey.kind === 'garage';
    $('overTitle').textContent = arrived ? (gar ? 'Framme vid garaget!' : 'Framme vid tornet!') : quit ? 'Resan avbröts' : 'Farten tog slut!';
    $('overJourney').textContent = gar
      ? (arrived ? `Du är vid garaget i ${journey.name}. Byt fordon i Garaget.` : `${fmtDist(Math.hypot(journey.x - state.x, journey.z - state.z))} kvar till garaget. Nästa gång fortsätter du från där du kom.`)
      : arrived
        ? `${journey.name} är byggt. Du står nu vid tornet.`
        : `${fmtDist(res ? res.left : 0)} kvar till tornet. Medan du var på väg kommer en våg – nästa gång fortsätter du från där du kom.`;
    if (gar && arrived) $('btnOverMap').className = 'btn btn-ghost';
    journey = null;
  }
  if (fightInfo && fightInfo.toMap) {
    mode = 'menu';
    worldMap.notify(`${fightInfo.title} ${fightInfo.note} (+${gain} p för sträckan)`, fightInfo.title !== 'Du blev omkullknuffad!');
    show('map');
    return;
  }
  $('overDist').textContent = `${meters} m`;
  $('overGain').textContent = gain;
  $('overPoints').textContent = progress.points;
  mode = 'over';
  show('over');
}

// utvecklarläge (från Inställningar → Utvecklare)
let devMode = false;
try { devMode = !!JSON.parse(localStorage.getItem('spel.settings') || '{}').dev; } catch { /* ignoreras */ }
window.addEventListener('spel-settings', (ev) => {
  devMode = !!(ev.detail && ev.detail.dev);
  if (!screens.skills.hidden) skillTree.render();
});

const skillTree = createSkillTree({
  container: $('skillTree'), panel: $('skillPanel'), progress, isDev: () => devMode,
  onChange: () => { $('skillPoints').textContent = progress.points; perks = effects(progress); },
});
const worldMap = createWorldMap({
  scroller: $('mapScroll'), panel: $('mapPanel'), bar: $('tdBar'), progress,
  onChange: () => { $('mapPoints').textContent = progress.points; },
  onSkate: () => startRun(),
  onJourney: (j) => startRun({ journey: j }),
  isDev: () => devMode,
  hasTele: () => (progress.skills.teleport || 0) > 0,
});

$('btnStart').addEventListener('click', () => startRun());
$('btnAgain').addEventListener('click', () => startRun());
$('btnSkills').addEventListener('click', () => { skillsReturn = 'menu'; show('skills'); });
$('btnOverSkills').addEventListener('click', () => { skillsReturn = 'over'; show('skills'); });
$('btnSkillsBack').addEventListener('click', () => show(skillsReturn));
$('btnMap').addEventListener('click', () => show('map'));
$('btnMapBack').addEventListener('click', () => show('menu'));
$('btnGarage').addEventListener('click', () => show('garage'));
$('btnGarageBack').addEventListener('click', () => show('menu'));
$('btnOverMap').addEventListener('click', () => show('map'));
$('btnToMenu').addEventListener('click', () => { mode = 'menu'; show('menu'); });
$('btnResume').addEventListener('click', resumeGame);
$('btnQuit').addEventListener('click', () => endRun(true));
$('menuBtn').addEventListener('click', pauseGame);
document.querySelectorAll('.js-settings').forEach((b) => b.addEventListener('click', () => window.appMenu && window.appMenu.open()));
document.addEventListener('visibilitychange', () => { if (document.hidden) pauseGame(); });
// Androids bakåtknapp: backa ett steg (från huvudmenyn stängs appen)
window.addEventListener('app-back', () => {
  if (current === 'play') pauseGame();
  else if (current === 'pause') resumeGame();
  else if (current === 'skills') show(skillsReturn);
  else if (current === 'map') { if (!worldMap.closePanel()) show('menu'); }
  else if (current === 'garage') show('menu');
  else if (current === 'over') { mode = 'menu'; show('menu'); }
  else if (window.appExit) window.appExit();
});
show('menu');

const menu = document.getElementById('menu');
let last = performance.now(), hudTimer = 0, idleFrame = 0;

// Automatisk grafikkvalitet: sänk upplösningen (och sedan skuggor) om telefonen inte hinner med
const quality = { level: 0, frames: 0, time: 0, settle: 1.5 };
function adaptQuality(dt) {
  if (quality.settle > 0) { quality.settle -= dt; return; }
  quality.frames++; quality.time += dt;
  if (quality.time < 2) return;
  const fps = quality.frames / quality.time;
  quality.frames = 0; quality.time = 0;
  if (fps < 42 && quality.level < 3) {
    quality.level++;
    if (quality.level === 1) renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
    if (quality.level === 2) renderer.setPixelRatio(1);
    if (quality.level === 3) { sun.castShadow = false; renderer.setPixelRatio(0.8); }
    resize();
    quality.settle = 1;
  }
}

function frame(now) {
  const dt = Math.min((now - last) / 1000, 1 / 20);
  last = now;
  const paused = mode !== 'play' || (menu && !menu.hidden);
  if (paused) {
    // i menyerna: rita bara var tredje bildruta för att spara batteri
    if ((idleFrame = (idleFrame + 1) % 3) !== 0) { requestAnimationFrame(frame); return; }
  } else {
    if (fight) { fightStep(dt); if (fight) updateFightCamera(dt); }
    else if (arrival) arrivalStep(dt);
    else { if (state.free) stepFree(dt); else step(dt); updateCamera(dt); }
    updateWorld(dt);
    seaMat.uniforms.time.value += dt;
    adaptQuality(dt);

    hudTimer -= dt;
    if (hudTimer <= 0) {
      hudTimer = 0.1;
      const m = Math.floor(state.distance);
      if (hud.dist) hud.dist.textContent = `${m} m`;
      if (hud.speed) hud.speed.textContent = `${Math.round(state.speed * 3.6)} km/h`;
      if (hud.road) {
        const reg = regionAt(state.x, state.z), town = reg === 'village' ? townAt(state.x, state.z) : null;
        hud.road.textContent = state.free && inWaterAt(state.x, state.z) ? 'Havet' : !state.free && world.net.cur.big ? REGION_LABEL.big : town ? town.name : REGION_LABEL[reg];
      }
      if (veh.fuel) {
        const cap = tankSize(garage);
        $('hudFuelFill').style.width = `${(garage.fuel / cap) * 100}%`;
        $('hudFuelText').textContent = `${garage.fuel.toFixed(1).replace('.', ',')} l`;
      }
      fightUI.btn.hidden = !!(fight || arrival || mode !== 'play' || !fightSpot());
      if (fight) {
        fightUI.hp.style.width = `${Math.max(0, fight.hp)}%`;
        fightUI.hpText.textContent = `${Math.ceil(Math.max(0, fight.hp))} hp`;
        const run = worldMap.fight.run;
        const left = run ? run.queue.length + run.enemies.length : 0;
        fightUI.info.textContent = `Våg ${worldMap.fight.wave()} · ${left} kvar på kartan · ${fight.vattar.length} här · ${fight.kills} besegrade · ❤️ ${worldMap.fight.lives()}`;
      }
      if (journey && hud.goal && !arrival) {
        // kompass: pil mot tornet (i förhållande till kameran) och avstånd fågelvägen
        const rel = wrapA(bearingTo(state.x, state.z, journey.x, journey.z) - camHeading);
        const dist = Math.max(0, Math.hypot(journey.x - state.x, journey.z - state.z) - ARRIVE);
        hud.goal.innerHTML = `<span class="compass" style="transform:rotate(${(-rel).toFixed(3)}rad)">⬆</span> ${fmtDist(dist)} till ${journey.kind === 'garage' ? 'garaget' : 'tornet'}`;
      }
    }
    if (msgTimer > 0) { msgTimer -= dt; if (msgTimer <= 0 && hud.msg) hud.msg.hidden = true; }
  }
  post.render(scene, camera, now / 1000);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// För felsökning/test i konsolen: kör spelet framåt utan att rita
window.__game = {
  state, CFG, input,
  get world() { return world; },
  sim(seconds) {
    for (let t = 0; t < seconds && mode === 'play'; t += 1 / 30) {
      const dt = 1 / 30;
      if (fight) { fightStep(dt); if (fight) updateFightCamera(dt); } else if (arrival) arrivalStep(dt); else { if (state.free) stepFree(dt); else step(dt); updateCamera(dt); }
      if (mode === 'play') updateWorld(dt);
    }
  },
  lane: () => (world.net.cur.big ? 'big' : regionAt(state.x, state.z)),
  startFight, endFight, get fight() { return fight; }, get arrival() { return arrival; },
  worldMap: () => worldMap,
  startRun,
  mode: () => mode,
};
