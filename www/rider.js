// Skejtaren: stor blå skjorta, cargoshorts, keps, rufsigt hår och en stor orange ryggsäck.
// Byggd av enkla former med tecknad ljussättning och tuschkonturer.
import * as THREE from './vendor/three.min.js';
import { addOutline } from './outline.js';

export function createRider(toonRamp) {
  const toon = (color) => new THREE.MeshToonMaterial({ color, gradientMap: toonRamp });
  const M = {
    deck: toon('#2f86d6'), deckEdge: toon('#f2f2ee'), grip: toon('#2b2d33'), wheel: toon('#f2801f'), truck: toon('#b9c2cb'),
    skin: toon('#f1c7a0'), shirt: toon('#3f7fd0'), shirtShade: toon('#3167b4'), shorts: toon('#d4c299'), pocket: toon('#c2ae84'),
    sock: toon('#f5f2ea'), stripe: toon('#d9563a'), shoe: toon('#e6d6b3'), sole: toon('#f4f1ea'), shoeAccent: toon('#3f7fd0'),
    pack: toon('#e07f2e'), packDark: toon('#a45a22'), strap: toon('#7a4520'), bottle: toon('#7fd0e6'),
    hair: toon('#8b5a31'), cap: toon('#dbb879'), capDark: toon('#b8945a'),
  };

  const root = new THREE.Group();   // position + riktning
  const tilt = new THREE.Group();   // lutning i svängar
  const body = new THREE.Group();   // allt ovanför brädan (kan huka)
  root.add(tilt);

  const W = 0.014; // konturens tjocklek
  const part = (parent, geo, mat, [x, y, z], [sx, sy, sz] = [1, 1, 1], rot, outline = W) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
    m.castShadow = true;
    if (outline) addOutline(m, outline, 'normal');
    parent.add(m);
    return m;
  };
  const ball = new THREE.SphereGeometry(1, 20, 14);
  const cap1 = new THREE.CapsuleGeometry(1, 1, 6, 14);
  const cyl = new THREE.CylinderGeometry(1, 1, 1, 16);
  const box = new THREE.BoxGeometry(1, 1, 1);
  const flare = new THREE.CylinderGeometry(0.8, 1, 1, 18, 1, true);

  // ---------- Brädan ----------
  const board = new THREE.Group();
  tilt.add(board);
  part(board, cap1, M.deck, [0, 0.2, 0], [0.21, 0.38, 0.035], [Math.PI / 2, 0, 0]);
  part(board, box, M.grip, [0, 0.232, 0], [0.34, 0.01, 0.95], null, 0);
  for (const z of [-0.36, 0.36]) {
    part(board, box, M.truck, [0, 0.15, z], [0.3, 0.05, 0.07], null, 0);
    for (const x of [-0.18, 0.18]) part(board, cyl, M.wheel, [x, 0.08, z], [0.075, 0.07, 0.075], [0, 0, Math.PI / 2], 0.01);
  }

  // ---------- Kropp ----------
  tilt.add(body);
  const legs = [];
  for (const side of [-1, 1]) {
    const leg = new THREE.Group();
    leg.position.set(side * 0.13, 0.24, side * 0.08);
    // sko
    part(leg, cap1, M.shoe, [0, 0.07, -0.03], [0.075, 0.1, 0.07], [Math.PI / 2, 0, 0]);
    part(leg, box, M.sole, [0, 0.015, -0.03], [0.16, 0.03, 0.33], null, 0);
    part(leg, box, M.shoeAccent, [side * 0.075, 0.08, 0.02], [0.01, 0.05, 0.12], null, 0);
    // strumpa med rand
    part(leg, cyl, M.sock, [0, 0.2, 0], [0.058, 0.16, 0.058]);
    part(leg, cyl, M.stripe, [0, 0.25, 0], [0.06, 0.025, 0.06], null, 0);
    // ben + shorts
    part(leg, cap1, M.skin, [0, 0.38, 0], [0.055, 0.12, 0.055]);
    part(leg, cap1, M.shorts, [0, 0.68, 0], [0.12, 0.17, 0.12]);
    part(leg, box, M.pocket, [side * 0.12, 0.62, 0], [0.03, 0.12, 0.1], null, 0.008);
    body.add(leg);
    legs.push(leg);
  }

  const torso = new THREE.Group();
  torso.position.y = 0.92;
  body.add(torso);
  // stor skjorta som fladdrar nedtill
  part(torso, cap1, M.shirt, [0, 0.36, 0], [0.27, 0.18, 0.2]);
  M.shirtShade.side = THREE.DoubleSide;
  const tail = part(torso, flare, M.shirtShade, [0, 0.08, 0], [0.3, 0.26, 0.24]);
  // ryggsäck (syns mest bakifrån)
  const pack = new THREE.Group();
  pack.position.set(0, 0.36, 0.25);
  torso.add(pack);
  part(pack, cap1, M.pack, [0, 0, 0], [0.22, 0.11, 0.13]);              // själva säcken
  part(pack, box, M.packDark, [0, 0.16, 0.04], [0.42, 0.08, 0.27], [0.15, 0, 0], 0.01); // lock
  part(pack, box, M.packDark, [0, 0.1, 0.13], [0.3, 0.14, 0.04], [0.1, 0, 0], 0.01);    // lockets framsida
  part(pack, box, M.strap, [-0.08, -0.02, 0.14], [0.03, 0.2, 0.02], null, 0);
  part(pack, box, M.strap, [0.08, -0.02, 0.14], [0.03, 0.2, 0.02], null, 0);
  part(pack, box, M.pack, [0, -0.14, 0.12], [0.26, 0.1, 0.06], null, 0.01);             // ficka
  part(pack, cap1, M.packDark, [0.24, -0.04, 0.02], [0.06, 0.05, 0.06]);               // sidficka
  part(pack, cyl, M.bottle, [-0.25, 0.0, 0.02], [0.04, 0.16, 0.04], null, 0.01);        // vattenflaska
  for (const side of [-1, 1]) part(torso, box, M.strap, [side * 0.14, 0.52, -0.12], [0.04, 0.25, 0.03], [0.3, 0, 0], 0);

  // huvud, hår och keps
  const head = new THREE.Group();
  head.position.y = 0.78;
  torso.add(head);
  part(head, ball, M.skin, [0, 0, 0], [0.135, 0.15, 0.135]);
  part(head, ball, M.hair, [0, 0.01, 0.04], [0.15, 0.13, 0.13]);
  const hairTufts = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 4 - 0.5) * 2.2;
    const t = part(head, cap1, M.hair, [Math.sin(a) * 0.13, -0.01, 0.06 + Math.cos(a) * 0.06], [0.03, 0.045, 0.025], [1.9, 0, -a * 0.5], 0.006);
    hairTufts.push(t);
  }
  part(head, ball, M.cap, [0, 0.07, 0.005], [0.15, 0.1, 0.15]);
  part(head, cyl, M.capDark, [0, 0.07, -0.13], [0.12, 0.012, 0.1], [0.12, 0, 0], 0.008);

  // armar
  const arms = [];
  for (const side of [-1, 1]) {
    const arm = new THREE.Group();
    arm.position.set(side * 0.3, 0.5, 0);
    part(arm, cap1, M.shirt, [0, -0.13, 0], [0.085, 0.13, 0.085]);
    part(arm, cap1, M.skin, [0, -0.38, 0], [0.045, 0.1, 0.045]);
    part(arm, ball, M.skin, [0, -0.52, 0], [0.05, 0.055, 0.045]);
    torso.add(arm);
    arms.push(arm);
  }

  return { root, tilt, body, board, torso, legs, arms, head, tail, hairTufts, pack };
}
