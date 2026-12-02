// App-skal: meny, versionsinfo och uppdateringar.
//
// Två sätt att köra appen:
//  1. Webb/PWA (Netlify): en service worker cachar appen. "Sök efter uppdatering"
//     hämtar den nya versionen från servern och laddar om.
//  2. Android-app (APK, byggd med Capacitor): knappen frågar GitHub om det finns en
//     nyare release och laddar i så fall ned den nya APK:n som du installerar.

const GITHUB_REPO = 'Markisolering/Spel';
// Liten fil med senaste bygget, publiceras av GitHub Actions i branchen update-info.
// (GitHubs API har en gräns på 60 frågor/timme per IP-adress, vilket mobilnät ofta slår i.)
const LATEST_URL = `https://raw.githubusercontent.com/${GITHUB_REPO}/update-info/latest.json`;
const APK_NAME = 'spel.apk';
const APK_LATEST_URL = `https://github.com/${GITHUB_REPO}/releases/latest/download/${APK_NAME}`;

const BUILD = self.BUILD || { version: 'dev', build: 0, sha: 'lokal' };
const isNative = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
const isStandalone = window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
const isAndroid = /Android/i.test(navigator.userAgent);

const $ = (id) => document.getElementById(id);
const ui = {
  menu: $('menu'), menuBtn: $('menuBtn'), backdrop: $('menuBackdrop'), dot: $('menuDot'),
  version: $('versionText'), build: $('buildText'), platform: $('platformText'),
  updateBtn: $('updateBtn'), status: $('updateStatus'),
  installBtn: $('installBtn'), apkLink: $('apkLink'),
  banner: $('updateBanner'), bannerText: $('updateBannerText'), bannerBtn: $('updateBannerBtn'),
};

// ---------- Meny ----------
function openMenu(open) {
  ui.menu.hidden = !open;
  ui.backdrop.hidden = !open;
  ui.menuBtn.setAttribute('aria-expanded', String(open));
}
// Inställningarna öppnas från spelets menyer (game.js anropar window.appMenu.open)
window.appMenu = { open: () => openMenu(true), close: () => openMenu(false) };

// Androids bakåtknapp: backa i spelets menyer i stället för att stänga appen
const AppPlugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
if (AppPlugin && AppPlugin.addListener) {
  AppPlugin.addListener('backButton', () => {
    if (!ui.menu.hidden) { openMenu(false); return; }
    window.dispatchEvent(new CustomEvent('app-back'));
  });
}
window.appExit = () => { if (AppPlugin && AppPlugin.exitApp) AppPlugin.exitApp(); };
ui.backdrop.addEventListener('click', () => openMenu(false));

// ---------- Flikar och grafikinställningar ----------
const tabs = [[$('tabGfx'), $('panelGfx')], [$('tabDev'), $('panelDev')], [$('tabAbout'), $('panelAbout')]];
tabs.forEach(([tab]) => tab && tab.addEventListener('click', () => {
  tabs.forEach(([t, p]) => { const on = t === tab; t.setAttribute('aria-selected', String(on)); p.hidden = !on; });
}));

function loadSettings() {
  try { return JSON.parse(localStorage.getItem('spel.settings') || '{}'); } catch { return {}; }
}
function saveSettings(s) {
  try { localStorage.setItem('spel.settings', JSON.stringify(s)); } catch { /* privat läge */ }
  window.dispatchEvent(new CustomEvent('spel-settings', { detail: s }));
}
const settings = loadSettings();
const btnSwitch = $('setButtons');
if (btnSwitch) {
  btnSwitch.checked = settings.buttons !== false;
  btnSwitch.addEventListener('change', () => { settings.buttons = btnSwitch.checked; saveSettings(settings); });
}
// världskartans stil
const styleSeg = $('setMapStyle');
const markStyle = () => styleSeg && styleSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.style === (settings.mapStyle || 'classic')));
if (styleSeg) {
  markStyle();
  styleSeg.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { settings.mapStyle = b.dataset.style; saveSettings(settings); markStyle(); }));
}
// knappen bredvid paus visar/döljer knapparna och håller reglaget i synk
window.addEventListener('spel-settings', (ev) => { if (btnSwitch && ev.detail) btnSwitch.checked = ev.detail.buttons !== false; });
const linesSwitch = $('setLines');
if (linesSwitch) {
  linesSwitch.checked = settings.lines !== false;
  linesSwitch.addEventListener('change', () => { settings.lines = linesSwitch.checked; saveSettings(settings); });
}
const devSwitch = $('setDev');
if (devSwitch) {
  devSwitch.checked = !!settings.dev;
  devSwitch.addEventListener('change', () => { settings.dev = devSwitch.checked; saveSettings(settings); });
}

// ---------- Versionsinfo ----------
function formatBuild(b) {
  if (!b.build) return 'utvecklingsläge';
  const d = new Date(b.build * 1000);
  return `${d.toLocaleDateString('sv-SE')} ${d.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' })} (${b.sha})`;
}
ui.version.textContent = BUILD.version;
ui.build.textContent = formatBuild(BUILD);
ui.platform.textContent = isNative ? 'Android-app' : isStandalone ? 'Installerad webbapp' : 'Webbläsare';

function setStatus(text, kind = '') {
  ui.status.textContent = text;
  ui.status.className = `status ${kind}`;
}

// Gemensamt sätt att visa "ny version finns"
let applyUpdate = null;
function offerUpdate(label, action) {
  applyUpdate = action;
  ui.dot.hidden = false;
  ui.bannerText.textContent = label;
  ui.banner.hidden = false;
  ui.updateBtn.textContent = 'Uppdatera nu';
  setStatus(label, 'ok');
}
ui.bannerBtn.addEventListener('click', () => applyUpdate && applyUpdate());

