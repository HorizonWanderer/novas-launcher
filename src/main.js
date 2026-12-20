const { app, BrowserWindow, ipcMain, dialog, shell, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

app.setName("Nova's Launcher");
// dev runs with their own data root get their own Electron profile, so they never collide with an installed copy
if (process.env.NOVA_ROOT) app.setPath('userData', path.join(process.env.NOVA_ROOT, '.electron'));
if (!app.requestSingleInstanceLock()) app.quit();

const paths = require('./core/paths');
paths.init(process.env.NOVA_ROOT || path.join(app.getPath('appData'), '.novas-launcher'));

const config = require('./core/config');
const auth = require('./core/auth');
const modpack = require('./core/modpack');
const mods = require('./core/mods');
const minecraft = require('./core/minecraft');
const { ensureJava } = require('./core/java');
const { PACK_REPO } = require('./core/source');
const { tag, isNetwork } = require('./core/errors');
const session = require('./core/session');
const updater = require('./updater');
const lobby = require('./core/lobby');
const skins = require('./core/skins');
const { createChat } = require('./core/chat');
const icons = require('./core/icons');

let win;
let game = null; // the running game: { pid, started }
let busy = false;

function send(ch, data) {
  if (win && !win.isDestroyed()) win.webContents.send(ch, data);
}
let lastProg = 0;
const progress = (stage, done = 0, total = 0) => {
  const now = Date.now();
  // keep IPC calm during thousands of tiny downloads; always pass stage changes and the final tick
  if (stage && done < total && now - lastProg < 80 && done > 0) return;
  lastProg = now;
  send('progress', { stage, done, total });
};
const log = line => send('log', line);

function createWindow() {
  win = new BrowserWindow({
    width: 1260, height: 800, minWidth: 1020, minHeight: 680, title: "Nova's Launcher",
    frame: false, backgroundColor: '#07140d', show: false,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  if (process.env.NOVA_SIZE) { const [w, h] = process.env.NOVA_SIZE.split('x').map(Number); win.setContentSize(w, h); }
  win.on('maximize', () => send('win:max', true));
  win.on('unmaximize', () => send('win:max', false));
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  // dev helper: NOVA_SHOT=<file.png> [NOVA_VIEW=mods] captures the window and quits
  if (process.env.NOVA_SHOT) {
    win.webContents.once('did-finish-load', () => setTimeout(async () => {
      if (process.env.NOVA_VIEW) {
        await win.webContents.executeJavaScript(`document.querySelector('[data-view="${process.env.NOVA_VIEW}"]').click()`);
        await new Promise(r => setTimeout(r, 1000));
        if (process.env.NOVA_JS) await win.webContents.executeJavaScript(process.env.NOVA_JS);
        await new Promise(r => setTimeout(r, 2500));
      }
      fs.writeFileSync(process.env.NOVA_SHOT, (await win.webContents.capturePage()).toPNG());
      app.quit();
    }, 3000));
  }
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(() => { createWindow(); updater.init(s => send('update:state', s)); chat.start(); });
app.on('before-quit', () => chat.stop());
app.on('window-all-closed', () => app.quit());

// ───────────── helpers ─────────────

function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try { return { ok: true, data: await fn(...args) }; }
    catch (e) {
      console.error(channel, e);
      // the kind rides along in the message so it survives the context bridge: "[offline] text"
      return { ok: false, error: (e.kind ? `[${e.kind}] ` : '') + (e.message || String(e)) };
    }
  });
}

async function guarded(fn) {
  if (busy) throw new Error('Already working on something — hang tight!');
  busy = true;
  try { return await fn(); } finally { busy = false; progress('', 0, 0); }
}

const packOpts = () => ({ onProgress: progress, curseforgeKey: config.get().curseforgeKey });

// ───────────── window ─────────────

ipcMain.on('win:minimize', () => win.minimize());
ipcMain.on('win:maximize', () => (win.isMaximized() ? win.unmaximize() : win.maximize()));
ipcMain.on('win:close', () => win.close());

// ───────────── app / config ─────────────

handle('app:info', () => ({ version: app.getVersion(), totalMb: config.totalMb, root: paths.root(), repo: PACK_REPO }));
handle('config:get', () => config.get());
handle('config:set', patch => config.set(patch));

// ───────────── launcher updates ─────────────

handle('update:state', () => updater.get());
handle('update:check', () => updater.check());
handle('update:install', () => {
  if (game || busy) throw new Error('Close Minecraft or wait for the current download first.');
  updater.install();
});
handle('update:page', () => shell.openExternal('https://github.com/HorizonWanderer/novas-launcher/releases/latest'));

// ───────────── account ─────────────

handle('account:get', () => auth.current());
handle('account:login', async () => {
  const account = await auth.login();
  chat.restart();
  return account;
});
handle('account:logout', () => { auth.logout(); chat.restart(); });

// ───────────── skin ─────────────

// Mojang turning the cached token down means it's stale: the next try signs in afresh.
async function withSkin(fn) {
  const account = auth.current();
  if (!account) throw tag(new Error('no account'), 'signedout', 'Sign in with Microsoft to change your skin.');
  try { return await fn(account); }
  catch (e) { if (e.kind === 'expired') auth.forgetToken(); throw e; }
}
/** Put a new skin on, or take it off: the campfire changes clothes too. */
async function changeSkin(fn) {
  return withSkin(async account => {
    const skin = await fn(account);
    if (skin.url) lobby.setSkin(account.uuid, skin.url, skin.slim);
    return { url: skin.url, slim: skin.slim };
  });
}

handle('skin:current', () => (auth.current() ? withSkin(account => skins.current(account, auth.token)) : null));
handle('skin:library', () => skins.library());
handle('skin:pick', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose a skin', filters: [{ name: 'Minecraft skin', extensions: ['png'] }], properties: ['openFile'] });
  return r.canceled ? null : skins.open(r.filePaths[0]);
});
handle('skin:open', file => skins.open(String(file)));
handle('skin:wear', skin => changeSkin(account => skins.wear(account, auth.token, skin || {})));
handle('skin:reset', () => changeSkin(account => skins.reset(account, auth.token)));
handle('skin:forget', id => skins.forget(String(id)));

