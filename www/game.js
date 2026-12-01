// Skejtspelet: åk längs en kustväg med backar, himmel, moln och hav.
// Styrning: ◀ ▶ (eller dra med fingret / piltangenter) för att svänga,
//           Hoppa (eller tryck på skärmen / mellanslag) för att hoppa.
import * as THREE from './vendor/three.min.js';

// ============================================================
//  Inställningar (lätta att skruva på)
// ============================================================
const CFG = {
  roadHalfWidth: 4,        // vägens halva bredd (meter)
  cruiseSpeed: 15,         // farten skejtaren sparkar upp till själv
  maxSpeed: 42,
  gravity: 28,
  jumpSpeed: 10,
  maxTurn: 0.45,           // största vinkel (radianer) ut från vägens riktning
  slopeEffect: 22,         // hur mycket backar påverkar farten
  seaLevel: 0,
};

// ============================================================
//  Världen: väg, terräng och hav beskrivs av matematiska funktioner
// ============================================================
// Framåt = minus z. Vägen slingrar sig i x och går upp och ned i y.
const roadX = (z) => 26 * Math.sin(z * 0.0045) + 10 * Math.sin(z * 0.013 + 1.3);
const roadY = (z) => 24 + 10 * Math.sin(z * 0.0062) + 4 * Math.sin(z * 0.019 + 0.7);
const roadSlopeX = (z) => (roadX(z + 0.5) - roadX(z - 0.5));

const FLAT = CFG.roadHalfWidth + 3; // platt zon runt vägen (väg + vägren)

// Terränghöjd var som helst. Vänster om vägen: kullar. Höger: sluttning ned mot havet.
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

// ============================================================
//  Grundläggande three.js-uppsättning
// ============================================================
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const HORIZON = new THREE.Color('#bfe2ff');
scene.fog = new THREE.Fog(HORIZON, 140, 820);

const camera = new THREE.PerspectiveCamera(65, 1, 0.3, 6000);

// Tecknad ljussättning: tre tydliga ljusnivåer
const toonRamp = new THREE.DataTexture(new Uint8Array([110, 190, 255]), 3, 1, THREE.RedFormat);
toonRamp.minFilter = toonRamp.magFilter = THREE.NearestFilter;
toonRamp.needsUpdate = true;
const toon = (color, extra = {}) => new THREE.MeshToonMaterial({ color, gradientMap: toonRamp, ...extra });

scene.add(new THREE.HemisphereLight('#cfe8ff', '#6f8f4a', 1.4));
const sun = new THREE.DirectionalLight('#fff6e6', 2.2);
sun.position.set(-40, 80, 30);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 1, far: 200 });
sun.shadow.bias = -0.0005;
scene.add(sun, sun.target);

// ============================================================
//  Himmel, hav och berg i fjärran
// ============================================================
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(4500, 32, 16),
  new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color('#0d4fbf') }, mid: { value: new THREE.Color('#2d7fe0') }, bottom: { value: HORIZON } },
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform vec3 top; uniform vec3 mid; uniform vec3 bottom; varying vec3 vP;
      void main(){ float h = max(vP.y, 0.0);
        vec3 c = mix(bottom, mid, smoothstep(0.0, 0.12, h));
        c = mix(c, top, smoothstep(0.12, 0.6, h));
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  })
);
scene.add(sky);

const sea = new THREE.Mesh(
  new THREE.PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2),
  new THREE.MeshPhongMaterial({ color: '#1565c8', specular: '#9fd0ff', shininess: 60, fog: false })
);
sea.position.y = CFG.seaLevel;
scene.add(sea);

// Bergskedja runt horisonten (följer med spelaren, långt bort)
const mountains = new THREE.Group();
{
  const mat = toon('#5d86c4', { fog: false });
  const mat2 = toon('#7aa0d6', { fog: false });
  for (let i = 0; i < 70; i++) {
    const a = (i / 70) * Math.PI * 2 + Math.random() * 0.05;
    const r = 2600 + Math.random() * 500;
    const h = 60 + Math.random() * 160;
    const m = new THREE.Mesh(new THREE.ConeGeometry(120 + Math.random() * 220, h, 5 + (i % 3)), i % 2 ? mat : mat2);
    m.position.set(Math.sin(a) * r, h / 2 - 8, Math.cos(a) * r);
    m.rotation.y = Math.random() * 3;
    mountains.add(m);
  }
}
scene.add(mountains);

