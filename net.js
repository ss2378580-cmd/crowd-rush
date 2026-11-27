'use strict';
/* =====================================================================
   CROWD RUSH - MULTIPLAYER (rooms, teams, invite links)
   Needs no game server. One browser is the HOST: it runs the whole simulation (bots, civilians, collisions) and
   broadcasts the state ~8 times a second through Supabase Realtime. Everyone else is a CLIENT: they send their
   steering to the host and draw the world the host describes (their own crowd is predicted locally so it feels instant).
   Teammates share a colour and never fight or merge with each other.
   ===================================================================== */
const TEAMS = [
  { name: 'Solo', color: null }, { name: 'Red', color: '#ff4d4d' }, { name: 'Blue', color: '#2f9bff' },
  { name: 'Green', color: '#4ade80' }, { name: 'Gold', color: '#ffcf33' },
];
const MP = {
  duration: 240, snapHz: 8, maxBots: 10,
  maxPlayers: 10,        // room cap (the host plus this many minus one)
  msgBudget: 40,         // snapshot deliveries per second the host allows itself in total (snapshots x clients), keeps us under the realtime plan quota
  inMinGap: 250, inBoostGap: 110, inBeat: 700,  // client steering messages: at most ~4/s, boost changes slightly faster, heartbeat while idle
  maxNeutralsPerSnap: 220,                      // bounds the size of one snapshot
  dropGrace: 8,          // seconds a player may vanish from presence (network blip) before their crowd is removed
  hostSilence: 6, giveUp: 28, // client: seconds without snapshots before "reconnecting" / before leaving
};
const FX_KEYS = ['magnet', 'speed', 'shield'];
const PK_NAMES = Object.keys(PK_TYPES);
const mp = {
  sb: null, ch: null, code: null, isHost: false, players: new Map(), bots: 6, started: false, hostSeen: false,
  inputAt: 0, lastIn: { a: 0, b: 0 }, snapAcc: 0, seq: 0, lastN: new Map(), lastFull: -99, snapAt: 0, neutrals: new Map(), peak: 1, ended: false,
  rt: null, rtErr: 0, lastHt: null, snapGap: 0.2,
  inChs: new Map(), myIn: null, inReady: false, everSub: false, absent: new Map(), pkSig: '', syncAt: 0, warned: false, rxCount: 0,
};
const $ = (id) => document.getElementById(id);
const BUILD = (document.querySelector('meta[name=build]') || {}).content || '0';
const esc = (t) => String(t).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const crowdById = (id) => crowds.find((c) => c.id === id);
const teamColor = (t) => (TEAMS[t] && TEAMS[t].color) || null;
const myName = () => (save.name || ('Guest' + Math.floor(rnd(100, 999)))).slice(0, 14);

/* ---------------------------------------------------------------- connection ---- */
function loadSupabase() {
  return new Promise((res, rej) => {
    if (window.supabase && window.supabase.createClient) return res();
    const s = document.createElement('script'); s.src = 'vendor/supabase.js?v=' + BUILD; s.onload = res;
    s.onerror = () => rej(new Error('Could not load the multiplayer library.')); document.head.appendChild(s);
  });
}
mp.joinedAt = Date.now();
const presenceInfo = () => ({ id: net.id, name: myName(), team: net.team, host: mp.isHost, color: skinColor(), kind: skinKind(), t: mp.joinedAt, map: save.map, level: save.level });
const hostPresent = () => [...mp.players.values()].some((p) => p.host);
function send(payload) { if (mp.ch) mp.ch.send({ type: 'broadcast', event: 'm', payload }); }

