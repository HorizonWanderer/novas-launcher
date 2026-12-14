const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const paths = require('./paths');
const { fetchJson, downloadFile, downloadMany, UA } = require('./download');
const { PACK_REPO, PACK_DIR, PACK_TAG, PACK_NAME, PACK_DEFAULTS } = require('./source');
const { tag, isNetwork } = require('./errors');

const stateFile = () => paths.packDir('state.json');
// Files the player customises; never overwrite them on pack updates.
const KEEP_ON_UPDATE = new Set(['options.txt', 'servers.dat', 'optionsof.txt', 'optionsshaders.txt']);
// Folders where stale pack files get cleaned up when the pack updates.
const MANAGED_DIRS = ['mods/', 'resourcepacks/', 'shaderpacks/'];
// What gets installed from a plain zip of a game folder; saves, logs etc. are ignored.
const PLAIN_DIRS = ['mods/', 'config/', 'defaultconfigs/', 'kubejs/', 'resourcepacks/', 'shaderpacks/'];
const PLAIN_FILES = ['options.txt', 'servers.dat'];

function getState() {
  try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch { return null; }
}
function saveState(s) {
  fs.writeFileSync(stateFile(), JSON.stringify(s, null, 2));
}

const LOADER_KEYS = { 'fabric-loader': 'fabric', 'quilt-loader': 'quilt', forge: 'forge', neoforge: 'neoforge' };

/** Read pack metadata without installing. */
function inspect(file) {
  const zip = new AdmZip(file);
  const mr = zip.getEntry('modrinth.index.json');
  if (mr) {
    const idx = JSON.parse(mr.getData().toString('utf8'));
    let loader = 'vanilla', loaderVersion = null;
    for (const [k, v] of Object.entries(idx.dependencies)) {
      if (LOADER_KEYS[k]) { loader = LOADER_KEYS[k]; loaderVersion = v; }
    }
    return { format: 'modrinth', zip, index: idx, name: idx.name, version: idx.versionId, mc: idx.dependencies.minecraft, loader, loaderVersion, fileCount: idx.files.length };
  }
  const cf = zip.getEntry('manifest.json');
  if (cf) {
    const m = JSON.parse(cf.getData().toString('utf8'));
    const primary = (m.minecraft.modLoaders || []).find(l => l.primary) || m.minecraft.modLoaders?.[0];
    let loader = 'vanilla', loaderVersion = null;
    if (primary) {
      const i = primary.id.indexOf('-');
      loader = primary.id.slice(0, i);
      loaderVersion = primary.id.slice(i + 1);
    }
    return { format: 'curseforge', zip, manifest: m, name: m.name, version: m.version, mc: m.minecraft.version, loader, loaderVersion, fileCount: m.files.length };
  }
  // A plain zip of a game folder, possibly wrapped in one top-level folder.
  const names = zip.getEntries().map(e => e.entryName);
  const roots = names.map(n => n.match(/^((?:[^/]+\/)?)mods\/[^/]+\.jar$/i)).filter(Boolean).map(m => m[1]);
  if (roots.length) {
    const root = roots.sort((a, b) => a.length - b.length)[0];
    const own = zip.getEntry(root + 'nova-pack.json');
    const meta = { ...PACK_DEFAULTS, ...(own ? JSON.parse(own.getData().toString('utf8')) : {}) };
    const fileCount = names.filter(n => isPlainFile(n, root)).length;
    return { format: 'plain', zip, root, name: meta.name || PACK_NAME, version: meta.version || null, mc: meta.minecraft, loader: meta.loader, loaderVersion: meta.loaderVersion, fileCount };
  }
  throw new Error("That file isn't a modpack. It needs to be a .mrpack, a CurseForge .zip, or a .zip with a mods folder in it.");
}

function isPlainFile(entryName, root) {
  if (entryName.endsWith('/') || !entryName.startsWith(root)) return false;
  const rel = entryName.slice(root.length);
  if (rel.includes('..') || rel.includes('\\')) return false;
  // skip disabled jars and the launcher metadata other apps keep in mods/.index
  if (rel.startsWith('mods/')) return /^mods\/[^.][^/]*(\/[^/]+)*$/.test(rel) && !/\.disabled$/i.test(rel);
  return PLAIN_FILES.includes(rel) || PLAIN_DIRS.some(d => rel.startsWith(d));
}