// ============================================================
//  Moln: stora tecknade stackmoln byggda av klot
// ============================================================
// Moln: ljusare toningssteg så att skuggsidan blir ljust blågrå i stället för grå
const cloudRamp = new THREE.DataTexture(new Uint8Array([170, 225, 255]), 3, 1, THREE.RedFormat);
cloudRamp.minFilter = cloudRamp.magFilter = THREE.NearestFilter;
cloudRamp.needsUpdate = true;
const cloudMat = new THREE.MeshToonMaterial({ color: '#ffffff', gradientMap: cloudRamp, emissive: '#3a5a8a', emissiveIntensity: 0.25, fog: false });
const cloudShadeMat = new THREE.MeshToonMaterial({ color: '#e4eefa', gradientMap: cloudRamp, emissive: '#3a5a8a', emissiveIntensity: 0.25, fog: false });
const blobGeo = new THREE.IcosahedronGeometry(1, 2);
const clouds = [];

function makeCloud(size) {
  const g = new THREE.Group();
  const towers = 2 + Math.floor(Math.random() * 3);
  // bred bas
  for (let i = 0; i < 9; i++) {
    const b = new THREE.Mesh(blobGeo, i % 3 ? cloudMat : cloudShadeMat);
    const s = size * (0.35 + Math.random() * 0.25);
    b.scale.set(s * 1.3, s * 0.7, s);
    b.position.set((Math.random() - 0.5) * size * 2.2, Math.random() * size * 0.2, (Math.random() - 0.5) * size * 0.8);
    g.add(b);
  }
  // uppåtväxande tornar
  for (let t = 0; t < towers; t++) {
    const tx = (Math.random() - 0.5) * size * 1.4;
    let y = size * 0.3, s = size * (0.45 + Math.random() * 0.2);
    const levels = 2 + Math.floor(Math.random() * 3);
    for (let l = 0; l < levels; l++) {
      for (let k = 0; k < 3; k++) {
        const b = new THREE.Mesh(blobGeo, cloudMat);
        b.scale.setScalar(s * (0.7 + Math.random() * 0.4));
        b.position.set(tx + (Math.random() - 0.5) * s, y + Math.random() * s * 0.3, (Math.random() - 0.5) * s * 0.6);
        g.add(b);
      }
      y += s * 0.75; s *= 0.78;
    }
  }
  return g;
}

function placeCloud(c, px, pz, ahead) {
  const side = Math.random() < 0.5 ? -1 : 1;
  const size = c.userData.size;
  // stora moln hålls långt bort så att de syns som höga stackmoln vid horisonten
  c.position.set(px + side * (200 + size * 4 + Math.random() * 800), 150 + size + Math.random() * 200,
    pz - (ahead ? 1400 + Math.random() * 600 : 300 + Math.random() * 1700));
  c.userData.drift = 1 + Math.random() * 2;
}

for (let i = 0; i < 26; i++) {
  const size = i < 8 ? 90 + Math.random() * 60 : 30 + Math.random() * 60;
  const c = makeCloud(size);
  c.userData.size = size;
  placeCloud(c, 0, 0, false);
  clouds.push(c);
  scene.add(c);
}

// ============================================================
//  Terräng: ett rutnät som flyttas med spelaren
// ============================================================
const TERRAIN_SIZE = 1100, TERRAIN_SEGS = 200, CELL = TERRAIN_SIZE / TERRAIN_SEGS;
const terrainGeo = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, TERRAIN_SEGS, TERRAIN_SEGS).rotateX(-Math.PI / 2);
terrainGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(terrainGeo.attributes.position.count * 3), 3));
const terrainBase = terrainGeo.attributes.position.array.slice();
const terrain = new THREE.Mesh(terrainGeo, toon('#ffffff', { vertexColors: true }));
terrain.receiveShadow = true;
scene.add(terrain);

