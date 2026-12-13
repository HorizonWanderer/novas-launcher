const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const api = window.nova;
const call = api.call;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PALETTE = ['#a6e22e', '#f4c542', '#4fe0b0', '#ff5d8f', '#5cc8ff', '#a78bfa', '#ff9f43', '#3fa65a'];
const colorFor = s => PALETTE[[...String(s)].reduce((a, c) => a + c.charCodeAt(0), 0) % PALETTE.length];
const fmtNum = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n);
const safeUrl = u => (typeof u === 'string' && /^https:\/\//.test(u) ? u : '');
const iconHtml = (icon, title) => safeUrl(icon)
  ? `<img class="ico" src="${esc(safeUrl(icon))}" alt="" loading="lazy" />`
  : `<div class="ico" style="background:${colorFor(title)}">${esc((title || '?')[0].toUpperCase())}</div>`;
const TRASH = '<svg viewBox="0 0 24 24"><path d="M9 3h6l1 2h4v2H4V5h4zm-3 6h12l-1 12H7zm4 2v8h1.5v-8zm3.5 0v8H15v-8z"/></svg>';

let cfg = {};
let state = null;
let running = false;
let busy = false;
let syncing = false;

// ───────────── toasts ─────────────
function toast(msg, kind = 'ok', title) {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  const icon = { ok: '🌲', err: '🍄', warn: '🧀', info: '✨' }[kind] || '🌲';
  el.innerHTML = `<div>${icon}</div><div>${title ? `<b>${esc(title)}</b><br>` : ''}${esc(msg)}</div>`;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, kind === 'err' ? 9000 : 4500);
}
async function attempt(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(okMsg); return r; }
  catch (e) { toast(e.message, 'err', 'Uh oh'); throw e; }
}

// ───────────── window ─────────────
$('#wMin').onclick = api.win.minimize;
$('#wMax').onclick = api.win.maximize;
$('#wClose').onclick = api.win.close;

// ───────────── motion helpers ─────────────
const sliders = [];
/** A pill/underline that glides to whichever child is .active. */
function slider(box, sel, mode) {
  const ind = document.createElement('i');
  ind.className = 'slide-ind';
  box.prepend(ind);
  let first = true;
  const place = () => {
    const a = box.querySelector(sel + '.active');
    if (!a || !a.offsetWidth) return;
    if (first) ind.style.transition = 'none';
    if (mode === 'line') {
      ind.style.width = a.offsetWidth - 28 + 'px';
      ind.style.transform = `translate(${a.offsetLeft + 14}px, ${a.offsetTop + a.offsetHeight - 3}px)`;
    } else {
      ind.style.width = a.offsetWidth + 'px'; ind.style.height = a.offsetHeight + 'px';
      ind.style.transform = `translate(${a.offsetLeft}px, ${a.offsetTop}px)`;
      ind.style.setProperty('--ic', getComputedStyle(a).getPropertyValue('--c').trim() || 'var(--accent)');
    }
    if (first) { ind.offsetWidth; ind.style.transition = ''; first = false; }
  };
  sliders.push(place);
  place();
  return place;
}
function placeNavInd() {
  const a = $('.nav.active'), ind = $('#navInd');
  if (!a) return;
  const h = Math.round(a.offsetHeight * 0.5);
  ind.style.height = h + 'px';
  ind.style.transform = `translateY(${a.offsetTop + (a.offsetHeight - h) / 2}px)`;
  ind.style.setProperty('--ic', getComputedStyle(a).getPropertyValue('--c').trim());
  ind.style.opacity = 1;
}
const placeAll = () => { placeNavInd(); sliders.forEach(f => f()); };
addEventListener('resize', placeAll);

// soft spotlight that follows the cursor over cards
let spot = null;
document.addEventListener('pointermove', e => {
  if (spot) return;
  spot = requestAnimationFrame(() => {
    spot = null;
    const c = e.target.closest?.('.card, .mcard');
    if (!c) return;
    const r = c.getBoundingClientRect();
    c.style.setProperty('--mx', e.clientX - r.left + 'px');
    c.style.setProperty('--my', e.clientY - r.top + 'px');
  });
});

