// The single modpack this launcher is wired to. Everyone who runs the launcher
// gets whatever .mrpack or .zip is attached to the PACK_TAG release of this GitHub
// repo (or, if there is no such release, committed to PACK_DIR); publishing a new
// file there updates all clients on next launch.
module.exports = {
  PACK_REPO: process.env.NOVA_PACK_REPO || 'HorizonWanderer/novas-launcher',
  PACK_DIR: 'pack',
  // Must stay a *pre-release* on GitHub, or it would hide the launcher's own updates.
  PACK_TAG: 'modpack',
  // A plain zip of a game folder doesn't say what it runs on. A nova-pack.json
  // inside the zip ({ name, version, minecraft, loader, loaderVersion }) overrides these.
  PACK_DEFAULTS: { minecraft: '1.21.1', loader: 'neoforge', loaderVersion: '21.1.268' },
  PACK_NAME: 'Cheese Man One Year',
};
