const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const paths = require('./paths');
const { fetchJson, downloadFile, downloadMany, UA } = require('./download');
const { PACK_REPO, PACK_DIR } = require('./source');
const { tag, isNetwork } = require('./errors');

const stateFile = () => paths.packDir('state.json');
// Files the player customises; never overwrite them on pack updates.
const KEEP_ON_UPDATE = new Set(['options.txt', 'servers.dat', 'optionsof.txt', 'optionsshaders.txt']);
// Folders where stale pack files get cleaned up when the pack updates.
const MANAGED_DIRS = ['mods/', 'resourcepacks/', 'shaderpacks/'];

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
  throw new Error('That file is not a CurseForge (.zip) or Modrinth (.mrpack) modpack.');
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

/** Find the current pack file in the GitHub repo (newest .mrpack, else newest .zip). */
async function latestRemote() {
  let items;
  try {
    items = await fetchJson(`https://api.github.com/repos/${PACK_REPO}/contents/${PACK_DIR}`, {
      headers: { Accept: 'application/vnd.github+json' },
    });
  } catch (e) {
    if (/HTTP 404/.test(e.message)) throw tag(e, 'unpublished', "The modpack hasn't been published yet. Ask Nova to add it to GitHub.");
    if (/HTTP 403/.test(e.message)) throw tag(e, 'download', 'GitHub is limiting requests from this connection. Wait a few minutes and try again.');
    if (isNetwork(e)) throw tag(e, 'offline', "Can't reach GitHub. Check your internet connection and try again.");
    throw tag(e, 'download', `Couldn't check GitHub for the modpack: ${e.message}`);
  }
  const files = (Array.isArray(items) ? items : []).filter(i => i.type === 'file' && /\.(mrpack|zip)$/i.test(i.name));
  if (!files.length) throw tag(new Error('empty pack folder'), 'unpublished', "The modpack hasn't been published yet. Ask Nova to add it to GitHub.");
  const isMr = f => /\.mrpack$/i.test(f.name);
  files.sort((a, b) => (isMr(b) - isMr(a)) || b.name.localeCompare(a.name, undefined, { numeric: true }));
  return files[0];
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
    try { await downloadFile(remote.download_url, tmp, { force: true }); }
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
