const $ = (s, within = document) => within.querySelector(s);
const $$ = (s, within = document) => [...within.querySelectorAll(s)];
const api = window.nova;
// Main-process errors arrive as "[kind] message" (kinds: offline, unpublished, signedout, expired, download).
const call = async (...a) => {
  try { return await api.call(...a); }
  catch (e) {
    const m = /^\[(\w+)\] ([\s\S]*)$/.exec(e.message || '');
    const err = new Error(m ? m[2] : e.message);
    if (m) err.kind = m[1];
    throw err;
  }
};
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PALETTE = ['#a9c46a', '#e2b65f', '#86c4a4', '#d4768d', '#78b2be', '#a597c9', '#dd8b62', '#7fa36a'];
const colorFor = s => PALETTE[[...String(s)].reduce((a, c) => a + c.charCodeAt(0), 0) % PALETTE.length];
const fmtNum = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n);
const safeUrl = u => (typeof u === 'string' && /^https:\/\//.test(u) ? u : '');
const iconHtml = (icon, title) => safeUrl(icon)
  ? `<img class="ico" src="${esc(safeUrl(icon))}" alt="" width="40" height="40" decoding="async" loading="lazy" />`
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
  const ico = { ok: 'check', err: 'error', warn: 'alert', info: 'info' }[kind] || 'info';
  el.setAttribute('role', kind === 'err' ? 'alert' : 'status');
  el.innerHTML = `<svg class="i"><use href="#i-${ico}"/></svg><div>${title ? `<b>${esc(title)}</b><br>` : ''}${esc(msg)}</div>`;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, kind === 'err' ? 9000 : 4500);
}
async function attempt(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(okMsg); return r; }
  catch (e) { toast(e.message, 'err', 'Something went wrong'); throw e; }
}

// ───────────── window ─────────────
$('#wMin').onclick = api.win.minimize;
$('#wMax').onclick = api.win.maximize;
$('#wClose').onclick = api.win.close;
api.on('win:max', m => {
  $('#wMaxIcon').hidden = m; $('#wRestIcon').hidden = !m;
  $('#wMax').title = $('#wMax').ariaLabel = m ? 'Restore' : 'Maximize';
});

// ───────────── tooltip (hover + keyboard focus) for truncated text ─────────────
const tipEl = document.createElement('div');
tipEl.className = 'tip'; tipEl.setAttribute('role', 'tooltip');
document.body.appendChild(tipEl);
let tipTimer;
function showTip(host, delay) {
  clearTimeout(tipTimer);
  tipTimer = setTimeout(() => {
    tipEl.textContent = host.dataset.tip;
    const r = (host.querySelector('.meta') || host).getBoundingClientRect();
    tipEl.classList.add('show');
    const w = tipEl.offsetWidth, h = tipEl.offsetHeight;
    tipEl.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
    tipEl.style.top = (r.bottom + 6 + h > innerHeight ? r.top - h - 6 : r.bottom + 6) + 'px';
  }, delay);
}
const hideTip = () => { clearTimeout(tipTimer); tipEl.classList.remove('show'); };
document.addEventListener('mouseover', e => { const h = e.target.closest?.('[data-tip]'); if (h) showTip(h, 450); else hideTip(); });
document.addEventListener('focusin', e => { const h = e.target.closest?.('[data-tip]'); if (h) showTip(h, 0); else hideTip(); });
document.addEventListener('focusout', hideTip);
document.addEventListener('scroll', hideTip, true);

/** Keep the start and the extension of a long filename visible; the middle gives way. */
function fileHtml(name) {
  const n = String(name ?? '');
  if (n.length <= 22) return esc(n);
  const tail = n.slice(-14);
  return `<span class="fn"><span class="fn-a">${esc(n.slice(0, -14))}</span><span class="fn-b">${esc(tail)}</span></span>`;
}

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

