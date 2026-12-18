const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const AdmZip = require('adm-zip');
const paths = require('./paths');
const { fetchJson, downloadFile, downloadMany } = require('./download');
const { consoleJava } = require('./java');

const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const LIBRARIES = 'https://libraries.minecraft.net/';
const RESOURCES = 'https://resources.download.minecraft.net/';
const ARCH = process.arch === 'ia32' ? 'x86' : process.arch;
// names Mojang's version JSONs use for this OS: rule names, legacy natives keys, modern natives suffix
const OS = process.platform === 'darwin'
  ? { rule: 'osx', legacy: 'osx', modern: 'natives-macos', libs: /\.(dylib|jnilib)$/i }
  : process.platform === 'linux'
    ? { rule: 'linux', legacy: 'linux', modern: 'natives-linux', libs: /\.so(\.\d+)*$/i }
    : { rule: 'windows', legacy: 'windows', modern: 'natives-windows', libs: /\.dll$/i };

const versionJsonPath = id => paths.shared('versions', id, `${id}.json`);
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));

// ───────────────────────── rules ─────────────────────────

function rulesAllow(rules, features = {}) {
  if (!rules || !rules.length) return true;
  let allow = false;
  for (const r of rules) {
    let match = true;
    if (r.os) {
      if (r.os.name && r.os.name !== OS.rule) match = false;
      if (r.os.arch && r.os.arch !== ARCH) match = false;
      if (r.os.version) {
        try { if (!new RegExp(r.os.version).test(os.release())) match = false; } catch { /* ignore bad regex */ }
      }
    }
    if (r.features) {
      for (const [k, v] of Object.entries(r.features)) if (!!features[k] !== v) match = false;
    }
    if (match) allow = r.action === 'allow';
  }
  return allow;
}

const libKey = name => {
  const [g, a, , c] = name.split('@')[0].split(':');
  return `${g}:${a}:${c || ''}`;
};

const wrongArchNative = name => {
  const c = name.split(':')[3] || '';
  // other platforms' natives (e.g. natives-windows on a Mac) are never needed
  if (c.startsWith('natives-') && !c.startsWith(OS.modern)) return true;
  if (!c.startsWith(OS.modern)) return false;
  if (c.endsWith('-x86')) return ARCH !== 'x86';
  if (c.endsWith('-arm64')) return ARCH !== 'arm64';
  return false; // plain natives-<os> = x64
};

// ───────────────────────── vanilla ─────────────────────────

async function ensureVanillaJson(mcVersion) {
  const file = versionJsonPath(mcVersion);
  if (fs.existsSync(file)) return readJson(file);
  const manifest = await fetchJson(MANIFEST);
  const entry = manifest.versions.find(v => v.id === mcVersion);
  if (!entry) throw new Error(`Minecraft ${mcVersion} was not found in Mojang's version list`);
  await downloadFile(entry.url, file, { sha1: entry.sha1 });
  return readJson(file);
}

/** Load a version JSON and merge it with everything it inherits from. */
function resolveVersion(id) {
  const chain = [];
  let cur = id;
  while (cur) {
    const file = versionJsonPath(cur);
    if (!fs.existsSync(file)) throw new Error(`Version ${cur} is not installed`);
    const v = readJson(file);
    chain.push(v);
    cur = v.inheritsFrom;
  }
  // chain[0] = most specific (loader), last = vanilla
  const merged = { id, libraries: [], arguments: { game: [], jvm: [] } };
  const seen = new Set();
  for (const v of chain) {
    for (const lib of v.libraries || []) {
      const k = libKey(lib.name);
      if (seen.has(k)) continue;
      seen.add(k);
      merged.libraries.push(lib);
    }
  }
  for (const v of chain.slice().reverse()) {
    for (const key of ['mainClass', 'assetIndex', 'assets', 'downloads', 'javaVersion', 'logging', 'type', 'minecraftArguments', 'jar']) {
      if (v[key] !== undefined) merged[key] = v[key];
    }
    if (v.arguments) {
      merged.arguments.game.push(...(v.arguments.game || []));
      merged.arguments.jvm.push(...(v.arguments.jvm || []));
    }
  }
  merged.vanillaId = chain[chain.length - 1].id;
  if (!merged.arguments.game.length && !merged.arguments.jvm.length) delete merged.arguments;
  return merged;
}