// ───────────── server chat ─────────────

const chat = createChat({
  target: async () => {
    const address = lobby.serverAddress();
    return address ? lobby.resolve(address) : null;
  },
  account: () => auth.current(),
  token: () => auth.token(),
});
chat.events.on('change', change => send('chat', change));

handle('chat:get', () => chat.snapshot());
handle('chat:say', text => chat.say(text));
handle('chat:retry', () => chat.restart());
handle('chat:grave', (what, id, more) => chat.grave(what, id, more || {}));
handle('chat:bounty', (what, more) => chat.bounty(what, more || {}));
/** Says a task is done, with one of our screenshots made small enough to send. Re-saving it also leaves out whatever the file had in it besides the picture. */
handle('bounty:proof', async ({ id, note, shot }) => {
  let picture = '';
  if (shot) {
    const full = nativeImage.createFromPath(paths.instance('screenshots', path.basename(String(shot))));
    if (full.isEmpty()) throw new Error("That screenshot can't be read.");
    const { width, height } = full.getSize();
    for (const [side, quality] of [[1280, 80], [1280, 60], [960, 60], [960, 40], [640, 40]]) {
      const small = Math.max(width, height) <= side ? full : full.resize(width >= height ? { width: side } : { height: side });
      const jpeg = small.toJPEG(quality);
      if (jpeg.length <= 200000) { picture = jpeg.toString('base64'); break; } // BountyPictures.MOST_BYTES
    }
    if (!picture) throw new Error("That screenshot won't fit. Try another one.");
  }
  return chat.bounty('bountyClaim', { id, note, picture });
});
handle('items:icons', ids => {
  const version = modpack.getState()?.mc;
  return version ? icons.get(Array.isArray(ids) ? ids : [], paths.shared('versions', version, `${version}.jar`)) : {};
});

// ───────────── campfire lobby ─────────────