/** Smoothly count a number up/down. */
function tween(el, to, fmt = v => Math.round(v)) {
  const from = el._v ?? 0;
  el._v = to;
  cancelAnimationFrame(el._raf);
  if (from === to || reducedMotion) { el.textContent = fmt(to); return; }
  const t0 = performance.now(), dur = 800;
  const step = now => {
    const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 4);
    el.textContent = fmt(from + (to - from) * e);
    if (k < 1) el._raf = requestAnimationFrame(step);
  };
  el._raf = requestAnimationFrame(step);
}

// ───────────── navigation ─────────────
// Some sidebar buttons hold a group of pages. The group's tabs (.seg.group) sit in the head of
// whichever of its pages is open.
const lastIn = {}; // group -> the page it opens on
$$('.seg.group').forEach(seg => {
  lastIn[seg.dataset.group] = $('button', seg).dataset.view;
  $$('button', seg).forEach(b => b.onclick = () => { show(b.dataset.view); eggTap(b.dataset.view); });
});

function show(view) {
  if ($('#view-' + view).classList.contains('active')) return;
  const tab = $(`.seg.group [data-view="${view}"]`), seg = tab?.parentElement, group = seg?.dataset.group;
  const nav = $(group ? `.nav[data-group="${group}"]` : `.nav[data-view="${view}"]`);
  const mark = (b, on) => { b.classList.toggle('active', on); on ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'); };
  $$('.nav').forEach(n => mark(n, n === nav));
  $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
  if (seg) {
    lastIn[group] = view;
    $$('button', seg).forEach(b => mark(b, b === tab));
    const focused = seg.contains(document.activeElement);
    $('#view-' + view + ' .view-head').prepend(seg);
    if (focused) tab.focus(); // moving it drops the focus
  }
  placeAll();
  $('#crumb').textContent = $('span', nav).textContent + (tab && $('span', tab).textContent !== $('span', nav).textContent ? ' › ' + $('span', tab).textContent : '');
  if (view === 'mods') refreshMods();
  if (view === 'shots') refreshShots();
  if (view === 'console') scrollConsole(true);
  dispatchEvent(new CustomEvent('view', { detail: view }));
}
$$('.nav').forEach(n => n.onclick = () => {
  if (n.dataset.group) show(lastIn[n.dataset.group]);
  else { show(n.dataset.view); eggTap(n.dataset.view); }
});

/** The dot on a page's tab, and on the sidebar button that tab is behind. */
function badge(id, on) {
  const dot = $(id), seg = dot.closest('.seg');
  dot.hidden = !on;
  $(`.nav[data-group="${seg.dataset.group}"] .nav-dot`).hidden = !$('.nav-dot:not([hidden])', seg);
}

// the folder list on Home closes like a menu
document.addEventListener('click', e => { if (!e.target.closest('#folders summary')) $('#folders').open = false; });
document.addEventListener('keydown', e => { if (e.key === 'Escape') $('#folders').open = false; });

// Easter egg: Home, Home, Home, Console within 5 seconds plays a video.
const EGG = 'home,home,home,console';
let eggTaps = [];
function eggTap(view) {
  const now = performance.now();
  eggTaps = [...eggTaps, { view, now }].slice(-4);
  if (eggTaps.map(t => t.view).join() !== EGG || now - eggTaps[0].now > 5000) return;
  eggTaps = [];
  $('#egg').hidden = false;
  const v = $('#eggVideo');
  v.currentTime = 0;
  v.play().catch(closeEgg);
  updateMusic();
  $('#eggClose').focus();
}
function closeEgg() { $('#eggVideo').pause(); $('#egg').hidden = true; updateMusic(); }
$('#eggVideo').onended = closeEgg;
$('#eggClose').onclick = closeEgg;
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeEgg(); });
document.addEventListener('click', e => {
  const b = e.target.closest('[data-open]');
  if (b) call('shell:open', b.dataset.open);
});

