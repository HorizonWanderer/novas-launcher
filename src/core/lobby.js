// Who's by the campfire. "Online" means on the Minecraft server: the first entry in the game's
// Multiplayer list (servers.dat) is pinged with the standard status request. Everyone it has ever
// reported is remembered in roster.json, so they can still sit by the fire while they're away.
const fs = require('fs');
const net = require('net');
const path = require('path');
const dns = require('dns').promises;
const paths = require('./paths');

const rosterFile = () => path.join(paths.root(), 'roster.json');
const SEATS = 12;                      // what fits round the fire in the 3D scene
const LOGS = 6;                        // sleepers take more room, so fewer of them when it's busy
const SKIN_TTL = 60 * 60 * 1000;
const RECENT = 5 * 60 * 1000;

/** Address of the first server in an (uncompressed NBT) servers.dat, or null. */
function serverAddress(file = paths.instance('servers.dat')) {
  let buf, pos = 0;
  try { buf = fs.readFileSync(file); } catch { return null; }
  const take = n => { if (pos + n > buf.length) throw new Error('truncated'); pos += n; return pos - n; };
  const u8 = () => buf.readUInt8(take(1));
  const i32 = () => buf.readInt32BE(take(4));
  const str = () => { const n = buf.readUInt16BE(take(2)); const at = take(n); return buf.toString('utf8', at, at + n); };
  const read = type => {
    if (type === 8) return str();
    if (type === 9) { const t = u8(), n = i32(); return Array.from({ length: Math.max(0, n) }, () => read(t)); }
    if (type === 10) {
      const o = {};
      for (let t; (t = u8());) { const name = str(); o[name] = read(t); }
      return o;
    }
    const fixed = { 1: 1, 2: 2, 3: 4, 4: 8, 5: 4, 6: 8 }[type];
    if (fixed) { take(fixed); return null; }
    const width = { 7: 1, 11: 4, 12: 8 }[type];
    if (!width) throw new Error('bad tag');
    take(i32() * width);
    return null;
  };
  try {
    const type = u8(); str();
    return read(type).servers?.[0]?.ip?.trim() || null;
  } catch { return null; }
}

const varint = n => {
  const out = [];
  do { const b = n & 127; n >>>= 7; out.push(n ? b | 128 : b); } while (n);
  return Buffer.from(out);
};
/** [value, nextOffset], or null if the buffer doesn't hold the whole number yet. */
const readVarint = (buf, at) => {
  for (let value = 0, shift = 0; at < buf.length && shift < 35; shift += 7) {
    const b = buf[at++];
    value |= (b & 127) << shift;
    if (!(b & 128)) return [value, at];
  }
  return null;
};
const packet = (...parts) => { const body = Buffer.concat(parts); return Buffer.concat([varint(body.length), body]); };

async function resolve(address) {
  const m = /^\[?([^\]]+?)\]?(?::(\d+))?$/.exec(address);
  const host = m?.[1] || address;
  if (m?.[2]) return { host, port: Number(m[2]) };
  try {
    const [srv] = await dns.resolveSrv(`_minecraft._tcp.${host}`);
    if (srv) return { host: srv.name, port: srv.port };
  } catch { /* no SRV record */ }
  return { host, port: 25565 };
}

/** Server List Ping: the same request the Multiplayer screen makes. */
async function ping(address, timeout = 6000) {
  const { host, port } = await resolve(address);
  return new Promise((done, fail) => {
    let buf = Buffer.alloc(0);
    const socket = net.connect({ host, port }, () => {
      const name = Buffer.from(host);
      const p = Buffer.alloc(2);
      p.writeUInt16BE(port);
      socket.write(packet(varint(0), varint(767), varint(name.length), name, p, varint(1)));
      socket.write(packet(varint(0)));
    });
    const end = (err, value) => { clearTimeout(timer); socket.destroy(); if (err) fail(err); else done(value); };
    const timer = setTimeout(() => end(new Error('Server ping timed out')), timeout);
    socket.on('error', e => end(e));
    socket.on('close', () => end(new Error('Server closed the connection')));
    socket.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      if (buf.length > 4 * 1024 * 1024) return end(new Error('Server reply is too large'));
      const length = readVarint(buf, 0);
      if (!length || buf.length < length[1] + length[0]) return;
      try {
        const id = readVarint(buf, length[1]);
        const size = readVarint(buf, id[1]);
        end(null, JSON.parse(buf.toString('utf8', size[1], size[1] + size[0])));
      } catch (e) { end(e); }
    });
  });
}