async function mpConnect(code, asHost) {
  setMpError(''); $('mpConnecting').classList.remove('hidden');
  try { await loadSupabase(); } catch (e) { return mpFail(e.message); }
  if (!window.CR_NET || !CR_NET.url) return mpFail('Multiplayer is not configured.');
  mp.sb = mp.sb || window.supabase.createClient(CR_NET.url, CR_NET.key, {
    realtime: { params: { eventsPerSecond: 20 } }, auth: { persistSession: false, autoRefreshToken: false, storageKey: 'cr-anon' },
  });
  net.id = net.id || ('p' + Math.random().toString(36).slice(2, 8));
  mp.code = code; mp.isHost = asHost; mp.players.clear(); mp.started = false; mp.hostSeen = false; mp.ended = false; mp.everSub = false; mp.joinedAt = Date.now(); mp.warned = false;
  const ch = mp.sb.channel('cr:' + code, { config: { broadcast: { self: false, ack: false }, presence: { key: net.id } } });
  mp.ch = ch;
  ch.on('presence', { event: 'sync' }, onPresence);
  ch.on('broadcast', { event: 'm' }, (m) => onMsg(m.payload));
  ch.subscribe(async (status) => {
    if (status === 'SUBSCRIBED') {
      try { await ch.track(presenceInfo()); } catch (e) { /* retried on the next rejoin */ }
      $('mpConnecting').classList.add('hidden');
      if (!mp.everSub) {
        mp.everSub = true; showLobby();
        if (!asHost) { openOwnInput(); mp.joinTimer = setTimeout(() => { if (!hostPresent() && !mp.started) mpFail('Room ' + code + ' was not found (or the host has left).'); }, 3000); }
      }
    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
      // before the first connection: give up. After it: the library rejoins on its own; the watchdog decides when it is hopeless.
      if (!mp.everSub) mpFail('Could not reach the multiplayer service. Check your connection and try again.');
    }
  });
}
function mpDisconnect() {
  clearTimeout(mp.joinTimer);
  try { if (mp.ch && mp.sb) mp.sb.removeChannel(mp.ch); } catch (e) { /* ignore */ }
  for (const id of [...mp.inChs.keys()]) closeInChannel(id);
  try { if (mp.myIn && mp.sb) mp.sb.removeChannel(mp.myIn); } catch (e) { /* ignore */ }
  mp.myIn = null; mp.inReady = false; mp.absent.clear(); mp.pkSig = '';
  mp.ch = null; mp.started = false; mp.isHost = false; mp.players.clear();
}
/* Steering goes through one private channel per player that only the host listens to, so a client's message is delivered once, not to everybody. */
const inTopic = (id) => 'cr:' + mp.code + ':in:' + id;
function openOwnInput() {
  if (mp.myIn) return;
  const ch = mp.sb.channel(inTopic(net.id), { config: { broadcast: { self: false, ack: false } } });
  ch.subscribe((st) => { mp.inReady = st === 'SUBSCRIBED'; });
  mp.myIn = ch;
}
function openInChannel(id) {
  if (mp.inChs.has(id) || !mp.sb) return;
  const ch = mp.sb.channel(inTopic(id), { config: { broadcast: { self: false, ack: false } } });
  ch.on('broadcast', { event: 'i' }, (m) => onInput(id, m.payload));
  ch.subscribe(); mp.inChs.set(id, ch);
}
function closeInChannel(id) {
  const ch = mp.inChs.get(id); if (!ch) return; mp.inChs.delete(id);
  try { mp.sb.removeChannel(ch); } catch (e) { /* ignore */ }
}
function onInput(id, m) {
  if (!mp.isHost || !m) return;
  const c = crowdById(id), a = +m.a;
  if (c && c.remote && Number.isFinite(a)) { c.inAngle = a; c.inBoost = !!m.b; c.inAt = game.time; }
}
function mpFail(msg) {
  mpDisconnect(); $('mpConnecting').classList.add('hidden'); $('lobby').classList.add('hidden');
  if (net.mode !== 'solo') netLeave(msg); else { setMpError(msg); openMpMenu(true); }
}
function onPresence() {
  const st = mp.ch.presenceState(); mp.players.clear();
  for (const k in st) { const m = st[k][0]; if (m && m.id) mp.players.set(m.id, { id: m.id, name: String(m.name || 'Guest').slice(0, 14), team: +m.team || 0, host: !!m.host, color: m.color || '#2f9bff', kind: KINDS.includes(m.kind) ? m.kind : 'citizen', t: +m.t || 0, map: mapById(m.map).id, level: levelById(m.level).id }); }
  const seenNames = new Map();                      // two people with the same name become "Name", "Name 2"... so nobody is confused
  for (const p of [...mp.players.values()].sort((x, y) => (x.id < y.id ? -1 : 1))) { const k = p.name.toLowerCase(), c = seenNames.get(k) || 0; seenNames.set(k, c + 1); if (c) p.name = (p.name.slice(0, 11) + ' ' + (c + 1)).trim(); }
  const order = [...mp.players.values()].sort((x, y) => (+y.host - +x.host) || ((x.t || 0) - (y.t || 0)) || (x.id < y.id ? -1 : 1));   // host first, then by join time
  order.forEach((p, i) => { p.over = i >= MP.maxPlayers; });
  const me = mp.players.get(net.id);
  if (me && me.over && !mp.isHost) return mpFail('That room is full (' + MP.maxPlayers + ' players).');
  if (mp.isHost) { for (const p of mp.players.values()) if (!p.host && p.id !== net.id && !p.over) openInChannel(p.id); for (const id of [...mp.inChs.keys()]) if (!mp.players.has(id)) closeInChannel(id); }
  if (hostPresent()) mp.hostSeen = true;
  if (!mp.isHost && mp.hostSeen && !hostPresent()) return mpFail('The host left the room.');
  if (mp.isHost && mp.started && net.mode === 'host') hostSyncPlayers();
  renderLobby();
}
function onMsg(m) {
  try { onMsgInner(m); } catch (e) { if (window.console) console.warn('net message error', e); }
}
function onMsgInner(m) {
  if (!m) return;
  if (m.t === 'start' && !mp.isHost) clientStartMatch(m);
  else if (m.t === 's' && net.mode === 'client') clientOnSnapshot(m);
  else if (m.t === 'end' && !mp.isHost) showResult(m);
  else if (m.t === 'lobby' && !mp.isHost) toLobbyView();
}