/** Smoothly count a number up/down. */
function tween(el, to, fmt = v => Math.round(v)) {
  const from = el._v ?? 0;
  el._v = to;
  cancelAnimationFrame(el._raf);
  if (from === to) { el.textContent = fmt(to); return; }
  const t0 = performance.now(), dur = 800;
  const step = now => {
    const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 4);
    el.textContent = fmt(from + (to - from) * e);
    if (k < 1) el._raf = requestAnimationFrame(step);
  };
  el._raf = requestAnimationFrame(step);
}

// ───────────── navigation ─────────────
function show(view) {
  if ($('#view-' + view).classList.contains('active')) return;
  $$('.nav').forEach(n => n.classList.toggle('active', n.dataset.view === view));
  $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
  placeAll();
  if (view === 'mods') refreshMods();
  if (view === 'shots') refreshShots();
  if (view === 'console') scrollConsole(true);
}
$$('.nav').forEach(n => n.onclick = () => show(n.dataset.view));
document.addEventListener('click', e => {
  const b = e.target.closest('[data-open]');
  if (b) call('shell:open', b.dataset.open);
});

// ───────────── progress ─────────────
function setProgress({ stage, done, total }) {
  const bar = $('#progBar'), sbar = $('#setupBar');
  if (!stage) {
    $('#progStage').textContent = running ? 'Minecraft is running — have fun!' : 'Ready when you are.';
    $('#progNum').textContent = '';
    bar.style.width = '0%'; bar.classList.remove('indet');
    return;
  }
  const pct = total > 1 ? Math.round((done / total) * 100) : null;
  for (const [st, num, b] of [[$('#progStage'), $('#progNum'), bar], [$('#setupStage'), $('#setupNum'), sbar]]) {
    st.textContent = stage + '…';
    num.textContent = pct !== null ? `${done} / ${total} · ${pct}%` : '';
    if (pct === null) { b.classList.add('indet'); b.style.width = ''; }
    else { b.classList.remove('indet'); b.style.width = pct + '%'; }
  }
}
api.on('progress', setProgress);

// ───────────── console ─────────────
const consoleEl = $('#console');
const logLines = [];
function logClass(l) {
  if (l.startsWith('[Launcher]')) return 'launcher';
  if (/\b(ERROR|FATAL|Exception|SEVERE)\b/.test(l)) return 'err';
  if (/\bWARN/.test(l)) return 'warn';
  return 'info';
}
function scrollConsole(force) {
  const nearBottom = consoleEl.scrollHeight - consoleEl.scrollTop - consoleEl.clientHeight < 80;
  if (force || nearBottom) consoleEl.scrollTop = consoleEl.scrollHeight;
}
function appendLog(line) {
  logLines.push(line);
  if (logLines.length > 5000) { logLines.shift(); consoleEl.firstChild?.remove(); }
  const f = $('#logFilter').value.toLowerCase();
  if (f && !line.toLowerCase().includes(f)) return;
  const d = document.createElement('div');
  d.className = logClass(line);
  d.textContent = line;
  consoleEl.appendChild(d);
  scrollConsole();
}
function rerenderLog() {
  consoleEl.innerHTML = '';
  const f = $('#logFilter').value.toLowerCase();
  const frag = document.createDocumentFragment();
  for (const l of logLines) {
    if (f && !l.toLowerCase().includes(f)) continue;
    const d = document.createElement('div'); d.className = logClass(l); d.textContent = l; frag.appendChild(d);
  }
  consoleEl.appendChild(frag);
  scrollConsole(true);
}
api.on('log', appendLog);
$('#logFilter').oninput = rerenderLog;
$('#clearLog').onclick = () => { logLines.length = 0; consoleEl.innerHTML = ''; };
$('#copyLog').onclick = () => { navigator.clipboard.writeText(logLines.join('\n')); toast('Log copied to clipboard', 'info'); };
$('#killBtn').onclick = () => call('game:kill');