const plainId = id => String(id || '').replace(/-/g, '').toLowerCase();
// Anonymous and fake sample entries (server ads, hidden players) fail these checks.
const isPlayer = p => /^[0-9a-f]{32}$/.test(p.uuid) && !/^0+$/.test(p.uuid) && /^\w{1,16}$/.test(p.name);

function loadRoster() {
  try { return JSON.parse(fs.readFileSync(rosterFile(), 'utf8')); } catch { return {}; }
}

async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

/** The renderer can't fetch (CSP) and WebGL needs same-origin pixels, so skins travel as data URLs. */
async function fetchSkin(uuid) {
  const profile = await getJson(`https://sessionserver.mojang.com/session/minecraft/profile/${uuid}`);
  const prop = profile.properties?.find(p => p.name === 'textures');
  const skin = prop && JSON.parse(Buffer.from(prop.value, 'base64').toString()).textures?.SKIN;
  if (!skin) return { skin: null, slim: false };
  const url = new URL(skin.url);
  if (url.hostname !== 'textures.minecraft.net') throw new Error('Unexpected skin host');
  url.protocol = 'https:';
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const png = Buffer.from(await r.arrayBuffer());
  return { skin: 'data:image/png;base64,' + png.toString('base64'), slim: skin.metadata?.model === 'slim' };
}

async function look(me) {
  const roster = loadRoster();
  const now = Date.now();
  const address = serverAddress();
  let status = address ? 'ok' : 'none';
  let sample = [], count = 0, max = 0;
  if (address) {
    try {
      const reply = await ping(address);
      count = reply.players?.online || 0;
      max = reply.players?.max || 0;
      sample = (reply.players?.sample || []).map(p => ({ uuid: plainId(p.id), name: String(p.name) })).filter(isPlayer);
    } catch { status = 'unreachable'; }
  }

  const online = new Set();
  for (const p of sample) {
    online.add(p.uuid);
    roster[p.uuid] = { ...roster[p.uuid], name: p.name, lastSeen: now };
  }
  // A busy server only names some of its players, so don't send the rest to sleep straight away.
  if (count > sample.length) {
    for (const [uuid, p] of Object.entries(roster)) if (now - p.lastSeen < RECENT) online.add(uuid);
  }
  const myId = me && plainId(me.uuid);
  if (myId) roster[myId] = { lastSeen: 0, ...roster[myId], name: me.name };

  const rank = uuid => (uuid === myId ? 2 : online.has(uuid) ? 1 : 0);
  const everyone = Object.keys(roster).sort((a, b) => rank(b) - rank(a) || roster[b].lastSeen - roster[a].lastSeen);
  const awake = everyone.filter(rank).slice(0, SEATS), asleep = everyone.filter(id => !rank(id));
  const seated = [...awake, ...asleep.splice(0, Math.min(SEATS - awake.length, awake.length > 4 ? 4 : LOGS))];

  await Promise.all(seated.map(async uuid => {
    const p = roster[uuid];
    if (p.skinAt && now - p.skinAt < SKIN_TTL) return;
    try { Object.assign(p, await fetchSkin(uuid), { skinAt: now }); }
    catch { /* offline or rate limited: keep the old skin and try again next time */ }
  }));
  // a skin changed in the launcher counts at once; Mojang's public copy lags behind
  if (worn && roster[worn.uuid] && Date.now() - worn.skinAt < SKIN_TTL) {
    const { uuid, ...look } = worn;
    Object.assign(roster[uuid], look);
  }
  fs.writeFileSync(rosterFile(), JSON.stringify(roster));

  return {
    status, count, max,
    more: asleep.length, // the ones without a seat
    players: seated.map(uuid => ({
      uuid,
      name: roster[uuid].name,
      skin: roster[uuid].skin || null,
      slim: !!roster[uuid].slim,
      lastSeen: roster[uuid].lastSeen,
      me: uuid === myId,
      // you have the launcher open, so you're at the fire whether or not you're in game
      online: uuid === myId || online.has(uuid),
    })),
  };
}

let worn = null;
/** Remember the skin just put on, so the camper by the fire changes clothes straight away. */
function setSkin(uuid, skin, slim) { worn = { uuid: plainId(uuid), skin, slim: !!slim, skinAt: Date.now() }; }

let pending = null;
/** One look at a time; callers that arrive meanwhile share it. */
const get = me => (pending ||= look(me).finally(() => { pending = null; }));

module.exports = { get, ping, resolve, serverAddress, setSkin };
