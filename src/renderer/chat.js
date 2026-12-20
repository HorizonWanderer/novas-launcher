// The Chat page. The connection lives in main (core/chat.js); this draws what it hears.
// Uses $, call, toast, colorFor, account, doLogin from app.js and campfire.skinFor from lobby.js.
(() => {
  const logEl = $('#chatLog'), input = $('#chatInput'), sendBtn = $('#chatSend');
  let messages = [], status = 'off', detail = '';

  const time = at => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const node = (tag, className, text) => {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined) n.textContent = text;
    return n;
  };

  function head(uuid, name) {
    const skin = window.campfire?.skinFor(uuid);
    if (skin) {
      const canvas = node('canvas', 'chat-head');
      canvas.setAttribute('aria-hidden', 'true');
      window.skinPage.drawHead(canvas, skin).catch(() => {});
      return canvas;
    }
    const h = node('i', 'chat-head', (name || '?')[0].toUpperCase());
    h.setAttribute('aria-hidden', 'true');
    h.style.background = colorFor(name || '?');
    return h;
  }

  // everything here came from the server or other players, so it only ever goes in as text
  function row(m) {
    if (m.kind !== 'chat' && m.kind !== 'launcher') {
      const line = node('div', 'chat-event ' + m.kind, m.text);
      line.append(node('time', '', time(m.at)));
      return line;
    }
    const line = node('div', 'chat-line');
    const who = node('div', 'chat-who');
    const name = node('b', '', m.name);
    name.style.color = colorFor(m.name);
    who.append(name);
    if (m.kind === 'launcher') who.append(node('span', 'tag local', 'LAUNCHER'));
    who.append(node('time', '', time(m.at)));
    const body = node('div', 'chat-body');
    body.append(who, node('div', 'chat-text', m.text));
    line.append(head(m.uuid, m.name), body);
    return line;
  }

  const nearBottom = () => logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 80;
  const toBottom = () => { logEl.scrollTop = logEl.scrollHeight; };
  const open = () => $('#view-chat').classList.contains('active');
  const unread = on => badge('#chatDot', on);

  // why there's nothing to show, in plain words
  const WHY = {
    off: ['Chat is starting up…'],
    signedout: ['Sign in with Microsoft to chat with the server.'],
    noserver: ["Add your server to Minecraft's Multiplayer list, then chat shows up here."],
    connecting: ['Connecting to the server…'],
    nomod: ["The server doesn't have launcher chat yet.", 'Whoever runs it needs to put the Nova Chat mod (novachat jar) in its mods folder and restart it.'],
    offline: ["Can't reach the server.", 'Chat comes back by itself when the server does.'],
    refused: ["The server didn't let you in."],
    error: ['Chat hit a problem.'],
    online: ['Nothing has been said yet. Say hello!'],
  };

  function empty() {
    const [title, more] = WHY[status] || WHY.error;
    const box = node('div', 'empty');
    box.append(node('b', '', title));
    const extra = detail || more;
    if (extra && extra !== title) box.append(node('div', '', extra));
    return box;
  }

  function renderLog() {
    logEl.replaceChildren(...(messages.length ? messages.map(row) : [empty()]));
    toBottom();
  }

  function renderStatus() {
    const online = status === 'online';
    input.disabled = sendBtn.disabled = !online;
    input.placeholder = online ? 'Message the server…' : (WHY[status] || WHY.error)[0];
    $('#chatState').textContent = online ? 'Connected. What you write shows up in the game.' : detail || (WHY[status] || WHY.error)[0];
    $('#chatState').dataset.status = status;
    $('#chatRetry').hidden = online || status === 'signedout' || status === 'connecting';
    $('#chatLogin').hidden = status !== 'signedout';
    if (!messages.length) renderLog();
  }

  function renderPeople({ game, launcher }) {
    const inGame = new Set(game.map(p => p.uuid));
    const list = (id, people, none) => {
      $(id).replaceChildren(...(people.length ? people.map(p => {
        const li = node('li');
        li.append(head(p.uuid, p.name), node('span', '', p.name));
        return li;
      }) : [node('li', 'muted', none)]));
    };
    list('#chatGame', game, 'Nobody');
    list('#chatLauncher', launcher.filter(p => !inGame.has(p.uuid)), 'Nobody else');
    $('#chatGameCount').textContent = game.length;
  }

  function onChange(c) {
    if (c.type === 'status') { status = c.status; detail = c.detail; renderStatus(); }
    else if (c.type === 'players') renderPeople(c);
    else if (c.type === 'history') { messages = [...c.messages]; renderLog(); }
    else if (c.type === 'notice') toast(c.text, 'warn', 'Chat');
    else if (c.type === 'message') {
      const stick = nearBottom();
      if (!messages.length) logEl.replaceChildren();
      messages.push(c.message);
      logEl.append(row(c.message));
      if (messages.length > 200) { messages.shift(); logEl.firstChild?.remove(); }
      if (stick) toBottom();
      const spoken = c.message.kind === 'chat' || c.message.kind === 'launcher';
      if (!open() && spoken && c.message.name !== account?.name) unread(true);
    }
  }

  $('#chatForm').onsubmit = async e => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    try {
      await call('chat:say', text);
      input.value = '';
    } catch (err) { toast(err.message, 'warn', 'Chat'); }
  };
  $('#chatRetry').onclick = () => call('chat:retry');
  $('#chatLogin').onclick = () => doLogin().catch(() => {});
  addEventListener('view', e => {
    if (e.detail !== 'chat') return;
    unread(false);
    renderLog(); // heads may have arrived since these lines did
    if (!input.disabled) input.focus();
  });

  // the Bounties page draws players the same way
  window.chatParts = { node, head };

  api.on('chat', onChange);
  call('chat:get').then(s => {
    status = s.status; detail = s.detail; messages = s.messages;
    renderStatus(); renderLog(); renderPeople(s);
  });
})();