// ───────────── account ─────────────
async function renderAccount() {
  const acc = await call('account:get');
  const el = $('#accountCard');
  if (!acc) {
    el.innerHTML = `
      <div class="face blank">🌲</div>
      <div class="acc-name">Not signed in</div>
      <div class="acc-sub">Sign in with the Microsoft account that owns Minecraft.</div>
      <button class="btn" id="loginBtn">Sign in with Microsoft</button>`;
    $('#loginBtn').onclick = async () => {
      await attempt(() => call('account:login'), 'Signed in! Welcome to the forest.');
      renderAccount();
    };
    return;
  }
  const skin = safeUrl(acc.skinUrl);
  el.innerHTML = `
    <div class="face">${skin ? `<i class="base" style="background-image:url('${esc(skin)}')"></i><i class="hat" style="background-image:url('${esc(skin)}')"></i>` : ''}</div>
    <div class="acc-name">${esc(acc.name)}</div>
    <div class="acc-badge">● MICROSOFT</div>
    <div class="grow"></div>
    <button class="btn ghost" id="logoutBtn">Sign out</button>`;
  $('#logoutBtn').onclick = async () => { await call('account:logout'); renderAccount(); };
}

// ───────────── home ─────────────
function renderPack() {
  if (!state) {
    $('#packChips').innerHTML = '<span class="chip" style="--c:var(--berry)">Not installed</span>';
    renderSyncInfo();
    return;
  }
  const loaderName = { fabric: 'Fabric', forge: 'Forge', neoforge: 'NeoForge', quilt: 'Quilt', vanilla: 'Vanilla' }[state.loader] || state.loader;
  const modCount = state.files.filter(f => /^mods\/.+\.jar$/i.test(f)).length;
  const name = (state.name || 'Cheese Man One Year').trim();
  const m = name.match(/^(.*?)\s*[:\-–]?\s*(one year)$/i);
  $('#heroTitle1').textContent = (m ? m[1] : name).toUpperCase();
  $('#heroTitle2').textContent = m ? m[2].toUpperCase() : 'MODPACK';
  $('#packTag').textContent = 'MODPACK · ' + (state.version ? 'v' + state.version : 'INSTALLED');
  $('#packChips').innerHTML = [
    ['Minecraft ' + state.mc, 'var(--lime)'],
    [loaderName + (state.loaderVersion ? ' ' + state.loaderVersion : ''), 'var(--sky)'],
    [modCount + ' pack mods', 'var(--gold)'],
    ['Synced from GitHub', 'var(--berry)'],
  ].map(([t, c]) => `<span class="chip" style="--c:${c}">${esc(t)}</span>`).join('');
  renderSyncInfo();
}

async function renderStats() {
  const s = cfg.stats;
  const first = s.firstPlayed ? new Date(s.firstPlayed) : new Date();
  const day = Math.min(365, Math.floor((Date.now() - first.getTime()) / 86400000) + 1);
  tween($('#statDay'), day, v => day >= 365 ? 'One year! 🎉' : 'Day ' + Math.round(v));
  tween($('#statDayLeft'), Math.max(0, 365 - day));
  $('#dayRing').style.strokeDashoffset = String(113.1 * (1 - day / 365));
  tween($('#statTime'), s.totalSeconds, v => { const hh = Math.floor(v / 3600), mm = Math.floor((v % 3600) / 60); return hh ? `${hh}h ${mm}m` : `${mm}m`; });
  tween($('#statSessions'), s.sessions);
  try {
    const cm = await call('mods:client');
    tween($('#statMods'), cm.filter(x => x.enabled).length);
  } catch { /* ignore */ }
}

function setRunning(r) {
  running = r;
  const b = $('#playBtn');
  b.classList.toggle('running', r);
  b.querySelector('.play-label').textContent = r ? 'PLAYING' : 'PLAY';
  $('#killBtn').hidden = !r;
  setProgress({ stage: '' });
}

$('#playBtn').onclick = async () => {
  if (running) { show('console'); return; }
  if (busy || syncing) return;
  busy = true;
  $('#playBtn').classList.add('busy');
  try {
    await attempt(() => call('game:play'));
    setRunning(true);
    toast('Minecraft is starting. Enjoy the cheese!', 'ok', 'Launching');
  } catch { /* toast shown */ }
  finally {
    busy = false;
    $('#playBtn').classList.remove('busy');
    state = await call('pack:state'); renderPack();
  }
};

