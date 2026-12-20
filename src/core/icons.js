// Pictures of vanilla items, taken from the Minecraft jar that's already on this computer.
const fs = require('fs');
const AdmZip = require('adm-zip');

const found = new Map(); // 'minecraft:diamond' -> data URL, or null if there's no flat picture of it

/** Items first (a clock has many, and an enchanted golden apple borrows the plain one's). Blocks have no picture of their own, so one of their sides stands in. */
const places = name => [`item/${name}`, `item/${name}_00`, `item/${name}_standby`, `item/${name.replace(/^enchanted_/, '')}`,
  `block/${name}`, `block/${name}_front`, `block/${name}_side`, `block/${name}_top`]
  .map(p => `assets/minecraft/textures/${p}.png`);

/** ids: item ids as the server names them. Answers { id: data URL } for the ones it has. */
function get(ids, jar) {
  const wanted = [...new Set(ids)].filter(id => typeof id === 'string' && /^minecraft:[a-z0-9_]{1,80}$/.test(id)).slice(0, 200);
  const missing = wanted.filter(id => !found.has(id));
  if (missing.length && fs.existsSync(jar)) {
    const zip = new AdmZip(jar); // 26 MB, so it isn't kept open
    for (const id of missing) {
      const entry = places(id.slice('minecraft:'.length)).map(p => zip.getEntry(p)).find(Boolean);
      found.set(id, entry ? 'data:image/png;base64,' + entry.getData().toString('base64') : null);
    }
  }
  return Object.fromEntries(wanted.filter(id => found.get(id)).map(id => [id, found.get(id)]));
}

module.exports = { get };