const C = {
  sand: new THREE.Color('#ead9a6'), foam: new THREE.Color('#f4f8ff'),
  grassA: new THREE.Color('#7fb03c'), grassB: new THREE.Color('#5f9330'),
  verge: new THREE.Color('#a9b951'), hill: new THREE.Color('#4f8a35'), seabed: new THREE.Color('#2a78c9'),
};
const tmpC = new THREE.Color();

function rebuildTerrain(cx, cz) {
  const pos = terrainGeo.attributes.position.array;
  const col = terrainGeo.attributes.color.array;
  for (let i = 0; i < pos.length; i += 3) {
    const x = terrainBase[i] + cx, z = terrainBase[i + 2] + cz;
    const h = terrainH(x, z);
    pos[i] = x; pos[i + 1] = h; pos[i + 2] = z;
    const d = x - roadX(z);
    if (h < -0.8) tmpC.copy(C.seabed);
    else if (h < 0.5) tmpC.copy(C.foam);
    else if (h < 2.2) tmpC.copy(C.sand);
    else if (Math.abs(d) < FLAT + 2) tmpC.copy(C.verge);
    else {
      const n = 0.5 + 0.5 * Math.sin(x * 0.11 + Math.cos(z * 0.07) * 2);
      tmpC.copy(C.grassA).lerp(C.grassB, n);
      if (d < 0) tmpC.lerp(C.hill, Math.min(1, (-d) / 200) * 0.6);
    }
    col[i] = tmpC.r; col[i + 1] = tmpC.g; col[i + 2] = tmpC.b;
  }
  terrainGeo.attributes.position.needsUpdate = true;
  terrainGeo.attributes.color.needsUpdate = true;
  terrainGeo.computeVertexNormals();
  terrainGeo.computeBoundingSphere();
}

// ============================================================
//  Vägen: en remsa som byggs om framför spelaren
// ============================================================
const ROAD_STEP = 2, ROAD_BEHIND = 40, ROAD_AHEAD = 700;
const ROAD_N = Math.ceil((ROAD_BEHIND + ROAD_AHEAD) / ROAD_STEP) + 1;
// tvärsnitt: kantsten, asfalt, kantsten
const ROAD_PROFILE = [
  [-CFG.roadHalfWidth - 0.7, 0.18, '#d9d4c6'], [-CFG.roadHalfWidth, 0.18, '#d9d4c6'],
  [-CFG.roadHalfWidth, 0.02, '#9a9a96'], [CFG.roadHalfWidth, 0.02, '#9a9a96'],
  [CFG.roadHalfWidth, 0.18, '#d9d4c6'], [CFG.roadHalfWidth + 0.7, 0.18, '#d9d4c6'],
];
const roadGeo = new THREE.BufferGeometry();
{
  const P = ROAD_PROFILE.length;
  roadGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ROAD_N * P * 3), 3));
  const col = new Float32Array(ROAD_N * P * 3);
  const idx = [];
  for (let r = 0; r < ROAD_N; r++) {
    for (let p = 0; p < P; p++) {
      const c = new THREE.Color(ROAD_PROFILE[p][2]);
      // lite fläckig asfalt
      if (p >= 2 && p <= 3) c.offsetHSL(0, 0, (Math.sin(r * 1.7) * 0.5 + Math.sin(r * 0.31) * 0.5) * 0.04);
      col.set([c.r, c.g, c.b], (r * P + p) * 3);
      if (r < ROAD_N - 1 && p < P - 1) {
        const a = r * P + p, b = a + 1, c2 = a + P, d2 = c2 + 1;
        idx.push(a, b, c2, b, d2, c2);
      }
    }
  }
  roadGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  roadGeo.setIndex(idx);
}
const road = new THREE.Mesh(roadGeo, toon('#ffffff', { vertexColors: true }));
road.receiveShadow = true;
road.frustumCulled = false;
scene.add(road);

