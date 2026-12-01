// Färdighetsträdet: rund ring per val, roten längst ner och grenar uppåt.
// Tryck på en ring för att se information och låsa upp.
import { SKILLS, levelOf, skillById, isLocked, canUnlock, unlock, setLevel, saveProgress } from './skills.js';

const NS = 'http://www.w3.org/2000/svg';

export function createSkillTree({ container, panel, progress, isDev, onChange }) {
  let selected = null;

  function layout() {
    const rows = Math.max(...SKILLS.map((s) => s.pos.row)) + 1;
    const W = Math.min(container.clientWidth || 360, 520);
    const rowH = 104, H = rows * rowH + 20;
    const colX = (c) => W / 2 + c * (W * 0.235);
    const rowY = (r) => H - 10 - (r + 0.5) * rowH;
    return { W, H, colX, rowY };
  }

  function render() {
    const { W, H, colX, rowY } = layout();
    container.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'stree';
    wrap.style.width = `${W}px`;
    wrap.style.height = `${H}px`;

    // linjer mellan valen
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', W); svg.setAttribute('height', H);
    svg.classList.add('stree-lines');
    for (const s of SKILLS) {
      if (!s.requires) continue;
      const r = skillById(s.requires.id);
      const path = document.createElementNS(NS, 'path');
      const x1 = colX(r.pos.col), y1 = rowY(r.pos.row), x2 = colX(s.pos.col), y2 = rowY(s.pos.row);
      const my = (y1 + y2) / 2;
      path.setAttribute('d', `M${x1},${y1} C${x1},${my} ${x2},${my} ${x2},${y2}`);
      path.setAttribute('class', levelOf(progress, s.id) > 0 ? 'on' : !isLocked(progress, s) ? 'open' : '');
      svg.appendChild(path);
    }
    wrap.appendChild(svg);

    // ringarna
    for (const s of SKILLS) {
      const lvl = levelOf(progress, s.id), max = s.levels.length;
      const c = canUnlock(progress, s);
      const b = document.createElement('button');
      b.className = 'snode';
      if (lvl >= max) b.classList.add('max');
      else if (lvl > 0) b.classList.add('owned');
      if (isLocked(progress, s)) b.classList.add('locked');
      else if (c.ok) b.classList.add('ready');
      if (selected === s.id) b.classList.add('sel');
      b.style.left = `${colX(s.pos.col)}px`;
      b.style.top = `${rowY(s.pos.row)}px`;
      b.setAttribute('aria-label', `${s.name}, nivå ${lvl} av ${max}`);
      b.innerHTML = `<span class="snode-icon">${s.icon}</span>
        <span class="snode-pips">${'<i class="on"></i>'.repeat(lvl)}${'<i></i>'.repeat(max - lvl)}</span>
        <span class="snode-name">${s.name}</span>`;
      b.addEventListener('click', () => { selected = s.id; render(); });
      wrap.appendChild(b);
    }
    container.appendChild(wrap);
    renderPanel();
  }

  function renderPanel() {
    const s = selected && skillById(selected);
    if (!s) {
      panel.innerHTML = '<p class="spanel-hint">Tryck på en ring för att se vad den gör.</p>';
      return;
    }
    const lvl = levelOf(progress, s.id), max = s.levels.length;
    const c = canUnlock(progress, s);
    const req = s.requires ? skillById(s.requires.id) : null;
    const rows = s.levels.map((l, i) => `<li class="${i < lvl ? 'done' : ''}">${i < lvl ? '✓' : `${l.cost} p`} · ${l.text}</li>`).join('');
    let action = '';
    if (lvl >= max) action = '<p class="spanel-note">Fullt uppgraderad ✓</p>';
    else if (c.why === 'locked') action = `<p class="spanel-note">Lås först upp ${req.name}.</p>`;
    else action = `<button class="btn" data-act="buy" ${c.ok ? '' : 'disabled'}>${c.ok ? `Lås upp nivå ${lvl + 1} · ${c.cost} p` : `Behöver ${s.levels[lvl].cost} p`}</button>`;
    const dev = isDev() ? `
      <div class="spanel-dev">
        <span>Utvecklare</span>
        <button class="btn btn-ghost" data-act="down">− Nivå</button>
        <button class="btn btn-ghost" data-act="up">+ Nivå</button>
        <button class="btn btn-ghost" data-act="pts">+500 p</button>
      </div>` : '';
    panel.innerHTML = `
      <div class="spanel-head"><span class="spanel-icon">${s.icon}</span>
        <div><strong>${s.name}</strong><div class="spanel-lvl">Nivå ${lvl} av ${max}</div></div></div>
      <p>${s.desc}</p>
      <ul class="spanel-levels">${rows}</ul>
      ${action}${dev}`;
    panel.querySelectorAll('[data-act]').forEach((el) => el.addEventListener('click', () => {
      const act = el.dataset.act;
      if (act === 'buy') unlock(progress, s);
      if (act === 'up') setLevel(progress, s, lvl + 1);
      if (act === 'down') setLevel(progress, s, lvl - 1);
      if (act === 'pts') { progress.points += 500; saveProgress(progress); }
      onChange && onChange();
      render();
    }));
  }

  return { render, reset() { selected = null; } };
}
