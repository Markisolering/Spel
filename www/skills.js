// Färdighetsträd och sparade framsteg (poäng, köpta färdigheter, världskartan).
//
// Trädet växer nedifrån och upp. "pos" anger platsen: col = kolumn (-1 vänster, 0 mitten,
// 1 höger), row = rad nedifrån (0 = roten). "requires" anger vilken färdighet (och nivå)
// som måste vara upplåst först. Lägg till nya färdigheter här och använd dem i effects().

export const POINTS_PER_METER = 0.1; // 1 poäng per 10 meter

export const SKILLS = [
  // --- stammen ---
  { id: 'kick', name: 'Försiktiga skjut', icon: '🦶', pos: { col: 0, row: 0 }, requires: null,
    desc: 'Ta några försiktiga skjut med foten för att få lite fart. Tryck på Sparka-knappen.',
    levels: [{ cost: 60, text: '3 skjut per runda' }] },
  { id: 'wheels', name: 'Bättre hjul', icon: '🛞', pos: { col: 0, row: 1 }, requires: { id: 'kick', level: 1 },
    desc: 'Brädan rullar lättare och tappar mindre fart.',
    levels: [{ cost: 120, text: '25 % mindre rullmotstånd' }, { cost: 260, text: '45 % mindre rullmotstånd' }, { cost: 480, text: '60 % mindre rullmotstånd' }] },

  // --- Kraft (vänster gren) ---
  { id: 'strongKick', name: 'Starkare skjut', icon: '💪', pos: { col: -1.5, row: 2 }, requires: { id: 'wheels', level: 1 },
    desc: 'Varje skjut ger mer fart.',
    levels: [{ cost: 200, text: '+1,5 m/s per skjut' }, { cost: 400, text: '+3 m/s per skjut' }] },
  { id: 'moreKicks', name: 'Fler skjut', icon: '🔁', pos: { col: -1.5, row: 3 }, requires: { id: 'strongKick', level: 1 },
    desc: 'Fler skjut att använda varje runda.',
    levels: [{ cost: 350, text: '+2 skjut per runda' }, { cost: 650, text: '+4 skjut per runda' }] },
  { id: 'rivstart', name: 'Rivstart', icon: '🚀', pos: { col: -1.5, row: 4 }, requires: { id: 'moreKicks', level: 1 },
    desc: 'En kraftigare knuff när rundan börjar.',
    levels: [{ cost: 600, text: '+3 m/s i starten' }, { cost: 1000, text: '+6 m/s i starten' }] },

  // --- Luft (mitten) ---
  { id: 'highJump', name: 'Högre hopp', icon: '⤴️', pos: { col: -0.5, row: 2 }, requires: { id: 'wheels', level: 1 },
    desc: 'Hoppa högre och längre – lättare att ta sig över krön och hinder.',
    levels: [{ cost: 150, text: '+20 % hopphöjd' }, { cost: 300, text: '+40 % hopphöjd' }] },
  { id: 'aero', name: 'Aerodynamik', icon: '🌬️', pos: { col: -0.5, row: 3 }, requires: { id: 'highJump', level: 1 },
    desc: 'Smidigare hållning: mindre luftmotstånd och rullmotstånd.',
    levels: [{ cost: 300, text: '40 % mindre luftmotstånd, 10 % mindre rullmotstånd' }, { cost: 550, text: '70 % mindre luftmotstånd, 20 % mindre rullmotstånd' }] },
  { id: 'teleport', name: 'Teleportör', icon: '🌀', pos: { col: -0.5, row: 5 }, requires: { id: 'landing', level: 1 },
    desc: 'Lås upp teleportörer som du kan bygga på kartan. Står du vid en kan du teleportera dig till en annan.',
    levels: [{ cost: 500, text: 'Teleportörer (150 p styck)' }] },
  { id: 'landing', name: 'Mjuk landning', icon: '🪂', pos: { col: -0.5, row: 4 }, requires: { id: 'aero', level: 1 },
    desc: 'Landar du efter ett hopp får du +3 m/s fart. Ett visst antal gånger per runda.',
    levels: [{ cost: 450, text: '4 fartlandningar per runda' }, { cost: 850, text: '8 fartlandningar per runda' }] },

  // --- Teknik (höger gren) ---
  { id: 'curve', name: 'Kurvteknik', icon: '↪️', pos: { col: 0.5, row: 2 }, requires: { id: 'wheels', level: 1 },
    desc: 'Tappa mindre fart när du nuddar kantstenen.',
    levels: [{ cost: 160, text: 'Halva farttappet' }, { cost: 340, text: 'Nästan inget farttapp' }] },
  { id: 'carve', name: 'Skarpa svängar', icon: '🔀', pos: { col: 0.5, row: 3 }, requires: { id: 'curve', level: 1 },
    desc: 'Sväng skarpt i korsningar och rondeller utan att tappa så mycket fart.',
    levels: [{ cost: 250, text: 'Halva farttappet i skarpa svängar' }, { cost: 500, text: 'Nästan inget farttapp' }] },
  { id: 'slopeSense', name: 'Backkänsla', icon: '⛰️', pos: { col: 0.5, row: 4 }, requires: { id: 'carve', level: 1 },
    desc: 'Få ut mer fart av nedförsbackarna.',
    levels: [{ cost: 380, text: '+12 % fart i nedförsbackar' }, { cost: 700, text: '+24 % fart i nedförsbackar' }] },
  { id: 'pointHunter', name: 'Poängjägare', icon: '⭐', pos: { col: 0.5, row: 5 }, requires: { id: 'slopeSense', level: 1 },
    desc: 'Mer poäng för varje meter.',
    levels: [{ cost: 700, text: '+20 % poäng' }, { cost: 1200, text: '+40 % poäng' }] },

  // --- Vapen (för att slåss mot vättarna i skejtvyn) ---
  { id: 'throw', name: 'Bättre kast', icon: '🌰', pos: { col: 1.5, row: 2 }, requires: { id: 'wheels', level: 1 },
    desc: 'Du börjar med att kasta kottar – inte så farligt. Här kastar du hårdare.',
    levels: [{ cost: 120, text: '+40 % skada, +15 % snabbare' }, { cost: 280, text: '+80 % skada, +30 % snabbare' }] },
  { id: 'sling', name: 'Slangbella', icon: '🪃', pos: { col: 1.5, row: 3 }, requires: { id: 'throw', level: 1 },
    desc: 'Byt kottarna mot en slangbella: snabbare och hårdare skott.',
    levels: [{ cost: 350, text: 'Slangbella' }] },
  { id: 'rocket', name: 'Fyrverkeripistol', icon: '🎇', pos: { col: 1.5, row: 4 }, requires: { id: 'sling', level: 1 },
    desc: 'Raketer som exploderar och träffar flera vättar på en gång.',
    levels: [{ cost: 700, text: 'Fyrverkeripistol' }] },
];