api.on('game:state', async s => {
  setRunning(s.running);
  if (!s.running) {
    cfg = await call('config:get'); renderStats();
    if (s.code && s.code !== 0) {
      toast(s.crash ? 'A crash report was saved. Check the Console tab or the crash reports folder.' : 'The game closed with an error. Check the Console tab.', 'err', 'Minecraft crashed');
      if (s.crash) call('shell:openFile', s.crash);
    }
  }
});

// ───────────── mods page ─────────────
let modType = 'mod', modSub = 'installed', searchOffset = 0, searchTimer;

$$('#typeSeg button').forEach(b => b.onclick = () => {
  $$('#typeSeg button').forEach(x => x.classList.toggle('active', x === b));
  modType = b.dataset.type;
  refreshMods();
  if (modSub === 'browse') doSearch(true);
});
$$('.subtabs [data-sub]').forEach(b => b.onclick = () => {
  $$('.subtabs [data-sub]').forEach(x => x.classList.toggle('active', x === b));
  modSub = b.dataset.sub;
  $$('.sub').forEach(s => s.classList.toggle('active', s.id === 'sub-' + modSub));
  if (modSub === 'browse' && !$('#browseGrid').children.length) doSearch(true);
  if (modSub === 'installed') refreshMods();
});
$('#openTypeFolder').onclick = () => call('shell:open', { mod: 'clientmods', resourcepack: 'resourcepacks', shader: 'shaderpacks' }[modType]);
$('#addLocalBtn').onclick = async () => {
  const files = await call('mods:pickFiles', modType);
  if (files.length) { await attempt(() => call('mods:addLocal', modType, files), `Added ${files.length} file(s)`); refreshMods(); }
};

async function refreshMods() {
  const list = $('#installedList');
  $('#packModsWrap').hidden = modType !== 'mod';
  if (modType === 'mod') {
    const items = await call('mods:client');
    if (!items.length) {
      list.innerHTML = `<div class="empty"><div class="big">🧩</div>No client mods yet.<br>Browse Modrinth or drag <b>.jar</b> files here — minimaps, zoom, shaders loaders, whatever you like.</div>`;
    } else {
      list.innerHTML = items.map((m, i) => `
        <div class="item ${m.enabled ? '' : 'off'}" style="--n:${Math.min(i, 14)}" data-file="${esc(m.file)}">
          ${iconHtml(m.icon, m.title)}
          <div class="meta"><div class="t">${esc(m.title)}</div><div class="s">${esc(m.file)}${m.version ? ' · ' + esc(m.version) : ''}</div></div>
          ${m.dependency ? '<span class="tag dep">DEPENDENCY</span>' : ''}
          <span class="tag ${m.source === 'modrinth' ? 'modrinth' : 'local'}">${m.source === 'modrinth' ? 'MODRINTH' : 'LOCAL'}</span>
          <label class="toggle" style="margin:0"><input type="checkbox" ${m.enabled ? 'checked' : ''} /><span></span></label>
          <button class="icon-btn" title="Remove">${TRASH}</button>
        </div>`).join('');
      list.querySelectorAll('.item').forEach(row => {
        const file = row.dataset.file;
        row.querySelector('input').onchange = async e => {
          await call('mods:toggle', file, e.target.checked);
          row.classList.toggle('off', !e.target.checked); renderStats();
        };
        row.querySelector('.icon-btn').onclick = async () => { await call('mods:remove', 'mod', file); refreshMods(); renderStats(); };
      });
    }
    loadPackMods();
  } else {
    const items = await call('mods:folder', modType);
    const label = modType === 'shader' ? 'shader packs' : 'resource packs';
    list.innerHTML = items.length ? items.map((m, i) => `
      <div class="item" style="--n:${Math.min(i, 14)}" data-file="${esc(m.file)}">
        ${iconHtml(m.icon, m.title)}
        <div class="meta"><div class="t">${esc(m.title)}</div><div class="s">${esc(m.file)}${m.version ? ' · ' + esc(m.version) : ''}</div></div>
        ${m.fromPack ? '<span class="tag pack">FROM PACK</span>' : ''}
        <button class="icon-btn" title="Remove">${TRASH}</button>
      </div>`).join('')
      : `<div class="empty"><div class="big">${modType === 'shader' ? '✨' : '🎨'}</div>No ${label} yet. Browse Modrinth or drop <b>.zip</b> files here.</div>`;
    list.querySelectorAll('.item').forEach(row => {
      row.querySelector('.icon-btn').onclick = async () => { await call('mods:remove', modType, row.dataset.file); refreshMods(); };
    });
  }
}

