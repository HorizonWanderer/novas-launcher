const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const paths = require('./paths');
const { downloadFile } = require('./download');

// Temurin doesn't ship a JRE for every major; bump to the nearest LTS that does.
function normalizeMajor(major) {
  if (major <= 8) return 8;
  if (major <= 11) return 11;
  if (major <= 17) return 17;
  if (major <= 21) return 21;
  return major;
}

function findJavaw(dir) {
  if (!fs.existsSync(dir)) return null;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.name.toLowerCase() === 'javaw.exe' && path.basename(d).toLowerCase() === 'bin') return p;
    }
  }
  return null;
}

/** Ensure a Java runtime for the given major version exists; returns path to javaw.exe. */
async function ensureJava(requiredMajor, onStatus) {
  const major = normalizeMajor(requiredMajor || 8);
  const dir = paths.runtime(`java-${major}`);
  const existing = findJavaw(dir);
  if (existing) return existing;

  onStatus?.(`Downloading Java ${major} runtime…`);
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x64';
  const url = `https://api.adoptium.net/v3/binary/latest/${major}/ga/windows/${arch}/jre/hotspot/normal/eclipse`;
  const zipPath = paths.temp(`java-${major}.zip`);
  await downloadFile(url, zipPath, { force: true });

  onStatus?.(`Unpacking Java ${major}…`);
  fs.rmSync(dir, { recursive: true, force: true });
  new AdmZip(zipPath).extractAllTo(dir, true);
  fs.rmSync(zipPath, { force: true });

  const javaw = findJavaw(dir);
  if (!javaw) throw new Error(`Java ${major} downloaded but javaw.exe was not found`);
  return javaw;
}

/** javaw.exe can't print to a console; use java.exe for running installers. */
const consoleJava = javaw => javaw.replace(/javaw\.exe$/i, 'java.exe');

module.exports = { ensureJava, consoleJava };