async function extractPlain(info, isUpdate, record, onProgress) {
  const entries = info.zip.getEntries().filter(e => isPlainFile(e.entryName, info.root));
  let done = 0;
  for (const e of entries) {
    const rel = e.entryName.slice(info.root.length);
    const dest = paths.instance(rel);
    if (!(isUpdate && KEEP_ON_UPDATE.has(rel) && fs.existsSync(dest))) {
      await fs.promises.mkdir(path.dirname(dest), { recursive: true });
      await fs.promises.writeFile(dest, e.getData()); // awaited so the window stays responsive
      record.push(rel);
    }
    onProgress('Installing modpack files', ++done, entries.length);
  }
}

function extractOverrides(zip, prefix, isUpdate, record) {
  for (const e of zip.getEntries()) {
    if (e.isDirectory || !e.entryName.startsWith(prefix + '/')) continue;
    const rel = e.entryName.slice(prefix.length + 1);
    if (!rel || rel.includes('..')) continue;
    const dest = paths.instance(rel);
    if (isUpdate && KEEP_ON_UPDATE.has(rel) && fs.existsSync(dest)) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, e.getData());
    record.push(rel.replace(/\\/g, '/'));
  }
}

async function cfDownloads(files, apiKey, prev, onProgress) {
  const results = []; // relative paths
  const cache = prev?.cfCache || {};
  const newCache = {};
  let meta = {};
  if (apiKey) {
    try {
      const res = await fetch('https://api.curseforge.com/v1/mods/files', {
        method: 'POST',
        headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json', 'User-Agent': UA },
        body: JSON.stringify({ fileIds: files.map(f => f.fileID) }),
      });
      if (res.ok) for (const f of (await res.json()).data) meta[f.id] = f;
    } catch { /* fall back to keyless */ }
  }
  let done = 0;
  const failed = [];
  const queue = files.slice();
  onProgress('Downloading modpack mods', 0, files.length);
  async function worker() {
    while (queue.length) {
      const f = queue.shift();
      try {
        const cached = cache[f.fileID];
        if (cached && fs.existsSync(paths.instance(cached))) {
          results.push(cached); newCache[f.fileID] = cached;
        } else {
          const m = meta[f.fileID];
          let tmp = paths.temp(`cf-${f.fileID}.bin`);
          let fileName;
          if (m) {
            fileName = m.fileName;
            const url = m.downloadUrl || `https://edge.forgecdn.net/files/${Math.floor(m.id / 1000)}/${m.id % 1000}/${encodeURIComponent(m.fileName)}`;
            await downloadFile(url, tmp, { force: true });
          } else {
            const finalUrl = await downloadFile(`https://www.curseforge.com/api/v1/mods/${f.projectID}/files/${f.fileID}/download`, tmp, { force: true });
            fileName = decodeURIComponent(new URL(finalUrl).pathname.split('/').pop());
          }
          const folder = /\.jar$/i.test(fileName) ? 'mods' : 'resourcepacks';
          const rel = `${folder}/${fileName}`;
          fs.mkdirSync(paths.instance(folder), { recursive: true });
          fs.renameSync(tmp, paths.instance(rel));
          results.push(rel); newCache[f.fileID] = rel;
        }
      } catch (e) {
        if (f.required !== false) failed.push(`project ${f.projectID} / file ${f.fileID}`);
      }
      onProgress('Downloading modpack mods', ++done, files.length);
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker));
  if (failed.length) {
    throw new Error(`${failed.length} CurseForge mod(s) couldn't be downloaded (${failed.slice(0, 3).join(', ')}…). ` +
      `Add a CurseForge API key in Settings → Modpack and try again.`);
  }
  return { results, cfCache: newCache };
}