function rebuildRoad(pz) {
  const startZ = Math.ceil((pz + ROAD_BEHIND) / ROAD_STEP) * ROAD_STEP;
  const pos = roadGeo.attributes.position.array;
  const P = ROAD_PROFILE.length;
  for (let r = 0; r < ROAD_N; r++) {
    const z = startZ - r * ROAD_STEP;
    const cx = roadX(z), cy = roadY(z);
    // vinkelrätt mot vägens riktning
    const sx = roadSlopeX(z), len = Math.hypot(sx, 1);
    const nx = 1 / len, nz = sx / len;
    for (let p = 0; p < P; p++) {
      const o = ROAD_PROFILE[p][0];
      pos.set([cx + nx * o, cy + ROAD_PROFILE[p][1], z + nz * o], (r * P + p) * 3);
    }
  }
  roadGeo.attributes.position.needsUpdate = true;
  roadGeo.computeVertexNormals();
}

// ============================================================
//  Saker längs vägen: lyktstolpar, träd, hus och båtar
// ============================================================
const SEG = 30;
const segments = new Map();
const geo = {
  pole: new THREE.CylinderGeometry(0.09, 0.12, 6.5, 6),
  arm: new THREE.BoxGeometry(0.12, 0.12, 1.8),
  lamp: new THREE.BoxGeometry(0.5, 0.18, 0.7),
  trunk: new THREE.CylinderGeometry(0.25, 0.4, 3.2, 6),
  crown: new THREE.IcosahedronGeometry(1, 0),
  box: new THREE.BoxGeometry(1, 1, 1),
  roof: new THREE.ConeGeometry(0.75, 1, 4).rotateY(Math.PI / 4),
  hull: new THREE.BoxGeometry(1.6, 0.6, 4),
};
const mat = {
  pole: toon('#495663'), lamp: toon('#2c343c'), trunk: toon('#6b4a2f'),
  leaves: [toon('#5f9e34'), toon('#7cb544'), toon('#4c8a2e')],
  walls: ['#f3efe6', '#e8dcc6', '#d3dde2', '#f3e0c6', '#c9b9a3'].map((c) => toon(c)),
  roofs: ['#2c8c8c', '#38a3a0', '#d9692b', '#b84a32', '#3f6fb0'].map((c) => toon(c)),
  boat: toon('#ffffff'),
};

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function addMesh(group, g, m, x, y, z, sx = 1, sy = 1, sz = 1, ry = 0, shadow = false) {
  const mesh = new THREE.Mesh(g, m);
  mesh.position.set(x, y, z);
  mesh.scale.set(sx, sy, sz);
  mesh.rotation.y = ry;
  mesh.castShadow = shadow;
  group.add(mesh);
  return mesh;
}

function addTree(group, x, z, r, scale) {
  const y = terrainH(x, z);
  addMesh(group, geo.trunk, mat.trunk, x, y + 1.5 * scale, z, scale, scale, scale);
  for (let i = 0; i < 4; i++) {
    const s = scale * (1.3 + r() * 0.9);
    addMesh(group, geo.crown, mat.leaves[i % 3], x + (r() - 0.5) * 2.2 * scale, y + (3.4 + r() * 1.6) * scale, z + (r() - 0.5) * 2.2 * scale, s, s * 0.8, s, r() * 3);
  }
}