handle('lobby:get', () => lobby.get(auth.current()));

// ───────────── modpack ─────────────

handle('pack:state', () => modpack.getState());
// Install or update from the GitHub-hosted pack (also the first-run install).
handle('pack:sync', async () => {
  await resumed();
  // the running game has its mod jars locked, so updates wait until it closes
  if (game) return { state: modpack.getState(), updated: false, running: true };
  return guarded(() => modpack.sync(packOpts()));
});
handle('pack:repair', () => guarded(async () => {
  await resumed();
  if (game) throw new Error('Close Minecraft before repairing the modpack.');
  const st = await modpack.repair(packOpts());
  fs.rmSync(paths.packDir('client-synced.json'), { force: true });
  return st;
}));

// ───────────── mods ─────────────

handle('mods:client', () => mods.listClientMods());
handle('mods:pack', async () => {
  const info = await mods.packProjects().catch(() => ({}));
  return mods.listPackMods().map(m => ({ ...m, info: info['mods/' + m.file] || null }));
});
handle('mods:pickFiles', async type => {
  const ext = type === 'mod' ? ['jar'] : ['zip'];
  const r = await dialog.showOpenDialog(win, { filters: [{ name: type, extensions: ext }], properties: ['openFile', 'multiSelections'] });
  return r.canceled ? [] : r.filePaths;
});
handle('mods:addLocal', (type, files) => (type === 'mod' ? mods.addLocal(files) : mods.addLocalToFolder(type, files)));
handle('mods:toggle', (file, enabled) => mods.setEnabled(file, enabled));
handle('mods:remove', (type, file) => (type === 'mod' ? mods.removeClientMod(file) : mods.removeFromFolder(type, file)));
handle('mods:search', q => mods.search(q));
handle('mods:install', (id, type) => mods.installFromModrinth(id, type));
handle('mods:folder', type => mods.listFolder(type));

// ───────────── files ─────────────

const FOLDERS = { instance: [], mods: ['mods'], screenshots: ['screenshots'], crash: ['crash-reports'], logs: ['logs'], config: ['config'], resourcepacks: ['resourcepacks'], shaderpacks: ['shaderpacks'], clientmods: null, root: null };
handle('shell:open', key => {
  let p;
  if (key === 'clientmods') p = paths.clientMods();
  else if (key === 'root') p = paths.root();
  else p = paths.instance(...(FOLDERS[key] || []));
  fs.mkdirSync(p, { recursive: true });
  return shell.openPath(p);
});
handle('shell:openFile', p => shell.openPath(p));
handle('shell:external', url => /^https:\/\//.test(url) && shell.openExternal(url));

handle('screenshots:list', () => {
  const dir = paths.instance('screenshots');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => /\.(png|jpe?g)$/i.test(f)).map(f => {
    const p = path.join(dir, f);
    return { name: f, path: p, url: pathToFileURL(p).href, time: fs.statSync(p).mtimeMs };
  }).sort((a, b) => b.time - a.time);
});
handle('screenshots:delete', name => fs.rmSync(paths.instance('screenshots', path.basename(name)), { force: true }));

// ───────────── play ─────────────

/** Track a running game: stream its log, and record playtime and crashes when it exits. */
function watch(pid, started, { child, reattached = false } = {}) {
  const stopTail = session.follow({ onOut: minecraft.log4jParser(log), onErr: log, fromEnd: reattached });
  let poll = null;
  const finish = code => {
    if (game?.pid !== pid) return;
    clearInterval(poll);
    stopTail();
    game = null;
    addPlaytime(started, Date.now());
    let crash = null;
    if (code !== 0) {
      const dir = paths.instance('crash-reports');
      if (fs.existsSync(dir)) {
        const recent = fs.readdirSync(dir).map(f => path.join(dir, f)).filter(f => fs.statSync(f).mtimeMs > started);
        crash = recent[0] || null;
      }
    }
    log(code === null ? '[Launcher] Game closed' : `[Launcher] Game exited with code ${code}`);
    // a reattached game has no exit code, so only a new crash report marks it as a crash
    send('game:state', { running: false, code: code === null ? (crash ? 1 : 0) : code, crash });
    if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.focus(); }
  };
  game = { pid, started };
  if (child) child.on('exit', code => finish(code ?? 1));
  else poll = setInterval(() => { if (!session.alive(pid)) finish(null); }, 2000);
}

