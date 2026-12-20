// The form for posting a bounty, beside the board. The server takes the reward out of your inventory,
// so you have to be in the game; it tells us what you carry and who can be a target. Names and items
// come from the server, so they only go in as text. Uses $, $$, call, toast, slider from app.js and
// chatParts from chat.js.
(() => {
  const { node } = window.chatParts;
  const form = $('#postForm'), claims = $('#claims'), opener = $('#postOpen');
  const NEEDS = { KILL: ['target'], FETCH: ['item'], LOOT: ['target', 'item'], TASK: ['what'] };
  let kind = 'KILL', offer = null, seen = '', item = null, reward = null, pictures = {}, timer = null, typing = null, search = 0, sending = false;

  const placeKind = slider($('#postKind'), 'button');

  function setKind(k) {
    kind = k;
    $$('#postKind button').forEach(b => { b.classList.toggle('active', b.dataset.kind === k); b.setAttribute('aria-pressed', b.dataset.kind === k); });
    $$('[data-needs]', form).forEach(el => { el.hidden = !NEEDS[k].includes(el.dataset.needs); });
    $('#postItemLbl').textContent = k === 'LOOT' ? 'Which item off their body' : 'Which item';
    placeKind(); check();
  }

  async function pics(ids) {
    const missing = ids.filter(id => !(id in pictures));
    if (!missing.length) return;
    missing.forEach(id => { pictures[id] = ''; });
    try { Object.assign(pictures, await call('items:icons', missing)); } catch {} // the words are enough
  }

  /** A row with a picture and a name to click on. */
  function row(id, name, count) {
    const b = node('button', 'pick');
    b.type = 'button';
    const img = node(pictures[id] ? 'img' : 'i');
    if (pictures[id]) { img.src = pictures[id]; img.alt = ''; }
    b.append(img, node('span', '', name));
    if (count) b.append(node('b', '', String(count)));
    return b;
  }

  function showRewards() {
    const box = $('#postRewards'), focused = box.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    const all = offer?.rewards ?? [];
    reward = all.find(r => r.key === reward?.key) ?? null;
    box.replaceChildren(...all.map(r => {
      const b = row(r.item, r.name, r.count);
      b.dataset.key = r.key;
      b.setAttribute('aria-pressed', r.key === reward?.key);
      b.onclick = () => {
        reward = r;
        $('#postAmount').value = r.count;
        $$('button', box).forEach(x => x.setAttribute('aria-pressed', x === b));
        check();
      };
      return b;
    }));
    if (focused) $(`[data-key="${focused}"]`, box)?.focus();
  }

  /** Ask what we're carrying, again every few seconds: people pick things up while this is open. */
  async function refresh() {
    clearTimeout(timer);
    if (form.hidden || !form.offsetParent) return;
    timer = setTimeout(refresh, 4000);
    let now;
    try { now = await call('chat:bounty', 'bountyForm'); } catch (e) { offer = null; seen = ''; $('#postState').textContent = e.message; showRewards(); check(); return; }
    if (JSON.stringify(now) === seen) return;
    seen = JSON.stringify(now); offer = now;
    const select = $('#postTarget'), before = select.value;
    select.replaceChildren(new Option('Choose a player', ''), ...now.players.map(p => new Option(p.name, p.name)));
    if (now.players.some(p => p.name === before)) select.value = before;
    $('#postState').textContent = !now.inGame ? 'Join the server first. The reward comes out of your inventory.' : now.rewards.length ? '' : "You aren't carrying anything to offer.";
    await pics(now.rewards.map(r => r.item));
    showRewards(); check();
  }

  const whole = (el, most) => { const n = Number(el.value); return Number.isInteger(n) && n >= 1 && n <= most ? n : 0; };

  function check() {
    $('#postRewardBox').hidden = !offer?.rewards.length;
    $('#postAmountBox').hidden = !reward;
    $('#postAmount').max = reward?.count ?? 1;
    $('#postOf').textContent = reward ? `of ${reward.count}` : '';
    const needs = NEEDS[kind];
    $('#postGo').disabled = sending || !offer?.inGame || !reward || !whole($('#postAmount'), reward.count)
      || needs.includes('target') && !$('#postTarget').value
      || needs.includes('item') && (!item || !whole($('#postCount'), 2304))
      || needs.includes('what') && !$('#postWhat').value.trim();
  }

  function choose(found) {
    item = found;
    $('#postItem').value = found.name;
    $('#postFound').replaceChildren();
    check();
  }

  $('#postItem').oninput = () => {
    item = null; check();
    clearTimeout(typing);
    const q = $('#postItem').value.trim(), mine = ++search;
    if (!q) return $('#postFound').replaceChildren();
    typing = setTimeout(async () => {
      let found;
      try { found = await call('chat:bounty', 'bountyItems', { q }); await pics(found.map(i => i.id)); } catch (e) { found = null; }
      if (mine !== search) return; // they've typed on
      $('#postFound').replaceChildren(...(found?.length ? found.map(i => {
        const b = row(i.id, i.name);
        b.title = i.id; // two mods can both have a "Copper Wire"
        b.onclick = () => { choose(i); $('#postCount').focus(); };
        return b;
      }) : [node('p', 'muted small', found ? 'No item by that name.' : "Couldn't look that up. Try again.")]));
    }, 250);
  };

  function open(yes) {
    if (yes) dispatchEvent(new CustomEvent('bounty-form')); // one thing beside the board at a time
    form.hidden = !yes; claims.hidden = yes;
    opener.setAttribute('aria-expanded', yes);
    opener.textContent = yes ? 'Close' : 'Post a bounty';
    opener.classList.toggle('ghost', yes);
    $('#postError').textContent = '';
    if (!yes) return clearTimeout(timer);
    if (!offer) $('#postState').textContent = 'Looking at what you carry…';
    setKind(kind); refresh();
  }

  opener.onclick = () => open(form.hidden);
  addEventListener('bounty-open', () => { if (!form.hidden) open(false); });
  $$('#postKind button').forEach(b => { b.onclick = () => setKind(b.dataset.kind); });
  form.oninput = e => { if (e.target.id !== 'postItem') check(); };
  form.onkeydown = e => { if (e.key === 'Escape') { open(false); opener.focus(); } };
  form.onsubmit = async e => {
    e.preventDefault();
    if ($('#postGo').disabled) return;
    sending = true; check(); $('#postError').textContent = '';
    const needs = NEEDS[kind];
    try {
      await call('chat:bounty', 'bountyPost', {
        kind, target: needs.includes('target') ? $('#postTarget').value : '', what: needs.includes('what') ? $('#postWhat').value.trim() : '',
        item: needs.includes('item') ? item.id : '', count: needs.includes('item') ? Number($('#postCount').value) : 0,
        reward: reward.key, amount: Number($('#postAmount').value), anonymous: $('#postAnon').checked,
      });
      toast('Your bounty is on the board.', 'ok');
      reward = null; item = null; seen = '';
      $('#postItem').value = $('#postWhat').value = ''; $('#postCount').value = 1; $('#postAnon').checked = false;
      open(false); opener.focus();
    } catch (err) { $('#postError').textContent = err.message; seen = ''; refresh(); } finally { sending = false; check(); }
  };
  addEventListener('view', e => { if (e.detail === 'bounties') { placeKind(); refresh(); } });
})();