/* ------------------------------------------------------------------- helpers ---- */
function resetWorld() {
  for (let i = 0; i < units.length; i++) { const u = units[i]; if (u.active) { u.active = false; u.crowd = null; freeUnits.push(u); } }
  for (let i = 0; i < particles.length; i++) particles[i].on = false;
  for (let i = 0; i < decals.length; i++) decals[i].on = false;
  crowds = []; game.time = 0; game.shake = 0; game.peak = 0; game.milestone = 0; shownCount = -1; mp.peak = 1; mp.neutrals.clear(); mp.lastN.clear();
  feedEl.innerHTML = '';
}
function findSpawn() {                                   // the free spot furthest from every other crowd
  let best = null, bd = -1;
  for (let i = 0; i < 24; i++) {
    const x = rnd(220, WORLD - 220), y = rnd(220, WORLD - 220); if (insideBuilding(x, y, 40)) continue;
    let md = 1e9; for (const o of crowds) if (o.alive) md = Math.min(md, Math.hypot(o.leader.x - x, o.leader.y - y));
    if (md > bd) { bd = md; best = { x, y }; }
  }
  return best || { x: WORLD / 2, y: WORLD / 2 };
}
const b64 = (arr) => {
  if (!arr.length) return '';
  const u8 = new Uint8Array(new Int16Array(arr).buffer); let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (str) => { if (!str) return []; const s = atob(str), u8 = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i); return new Int16Array(u8.buffer); };

/* ----------------------------------------------------------------- HOST side ---- */
function crowdMetas() { return crowds.map((c) => ({ id: c.id, name: c.name, color: c.color, team: c.team, kind: c.kind })); }
function hostStartMatch() {
  const roster = [...mp.players.values()];
  setMap(save.map); curLevel = levelById(save.level);
  resetWorld(); net.mode = 'host'; net.events = []; mp.started = true; mp.ended = false; mp.lastFull = -99; mp.snapAcc = 0;
  const groups = new Map();
  for (const p of roster) { const key = p.team ? 't' + p.team : 'p' + p.id; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(p); }
  const list = [...groups.values()]; shuffle(list);
  list.forEach((g, i) => {
    const a = (i / list.length) * TAU + rnd(-0.12, 0.12), ax = clamp(WORLD / 2 + Math.cos(a) * WORLD * 0.31, 260, WORLD - 260), ay = clamp(WORLD / 2 + Math.sin(a) * WORLD * 0.31, 260, WORLD - 260);
    for (const p of g) {
      const col = teamColor(p.team) || p.color || '#2f9bff';
      const c = makeCrowd(p.name, col, ax + rnd(-130, 130), ay + rnd(-130, 130), p.id === net.id, 0, { id: p.id, team: p.team, remote: p.id !== net.id, kind: p.kind });
      c.fx.shield = game.time + 5; if (p.id === net.id) player = c;
    }
  });
  const hues = shuffle(CONFIG.botHues.slice()), names = shuffle(CONFIG.names.slice());
  for (let i = 0; i < mp.bots; i++) {
    const a = (i / Math.max(1, mp.bots)) * TAU + rnd(-0.3, 0.3), r = rnd(0.22, 0.4) * WORLD;
    const bx = clamp(WORLD / 2 + Math.cos(a) * r, 150, WORLD - 150), by = clamp(WORLD / 2 + Math.sin(a) * r, 150, WORLD - 150);
    const c = makeCrowd(names[i % names.length], 'hsl(' + hues[i % hues.length] + ',75%,55%)', bx, by, false, Math.round(rnd(1, 3)));
    c.ai.tx = bx; c.ai.ty = by;
  }
  while (countNeutrals() < CONFIG.civilians.count) spawnCivilianGroup(false);
  initPickups();
  game.timeLeft = MP.duration; game.state = 'playing';
  cam.x = player.leader.x; cam.y = player.leader.y; cam.zoom = input.touch ? CONFIG.camera.touchZoomMax : CONFIG.camera.zoomMax; updatePerspective();
  enterMatchUi(); feed('Match started! Teammates share a colour. Biggest team when time runs out wins.', '#ffffff', true);
  send({ t: 'start', dur: MP.duration, crowds: crowdMetas(), map: curMap.id });
}
/* Called whenever the room's member list changes during a match: add late joiners, drop people who left. */
function hostSyncPlayers() {
  let added = false;
  for (const p of mp.players.values()) {
    if (crowdById(p.id) || p.over) continue;
    const sp = findSpawn(), c = makeCrowd(p.name, teamColor(p.team) || p.color, sp.x, sp.y, false, 0, { id: p.id, team: p.team, remote: true, kind: p.kind });
    c.fx.shield = game.time + 5; added = true; feed(p.name + ' joined the match', '#ffffff');
  }
  for (const c of crowds.slice()) {                           // a player who blinks out of presence (bad network) gets a grace period before losing their crowd
    if (!c.remote) continue;
    if (mp.players.has(c.id)) { mp.absent.delete(c.id); continue; }
    if (!mp.absent.has(c.id)) mp.absent.set(c.id, game.time);
    if (game.time - mp.absent.get(c.id) > MP.dropGrace) { mp.absent.delete(c.id); dropCrowd(c); feed(c.name + ' left', '#ffffff'); }
  }
  if (added) { mp.lastFull = -99; send({ t: 'start', dur: MP.duration, crowds: crowdMetas(), map: curMap.id, late: true }); }
}
function dropCrowd(c) {
  if (c.alive) {
    for (const u of c.units) { u.crowd = null; u.w = 1; u.r = CONFIG.units.radius; u.vx = rnd(-120, 120); u.vy = rnd(-120, 120); }
    c.units.length = 0; freeUnit(c.leader); c.alive = false;
  }
  crowds.splice(crowds.indexOf(c), 1);
}
function netHostTick(dt) {
  if (!mp.started) return;
  for (const c of crowds) {
    if (c.alive || !c.respawnAt || game.time < c.respawnAt) continue;
    const sp = findSpawn();
    if (respawnCrowd(c, sp.x, sp.y)) {
      if (!c.isPlayer && !c.remote) { c.ai.tx = sp.x; c.ai.ty = sp.y; c.ai.chase = null; }
      if (c === player) { cam.x = sp.x; cam.y = sp.y; feed('Back in the game!', '#ffffff', true); }
      net.events.push({ t: 'r', id: c.id });
    } else c.respawnAt = game.time + 1;
  }
  if (player.alive) mp.peak = Math.max(mp.peak, crowdSize(player));
  if (game.time - mp.syncAt > 1) { mp.syncAt = game.time; hostSyncPlayers(); for (const c of crowds) if (c.remote && game.time - (c.inAt || 0) > 2.5) c.inBoost = false; }
  // snapshot rate shrinks as more clients join, so total messages per second stay inside the realtime quota
  const clients = Math.max(1, crowds.filter((c) => c.remote).length), hz = Math.max(3, Math.min(MP.snapHz, Math.floor(MP.msgBudget / clients)));
  mp.snapAcc += dt;
  if (mp.snapAcc >= 1 / hz) { mp.snapAcc = 0; sendSnapshot(); }
}
function sendSnapshot() {
  const r = Math.round, cs = [];
  for (const c of crowds) {
    if (!c.alive) { cs.push([c.id, 0, 0, 0, 0, 0, 0, 0, 0, 0]); continue; }
    const L = c.leader, fx = FX_KEYS.map((k) => Math.max(0, r(((c.fx[k] || 0) - game.time) * 10) / 10));
    cs.push([c.id, r(L.x), r(L.y), r(L.vx), r(L.vy), c.count, c.boosting ? 1 : 0, r(c.speed), 1, fx.some((v) => v > 0) ? fx : 0]);
  }
  const full = game.time - mp.lastFull > 3; if (full) mp.lastFull = game.time;
  const changed = [], cur = new Set();                                   // civilians: only send the ones that moved
  for (let i = 0; i < units.length; i++) {
    const u = units[i]; if (!u.active || u.crowd) continue;
    cur.add(u.uid); const x = r(u.x), y = r(u.y), l = mp.lastN.get(u.uid);
    if ((full || !l || Math.abs(l[0] - x) >= 1 || Math.abs(l[1] - y) >= 1) && (full || changed.length < MP.maxNeutralsPerSnap * 3)) { changed.push(u.uid, x, y); mp.lastN.set(u.uid, [x, y]); }
  }
  const gone = []; for (const k of mp.lastN.keys()) if (!cur.has(k)) { gone.push(k); mp.lastN.delete(k); }
  const pkAll = pickups.map((p) => [r(p.x), r(p.y), PK_NAMES.indexOf(p.type), p.on ? 1 : 0]), sig = JSON.stringify(pkAll), pk = (full || sig !== mp.pkSig) ? pkAll : null; mp.pkSig = sig;   // pickups only when they changed
  send({ t: 's', q: ++mp.seq, ht: Math.round(game.time * 1000) / 1000, f: full ? 1 : 0, tl: r(game.timeLeft * 10) / 10, c: cs, n: b64(changed), r: b64(gone),
    p: pk, e: net.events.splice(0) });
}
function standings() {
  const m = new Map();
  for (const c of crowds) {
    const key = c.team ? 't' + c.team : 'c' + c.id;
    const e = m.get(key) || { name: c.team ? TEAMS[c.team].name + ' team' : c.name, color: c.team ? TEAMS[c.team].color : c.color, total: 0, ids: [] };
    e.total += c.alive ? c.count : 0; e.ids.push(c.id); m.set(key, e);
  }
  return [...m.values()].sort((a, b) => b.total - a.total);
}
function netFinishMatch() {
  if (mp.ended) return; mp.ended = true; game.state = 'over';
  const msg = { t: 'end', st: standings() }; send(msg); showResult(msg);
}