ui.updateBtn.addEventListener('click', async () => {
  if (applyUpdate) return applyUpdate();
  ui.updateBtn.disabled = true;
  setStatus('Söker efter uppdatering…');
  try {
    const found = isNative ? await checkNative() : await checkWeb();
    if (!found) setStatus('Du har senaste versionen.', 'ok');
  } catch (err) {
    console.error(err);
    setStatus(navigator.onLine ? `Kunde inte söka efter uppdatering (${err.message}). Försök igen.` : 'Ingen internetanslutning.', 'err');
  } finally {
    ui.updateBtn.disabled = false;
  }
});

// ---------- Webb/PWA: service worker ----------
let registration = null;
let userAskedUpdate = false;
let reloading = false;

async function setupWeb() {
  if (!('serviceWorker' in navigator)) return;
  registration = await navigator.serviceWorker.register('sw.js');

  // Ladda om när den nya versionen har tagit över.
  // (Bara när användaren själv tryckt "Uppdatera", inte vid allra första installationen.)
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!userAskedUpdate || reloading) return;
    reloading = true;
    location.reload();
  });

  if (registration.waiting && navigator.serviceWorker.controller) offerWebUpdate();
  registration.addEventListener('updatefound', () => {
    const sw = registration.installing;
    sw && sw.addEventListener('statechange', () => {
      if (sw.state === 'installed' && navigator.serviceWorker.controller) offerWebUpdate();
    });
  });

  // Kolla tyst vid start och när appen kommer tillbaka i förgrunden.
  checkWeb().catch(() => {});
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkWeb().catch(() => {});
  });
}

async function offerWebUpdate() {
  let label = 'En ny version finns.';
  try {
    const remote = await fetch('version.json', { cache: 'no-store' }).then((r) => r.json());
    label = `Ny version: ${formatBuild(remote)}`;
  } catch { /* visa ändå */ }
  offerUpdate(label, () => {
    setStatus('Uppdaterar…');
    userAskedUpdate = true;
    if (registration && registration.waiting) registration.waiting.postMessage('SKIP_WAITING');
    else location.reload();
  });
}

function waitForInstalled(reg, timeoutMs = 20000) {
  return new Promise((resolve) => {
    if (reg.waiting) return resolve(true);
    const sw = reg.installing;
    if (!sw) return resolve(false);
    const timer = setTimeout(() => resolve(!!reg.waiting), timeoutMs);
    sw.addEventListener('statechange', () => {
      if (sw.state === 'installed') { clearTimeout(timer); resolve(true); }
      if (sw.state === 'redundant') { clearTimeout(timer); resolve(false); }
    });
  });
}

async function checkWeb() {
  if (!registration) {
    // Ingen service worker (t.ex. gammal webbläsare): jämför version direkt.
    const remote = await fetch('version.json', { cache: 'no-store' }).then((r) => r.json());
    if (remote.build && remote.build !== BUILD.build) {
      offerUpdate(`Ny version: ${formatBuild(remote)}`, () => location.reload());
      return true;
    }
    return false;
  }
  await registration.update();
  const found = await waitForInstalled(registration);
  if (found && navigator.serviceWorker.controller) { await offerWebUpdate(); return true; }
  return false;
}

// ---------- Android-app: ny APK från GitHub Releases ----------
async function latestRelease() {
  // 1) versionsfilen (ingen frågegräns)
  try {
    const res = await fetch(`${LATEST_URL}?t=${Date.now()}`, { cache: 'no-store' });
    if (res.ok) {
      const j = await res.json();
      if (j.build) return { build: Number(j.build), sha: j.sha || '', url: j.apk || APK_LATEST_URL };
    }
  } catch { /* prova reserven */ }
  // 2) reserv: GitHubs API
  const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, { cache: 'no-store' });
  if (res.status === 404) return null; // inga releaser ännu
  if (!res.ok) throw new Error(`fel ${res.status}${res.status === 403 ? ', för många frågor – vänta en stund' : ''}`);
  const release = await res.json();
  const asset = (release.assets || []).find((x) => x.name.endsWith('.apk'));
  return {
    build: Number(String(release.tag_name).replace(/^build-/, '')) || 0,
    sha: String(release.target_commitish || '').slice(0, 7),
    url: asset ? asset.browser_download_url : APK_LATEST_URL,
  };
}

async function checkNative() {
  const latest = await latestRelease();
  if (!latest || latest.build <= BUILD.build) return false;
  const remoteBuild = latest.build, url = latest.url, sha = latest.sha;
  offerUpdate(`Ny app-version: ${formatBuild({ build: remoteBuild, sha })}`, () => {
    setStatus('Laddar ned. Öppna filen när den är klar och tryck Installera.');
    // Externa länkar öppnas i telefonens webbläsare, som laddar ned APK:n.
    location.href = url;
  });
  return true;
}

// ---------- Installera / ladda ned ----------
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  ui.installBtn.hidden = false;
});
ui.installBtn.addEventListener('click', async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = null;
  ui.installBtn.hidden = true;
});

if (!isNative && isAndroid) {
  ui.apkLink.href = APK_LATEST_URL;
  ui.apkLink.hidden = false;
}

// ---------- Start ----------
if (isNative) {
  checkNative().catch(() => {});
} else {
  setupWeb().catch((err) => console.error('Service worker kunde inte startas', err));
}