function buildSegment(k) {
  const r = rng(k * 9973 + 17);
  const g = new THREE.Group();
  const z0 = -k * SEG;

  // Lyktstolpe på vänster sida (som en promenadväg längs kusten)
  {
    const z = z0, cx = roadX(z), y = roadY(z);
    const x = cx - CFG.roadHalfWidth - 1.3;
    addMesh(g, geo.pole, mat.pole, x, y + 3.25, z);
    const arm = addMesh(g, geo.arm, mat.pole, x + 0.6, y + 6.3, z, 1, 1, 1, Math.PI / 2);
    arm.rotation.z = 0.35;
    addMesh(g, geo.lamp, mat.lamp, x + 1.4, y + 6.55, z);
  }

  // Träd på kullen till vänster
  for (let i = 0; i < 3; i++) {
    const z = z0 - r() * SEG;
    const d = -(FLAT + 2 + r() * (i === 0 ? 6 : 80));
    addTree(g, roadX(z) + d, z, r, 0.8 + r() * 0.6);
  }
  // Ibland ett träd på havssidan
  if (r() < 0.25) {
    const z = z0 - r() * SEG;
    addTree(g, roadX(z) + FLAT + 2 + r() * 10, z, r, 0.7 + r() * 0.4);
  }

  // Hus på sluttningen ned mot havet (en liten stad)
  const houses = 3 + Math.floor(r() * 6);
  for (let i = 0; i < houses; i++) {
    const z = z0 - r() * SEG;
    const d = FLAT + 12 + r() * 170;
    const x = roadX(z) + d;
    const h = terrainH(x, z);
    if (h < 2.5 || h > roadY(z) - 4) continue;
    const w = 5 + r() * 6, dep = 5 + r() * 6, ht = 4 + r() * 7;
    const ry = (r() - 0.5) * 0.6;
    addMesh(g, geo.box, mat.walls[Math.floor(r() * mat.walls.length)], x, h + ht / 2 - 1, z, w, ht + 2, dep, ry);
    addMesh(g, geo.roof, mat.roofs[Math.floor(r() * mat.roofs.length)], x, h + ht + 1, z, w * 1.15, 2 + r() * 2, dep * 1.15, ry);
  }

  // Båtar ute på havet
  if (r() < 0.35) {
    const z = z0 - r() * SEG;
    const x = roadX(z) + 260 + r() * 400;
    if (terrainH(x, z) < -2) {
      const boat = new THREE.Group();
      addMesh(boat, geo.hull, mat.boat, 0, 0.2, 0);
      addMesh(boat, geo.box, mat.boat, 0, 0.8, 0.4, 1.1, 0.8, 1.4);
      boat.position.set(x, 0, z);
      boat.rotation.y = r() * Math.PI;
      boat.userData.bob = r() * 6;
      g.add(boat);
      g.userData.boat = boat;
    }
  }

  scene.add(g);
  return g;
}

function updateSegments(pz) {
  const cur = Math.floor(-pz / SEG);
  const from = cur - 2, to = cur + Math.ceil(ROAD_AHEAD / SEG);
  for (const [k, g] of segments) {
    if (k < from || k > to) { scene.remove(g); segments.delete(k); }
  }
  for (let k = from; k <= to; k++) if (!segments.has(k)) segments.set(k, buildSegment(k));
}