/* --------------------------------------------------------------- CLIENT side ----
   SMOOTH PLAYBACK: other crowds and civilians are drawn slightly in the past (about 1.5 snapshot gaps), between two
   snapshots we already have, so network hiccups and slow snapshot rates never show as jerks. The clock drifts gently
   (a few % faster or slower) to stay that far behind the host, and re-syncs if it falls far out. Your own crowd is still
   predicted instantly on your device. */
function netClockOnSnapshot(ht) {
  if (mp.lastHt != null) { const gap = ht - mp.lastHt; if (gap > 0.02 && gap < 1.2) mp.snapGap += (gap - mp.snapGap) * 0.15; }
  mp.lastHt = ht;
  const want = ht - Math.min(0.5, mp.snapGap * 1.5 + 0.08);
  if (mp.rt == null || Math.abs(mp.rt - want) > 0.7) { mp.rt = want; mp.rtErr = 0; } else mp.rtErr += (want - mp.rt - mp.rtErr) * 0.2;
}
function netClockStep(dt) { if (mp.rt != null) mp.rt += dt * (1 + clamp(mp.rtErr * 0.8, -0.08, 0.08)); }
/* Position/velocity of a crowd leader at playback time t from its buffer [t,x,y,vx,vy, ...]; curved (Hermite) between samples. */
const _sm = { x: 0, y: 0, vx: 0, vy: 0 };
function sampleCrowd(b, t) {
  const n = b.length; if (!n) return false;
  if (t <= b[0]) { _sm.x = b[1]; _sm.y = b[2]; _sm.vx = b[3]; _sm.vy = b[4]; return true; }
  for (let i = n - 5; i >= 0; i -= 5) {
    if (b[i] > t) continue;
    if (i + 5 < n) {
      const T = b[i + 5] - b[i], s = T > 0 ? (t - b[i]) / T : 1, s2 = s * s, s3 = s2 * s;
      const h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2;
      _sm.x = h00 * b[i + 1] + h10 * T * b[i + 3] + h01 * b[i + 6] + h11 * T * b[i + 8];
      _sm.y = h00 * b[i + 2] + h10 * T * b[i + 4] + h01 * b[i + 7] + h11 * T * b[i + 9];
      _sm.vx = b[i + 3] + (b[i + 8] - b[i + 3]) * s; _sm.vy = b[i + 4] + (b[i + 9] - b[i + 4]) * s;
    } else {                                                                  // ran past the newest sample: coast briefly on its velocity
      const e = Math.min(0.25, t - b[i]); _sm.x = b[i + 1] + b[i + 3] * e; _sm.y = b[i + 2] + b[i + 4] * e; _sm.vx = b[i + 3]; _sm.vy = b[i + 4];
    }
    return true;
  }
  return false;
}

