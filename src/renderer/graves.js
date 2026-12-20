// The Graveyard page. Everyone's tombstones, and your own corpse runs: those hold coordinates, and
// the server only ever sends them to the player who died. Both arrive over the chat connection.
// Uses $, call, api, toast from app.js, chatParts from chat.js and headstone from stones.js.
(() => {
  const { node, head } = window.chatParts;
  const LOSS = ['had nothing to lose', 'lost pocket change', 'lost a modest kit', 'lost a serious kit', 'lost EVERYTHING 💀'];
  const STAMP = { RECOVERED: 'Recovered', LOST: 'Lost to the void' };
  let graves = null, runs = [], status = 'off', chosen = null;

  const day = at => new Date(at).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  const when = at => new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const ask = (what, id, more) => call('chat:grave', what, id, more).then(() => true, e => { toast(e.message, 'warn', 'Graveyard'); return false; });

  function button(className, text, act) {
    const b = node('button', className, text);
    b.type = 'button';
    b.onclick = act;
    return b;
  }

  // everything here came from the server or other players, so it only ever goes in as text

  // ───────────── the stones ─────────────

  function picture(className, src) {
    const img = node('img', className);
    img.src = src;
    img.alt = '';
    img.draggable = false;
    img.decoding = 'sync'; // no blink when the yard is drawn again
    return img;
  }

  const stamp = g => node('span', 'stamp ' + g.fate.toLowerCase(), STAMP[g.fate]);

  function stone(g) {
    const b = button('stone' + (g.id === chosen ? ' chosen' : ''), undefined, () => { chosen = g.id; render(); });
    b.dataset.id = g.id;
    b.setAttribute('aria-pressed', String(g.id === chosen));
    b.title = `${g.cause}, ${g.place}`; // a stone only has room for what's carved on one; the panel has the rest
    b.style.setProperty('--lean', `${((g.id * 29) % 7 - 3) * 0.6}deg`); // old stones settle
    const { rock, ground } = window.headstone(g.id), slab = node('span', 'stone-slab'), face = node('span', 'stone-face');
    face.append(head(g.uuid, g.name), node('b', 'stone-name' + (g.name.length > 12 ? ' long' : g.name.length > 9 ? ' mid' : ''), g.name),
      node('time', 'stone-date', day(g.at)), node('q', 'stone-epitaph', g.epitaph));
    if (STAMP[g.fate]) face.append(stamp(g));
    slab.append(picture('stone-rock', rock), face);
    b.append(slab, picture('stone-ground', ground));
    return b;
  }

  // ───────────── the one you picked ─────────────

  function comment(g, c) {
    const li = node('li'), text = node('div', 'epi-comment');
    const who = node('div', 'epi-who');
    who.append(node('b', '', c.name), node('time', 'muted small', when(c.at)));
    if (c.removable) {
      const x = button('epi-remove', '×', () => ask('uncomment', g.id, { comment: c.id }));
      x.setAttribute('aria-label', `Delete ${c.name}'s comment`);
      who.append(x);
    }
    text.append(who, node('div', 'epi-text', c.text));
    li.append(head(c.uuid, c.name), text);
    return li;
  }

  function form(label, most, action, send) {
    const f = node('form', 'epi-form'), input = node('input', 'input');
    f.autocomplete = 'off';
    input.maxLength = most;
    input.placeholder = label;
    input.setAttribute('aria-label', label);
    const go = node('button', 'btn', action);
    go.type = 'submit';
    f.append(input, go);
    f.onsubmit = async e => {
      e.preventDefault();
      const text = input.value.trim();
      if (text && await send(text)) input.value = '';
    };
    return f;
  }

  // the panel is built once per tombstone, so a new comment doesn't wipe what you're typing
  let panel = null;
  function buildPanel(g) {
    const box = $('#epitaph'), p = { id: g.id, mine: g.mine };
    p.who = node('div', 'epi-head');
    p.words = node('q', 'epi-words');
    p.votes = node('div', 'epi-votes');
    p.up = button('vote up', '', () => ask('vote', p.id, { vote: p.vote === 1 ? 0 : 1 }));
    p.down = button('vote down', '', () => ask('vote', p.id, { vote: p.vote === -1 ? 0 : -1 }));
    p.votes.append(p.up, p.down);
    p.list = node('ul', 'epi-list');
    box.replaceChildren(p.who, p.words, p.votes);
    if (g.mine) box.append(form('Write your own epitaph', 100, 'Carve', text => ask('epitaph', p.id, { text })));
    box.append(p.list, form(g.mine ? 'Answer back' : 'Roast them', 160, 'Post', text => ask('comment', p.id, { text })));
    panel = p;
  }

  function renderPanel() {
    const g = graves?.find(x => x.id === chosen);
    $('#epitaph').hidden = !g;
    if (!g) { panel = null; return; }
    if (panel?.id !== g.id || panel.mine !== g.mine) buildPanel(g);
    const p = panel, title = node('div');
    title.append(node('h3', '', g.name), node('div', 'muted small', `${g.cause}, ${g.place}`),
      node('time', 'muted small', when(g.at)), node('div', 'epi-loss' + (g.tier >= 4 ? ' all' : ''), LOSS[g.tier] || LOSS[0]));
    if (STAMP[g.fate]) title.append(stamp(g));
    p.who.replaceChildren(head(g.uuid, g.name), title);
    p.words.textContent = g.epitaph;
    p.vote = g.vote;
    p.up.textContent = `▲ ${g.up} Respect`;
    p.down.textContent = `▼ ${g.down} Boo`;
    p.up.disabled = p.down.disabled = g.mine || status !== 'online';
    p.up.setAttribute('aria-pressed', String(g.vote === 1));
    p.down.setAttribute('aria-pressed', String(g.vote === -1));
    const end = p.list.scrollHeight - p.list.scrollTop - p.list.clientHeight < 40;
    p.list.replaceChildren(...(g.comments.length ? g.comments.map(c => comment(g, c)) : [node('li', 'muted', 'No comments yet.')]));
    if (end) p.list.scrollTop = p.list.scrollHeight;
  }

  // ───────────── your corpse runs ─────────────

  function drawMap(canvas, map) {
    const size = map.mapSize, raw = atob(map.data);
    canvas.width = canvas.height = size;
    const g = canvas.getContext('2d'), img = g.createImageData(size, size);
    for (let i = 0; i < size * size && i * 2 + 1 < raw.length; i++) {
      const v = raw.charCodeAt(i * 2) << 8 | raw.charCodeAt(i * 2 + 1);
      if (!v) continue; // nothing known there
      img.data.set([(v >> 11) * 255 / 31, (v >> 5 & 63) * 255 / 63, (v & 31) * 255 / 31, 255], i * 4);
    }
    g.putImageData(img, 0, 0);
  }

  function clock(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000)), two = n => String(n).padStart(2, '0');
    return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
  }

  const live = r => r.ticking && status === 'online';
  const leftNow = r => Math.max(0, r.left - (live(r) ? Date.now() - r.heardAt : 0));

  function tickRun(card, r) {
    const timer = card.querySelector('.run-clock'), note = card.querySelector('.run-note');
    if (r.left < 0) {
      timer.textContent = 'No rush';
      note.textContent = 'Your corpse stays until you empty it.';
      return;
    }
    const left = leftNow(r);
    timer.textContent = clock(left);
    timer.classList.toggle('soon', left < 60000);
    note.textContent = status !== 'online' ? "As last seen. Can't reach the server."
      : !r.ticking ? "Paused: the clock only runs while somebody's nearby."
        : r.corpse ? 'until your corpse breaks open and spills everything' : 'until your things despawn';
  }

  function runCard(r) {
    const card = node('div', 'run card');
    card.dataset.id = r.id;
    if (r.map) {
      const map = node('div', 'run-map'), canvas = node('canvas');
      drawMap(canvas, r.map);
      map.append(canvas, node('span', 'run-north', 'N'));
      const across = (r.x + 0.5 - r.map.mapX) / r.map.mapSize, down = (r.z + 0.5 - r.map.mapZ) / r.map.mapSize;
      if (r.map.dimension === r.dimension && across >= 0 && across <= 1 && down >= 0 && down <= 1) {
        const pin = node('i', 'run-pin');
        pin.style.left = across * 100 + '%';
        pin.style.top = down * 100 + '%';
        map.append(pin);
      }
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', 'Map of where you died, north at the top');
      card.append(map);
    }
    const info = node('div', 'run-info'), where = node('div', 'run-where');
    for (const axis of ['x', 'y', 'z']) {
      const part = node('span');
      part.append(node('i', '', axis.toUpperCase()), String(r[axis]));
      where.append(part);
    }
    const top = node('div', 'run-top');
    top.append(node('h3', '', r.corpse ? 'Your corpse' : 'Your things'), node('span', 'tag local', 'Only you can see this'));
    const copy = button('btn ghost', 'Copy coordinates', () => {
      navigator.clipboard.writeText(`${r.x} ${r.y} ${r.z}`);
      toast('Coordinates copied', 'info');
    });
    const grave = graves?.find(g => g.id === r.id);
    info.append(top, where, node('div', 'muted', `in ${r.dimension}${grave ? ', since ' + when(grave.at) : ''}`), copy);
    const time = node('div', 'run-time');
    time.append(node('div', 'run-clock'), node('div', 'run-note muted small'));
    card.append(info, time);
    tickRun(card, r);
    return card;
  }

  function renderRuns() {
    $('#runs').hidden = !runs.length;
    $('#runs').replaceChildren(...runs.map(runCard));
    badge('#graveDot', runs.length > 0);
  }

  setInterval(() => {
    if (!runs.length || document.hidden || !$('#view-graves').classList.contains('active')) return;
    for (const card of $('#runs').children) {
      const r = runs.find(x => String(x.id) === card.dataset.id);
      if (r) tickRun(card, r);
    }
  }, 500);

  // ───────────── the page ─────────────

  function render() {
    if (!graves?.some(g => g.id === chosen)) chosen = graves?.[0]?.id ?? null;
    const focused = document.activeElement?.closest?.('.stone')?.dataset.id;
    const none = node('div', 'empty');
    none.append(node('b', '', 'Nobody has died yet.'), node('div', '', 'Give it an hour.'));
    $('#yard').replaceChildren(...(graves?.length ? graves.map(stone) : graves ? [none] : []));
    if (focused) $(`.stone[data-id="${focused}"]`)?.focus();
    renderRuns();
    renderPanel();
    $('#graveState').textContent =
      status === 'online' ? (graves ? 'Every death on the server, and what came of it.' : 'The server needs the newer Nova Chat mod for tombstones.')
        : status === 'signedout' ? 'Sign in with Microsoft to visit the graveyard.'
          : graves ? "Can't reach the server. This is the graveyard as last seen." : 'Waiting for the server…';
  }

  api.on('chat', c => {
    if (c.type === 'status') { status = c.status; render(); return; }
    if (c.type !== 'graves') return;
    const newRun = c.runs.some(r => !runs.some(old => old.id === r.id));
    const onlyRuns = c.graves && graves && c.graves.length === graves.length && JSON.stringify(c.graves) === JSON.stringify(graves);
    graves = c.graves; runs = c.runs;
    if (newRun && status === 'online') toast('Where your things are is on the Graves page.', 'info', 'You died');
    if (onlyRuns) renderRuns(); // these come every few seconds, so leave the rest alone
    else render();
  });
  addEventListener('view', e => { if (e.detail === 'graves') render(); }); // heads may have arrived since
  call('chat:get').then(s => { status = s.status; graves = s.graves; runs = s.runs; render(); });
})();