// ───────────── launch status ─────────────
// One place decides what the launch bar says, in plain words, from the facts below.
let account = null;      // signed-in profile or null
let online = navigator.onLine;
let prog = { stage: '', done: 0, total: 0 };
let lastError = null;    // { kind, text } from the last failed action
let syncError = null;    // { kind, text } when the pack couldn't be fetched
let statusRaf = 0;

function setProgress(p) { prog = p; scheduleStatus(); }
api.on('progress', setProgress);
api.on('pack:offline', o => { online = !o; scheduleStatus(); });
addEventListener('online', () => { online = true; scheduleStatus(); });
addEventListener('offline', () => { online = false; scheduleStatus(); });
const scheduleStatus = () => { if (!statusRaf) statusRaf = requestAnimationFrame(() => { statusRaf = 0; renderLaunch(); }); };

function loaderLabel(l) { return { fabric: 'Fabric', forge: 'Forge', neoforge: 'NeoForge', quilt: 'Quilt', vanilla: 'Vanilla' }[l] || l; }

function renderLaunch() {
  const el = $('#status'), bar = $('#progBar'), num = $('#progNum');
  const act = $('#statusAct'), logBtn = $('#statusLog');
  let level = 'info', ico = 'info', text, action = null, showLog = false;
  const pct = prog.total > 1 ? Math.round((prog.done / prog.total) * 100) : null;

  if (lastError) {
    level = 'err'; ico = lastError.kind === 'offline' ? 'wifi-off' : 'error'; text = lastError.text;
    action = lastError.action; showLog = lastError.kind !== 'signedout' && lastError.kind !== 'expired';
  } else if (prog.stage) {
    level = 'busy'; text = prog.stage + '…';
  } else if (running) {
    level = 'ok'; ico = 'check'; text = 'Minecraft is running.';
  } else if (!state) {
    if (syncError) {
      level = syncError.kind === 'unpublished' ? 'warn' : 'err'; ico = syncError.kind === 'offline' ? 'wifi-off' : 'alert';
      text = syncError.text; action = { label: 'Try again', fn: () => syncPack({ manual: true }) };
    } else { level = 'busy'; text = 'Fetching the modpack from GitHub…'; }
  } else if (!account) {
    level = 'warn'; ico = 'user'; text = 'Signed out. Sign in with Microsoft to play.'; action = { label: 'Sign in', fn: doLogin };
  } else if (!online) {
    level = 'warn'; ico = 'wifi-off'; text = "Offline. The modpack can't update, but you can still play.";
  } else {
    level = 'ok'; ico = 'check'; text = 'Ready to play.';
  }

  el.className = 'status ' + level;
  $('#statusIco').firstElementChild.setAttribute('href', '#i-' + ico);
  $('#progStage').textContent = text; $('#progStage').title = text;
  num.textContent = level === 'busy' && pct !== null ? `${prog.done} / ${prog.total} · ${pct}%` : '';
  act.hidden = !action; if (action) { act.textContent = action.label; act.onclick = action.fn; }
  logBtn.hidden = !showLog;
  if (level === 'busy' && prog.stage && pct !== null) { bar.classList.remove('indet'); bar.style.width = pct + '%'; }
  else if (level === 'busy') { bar.classList.add('indet'); bar.style.width = ''; }
  else { bar.classList.remove('indet'); bar.style.width = '0%'; }

  // launch summary: what exactly will start
  $('#liName').textContent = state?.name || 'Cheese Man One Year';
  $('#liMeta').textContent = state
    ? `Minecraft ${state.mc} · ${loaderLabel(state.loader)}${state.version ? ' · v' + state.version : ''}`
    : 'Waiting for the modpack';

  // play button: label always matches what a click will do
  const b = $('#playBtn'), label = b.querySelector('.play-label');
  const l = running ? 'RUNNING' : busy ? 'LAUNCHING' : syncing ? 'UPDATING' : !state ? 'INSTALL' : 'PLAY';
  label.textContent = l;
  b.classList.toggle('running', running);
  b.classList.toggle('busy', busy);
  b.disabled = !running && (syncing || !state);
  b.title = b.disabled && !busy ? (syncing ? 'Updating the modpack…' : 'The modpack needs to finish installing first.') : '';
}
$('#statusLog').onclick = () => show('console');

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
async function doLogin() {
  lastError = null; renderLaunch();
  try { await attempt(() => call('account:login'), 'Signed in.'); } finally { await renderAccount(); }
}
async function renderAccount() {
  const acc = await call('account:get');
  account = acc; scheduleStatus();
  window.campfire?.refresh();
  const el = $('#accountCard');
  if (!acc) {
    window.skinPage?.accountChanged(null);
    el.innerHTML = `
      <div class="face blank"><svg class="i"><use href="#i-user"/></svg></div>
      <div class="acc-name">Signed out</div>
      <div class="acc-sub">Sign in with the Microsoft account that owns Minecraft.</div>
      <button class="btn" id="loginBtn">Sign in with Microsoft</button>`;
    $('#loginBtn').onclick = () => doLogin().catch(() => {});
    return;
  }
  el.innerHTML = `
    <button class="face" id="faceBtn" title="Change skin" aria-label="Change skin"></button>
    <div class="acc-name">${esc(acc.name)}</div>
    <div class="acc-badge">Microsoft account</div>
    <div class="grow"></div>
    <button class="btn ghost" id="skinBtn">Change skin</button>
    <button class="link" id="logoutBtn">Sign out</button>`;
  $('#faceBtn').onclick = $('#skinBtn').onclick = () => show('skin');
  window.skinPage?.accountChanged(acc);
  $('#logoutBtn').onclick = async () => { await call('account:logout'); lastError = null; renderAccount(); };
}