function libraryEntries(v) {
  const out = []; // {path, url, sha1, size, native: bool, classpath: bool}
  // On Apple Silicon, prefer the arm64 natives; the plain (x64) ones would shadow them.
  const hasArm64 = new Set(v.libraries.filter(l => l.name.endsWith(`:${OS.modern}-arm64`)).map(l => libKey(l.name).replace(/:[^:]*$/, '')));
  for (const lib of v.libraries) {
    if (!rulesAllow(lib.rules)) continue;
    if (wrongArchNative(lib.name)) continue;
    if (ARCH === 'arm64' && (lib.name.split(':')[3] || '') === OS.modern && hasArm64.has(libKey(lib.name).replace(/:[^:]*$/, ''))) continue;
    const isModernNative = (lib.name.split(':')[3] || '').startsWith('natives-');
    const art = lib.downloads?.artifact;
    if (art) {
      out.push({ path: art.path || paths.mavenPath(lib.name), url: art.url, sha1: art.sha1, size: art.size, native: isModernNative, classpath: true });
    } else if (!lib.natives && !lib.downloads?.classifiers) {
      let base = lib.url || LIBRARIES;
      if (!base.endsWith('/')) base += '/';
      const p = paths.mavenPath(lib.name);
      out.push({ path: p, url: base + p, sha1: lib.sha1, native: isModernNative, classpath: true });
    }
    // legacy natives (pre-1.19)
    const nativeKey = lib.natives?.[OS.legacy]?.replace('${arch}', ARCH === 'x86' ? '32' : '64');
    const cls = nativeKey && lib.downloads?.classifiers?.[nativeKey];
    if (cls) out.push({ path: cls.path, url: cls.url, sha1: cls.sha1, size: cls.size, native: true, classpath: false });
  }
  return out;
}

