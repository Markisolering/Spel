// Skejtspelet: åk längs en kustväg med backar, målad himmel, stad och hav.
// Styrning: ◀ ▶ (eller svep / piltangenter) för att svänga,
//           Hoppa (eller tryck på skärmen / mellanslag) för att hoppa.
import * as THREE from './vendor/three.min.js';
import { rng, toonRamp, detailTexture, roadTexture, wallTexture, tuftTexture } from './textures.js';
import { outlineMaterial } from './outline.js';
import { createSky } from './sky.js';
import { createRider } from './rider.js';
import { createPost } from './post.js';

// ============================================================
//  Inställningar (lätta att skruva på)
// ============================================================
const CFG = {
  roadHalfWidth: 3.5,      // vägens halva bredd (meter)
  cruiseSpeed: 14,         // farten skejtaren sparkar upp till själv
  maxSpeed: 40,
  gravity: 28,
  jumpSpeed: 10,
  maxTurn: 0.45,           // största vinkel (radianer) ut från vägens riktning
  slopeEffect: 22,         // hur mycket backar påverkar farten
};

// ============================================================
//  Världen beskrivs av matematiska funktioner (samma i JS och i havets shader)
// ============================================================
// Framåt = minus z. Vägen slingrar sig i x och går upp och ned i y.
const HW = CFG.roadHalfWidth;
const FLAT = HW + 2.5;   // platt zon: väg + gräsremsa + räcke
const RAIL = HW + 1.1;   // räcket på havssidan

const roadX = (z) => 26 * Math.sin(z * 0.0045) + 10 * Math.sin(z * 0.013 + 1.3);
const roadY = (z) => 24 + 10 * Math.sin(z * 0.0062) + 4 * Math.sin(z * 0.019 + 0.7);
const roadSlopeX = (z) => roadX(z + 0.5) - roadX(z - 0.5);

function terrainH(x, z) {
  const d = x - roadX(z);
  const ry = roadY(z) - 0.3;
  if (Math.abs(d) <= FLAT) return ry;
  const bumps = Math.sin(x * 0.045 + z * 0.01) * Math.cos(z * 0.037 - x * 0.012);
  if (d < 0) {
    const t = -d - FLAT;
    const ramp = Math.min(1, t / 12);
    return ry + 70 * (1 - Math.exp(-t / 70)) + bumps * 9 * ramp + Math.sin(z * 0.02) * 4 * ramp;
  }
  const t = (d - FLAT) * (1 + 0.35 * Math.sin(z * 0.006 + 2));
  const ramp = Math.min(1, t / 12);
  return ry - (ry + 14) * (1 - Math.exp(-t / 65)) + bumps * 3 * ramp;
}