// ============================================================
//  Skejtaren
// ============================================================
function buildRider() {
  const root = new THREE.Group();   // position + riktning
  const tilt = new THREE.Group();   // lutning i svängar / hopp
  const body = new THREE.Group();   // överkropp (kan huka sig)
  root.add(tilt);
  const m = {
    deck: toon('#2f7fd1'), grip: toon('#2a2a2e'), wheel: toon('#f07a1e'), truck: toon('#b8c0c8'),
    skin: toon('#f0c49a'), shirt: toon('#3b78c4'), shirtDark: toon('#2d62a6'), shorts: toon('#cdbb92'),
    sock: toon('#f4f1ea'), shoe: toon('#d8c9a8'), pack: toon('#c76f2a'), packDark: toon('#8f4f22'),
    hair: toon('#8a5a32'), cap: toon('#d9b47a'),
  };
  const part = (parent, g, mt, x, y, z, sx, sy, sz) => {
    const mesh = new THREE.Mesh(g, mt);
    mesh.position.set(x, y, z);
    if (sx !== undefined) mesh.scale.set(sx, sy, sz);
    mesh.castShadow = true;
    parent.add(mesh);
    return mesh;
  };
  const box = geo.box;
  const ball = new THREE.SphereGeometry(1, 16, 12);
  const cyl = new THREE.CylinderGeometry(1, 1, 1, 12);

  // Brädan
  const board = new THREE.Group();
  tilt.add(board);
  part(board, box, m.deck, 0, 0.2, 0, 0.42, 0.05, 1.25);
  part(board, box, m.grip, 0, 0.228, 0, 0.38, 0.01, 1.05);
  part(board, box, m.deck, 0, 0.24, -0.66, 0.4, 0.05, 0.18).rotation.x = 0.35;
  part(board, box, m.deck, 0, 0.24, 0.66, 0.4, 0.05, 0.18).rotation.x = -0.35;
  for (const z of [-0.42, 0.42]) {
    part(board, box, m.truck, 0, 0.14, z, 0.36, 0.05, 0.08);
    for (const x of [-0.2, 0.2]) {
      const w = part(board, cyl, m.wheel, x, 0.08, z, 0.08, 0.07, 0.08);
      w.rotation.z = Math.PI / 2;
    }
  }

  // Ben (står på brädan, vänd framåt)
  tilt.add(body);
  const legs = [];
  for (const side of [-1, 1]) {
    const leg = new THREE.Group();
    leg.position.set(side * 0.14, 0.24, side * 0.18);
    part(leg, box, m.shoe, 0, 0.05, -0.04, 0.17, 0.1, 0.3);
    part(leg, cyl, m.sock, 0, 0.2, 0, 0.065, 0.22, 0.065);
    part(leg, cyl, m.skin, 0, 0.42, 0, 0.07, 0.28, 0.07);
    part(leg, cyl, m.shorts, 0, 0.75, 0, 0.12, 0.45, 0.12);
    body.add(leg);
    legs.push(leg);
  }

  // Överkropp: stor blå skjorta, ryggsäck, huvud med keps
  const torso = new THREE.Group();
  torso.position.y = 1.05;
  body.add(torso);
  part(torso, box, m.shirt, 0, 0.32, 0, 0.6, 0.66, 0.36);
  part(torso, box, m.shirtDark, 0, 0.02, 0, 0.64, 0.1, 0.4);
  part(torso, box, m.pack, 0, 0.36, 0.3, 0.46, 0.52, 0.26);
  part(torso, box, m.packDark, 0, 0.55, 0.36, 0.48, 0.2, 0.26);
  part(torso, box, m.packDark, 0, 0.2, 0.44, 0.3, 0.18, 0.08);
  const head = new THREE.Group();
  head.position.y = 0.82;
  torso.add(head);
  part(head, ball, m.skin, 0, 0, 0, 0.17, 0.19, 0.17);
  part(head, ball, m.hair, 0, 0.02, 0.05, 0.19, 0.17, 0.17);
  part(head, ball, m.cap, 0, 0.08, 0, 0.185, 0.12, 0.185);
  part(head, box, m.cap, 0, 0.08, -0.2, 0.3, 0.03, 0.16);

  const arms = [];
  for (const side of [-1, 1]) {
    const arm = new THREE.Group();
    arm.position.set(side * 0.36, 0.6, 0);
    part(arm, cyl, m.shirt, 0, -0.2, 0, 0.1, 0.42, 0.1);
    part(arm, cyl, m.skin, 0, -0.5, 0, 0.06, 0.22, 0.06);
    part(arm, ball, m.skin, 0, -0.64, 0, 0.07, 0.07, 0.07);
    torso.add(arm);
    arms.push(arm);
  }

  return { root, tilt, body, board, torso, legs, arms, head };
}

const rider = buildRider();
scene.add(rider.root);

// ============================================================
//  Spelets tillstånd
// ============================================================
const state = {
  x: roadX(0), z: 0, y: roadY(0),
  vy: 0, speed: CFG.cruiseSpeed, heading: Math.atan(roadSlopeX(0)),
  grounded: true, distance: 0, best: 0,
  crouch: 0, air: 0, splashT: 0,
};
try { state.best = Number(localStorage.getItem('spel.best')) || 0; } catch { /* privat läge */ }

// ============================================================
//  Styrning: knappar, tangentbord och touch
// ============================================================
const input = { left: false, right: false, keyL: false, keyR: false, drag: 0, jumpQueued: false };

function bindHold(el, key) {
  if (!el) return;
  const on = (e) => { e.preventDefault(); input[key] = true; el.classList.add('down'); };
  const off = () => { input[key] = false; el.classList.remove('down'); };
  el.addEventListener('pointerdown', on);
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(ev, off);
}
bindHold(document.getElementById('btnLeft'), 'left');
bindHold(document.getElementById('btnRight'), 'right');
const btnJump = document.getElementById('btnJump');
btnJump && btnJump.addEventListener('pointerdown', (e) => { e.preventDefault(); input.jumpQueued = true; });

window.addEventListener('keydown', (e) => {
  if (e.code === 'ArrowLeft' || e.code === 'KeyA') input.keyL = true;
  else if (e.code === 'ArrowRight' || e.code === 'KeyD') input.keyR = true;
  else if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') { input.jumpQueued = true; e.preventDefault(); }
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'ArrowLeft' || e.code === 'KeyA') input.keyL = false;
  else if (e.code === 'ArrowRight' || e.code === 'KeyD') input.keyR = false;
});