// ───────────── home ─────────────
function renderPack() {
  if (!state) {
    $('#packChips').innerHTML = `<span class="chip" style="--c:var(--${syncError ? 'berry' : 'gold'})">${esc(syncError ? 'Modpack not installed' : 'Fetching the modpack…')}</span>`;
    renderSyncInfo(); scheduleStatus();
    return;
  }
  const loaderName = { fabric: 'Fabric', forge: 'Forge', neoforge: 'NeoForge', quilt: 'Quilt', vanilla: 'Vanilla' }[state.loader] || state.loader;
  const modCount = state.files.filter(f => /^mods\/.+\.jar$/i.test(f)).length;
  const name = (state.name || 'Cheese Man One Year').trim();
  const m = name.match(/^(.*?)\s*[:\-–]?\s*(one year)$/i);
  $('#heroTitle1').textContent = m ? m[1] : name;
  $('#heroTitle2').textContent = m ? m[2] : 'Modpack';
  $('#packTag').textContent = 'Modpack · ' + (state.version ? 'v' + state.version : 'installed');
  $('#packChips').innerHTML = [
    ['Minecraft ' + state.mc, 'var(--lime)'],
    [loaderName + (state.loaderVersion ? ' ' + state.loaderVersion : ''), 'var(--sky)'],
    [modCount + ' pack mods', 'var(--gold)'],
    ['Updates from GitHub', 'var(--muted)'],
  ].map(([t, c]) => `<span class="chip" style="--c:${c}">${esc(t)}</span>`).join('');
  renderSyncInfo(); scheduleStatus();
}

// Calendar days since the first Play: it becomes "Day 2" at midnight, not 24 hours later.
function renderDay() {
  const now = new Date();
  const first = cfg.stats.firstPlayed ? new Date(cfg.stats.firstPlayed) : now;
  const dayStamp = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); // UTC math, so DST can't skew it
  const day = Math.min(365, Math.max(1, (dayStamp(now) - dayStamp(first)) / 86400000 + 1));
  tween($('#statDay'), day, v => day >= 365 ? 'One year' : 'Day ' + Math.round(v));
  tween($('#statDayLeft'), 365 - day);
  $('#dayRing').style.strokeDashoffset = String(113.1 * (1 - day / 365));
}
setInterval(() => { if (cfg.stats) renderDay(); }, 60000); // the launcher may stay open past midnight
addEventListener('focus', () => { if (cfg.stats) renderDay(); });

