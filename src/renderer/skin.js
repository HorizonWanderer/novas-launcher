// Your skin: the head on the account card, and the Skin page (try one on, wear it, keep a wardrobe).
// Uses $, $$, call, toast, show, account, doLogin from app.js; the 3D figure is camp/skinview.mjs.
(() => {
  let wearing = null;   // { url, slim }: what Mojang says you have on
  let trying = null;    // { url, slim, name }: picked but not worn yet
  let owner = null;     // whose skin `wearing` is
  let loading = false, busy = false, failed = '', flat = false;

  const images = new Map();
  function load(url) {
    if (!images.has(url)) {
      images.set(url, new Promise((done, fail) => {
        const img = new Image();
        img.onload = () => done(img);
        img.onerror = fail;
        img.src = url;
      }));
    }
    return images.get(url);
  }

  // [skin x, skin y, width, height, where on the figure x, y]; the second is the outer layer
  const front = slim => {
    const a = slim ? 3 : 4;
    return [
      [[8, 8, 8, 8, 4, 0], [40, 8]],
      [[20, 20, 8, 12, 4, 8], [20, 36]],
      [[44, 20, a, 12, 4 - a, 8], [44, 36]],
      [[36, 52, a, 12, 12, 8], [52, 52]],
      [[4, 20, 4, 12, 4, 20], [4, 36]],
      [[20, 52, 4, 12, 8, 20], [4, 52]],
    ];
  };

  /** A flat front view, 16×32 pixels. Old 64×32 skins reuse the right limbs for the left. */
  async function drawBody(canvas, url, slim) {
    const img = await load(url), g = canvas.getContext('2d'), old = img.height === 32;
    canvas.width = 16; canvas.height = 32;
    front(slim).forEach(([base, over], i) => {
      const [sx, sy, w, h, x, y] = base;
      const mirrored = old && (i === 3 || i === 5);
      const from = mirrored ? (i === 3 ? [44, 20] : [4, 20]) : [sx, sy];
      g.save();
      if (mirrored) { g.translate(x * 2 + w, 0); g.scale(-1, 1); }
      g.drawImage(img, from[0], from[1], w, h, x, y, w, h);
      g.restore();
      if (!old || i === 0) g.drawImage(img, over[0], over[1], w, h, x, y, w, h);
    });
  }

  /** The head with its hat layer standing slightly proud of it. */
  async function drawHead(canvas, url) {
    const img = await load(url), g = canvas.getContext('2d');
    canvas.width = canvas.height = 72;
    g.imageSmoothingEnabled = false;
    g.drawImage(img, 8, 8, 8, 8, 4, 4, 64, 64);
    g.drawImage(img, 40, 8, 8, 8, 0, 0, 72, 72);
  }

  /** Slim-armed skins leave the outermost pixel columns of the arm empty. */
  async function looksSlim(url) {
    const img = await load(url);
    if (img.height !== 64) return false;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const px = g.getImageData(54, 20, 2, 12).data;
    for (let i = 3; i < px.length; i += 4) if (px[i]) return false;
    return true;
  }

  // ───────────── the account card (top right of Home) ─────────────
  function paintFace() {
    const face = $('#accountCard .face:not(.blank)');
    if (!face) return;
    if (!wearing?.url) { face.innerHTML = '<svg class="i"><use href="#i-user"/></svg>'; return; }
    const canvas = document.createElement('canvas');
    drawHead(canvas, wearing.url).then(() => face.replaceChildren(canvas), () => {});
  }

  // ───────────── the page ─────────────
  const shown = () => trying || wearing;

  function render() {
    const look = shown(), slim = !!look?.slim;
    const changed = !!trying && (trying.url !== wearing?.url || trying.slim !== wearing?.slim);
    $('#skinSignIn').hidden = !!account;
    $('#skinStage').hidden = !account;
    $('#skinControls').hidden = !account;

    const note = !account ? '' : loading ? 'Fetching your skin…' : failed ? failed
      : trying && changed ? `Trying on ${trying.name}. Press "Wear it" to keep it.`
      : wearing?.url ? "That's what you're wearing." : "You're wearing the default skin.";
    $('#skinNote').textContent = note;
    $('#skinRetry').hidden = !failed;

    $$('#armSeg button').forEach(b => {
      const on = (b.dataset.slim === 'true') === slim;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
      b.disabled = busy || !look?.url;
    });
    $('#skinWear').disabled = busy || !changed;
    $('#skinWear').textContent = busy ? 'Working…' : 'Wear it';
    $('#skinPick').disabled = busy;
    $('#skinReset').disabled = busy || !account;
    $('#skinCancel').hidden = !trying || busy;

    if (window.skinView) window.skinView.show(look?.url || null, slim);
    const fallback = $('#skinFlat');
    fallback.hidden = !(flat && look?.url);
    if (!fallback.hidden) drawBody(fallback, look.url, slim).catch(() => {});
  }

  async function wardrobe() {
    const list = await call('skin:library');
    const box = $('#skinLibrary');
    box.replaceChildren(...list.map(s => {
      const tile = document.createElement('div');
      tile.className = 'skin-tile';
      const pick = document.createElement('button');
      pick.className = 'skin-pick';
      pick.title = `Try on ${s.name}`;
      const canvas = document.createElement('canvas');
      const label = document.createElement('span');
      label.textContent = s.name;
      pick.append(canvas, label);
      pick.onclick = () => { if (busy) return; trying = { url: s.url, slim: s.slim, name: s.name }; render(); };
      const drop = document.createElement('button');
      drop.className = 'icon-btn';
      drop.title = 'Remove from wardrobe';
      drop.setAttribute('aria-label', `Remove ${s.name} from wardrobe`);
      drop.innerHTML = TRASH;
      drop.onclick = async () => { await call('skin:forget', s.id); wardrobe(); };
      tile.append(pick, drop);
      drawBody(canvas, s.url, s.slim).catch(() => {});
      return tile;
    }));
    $('#skinEmpty').hidden = list.length > 0;
  }

  async function refresh() {
    if (!account) return;
    const whose = account.uuid;
    loading = true; failed = ''; render();
    try {
      const skin = await call('skin:current');
      if (account?.uuid !== whose) return;
      wearing = skin; owner = whose;
    } catch (e) {
      failed = `Couldn't fetch your skin. ${e.message}`;
    } finally {
      loading = false; paintFace(); render();
    }
  }

  async function change(action, done) {
    busy = true; render();
    try {
      wearing = await call(...action);
      trying = null; failed = '';
      paintFace();
      toast(done, 'ok', 'Skin');
      window.campfire?.refresh();
      wardrobe();
    } catch (e) {
      toast(e.message, 'err', 'Skin not changed');
    } finally {
      busy = false; render();
    }
  }

  async function tryFile(get) {
    try {
      const picked = await get();
      if (!picked) return;
      trying = { ...picked, slim: await looksSlim(picked.url) };
      render();
    } catch (e) { toast(e.message, 'err', "That file won't work"); }
  }

  $('#skinPick').onclick = () => tryFile(() => call('skin:pick'));
  $('#skinCancel').onclick = () => { trying = null; render(); };
  $('#skinRetry').onclick = refresh;
  $('#skinLogin').onclick = () => doLogin().catch(() => {});
  $('#skinWear').onclick = () => change(['skin:wear', trying], 'New skin on. It shows in game the next time you join the server.');
  $('#skinReset').onclick = () => change(['skin:reset'], 'Back to the default skin. Your old one is in the wardrobe.');
  $$('#armSeg button').forEach(b => b.onclick = () => {
    const look = shown();
    if (!look?.url) return;
    trying = { url: look.url, name: trying?.name || 'your skin', slim: b.dataset.slim === 'true' };
    render();
  });

  const view = $('#view-skin');
  view.addEventListener('dragover', e => e.preventDefault());
  view.addEventListener('drop', e => {
    e.preventDefault();
    const file = [...e.dataTransfer.files][0];
    if (file && account) tryFile(() => call('skin:open', api.pathForFile(file)));
  });

  addEventListener('view', e => {
    if (e.detail !== 'skin') return;
    wardrobe();
    if (!wearing && !loading) refresh(); else render();
    window.skinView?.wake();
  });
  addEventListener('skinview:ready', render);
  addEventListener('skinview:failed', () => { flat = true; render(); });

  window.skinPage = {
    drawHead,
    accountChanged(acc) {
      if (!acc) { wearing = trying = owner = null; failed = ''; render(); return; }
      if (acc.uuid === owner && wearing) { paintFace(); render(); return; }
      wearing = trying = null;
      refresh();
    },
  };
  // app.js may have the account already
  if (account) window.skinPage.accountChanged(account);
})();
