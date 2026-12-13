const path = require('path');
const fs = require('fs');

let ROOT = null;

function init(userDataDir) {
  ROOT = userDataDir;
  for (const d of [shared(), runtime(), instance(), clientMods(), packDir(), temp()]) {
    fs.mkdirSync(d, { recursive: true });
  }
}

const root = () => ROOT;
const shared = (...p) => path.join(ROOT, 'shared', ...p);       // versions / libraries / assets
const runtime = (...p) => path.join(ROOT, 'runtime', ...p);     // bundled Java runtimes
const instance = (...p) => path.join(ROOT, 'instance', ...p);   // the game directory
const clientMods = (...p) => path.join(ROOT, 'client-mods', ...p);
const packDir = (...p) => path.join(ROOT, 'pack', ...p);
const temp = (...p) => path.join(ROOT, 'temp', ...p);

/** Convert a maven coordinate (group:artifact:version[:classifier][@ext]) into a relative path. */
function mavenPath(name) {
  let ext = 'jar';
  if (name.includes('@')) {
    [name, ext] = name.split('@');
  }
  const [group, artifact, version, classifier] = name.split(':');
  const file = `${artifact}-${version}${classifier ? '-' + classifier : ''}.${ext}`;
  return path.posix.join(...group.split('.'), artifact, version, file);
}

module.exports = { init, root, shared, runtime, instance, clientMods, packDir, temp, mavenPath };
