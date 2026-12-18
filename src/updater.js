// Keeps the launcher itself up to date from this repo's GitHub Releases (the modpack
// has its own sync in core/modpack.js). Only the installed (Setup) build can replace
// itself; portable and dev runs report 'unsupported'.
const { app } = require('electron');
const { autoUpdater } = require('electron-updater');

const RECHECK_MS = 4 * 60 * 60 * 1000;

// dev-only: NOVA_UPDATE_CONFIG=<app-update.yml> checks and downloads from that feed, never installs
const devFeed = !app.isPackaged && process.env.NOVA_UPDATE_CONFIG;
// "manual" builds can't replace themselves and point at the download page instead.
const manual = !!process.env.PORTABLE_EXECUTABLE_DIR || (app.isPackaged && process.platform === 'darwin');
// Mac builds are unsigned, and macOS can't self-update an unsigned app.
const supported = !!devFeed || (app.isPackaged && !process.env.PORTABLE_EXECUTABLE_DIR && process.platform !== 'darwin');

let state = { status: supported ? 'idle' : 'unsupported', portable: manual, version: null, percent: 0 };
let notify = () => {};

function set(patch) {
  state = { ...state, ...patch };
  notify(state);
}

function init(onChange) {
  notify = onChange;
  if (!supported) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = !devFeed;
  if (devFeed) {
    autoUpdater.forceDevUpdateConfig = true;
    autoUpdater.updateConfigPath = devFeed;
  }
  autoUpdater.on('update-available', i => set({ status: 'downloading', version: i.version, percent: 0 }));
  autoUpdater.on('update-not-available', () => set({ status: 'current' }));
  autoUpdater.on('download-progress', p => set({ percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', i => set({ status: 'ready', version: i.version }));
  autoUpdater.on('error', e => { console.error('update', e.message); set({ status: 'error' }); });
  check();
  setInterval(check, RECHECK_MS).unref?.();
}

async function check() {
  if (!supported || ['checking', 'downloading', 'ready'].includes(state.status)) return state;
  set({ status: 'checking' });
  try {
    const r = await autoUpdater.checkForUpdates();
    r?.downloadPromise?.catch(() => {}); // already reported by the 'error' event
  } catch { set({ status: 'error' }); }
  return state;
}

/** Quit, install silently and reopen. */
function install() {
  if (state.status !== 'ready') throw new Error('No update is ready to install yet.');
  if (devFeed) throw new Error('Dev runs don\'t install updates.');
  autoUpdater.quitAndInstall(true, true);
}

module.exports = { init, check, install, get: () => state };
