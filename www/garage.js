// Garaget: fordon, bensin och uppgraderingar.
//  - Skateboard: gratis, följer vägarna, det enda fordonet som ger poäng för sträckan.
//  - Krossmotorcykel: kör överallt på land (även utanför vägarna), gasar själv, drar bensin.
//  - Amfibiebåt: följer vägarna på land (drar mycket bensin), kör fritt och snålt i vattnet.
import { saveProgress } from './skills.js';

export const VEHICLES = {
  skate: { name: 'Skateboard', icon: '🛹', cost: 0, fuel: false,
    desc: 'Följer vägarna. Backarna tar på krafterna. Ger poäng för sträckan.' },
  moto: { name: 'Krossmotorcykel', icon: '🏍️', cost: 400, fuel: true, land: 2.5, water: null, max: 21, roadMax: 27,
    desc: 'Kör överallt på land, även utanför vägarna. Gasar själv. Drar bensin.' },
  boat: { name: 'Amfibiebåt', icon: '🚤', cost: 700, fuel: true, land: 6, water: 1, max: 17, roadMax: 15,
    desc: 'Följer vägarna på land (drar mycket bensin), kör fritt i havet. Gasar själv.' },
};
export const FUEL_PRICE = 2;                       // poäng per liter
const TANK = [20, 35, 50, 70], TANK_COST = [150, 300, 600];
const ECO = [1, 0.8, 0.65, 0.5], ECO_COST = [200, 400, 800];

export function garageOf(progress) {
  if (!progress.garage) progress.garage = { owned: { skate: true }, sel: 'skate', fuel: 0, tank: 0, eco: 0 };
  return progress.garage;
}
export const tankSize = (g) => TANK[g.tank];
export const ecoFactor = (g) => ECO[g.eco];
export const selectedVehicle = (progress) => { const g = garageOf(progress); return { id: g.sel, ...VEHICLES[g.sel] }; };
export function canStart(progress) {
  const g = garageOf(progress), v = VEHICLES[g.sel];
  return !v.fuel || g.fuel > 0.05;
}

export function renderGarage(el, progress, onChange) {
  const g = garageOf(progress);
  const cap = tankSize(g);
  const card = (id) => {
    const v = VEHICLES[id], owned = g.owned[id], selected = g.sel === id;
    const btn = selected ? '<span class="g-tag">Vald ✓</span>'
      : owned ? `<button class="btn btn-small" data-sel="${id}">Välj</button>`
        : `<button class="btn btn-small" data-buy="${id}" ${progress.points >= v.cost ? '' : 'disabled'}>Lås upp · ${v.cost} p</button>`;
    return `<div class="g-card${selected ? ' sel' : ''}"><span class="g-icon">${v.icon}</span>
      <div class="g-text"><strong>${v.name}</strong><small>${v.desc}</small></div>${btn}</div>`;
  };
  const fill = Math.max(0, Math.ceil(cap - g.fuel));
  el.innerHTML = `
    <h3>Fordon</h3>
    ${Object.keys(VEHICLES).map(card).join('')}
    <h3>Bensin</h3>
    <div class="g-fuel"><div class="g-fuelbar"><div style="width:${(g.fuel / cap) * 100}%"></div><span>${g.fuel.toFixed(1).replace('.', ',')} / ${cap} liter</span></div></div>
    <div class="td-actions">
      <button class="btn" data-fuel="5" ${progress.points >= 5 * FUEL_PRICE && g.fuel < cap ? '' : 'disabled'}>+5 liter · ${5 * FUEL_PRICE} p</button>
      <button class="btn btn-ghost" data-fuel="${fill}" ${fill > 0 && progress.points >= fill * FUEL_PRICE ? '' : 'disabled'}>Fyll tanken · ${fill * FUEL_PRICE} p</button>
    </div>
    <h3>Uppgraderingar</h3>
    <div class="g-card"><span class="g-icon">🛢️</span><div class="g-text"><strong>Större tank</strong><small>Nu ${cap} liter${g.tank < 3 ? ` → ${TANK[g.tank + 1]} liter` : ''}</small></div>
      ${g.tank < 3 ? `<button class="btn btn-small" data-up="tank" ${progress.points >= TANK_COST[g.tank] ? '' : 'disabled'}>${TANK_COST[g.tank]} p</button>` : '<span class="g-tag">Max ✓</span>'}</div>
    <div class="g-card"><span class="g-icon">🌱</span><div class="g-text"><strong>Bensinsnålhet</strong><small>Förbrukning ${Math.round(ECO[g.eco] * 100)} %${g.eco < 3 ? ` → ${Math.round(ECO[g.eco + 1] * 100)} %` : ''}</small></div>
      ${g.eco < 3 ? `<button class="btn btn-small" data-up="eco" ${progress.points >= ECO_COST[g.eco] ? '' : 'disabled'}>${ECO_COST[g.eco]} p</button>` : '<span class="g-tag">Max ✓</span>'}</div>`;
  const commit = () => { saveProgress(progress); onChange && onChange(); renderGarage(el, progress, onChange); };
  el.querySelectorAll('[data-sel]').forEach((b) => b.addEventListener('click', () => { g.sel = b.dataset.sel; commit(); }));
  el.querySelectorAll('[data-buy]').forEach((b) => b.addEventListener('click', () => {
    const v = VEHICLES[b.dataset.buy];
    if (progress.points < v.cost) return;
    progress.points -= v.cost; g.owned[b.dataset.buy] = true; g.sel = b.dataset.buy; commit();
  }));
  el.querySelectorAll('[data-fuel]').forEach((b) => b.addEventListener('click', () => {
    const l = Math.min(Number(b.dataset.fuel), cap - g.fuel);
    if (l <= 0 || progress.points < Math.ceil(l * FUEL_PRICE)) return;
    progress.points -= Math.ceil(l * FUEL_PRICE); g.fuel = Math.min(cap, g.fuel + l); commit();
  }));
  el.querySelectorAll('[data-up]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.up, cost = (k === 'tank' ? TANK_COST : ECO_COST)[g[k]];
    if (progress.points < cost) return;
    progress.points -= cost; g[k]++; commit();
  }));
}