// Gubbens vapen i striderna
export function weaponOf(p) {
  const L = (id) => levelOf(p, id);
  const w = L('rocket') ? { name: 'Fyrverkeripistol', icon: '🎇', dmg: 4.5, rate: 1.1, speed: 32, splash: 3, color: '#ff8a1f', size: 0.22 }
    : L('sling') ? { name: 'Slangbella', icon: '🪃', dmg: 2.6, rate: 2.6, speed: 48, splash: 0, color: '#6b5a48', size: 0.1 }
      : { name: 'Kottar', icon: '🌰', dmg: 1.7, rate: 1.6, speed: 28, splash: 0, color: '#7a5230', size: 0.16 };
  w.dmg *= 1 + 0.4 * L('throw');
  w.rate *= 1 + 0.15 * L('throw');
  return w;
}

const KEY = 'spel.progress';

export function loadProgress() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* privat läge */ }
  // nya spelare får några startpoäng så att de kan bygga ett första torn
  return { points: p.points !== undefined ? p.points : 100, best: p.best || 0, runs: p.runs || 0, skills: p.skills || {}, map: p.map || {}, td: p.td, garage: p.garage };
}

export function saveProgress(p) {
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* privat läge */ }
}

export const levelOf = (p, id) => p.skills[id] || 0;
export const skillById = (id) => SKILLS.find((s) => s.id === id);
export const isLocked = (p, s) => !!(s.requires && levelOf(p, s.requires.id) < s.requires.level);

export function canUnlock(p, skill) {
  const lvl = levelOf(p, skill.id);
  if (lvl >= skill.levels.length) return { ok: false, why: 'max' };
  if (isLocked(p, skill)) return { ok: false, why: 'locked' };
  const cost = skill.levels[lvl].cost;
  if (p.points < cost) return { ok: false, why: 'points', cost };
  return { ok: true, cost };
}

export function unlock(p, skill) {
  const c = canUnlock(p, skill);
  if (!c.ok) return false;
  p.points -= c.cost;
  p.skills[skill.id] = levelOf(p, skill.id) + 1;
  saveProgress(p);
  return true;
}

// Utvecklarläge: sätt nivå fritt (utan kostnad eller krav)
export function setLevel(p, skill, level) {
  p.skills[skill.id] = Math.max(0, Math.min(skill.levels.length, level));
  saveProgress(p);
}

// Vad färdigheterna gör i spelet
export function effects(p) {
  const L = (id) => levelOf(p, id);
  return {
    kicks: (L('kick') ? 3 : 0) + 2 * L('moreKicks'),
    kickBoost: 4 + 1.5 * L('strongKick'),           // m/s per skjut
    startBoost: 3 * L('rivstart'),                   // extra m/s i starten
    rollFactor: [1, 0.75, 0.55, 0.4][L('wheels')] * [1, 0.9, 0.8][L('aero')], // rullmotstånd
    jumpFactor: 1 + 0.2 * L('highJump'),
    dragFactor: [1, 0.6, 0.3][L('aero')],
    landingBoosts: 4 * L('landing'),   // antal landningar per runda som ger +3 m/s
    curbLoss: [1, 0.5, 0.15][L('curve')],
    turnLoss: [0.5, 0.25, 0.08][L('carve')],   // fart som tappas i en 90-graderssväng
    downhillFactor: 1 + 0.12 * L('slopeSense'),
    pointsFactor: 1 + 0.2 * L('pointHunter'),
  };
}
