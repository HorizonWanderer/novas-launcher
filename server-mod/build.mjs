// Builds the server mod into server-mod/build/novachat-<version>.jar.
//
//   node server-mod/build.mjs
//
// Needs a Java 21 compiler and, to compile against, the libraries of a NeoForge 21.1 install: by
// default the ones Nova's Launcher downloaded (NOVA_LIBS to use others). The compiler is either a
// JDK (JAVA_HOME or NOVA_JDK), or the small Eclipse compiler jar in NOVA_ECJ, which runs on the
// Java the launcher already has.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const AdmZip = createRequire(import.meta.url)('adm-zip');
const libs = process.env.NOVA_LIBS || path.join(process.env.APPDATA || '', '.novas-launcher', 'shared', 'libraries');
const jdk = process.env.NOVA_JDK || process.env.JAVA_HOME;
const exe = name => (process.platform === 'win32' ? name + '.exe' : name);
const javac = jdk ? path.join(jdk, 'bin', exe('javac')) : 'javac';
const ecj = process.env.NOVA_ECJ;

/** The launcher's own Java, for running the Eclipse compiler. */
function launcherJava() {
  const home = path.join(process.env.APPDATA || '', '.novas-launcher', 'runtime', 'java-21');
  const found = fs.existsSync(home) && fs.readdirSync(home).map(d => path.join(home, d, 'bin', exe('java'))).find(f => fs.existsSync(f));
  return found || 'java';
}

const walk = dir => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap(e => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

if (!fs.existsSync(libs)) throw new Error(`No libraries at ${libs}. Press Play once in the launcher, or set NOVA_LIBS.`);
// NeoForge's patched Minecraft classes have to win over the plain ones
const jars = walk(libs).filter(f => f.endsWith('.jar'))
  .sort((a, b) => Number(/neoforge-.*-(client|server)\.jar$/.test(b)) - Number(/neoforge-.*-(client|server)\.jar$/.test(a)));

const out = path.join(here, 'build');
const classes = path.join(out, 'classes');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(classes, { recursive: true });

const quote = s => '"' + s.replace(/\\/g, '/') + '"';
const args = path.join(out, 'javac.args');
fs.writeFileSync(args, [
  // the Eclipse compiler reads the running Java's own classes, which a JRE can offer without --release
  ...(ecj ? ['-source', '21', '-target', '21'] : ['--release', '21']), '-proc:none', '-encoding', 'utf-8',
  '-d', quote(classes),
  '-cp', quote(jars.join(path.delimiter)),
  ...walk(path.join(here, 'src', 'main', 'java')).map(quote),
].join('\n'));
execFileSync(ecj ? launcherJava() : javac, ecj ? ['-jar', ecj, '@' + args] : ['@' + args], { stdio: 'inherit' });

const resources = path.join(here, 'src', 'main', 'resources');
const version = /version\s*=\s*"([^"]+)"/.exec(fs.readFileSync(path.join(resources, 'META-INF', 'neoforge.mods.toml'), 'utf8'))[1];
const zip = new AdmZip();
for (const root of [classes, resources]) {
  for (const file of walk(root)) zip.addFile(path.relative(root, file).replace(/\\/g, '/'), fs.readFileSync(file));
}
const jar = path.join(out, `novachat-${version}.jar`);
zip.writeZip(jar);
console.log('Built', jar);