function clientStartMatch(m) {
  mp.snapAt = performance.now(); mp.warned = false; mp.rt = null; mp.lastHt = null; mp.snapGap = 0.2;
  if (mp.started) { ensureCrowds(m.crowds); return; }
  setMap(m.map);                                              // the host's map decides the layout
  resetWorld(); net.mode = 'client'; mp.started = true; mp.ended = false; pickups.length = 0; player = null;
  game.timeLeft = m.dur; game.state = 'playing'; ensureCrowds(m.crowds);
  player = crowdById(net.id); cam.x = cam.y = WORLD / 2; cam.zoom = input.touch ? CONFIG.camera.touchZoomMax : CONFIG.camera.zoomMax; updatePerspective();
  enterMatchUi(); feed('Match started! Teammates share a colour. Biggest team when time runs out wins.', '#ffffff', true);
}
function ensureCrowds(list) {
  for (const meta of list) {
    if (crowdById(meta.id)) continue;
    const c = makeCrowd(meta.name, meta.color, WORLD / 2, WORLD / 2, meta.id === net.id, 0, { id: meta.id, team: meta.team, kind: meta.kind });
    c.alive = false; freeUnit(c.leader);                              // appears when the first snapshot says where it is
    if (meta.id === net.id) player = c;
  }
}
function clientRemoveCrowd(c) {
  burst(c.leader.x, c.leader.y, c.color, 20, 200);
  for (const u of c.units) freeUnit(u);
  c.units.length = 0; freeUnit(c.leader); c.alive = false; c.count = 1; c.net = null;
}
/* Make this crowd's figures add up to `count` people (the host is the authority on the number). */
function clientSyncCount(c, count) {
  let sum = 1; for (const u of c.units) sum += u.w;
  while (sum > count && c.units.length) {
    let k = -1; for (let i = c.units.length - 1; i >= 0; i--) if (c.units[i].w === 1) { k = i; break; }
    const u = c.units[k >= 0 ? k : c.units.length - 1]; sum -= u.w;
    const last = c.units.pop(); if (last !== u) { c.units[u.idx] = last; last.idx = u.idx; }
    freeUnit(u);
  }
  const L = c.leader;
  while (sum < count) {
    const u = allocUnit(L.x, L.y); if (!u) break;
    u.crowd = c; u.idx = c.units.length; c.units.push(u); u.popT = game.time; sum += 1;
  }
  c.count = sum;
  if (c.units.length > CONFIG.crowd.maxVisual + 15) compactCrowd(c);
  c.count = count;
}
function clientOnSnapshot(s) {
  mp.snapAt = performance.now(); game.timeLeft = s.tl;
  const ht = s.ht != null ? s.ht : performance.now() / 1000; netClockOnSnapshot(ht);
  for (const e of s.c) {
    const c = crowdById(e[0]); if (!c) continue;
    const alive = e[8] === 1;
    if (alive && !c.alive) { respawnCrowd(c, e[1], e[2]); c.nb = []; if (c === player) { cam.x = e[1]; cam.y = e[2]; } }
    else if (!alive && c.alive) clientRemoveCrowd(c);
    if (!alive) continue;
    const n = c.net || (c.net = {}); n.x = e[1]; n.y = e[2]; n.vx = e[3]; n.vy = e[4]; n.speed = e[7]; n.boost = e[6];
    const b = c.nb || (c.nb = []);
    if (b.length && ht <= b[b.length - 5]) b.length = 0;                     // host clock went backwards (new match): start over
    b.push(ht, e[1], e[2], e[3], e[4]);
    if (b.length > 60 && mp.rt != null) { let k = 0; while (k + 10 < b.length && b[k + 5] < mp.rt - 0.5) k += 5; if (k) b.splice(0, k); }
    c.fx = {}; if (e[9]) FX_KEYS.forEach((k, i) => { if (e[9][i] > 0) c.fx[k] = game.time + e[9][i]; });
    if (c.count !== e[5]) { const old = c.count; clientSyncCount(c, e[5]); if (c === player && e[5] > old) { sfxCollect(); bounceCount(); haptic(8); } }
  }
  const ch = unb64(s.n), gone = unb64(s.r);                                 // civilians
  for (let i = 0; i < ch.length; i += 3) {
    let u = mp.neutrals.get(ch[i]);
    if (!u) { u = allocUnit(ch[i + 1], ch[i + 2]); if (!u) continue; mp.neutrals.set(ch[i], u); u.t0 = u.t1 = ht; u.x0 = u.x1 = ch[i + 1]; u.y0 = u.y1 = ch[i + 2]; }
    else { u.x0 = u.x; u.y0 = u.y; u.t0 = mp.rt != null ? Math.min(mp.rt, ht - 0.03) : ht; u.t1 = ht; u.x1 = ch[i + 1]; u.y1 = ch[i + 2]; }   // walk on from where it is drawn now to the new spot, so it never jumps
    u.seenQ = s.q;
  }
  for (let i = 0; i < gone.length; i++) { const u = mp.neutrals.get(gone[i]); if (u) { freeUnit(u); mp.neutrals.delete(gone[i]); } }
  if (s.f) for (const [k, u] of mp.neutrals) if (u.seenQ !== s.q) { freeUnit(u); mp.neutrals.delete(k); }
  if (s.p) { pickups.length = 0; for (const p of s.p) pickups.push({ x: p[0], y: p[1], type: PK_NAMES[p[2]] || 'magnet', on: !!p[3], respawnAt: 0 }); }
  for (const e of s.e) {
    if (e.t === 'f') feed(e.x, e.c, true);
    else if (e.t === 'd' && e.id === net.id) { feed('You were absorbed - respawning...', '#ffffff', true); sfxLose(); haptic(60); }
    else if (e.t === 'r' && e.id === net.id) feed('Back in the game!', '#ffffff', true);
    else if (e.t === 'pw' && e.id === net.id) { feed(PK_TYPES[e.type].label + '!', PK_TYPES[e.type].color, true); sfxPower(); haptic(25); }
  }
}
function netSendInput() {
  if (!player || !player.alive) return;
  if (!mp.inReady || !mp.myIn) return;
  const a0 = readPlayerDirection(), ang = a0 === null ? player.angle : a0, b = wantsBoost() ? 1 : 0, now = performance.now(), gap = now - mp.inputAt;
  const boostFlip = b !== mp.lastIn.b;
  if (gap < (boostFlip ? MP.inBoostGap : MP.inMinGap)) return;
  if (boostFlip || Math.abs(angDiff(mp.lastIn.a, ang)) > 0.08 || gap > MP.inBeat) {
    mp.inputAt = now; mp.lastIn = { a: ang, b }; mp.myIn.send({ type: 'broadcast', event: 'i', payload: { a: +ang.toFixed(2), b } });
  }
}
/* One frame on a client: no authority, just smooth motion of what the host reported. */
function netClientFrame(dt, rdt) {
  rdt = rdt || dt; const pdt = Math.min(0.1, rdt);                             // slow phone frames: playback and your own crowd still move in real time
  game.time += dt; game.timeLeft = Math.max(0, game.timeLeft - dt);
  rebuildGrid(); updateCamera(dt);
  const idle = (performance.now() - mp.snapAt) / 1000;                         // watchdog: the host (or our connection) went quiet
  if (idle > MP.giveUp) { mpFail('Lost the connection to the host.'); return; }
  if (idle > MP.hostSilence && !mp.warned) { mp.warned = true; feed('Connection is slow - reconnecting...', '#ffcf33', true); }
  else if (idle < 2 && mp.warned) { mp.warned = false; feed('Reconnected!', '#4ade80', true); }
  const age = Math.min(0.4, (performance.now() - mp.snapAt) / 1000);
  netClockStep(rdt);
  for (const c of crowds) {
    if (!c.alive || !c.net) continue;
    const L = c.leader, n = c.net;
    if (c === player) {                                                    // predicted locally; only a real disagreement with the host is corrected, gently
      updateLeader(c, pdt);
      const tx = n.x + n.vx * (age + 0.1), ty = n.y + n.vy * (age + 0.1), ex = tx - L.x, ey = ty - L.y, err = Math.hypot(ex, ey);
      if (err > 260) { L.x = tx; L.y = ty; } else if (err > 28) { const k = Math.min(1, 2.5 * pdt) * (err - 28) / err; L.x += ex * k; L.y += ey * k; }
    } else {
      if (c.nb && mp.rt != null && sampleCrowd(c.nb, mp.rt)) { L.x = _sm.x; L.y = _sm.y; L.vx = _sm.vx; L.vy = _sm.vy; }
      else { const k = Math.min(1, 12 * dt); L.x += (n.x - L.x) * k; L.y += (n.y - L.y) * k; L.vx = n.vx; L.vy = n.vy; }
      c.speed = n.speed; c.boosting = !!n.boost;
      if (L.vx * L.vx + L.vy * L.vy > 4) c.angle = Math.atan2(L.vy, L.vx);
      pushTrail(c);
    }
  }
  for (const c of crowds) {
    if (!c.alive) continue;
    for (let j = 0; j < c.units.length; j++) { const u = c.units[j]; updateFollower(u, c, j, Math.min(0.066, pdt), inView(u.x, u.y, 60)); }
  }
  const rt = mp.rt != null ? mp.rt : 0, idt = rdt > 0 ? 1 / rdt : 0;
  for (const u of mp.neutrals.values()) {                                  // civilians walk evenly between the spots the host reported
    const f = u.t1 > u.t0 ? clamp((rt - u.t0) / (u.t1 - u.t0), 0, 1) : 1, nx = u.x0 + (u.x1 - u.x0) * f, ny = u.y0 + (u.y1 - u.y0) * f;
    u.vx = (nx - u.x) * idt; u.vy = (ny - u.y) * idt; u.x = nx; u.y = ny;
  }
  updateFx(dt);
  if (player && player.alive) mp.peak = Math.max(mp.peak, crowdSize(player));
  netSendInput();
  updateHud(dt);
}

