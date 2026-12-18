const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const AdmZip = require('adm-zip');
const paths = require('./paths');
const { downloadFile } = require('./download');

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';
const GAME_BIN = IS_WIN ? 'javaw.exe' : 'java'; // javaw has no console window on Windows

// Temurin doesn't ship a JRE for every major; bump to the nearest LTS that does.
function normalizeMajor(major) {
  if (major <= 8) return 8;
  if (major <= 11) return 11;
  if (major <= 17) return 17;
  if (major <= 21) return 21;
  return major;
}

function findJava(dir) {
  if (!fs.existsSync(dir)) return null;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.name.toLowerCase() === GAME_BIN && path.basename(d).toLowerCase() === 'bin') return p;
    }
  }
  return null;
}

/** Ensure a Java runtime for the given major version exists; returns the path to javaw.exe (java on mac/linux). */
async function ensureJava(requiredMajor, onStatus) {
  const major = normalizeMajor(requiredMajor || 8);
  const dir = paths.runtime(`java-${major}`);
  const existing = findJava(dir);
  if (existing) return existing;

  onStatus?.(`Downloading Java ${major} runtime…`);
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x64';
  const os = IS_WIN ? 'windows' : IS_MAC ? 'mac' : 'linux';
  const url = `https://api.adoptium.net/v3/binary/latest/${major}/ga/${os}/${arch}/jre/hotspot/normal/eclipse`;
  const archive = paths.temp(`java-${major}${IS_WIN ? '.zip' : '.tar.gz'}`);
  await downloadFile(url, archive, { force: true });

  onStatus?.(`Unpacking Java ${major}…`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  if (IS_WIN) new AdmZip(archive).extractAllTo(dir, true);
  else execFileSync('tar', ['-xzf', archive, '-C', dir]); // tar keeps the executable bits
  fs.rmSync(archive, { force: true });

  const java = findJava(dir);
  if (!java) throw new Error(`Java ${major} downloaded but ${GAME_BIN} was not found`);
  return java;
}

/** javaw.exe can't print to a console; use java.exe for running installers. */
const consoleJava = javaw => (IS_WIN ? javaw.replace(/javaw\.exe$/i, 'java.exe') : javaw);

module.exports = { ensureJava, consoleJava };