async function loadPackMods() {
  const items = await call('mods:pack');
  $('#packModsCount').textContent = items.length;
  $('#packModsList').innerHTML = items.map((m, i) => `
    <div class="item" style="--n:${Math.min(i, 14)}">
      ${iconHtml(m.info?.icon, m.info?.title || m.title)}
      <div class="meta"><div class="t">${esc(m.info?.title || m.title)}</div><div class="s">${esc(m.info?.description || m.file)}</div></div>
      <span class="tag pack">PACK</span>
    </div>`).join('');
}

async function doSearch(reset) {
  if (reset) { searchOffset = 0; $('#browseGrid').innerHTML = ''; }
  const grid = $('#browseGrid');
  if (reset) grid.innerHTML = '<div class="skel"></div>'.repeat(6);
  try {
    const res = await call('mods:search', { query: $('#searchInput').value, type: modType, offset: searchOffset, sort: $('#sortSel').value });
    if (reset) grid.innerHTML = '';
    if (!res.hits.length && reset) grid.innerHTML = '<div class="empty" style="grid-column:1/-1"><div class="big">🔍</div>Nothing found for this version.</div>';
    for (const [hi, h] of res.hits.entries()) {
      const c = h.color ? '#' + h.color.toString(16).padStart(6, '0') : colorFor(h.title);
      const el = document.createElement('div');
      el.className = 'mcard';
      el.style.setProperty('--c', c);
      el.style.setProperty('--n', Math.min(hi, 12));
      const state = h.inPack ? ['In pack', true, 'ghost'] : h.installed ? ['Installed ✓', true, 'ghost'] : ['Install', false, ''];
      el.innerHTML = `
        <div class="top">${iconHtml(h.icon, h.title)}
          <div><div class="t">${esc(h.title)}</div><div class="a">by ${esc(h.author)}</div></div></div>
        <div class="d">${esc(h.description)}</div>
        <div class="cats">${(h.categories || []).slice(0, 4).map(x => `<span>${esc(x)}</span>`).join('')}</div>
        <div class="bottom"><div class="dl">⬇ ${fmtNum(h.downloads)} · ♥ ${fmtNum(h.follows)}</div>
          <button class="btn ghost" data-page>Page</button>
          <button class="btn ${state[2]}" ${state[1] ? 'disabled' : ''} data-install>${state[0]}</button></div>`;
      el.querySelector('[data-page]').onclick = () => call('shell:external', `https://modrinth.com/project/${encodeURIComponent(h.slug)}`);
      el.querySelector('[data-install]').onclick = async e => {
        const btn = e.currentTarget;
        btn.disabled = true; btn.textContent = 'Installing…';
        try {
          const names = await attempt(() => call('mods:install', h.id, modType));
          btn.textContent = 'Installed ✓'; btn.classList.add('ghost');
          toast(names.length > 1 ? `${names[0]} + dependencies: ${names.slice(1).join(', ')}` : names[0], 'ok', 'Installed');
          renderStats();
        } catch { btn.disabled = false; btn.textContent = 'Install'; }
      };
      grid.appendChild(el);
    }
    searchOffset += res.hits.length;
    $('#moreBtn').hidden = searchOffset >= res.total;
  } catch (e) {
    grid.innerHTML = `<div class="empty" style="grid-column:1/-1"><div class="big">📡</div>${esc(e.message)}</div>`;
  }
}
$('#searchInput').oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => doSearch(true), 350); };
$('#sortSel').onchange = () => doSearch(true);
$('#moreBtn').onclick = () => doSearch(false);