/* ----------------------------------------------------------------- HUD + result ---- */
function netTeamsHud() {
  const totals = new Map();
  for (const c of crowds) if (c.team) totals.set(c.team, (totals.get(c.team) || 0) + (c.alive ? c.count : 0));
  $('teams').innerHTML = [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([t, v]) => '<span class="tchip" style="border-color:' + TEAMS[t].color + '">' + TEAMS[t].name + ' <b>' + v + '</b></span>').join('');
}
function enterMatchUi() {
  net.uiOpen = false; $('lobby').classList.add('hidden'); $('mpMenu').classList.add('hidden'); el.overlay.classList.add('hidden'); el.overlay.classList.remove('mpResult');
  $('restartBtn').textContent = 'Leave'; el.count.classList.remove('bounce'); boardTimer = 0; shownCount = -1; initAudio(); mobileSetup();
}
function showResult(m) {
  mp.started = false; game.state = 'over';
  const win = m.st[0] && m.st[0].ids.includes(net.id), E = CONFIG.economy;
  const earned = win ? E.winCoins + Math.floor(mp.peak / 5) : Math.floor(mp.peak / E.loseDivisor);
  if (mp.peak > save.best) save.best = mp.peak;
  if (win) save.wins++;
  save.coins += earned; persist();
  win ? sfxWin() : sfxLose();
  const lines = m.st.slice(0, 5).map((e, i) => (i + 1) + '. ' + e.name + ' - ' + e.total).join('\n');
  showOverlay(win ? 'Victory!' : 'Match over', lines + '\nYour peak crowd: ' + mp.peak + '\n+' + earned + ' coins' + (win ? ' for winning!' : '') + ' (total ' + save.coins + ')', 'Back to lobby');
  el.overlay.classList.add('mpResult'); el.hint.textContent = '';
}

