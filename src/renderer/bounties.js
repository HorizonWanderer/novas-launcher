// The Bounties page: the server's board, which arrives over the chat connection (core/chat.js).
// Posting is in postbounty.js. An anonymous bounty comes without
// names; the server only says whether it's yours. Clicking a bounty shows its payment and its proof
// beside the board. Uses $, $$, call, toast, account from app.js and chatParts from chat.js.
(() => {
  const { node, head } = window.chatParts;
  const TITLE = { KILL: 'Wanted', FETCH: 'Fetch', LOOT: 'Loot', TASK: 'Job' };
  let board = null, status = 'off';
  const pictures = {}; // item id -> data URL, or '' without one

  const when = at => new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

  // names, jobs and rewards come from the server and other players, so they only ever go in as text

  function picture(item, className = '') {
    if (!pictures[item]) return null;
    const img = node('img', className);
    img.src = pictures[item];
    img.alt = '';
    return img;
  }

  function reward(b) {
    const box = node('div', 'reward'), img = picture(b.item);
    if (img) box.append(img);
    box.append(node('span', '', b.reward));
    return box;
  }

  /** What's in the middle of the poster: whose face, which item, or the job in words. */
  function subject(b) {
    if (b.kind === 'TASK') return [node('div', 'poster-task', b.title)];
    const frame = node('div', 'poster-frame');
    if (b.kind === 'FETCH') {
      frame.append(picture(b.wantedItem, 'poster-item') || node('span', 'poster-item none', '?'));
      return [frame, node('b', 'poster-name', b.wanted)];
    }
    frame.append(head(b.targetUuid, b.target));
    if (b.kind !== 'LOOT') return [frame, node('b', 'poster-name', b.target)];
    const badge = picture(b.wantedItem, 'poster-badge');
    if (badge) frame.append(badge);
    return [frame, node('b', 'poster-name', b.wanted), node('div', 'poster-from', `off ${b.target}'s body`)];
  }

  function poster(b) {
    const li = node('li', 'poster' + (b.anonymous ? ' secret' : ''));
    li.style.setProperty('--tilt', `${((b.id * 37) % 5 - 2) * 0.6}deg`); // always the same for one poster
    li.append(node('div', 'poster-title', TITLE[b.kind]), ...subject(b));
    if (b.target && b.target === account?.name) li.append(node('div', 'poster-you', "That's you. Run."));
    if (b.waiting) li.append(node('div', 'poster-you', `${b.waiting} says it's done`));
    li.append(reward(b), node('div', 'poster-from', b.anonymous ? `No. ${b.id}` : `No. ${b.id}, from ${b.poster}`), node('time', 'poster-from', when(b.postedAt)));
    if (b.anonymous) li.append(node('div', 'poster-secret', b.mine ? 'Anonymous (yours)' : 'Anonymous'));
    li.append(opener(b));
    return li;
  }

  function blank() {
    const li = node('li', 'poster blank');
    li.append(node('div', 'poster-title', 'Wanted'), node('b', 'poster-name', 'Nobody. Yet.'),
      node('div', 'poster-from', 'This space is free.'));
    return li;
  }

  function claim(b) {
    const li = node('li'), text = node('div', 'claim-text'), title = node('div');
    title.append(node('b', '', b.won ? 'You' : b.anonymous ? 'Somebody' : b.claimer), ' earned');
    text.append(title, reward(b), node('div', '', b.title),
      node('div', 'muted small', `${b.anonymous ? 'Anonymous' : `from ${b.poster}`} · ${when(b.claimedAt)}`));
    li.append(head(b.claimerUuid, b.claimer), text, opener(b));
    return li;
  }

  // ───────────── one bounty: its payment and its proof ─────────────

  const panel = $('#bountyOne'), claims = $('#claims'), proof = $('#proofForm');
  const photos = {}; // name of the picture -> data URL, '' while it's on its way, or null if it's gone
  let shown = null, drawn = '', shot = null;

  /** Covers the whole poster, so that all of it can be clicked. */
  function opener(b) {
    const btn = node('button', 'cover');
    btn.setAttribute('aria-label', `${b.title}: payment and proof`);
    btn.dataset.id = b.id;
    btn.onclick = () => openOne(b.id);
    return btn;
  }

  function openOne(id) {
    dispatchEvent(new CustomEvent('bounty-open')); // the posting form gives up its place
    shown = id; drawn = ''; shot = null;
    $('#proofNote').value = ''; $('#proofError').textContent = '';
    claims.hidden = true; panel.hidden = false;
    drawOne();
    $('#bountyBack').focus();
  }

  function closeOne(focus = true) {
    if (shown === null) return;
    const id = shown;
    shown = null;
    panel.hidden = true; claims.hidden = false;
    if (focus) $(`#view-bounties .cover[data-id="${id}"]`)?.focus();
  }

  const fact = (good, text) => node('li', good ? 'done' : '', text);

  function payment(b) {
    const list = node('ul', 'facts');
    const from = b.mine ? 'you' : b.anonymous ? 'whoever posted it' : b.poster;
    list.append(fact(true, `The server took ${b.reward} from ${from} when this went up, ${when(b.postedAt)}.`));
    if (!b.claimedAt) list.append(fact(false, 'It holds on to them and pays by itself, so nobody has to be trusted to.'));
    else if (b.paid === 'yes') list.append(fact(true, `${b.won ? 'You' : b.claimer} got them from the server, ${when(b.paidAt)}.`));
    else if (b.paid === 'waiting') list.append(fact(false, `The server gives them to ${b.won ? 'you' : b.claimer} as soon as ${b.won ? "you're" : "they're"} in the game.`));
    else list.append(fact(true, 'The server pays it out, not the poster.'));
    return list;
  }

  async function fetchPhoto(b, h) {
    const key = h.picture;
    photos[key] = '';
    try { photos[key] = await call('chat:bounty', 'bountyPicture', { id: b.id, tag: h.tag }); } catch { photos[key] = null; }
    if (shown === b.id) { drawn = ''; drawOne(); }
  }

  function hunter(b, h) {
    const li = node('li', 'hunter');
    const name = h.me ? 'You' : b.anonymous ? `Hunter ${h.tag}` : h.tag;
    const state = b.claimedAt ? 'Paid' : h.turnedDown ? 'Turned down' : 'Waiting for an answer';
    const top = node('div', 'hunter-top');
    top.append(node('b', '', name), node('span', 'muted small', state));
    li.append(top);
    if (h.note) li.append(node('p', '', h.note));
    if (h.picture) {
      const key = h.picture;
      if (!(key in photos)) fetchPhoto(b, h);
      if (photos[key]) {
        const btn = node('button', 'photo'), img = node('img');
        img.src = photos[key]; img.alt = `Proof from ${name}`;
        btn.append(img);
        btn.onclick = () => { $('#proofBig').src = photos[key]; $('#proofBox').classList.add('open'); $('#proofClose').focus(); opened = btn; };
        li.append(btn);
      } else li.append(node('p', 'muted small', photos[key] === null ? 'That picture is gone.' : 'Getting the picture…'));
    }
    if (!h.note && !h.picture) li.append(node('p', 'muted small', 'No proof sent.'));
    if (b.mine && !b.claimedAt) {
      const row = node('div', 'post-row');
      const button = (text, yes, kind) => {
        const btn = node('button', 'btn ' + kind, text);
        btn.onclick = async () => {
          $$('button', row).forEach(x => { x.disabled = true; });
          try { await call('chat:bounty', 'bountyJudge', { id: b.id, tag: h.tag, yes }); toast(yes ? `${name} gets ${b.reward}.` : `${name} was turned down.`, 'ok'); }
          catch (e) { toast(e.message, 'warn', 'Bounties'); drawn = ''; drawOne(); }
        };
        return btn;
      };
      row.append(button('Pay them', true, ''));
      if (!h.turnedDown) row.append(button('Not done', false, 'ghost'));
      li.append(row);
    }
    return li;
  }

  function drawOne() {
    if (shown === null) return;
    const b = board && [...board.open, ...board.claimed].find(x => x.id === shown);
    if (!b) return closeOne(false); // called off
    const now = JSON.stringify(b);
    if (now === drawn) return;
    drawn = now;
    const box = $('#bountyFacts');
    box.replaceChildren(node('div', 'muted small', b.claimedAt ? `No. ${b.id}, ${b.won ? 'earned by you' : b.anonymous ? 'earned by somebody' : `earned by ${b.claimer}`}` : `No. ${b.id}${b.mine ? ', yours' : b.anonymous ? ', anonymous' : `, from ${b.poster}`}`),
      node('h3', '', b.title), reward(b), node('h4', '', 'Payment'), payment(b), node('h4', '', 'Proof'));
    if (b.claimedAt && b.seen) { const ul = node('ul', 'facts'); ul.append(fact(true, b.seen)); box.append(ul); }
    if (b.kind !== 'TASK' && !b.claimedAt) {
      box.append(node('p', 'muted', b.kind === 'KILL' ? 'The server sees the kill itself.' : 'The items are handed over through the server, so it sees for itself.'));
      if (b.kind !== 'KILL' && !b.mine && !(b.target && b.target === account?.name)) {
        const p = node('p', 'muted', 'Got them? In game, type ');
        p.append(node('code', '', `/bounty claim ${b.id}`));
        box.append(p);
      }
    }
    if (b.hunters.length) { const ul = node('ul', 'hunters'); ul.append(...b.hunters.map(h => hunter(b, h))); box.append(ul); }
    else if (b.kind === 'TASK' && !b.claimedAt) box.append(node('p', 'muted', b.waiting ? 'Somebody has sent theirs. Only whoever posted it can see it.' : "Nobody says they've done it yet."));

    const me = b.hunters.find(h => h.me), can = b.kind === 'TASK' && !b.claimedAt && !b.mine;
    if (can && proof.hidden) loadShots();
    proof.hidden = !can;
    $('#proofTitle').textContent = me && !me.turnedDown ? 'Better proof?' : 'Done it?';
    $('#proofGo').textContent = me && !me.turnedDown ? 'Send it' : "I've done it";
    $('#proofWarn').textContent = b.anonymous ? 'Only whoever posted it sees this. They get a number instead of your name, but a picture can still show who you are.' : 'Everyone can see what you send.';
  }

  async function loadShots() {
    let shots = [];
    try { shots = (await call('screenshots:list')).slice(0, 12); } catch {}
    shot = shots.some(s => s.name === shot) ? shot : null;
    $('#proofShots').replaceChildren(...(shots.length ? shots.map(s => {
      const btn = node('button', 'thumb'), img = node('img');
      btn.type = 'button';
      img.src = s.url; img.alt = `Screenshot from ${when(s.time)}`; img.loading = 'lazy';
      btn.append(img);
      btn.setAttribute('aria-pressed', s.name === shot);
      btn.onclick = () => {
        shot = shot === s.name ? null : s.name;
        $$('#proofShots button').forEach(x => x.setAttribute('aria-pressed', x === btn && shot !== null));
      };
      return btn;
    }) : [node('p', 'muted small', 'No screenshots yet. Press F2 in game.')]));
  }

  proof.onsubmit = async e => {
    e.preventDefault();
    const go = $('#proofGo');
    if (go.disabled) return;
    go.disabled = true; $('#proofError').textContent = '';
    try {
      await call('bounty:proof', { id: shown, note: $('#proofNote').value.trim(), shot });
      $('#proofNote').value = ''; shot = null; loadShots();
      toast("Sent. It's up to whoever posted it now.", 'ok');
    } catch (err) { $('#proofError').textContent = err.message; } finally { go.disabled = false; }
  };
  let opened = null;
  const closeBig = () => { $('#proofBox').classList.remove('open'); opened?.focus(); };
  $('#proofClose').onclick = closeBig;
  $('#proofBox').onclick = e => { if (e.target.id === 'proofBox') closeBig(); };
  $('#proofBox').onkeydown = e => { if (e.key === 'Escape') closeBig(); };
  panel.onkeydown = e => { if (e.key === 'Escape') closeOne(); };
  $('#bountyBack').onclick = () => closeOne();
  addEventListener('bounty-form', () => closeOne(false));
  // pictures taken while this was open
  addEventListener('focus', () => { if (shown !== null && !proof.hidden) loadShots(); });

  function render() {
    const open = board ? [...board.open].reverse() : [], claimed = board ? board.claimed : [];
    $('#bountyOpen').replaceChildren(...(open.length ? open.map(poster) : board ? [blank()] : []));
    $('#bountyClaimed').replaceChildren(...(claimed.length ? claimed.map(claim) : [node('li', 'muted', board ? 'Nothing claimed so far.' : '')]));
    $('#bountyState').textContent =
      status === 'online' ? (!board ? 'The server needs the newer Nova Chat mod for bounties.'
        : open.length ? `${open.length} ${open.length === 1 ? 'bounty' : 'bounties'} up for grabs.` : 'Live from the server.')
        : status === 'signedout' ? 'Sign in with Microsoft to see the board.'
          : board ? "Can't reach the server. This is the board as last seen." : 'Waiting for the server…';
    drawOne();
  }

  async function fetchPictures() {
    const missing = board ? [...board.open, ...board.claimed].flatMap(b => [b.item, b.wantedItem]).filter(id => id && !(id in pictures)) : [];
    if (!missing.length) return;
    missing.forEach(id => { pictures[id] = ''; });
    try { Object.assign(pictures, await call('items:icons', missing)); render(); } catch {} // the words are enough
  }

  api.on('chat', c => {
    if (c.type === 'bounties') { board = c.bounties; fetchPictures(); }
    else if (c.type === 'status') status = c.status;
    else return;
    render();
  });
  addEventListener('view', e => { if (e.detail === 'bounties') render(); }); // heads may have arrived since
  call('chat:get').then(s => { status = s.status; board = s.bounties; render(); fetchPictures(); });
})();