// Samma terräng i GLSL, så att havet vet hur djupt det är (för grunt vatten och skum)
const TERRAIN_GLSL = `
  float roadX(float z) { return 26.0 * sin(z * 0.0045) + 10.0 * sin(z * 0.013 + 1.3); }
  float roadY(float z) { return 24.0 + 10.0 * sin(z * 0.0062) + 4.0 * sin(z * 0.019 + 0.7); }
  float terrainH(float x, float z) {
    float d = x - roadX(z);
    float ry = roadY(z) - 0.3;
    if (abs(d) <= ${FLAT.toFixed(2)}) return ry;
    float bumps = sin(x * 0.045 + z * 0.01) * cos(z * 0.037 - x * 0.012);
    if (d < 0.0) {
      float t = -d - ${FLAT.toFixed(2)};
      float ramp = min(1.0, t / 12.0);
      return ry + 70.0 * (1.0 - exp(-t / 70.0)) + bumps * 9.0 * ramp + sin(z * 0.02) * 4.0 * ramp;
    }
    float t = (d - ${FLAT.toFixed(2)}) * (1.0 + 0.35 * sin(z * 0.006 + 2.0));
    float ramp = min(1.0, t / 12.0);
    return ry - (ry + 14.0) * (1.0 - exp(-t / 65.0)) + bumps * 3.0 * ramp;
  }`;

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
    sunDir: { value: SUN_OFFSET.clone().normalize() },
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
    uniform vec3 sunDir, shallow, mid, deep, far, foam;
    varying vec3 vW;
    ${TERRAIN_GLSL}
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    void main() {
      float depth = -terrainH(vW.x, vW.z);
      float dist = length(vW.xz - cameraPosition.xz);
      vec3 c = mix(shallow, mid, smoothstep(0.5, 5.0, depth));
      c = mix(c, deep, smoothstep(5.0, 13.0, depth));
      // vågränder
      float w = sin(vW.z * 0.09 + sin(vW.x * 0.03) * 3.0 + time * 0.6) * sin(vW.x * 0.05 - time * 0.4);
      c += smoothstep(0.6, 1.0, w) * 0.06 * (1.0 - smoothstep(200.0, 900.0, dist));
      // skum mot stranden
      float edge = depth + 0.35 * sin(time * 1.4 + vW.x * 0.25 + vW.z * 0.17);
      float f = 1.0 - smoothstep(0.15, 0.7, edge);
      float line = 1.0 - smoothstep(0.0, 0.18, abs(depth - (1.6 + 0.6 * sin(time * 0.9 + vW.z * 0.05))));
      c = mix(c, foam, clamp(f + line * 0.6, 0.0, 1.0) * (1.0 - smoothstep(300.0, 1200.0, dist)));
      // glitter i solen
      vec2 cell = floor(vW.xz * 0.7 + vec2(time * 0.7, time * 0.3));
      float s = step(0.992, hash(cell)) * (1.0 - smoothstep(60.0, 500.0, dist));
      c = mix(c, vec3(1.0), s * 0.9);
      // dis mot horisonten
      c = mix(c, far, smoothstep(700.0, 5000.0, dist));
      gl_FragColor = vec4(c, 1.0);
      #include <colorspace_fragment>
    }`,
});
const sea = new THREE.Mesh(new THREE.PlaneGeometry(16000, 16000).rotateX(-Math.PI / 2), seaMat);
sea.frustumCulled = false;
scene.add(sea);

// ============================================================
//  Terräng: ett detaljerat rutnät nära och ett grövre långt bort
// ============================================================
const detail = detailTexture();
const terrainMat = toon('#ffffff', { vertexColors: true, map: detail });

const PAL = {
  sand: new THREE.Color('#f3e2b0'), wetSand: new THREE.Color('#d9c48e'),
  grassLight: new THREE.Color('#b4d457'), grass: new THREE.Color('#86b943'), grassDark: new THREE.Color('#4f8a2e'),
  dry: new THREE.Color('#c9cf6a'), verge: new THREE.Color('#a9c955'), town: new THREE.Color('#6d9c40'), yard: new THREE.Color('#ddd3a8'),
};
const tmp = new THREE.Color();

function terrainColor(x, z, h) {
  const d = x - roadX(z);
  if (h < 0.2) return tmp.copy(PAL.wetSand);
  if (h < 2.0) return tmp.copy(PAL.sand);
  if (Math.abs(d) < FLAT + 1.5) return tmp.copy(PAL.verge);
  // två skalor av fläckar: stora ljusa/mörka partier och små variationer
  const n1 = 0.5 + 0.5 * Math.sin(x * 0.021 + Math.cos(z * 0.017) * 2.0) * Math.cos(z * 0.019 - x * 0.011);
  const n2 = 0.5 + 0.5 * Math.sin(x * 0.13 + Math.cos(z * 0.11) * 2.5) * Math.cos(z * 0.09 + x * 0.05);
  tmp.copy(PAL.grassLight).lerp(PAL.grass, n1).lerp(PAL.grassDark, Math.max(0, n2 - 0.45) * 0.9);
  if (n1 < 0.25) tmp.lerp(PAL.dry, (0.25 - n1) * 2.5);
  if (d > 0) {
    // stadsdelen: mörkare gräs med ljusa gårdar
    tmp.lerp(PAL.town, 0.5);
    if (Math.sin(x * 0.31) * Math.sin(z * 0.29) > 0.55) tmp.lerp(PAL.yard, 0.6);
  } else {
    tmp.lerp(PAL.grass, Math.min(1, -d / 120) * 0.5);
  }
  return tmp;
}

function makeTerrain(size, segs, lower) {
  const geo = new THREE.PlaneGeometry(size, size, segs, segs).rotateX(-Math.PI / 2);
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 3), 3));
  const mesh = new THREE.Mesh(geo, terrainMat);
  mesh.frustumCulled = false;
  mesh.userData = { base: geo.attributes.position.array.slice(), cell: size / segs, lower, center: null };
  scene.add(mesh);
  return mesh;
}
const nearTerrain = makeTerrain(640, 160, 0);
const farTerrain = makeTerrain(3000, 150, 1.6);
nearTerrain.receiveShadow = true;

function rebuildTerrain(mesh, cx, cz) {
  const geo = mesh.geometry;
  const base = mesh.userData.base;
  const pos = geo.attributes.position.array, col = geo.attributes.color.array, uv = geo.attributes.uv.array;
  for (let i = 0, j = 0; i < pos.length; i += 3, j += 2) {
    const x = base[i] + cx, z = base[i + 2] + cz;
    let h = terrainH(x, z);
    // rutnätet ligger snett mot vägen: håll punkter nära vägen under vägytan,
    // annars kan sluttningens trianglar sticka upp över vägkanten
    if (Math.abs(x - roadX(z)) < FLAT + mesh.userData.cell * 1.6) h = Math.min(h, roadY(z) - 0.3);
    pos[i] = x; pos[i + 1] = h - mesh.userData.lower; pos[i + 2] = z;
    uv[j] = x / 7; uv[j + 1] = z / 7;
    const c = terrainColor(x, z, h);
    col[i] = c.r; col[i + 1] = c.g; col[i + 2] = c.b;
  }
  geo.attributes.position.needsUpdate = true;
  geo.attributes.color.needsUpdate = true;
  geo.attributes.uv.needsUpdate = true;
  geo.computeVertexNormals();
}

function updateTerrain(mesh, aheadOffset, threshold) {
  const cell = mesh.userData.cell;
  const cx = Math.round(state.x / cell) * cell;
  const cz = Math.round((state.z - aheadOffset) / cell) * cell;
  const c = mesh.userData.center;
  if (!c || Math.hypot(cx - c.x, cz - c.z) > threshold) {
    rebuildTerrain(mesh, cx, cz);
    mesh.userData.center = { x: cx, z: cz };
  }
}

// ============================================================
//  Vägen: betong med kantsten, byggs om framför spelaren
// ============================================================
const ROAD_STEP = 2, ROAD_BEHIND = 40, ROAD_AHEAD = 720;
const ROAD_N = Math.ceil((ROAD_BEHIND + ROAD_AHEAD) / ROAD_STEP) + 1;
// [sidled, höjd, färg]
const ROAD_PROFILE = [
  [-HW - 0.55, 0.22, '#f1eee6'], [-HW, 0.22, '#e6e2d8'], [-HW, 0.02, '#ffffff'],
  [HW, 0.02, '#ffffff'], [HW, 0.12, '#e6e2d8'], [HW + 0.35, 0.12, '#f1eee6'],
];
const roadGeo = new THREE.BufferGeometry();
{
  const P = ROAD_PROFILE.length;
  roadGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ROAD_N * P * 3), 3));
  roadGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(ROAD_N * P * 2), 2));
  const col = new Float32Array(ROAD_N * P * 3), idx = [];
  for (let r = 0; r < ROAD_N; r++) for (let p = 0; p < P; p++) {
    const c = new THREE.Color(ROAD_PROFILE[p][2]);
    col.set([c.r, c.g, c.b], (r * P + p) * 3);
    if (r < ROAD_N - 1 && p < P - 1) {
      const a = r * P + p, b = a + 1, c2 = a + P, d2 = c2 + 1;
      idx.push(a, b, c2, b, d2, c2);
    }
  }
  roadGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  roadGeo.setIndex(idx);
}
const road = new THREE.Mesh(roadGeo, toon('#ffffff', { vertexColors: true, map: roadTexture() }));
road.receiveShadow = true;
road.frustumCulled = false;
scene.add(road);

function rebuildRoad(pz) {
  const startZ = Math.ceil((pz + ROAD_BEHIND) / ROAD_STEP) * ROAD_STEP;
  const pos = roadGeo.attributes.position.array, uv = roadGeo.attributes.uv.array;
  const P = ROAD_PROFILE.length;
  for (let r = 0; r < ROAD_N; r++) {
    const z = startZ - r * ROAD_STEP;
    const cx = roadX(z), cy = roadY(z);
    const sx = roadSlopeX(z), len = Math.hypot(sx, 1);
    const nx = 1 / len, nz = sx / len;
    for (let p = 0; p < P; p++) {
      const o = ROAD_PROFILE[p][0];
      pos.set([cx + nx * o, cy + ROAD_PROFILE[p][1], z + nz * o], (r * P + p) * 3);
      uv.set([(o + HW) / (HW * 2), -z / 14], (r * P + p) * 2);
    }
  }
  roadGeo.attributes.position.needsUpdate = true;
  roadGeo.attributes.uv.needsUpdate = true;
  roadGeo.computeVertexNormals();
}

// ============================================================
//  Saker längs vägen. Ritas med "instancing": en ritning per sorts sak,
//  vilket gör att tusentals hus, träd och grästuvor går snabbt även på mobil.
// ============================================================
const SEG = 30, MAXSEG = 32;
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

class Pool {
  constructor(geo, mat, perSeg, { outline = 0, mode = 'normal', shadow = false } = {}) {
    this.per = perSeg;
    const cap = perSeg * MAXSEG;
    this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = shadow;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < cap; i++) { this.mesh.setMatrixAt(i, ZERO); this.mesh.setColorAt(i, WHITE); }
    scene.add(this.mesh);
    if (outline) {
      this.outline = new THREE.InstancedMesh(geo, outlineMaterial(outline, '#1d2a3a', mode), cap);
      this.outline.instanceMatrix = this.mesh.instanceMatrix;
      this.outline.frustumCulled = false;
      scene.add(this.outline);
    }
  }
  begin(k) { this.slot = ((k % MAXSEG) + MAXSEG) % MAXSEG; this.n = 0; }
  add(m, color) {
    if (this.n >= this.per) return;
    const i = this.slot * this.per + this.n++;
    this.mesh.setMatrixAt(i, m);
    this.mesh.setColorAt(i, color || WHITE);
  }
  end() {
    for (let n = this.n; n < this.per; n++) this.mesh.setMatrixAt(this.slot * this.per + n, ZERO);
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
  clear(k) { this.begin(k); this.end(); }
}
const WHITE = new THREE.Color('#ffffff');

// geometrier
const boxGeo = new THREE.BoxGeometry(1, 1, 1);
const roofGeo = new THREE.ConeGeometry(0.75, 1, 4, 1).rotateY(Math.PI / 4);
// Trädkronor: bucklig klump (förskjutna hörn) med mjuka normaler
const crownGeo = (() => {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const p = g.attributes.position, n = g.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + 0.16 * Math.sin(x * 5.1 + y * 3.3) * Math.cos(z * 4.7 - y * 2.1) + 0.08 * Math.sin(x * 11 + z * 9);
    p.setXYZ(i, x * k, y * k * 0.9, z * k);
    n.setXYZ(i, x, y, z);
  }
  return g;
})();
const trunkGeo = new THREE.CylinderGeometry(0.6, 1, 1, 7);
const tuftGeo = (() => {
  const a = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  const b = a.clone().rotateY(Math.PI / 2);
  const g = new THREE.BufferGeometry();
  const cat = (n) => { const x = a.attributes[n].array, y = b.attributes[n].array; const o = new Float32Array(x.length + y.length); o.set(x); o.set(y, x.length); return o; };
  g.setAttribute('position', new THREE.BufferAttribute(cat('position'), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(cat('uv'), 2));
  const nrm = new Float32Array(cat('position').length);
  for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1; // ljus uppifrån
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  const ia = a.index.array, idx = [...ia, ...Array.from(ia, (v) => v + 4)];
  g.setIndex(idx);
  return g;
})();

const pools = {
  wall: new Pool(boxGeo, toon('#ffffff', { map: wallTexture() }), 40, { outline: 0.035, mode: 'center' }),
  roof: new Pool(roofGeo, toon('#ffffff'), 40, { outline: 0.035, mode: 'center' }),
  trunk: new Pool(trunkGeo, toon('#6e4b2e'), 6, { outline: 0.03, shadow: true }),
  crown: new Pool(crownGeo, toon('#ffffff'), 56, { outline: 0.025, shadow: true }),
  pole: new Pool(boxGeo, toon('#56636f'), 2, { outline: 0.02, mode: 'center', shadow: true }),
  lampHead: new Pool(boxGeo, toon('#3a444e'), 1, { outline: 0.02, mode: 'center' }),
  railPost: new Pool(boxGeo, toon('#efece4'), 13, { outline: 0.015, mode: 'center' }),
  rail: new Pool(boxGeo, toon('#efece4'), 26, { outline: 0.015, mode: 'center' }),
  hull: new Pool(boxGeo, toon('#ffffff'), 3, { outline: 0.03, mode: 'center' }),
  tuft: new Pool(tuftGeo, toon('#ffffff', { map: tuftTexture(), alphaTest: 0.5, side: THREE.DoubleSide }), 110),
};

const WALLS = ['#f6f3ea', '#efe4cf', '#dde5ea', '#f5e2c7', '#d9cdb8', '#f3f0f5'].map((c) => new THREE.Color(c));
const ROOFS = ['#2b8f8c', '#35a7a2', '#2f7fa8', '#d96a2b', '#c4532f', '#e8e2d5'].map((c) => new THREE.Color(c));
const LEAVES = ['#3d7728', '#548f30', '#6fab3a', '#8ec64a', '#a7d258'].map((c) => new THREE.Color(c));
const TUFTS = ['#ffffff', '#e8f0d8', '#f5f0c8', '#d8e8c0'].map((c) => new THREE.Color(c));

const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s3 = new THREE.Vector3();
function mat(x, y, z, sx, sy, sz, ry = 0, rx = 0, rz = 0) {
  e.set(rx, ry, rz, 'YXZ');
  q.setFromEuler(e);
  return m4.compose(v.set(x, y, z), q, s3.set(sx, sy, sz));
}

function buildSegment(k) {
  const r = rng(k * 9973 + 17);
  for (const p of Object.values(pools)) p.begin(k);
  const z0 = -k * SEG;

  // Lyktstolpe på vänster sida, med arm ut över vägen (som i bild 1)
  {
    const z = z0, y = roadY(z), x = roadX(z) - HW - 0.9;
    pools.pole.add(mat(x, y + 3.6, z, 0.16, 7.2, 0.16, 0, 0, -0.04));
    pools.pole.add(mat(x + 0.75, y + 7.45, z, 0.12, 0.12, 1.9, Math.PI / 2, -0.5, 0));
    pools.lampHead.add(mat(x + 1.6, y + 7.9, z, 0.7, 0.14, 0.38, 0, 0, -0.25));
  }

  // Räcke på havssidan
  for (let i = 0; i <= 12; i++) {
    const z = z0 - i * 2.5;
    const sx = roadSlopeX(z), len = Math.hypot(sx, 1);
    const x = roadX(z) + RAIL / len, zz = z + (sx / len) * RAIL;
    const y = roadY(z);
    pools.railPost.add(mat(x, y + 0.5, zz, 0.09, 1.0, 0.09));
    if (i < 12) {
      const z2 = z - 2.5, x2 = roadX(z2) + RAIL / Math.hypot(roadSlopeX(z2), 1), y2 = roadY(z2);
      const mx = (x + x2) / 2, my = (y + y2) / 2, mz = (zz + z2) / 2;
      const ry = Math.atan2(x - x2, zz - z2 + 1e-6);
      const seg = Math.hypot(x2 - x, z2 - zz);
      const pitch = Math.atan2(y2 - y, seg);
      pools.rail.add(mat(mx, my + 0.95, mz, 0.07, 0.07, seg, ry, pitch));
      pools.rail.add(mat(mx, my + 0.55, mz, 0.05, 0.05, seg, ry, pitch));
    }
  }

  // Träd: några stora vid vägkanten och fler uppe på kullen
  const tree = (x, z, sc) => {
    const y = terrainH(x, z);
    const lean = (r() - 0.5) * 0.3;
    pools.trunk.add(mat(x, y + 1.6 * sc, z, 0.28 * sc, 3.4 * sc, 0.28 * sc, 0, 0, lean));
    const top = y + 3.6 * sc;
    // bred krona i lager: mörka klumpar nedtill, ljusa upptill
    for (let i = 0; i < 9; i++) {
      const layer = i < 4 ? 0 : i < 7 ? 1 : 2;
      const a = r() * Math.PI * 2, rad = [2.0, 1.3, 0.5][layer] * (0.7 + r() * 0.5) * sc;
      const s = [1.5, 1.4, 1.3][layer] * (0.8 + r() * 0.4) * sc;
      const col = LEAVES[Math.min(4, layer * 2 + Math.floor(r() * 2))];
      pools.crown.add(mat(x + Math.cos(a) * rad - lean * 3 * sc, top + (layer * 0.9 + r() * 0.4) * sc, z + Math.sin(a) * rad, s * 1.2, s * 0.8, s * 1.1, r() * 3), col);
    }
  };
  if (r() < 0.6) { const z = z0 - r() * SEG; tree(roadX(z) - FLAT - 1.5 - r() * 3, z, 1.1 + r() * 0.4); }
  for (let i = 0; i < 4; i++) {
    const z = z0 - r() * SEG;
    tree(roadX(z) - FLAT - 8 - r() * 110, z, 0.9 + r() * 0.6);
  }
  if (r() < 0.3) { const z = z0 - r() * SEG; tree(roadX(z) + FLAT + 3 + r() * 8, z, 0.8 + r() * 0.3); }

  // Stad på sluttningen ned mot havet
  for (let i = 0; i < 40; i++) {
    const z = z0 - r() * SEG;
    const d = FLAT + 6 + Math.pow(r(), 0.8) * 200;
    const x = roadX(z) + d;
    const h = terrainH(x, z);
    if (h < 1.8 || h > roadY(z) - 3.5) continue;
    const w = 4 + r() * 5, dep = 4 + r() * 5, ht = 3.5 + r() * (r() < 0.15 ? 12 : 5);
    const ry = (r() - 0.5) * 0.5 + Math.round(r()) * Math.PI / 2;
    const sink = 3;
    pools.wall.add(mat(x, h - sink + (ht + sink) / 2, z, w, ht + sink, dep, ry), WALLS[Math.floor(r() * WALLS.length)]);
    if (ht < 12 || r() < 0.3) {
      const rh = 1.4 + r() * 2;
      pools.roof.add(mat(x, h + ht + rh / 2, z, w * 1.2, rh, dep * 1.2, ry), ROOFS[Math.floor(r() * ROOFS.length)]);
    }
  }

  // Båtar
  for (let i = 0; i < 3; i++) {
    if (r() > 0.5) continue;
    const z = z0 - r() * SEG, x = roadX(z) + 240 + r() * 500;
    if (terrainH(x, z) > -3) continue;
    const ry = r() * Math.PI;
    pools.hull.add(mat(x, 0.2, z, 1.8, 0.7, 4.5, ry));
  }

  // Grästuvor längs vägen och på slänten
  for (let i = 0; i < 110; i++) {
    const z = z0 - r() * SEG;
    const side = r();
    let d;
    if (side < 0.55) d = -HW - 2.5 - Math.pow(r(), 2) * 25;
    else if (side < 0.75) d = RAIL + 0.6 + r() * 1.2;
    else d = FLAT + 1 + r() * 30;
    const x = roadX(z) + d;
    const y = terrainH(x, z) - 0.05;
    const sc = 0.6 + r() * 0.8;
    pools.tuft.add(mat(x, y, z, sc * 1.4, sc, sc * 1.4, r() * 3), TUFTS[Math.floor(r() * TUFTS.length)]);
  }

  for (const p of Object.values(pools)) p.end();
}

const built = new Set();
function updateSegments(pz) {
  const cur = Math.floor(-pz / SEG);
  const from = cur - 2, to = cur + Math.ceil(ROAD_AHEAD / SEG) - 1;
  for (const k of built) if (k < from || k > to) { built.delete(k); }
  for (let k = from; k <= to; k++) if (!built.has(k)) { buildSegment(k); built.add(k); }
}

// ============================================================
//  Skejtaren
// ============================================================
const rider = createRider(ramp);
scene.add(rider.root);

// ============================================================
//  Spelets tillstånd
// ============================================================
const state = {
  x: roadX(0), z: 0, y: roadY(0),
  vy: 0, speed: CFG.cruiseSpeed, heading: Math.atan(roadSlopeX(0)),
  grounded: true, distance: 0, best: 0, crouch: 0, air: 0, time: 0,
};
try { state.best = Number(localStorage.getItem('spel.best')) || 0; } catch { /* privat läge */ }

// ============================================================
//  Styrning: knappar, tangentbord och touch
// ============================================================
const input = { left: false, right: false, keyL: false, keyR: false, drag: 0, jumpQueued: false };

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

window.addEventListener('keydown', (ev) => {
  if (ev.code === 'ArrowLeft' || ev.code === 'KeyA') input.keyL = true;
  else if (ev.code === 'ArrowRight' || ev.code === 'KeyD') input.keyR = true;
  else if (ev.code === 'Space' || ev.code === 'ArrowUp' || ev.code === 'KeyW') { input.jumpQueued = true; ev.preventDefault(); }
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
  msg: document.getElementById('hudMsg'),
  hint: document.getElementById('hint'),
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
const groundAt = (x, z) => {
  const d = x - roadX(z);
  if (d >= -HW && d <= HW) return roadY(z) + 0.02;
  if (d < -HW && d >= -HW - 0.55) return roadY(z) + 0.22;
  return terrainH(x, z);
};

function step(dt) {
  let steer = (input.right || input.keyR ? 1 : 0) - (input.left || input.keyL ? 1 : 0) + input.drag;
  steer = Math.max(-1, Math.min(1, steer));
  const roadHeading = Math.atan(roadSlopeX(state.z));
  const target = roadHeading - steer * CFG.maxTurn;
  state.heading += (target - state.heading) * Math.min(1, dt * (state.grounded ? 3 : 1));

  if (input.jumpQueued) {
    input.jumpQueued = false;
    if (state.grounded) { state.vy = CFG.jumpSpeed; state.grounded = false; state.crouch = 1; }
  }

  const fx = -Math.sin(state.heading), fz = -Math.cos(state.heading);
  state.x += fx * state.speed * dt;
  state.z += fz * state.speed * dt;
  state.distance += state.speed * dt;
  state.time += dt;

  // Räcket på havssidan: studsa tillbaka
  const d = state.x - roadX(state.z);
  if (d > HW - 0.3) {
    state.x = roadX(state.z) + HW - 0.3;
    state.heading = roadHeading + 0.12;
    state.speed -= state.speed * 1.5 * dt;
  }
  // Kantstenen mot slänten till vänster: studsa tillbaka
  if (d < -HW + 0.3) {
    state.x = roadX(state.z) - HW + 0.3;
    state.heading = roadHeading - 0.12;
    state.speed -= state.speed * 1.5 * dt;
  }

  const ground = groundAt(state.x, state.z);
  const offRoad = d < -HW - 0.55 || d > HW + 0.35;

  if (state.grounded) {
    const slope = groundAt(state.x + fx, state.z + fz) - ground;
    state.speed -= slope * CFG.slopeEffect * dt;
    if (state.speed < CFG.cruiseSpeed) state.speed += 7 * dt;
    state.speed -= state.speed * (offRoad ? 0.9 : 0.02) * dt;
    const vyGround = (ground - state.y) / dt;
    if (vyGround < state.vy - CFG.gravity * dt * 6 && state.speed > 20) {
      state.grounded = false;
      state.y += state.vy * dt;
    } else {
      state.vy = vyGround;
      state.y = ground + (offRoad ? Math.sin(state.distance * 3) * 0.03 : 0);
    }
  } else {
    state.vy -= CFG.gravity * dt;
    state.y += state.vy * dt;
    state.air += dt;
    if (state.y <= ground) {
      state.y = ground; state.vy = 0; state.grounded = true;
      if (state.air > 0.9) flash(state.air > 1.6 ? 'Snyggt!' : 'Landat!', 1);
      state.air = 0; state.crouch = 0.7;
    }
  }
  state.speed = Math.max(0, Math.min(CFG.maxSpeed, state.speed));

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
  r.torso.rotation.x = -0.12 - bend * 0.5 - sp * 0.08;
  const spread = state.grounded ? 0.2 + Math.abs(steer) * 0.8 + sp * 0.15 : 1.25;
  r.arms[0].rotation.z += (-spread - r.arms[0].rotation.z) * Math.min(1, dt * 6);
  r.arms[1].rotation.z += (spread - r.arms[1].rotation.z) * Math.min(1, dt * 6);
  r.arms.forEach((a, i) => { a.rotation.x = Math.sin(t * 2 + i) * 0.08 + 0.15; });
  r.head.rotation.y = steer * 0.3;
  // fladdrande skjorta och hår i fartvinden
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
  let ty = Math.max(state.y + up, groundAt(tx, tz) + 1.0);
  // se till att siktlinjen mot figuren går fri från terrängen
  const headY = state.y + 1.2;
  for (const f of [0.25, 0.5, 0.75]) {
    const gy = terrainH(tx + (state.x - tx) * f, tz + (state.z - tz) * f) + 0.6;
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
let roadAt = null;
function updateWorld(force = false) {
  if (force) { nearTerrain.userData.center = null; farTerrain.userData.center = null; }
  updateTerrain(nearTerrain, 240, 30);
  updateTerrain(farTerrain, 1100, 150);
  if (force || roadAt === null || Math.abs(state.z - roadAt) > 20) { rebuildRoad(state.z); roadAt = state.z; }
  updateSegments(state.z);
  sky.position.copy(camera.position);
  sea.position.set(state.x, 0, state.z);
  sun.position.set(state.x + SUN_OFFSET.x, state.y + SUN_OFFSET.y, state.z + SUN_OFFSET.z);
  sun.target.position.set(state.x, state.y, state.z);
}

// ============================================================
//  Huvudloop
// ============================================================
const post = createPost(renderer);
function resize() {
  const { width, height } = canvas.getBoundingClientRect();
  renderer.setSize(width, height, false);
  post.setSize(width, height, renderer.getPixelRatio());
  camera.aspect = width / Math.max(1, height);
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

updateWorld(true);
updateCamera(0, true);
updateWorld();

const menu = document.getElementById('menu');
let last = performance.now(), hudTimer = 0;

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
  const paused = menu && !menu.hidden;
  if (!paused) {
    step(dt);
    updateCamera(dt);
    updateWorld();
    seaMat.uniforms.time.value += dt;
    adaptQuality(dt);

    hudTimer -= dt;
    if (hudTimer <= 0) {
      hudTimer = 0.1;
      const m = Math.floor(state.distance);
      if (hud.dist) hud.dist.textContent = `${m} m`;
      if (hud.speed) hud.speed.textContent = `${Math.round(state.speed * 3.6)} km/h`;
      if (m > state.best + 50) {
        state.best = m;
        try { localStorage.setItem('spel.best', String(m)); } catch { /* ignoreras */ }
      }
    }
    if (msgTimer > 0) { msgTimer -= dt; if (msgTimer <= 0 && hud.msg) hud.msg.hidden = true; }
  }
  post.render(scene, camera, now / 1000);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

window.__game = { state, CFG };
