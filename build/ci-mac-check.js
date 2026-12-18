// CI only: exercises the Java download and game-file setup on a real Mac (no sign-in, no game window).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const paths = require('../src/core/paths');

(async () => {
  paths.init(fs.mkdtempSync(path.join(os.tmpdir(), 'nova-ci-')));
  const minecraft = require('../src/core/minecraft');
  const { ensureJava } = require('../src/core/java');

  const vanilla = await minecraft.ensureVanillaJson('1.20.1');
  const java = await ensureJava(vanilla.javaVersion.majorVersion);
  execFileSync(java, ['-version'], { stdio: 'inherit' });

  const { nativesDir } = await minecraft.prepareVersion('1.20.1');
  const natives = fs.readdirSync(nativesDir);
  if (!natives.some(f => f.endsWith('.dylib'))) throw new Error(`No Mac natives unpacked: ${natives}`);
  // every native must be built for this Mac's chip, or the game can't load it
  const chip = process.arch === 'arm64' ? 'arm64' : 'x86_64';
  for (const f of natives) {
    const info = execFileSync('file', [path.join(nativesDir, f)]).toString();
    if (!info.includes(chip)) throw new Error(`${f} is not built for ${chip}: ${info}`);
  }
  console.log(`::notice::Java and ${natives.length} ${chip} natives are ready`);
})().catch(e => {
  console.log(`::error::${e.message.replace(/\r?\n/g, ' ')}`);
  process.exit(1);
});
