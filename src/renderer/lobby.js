// Who's round the campfire. Asks main for the roster, hands it to the 3D scene (camp/camp.mjs)
// and keeps a name tag over each person's head. If 3D is off, the tags become a plain list.
// Uses call, running, colorFor and api from app.js.
(() => {
  const stage = $('#lobby'), seatsEl = $('#seats'), note = $('#lobbyNote');
  const seats = new Map(); // uuid -> { el, label, player, ...last size and position }
  let players = [];
  window.campColor = colorFor;

  function ago(t) {
    const min = Math.max(1, Math.round((Date.now() - t) / 60000));
    if (min < 60) return `${min} min ago`;
    if (min < 60 * 24) return `${Math.round(min / 60)} h ago`;
    const days = Math.round(min / 1440);
    return days === 1 ? 'yesterday' : `${days} days ago`;
  }

  function createSeat() {
    const el = document.createElement('div');
    el.setAttribute('role', 'listitem');
    el.tabIndex = 0;
    const label = document.createElement('span');
    label.className = 'seat-name';
    const zzz = document.createElement('span');
    zzz.className = 'zzz'; zzz.textContent = 'z'; zzz.setAttribute('aria-hidden', 'true');
    el.append(label, zzz);
    seatsEl.appendChild(el);
    return { el, label };
  }

  function describe(s, p) {
    s.player = p;
    s.el.className = 'seat ' + (p.online ? 'awake' : 'asleep') + (p.me ? ' me' : '');
    s.label.textContent = p.me ? `${p.name} (you)` : p.name;
    const state = p.online ? 'by the fire' : p.lastSeen ? `asleep, last seen ${ago(p.lastSeen)}` : 'asleep';
    s.el.dataset.tip = `${p.name}: ${state}`;
    s.el.setAttribute('aria-label', s.el.dataset.tip);
    s.width = 0; // measured again on the next frame
  }

  /** Follow the 3D people. Tags that would overlap a neighbour's are lifted clear of it. */
  function place(spots) {
    const box = stage.getBoundingClientRect();
    if (!box.width) return;
    const crowded = players.length > 7, placed = [];
    for (const at of spots.sort((a, b) => b.depth - a.depth)) {
      const s = seats.get(at.uuid);
      if (!s) continue;
      const x = at.x - box.left, y = at.y - box.top;
      const w = Math.round(at.tall * 0.55), h = Math.round(at.tall * (s.player.online ? 1 : 0.72));
      s.el.style.transform = `translate(${(x - w / 2).toFixed(1)}px, ${y.toFixed(1)}px)`;
      if (s.w !== w || s.h !== h) { s.w = w; s.h = h; s.el.style.width = w + 'px'; s.el.style.height = h + 'px'; }
      if (crowded && !s.player.online) { s.label.style.translate = ''; continue; }
      s.width ||= s.label.offsetWidth;
      let lift = 0;
      const l = x - s.width / 2 - 2, r = x + s.width / 2 + 2, top = y - 26;
      while (lift < 80 && placed.some(o => l < o.r && r > o.l && top - lift < o.b && top - lift + 23 > o.t)) lift += 3;
      placed.push({ l, r, t: top - lift, b: top - lift + 23 });
      s.lift = (s.lift ?? lift) + (lift - (s.lift ?? lift)) * 0.2; // glide, so tags don't jump
      s.label.style.translate = `-50% ${(-s.lift).toFixed(1)}px`;
    }
  }

  function caption({ status, count, max, more }) {
    const text = status === 'none' ? "Add your server to Minecraft's Multiplayer list to see who's on"
      : status === 'unreachable' ? "Can't reach the server"
      : count ? `${count}${max ? ' / ' + max : ''} on the server` : 'Nobody on the server right now';
    note.textContent = more > 0 ? `${text} · ${more} more asleep in the tents` : text;
  }

  async function refresh() {
    let data;
    try { data = await call('lobby:get'); } catch { return; }
    players = data.players;
    caption(data);
    const here = new Set(players.map(p => p.uuid));
    for (const [id, s] of seats) if (!here.has(id)) { s.el.remove(); seats.delete(id); }
    for (const p of players) {
      if (!seats.has(p.uuid)) seats.set(p.uuid, createSeat());
      describe(seats.get(p.uuid), p);
    }
    seatsEl.classList.toggle('crowded', players.length > 7);
    window.camp?.setPlayers(players);
  }

  // camp.mjs loads after this file; it announces itself, and says when 3D starts and stops
  addEventListener('camp:ready', () => { window.camp.onFrame = place; window.camp.setPlayers(players); });
  addEventListener('camp:on', () => stage.classList.remove('flat'));
  addEventListener('camp:off', () => stage.classList.add('flat'));

  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  api.on('game:state', s => setTimeout(refresh, s.running ? 30000 : 2000));
  setInterval(() => { if (!document.hidden && !running) refresh(); }, 30000);

  window.campfire = { refresh, skinFor: uuid => players.find(p => p.uuid === uuid)?.skin || null };
  refresh();
})();