// drag & drop onto mods page
const modsView = $('#view-mods'), dz = $('#dropzone');
let dragDepth = 0;
modsView.addEventListener('dragenter', e => { e.preventDefault(); dragDepth++; dz.classList.add('show'); });
modsView.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; dz.classList.remove('show'); } });
modsView.addEventListener('dragover', e => e.preventDefault());
modsView.addEventListener('drop', async e => {
  e.preventDefault(); dragDepth = 0; dz.classList.remove('show');
  const files = [...e.dataTransfer.files].map(f => api.pathForFile(f));
  const jars = files.filter(f => /\.jar$/i.test(f));
  const zips = files.filter(f => /\.zip$/i.test(f));
  if (jars.length) await attempt(() => call('mods:addLocal', 'mod', jars), `Added ${jars.length} mod(s)`);
  if (zips.length) {
    const type = modType === 'mod' ? 'resourcepack' : modType;
    await attempt(() => call('mods:addLocal', type, zips), `Added ${zips.length} ${type === 'shader' ? 'shader' : 'resource'} pack(s)`);
  }
  refreshMods(); renderStats();
});

// ───────────── screenshots ─────────────
let currentShot = null;
async function refreshShots() {
  const shots = await call('screenshots:list');
  const g = $('#shotsGrid');
  if (!shots.length) { g.innerHTML = '<div class="empty"><div class="big">📸</div>No screenshots yet. Press <b>F2</b> in-game.</div>'; return; }
  g.innerHTML = shots.map((s, i) => `<div class="shot" style="--n:${Math.min(i, 12)}" data-i="${i}"><img src="${esc(s.url)}" loading="lazy" alt=""/><span>${esc(new Date(s.time).toLocaleString())}</span></div>`).join('');
  g.querySelectorAll('.shot').forEach(el => el.onclick = () => {
    currentShot = shots[+el.dataset.i];
    $('#lightImg').src = currentShot.url;
    $('#lightbox').classList.add('open');
  });
}
const closeLight = () => $('#lightbox').classList.remove('open');
$('#lbClose').onclick = closeLight;
$('#lightbox').onclick = e => { if (e.target.id === 'lightbox') closeLight(); };
$('#lbOpen').onclick = () => call('shell:openFile', currentShot.path);
$('#lbDelete').onclick = async () => { await call('screenshots:delete', currentShot.name); closeLight(); refreshShots(); };
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeLight(); });

// ───────────── settings ─────────────
async function saveCfg(patch) { cfg = await call('config:set', patch); }

function applyAccent(a) {
  document.body.dataset.accent = a;
  $$('#swatches button').forEach(b => b.classList.toggle('active', b.dataset.accent === a));
}

