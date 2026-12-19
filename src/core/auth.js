const fs = require('fs');
const path = require('path');
const { safeStorage } = require('electron');
const { Auth, lexicon } = require('msmc');
const paths = require('./paths');
const { tag, isNetwork } = require('./errors');

const accountFile = () => path.join(paths.root(), 'account.dat');

function save(data) {
  const json = JSON.stringify(data);
  const buf = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(json) : Buffer.from(json);
  fs.writeFileSync(accountFile(), buf);
}

function load() {
  try {
    const buf = fs.readFileSync(accountFile());
    const json = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString();
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function friendly(e) {
  try {
    const w = lexicon.wrapError(e);
    if (w?.name === 'error.gui.closed') return 'Login window was closed.';
    if (w?.message) return w.message;
  } catch { /* fall through */ }
  return e?.message || String(e);
}

function profileFrom(mc, xbox) {
  if (!mc.profile || mc.isDemo()) throw new Error('This Microsoft account does not own Minecraft: Java Edition.');
  const skin = mc.profile.skins?.find(s => s.state === 'ACTIVE') || mc.profile.skins?.[0];
  return { name: mc.profile.name, uuid: mc.profile.id, skinUrl: skin?.url || null, refresh: xbox.save() };
}

/** Public account info for the UI (no tokens). */
function current() {
  const a = load();
  return a ? { name: a.name, uuid: a.uuid, skinUrl: a.skinUrl } : null;
}

async function login() {
  try {
    const auth = new Auth('select_account');
    const xbox = await auth.launch('electron', { width: 520, height: 680, resizable: false });
    const mc = await xbox.getMinecraft();
    const acc = profileFrom(mc, xbox);
    forgetToken();
    save(acc);
    return current();
  } catch (e) {
    throw new Error(friendly(e));
  }
}

function logout() {
  forgetToken();
  fs.rmSync(accountFile(), { force: true });
}

// Minecraft tokens last a day; chat and skins reuse one for a while instead of signing in again.
const REUSE = 45 * 60 * 1000;
let recent = null;   // { value, at }
let pending = null;  // the refresh in progress, shared by whoever asks meanwhile
let session = 0;     // bumped on sign in and out, so a late refresh can't undo either
function forgetToken() { session++; recent = null; pending = null; }

async function refresh() {
  const mine = session;
  const a = load();
  if (!a) throw tag(new Error('no account'), 'signedout', 'You are signed out. Sign in with Microsoft to play.');
  try {
    const auth = new Auth('select_account');
    const xbox = await auth.refresh(a.refresh);
    const mc = await xbox.getMinecraft();
    const acc = profileFrom(mc, xbox);
    if (mine !== session) throw new Error('signed out meanwhile');
    save(acc);
    const value = { name: acc.name, uuid: acc.uuid, accessToken: mc.mcToken, xuid: mc.xuid };
    recent = { value, at: Date.now() };
    return value;
  } catch (e) {
    if (isNetwork(e)) throw tag(e, 'offline', "Can't reach Microsoft to check your login. Connect to the internet and try again.");
    throw tag(e, 'expired', 'Your Microsoft session expired. Sign in again to keep playing.');
  }
}

/** Refresh tokens and return what the game needs. */
function launchToken() {
  if (pending) return pending;
  const p = refresh().finally(() => { if (pending === p) pending = null; });
  return (pending = p);
}

/** A token for talking to Mojang and the server: the last one while it's fresh. */
async function token() {
  return recent && Date.now() - recent.at < REUSE ? recent.value : launchToken();
}

module.exports = { login, logout, current, launchToken, token, forgetToken };