async function renderStats() {
  const s = cfg.stats;
  renderDay();
  tween($('#statTime'), s.totalSeconds, v => { const hh = Math.floor(v / 3600), mm = Math.floor((v % 3600) / 60); return hh ? `${hh}h ${mm}m` : `${mm}m`; });
  tween($('#statSessions'), s.sessions);
  try {
    const cm = await call('mods:client');
    tween($('#statMods'), cm.filter(x => x.enabled).length);
  } catch { /* ignore */ }
}

function setRunning(r) {
  running = r;
  updateMusic();
  window.forestFx.setPaused(r);
  $('#killBtn').hidden = !r;
  prog = { stage: '', done: 0, total: 0 };
  renderLaunch();
}

function explain(e) {
  const k = e.kind || 'other';
  const text = {
    signedout: 'You are signed out. Sign in with Microsoft to play.',
    expired: 'Your Microsoft session expired. Sign in again to keep playing.',
  }[k] || e.message;
  const action = k === 'signedout' || k === 'expired' ? { label: k === 'expired' ? 'Sign in again' : 'Sign in', fn: doLogin }
    : k === 'offline' || k === 'download' ? { label: 'Try again', fn: () => $('#playBtn').click() } : null;
  return { kind: k, text, action };
}

$('#playBtn').onclick = async () => {
  if (running) { show('console'); return; }
  if (busy || syncing || !state) return;
  if (!account) { try { await doLogin(); } catch { return; } if (!account) return; }
  busy = true; lastError = null; renderLaunch();
  try {
    await call('game:play');
    setRunning(true);
  } catch (e) {
    lastError = explain(e);
    toast(lastError.text, 'err', e.kind === 'offline' ? 'Offline' : e.kind === 'download' ? 'Download failed' : 'Couldn\'t launch');
  } finally {
    busy = false;
    state = await call('pack:state'); renderPack();
    renderLaunch();
  }
};

api.on('game:state', async s => {
  setRunning(s.running);
  if (!s.running) {
    cfg = await call('config:get'); renderStats();
    if (s.code && s.code !== 0) lastError = { kind: 'crash', text: `Minecraft closed unexpectedly (exit code ${s.code}). Check the log for details.`, action: null };
    if (s.code && s.code !== 0) {
      toast(s.crash ? 'A crash report was saved. Check the Console tab or the crash reports folder.' : 'The game closed with an error. Check the Console tab.', 'err', 'Minecraft crashed');
      if (s.crash) call('shell:openFile', s.crash);
    }
  }
});

