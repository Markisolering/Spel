// Färdighetsträd och sparade framsteg (poäng, köpta färdigheter, bästa sträcka).
// Lägg till nya färdigheter i SKILLS. "requires" anger vilken färdighet (och nivå)
// som måste vara upplåst först – det är det som bildar trädet.

export const POINTS_PER_METER = 0.1; // 1 poäng per 10 meter

export const SKILLS = [
  {
    id: 'kick',
    name: 'Försiktiga skjut',
    icon: '🦶',
    desc: 'Ta några försiktiga skjut med foten för att få lite fart. Tryck på Skjut-knappen.',
    levels: [{ cost: 60, text: '3 skjut per runda' }],
    requires: null,
  },
  {
    id: 'wheels',
    name: 'Bättre hjul',
    icon: '🛞',
    desc: 'Brädan rullar lättare och tappar mindre fart.',
    levels: [
      { cost: 120, text: '25 % mindre rullmotstånd' },
      { cost: 260, text: '45 % mindre rullmotstånd' },
      { cost: 480, text: '60 % mindre rullmotstånd' },
    ],
    requires: { id: 'kick', level: 1 },
  },
  {
    id: 'jump',
    name: 'Högre hopp',
    icon: '⤴️',
    desc: 'Kommer snart.',
    levels: [],
    soon: true,
    requires: { id: 'wheels', level: 1 },
  },
  {
    id: 'push',
    name: 'Starkare skjut',
    icon: '💨',
    desc: 'Kommer snart.',
    levels: [],
    soon: true,
    requires: { id: 'wheels', level: 1 },
  },
];

const KEY = 'spel.progress';

export function loadProgress() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* privat läge */ }
  return { points: p.points || 0, best: p.best || 0, runs: p.runs || 0, skills: p.skills || {} };
}

export function saveProgress(p) {
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* privat läge */ }
}

export const levelOf = (p, id) => p.skills[id] || 0;

export function canUnlock(p, skill) {
  if (skill.soon) return { ok: false, why: 'Kommer snart' };
  const lvl = levelOf(p, skill.id);
  if (lvl >= skill.levels.length) return { ok: false, why: 'Max' };
  if (skill.requires && levelOf(p, skill.requires.id) < skill.requires.level) return { ok: false, why: 'Låst' };
  const cost = skill.levels[lvl].cost;
  if (p.points < cost) return { ok: false, why: `${cost} p`, cost };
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

// Vad färdigheterna gör i spelet
export function effects(p) {
  const wheels = levelOf(p, 'wheels');
  return {
    kicks: levelOf(p, 'kick') ? 3 : 0,
    kickBoost: 4,                           // m/s per skjut
    rollFactor: [1, 0.75, 0.55, 0.4][wheels], // rullmotstånd
  };
}