/** Download everything a (resolved) version needs: jar, libraries, assets, log config, natives. */
async function prepareVersion(id, onProgress) {
  const v = resolveVersion(id);
  const libs = libraryEntries(v);

  // client jar for this version id (inheriting versions get a copy of the vanilla jar)
  const vanillaJar = paths.shared('versions', v.vanillaId, `${v.vanillaId}.jar`);
  const jarId = v.jar || id;
  const jarPath = paths.shared('versions', jarId, `${jarId}.jar`);

  const tasks = [];
  if (v.downloads?.client) tasks.push({ url: v.downloads.client.url, dest: vanillaJar, sha1: v.downloads.client.sha1, size: v.downloads.client.size });
  for (const l of libs) {
    if (!l.url) continue; // produced locally by an installer
    tasks.push({ url: l.url, dest: paths.shared('libraries', l.path), sha1: l.sha1, size: l.size });
  }
  let logArg = null;
  const logCfg = v.logging?.client;
  if (logCfg?.file) {
    const dest = paths.shared('assets', 'log_configs', logCfg.file.id);
    tasks.push({ url: logCfg.file.url, dest, sha1: logCfg.file.sha1, optional: true });
    logArg = logCfg.argument.replace('${path}', dest);
  }
  await downloadMany(tasks, (d, t) => onProgress?.('Downloading game libraries', d, t));

  if (jarPath !== vanillaJar && !fs.existsSync(jarPath)) {
    fs.mkdirSync(path.dirname(jarPath), { recursive: true });
    fs.copyFileSync(vanillaJar, jarPath);
  }

  for (const l of libs) {
    if (!fs.existsSync(paths.shared('libraries', l.path)) && l.classpath) {
      throw new Error(`Missing library ${l.path}. Try "Repair install" in Settings.`);
    }
  }

  // assets
  const ai = v.assetIndex;
  const indexFile = paths.shared('assets', 'indexes', `${ai.id}.json`);
  await downloadFile(ai.url, indexFile, { sha1: ai.sha1 });
  const index = readJson(indexFile);
  const objs = Object.entries(index.objects);
  const assetTasks = objs.map(([, o]) => ({
    url: RESOURCES + o.hash.slice(0, 2) + '/' + o.hash,
    dest: paths.shared('assets', 'objects', o.hash.slice(0, 2), o.hash),
    size: o.size,
  }));
  await downloadMany(assetTasks, (d, t) => onProgress?.('Downloading sounds & textures', d, t), 32);

  let gameAssets = paths.shared('assets');
  if (index.virtual || index.map_to_resources) {
    const target = index.map_to_resources ? paths.instance('resources') : paths.shared('assets', 'virtual', ai.id);
    for (const [name, o] of objs) {
      const dest = path.join(target, name);
      if (!fs.existsSync(dest)) {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(paths.shared('assets', 'objects', o.hash.slice(0, 2), o.hash), dest);
      }
    }
    gameAssets = target;
  }

  // natives
  onProgress?.('Unpacking natives', 0, 1);
  const nativesDir = paths.shared('versions', id, 'natives');
  fs.mkdirSync(nativesDir, { recursive: true });
  for (const l of libs.filter(x => x.native)) {
    const zip = new AdmZip(paths.shared('libraries', l.path));
    for (const e of zip.getEntries()) {
      if (e.isDirectory || e.entryName.startsWith('META-INF')) continue;
      if (!OS.libs.test(e.entryName)) continue;
      if (ARCH !== 'x86' && /\/x86\//.test(e.entryName)) continue;
      if (ARCH !== 'arm64' && /\/arm64\//.test(e.entryName)) continue;
      const dest = path.join(nativesDir, path.basename(e.entryName));
      if (!fs.existsSync(dest)) fs.writeFileSync(dest, e.getData());
    }
  }
  onProgress?.('Unpacking natives', 1, 1);

  return { version: v, libs, jarPath, nativesDir, logArg, gameAssets };
}

// ───────────────────────── loaders ─────────────────────────

async function installFabricLike(kind, mc, loaderVersion) {
  const meta = kind === 'quilt'
    ? `https://meta.quiltmc.org/v3/versions/loader/${mc}/${loaderVersion}/profile/json`
    : `https://meta.fabricmc.net/v2/versions/loader/${mc}/${loaderVersion}/profile/json`;
  const profile = await fetchJson(meta);
  const file = versionJsonPath(profile.id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(profile, null, 2));
  return profile.id;
}

function runInstaller(java, jar, args, onLog) {
  return new Promise((resolve, reject) => {
    const p = spawn(java, ['-jar', jar, ...args], { cwd: paths.temp(), windowsHide: true });
    let out = '';
    const onData = d => { out += d; d.toString().split(/\r?\n/).filter(Boolean).forEach(l => onLog?.(l)); };
    p.stdout.on('data', onData);
    p.stderr.on('data', onData);
    p.on('error', reject);
    p.on('close', code => resolve({ code, out }));
  });
}

async function installForgeLike(kind, mc, loaderVersion, javaw, onProgress, onLog) {
  let url, file;
  if (kind === 'neoforge') {
    // 1.20.1 NeoForge lived under the old "forge" artifact
    if (mc === '1.20.1') {
      const v = loaderVersion.startsWith('1.20.1-') ? loaderVersion : `1.20.1-${loaderVersion}`;
      url = `https://maven.neoforged.net/releases/net/neoforged/forge/${v}/forge-${v}-installer.jar`;
    } else {
      url = `https://maven.neoforged.net/releases/net/neoforged/neoforge/${loaderVersion}/neoforge-${loaderVersion}-installer.jar`;
    }
  } else {
    const v = loaderVersion.startsWith(mc + '-') ? loaderVersion : `${mc}-${loaderVersion}`;
    url = `https://maven.minecraftforge.net/net/minecraftforge/forge/${v}/forge-${v}-installer.jar`;
  }
  file = paths.temp(path.basename(url));
  onProgress?.(`Downloading ${kind === 'neoforge' ? 'NeoForge' : 'Forge'} installer`, 0, 1);
  await downloadFile(url, file);

  const zip = new AdmZip(file);
  const vj = zip.getEntry('version.json');
  if (!vj) throw new Error('This Forge version is too old to be installed automatically (needs 1.13+).');
  const versionJson = JSON.parse(vj.getData().toString('utf8'));
  const id = versionJson.id;

  // Already installed? The installer writes the version JSON early and builds the patched
  // game jars last, so only our own marker proves a run actually finished.
  const marker = paths.shared('versions', id, '.installed');
  if (fs.existsSync(marker) && fs.existsSync(versionJsonPath(id))) {
    try {
      const v = resolveVersion(id);
      if (libraryEntries(v).every(l => fs.existsSync(paths.shared('libraries', l.path)))) return id;
    } catch { /* reinstall */ }
  }

  const profiles = paths.shared('launcher_profiles.json');
  if (!fs.existsSync(profiles)) fs.writeFileSync(profiles, JSON.stringify({ profiles: {}, selectedProfile: '', clientToken: '' }));

  onProgress?.(`Installing ${kind === 'neoforge' ? 'NeoForge' : 'Forge'} (this takes a minute)`, 0, 1);
  const java = consoleJava(javaw);
  let flag = '--installClient';
  let res = await runInstaller(java, file, [flag, paths.shared()], onLog);
  if (res.code !== 0 && /not a recognized option|UnrecognizedOption/i.test(res.out)) {
    flag = '--install-client';
    res = await runInstaller(java, file, [flag, paths.shared()], onLog);
  }
  // one slow connection fails the whole installer; files it already has are skipped on retry
  for (let retry = 0; retry < 2 && res.code !== 0 && /failed to download/i.test(res.out); retry++) {
    onLog?.('[Launcher] A download failed, trying the installer again');
    res = await runInstaller(java, file, [flag, paths.shared()], onLog);
  }
  if (res.code !== 0) throw new Error(`Loader installer failed (exit ${res.code}). See the Console tab for details.`);
  if (!fs.existsSync(versionJsonPath(id))) throw new Error('Loader installer finished but the version was not created.');
  fs.writeFileSync(marker, '');
  return id;
}

/** Returns the version id to launch. */
async function installLoader({ mc, loader, loaderVersion }, javaw, onProgress, onLog) {
  if (!loader || loader === 'vanilla') return mc;
  if (loader === 'fabric' || loader === 'quilt') return installFabricLike(loader, mc, loaderVersion);
  if (loader === 'forge' || loader === 'neoforge') {
    await prepareVersion(mc, onProgress); // installer needs the vanilla jar present
    return installForgeLike(loader, mc, loaderVersion, javaw, onProgress, onLog);
  }
  throw new Error(`Unsupported mod loader: ${loader}`);
}

// ───────────────────────── launch ─────────────────────────

function fill(str, vars) {
  return str.replace(/\$\{([^}]+)\}/g, (m, k) => (k in vars ? vars[k] : m));
}

function collectArgs(list, features, vars) {
  const out = [];
  for (const a of list) {
    if (typeof a === 'string') out.push(fill(a, vars));
    else if (rulesAllow(a.rules, features)) {
      for (const s of [].concat(a.value)) out.push(fill(s, vars));
    }
  }
  return out;
}

function launch(prepared, { javaw, account, settings, onLog, stdio }) {
  const { version: v, libs, jarPath, nativesDir, logArg, gameAssets } = prepared;
  const cp = [];
  const seen = new Set();
  for (const l of libs) {
    if (!l.classpath) continue;
    const p = paths.shared('libraries', l.path);
    if (!seen.has(p)) { seen.add(p); cp.push(p); }
  }
  cp.push(jarPath);

  const vars = {
    natives_directory: nativesDir,
    launcher_name: 'NovasLauncher',
    launcher_version: '1.0',
    classpath: cp.join(path.delimiter),
    classpath_separator: path.delimiter,
    library_directory: paths.shared('libraries'),
    version_name: v.id,
    auth_player_name: account.name,
    game_directory: paths.instance(),
    assets_root: paths.shared('assets'),
    game_assets: gameAssets,
    assets_index_name: v.assetIndex.id,
    auth_uuid: account.uuid,
    auth_access_token: account.accessToken,
    auth_session: account.accessToken,
    auth_xuid: account.xuid || '0',
    clientid: '',
    user_type: 'msa',
    user_properties: '{}',
    version_type: v.type || 'release',
    resolution_width: String(settings.width || 1280),
    resolution_height: String(settings.height || 720),
  };
  const features = { has_custom_resolution: !settings.fullscreen && !!settings.width };

  const jvm = [`-Xmx${settings.ram}M`, `-Xms${Math.min(1024, settings.ram)}M`];
  jvm.push(...(settings.jvmArgs || '').split(/\s+/).filter(Boolean));
  if (logArg) jvm.push(logArg);
  if (v.arguments?.jvm?.length) jvm.push(...collectArgs(v.arguments.jvm, features, vars));
  else jvm.push(`-Djava.library.path=${nativesDir}`, '-cp', vars.classpath);

  let game;
  if (v.arguments?.game?.length) game = collectArgs(v.arguments.game, features, vars);
  else game = (v.minecraftArguments || '').split(' ').filter(Boolean).map(s => fill(s, vars));
  if (!v.arguments && features.has_custom_resolution) game.push('--width', vars.resolution_width, '--height', vars.resolution_height);
  if (settings.fullscreen) game.push('--fullscreen');

  const args = [...jvm, v.mainClass, ...game];
  onLog?.(`[Launcher] Starting ${v.id} with ${javaw}`);
  // Detached, so closing the launcher leaves the game running (see core/session.js).
  const child = spawn(javaw, args, { cwd: paths.instance(), windowsHide: false, detached: true, stdio });
  child.unref();
  return child;
}

/** Vanilla's log config prints log4j XML events; turn them back into readable lines. */
function log4jParser(onLog) {
  let buf = '';
  const unC = s => s.replace(/^<!\[CDATA\[|\]\]>$/g, '');
  return chunk => {
    buf += chunk.toString();
    for (;;) {
      const start = buf.indexOf('<log4j:Event');
      if (start === -1) {
        // plain text output (no XML layout) — flush complete lines
        const nl = buf.lastIndexOf('\n');
        if (nl === -1) return;
        buf.slice(0, nl).split(/\r?\n/).filter(l => l.trim()).forEach(l => onLog?.(l));
        buf = buf.slice(nl + 1);
        return;
      }
      if (start > 0) {
        buf.slice(0, start).split(/\r?\n/).filter(l => l.trim()).forEach(l => onLog?.(l));
        buf = buf.slice(start);
      }
      const end = buf.indexOf('</log4j:Event>');
      if (end === -1) return;
      const ev = buf.slice(0, end);
      buf = buf.slice(end + '</log4j:Event>'.length);
      const attr = n => (ev.match(new RegExp(`${n}="([^"]*)"`)) || [])[1] || '';
      const msg = unC((ev.match(/<log4j:Message>([\s\S]*?)<\/log4j:Message>/) || [])[1] || '');
      const thr = unC((ev.match(/<log4j:Throwable>([\s\S]*?)<\/log4j:Throwable>/) || [])[1] || '');
      const time = new Date(+attr('timestamp')).toLocaleTimeString([], { hour12: false });
      const logger = attr('logger').split('.').pop();
      onLog?.(`[${time}] [${attr('thread')}/${attr('level')}] [${logger}]: ${msg}`);
      if (thr) thr.split(/\r?\n/).filter(Boolean).forEach(l => onLog?.(l));
    }
  };
}

module.exports = { ensureVanillaJson, resolveVersion, prepareVersion, installLoader, launch, log4jParser };
