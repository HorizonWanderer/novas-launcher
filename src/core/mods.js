const fs = require('fs');
const path = require('path');
const paths = require('./paths');
const modpack = require('./modpack');
const { fetchJson, downloadFile, sha1File, UA } = require('./download');

const API = 'https://api.modrinth.com/v2';
const dbFile = () => paths.clientMods('client-mods.json');
const syncedFile = () => paths.packDir('client-synced.json');

function db() {
  try { return JSON.parse(fs.readFileSync(dbFile(), 'utf8')); } catch { return { mods: {} }; }
}
function saveDb(d) { fs.writeFileSync(dbFile(), JSON.stringify(d, null, 2)); }

// ───────────── client mods (kept outside the pack, merged in at launch) ─────────────

function listClientMods() {
  const d = db();
  const files = fs.readdirSync(paths.clientMods()).filter(f => /\.jar$/i.test(f));
  let changed = false;
  for (const f of files) if (!d.mods[f]) { d.mods[f] = { enabled: true, source: 'local', title: f.replace(/\.jar$/i, '') }; changed = true; }
  for (const f of Object.keys(d.mods)) if (!files.includes(f)) { delete d.mods[f]; changed = true; }
  if (changed) saveDb(d);
  return files.map(f => ({ file: f, size: fs.statSync(paths.clientMods(f)).size, ...d.mods[f] }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

function addLocal(filePaths) {
  const d = db();
  const added = [];
  for (const p of filePaths) {
    if (!/\.jar$/i.test(p)) continue;
    const name = path.basename(p);
    fs.copyFileSync(p, paths.clientMods(name));
    d.mods[name] = { enabled: true, source: 'local', title: name.replace(/\.jar$/i, '') };
    added.push(name);
  }
  saveDb(d);
  return added;
}

function setEnabled(file, enabled) {
  const d = db();
  if (d.mods[file]) { d.mods[file].enabled = enabled; saveDb(d); }
}

function removeClientMod(file) {
  fs.rmSync(paths.clientMods(path.basename(file)), { force: true });
  const d = db();
  delete d.mods[file];
  saveDb(d);
}

/** Copy enabled client mods into the instance mods folder; remove ones copied last time. */
function sync() {
  const modsDir = paths.instance('mods');
  fs.mkdirSync(modsDir, { recursive: true });
  let prev = [];
  try { prev = JSON.parse(fs.readFileSync(syncedFile(), 'utf8')); } catch { /* first run */ }
  for (const f of prev) fs.rmSync(path.join(modsDir, f), { force: true });

  const packFiles = new Set((modpack.getState()?.files || []).filter(f => f.startsWith('mods/')).map(f => f.slice(5).toLowerCase()));
  const copied = [];
  const skipped = [];
  for (const m of listClientMods()) {
    if (!m.enabled) continue;
    if (packFiles.has(m.file.toLowerCase())) { skipped.push(m.file); continue; }
    fs.copyFileSync(paths.clientMods(m.file), path.join(modsDir, m.file));
    copied.push(m.file);
  }
  fs.writeFileSync(syncedFile(), JSON.stringify(copied));
  return { copied, skipped };
}

// ───────────── pack mods (read-only view) ─────────────

function listPackMods() {
  const st = modpack.getState();
  if (!st) return [];
  return st.files.filter(f => /^mods\/[^/]+\.jar$/i.test(f) && fs.existsSync(paths.instance(f)))
    .map(f => ({ file: f.slice(5), title: f.slice(5).replace(/\.jar$/i, ''), info: st.projectInfo?.[f] || null }));
}

/** Map pack mods → Modrinth projects (by hash) so we can show names/icons and detect duplicates. */
async function packProjects() {
  const st = modpack.getState();
  if (!st) return {};
  if (st.projectInfo) return st.projectInfo;
  const files = st.files.filter(f => /^mods\/.+\.jar$/i.test(f) && fs.existsSync(paths.instance(f)));
  const hashToFile = {};
  for (const f of files) hashToFile[await sha1File(paths.instance(f))] = f;
  const info = {};
  try {
    const res = await fetch(`${API}/version_files`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
      body: JSON.stringify({ hashes: Object.keys(hashToFile), algorithm: 'sha1' }),
    });
    const versions = res.ok ? await res.json() : {};
    const projectIds = [...new Set(Object.values(versions).map(v => v.project_id))];
    const projects = projectIds.length
      ? await fetchJson(`${API}/projects?ids=${encodeURIComponent(JSON.stringify(projectIds))}`) : [];
    const byId = Object.fromEntries(projects.map(p => [p.id, p]));
    for (const [hash, v] of Object.entries(versions)) {
      const p = byId[v.project_id];
      info[hashToFile[hash]] = { projectId: v.project_id, title: p?.title, icon: p?.icon_url, description: p?.description };
    }
  } catch { /* offline — fine */ }
  st.projectInfo = info;
  modpack.saveState(st);
  return info;
}

// ───────────── Modrinth browser ─────────────

const TYPES = { mod: 'mods', resourcepack: 'resourcepacks', shader: 'shaderpacks' };

function loaderSet(loader) {
  if (loader === 'quilt') return ['quilt', 'fabric'];
  if (loader === 'neoforge') return ['neoforge'];
  return [loader];
}

async function search({ query, type = 'mod', offset = 0, sort = 'relevance' }) {
  const st = modpack.getState();
  const facets = [[`project_type:${type}`]];
  if (st?.mc) facets.push([`versions:${st.mc}`]);
  if (type === 'mod') {
    if (st?.loader && st.loader !== 'vanilla') facets.push(loaderSet(st.loader).map(l => `categories:${l}`));
    facets.push(['client_side:required', 'client_side:optional']);
  }
  const url = `${API}/search?query=${encodeURIComponent(query || '')}&facets=${encodeURIComponent(JSON.stringify(facets))}&index=${sort}&limit=24&offset=${offset}`;
  const res = await fetchJson(url);
  const pack = type === 'mod' ? await packProjects().catch(() => ({})) : {};
  const inPack = new Set(Object.values(pack).map(p => p.projectId));
  const mine = new Set(Object.values(db().mods).map(m => m.projectId).filter(Boolean));
  const installedFolder = type === 'mod' ? null : installedProjectIds(type);
  return {
    total: res.total_hits,
    hits: res.hits.map(h => ({
      id: h.project_id, slug: h.slug, title: h.title, author: h.author, description: h.description,
      icon: h.icon_url, downloads: h.downloads, follows: h.follows, categories: h.display_categories || h.categories,
      color: h.color,
      inPack: inPack.has(h.project_id),
      installed: type === 'mod' ? mine.has(h.project_id) : installedFolder.has(h.project_id),
    })),
  };
}

function folderDbFile(type) { return paths.instance(TYPES[type], '.novas-meta.json'); }
function folderDb(type) { try { return JSON.parse(fs.readFileSync(folderDbFile(type), 'utf8')); } catch { return {}; } }
function installedProjectIds(type) { return new Set(Object.values(folderDb(type)).map(x => x.projectId)); }

async function bestVersion(projectId, type) {
  const st = modpack.getState();
  const params = new URLSearchParams();
  if (st?.mc) params.set('game_versions', JSON.stringify([st.mc]));
  if (type === 'mod' && st?.loader && st.loader !== 'vanilla') params.set('loaders', JSON.stringify(loaderSet(st.loader)));
  const versions = await fetchJson(`${API}/project/${projectId}/version?${params}`);
  if (!versions.length) throw new Error(`No version of this ${type} is available for ${st?.mc || 'this'} ${st?.loader || ''}.`);
  return versions.find(v => v.version_type === 'release') || versions[0];
}

async function installFromModrinth(projectId, type = 'mod', _depth = 0) {
  const v = await bestVersion(projectId, type);
  const f = v.files.find(x => x.primary) || v.files[0];
  const project = await fetchJson(`${API}/project/${projectId}`);
  const installed = [project.title];

  if (type === 'mod') {
    const dest = paths.clientMods(f.filename);
    await downloadFile(f.url, dest, { sha1: f.hashes.sha1 });
    const d = db();
    // remove older version of the same project
    for (const [file, m] of Object.entries(d.mods)) {
      if (m.projectId === projectId && file !== f.filename) { fs.rmSync(paths.clientMods(file), { force: true }); delete d.mods[file]; }
    }
    d.mods[f.filename] = { enabled: true, source: 'modrinth', projectId, title: project.title, icon: project.icon_url, version: v.version_number, dependency: _depth > 0 };
    saveDb(d);

    if (_depth < 3) {
      const pack = await packProjects().catch(() => ({}));
      const have = new Set([...Object.values(pack).map(p => p.projectId), ...Object.values(db().mods).map(m => m.projectId)]);
      for (const dep of v.dependencies || []) {
        if (dep.dependency_type !== 'required' || !dep.project_id || have.has(dep.project_id)) continue;
        try { installed.push(...(await installFromModrinth(dep.project_id, 'mod', _depth + 1))); } catch { /* best effort */ }
      }
    }
  } else {
    const dir = paths.instance(TYPES[type]);
    fs.mkdirSync(dir, { recursive: true });
    await downloadFile(f.url, path.join(dir, f.filename), { sha1: f.hashes.sha1 });
    const meta = folderDb(type);
    meta[f.filename] = { projectId, title: project.title, icon: project.icon_url, version: v.version_number };
    fs.writeFileSync(folderDbFile(type), JSON.stringify(meta, null, 2));
  }
  return installed;
}

// ───────────── resource packs / shaders (live directly in the instance) ─────────────

function listFolder(type) {
  const dir = paths.instance(TYPES[type]);
  if (!fs.existsSync(dir)) return [];
  const meta = folderDb(type);
  const packFiles = new Set(modpack.getState()?.files || []);
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter(e => !e.name.startsWith('.'))
    .map(e => ({
      file: e.name, title: meta[e.name]?.title || e.name.replace(/\.zip$/i, ''), icon: meta[e.name]?.icon,
      version: meta[e.name]?.version, fromPack: packFiles.has(`${TYPES[type]}/${e.name}`), folder: e.isDirectory(),
    }));
}

function addLocalToFolder(type, filePaths) {
  const dir = paths.instance(TYPES[type]);
  fs.mkdirSync(dir, { recursive: true });
  for (const p of filePaths) fs.copyFileSync(p, path.join(dir, path.basename(p)));
}

function removeFromFolder(type, file) {
  const target = paths.instance(TYPES[type], path.basename(file));
  fs.rmSync(target, { recursive: true, force: true });
  const meta = folderDb(type);
  delete meta[file];
  fs.writeFileSync(folderDbFile(type), JSON.stringify(meta, null, 2));
}

module.exports = {
  listClientMods, addLocal, setEnabled, removeClientMod, sync,
  listPackMods, packProjects, search, installFromModrinth,
  listFolder, addLocalToFolder, removeFromFolder,
};