/* ----------------------------------------------------------------------- UI ---- */
function setMpError(t) { const e = $('mpErr'); e.textContent = t || ''; e.classList.toggle('hidden', !t); }
function openMpMenu(open) {
  net.uiOpen = open; $('mpMenu').classList.toggle('hidden', !open);
  if (open) { $('mpName').value = save.name || ''; $('mpConnecting').classList.add('hidden'); }
}
function showLobby() { net.uiOpen = true; $('mpMenu').classList.add('hidden'); $('lobby').classList.remove('hidden'); renderLobby(); }
function toLobbyView() {                                    // after a match: everyone returns to the lobby
  mp.started = false; mp.ended = false; el.overlay.classList.add('hidden'); el.overlay.classList.remove('mpResult');
  net.uiOpen = true; $('lobby').classList.remove('hidden'); renderLobby();
}
function inviteUrl(team) { return location.origin + location.pathname + '?room=' + mp.code + (team ? '&team=' + team : ''); }
function copyText(text, done) {
  const fallback = () => { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); } catch (e) { /* ignore */ } t.remove(); done(); };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
}
function flash(btn, text) { const o = btn.dataset.o || btn.textContent; btn.dataset.o = o; btn.textContent = text; setTimeout(() => { btn.textContent = o; }, 1400); }
function renderLobby() {
  if (!mp.code || $('lobby').classList.contains('hidden')) return;
  $('lbCode').textContent = mp.code;
  const ps = [...mp.players.values()].sort((a, b) => (b.host - a.host) || a.name.localeCompare(b.name));
  $('lbPlayers').innerHTML = ps.map((p) => '<div class="lbRow"><span class="dot" style="background:' + (teamColor(p.team) || p.color) + '"></span><span class="nm">' + esc(p.name) + (p.id === net.id ? ' (you)' : '') + '</span>' +
    (p.host ? '<b class="badge">HOST</b>' : '') + '<span class="tm">' + TEAMS[p.team].name + '</span></div>').join('');
  $('lbTeams').innerHTML = TEAMS.map((t, i) => '<button class="tbtn' + (net.team === i ? ' on' : '') + '" data-t="' + i + '" style="' + (t.color ? 'border-color:' + t.color : '') + '">' + t.name + '</button>').join('');
  $('lbInvites').innerHTML = TEAMS.slice(1).map((t, i) => '<button class="btn inv" data-t="' + (i + 1) + '" style="border-color:' + t.color + '">Invite ' + t.name + '</button>').join('');
  $('lbHostBox').classList.toggle('hidden', !mp.isHost); $('lbWait').classList.toggle('hidden', mp.isHost);
  $('lbMapPick').textContent = mapById(save.map).name; $('lbLvlPick').textContent = levelById(save.level).name;
  const host = ps.find((p) => p.host);
  $('lbWait').textContent = 'Waiting for the host to start...' + (host ? ' (' + mapById(host.map).name + ', ' + levelById(host.level).name + ' bots)' : '');
  $('lbBotsVal').textContent = mp.bots; $('lbCount').textContent = ps.length + (ps.length === 1 ? ' player' : ' players');
}
function netBackToLobby() { if (mp.isHost) send({ t: 'lobby' }); toLobbyView(); }
function netLeave(msg) {
  mpDisconnect(); net.mode = 'solo'; net.uiOpen = false; net.team = 0; net.events = [];
  $('lobby').classList.add('hidden'); $('mpMenu').classList.add('hidden'); $('teams').innerHTML = '';
  $('restartBtn').textContent = 'Restart' + KB('R'); el.overlay.classList.remove('mpResult');
  startGame(); game.state = 'menu'; showOverlay('Crowd Rush', mp.menuMsg || '', 'Play'); el.overlay.classList.remove('hidden');
  if (msg) { setMpError(msg); openMpMenu(true); }
}
function randomCode() { const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; let s = ''; for (let i = 0; i < 5; i++) s += L[(Math.random() * L.length) | 0]; return s; }
function takeName() { const v = $('mpName').value.trim().slice(0, 14); if (v) { save.name = v; persist(); } else if (!save.name) { save.name = 'Guest' + Math.floor(rnd(100, 999)); persist(); } return save.name; }

