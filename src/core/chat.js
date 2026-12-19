// Server chat without being in the game. The Nova Chat mod (see server-mod/) listens on the
// Minecraft server's own port, so there is nothing extra to open or forward.
//
// Signing in works like joining the server does: we pick a secret, tell Mojang we are about to use
// it, and the server asks Mojang whether that really happened. Your login token only ever goes to
// Mojang. Everything after that is encrypted with the secret.
//
// Wire format: 'NOVACHAT1\n', then frames of [uint32 length][JSON]. server-mod's ChatSession.java
// is the other end; change them together.
const net = require('net');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const MAGIC = 'NOVACHAT1\n';
const MAX_FRAME = 1024 * 1024;
const KEEP = 200;
const HELLO_TIMEOUT = 8000;
const AUTH_TIMEOUT = 20000;
const PING_EVERY = 25000;
const SILENCE_LIMIT = 70000;

const sha256 = (...parts) => parts.reduce((h, p) => h.update(p), crypto.createHash('sha256')).digest();

/** Java's `new BigInteger(digest).toString(16)`, which is how Minecraft writes these hashes. */
function javaHex(buf) {
  let n = BigInt('0x' + buf.toString('hex'));
  if (buf[0] & 0x80) n -= 1n << BigInt(buf.length * 8);
  return n.toString(16);
}

/** The id both sides give Mojang. Ours starts differently from Minecraft's, so it can't log in to a game. */
const joinHash = (secret, publicKey) => javaHex(crypto.createHash('sha1').update('nova-chat\0').update(secret).update(sha256(publicKey)).digest());

const iv = n => { const b = Buffer.alloc(12); b.writeBigUInt64BE(n, 4); return b; };
function seal(key, n, plain) {
  const c = crypto.createCipheriv('aes-256-gcm', key, iv(n));
  return Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
}
function unseal(key, n, data) {
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv(n));
  d.setAuthTag(data.subarray(data.length - 16));
  return Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]);
}

const frame = body => { const head = Buffer.alloc(4); head.writeUInt32BE(body.length); return Buffer.concat([head, body]); };

async function mojangJoin(accessToken, uuid, serverId) {
  const r = await fetch('https://sessionserver.mojang.com/session/minecraft/join', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accessToken, selectedProfile: uuid.replace(/-/g, ''), serverId }),
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(r.status === 429 ? 'Mojang is busy. Trying again shortly.' : `Mojang rejected the sign-in (HTTP ${r.status}).`);
}

/**
 * options:
 *   target()  -> Promise<{host, port} | null>: the server to talk to
 *   account() -> {name, uuid} | null
 *   token()   -> Promise<{accessToken}>
 *   join(accessToken, uuid, serverId): tells Mojang (replaced in tests)
 * Emits 'change' with { type: 'status' | 'message' | 'history' | 'players', ... }.
 */
