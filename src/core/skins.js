// Your Minecraft skin: show the one you're wearing, change it, and keep the ones you've used.
// Changing it goes through Mojang's own profile API, so it is the same change the official
// launcher or minecraft.net would make.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const paths = require('./paths');
const { tag, isNetwork } = require('./errors');

const API = 'https://api.minecraftservices.com/minecraft/profile';
const MAX_BYTES = 256 * 1024;

const dir = (...p) => path.join(paths.root(), 'skins', ...p);
const libraryFile = () => dir('library.json');
const pngFile = id => dir(`${id}.png`);
const dataUrl = buf => 'data:image/png;base64,' + buf.toString('base64');
const idOf = buf => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 24);

/** Throws unless the bytes are a PNG shaped like a Minecraft skin. */
function check(buf) {
  if (buf.length > MAX_BYTES) throw new Error('That file is too big to be a Minecraft skin.');
  if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47 || buf.toString('ascii', 12, 16) !== 'IHDR') throw new Error('Skins have to be PNG files.');
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  if (w !== 64 || (h !== 64 && h !== 32)) throw new Error(`Skins are 64×64 pixels (or the old 64×32). That picture is ${w}×${h}.`);
}

/** Mojang hands out http:// texture links; fetch them over https, and only from Mojang. */
function textureUrl(url) {
  const u = new URL(url);
  if (u.hostname !== 'textures.minecraft.net') throw new Error('Unexpected skin host');
  u.protocol = 'https:';
  return u.href;
}

async function download(url) {
  const r = await fetch(textureUrl(url), { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

function readLibrary() {
  try {
    return JSON.parse(fs.readFileSync(libraryFile(), 'utf8')).filter(s => fs.existsSync(pngFile(s.id)));
  } catch { return []; }
}

function writeLibrary(list) {
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(libraryFile(), JSON.stringify(list, null, 2));
}

/** Add a skin to the library (or find it there already). Returns its id. */
function remember(buf, { name, slim }) {
  check(buf);
  const id = idOf(buf);
  const list = readLibrary();
  const old = list.find(s => s.id === id);
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(pngFile(id), buf);
  if (old) old.slim = !!slim;
  else list.unshift({ id, name: String(name || 'Skin').slice(0, 40), slim: !!slim });
  writeLibrary(list);
  return id;
}

const library = () => readLibrary().map(s => ({ ...s, url: dataUrl(fs.readFileSync(pngFile(s.id))) }));
const forget = id => writeLibrary(readLibrary().filter(s => s.id !== id || (fs.rmSync(pngFile(s.id), { force: true }), false)));

/** Read a PNG the user picked, for previewing before anything is sent. */
function open(file) {
  if (fs.statSync(file).size > MAX_BYTES) throw new Error('That file is too big to be a Minecraft skin.');
  const buf = fs.readFileSync(file);
  check(buf);
  return { url: dataUrl(buf), name: path.basename(file).replace(/\.png$/i, '') };
}

function decode(url) {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(url));
  if (!m) throw new Error('Skins have to be PNG files.');
  const buf = Buffer.from(m[1], 'base64');
  check(buf);
  return buf;
}

async function request(accessToken, url, options = {}) {
  let r;
  try {
    r = await fetch(url, { ...options, headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(20000) });
  } catch (e) {
    if (isNetwork(e) || e.name === 'TimeoutError') throw tag(e, 'offline', "Can't reach Mojang. Check your internet connection and try again.");
    throw e;
  }
  if (r.status === 429) throw new Error('Mojang says you are changing skins too quickly. Wait a minute and try again.');
  if (r.status === 401) throw tag(new Error('unauthorised'), 'expired', 'Your Microsoft session expired. Sign in again.');
  if (!r.ok) {
    const detail = await r.json().then(j => j.errorMessage || j.error, () => '');
    throw new Error(`Mojang didn't accept that (${detail || 'HTTP ' + r.status}).`);
  }
  return r.json();
}

const activeSkin = profile => profile.skins?.find(s => s.state === 'ACTIVE') || null;

/** The skin a profile is wearing, as { url: data URL, slim, skinUrl }. */
async function fromProfile(profile) {
  const skin = activeSkin(profile);
  if (!skin) return { url: null, slim: false, skinUrl: null };
  const png = await download(skin.url);
  return { url: dataUrl(png), slim: skin.variant === 'SLIM', skinUrl: skin.url };
}

const cacheFile = () => dir('current.json');
function cached(uuid) {
  try {
    const c = JSON.parse(fs.readFileSync(cacheFile(), 'utf8'));
    return c.uuid === uuid ? c : null;
  } catch { return null; }
}
function cache(uuid, skin) {
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(cacheFile(), JSON.stringify({ uuid, ...skin }));
}

/**
 * The skin you're wearing now. Asks Mojang (it may have been changed elsewhere) and falls back
 * to the last one seen, then to the address saved at sign-in.
 */
async function current(account, getToken) {
  if (!account) return null;
  try {
    const { accessToken } = await getToken();
    const skin = await fromProfile(await request(accessToken, API));
    cache(account.uuid, skin);
    return { url: skin.url, slim: skin.slim };
  } catch (e) {
    const old = cached(account.uuid);
    if (old) return { url: old.url, slim: old.slim };
    try { return { url: dataUrl(await download(account.skinUrl)), slim: false }; }
    catch { throw e; }
  }
}

/** Keep what you're wearing before it gets replaced, so it can always be put back. */
async function keepCurrent(account, accessToken) {
  const now = await fromProfile(await request(accessToken, API));
  if (now.url) remember(decode(now.url), { name: readLibrary().length ? 'Earlier skin' : 'My original skin', slim: now.slim });
}

/** Wear a skin. `skin` is a data URL, `slim` picks the three-pixel arms. */
async function wear(account, getToken, { url, slim, name }) {
  const png = decode(url);
  const { accessToken } = await getToken();
  await keepCurrent(account, accessToken);
  const form = new FormData();
  form.set('variant', slim ? 'slim' : 'classic');
  form.set('file', new Blob([png], { type: 'image/png' }), 'skin.png');
  const profile = await request(accessToken, `${API}/skins`, { method: 'POST', body: form });
  remember(png, { name, slim });
  const skin = { url: dataUrl(png), slim: !!slim, skinUrl: activeSkin(profile)?.url || null };
  cache(account.uuid, skin);
  return skin;
}

/** Go back to the default Steve/Alex skin Mojang gives your account. */
async function reset(account, getToken) {
  const { accessToken } = await getToken();
  await keepCurrent(account, accessToken);
  const profile = await request(accessToken, `${API}/skins/active`, { method: 'DELETE' });
  const skin = await fromProfile(profile).catch(() => ({ url: null, slim: false, skinUrl: null }));
  cache(account.uuid, skin);
  return skin;
}

module.exports = { current, wear, reset, library, forget, remember, open, decode, check };