function initMultiplayerUi() {
  mp.menuMsg = el.msg.textContent;
  $('mpBtn').addEventListener('click', () => { setMpError(''); openMpMenu(true); });
  $('mpBack').addEventListener('click', () => openMpMenu(false));
  $('mpCreate').addEventListener('click', () => { takeName(); net.team = 0; mpConnect(randomCode(), true); });
  const join = () => { const code = $('mpCode').value.trim().toUpperCase().replace(/[^A-Z]/g, ''); if (code.length < 4) return setMpError('Enter the room code you were sent.'); takeName(); mpConnect(code, false); };
  $('mpJoin').addEventListener('click', join);
  $('mpCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
  $('lbCopy').addEventListener('click', (e) => copyText(inviteUrl(0), () => flash(e.target, 'Copied!')));
  $('lbShare').addEventListener('click', () => {
    const data = { title: 'Crowd Rush', text: 'Join my Crowd Rush room!', url: inviteUrl(0) };
    if (navigator.share) navigator.share(data).catch(() => {}); else copyText(data.url, () => flash($('lbShare'), 'Link copied!'));
  });
  $('lbInvites').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) copyText(inviteUrl(+b.dataset.t), () => flash(b, 'Copied!')); });
  $('lbTeams').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b || !mp.ch) return; net.team = +b.dataset.t; mp.ch.track(presenceInfo()); });
  const hostPick = (key, list) => { save[key] = nextOf(list, save[key]); persist(); updateSkinUI(); renderLobby(); if (mp.ch) mp.ch.track(presenceInfo()); };
  $('lbMapBtn').addEventListener('click', () => hostPick('map', MAPS));
  $('lbLvlBtn').addEventListener('click', () => hostPick('level', LEVELS));
  $('lbBotsMinus').addEventListener('click', () => { mp.bots = Math.max(0, mp.bots - 1); renderLobby(); });
  $('lbBotsPlus').addEventListener('click', () => { mp.bots = Math.min(MP.maxBots, mp.bots + 1); renderLobby(); });
  $('lbStart').addEventListener('click', () => { if (mp.isHost) hostStartMatch(); });
  $('lbLeave').addEventListener('click', () => netLeave());
  el.btn.addEventListener('click', () => { if (net.mode !== 'solo') netBackToLobby(); });
  // an invite link opens straight into the room
  const q = new URLSearchParams(location.search), room = (q.get('room') || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (room.length >= 4) {
    const t = +q.get('team'); net.team = t >= 1 && t < TEAMS.length ? t : 0;
    $('mpCode').value = room; if (!save.name) { save.name = 'Guest' + Math.floor(rnd(100, 999)); persist(); }
    history.replaceState(null, '', location.pathname);                       // keep the address bar clean
    mpConnect(room, false);
  }
}
initMultiplayerUi();

/* ------------------------------------------------------------- background driver ----
   A hosting tab that is hidden (phone locked, other tab in front) stops getting animation frames, which would freeze the match for
   everybody. A Web Worker timer is not throttled like page timers, so while hidden it keeps stepping the simulation (no drawing). */
(function backgroundHost() {
  let worker = null, lastT = 0, debt = 0;
  try {
    const url = URL.createObjectURL(new Blob(['setInterval(function(){postMessage(1)},100)'], { type: 'text/javascript' }));
    worker = new Worker(url);
  } catch (e) { worker = null; }
  if (!worker) return;
  worker.onmessage = () => {
    const now = performance.now();
    if (!document.hidden || net.mode !== 'host' || !mp.started) { lastT = now; debt = 0; return; }
    debt = Math.min(2000, debt + (now - lastT)); lastT = now;
    let guard = 0;
    while (debt >= 50 && guard++ < 40) { debt -= 50; try { tick(last + 50, false); } catch (e) { break; } }
  };
})();
