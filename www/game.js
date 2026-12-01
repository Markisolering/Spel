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
import { createWorld, HW, FLAT, STEP, LANES, regionAt } from './world.js';
import { POINTS_PER_METER, loadProgress, saveProgress, effects } from './skills.js';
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
let world = createWorld(SEED);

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
//  Havet: grunt turkost vid stranden, skum, glitter och djupblått längre ut
// ============================================================
const seaMat = new THREE.ShaderMaterial({
  fog: false,
  uniforms: {
    time: { value: 0 },
    worldPh: { value: world.glslUniform },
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
    uniform vec3 shallow, mid, deep, far, foam;
    varying vec3 vW;
    ${world.glsl}
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    void main() {
      float depth = -baseH(vW.x, vW.z);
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
//  Landskapet formas efter vägarna (skärningar och vallar).
// ============================================================
const terrainMat = toon('#ffffff', { vertexColors: true, map: detailTexture() });
const PAL = {
  sand: new THREE.Color('#f3e2b0'), wetSand: new THREE.Color('#d9c48e'),
  grassLight: new THREE.Color('#b4d457'), grass: new THREE.Color('#86b943'), grassDark: new THREE.Color('#4f8a2e'),
  dry: new THREE.Color('#c9cf6a'), verge: new THREE.Color('#a9c955'), town: new THREE.Color('#6d9c40'), yard: new THREE.Color('#ddd3a8'),
  forest: new THREE.Color('#4f7f30'), forestDark: new THREE.Color('#3d6a28'),
  rock: new THREE.Color('#9b968a'), rockDark: new THREE.Color('#7d786e'), snow: new THREE.Color('#f4f6f8'),
};
const FIELDS = ['#e3c85a', '#b9d65e', '#a8875a', '#8cc04a', '#d9b04a', '#c7d86a'].map((c) => new THREE.Color(c));
const tmpC = new THREE.Color();

function terrainColor(x, z, h, d, u) {
  if (h < 0.2) return tmpC.copy(PAL.wetSand);
  if (h < 1.9 || u < 28) return tmpC.copy(PAL.sand);
  if (d < FLAT + 1.5) return tmpC.copy(PAL.verge);
  const region = regionAt(u);
  if (region === 'mountain' || h > 140) {
    // fjället: sten, gräsfläckar och snö på topparna
    const n = 0.5 + 0.5 * Math.sin(x * 0.07 + Math.cos(z * 0.05) * 3) * Math.cos(z * 0.06 - x * 0.03);
    tmpC.copy(PAL.rock).lerp(PAL.rockDark, n).lerp(PAL.grass, Math.max(0, 0.45 - (h - 110) / 80) * (1 - n));
    if (h > 165 + n * 12) tmpC.copy(PAL.snow);
    return tmpC;
  }
  if (region === 'farm') {
    // åkrar i olika färger med plogfåror
    const fx = Math.floor(x / 46), fz = Math.floor(z / 34);
    const k = Math.abs((fx * 73856093) ^ (fz * 19349663)) % FIELDS.length;
    tmpC.copy(FIELDS[k]);
    if (Math.sin((k % 2 ? x : z) * 1.3) > 0.6) tmpC.multiplyScalar(0.9);
    return tmpC;
  }
  if (region === 'forest') {
    const n = 0.5 + 0.5 * Math.sin(x * 0.05 + z * 0.03) * Math.cos(z * 0.04);
    return tmpC.copy(PAL.forest).lerp(PAL.forestDark, n);
  }
  const n1 = 0.5 + 0.5 * Math.sin(x * 0.021 + Math.cos(z * 0.017) * 2.0) * Math.cos(z * 0.019 - x * 0.011);
  const n2 = 0.5 + 0.5 * Math.sin(x * 0.13 + Math.cos(z * 0.11) * 2.5) * Math.cos(z * 0.09 + x * 0.05);
  tmpC.copy(PAL.grassLight).lerp(PAL.grass, n1).lerp(PAL.grassDark, Math.max(0, n2 - 0.45) * 0.9);
  if (n1 < 0.25) tmpC.lerp(PAL.dry, (0.25 - n1) * 2.5);
  if (u > 28 && u < 175) {
    tmpC.lerp(PAL.town, 0.45);
    if (Math.sin(x * 0.31) * Math.sin(z * 0.29) > 0.55) tmpC.lerp(PAL.yard, 0.6);
  }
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
    if (p.zEnd > z0 + size + R || p.zStart < z0 - R) continue;
    for (let i = 0; i < p.N; i += every) {
      const px = p.X[i], pz = p.zStart - i * STEP;
      if (px < x0 - R || px > x0 + size + R || pz < z0 - R || pz > z0 + size + R) continue;
      const ic = Math.round((px - x0) / cell), jc = Math.round((pz - z0) / cell);
      for (let j = Math.max(0, jc - rr); j <= Math.min(segs, jc + rr); j++) {
        const vz = z0 + j * cell - pz;
        for (let k = Math.max(0, ic - rr); k <= Math.min(segs, ic + rr); k++) {
          const vx = x0 + k * cell - px;
          const d = Math.sqrt(vx * vx + vz * vz);
          const idx = j * n1 + k;
          if (d < dist[idx]) { dist[idx] = d; ry[idx] = p.Y[i]; }
        }
      }
    }
  }
  const pos = geo.attributes.position.array, col = geo.attributes.color.array, uv = geo.attributes.uv.array;
  for (let j = 0, idx = 0; j <= segs; j++) {
    const z = z0 + j * cell;
    for (let k = 0; k <= segs; k++, idx++) {
      const x = x0 + k * cell;
      const b = world.baseH(x, z);
      const d = dist[idx];
      let h = d < 1e8 ? world.shapeH(b, d, ry[idx]) : b;
      // rutnätet ligger snett mot vägen: håll punkter nära vägen under vägytan
      if (d < FLAT + cell * 1.6) h = Math.min(h, ry[idx] - 0.3);
      if (far) h = (d < 45 ? Math.min(h, ry[idx] - 2) : h) - 1.6;
      pos[idx * 3] = x; pos[idx * 3 + 1] = h; pos[idx * 3 + 2] = z;
      uv[idx * 2] = x / 7; uv[idx * 2 + 1] = z / 7;
      const c = terrainColor(x, z, h + (far ? 1.6 : 0), d, world.uAt(x, z));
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
function updateTerrain(mesh, aheadOffset, threshold, force) {
  const cell = mesh.userData.cell;
  const cx = Math.round(state.x / cell) * cell;
  const cz = Math.round((state.z - aheadOffset) / cell) * cell;
  const c = mesh.userData.center;
  if (force || !c || Math.hypot(cx - c.x, cz - c.z) > threshold) rebuildTerrain(mesh, cx, cz);
}

// ============================================================
//  Vägar: ett mesh per vägbit, med kantsten och betongtextur
// ============================================================
const roadTex = roadTexture();
const roadMats = [0, 1, 2].map((i) => toon('#ffffff', { vertexColors: true, map: roadTex, polygonOffset: true, polygonOffsetFactor: -1 - i, polygonOffsetUnits: -2 - i * 2 }));
const ROAD_PROFILE = [
  [-HW - 0.55, 0.22, '#f1eee6', 'L'], [-HW, 0.22, '#e6e2d8', 'L'], [-HW, 0.02, '#ffffff', ''],
  [HW, 0.02, '#ffffff', ''], [HW, 0.12, '#e6e2d8', 'R'], [HW + 0.35, 0.12, '#f1eee6', 'R'],
];
const PROFILE_COLORS = ROAD_PROFILE.map((p) => new THREE.Color(p[2]));

function buildRoadMesh(p) {
  const P = ROAD_PROFILE.length, N = p.N;
  const pos = new Float32Array(N * P * 3), uv = new Float32Array(N * P * 2), col = new Float32Array(N * P * 3), idx = [];
  for (let r = 0; r < N; r++) {
    const z = p.zStart - r * STEP, sx = p.SX[r], len = Math.hypot(1, sx);
    const nx = 1 / len, nz = -sx / len;
    for (let k = 0; k < P; k++) {
      const [o, hgt, , side] = ROAD_PROFILE[k];
      const curbOn = side === 'L' ? p.curbL[r] : side === 'R' ? p.curbR[r] : 1;
      const vI = r * P + k;
      pos[vI * 3] = p.X[r] + nx * o; pos[vI * 3 + 1] = p.Y[r] + (curbOn ? hgt : 0.02); pos[vI * 3 + 2] = z + nz * o;
      uv[vI * 2] = (o + HW) / (HW * 2); uv[vI * 2 + 1] = -z / 14;
      const c = curbOn ? PROFILE_COLORS[k] : PROFILE_COLORS[2];
      col[vI * 3] = c.r; col[vI * 3 + 1] = c.g; col[vI * 3 + 2] = c.b;
      if (r < N - 1 && k < P - 1) { const a = vI, b = vI + 1, c2 = vI + P, d2 = c2 + 1; idx.push(a, b, c2, b, d2, c2); }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, roadMats[p.sibIndex % 3]);
  mesh.receiveShadow = true;
  scene.add(mesh);
  p.mesh = mesh;
  p.onDispose = disposePiece;
}

// Vägvisare vid en delning
const LANE_COLORS = { beach: '#d9a441', town: '#c8553a', coast: '#2f78c4', ridge: '#4f8a2e', forest: '#2f5e2c', farm: '#b0812c', mountain: '#6b6f78' };
const signPostMat = toon('#56636f');
function makeSign(leaf, kids) {
  const g = new THREE.Group();
  const z = leaf.zEnd + 18, s = leaf.sample(z, {});
  const len = Math.hypot(1, s.sx), o = HW + 2.2;
  g.position.set(s.x + o / len, s.y, z - (o * s.sx) / len);
  g.rotation.y = s.heading;
  const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 4.4, 0.18), signPostMat);
  post.position.y = 2.2;
  addOutline(post, 0.02, 'normal');
  g.add(post);
  const sorted = [...kids].sort((a, b) => b.uTo - a.uTo); // inåt land (vänster) först
  sorted.forEach((k, i) => {
    const arrow = k.uTo > leaf.uTo ? '←' : k.uTo < leaf.uTo ? '→' : '↑';
    const text = arrow === '→' ? `${LANES[k.laneTo].label} →` : `${arrow} ${LANES[k.laneTo].label}`;
    const c = makeCanvas(512, 128), x = c.getContext('2d');
    x.fillStyle = LANE_COLORS[k.laneTo]; x.fillRect(0, 0, 512, 128);
    x.strokeStyle = '#f4efe2'; x.lineWidth = 10; x.strokeRect(8, 8, 496, 112);
    x.fillStyle = '#ffffff'; x.font = 'bold 66px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(text, 256, 68);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const board = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.8, 0.1), [signPostMat, signPostMat, signPostMat, signPostMat,
      new THREE.MeshBasicMaterial({ map: tex }), signPostMat]);
    board.position.set(arrow === '→' ? 0.7 : arrow === '←' ? -0.7 : 0, 4.0 - i * 0.95, 0);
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
  wall: toon('#ffffff', { map: wallTexture() }), roof: toon('#ffffff'), trunk: toon('#6e4b2e'), crown: toon('#ffffff'),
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
const WOOD = new THREE.Color('#8a6a48'), BARN_RED = new THREE.Color('#b0382c'), BARN_ROOF = new THREE.Color('#3b3634');

// gran: stam och tre koner
function addConifer(trunkPool, conePool, x, z, sc, r, y = world.terrainH(x, z)) {
  trunkPool.add(mat(x, y + 0.8 * sc, z, 0.22 * sc, 1.6 * sc, 0.22 * sc));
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

function addTree(trunkPool, crownPool, x, z, sc, r) {
  const y = world.terrainH(x, z);
  const lean = (r() - 0.5) * 0.3;
  trunkPool.add(mat(x, y + 1.6 * sc, z, 0.28 * sc, 3.4 * sc, 0.28 * sc, 0, 0, lean));
  const top = y + 3.6 * sc;
  for (let i = 0; i < 9; i++) {
    const layer = i < 4 ? 0 : i < 7 ? 1 : 2;
    const a = r() * Math.PI * 2, rad = [2.0, 1.3, 0.5][layer] * (0.7 + r() * 0.5) * sc;
    const s = [1.5, 1.4, 1.3][layer] * (0.8 + r() * 0.4) * sc;
    const col = LEAVES[Math.min(4, layer * 2 + Math.floor(r() * 2))];
    crownPool.add(mat(x + Math.cos(a) * rad - lean * 3 * sc, top + (layer * 0.9 + r() * 0.4) * sc, z + Math.sin(a) * rad, s * 1.2, s * 0.8, s * 1.1, r() * 3), col);
  }
}

// fri plats från vägar? (den egna vägen räknas inte om "self" anges)
function clearOfRoads(x, z, need, self) {
  const n = world.nearestRoad(x, z, need + 4);
  if (!n.piece || n.d > need) return true;
  if (!self || n.piece !== self) return false;
  // närmast den egna vägen – kolla att ingen annan väg är för nära
  for (const p of world.pieces) {
    if (p === self || p.zEnd > z + need || p.zStart < z - need) continue;
    if (Math.abs(p.lateral(x, z)) < need) return false;
  }
  return true;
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
    const len = Math.hypot(1, p.SX[i]);
    return { x: p.X[i] + o / len, z: p.zStart - i * STEP - (o * p.SX[i]) / len, y: p.Y[i], h: Math.atan(p.SX[i]) };
  };
  const nearFork = p.parent && p.parent.children.length > 1 && i0 * STEP < 70;
  const u = p.uAtS(i0 * STEP);
  const region = regionAt(u);
  const laneNow = region === 'town' ? (Math.abs(u - LANES.town.u) < 12 ? 'town' : 'coast') : region;

  // lyktstolpe på vänster sida med arm ut över vägen
  if (p.curbL[i0] && !nearFork && (laneNow === 'town' || laneNow === 'coast' || laneNow === 'ridge')) {
    const a = at(i0, -HW - 0.9);
    pools.pole.add(mat(a.x, a.y + 3.6, a.z, 0.16, 7.2, 0.16, a.h, 0, -0.04));
    const b = at(i0, -HW - 0.15);
    pools.pole.add(mat(b.x, a.y + 7.45, b.z, 0.12, 0.12, 1.9, Math.PI / 2 + a.h, -0.5, 0));
    const hd = at(i0, -HW + 0.7);
    pools.lampHead.add(mat(hd.x, a.y + 7.9, hd.z, 0.7, 0.14, 0.38, a.h, 0, 0));
  }

  // räcke på havssidan där det sluttar brant
  const pr = at(i0, HW + 15);
  if (laneNow !== 'beach' && world.baseH(pr.x, pr.z) < p.Y[i0] - 2) {
    for (let i = i0; i <= i1; i++) {
      if (!p.curbR[i]) continue;
      const a = at(i, HW + 1.1);
      pools.railPost.add(mat(a.x, a.y + 0.5, a.z, 0.09, 1.0, 0.09));
      if (i < i1 && p.curbR[i + 1]) {
        const b = at(i + 1, HW + 1.1);
        const seg = Math.hypot(b.x - a.x, b.z - a.z), ry = Math.atan2(a.x - b.x, a.z - b.z), pitch = Math.atan2(b.y - a.y, seg);
        pools.rail.add(mat((a.x + b.x) / 2, (a.y + b.y) / 2 + 0.95, (a.z + b.z) / 2, 0.07, 0.07, seg, ry, pitch));
        pools.rail.add(mat((a.x + b.x) / 2, (a.y + b.y) / 2 + 0.55, (a.z + b.z) / 2, 0.05, 0.05, seg, ry, pitch));
      }
    }
  }

  // grästuvor en bit ut från vägkanten
  for (let k = 0; k < 26; k++) {
    const i = i0 + Math.floor(r() * (i1 - i0 + 1));
    const side = r() < 0.55 ? -1 : 1;
    const o = side * (HW + 2.6 + r() * r() * 12);
    const a = at(i, o);
    if (!clearOfRoads(a.x, a.z, HW + 2.4, p)) continue;
    const y = world.terrainH(a.x, a.z);
    if (y < 1.9) continue;
    const sc = 0.6 + r() * 0.7;
    pools.tuft.add(mat(a.x, y - 0.05, a.z, sc * 1.4, sc, sc * 1.4, r() * 3), TUFTS[Math.floor(r() * TUFTS.length)]);
  }

  // stadsgata: hus på båda sidor
  if (laneNow === 'town') {
    for (let k = 0; k < 6; k++) {
      const i = i0 + Math.floor(r() * (i1 - i0 + 1));
      const side = k % 2 ? 1 : -1;
      const w = 5 + r() * 3, dep = 5 + r() * 3, ht = 4 + r() * 5;
      const a = at(i, side * (FLAT + 2 + dep / 2 + r() * 6));
      if (!clearOfRoads(a.x, a.z, FLAT + dep * 0.6, p)) continue;
      const y = world.terrainH(a.x, a.z);
      pools.cWall.add(mat(a.x, y - 3 + (ht + 3) / 2, a.z, w, ht + 3, dep, a.h), WALLS[Math.floor(r() * WALLS.length)]);
      const rh = 1.4 + r() * 1.6;
      pools.cRoof.add(mat(a.x, y + ht + rh / 2, a.z, w * 1.2, rh, dep * 1.2, a.h), ROOFS[Math.floor(r() * ROOFS.length)]);
    }
  }

  // träd: på krönet ofta, längs kustvägen ibland
  const trees = laneNow === 'ridge' ? 2 : laneNow === 'coast' && r() < 0.5 ? 1 : 0;
  for (let k = 0; k < trees; k++) {
    const i = i0 + Math.floor(r() * (i1 - i0 + 1));
    const side = laneNow === 'coast' ? -1 : r() < 0.5 ? -1 : 1;
    const a = at(i, side * (FLAT + 2.5 + r() * 14));
    if (!clearOfRoads(a.x, a.z, FLAT + 1.5, p)) continue;
    addTree(pools.cTrunk, pools.cCrown, a.x, a.z, 1 + r() * 0.4, r);
  }

  // skogen: granar tätt längs vägen
  if (laneNow === 'forest') {
    for (let k = 0; k < 6; k++) {
      const i = i0 + Math.floor(r() * (i1 - i0 + 1));
      const a = at(i, (r() < 0.5 ? -1 : 1) * (FLAT + 1.5 + r() * 16));
      if (!clearOfRoads(a.x, a.z, FLAT + 1, p)) continue;
      addConifer(pools.cTrunk, pools.cConifer, a.x, a.z, 0.9 + r() * 0.6, r);
    }
  }
  // ängarna: trästaket längs vägen och höbalar
  if (laneNow === 'farm') {
    for (const side of [-1, 1]) {
      for (let i = i0; i <= i1; i += 2) {
        if (!(side < 0 ? p.curbL[i] : p.curbR[i])) continue;
        const a = at(i, side * (HW + 1.6));
        pools.railPost.add(mat(a.x, a.y + 0.45, a.z, 0.12, 0.9, 0.12), WOOD);
        if (i + 2 <= i1) {
          const b = at(i + 2, side * (HW + 1.6));
          const seg = Math.hypot(b.x - a.x, b.z - a.z), ry = Math.atan2(a.x - b.x, a.z - b.z), pitch = Math.atan2(b.y - a.y, seg);
          pools.rail.add(mat((a.x + b.x) / 2, (a.y + b.y) / 2 + 0.75, (a.z + b.z) / 2, 0.08, 0.1, seg, ry, pitch), WOOD);
          pools.rail.add(mat((a.x + b.x) / 2, (a.y + b.y) / 2 + 0.4, (a.z + b.z) / 2, 0.08, 0.1, seg, ry, pitch), WOOD);
        }
      }
    }
    for (let k = 0; k < 3; k++) {
      if (r() < 0.4) continue;
      const i = i0 + Math.floor(r() * (i1 - i0 + 1));
      const a = at(i, (r() < 0.5 ? -1 : 1) * (FLAT + 3 + r() * 14));
      if (!clearOfRoads(a.x, a.z, FLAT + 1, p)) continue;
      pools.cHay.add(mat(a.x, world.terrainH(a.x, a.z) + 0.65, a.z, 1, 1, 1, r() * 3));
    }
  }
  // fjället: stenblock och enstaka granar
  if (laneNow === 'mountain') {
    for (let k = 0; k < 5; k++) {
      const i = i0 + Math.floor(r() * (i1 - i0 + 1));
      const a = at(i, (r() < 0.5 ? -1 : 1) * (FLAT + 1 + r() * 18));
      if (!clearOfRoads(a.x, a.z, FLAT + 0.5, p)) continue;
      addRock(pools.cRock, a.x, a.z, 0.6 + r() * 1.6, r);
    }
    if (r() < 0.5) {
      const i = i0 + Math.floor(r() * (i1 - i0 + 1));
      const a = at(i, (r() < 0.5 ? -1 : 1) * (FLAT + 3 + r() * 10));
      if (clearOfRoads(a.x, a.z, FLAT + 1, p)) addConifer(pools.cTrunk, pools.cConifer, a.x, a.z, 0.7 + r() * 0.4, r);
    }
  }

  // parasoll på stranden
  if (laneNow === 'beach') {
    for (let k = 0; k < 3; k++) {
      if (r() < 0.35) continue;
      const i = i0 + Math.floor(r() * (i1 - i0 + 1));
      const a = at(i, HW + 5 + r() * 14);
      const y = world.terrainH(a.x, a.z);
      if (y < 0.3) continue;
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

// ---------- Markrutor (64 m): stadens hus, träd på kullarna, båtar ----------
const TILE = 64;
const tiles = new Map();
function buildTile(ti, tj) {
  const r = rng(SEED ^ (ti * 73856093) ^ (tj * 19349663));
  const slots = {};
  for (const name of TILE_POOLS) { slots[name] = pools[name].alloc(); pools[name].begin(slots[name]); }
  const cx = (ti + 0.5) * TILE, cz = (tj + 0.5) * TILE;
  const u = world.uAt(cx, cz);
  if (u > 10 && u < 190) {
    for (let k = 0; k < 14; k++) {
      const x = ti * TILE + r() * TILE, z = tj * TILE + r() * TILE;
      const uu = world.uAt(x, z);
      if (uu < 30 || uu > 180) continue;
      const w = 4 + r() * 5, dep = 4 + r() * 5, ht = 3.5 + r() * (r() < 0.12 ? 11 : 5);
      if (!clearOfRoads(x, z, FLAT + 3 + Math.max(w, dep) * 0.75)) continue;
      const y = world.terrainH(x, z);
      if (y < 2) continue;
      const ry = (r() - 0.5) * 0.5 + Math.round(r()) * Math.PI / 2;
      pools.tWall.add(mat(x, y - 3 + (ht + 3) / 2, z, w, ht + 3, dep, ry), WALLS[Math.floor(r() * WALLS.length)]);
      if (ht < 12 || r() < 0.3) {
        const rh = 1.4 + r() * 2;
        pools.tRoof.add(mat(x, y + ht + rh / 2, z, w * 1.2, rh, dep * 1.2, ry), ROOFS[Math.floor(r() * ROOFS.length)]);
      }
    }
  }
  const region = regionAt(u);
  if (region === 'forest' || region === 'mountain') {
    // skog: många granar; fjäll: stenar och glesa granar
    const n = region === 'forest' ? 8 : 2;
    for (let k = 0; k < n; k++) {
      const x = ti * TILE + r() * TILE, z = tj * TILE + r() * TILE;
      if (!clearOfRoads(x, z, FLAT + 3)) continue;
      const y = world.terrainH(x, z);
      if (y < 150) addConifer(pools.tTrunk, pools.tConifer, x, z, 0.9 + r() * 0.8, r, y);
    }
    if (region === 'mountain') for (let k = 0; k < 5; k++) {
      const x = ti * TILE + r() * TILE, z = tj * TILE + r() * TILE;
      if (clearOfRoads(x, z, FLAT + 3)) addRock(pools.tRock, x, z, 1 + r() * 3, r);
    }
  }
  if (region === 'farm') {
    // ladugård och höbalar
    if (r() < 0.45) {
      const x = ti * TILE + 10 + r() * (TILE - 20), z = tj * TILE + 10 + r() * (TILE - 20);
      if (clearOfRoads(x, z, FLAT + 12)) {
        const y = world.terrainH(x, z), ry = Math.round(r()) * Math.PI / 2 + (r() - 0.5) * 0.3;
        pools.barnWall.add(mat(x, y + 2.2, z, 9, 6.4, 13, ry), BARN_RED);
        pools.barnRoof.add(mat(x, y + 5.4 + 2.2, z, 10, 8.8, 14, ry), BARN_ROOF);
      }
    }
    for (let k = 0; k < 5; k++) {
      const x = ti * TILE + r() * TILE, z = tj * TILE + r() * TILE;
      if (r() < 0.5 || !clearOfRoads(x, z, FLAT + 3)) continue;
      pools.tHay.add(mat(x, world.terrainH(x, z) + 0.65, z, 1, 1, 1, r() * 3));
    }
  }
  const nTrees = region === 'ridge' ? 3 : region === 'farm' ? (r() < 0.4 ? 1 : 0) : u > 30 && u < 175 ? (r() < 0.5 ? 1 : 0) : 0;
  for (let k = 0; k < nTrees; k++) {
    const x = ti * TILE + r() * TILE, z = tj * TILE + r() * TILE;
    if (world.uAt(x, z) < 32 || !clearOfRoads(x, z, FLAT + 4)) continue;
    addTree(pools.tTrunk, pools.tCrown, x, z, 0.9 + r() * 0.6, r);
  }
  if (u < -60 && r() < 0.3) {
    const x = ti * TILE + r() * TILE, z = tj * TILE + r() * TILE;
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

function updateProps(budget = 6) {
  // vägavsnitt i närheten
  const want = new Map();
  for (const p of world.pieces) {
    if (!p.mesh) continue;
    const nC = Math.ceil((p.N - 1) / CHUNK);
    for (let c = 0; c < nC; c++) {
      const zc = p.zStart - (c + 0.5) * CHUNK * STEP;
      if (zc > state.z + 60 || zc < state.z - 640) continue;
      want.set(`${p.id}:${c}`, [p, c]);
    }
  }
  for (const k of [...chunks.keys()]) if (!want.has(k)) freeChunk(k);
  let built = 0;
  for (const [k, [p, c]] of want) if (!chunks.has(k) && built < budget) { buildChunk(p, c); built++; }
  // markrutor
  const tw = new Set();
  for (let ti = Math.floor((state.x - 400) / TILE); ti <= Math.floor((state.x + 400) / TILE); ti++)
    for (let tj = Math.floor((state.z - 640) / TILE); tj <= Math.floor((state.z + 80) / TILE); tj++) tw.add(`${ti},${tj}`);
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
  if (p.sign) { scene.remove(p.sign); p.sign = null; }
  for (const k of [...chunks.keys()]) if (chunks.get(k).p === p) freeChunk(k);
}
function hookWorld() {
  world.net.onSpawn = (leaf, kids) => {
    for (const k of kids) buildRoadMesh(k);
    if (kids.length > 1) makeSign(leaf, kids);
    farDirty = true;
  };
  for (const p of world.pieces) buildRoadMesh(p);
}
hookWorld();

// ============================================================
//  Skejtaren
// ============================================================
const rider = createRider(ramp);
scene.add(rider.root);

// ============================================================
//  Spelets tillstånd
// ============================================================
const S0 = world.net.current.sample(0, {});
const state = {
  x: S0.x, z: 0, y: S0.y,
  vy: 0, speed: CFG.startSpeed, heading: S0.heading,
  grounded: true, distance: 0, crouch: 0, air: 0, time: 0,
  kicksLeft: 0, kickT: 0, lowTime: 0, kickHinted: false,
};
const progress = loadProgress();
let perks = effects(progress);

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
  else if (ev.code === 'Space' || ev.code === 'ArrowUp' || ev.code === 'KeyW') { input.jumpQueued = true; ev.preventDefault(); }
  else if (ev.code === 'ArrowDown' || ev.code === 'KeyS') { input.kickQueued = true; ev.preventDefault(); }
  else if (ev.code === 'Escape' && mode === 'play') pauseGame();
});
window.addEventListener('keyup', (ev) => {
  if (ev.code === 'ArrowLeft' || ev.code === 'KeyA') input.keyL = false;
  else if (ev.code === 'ArrowRight' || ev.code === 'KeyD') input.keyR = false;
});

let touch = null;
canvas.addEventListener('pointerdown', (ev) => {
  touch = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, t: performance.now(), jumped: false };
  canvas.setPointerCapture(ev.pointerId);
});
canvas.addEventListener('pointermove', (ev) => {
  if (!touch || ev.pointerId !== touch.id) return;
  const dx = ev.clientX - touch.x, dy = ev.clientY - touch.y;
  input.drag = Math.max(-1, Math.min(1, dx / 70));
  if (!touch.jumped && dy < -60 && Math.abs(dy) > Math.abs(dx)) { input.jumpQueued = true; touch.jumped = true; }
});
const endTouch = (ev) => {
  if (!touch || ev.pointerId !== touch.id) return;
  const moved = Math.hypot(ev.clientX - touch.x, ev.clientY - touch.y);
  if (!touch.jumped && moved < 15 && performance.now() - touch.t < 250) input.jumpQueued = true;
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
let curPiece = world.net.current;

function step(dt) {
  let steer = (input.right || input.keyR ? 1 : 0) - (input.left || input.keyL ? 1 : 0) + input.drag;
  steer = Math.max(-1, Math.min(1, steer));

  curPiece.sample(state.z, RS);
  const target = RS.heading - steer * CFG.maxTurn;
  state.heading += (target - state.heading) * Math.min(1, dt * (state.grounded ? 3 : 1));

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

  const fx = -Math.sin(state.heading), fz = -Math.cos(state.heading);
  state.x += fx * state.speed * dt;
  state.z += fz * state.speed * dt;
  state.distance += state.speed * dt;
  state.time += dt;

  // vilken vägbit är vi på? (vid en delning: den gren man styr in på)
  curPiece = world.update(state.x, state.z);
  curPiece.sample(state.z, RS);
  // håll dig på vägen (kantsten på båda sidor studsar tillbaka)
  const len = Math.hypot(1, RS.sx);
  const d = curPiece.lateral(state.x, state.z);
  const lim = HW - 0.3;
  if (Math.abs(d) > lim) {
    state.x = RS.x + Math.sign(d) * lim * len;
    state.heading = RS.heading + Math.sign(d) * 0.12;
    state.speed -= state.speed * 1.5 * perks.curbLoss * dt;
  }

  const ground = RS.y + 0.02;
  if (state.grounded) {
    const ahead = curPiece.sample(state.z + fz, RA).y + 0.02;
    // backar: nedför ger fart, uppför bromsar. Rullmotstånd och luftmotstånd bromsar alltid.
    const slope = ahead - ground;
    state.speed -= slope * CFG.slopeEffect * (slope < 0 ? perks.downhillFactor : 1) * dt;
    if (state.speed > 0) state.speed -= (CFG.rollFriction * perks.rollFactor + CFG.drag * perks.dragFactor * state.speed * state.speed) * dt;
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
      if (state.air > 0.7 && perks.landingBoost) state.speed += perks.landingBoost;
      if (state.air > 0.9) flash(state.air > 1.6 ? 'Snyggt!' : 'Landat!', 1);
      state.air = 0; state.crouch = 0.7;
    }
  }
  state.speed = Math.max(0, Math.min(CFG.maxSpeed, state.speed));

  // framme vid tornet?
  if (journey && state.distance >= journey.goal) { endRun(false, true); return; }

  // farten slut? då är rundan över (lite längre väntan om man har skjut kvar)
  if (state.grounded && state.speed < 0.4) {
    state.lowTime += dt;
    if (state.kicksLeft > 0 && !state.kickHinted) { state.kickHinted = true; flash('Tryck Skjut för att få fart!', 2); }
    if (state.lowTime > (state.kicksLeft > 0 ? 3 : 1.2)) { endRun(false); return; }
  } else state.lowTime = 0;
  if (state.speed > 3) state.kickHinted = false;

  // tala om när vägen delar sig
  const fork = world.nextFork(state.z);
  if (fork && fork.dist < 170 && !world.net.forkNotified.has(fork.piece.id)) {
    world.net.forkNotified.add(fork.piece.id);
    const opts = [...fork.piece.children].sort((a, b) => b.uTo - a.uTo).map((k) => {
      const lbl = LANES[k.laneTo].label;
      return k.uTo > fork.piece.uTo ? `← ${lbl}` : k.uTo < fork.piece.uTo ? `${lbl} →` : `↑ ${lbl}`;
    });
    flash(`Vägen delar sig!\n${opts.join('\n')}`, 3);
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
  r.body.position.y = -bend;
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
}

// ============================================================
//  Kamera (lågt bakom, som i bild 1)
// ============================================================
let camHeading = state.heading;
const camPos = new THREE.Vector3(), camTarget = new THREE.Vector3(), camLook = new THREE.Vector3();
function updateCamera(dt, snap = false) {
  camHeading += (state.heading - camHeading) * (snap ? 1 : Math.min(1, dt * 2.5));
  const back = 3.4 + state.speed * 0.03, up = 1.65;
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
  camLook.set(state.x - Math.sin(camHeading) * 12, state.y + 1.15, state.z - Math.cos(camHeading) * 12);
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
function applySettings(s) { post.setLines(s.lines !== false); }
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

curPiece = world.update(state.x, state.z);
updateCamera(0, true);
updateWorld(0, true);
for (let i = 0; i < 60 && updateProps(20) > 0; i++); // fyll världen direkt vid start

// ============================================================
//  Rundor och menyer: huvudmeny → spel → paus / slut → färdigheter
// ============================================================
let mode = 'menu';
let freshWorld = true; // världen vid start är oanvänd och kan spelas direkt
const $ = (id) => document.getElementById(id);
const screens = { menu: $('screenMenu'), pause: $('screenPause'), over: $('screenOver'), skills: $('screenSkills'), map: $('screenMap') };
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
}

function updateKickButton() {
  if (!btnKick) return;
  btnKick.hidden = perks.kicks === 0;
  kickCount.textContent = state.kicksLeft;
  btnKick.disabled = state.kicksLeft === 0;
}

function resetRun() {
  // ny slumpad värld
  for (const k of [...tiles.keys()]) freeTile(k);
  world.disposeAll();
  for (const k of [...chunks.keys()]) freeChunk(k);
  SEED = (Math.random() * 0xffffffff) >>> 0;
  world = createWorld(SEED);
  hookWorld();
  seaMat.uniforms.worldPh.value = world.glslUniform;
  const s0 = world.net.current.sample(0, {});
  Object.assign(state, { x: s0.x, z: 0, y: s0.y, heading: s0.heading });
  curPiece = world.update(state.x, state.z);
  camHeading = state.heading;
  updateCamera(0, true);
  updateWorld(0, true);
  for (let i = 0; i < 60 && updateProps(20) > 0; i++);
}

let journey = null; // { goal, name } när man åker mot en byggplats på kartan
function startRun(opts = {}) {
  journey = opts.journey || null;
  if (!freshWorld) resetRun();
  freshWorld = false;
  perks = effects(progress);
  Object.assign(state, {
    vy: 0, speed: CFG.startSpeed + perks.startBoost, grounded: true, distance: 0, crouch: 0, air: 0,
    kicksLeft: perks.kicks, kickT: 0, lowTime: 0, kickHinted: false,
  });
  updateKickButton();
  if (hud.goal) hud.goal.hidden = !journey;
  if (hud.hint) { hud.hint.classList.remove('fade'); setTimeout(() => hud.hint.classList.add('fade'), 5000); }
  mode = 'play';
  last = performance.now();
  show('play');
}

function pauseGame() { if (mode === 'play') { mode = 'pause'; show('pause'); } }
function resumeGame() { mode = 'play'; last = performance.now(); show('play'); }

function endRun(quit, arrived = false) {
  if (mode !== 'play' && mode !== 'pause') return;
  const meters = Math.floor(state.distance);
  const gain = Math.floor(meters * POINTS_PER_METER * perks.pointsFactor);
  progress.points += gain;
  progress.runs++;
  if (meters > progress.best) progress.best = meters;
  saveProgress(progress);
  $('overTitle').textContent = quit ? 'Rundan avslutad' : 'Farten tog slut!';
  $('overJourney').hidden = !journey;
  $('btnOverMap').className = journey ? 'btn' : 'btn btn-ghost';
  if (journey) {
    const res = worldMap.journeyResult(meters, arrived);
    $('overTitle').textContent = arrived ? 'Framme vid tornet!' : quit ? 'Resan avbröts' : 'Farten tog slut!';
    $('overJourney').textContent = arrived
      ? `${journey.name} är byggt. Du står nu vid tornet.`
      : `${res ? res.left : 0} m kvar till tornet. Medan du var på väg kommer en våg – nästa gång fortsätter du från där du kom.`;
    journey = null;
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
  onJourney: (goal, name) => startRun({ journey: { goal, name } }),
});

$('btnStart').addEventListener('click', () => startRun());
$('btnAgain').addEventListener('click', () => startRun());
$('btnSkills').addEventListener('click', () => { skillsReturn = 'menu'; show('skills'); });
$('btnOverSkills').addEventListener('click', () => { skillsReturn = 'over'; show('skills'); });
$('btnSkillsBack').addEventListener('click', () => show(skillsReturn));
$('btnMap').addEventListener('click', () => show('map'));
$('btnMapBack').addEventListener('click', () => show('menu'));
$('btnOverMap').addEventListener('click', () => show('map'));
$('btnToMenu').addEventListener('click', () => { mode = 'menu'; show('menu'); });
$('btnResume').addEventListener('click', resumeGame);
$('btnQuit').addEventListener('click', () => endRun(true));
$('menuBtn').addEventListener('click', pauseGame);
document.querySelectorAll('.js-settings').forEach((b) => b.addEventListener('click', () => window.appMenu && window.appMenu.open()));
document.addEventListener('visibilitychange', () => { if (document.hidden) pauseGame(); });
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
    step(dt);
    updateCamera(dt);
    updateWorld(dt);
    seaMat.uniforms.time.value += dt;
    adaptQuality(dt);

    hudTimer -= dt;
    if (hudTimer <= 0) {
      hudTimer = 0.1;
      const m = Math.floor(state.distance);
      if (hud.dist) hud.dist.textContent = `${m} m`;
      if (hud.speed) hud.speed.textContent = `${Math.round(state.speed * 3.6)} km/h`;
      if (hud.road) hud.road.textContent = LANES[curPiece.lane].label;
      if (journey && hud.goal) hud.goal.textContent = `🚧 ${Math.max(0, Math.ceil(journey.goal - state.distance))} m kvar till tornet`;
    }
    if (msgTimer > 0) { msgTimer -= dt; if (msgTimer <= 0 && hud.msg) hud.msg.hidden = true; }
  }
  post.render(scene, camera, now / 1000);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// För felsökning/test i konsolen: kör spelet framåt utan att rita
window.__game = {
  state, CFG, world, input,
  sim(seconds) { for (let t = 0; t < seconds && mode === 'play'; t += 1 / 30) { step(1 / 30); updateCamera(1 / 30); updateWorld(1 / 30); } },
  lane: () => curPiece.lane,
  worldMap: () => worldMap,
  startRun,
  mode: () => mode,
};