// Dra åt sidan för att svänga, tryck eller svep uppåt för att hoppa
let touch = null;
canvas.addEventListener('pointerdown', (e) => {
  touch = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), jumped: false };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (!touch || e.pointerId !== touch.id) return;
  const dx = e.clientX - touch.x, dy = e.clientY - touch.y;
  input.drag = Math.max(-1, Math.min(1, dx / 70));
  if (!touch.jumped && dy < -60 && Math.abs(dy) > Math.abs(dx)) { input.jumpQueued = true; touch.jumped = true; }
});
const endTouch = (e) => {
  if (!touch || e.pointerId !== touch.id) return;
  const moved = Math.hypot(e.clientX - touch.x, e.clientY - touch.y);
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
//  Fysik och uppdatering
// ============================================================
const groundAt = (x, z) => {
  const d = x - roadX(z);
  return Math.abs(d) <= CFG.roadHalfWidth + 0.7 ? roadY(z) + 0.02 : terrainH(x, z);
};

function resetToRoad() {
  state.x = roadX(state.z);
  state.y = roadY(state.z);
  state.vy = 0;
  state.speed = CFG.cruiseSpeed * 0.7;
  state.heading = Math.atan(roadSlopeX(state.z));
  state.grounded = true;
}

function step(dt) {
  // Styrning
  let steer = (input.right || input.keyR ? 1 : 0) - (input.left || input.keyL ? 1 : 0) + input.drag;
  steer = Math.max(-1, Math.min(1, steer));
  const roadHeading = Math.atan(roadSlopeX(state.z));
  const target = roadHeading - steer * CFG.maxTurn;
  const turnRate = state.grounded ? 3 : 1;
  state.heading += (target - state.heading) * Math.min(1, dt * turnRate);

  // Hopp
  if (input.jumpQueued) {
    input.jumpQueued = false;
    if (state.grounded) {
      state.vy = CFG.jumpSpeed;
      state.grounded = false;
      state.crouch = 1;
    }
  }

  // Rörelse framåt i den riktning brädan pekar
  const fx = -Math.sin(state.heading), fz = -Math.cos(state.heading);
  state.x += fx * state.speed * dt;
  state.z += fz * state.speed * dt;
  state.distance += state.speed * dt;

  const ground = groundAt(state.x, state.z);
  const offRoad = Math.abs(state.x - roadX(state.z)) > CFG.roadHalfWidth + 0.7;

  if (state.grounded) {
    // Backar: nedför ger fart, uppför bromsar
    const ahead = groundAt(state.x + fx, state.z + fz);
    const slope = ahead - ground;
    state.speed -= slope * CFG.slopeEffect * dt;
    if (state.speed < CFG.cruiseSpeed) state.speed += 7 * dt; // sparka
    state.speed -= state.speed * (offRoad ? 0.9 : 0.02) * dt;  // gräs bromsar
    // Lämna marken över ett krön om det går fort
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
      state.y = ground;
      state.vy = 0;
      state.grounded = true;
      if (state.air > 0.9) flash(state.air > 1.6 ? 'Snyggt!' : 'Landat!', 1);
      state.air = 0;
      state.crouch = 0.7;
    }
  }
  state.speed = Math.max(0, Math.min(CFG.maxSpeed, state.speed));

  // Hamnade i havet?
  if (state.y < CFG.seaLevel + 0.4) {
    flash('Plask! Tillbaka till vägen', 1.8);
    resetToRoad();
  }

  // Animera skejtaren
  const r = rider;
  r.root.position.set(state.x, state.y, state.z);
  r.root.rotation.y = state.heading;
  const lean = -steer * 0.32 * Math.min(1, state.speed / 15);
  r.tilt.rotation.z += (lean - r.tilt.rotation.z) * Math.min(1, dt * 8);
  r.tilt.rotation.x = state.grounded ? 0 : Math.max(-0.4, Math.min(0.4, -state.vy * 0.03));
  state.crouch = Math.max(0, state.crouch - dt * 3);
  const bend = 0.12 + state.crouch * 0.25 + (state.grounded ? Math.sin(state.distance * 0.6) * 0.02 : 0);
  r.body.position.y = -bend;
  r.legs.forEach((l) => { l.scale.y = 1 - bend * 0.6; });
  r.torso.rotation.x = -0.15 - bend * 0.5;
  const spread = state.grounded ? 0.25 + Math.abs(steer) * 0.7 : 1.2;
  r.arms[0].rotation.z += (-spread - r.arms[0].rotation.z) * Math.min(1, dt * 6);
  r.arms[1].rotation.z += (spread - r.arms[1].rotation.z) * Math.min(1, dt * 6);
  r.head.rotation.y = steer * 0.25;
}