function addPlaytime(started, ended) {
  const s = config.get().stats;
  config.set({ session: null, stats: { ...s, totalSeconds: s.totalSeconds + Math.max(0, Math.round((ended - started) / 1000)) } });
}

/** Pick up a game that was still running when the launcher was last closed. */
let resumePromise = null;
const resumed = () => (resumePromise ||= (async () => {
  const saved = config.get().session;
  if (!saved) return;
  if (await session.isRunning(saved.pid)) watch(saved.pid, saved.started, { reattached: true });
  else addPlaytime(saved.started, session.lastActivity());
})());

handle('game:running', async () => { await resumed(); return !!game; });
handle('game:kill', () => { if (game) process.kill(game.pid); });

handle('game:play', () => guarded(async () => {
  await resumed();
  if (game) throw new Error('The game is already running.');
  const settings = config.get();
  let state = modpack.getState();

  try {
    const r = await modpack.sync(packOpts());
    state = r.state;
    if (r.updated) log(`[Launcher] Modpack updated to ${state.version}`);
  } catch (e) {
    if (!state) throw e;
    log(`[Launcher] Couldn't check for modpack updates (${e.message}). Playing the installed version.`);
    send('pack:offline', e.kind === 'offline');
  }

  // Wrap file/network stages so failures say what happened; full detail goes to the Console.
  const download = async fn => {
    try { return await fn(); } catch (e) {
      log(`[Launcher] ${e.stack || e.message}`);
      if (e.kind) throw e;
      throw isNetwork(e)
        ? tag(e, 'offline', "You're offline. Minecraft's files can't be downloaded right now. Connect to the internet and try again.")
        : tag(e, 'download', `Download failed: ${e.message}`);
    }
  };

  progress('Signing in', 0, 1);
  const account = await auth.launchToken();

  progress('Preparing Minecraft ' + state.mc, 0, 1);
  const vanilla = await download(() => minecraft.ensureVanillaJson(state.mc));
  const javaMajor = vanilla.javaVersion?.majorVersion || 8;
  const javaw = settings.javaPath || (await download(() => ensureJava(javaMajor, s => progress(s, 0, 1))));

  progress(`Installing ${state.loader}`, 0, 1);
  const launchId = await download(() => minecraft.installLoader(state, javaw, progress, log));
  const prepared = await download(() => minecraft.prepareVersion(launchId, progress));

  progress('Syncing client mods', 0, 1);
  const sync = mods.sync();
  if (sync.skipped.length) log(`[Launcher] Skipped client mods already in the pack: ${sync.skipped.join(', ')}`);
  log(`[Launcher] ${sync.copied.length} client mod(s) added`);

  progress('Launching!', 1, 1);
  const started = Date.now();
  const output = session.openOutput();
  let child;
  try { child = minecraft.launch(prepared, { javaw, account, settings, onLog: log, stdio: output.stdio }); }
  finally { output.close(); }
  await new Promise((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', e => reject(new Error(`Failed to start Java: ${e.message}`)));
  });

  const stats = { ...settings.stats, sessions: settings.stats.sessions + 1, lastPlayed: new Date().toISOString() };
  if (!stats.firstPlayed) stats.firstPlayed = stats.lastPlayed;
  config.set({ stats, session: { pid: child.pid, started } });
  watch(child.pid, started, { child });
  send('game:state', { running: true });
  // a first run has no server list until the pack or the game writes one
  if (chat.snapshot().status === 'noserver') chat.restart();

  setTimeout(() => {
    if (!game) return;
    if (settings.afterLaunch === 'minimize') win.minimize();
    if (settings.afterLaunch === 'close') app.quit();
  }, 4000);
  return true;
}));