// ───────────── mods page ─────────────
let modType = 'mod', modSub = 'installed', searchOffset = 0, searchTimer, browseType = null;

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
  if (modSub === 'browse' && browseType !== modType) doSearch(true);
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
      list.innerHTML = `<div class="empty"><svg class="i xl"><use href="#i-puzzle"/></svg> No client mods yet.<br>Browse Modrinth or drag <b>.jar</b> files here.</div>`;
    } else {
      list.innerHTML = items.map(m => `
        <div class="item ${m.enabled ? '' : 'off'}" data-file="${esc(m.file)}" data-tip="${esc(m.file)}">
          ${iconHtml(m.icon, m.title)}
          <div class="meta"><div class="t">${esc(m.title)}</div><div class="s">${fileHtml(m.file)}</div></div>
          ${m.dependency ? '<span class="tag dep">DEPENDENCY</span>' : ''}
          <span class="tag ${m.source === 'modrinth' ? 'modrinth' : 'local'}">${m.source === 'modrinth' ? 'MODRINTH' : 'LOCAL'}</span>
          <label class="toggle" style="margin:0"><input type="checkbox" ${m.enabled ? 'checked' : ''} /><span></span></label>
          <button class="icon-btn" title="Remove" aria-label="Remove">${TRASH}</button>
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
    list.innerHTML = items.length ? items.map(m => `
      <div class="item" data-file="${esc(m.file)}" data-tip="${esc(m.file)}">
        ${iconHtml(m.icon, m.title)}
        <div class="meta"><div class="t">${esc(m.title)}</div><div class="s">${fileHtml(m.file)}</div></div>
        ${m.fromPack ? '<span class="tag pack">FROM PACK</span>' : ''}
        <button class="icon-btn" title="Remove" aria-label="Remove">${TRASH}</button>
      </div>`).join('')
      : `<div class="empty"><svg class="i xl"><use href="#i-${modType === 'shader' ? 'spark' : 'palette'}"/></svg>No ${label} yet. Browse Modrinth or drop <b>.zip</b> files here.</div>`;
    list.querySelectorAll('.item').forEach(row => {
      row.querySelector('.icon-btn').onclick = async () => { await call('mods:remove', modType, row.dataset.file); refreshMods(); };
    });
  }
}

async function loadPackMods() {
  const items = await call('mods:pack');
  $('#packModsCount').textContent = items.length;
  $('#packModsList').innerHTML = items.map(m => `
    <div class="item" data-tip="${esc(m.file)}">
      ${iconHtml(m.info?.icon, m.info?.title || m.title)}
      <div class="meta"><div class="t">${esc(m.info?.title || m.title)}</div><div class="s">${fileHtml(m.file)}</div></div>
      <span class="tag pack">PACK</span>
    </div>`).join('');
}

async function doSearch(reset) {
  browseType = modType;
  if (reset) { searchOffset = 0; $('#browseGrid').innerHTML = ''; }
  const grid = $('#browseGrid');
  if (reset) grid.innerHTML = '<div class="skel"></div>'.repeat(6);
  try {
    const res = await call('mods:search', { query: $('#searchInput').value, type: modType, offset: searchOffset, sort: $('#sortSel').value });
    if (reset) grid.innerHTML = '';
    if (!res.hits.length && reset) grid.innerHTML = '<div class="empty" style="grid-column:1/-1"><svg class="i xl"><use href="#i-search"/></svg> Nothing found for this version.</div>';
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
    grid.innerHTML = `<div class="empty" style="grid-column:1/-1"><svg class="i xl"><use href="#i-wifi-off"/></svg> ${esc(e.message)}</div>`;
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
  if (!shots.length) { g.innerHTML = '<div class="empty"><svg class="i xl"><use href="#i-camera"/></svg> No screenshots yet. Press <b>F2</b> in-game.</div>'; return; }
  g.innerHTML = shots.map((s, i) => `<button class="shot" data-i="${i}" aria-label="Open screenshot from ${esc(new Date(s.time).toLocaleString())}"><img src="${esc(s.url)}" loading="lazy" alt=""/><span>${esc(new Date(s.time).toLocaleString())}</span></button>`).join('');
  g.querySelectorAll('.shot').forEach(el => el.onclick = () => {
    currentShot = shots[+el.dataset.i];
    lightOpener = el;
    $('#lightImg').src = currentShot.url;
    $('#lightbox').classList.add('open');
    $('#lbClose').focus();
  });
}
let lightOpener = null;
const closeLight = () => {
  if (!$('#lightbox').classList.contains('open')) return;
  $('#lightbox').classList.remove('open');
  if (lightOpener?.isConnected) lightOpener.focus();
};
$('#lbClose').onclick = closeLight;
$('#lightbox').onclick = e => { if (e.target.id === 'lightbox') closeLight(); };
$('#lbOpen').onclick = () => call('shell:openFile', currentShot.path);
$('#lbDelete').onclick = async () => { await call('screenshots:delete', currentShot.name); closeLight(); refreshShots(); };
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeLight(); });

// ───────────── music ─────────────
const TRACKS = ['music/resonance.mp3', 'music/luminescence.mp3'];
const bgm = $('#bgm');
let track = 0, fadeTimer = 0;
function loadTrack(i) { track = i % TRACKS.length; bgm.src = TRACKS[track]; }
bgm.onended = () => { loadTrack(track + 1); updateMusic(); };

/** Music plays only while it is switched on and nothing else wants the speakers. */
function updateMusic() {
  if (cfg.music === undefined) return; // settings not loaded yet
  const on = cfg.music;
  $('#musicBtn').setAttribute('aria-pressed', String(on));
  $('#musicBtn').title = on ? 'Turn background music off' : 'Turn background music on';
  $('#musicIco').setAttribute('href', on ? '#i-sound' : '#i-mute');
  $('#musicLabel').textContent = on ? 'Music on' : 'Music off';
  $('#musicOn').checked = on;

  const play = on && !running && $('#egg').hidden;
  const target = play ? cfg.musicVolume / 100 : 0;
  clearInterval(fadeTimer);
  if (play && bgm.paused) {
    if (!bgm.src) loadTrack(0);
    bgm.volume = 0;
    bgm.play().catch(() => {});
  }
  const settle = () => { bgm.volume = target; clearInterval(fadeTimer); if (!play) bgm.pause(); };
  // timers crawl in a hidden window, so skip the fade there; switching off is instant too
  if (document.hidden || !on) return settle();
  const step = (target - bgm.volume) / 12;
  let left = 12;
  fadeTimer = setInterval(() => {
    if (--left <= 0) return settle();
    bgm.volume = Math.min(1, Math.max(0, bgm.volume + step));
  }, 50);
}

async function setMusic(on) {
  await saveCfg({ music: on });
  updateMusic();
}

function initMusic() {
  const vol = $('#musicVol');
  vol.value = cfg.musicVolume;
  const paint = () => {
    $('#musicVolVal').textContent = vol.value + '%';
    vol.style.setProperty('--p', ((vol.value - vol.min) / (vol.max - vol.min)) * 100 + '%');
  };
  paint();
  vol.oninput = () => { paint(); cfg.musicVolume = +vol.value; updateMusic(); };
  vol.onchange = () => saveCfg({ musicVolume: +vol.value });
  $('#musicOn').onchange = e => setMusic(e.target.checked);
  $('#musicBtn').onclick = () => setMusic(!cfg.music);
  updateMusic();
}

// ───────────── settings ─────────────
async function saveCfg(patch) { cfg = await call('config:set', patch); }

function applyScene(scene) {
  document.body.dataset.scene = scene;
  $$('#scenes button').forEach(b => {
    b.classList.toggle('active', b.dataset.scene === scene);
    b.setAttribute('aria-pressed', String(b.dataset.scene === scene));
  });
  window.forestFx.setScene(scene);
}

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

  applyAccent(cfg.accent);
  $$('#swatches button').forEach(b => b.onclick = () => { applyAccent(b.dataset.accent); saveCfg({ accent: b.dataset.accent }); });
  bind('graphics', 'graphics');
  $('#graphics').addEventListener('change', e => window.forestFx.setGraphics(e.target.value));
  window.forestFx.state.graphics = cfg.graphics;
  applyScene(cfg.scene);
  $$('#scenes button').forEach(b => b.onclick = () => { applyScene(b.dataset.scene); saveCfg({ scene: b.dataset.scene }); });
  window.forestFx.setEnabled(cfg.effects);
  bind('effects', 'effects', 'checked');
  $('#effects').addEventListener('change', e => window.forestFx.setEnabled(e.target.checked));
  initMusic();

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

// ───────────── launcher updates ─────────────
let appVersion = '';
let update = null;

function renderUpdate(next) {
  const wasReady = update?.status === 'ready';
  update = next;
  const { status, version, percent, portable } = update;
  const text = {
    idle: 'Updates are checked automatically.',
    checking: 'Checking for a new version…',
    current: 'You have the latest version.',
    downloading: `Downloading v${version}… ${percent}%`,
    ready: `v${version} is downloaded. Restart to install it, or it installs when you close the launcher.`,
    error: "Couldn't check for a new version. Try again later.",
    unsupported: portable ? "The portable version doesn't update itself. Get new versions from GitHub." : 'Development build: updates are off.',
  }[status];
  $('#updateInfo').textContent = `Version ${appVersion}. ${text}`;
  const btn = $('#updateBtn');
  btn.textContent = status === 'ready' ? 'Restart to update' : portable ? 'Open download page' : 'Check for update';
  btn.disabled = status === 'checking' || status === 'downloading' || (status === 'unsupported' && !portable);
  $('#updatePill').hidden = status !== 'ready';
  if (status === 'ready' && !wasReady) toast('Restart the launcher to install it.', 'info', `Launcher v${version} is ready`);
}

const installUpdate = () => attempt(() => call('update:install')).catch(() => {});

async function initUpdates() {
  appVersion = (await call('app:info')).version;
  api.on('update:state', renderUpdate);
  renderUpdate(await call('update:state'));
  $('#updatePill').onclick = installUpdate;
  $('#updateBtn').onclick = () => {
    if (update.status === 'ready') installUpdate();
    else call(update.portable ? 'update:page' : 'update:check');
  };
}

// ───────────── modpack sync (GitHub) ─────────────
const updatePlay = () => renderLaunch();

function renderSyncInfo() {
  const box = $('#syncInfo').closest('.sync-box');
  $('#syncRepo').textContent = repo;
  if (!state) { $('#syncInfo').textContent = 'Not installed yet'; box.className = 'sync-box warn'; return; }
  const when = state.installedAt ? new Date(state.installedAt).toLocaleString() : '';
  $('#syncInfo').textContent = `Installed ${state.version ? 'v' + state.version : ''} · ${when}`;
  box.className = 'sync-box ok';
}

/** Pull the latest pack from GitHub in the background. Never blocks the UI. */
async function syncPack({ manual = false } = {}) {
  if (syncing) return;
  syncing = true; syncError = null; updatePlay();
  const first = !state;
  try {
    const r = await call('pack:sync');
    state = r.state; online = true; renderPack();
    if (r.running) { if (manual) toast('Close Minecraft first, then check again.', 'info', 'Modpack'); }
    else if (first) toast('The modpack is installed and ready.', 'ok', 'All set');
    else if (r.updated) toast(`Updated to ${state.version ? 'v' + state.version : 'the latest version'}.`, 'ok', 'Modpack');
    else if (manual) toast('You already have the latest version.', 'info', 'Modpack');
  } catch (e) {
    if (e.kind === 'offline') online = false;
    if (!state) { syncError = { kind: e.kind || 'other', text: e.message }; renderPack(); }
    else if (manual) toast(e.message, 'err', e.kind === 'offline' ? 'Offline' : 'Update failed');
  } finally {
    syncing = false; updatePlay();
  }
}

// stop the window from navigating when files are dropped outside drop zones
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', e => e.preventDefault());

// ───────────── boot ─────────────
let repo = '';
(async () => {
  cfg = await call('config:get');
  state = await call('pack:state');
  repo = (await call('app:info')).repo;
  await initSettings();
  await initUpdates();
  slider($('#typeSeg'), 'button');
  $$('.seg.group').forEach(seg => slider(seg, 'button'));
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

// keep Tab inside the screenshot viewer while it is open
document.addEventListener('keydown', e => {
  if (e.key !== 'Tab' || !$('#lightbox').classList.contains('open')) return;
  const f = [...$('#lightbox').querySelectorAll('button')];
  const i = f.indexOf(document.activeElement);
  e.preventDefault();
  f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus();
});