function createChat({ target, account, token, join = mojangJoin, retry = [5000, 10000, 20000, 40000, 60000], ping = PING_EVERY, silence = SILENCE_LIMIT }) {
  const events = new EventEmitter();
  let socket = null, send = null, timer = null, attempts = 0, generation = 0, running = false;
  const state = { status: 'off', detail: '', messages: [], game: [], launcher: [] };

  function setStatus(status, detail = '') {
    if (state.status === status && state.detail === detail) return;
    state.status = status; state.detail = detail;
    events.emit('change', { type: 'status', status, detail });
  }
  function setPlayers(game = [], launcher = []) {
    state.game = game; state.launcher = launcher;
    events.emit('change', { type: 'players', game, launcher });
  }

  function drop() {
    generation++;
    clearTimeout(timer); timer = null;
    send = null;
    socket?.destroy(); socket = null;
    if (state.game.length || state.launcher.length) setPlayers();
  }

  function again(delay) {
    clearTimeout(timer);
    if (!running) return;
    const wait = delay ?? retry[Math.min(attempts++, retry.length - 1)];
    timer = setTimeout(connect, wait);
  }

  async function connect() {
    drop();
    if (!running) return;
    const mine = generation;
    const me = account();
    if (!me) return setStatus('signedout');
    let where;
    try { where = await target(); } catch { where = null; }
    if (mine !== generation) return;
    if (!where) { setStatus('noserver'); return again(30000); }
    if (state.status !== 'nomod' && state.status !== 'refused') setStatus('connecting');

    let buf = Buffer.alloc(0), stage = 'hello', keys = null, sent = 0n, received = 0n;
    let heard = Date.now(), watchdog = null, pinger = null, settled = false;
    const s = net.connect({ host: where.host, port: where.port });
    socket = s;

    // every way of ending goes through here, once
    const finish = (status, detail, delay) => {
      if (settled) return;
      settled = true;
      clearTimeout(watchdog); clearInterval(pinger);
      s.destroy();
      if (mine !== generation) return;
      send = null; socket = null;
      setPlayers();
      setStatus(status, detail);
      again(delay);
    };
    const expect = (ms, status, detail, delay) => { clearTimeout(watchdog); watchdog = setTimeout(() => finish(status, detail, delay), ms); };

    expect(HELLO_TIMEOUT, 'offline', "Can't reach the server.");
    s.on('connect', () => {
      s.write(MAGIC);
      // a server without the mod just waits for the rest of what it takes to be a Minecraft packet
      expect(HELLO_TIMEOUT, 'nomod', '', 60000);
    });
    s.on('error', () => finish(stage === 'ready' ? 'connecting' : 'offline', stage === 'ready' ? 'Reconnecting…' : "Can't reach the server."));
    s.on('close', () => finish(stage === 'ready' ? 'connecting' : stage === 'hello' ? 'nomod' : 'offline', stage === 'ready' ? 'Reconnecting…' : ''));

    const onMessage = msg => {
      if (msg.t === 'welcome') {
        stage = 'ready';
        attempts = 0;
        clearTimeout(watchdog);
        state.messages = (msg.history || []).slice(-KEEP);
        events.emit('change', { type: 'history', messages: state.messages });
        setPlayers(msg.game, msg.launcher);
        setStatus('online');
        send = obj => { s.write(frame(seal(keys.up, sent++, Buffer.from(JSON.stringify(obj))))); };
        pinger = setInterval(() => {
          if (Date.now() - heard > silence) return finish('connecting', 'Reconnecting…');
          send?.({ t: 'ping' });
        }, ping);
      } else if (msg.t === 'msg') {
        const m = { kind: msg.kind, name: msg.name || null, uuid: msg.uuid || null, text: String(msg.text ?? ''), at: msg.at || Date.now() };
        state.messages.push(m);
        if (state.messages.length > KEEP) state.messages.shift();
        events.emit('change', { type: 'message', message: m });
      } else if (msg.t === 'players') {
        setPlayers(msg.game, msg.launcher);
      } else if (msg.t === 'error') {
        events.emit('change', { type: 'notice', text: String(msg.message) });
      } else if (msg.t === 'bye') {
        // 'refused' means don't hammer a server that has said no
        finish(msg.refused ? 'refused' : 'error', String(msg.reason || ''), msg.refused ? 5 * 60000 : undefined);
      }
    };

    async function onHello(msg) {
      if (msg.t !== 'hello' || msg.v !== 1) return finish('error', 'This launcher and the server mod are different versions.', 5 * 60000);
      stage = 'auth';
      expect(AUTH_TIMEOUT, 'error', "The server didn't finish signing you in.");
      const der = Buffer.from(msg.key, 'base64');
      const publicKey = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
      if (!publicKey.export({ format: 'der', type: 'spki' }).equals(der)) throw new Error('Bad server key');
      const secret = crypto.randomBytes(32);
      const { accessToken } = await token();
      if (settled || mine !== generation) return;
      await join(accessToken, me.uuid, joinHash(secret, der));
      if (settled || mine !== generation) return;
      keys = { up: sha256('c2s\0', secret), down: sha256('s2c\0', secret) };
      const box = data => crypto.publicEncrypt({ key: publicKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, data).toString('base64');
      s.write(frame(Buffer.from(JSON.stringify({ t: 'auth', name: me.name, secret: box(secret), token: box(Buffer.from(msg.token, 'base64')) }))));
    }

    s.on('data', chunk => {
      heard = Date.now();
      buf = Buffer.concat([buf, chunk]);
      try {
        while (!settled && buf.length >= 4) {
          const length = buf.readUInt32BE(0);
          // before the hello, anything that isn't a small frame is not our mod talking
          if (length > (stage === 'hello' ? 4096 : MAX_FRAME)) return finish(stage === 'hello' ? 'nomod' : 'error', '', 60000);
          if (buf.length < 4 + length) break;
          const body = buf.subarray(4, 4 + length);
          buf = buf.subarray(4 + length);
          if (stage === 'hello') {
            onHello(JSON.parse(body)).catch(e => finish(e.kind === 'expired' || e.kind === 'signedout' ? 'signedout' : 'error', e.message, 60000));
          } else if (keys) {
            onMessage(JSON.parse(unseal(keys.down, received++, body)));
          }
        }
      } catch (e) { finish('error', 'The server sent something unreadable.'); }
    });
  }

  return {
    events,
    snapshot: () => ({ ...state, messages: [...state.messages] }),
    start() { if (running) return; running = true; attempts = 0; connect(); },
    stop() { running = false; drop(); setStatus('off'); },
    /** Start over, e.g. after signing in or out. */
    restart() { drop(); state.messages = []; events.emit('change', { type: 'history', messages: [] }); state.status = 'off'; running = true; attempts = 0; connect(); },
    say(text) {
      const clean = String(text ?? '').replace(/[\u0000-\u001f\u007f§]/g, ' ').trim().slice(0, 256);
      if (!clean) return;
      if (clean.startsWith('/')) throw new Error('Commands only work in the game.');
      if (!send) throw new Error("You're not connected to the server chat.");
      send({ t: 'say', text: clean });
    },
  };
}

module.exports = { createChat, joinHash, javaHex, MAGIC };