// ============================================================
//  Kamera
// ============================================================
let camHeading = state.heading;
const camPos = new THREE.Vector3();
const camLook = new THREE.Vector3();
function updateCamera(dt, snap = false) {
  camHeading += (state.heading - camHeading) * (snap ? 1 : Math.min(1, dt * 2.5));
  const back = 6.5 + state.speed * 0.04, up = 3.2;
  const tx = state.x + Math.sin(camHeading) * back;
  const tz = state.z + Math.cos(camHeading) * back;
  const ty = Math.max(state.y + up, groundAt(tx, tz) + 1.2);
  const k = snap ? 1 : Math.min(1, dt * 6);
  camPos.lerp(new THREE.Vector3(tx, ty, tz), k);
  if (snap) camPos.set(tx, ty, tz);
  camera.position.copy(camPos);
  camLook.set(state.x - Math.sin(camHeading) * 12, state.y + 1.4, state.z - Math.cos(camHeading) * 12);
  camera.lookAt(camLook);
  const baseFov = camera.aspect < 1 ? 72 : 60;
  camera.fov += (baseFov + state.speed * 0.25 - camera.fov) * Math.min(1, dt * 2);
  camera.updateProjectionMatrix();
}

// ============================================================
//  Världsuppdatering (terräng, väg och saker följer med)
// ============================================================
let terrainCenter = null, roadAt = null;
function updateWorld(force = false) {
  const cx = Math.round(state.x / CELL) * CELL;
  const cz = Math.round((state.z - 300) / CELL) * CELL;
  if (force || !terrainCenter || Math.hypot(cx - terrainCenter.x, cz - terrainCenter.z) > 40) {
    rebuildTerrain(cx, cz);
    terrainCenter = { x: cx, z: cz };
  }
  if (force || roadAt === null || Math.abs(state.z - roadAt) > 20) {
    rebuildRoad(state.z);
    roadAt = state.z;
  }
  updateSegments(state.z);

  sky.position.set(state.x, 0, state.z);
  sea.position.set(state.x, CFG.seaLevel, state.z);
  mountains.position.set(state.x, 0, state.z);
  sun.position.set(state.x - 40, state.y + 80, state.z + 30);
  sun.target.position.set(state.x, state.y, state.z);
}

function updateClouds(dt, t) {
  for (const c of clouds) {
    c.position.x += c.userData.drift * dt;
    if (c.position.z - state.z > 400) placeCloud(c, state.x, state.z, true);
  }
  for (const g of segments.values()) {
    const b = g.userData.boat;
    if (b) { b.position.y = Math.sin(t * 1.3 + b.userData.bob) * 0.15; b.rotation.z = Math.sin(t + b.userData.bob) * 0.05; }
  }
}

// ============================================================
//  Huvudloop
// ============================================================
function resize() {
  const { width, height } = canvas.getBoundingClientRect();
  renderer.setSize(width, height, false);
  camera.aspect = width / Math.max(1, height);
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

updateWorld(true);
updateCamera(0, true);

const menu = document.getElementById('menu');
let last = performance.now();
let hudTimer = 0;

function frame(now) {
  const dt = Math.min((now - last) / 1000, 1 / 20);
  last = now;
  const paused = menu && !menu.hidden;
  if (!paused) {
    step(dt);
    updateWorld();
    updateCamera(dt);
    updateClouds(dt, now / 1000);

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
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// För felsökning i konsolen
window.__game = { state, CFG };
