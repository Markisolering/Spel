// Garaget: fordon, bensin och uppgraderingar.
//  - Skateboard: har man alltid med sig, följer vägarna, det enda fordonet som ger poäng för sträckan.
//  - Krossmotorcykel och amfibiebåt står i garage på kartan. För att byta fordon åker man till ett
//    garage, lämnar det gamla där och tar det nya.
import { saveProgress } from './skills.js';
import { GARAGES, garageNear } from './mapdata.js';

export const VEHICLES = {
  skate: { name: 'Skateboard', icon: '🛹', cost: 0, fuel: false,
    desc: 'Har du alltid med dig. Följer vägarna, tung i backarna. Ger poäng för sträckan.' },
  moto: { name: 'Krossmotorcykel', icon: '🏍️', cost: 400, fuel: true, land: 10, water: null, max: 21, roadMax: 27, home: 'skog',
    desc: 'Kör överallt på land, även utanför vägarna. Gasar själv. Drar bensin.' },
  boat: { name: 'Amfibiebåt', icon: '🚤', cost: 700, fuel: true, land: 18, water: 3, max: 17, roadMax: 15, home: 'hamn',
    desc: 'Följer vägarna på land (drar mycket bensin), kör fritt i havet. Gasar själv. Kör ut i vattnet vid båtramper och stränder.' },
};
export const FUEL_PRICE = 2;                       // poäng per liter
const TANK = [25, 40, 60, 80], TANK_COST = [150, 300, 600];
const ECO = [1, 0.8, 0.65, 0.5], ECO_COST = [200, 400, 800];
const gname = (id) => (GARAGES.find((g) => g.id === id) || {}).name || '?';

export function garageOf(progress) {
  if (!progress.garage) progress.garage = { owned: { skate: true }, sel: 'skate', fuel: 0, tank: 0, eco: 0 };
  const g = progress.garage;
  if (!g.at) g.at = {};
  // ägda motorfordon som inte är med en står i sitt garage
  for (const id of Object.keys(VEHICLES)) if (id !== 'skate' && g.owned[id] && id !== g.sel && !g.at[id]) g.at[id] = VEHICLES[id].home;
  return g;
}
export const tankSize = (g) => TANK[g.tank];
export const ecoFactor = (g) => ECO[g.eco];
export const selectedVehicle = (progress) => { const g = garageOf(progress); return { id: g.sel, ...VEHICLES[g.sel] }; };
export function canStart(progress) {
  const g = garageOf(progress), v = VEHICLES[g.sel];
  return !v.fuel || g.fuel > 0.05;
}
// vid vilket garage står jag? (från positionen på kartan)
export const currentGarage = (progress) => (progress.td ? garageNear(progress.td.px, progress.td.py) : null);

export function renderGarage(el, progress, onChange) {
  const g = garageOf(progress);
  const here = currentGarage(progress);
  const cap = tankSize(g);
  const cur = VEHICLES[g.sel];
  const card = (id) => {
    const v = VEHICLES[id], owned = g.owned[id], selected = g.sel === id;
    let status;
    if (selected) status = `<span class="g-tag">Med dig ✓</span>`;
    else if (!owned) status = `<button class="btn btn-small" data-buy="${id}" ${progress.points >= v.cost ? '' : 'disabled'}>Köp · ${v.cost} p</button>`;
    else if (id === 'skate' || (here && g.at[id] === here.id)) {
      status = here ? `<button class="btn btn-small" data-take="${id}">Ta ${v.icon}</button>` : `<span class="g-note">Byt vid ett garage</span>`;
    } else status = `<span class="g-note">Står i ${gname(g.at[id])}</span>`;
    const where = id !== 'skate' && !owned ? `<small>Levereras till garaget i ${gname(v.home)}.</small>` : '';
    return `<div class="g-card${selected ? ' sel' : ''}"><span class="g-icon">${v.icon}</span>
      <div class="g-text"><strong>${v.name}</strong><small>${v.desc}</small>${where}</div>${status}</div>`;
  };
  const fill = Math.max(0, Math.ceil(cap - g.fuel));
  el.innerHTML = `
    <p class="g-where">${here ? `🔧 Du är vid garaget i <strong>${here.name}</strong>. Här kan du byta fordon${g.sel !== 'skate' ? ` – ${cur.name.toLowerCase()} lämnas kvar här` : ''}.`
      : `Du är inte vid något garage. Åk till ett 🔧 på kartan (Hemmet, Skogsby, Hamnstad) för att byta fordon.`}</p>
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
  el.querySelectorAll('[data-take]').forEach((b) => b.addEventListener('click', () => {
    const id = b.dataset.take;
    if (!here) return;
    if (g.sel !== 'skate') g.at[g.sel] = here.id; // lämna det gamla fordonet här
    delete g.at[id];
    g.sel = id;
    commit();
  }));
  el.querySelectorAll('[data-buy]').forEach((b) => b.addEventListener('click', () => {
    const id = b.dataset.buy, v = VEHICLES[id];
    if (progress.points < v.cost) return;
    progress.points -= v.cost; g.owned[id] = true; g.at[id] = v.home; commit();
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