/** Install or update the modpack from a local file. Returns new state. */
async function install(file, { onProgress = () => {}, curseforgeKey } = {}, extra = {}) {
  const info = inspect(file);
  const prev = getState();
  const isUpdate = !!prev;
  const installed = [];
  let cfCache;

  fs.mkdirSync(paths.instance('mods'), { recursive: true });

  if (info.format === 'modrinth') {
    const tasks = info.index.files
      .filter(f => f.env?.client !== 'unsupported' && !f.path.includes('..'))
      .map(f => {
        installed.push(f.path);
        return { url: f.downloads[0], dest: paths.instance(f.path), sha1: f.hashes.sha1, size: f.fileSize };
      });
    await downloadMany(tasks, (d, t) => onProgress('Downloading modpack mods', d, t), 8);
    extractOverrides(info.zip, 'overrides', isUpdate, installed);
    extractOverrides(info.zip, 'client-overrides', isUpdate, installed);
  } else if (info.format === 'plain') {
    await extractPlain(info, isUpdate, installed, onProgress);
  } else {
    const r = await cfDownloads(info.manifest.files, curseforgeKey, prev, onProgress);
    installed.push(...r.results);
    cfCache = r.cfCache;
    extractOverrides(info.zip, info.manifest.overrides || 'overrides', isUpdate, installed);
  }

  // Remove pack files from the old version that the new version dropped.
  if (prev?.files) {
    const keep = new Set(installed);
    for (const rel of prev.files) {
      if (!keep.has(rel) && MANAGED_DIRS.some(d => rel.startsWith(d))) fs.rmSync(paths.instance(rel), { force: true });
    }
  }

  // Keep a copy for "repair".
  const ext = info.format === 'modrinth' ? '.mrpack' : '.zip';
  const keepCopy = paths.packDir('current' + ext);
  if (path.resolve(file) !== path.resolve(keepCopy)) {
    for (const old of ['current.mrpack', 'current.zip']) fs.rmSync(paths.packDir(old), { force: true });
    fs.copyFileSync(file, keepCopy);
  }

  const state = {
    name: info.name, version: info.version, mc: info.mc, loader: info.loader, loaderVersion: info.loaderVersion,
    format: info.format, files: installed, cfCache,
    sourceRef: extra.sourceRef ?? prev?.sourceRef ?? null, sourceName: extra.sourceName ?? prev?.sourceName ?? null,
    installedAt: new Date().toISOString(), launchId: null, projectIds: null,
  };
  saveState(state);
  return state;
}

async function github(url) {
  try {
    return await fetchJson(`https://api.github.com/repos/${PACK_REPO}/${url}`, {
      headers: { Accept: 'application/vnd.github+json' },
    });
  } catch (e) {
    if (/HTTP 404/.test(e.message)) return null;
    if (/HTTP 403/.test(e.message)) throw tag(e, 'download', 'GitHub is limiting requests from this connection. Wait a few minutes and try again.');
    if (isNetwork(e)) throw tag(e, 'offline', "Can't reach GitHub. Check your internet connection and try again.");
    throw tag(e, 'download', `Couldn't check GitHub for the modpack: ${e.message}`);
  }
}

/** Newest .mrpack, else newest .zip. */
function pickPack(files) {
  const packs = files.filter(f => /\.(mrpack|zip)$/i.test(f.name));
  const isMr = f => /\.mrpack$/i.test(f.name);
  packs.sort((a, b) => (isMr(b) - isMr(a)) || b.name.localeCompare(a.name, undefined, { numeric: true }));
  return packs[0] || null;
}

/** Find the current pack file: the modpack release's assets, else the pack/ folder. */
async function latestRemote() {
  const release = await github(`releases/tags/${PACK_TAG}`);
  const asset = pickPack(release?.assets || []);
  if (asset) return { name: asset.name, download_url: asset.browser_download_url, sha: asset.digest || `${asset.id}:${asset.updated_at}` };
  const items = await github(`contents/${PACK_DIR}`);
  const file = pickPack((Array.isArray(items) ? items : []).filter(i => i.type === 'file'));
  if (!file) throw tag(new Error('no pack published'), 'unpublished', "The modpack hasn't been published yet. Ask Nova to add it to GitHub.");
  return file;
}

/** Check GitHub for the pack; download + install only when it changed. */
async function sync(opts = {}) {
  const onProgress = opts.onProgress || (() => {});
  onProgress('Checking for modpack updates', 0, 1);
  const remote = await latestRemote();
  const prev = getState();
  if (prev && prev.sourceRef === remote.sha && prev.files) return { updated: false, state: prev };

  const tmp = paths.temp('pack-download' + path.extname(remote.name).toLowerCase());
  onProgress('Downloading modpack', 0, 1);
  try {
    const mb = n => Math.round(n / 1048576);
    const onBytes = (got, total) => onProgress('Downloading modpack (MB)', mb(got), mb(total));
    try { await downloadFile(remote.download_url, tmp, { force: true, onBytes }); }
    catch (e) { throw tag(e, isNetwork(e) ? 'offline' : 'download', isNetwork(e) ? "Lost the connection while downloading the modpack. Check your internet and try again." : `Modpack download failed: ${e.message}`); }
    const state = await install(tmp, opts, { sourceRef: remote.sha, sourceName: remote.name });
    return { updated: true, state };
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

async function repair(opts) {
  for (const f of ['current.mrpack', 'current.zip']) {
    const p = paths.packDir(f);
    if (fs.existsSync(p)) return install(p, opts);
  }
  // Nothing cached: pull a fresh copy from GitHub.
  const prev = getState();
  if (prev) saveState({ ...prev, sourceRef: null });
  return (await sync(opts)).state;
}

module.exports = { getState, saveState, install, sync, repair };