async function initSettings() {
  const info = await call('app:info');
  const max = Math.max(2048, Math.floor((info.totalMb * 0.75) / 512) * 512);
  const r = $('#ramRange');
  r.max = max; r.value = cfg.ram;
  const paintRam = () => {
    const v = +r.value;
    $('#ramVal').textContent = (v / 1024).toFixed(1) + ' GB';
    r.style.setProperty('--p', ((v - r.min) / (r.max - r.min)) * 100 + '%');
    $('#ramHint').textContent = `Your PC has ${(info.totalMb / 1024).toFixed(0)} GB. Most modpacks like 6–8 GB; going way higher can actually cause stutter.`;
  };
  paintRam();
  r.oninput = paintRam;
  r.onchange = () => saveCfg({ ram: +r.value });

  const bind = (id, key, type = 'value') => {
    const el = $('#' + id);
    el[type === 'checked' ? 'checked' : 'value'] = cfg[key];
    el.onchange = () => saveCfg({ [key]: type === 'checked' ? el.checked : type === 'number' ? +el.value : el.value.trim() });
  };
  bind('cfKey', 'curseforgeKey'); bind('resW', 'width', 'number'); bind('resH', 'height', 'number');
  bind('fullscreen', 'fullscreen', 'checked'); bind('afterLaunch', 'afterLaunch'); bind('javaPath', 'javaPath'); bind('jvmArgs', 'jvmArgs');

  $('#particles').checked = cfg.particles;
  window.forestFx.setEnabled(cfg.particles);
  $('#particles').onchange = e => { saveCfg({ particles: e.target.checked }); window.forestFx.setEnabled(e.target.checked); };

  applyAccent(cfg.accent);
  $$('#swatches button').forEach(b => b.onclick = () => { applyAccent(b.dataset.accent); saveCfg({ accent: b.dataset.accent }); });

  $('#rootPath').textContent = info.root;

  $('#checkUpdate').onclick = async e => {
    const btn = e.currentTarget;
    btn.classList.add('spin');
    try { await syncPack({ manual: true }); } finally { btn.classList.remove('spin'); }
  };
  $('#repairPack').onclick = async e => {
    const btn = e.currentTarget;
    btn.classList.add('spin'); syncing = true; updatePlay();
    try { state = await attempt(() => call('pack:repair'), 'Modpack files repaired.'); renderPack(); }
    catch { /* toast shown */ }
    finally { btn.classList.remove('spin'); syncing = false; updatePlay(); }
  };
}

// ───────────── modpack sync (GitHub) ─────────────
function updatePlay() { $('#playBtn').disabled = syncing; }

function renderSyncInfo() {
  const box = $('#syncInfo').closest('.sync-box');
  $('#syncRepo').textContent = repo;
  if (!state) { $('#syncInfo').textContent = 'Not installed yet'; box.className = 'sync-box warn'; return; }
  const when = state.installedAt ? new Date(state.installedAt).toLocaleString() : '';
  $('#syncInfo').textContent = `Installed ${state.version ? 'v' + state.version : ''} · ${when}`;
  box.className = 'sync-box ok';
}

const setupEl = $('#setup');
function showSetupError(msg) {
  $('#setupErrMsg').textContent = msg;
  $('#setupErr').hidden = false;
  setupEl.querySelector('.setup-progress').hidden = true;
}

/** Pull the latest pack from GitHub. The first run uses the full-screen overlay. */
async function syncPack({ manual = false } = {}) {
  if (syncing) return;
  syncing = true; updatePlay();
  const first = !state;
  if (first) {
    setupEl.classList.remove('out');
    $('#setupErr').hidden = true;
    setupEl.querySelector('.setup-progress').hidden = false;
  }
  try {
    const r = await call('pack:sync');
    state = r.state; renderPack();
    if (first) {
      setupEl.classList.add('out');
      toast('Modpack ready. Sign in and hit PLAY!', 'ok', 'All set');
    } else if (r.updated) toast(`Updated to ${state.version ? 'v' + state.version : 'the latest version'}.`, 'ok', 'Modpack');
    else if (manual) toast('You already have the latest version.', 'info', 'Modpack');
  } catch (e) {
    if (first) showSetupError(e.message);
    else if (manual) toast(e.message, 'err', 'Uh oh');
    else toast(e.message, 'warn', 'Couldn\'t check for updates');
  } finally {
    syncing = false; updatePlay();
  }
}
$('#setupRetry').onclick = () => syncPack();

// stop the window from navigating when files are dropped outside drop zones
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', e => e.preventDefault());

// ───────────── boot ─────────────
let repo = '';
(async () => {
  cfg = await call('config:get');
  state = await call('pack:state');
  if (state) setupEl.classList.add('out');
  repo = (await call('app:info')).repo;
  await initSettings();
  slider($('#typeSeg'), 'button');
  slider($('.subtabs'), '[data-sub]', 'line');
  $$('#typeSeg button, .subtabs [data-sub]').forEach(b => b.addEventListener('click', () => requestAnimationFrame(placeAll)));
  renderAccount();
  renderPack();
  renderStats();
  setRunning(await call('game:running'));
  placeAll();
  requestAnimationFrame(() => document.body.classList.add('ready'));
  syncPack();
})();
