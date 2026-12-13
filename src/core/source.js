// The single modpack this launcher is wired to. Everyone who runs the launcher
// gets whatever .mrpack (or CurseForge .zip) is committed to PACK_DIR in this
// GitHub repo; publishing a new file there updates all clients on next launch.
module.exports = {
  PACK_REPO: process.env.NOVA_PACK_REPO || 'HorizonWanderer/novas-launcher',
  PACK_DIR: 'pack',
  PACK_NAME: 'Cheese Man One Year',
};
