'use strict';
/* =====================================================================
   CROWD RUSH - an .io style crowd game (HTML5 Canvas, vanilla JS)
   Sections: CONFIG, utils, pools, input, audio, world, units, bots,
             combat, camera, rendering, UI, game loop.
   ===================================================================== */

/* ---------------------------------------------------------------------
   CONFIG - every tunable number lives here.
   --------------------------------------------------------------------- */
const CONFIG = {
  world: { size: 4440, blockSize: 220, road: 150, buildingChance: 0.35, buildingInset: 12 }, // buildingChance = share of blocks that are solid 3D buildings
  // Map power-ups (grab them with your leader; bots grab them too)
  powerups: { count: 10, respawnSec: 12, radius: 24, duration: { magnet: 9, speed: 6, shield: 6 } },
  // Coins: earned every round (a lot more when you WIN), spent in the shop on skins and permanent upgrades.
  economy: { winCoins: 100, loseDivisor: 20 },   // win = winCoins + peak/5; loss = peak/loseDivisor
  skins: [
    { name: 'Azure', color: '#2f9bff', price: 0 }, { name: 'Crimson', color: '#ff4d4d', price: 150 }, { name: 'Lime', color: '#7bd83a', price: 300 },
    { name: 'Violet', color: '#a855f7', price: 500 }, { name: 'Rose', color: '#ff6fb5', price: 800 }, { name: 'Gold', color: '#ffcf33', price: 1000 },
  ],
  upgrades: [
    { id: 'head', name: 'Head Start', desc: 'Start each round with +2 people', prices: [200, 450, 900] },
    { id: 'magnet', name: 'Strong Magnet', desc: '+12% magnet range', prices: [250, 500, 1000] },
    { id: 'boost', name: 'Fast Recharge', desc: 'Boost refills 35% faster', prices: [200, 400, 800] },
  ],
  milestones: [25, 50, 100, 250, 500, 1000, 2000],
  magnet: { leaderRadius: 95, perSqrt: 9, max: 230, followerRadius: 56, accel: 750, maxSpeed: 300 }, // pulls nearby civilians toward crowds
  round: { seconds: 300 },                 // timer; highest crowd wins when it hits 0
  player: { name: 'You', color: '#2f9bff', startFollowers: 0 }, // you start as a lone leader (crowd of 1)
  speed: {
    leader: 190,          // leader px/sec
    followerBoost: 1.15,  // followers can move this much faster than leader to catch up
    turnRate: 4.5,        // rad/sec leader turning speed
    boostMult: 1.6,       // speed multiplier while boosting
    sizeSlowPerUnit: 0.0007, // bigger crowds are slightly slower...
    minSizeSpeed: 0.78,      // ...but never below this fraction
  },
  boost: { max: 100, drain: 40, regen: 16, minToStart: 20 },
  units: { radius: 8, leaderRadius: 13, maxUnits: 3200, collectExtra: 3, fightExtra: 1 },
  civilians: {
    count: 800,           // neutral people kept on the map
    respawnPerSec: 45,
    clusterChance: 0.65,  // fraction spawned in little crowds
    colors: ['#c9d1e0', '#b8c2d6', '#dde3ee'],
  },
  bots: {
    count: 12,            // 8-14 recommended
    startMin: 1, startMax: 3,
    graceSeconds: 12,     // nobody (bots or player alike) gets hunted for this long after a round starts
    turnRate: 2.6,        // bots turn slower than the player (rad/sec)
    speedMult: 0.85,      // bots' leader speed vs the player's
    thinkInterval: 0.65,  // sec between AI decisions
    sight: 360,           // px they can see crowds
    fleeRatio: 1.15,      // flee crowds bigger than own * this
    chaseRatio: 1.3,      // consider chasing crowds smaller than own / this
    aggressionMin: 0.3, aggressionMax: 0.9, // per-bot chance to chase prey
    difficultyPerUnit: 0.004, // difficulty bonus per player unit...
    difficultyMax: 0.3,      // ...capped (scales bot speed, sight, aggression)
  },
  combat: {
    grabInterval: 0.04,   // sec between units the bigger crowd merges from a smaller one it touches (higher = easier to escape)
    leaderDuelRatio: 2.0, // (unused for unequal crowds now; kept for tuning ties)
    shakeOnKillSize: 8,   // shake when a crowd at least this big is eliminated near you
  },
  flock: {
    separation: 230, alignment: 0.35, cohesion: 0.6,
    neighborRadius: 40, maxNeighbors: 10,
    trailStep: 8, trailLen: 160,  // leader breadcrumb trail used for snake-like following
    baseDistance: 24, distPerSqrt: 11, spreadBase: 7, spreadPerSqrt: 2.8,
  },
  // Zoom starts very close at crowd size 1 and pulls back smoothly as the crowd grows:
  // zoom = zoomMax * (1 + (size-1)/zoomSizeScale) ^ -zoomPower, never below zoomMax * minZoomRatio.
  camera: { tilt: 0.6, horizon: 0.2, playerRow: 0.7, kFogStart: 0.6, kFogEnd: 0.28, // tilt: 0 = flat top-down, higher = steeper foreshortening; fog hides the far map
    zoomMax: 1.15, touchZoomMax: 0.9, zoomSizeScale: 14, zoomPower: 0.45, minZoomRatio: 0.27, follow: 6, zoomFollow: 0.9 }, // zoomFollow: lower = slower zoom animation
  // Big crowds are shown as bigger "group" figures: every 5 same-sized people merge into 1 figure (the count stays exact).
  crowd: { maxVisual: 120, mergeGroup: 5 },
  grid: { cell: 48 },
  fx: { maxParticles: 900, shakeDecay: 7 },
  colors: { road: '#171f2d', block: '#243049', blockEdge: '#2f3d5c', border: '#ff4d6d', bg: '#0b111b' },
  names: ['Blobby', 'Mob Boss', 'Swarm', 'Pixel Pack', 'Riot', 'Hordey', 'Zerg', 'Wolfpack',
          'Stampede', 'Herd', 'Gang Gang', 'Nomads', 'Legion', 'Mosh Pit', 'Throng', 'Rowdy'],
  botHues: [0, 20, 45, 70, 100, 130, 160, 260, 285, 310, 335, 355],
};

/* ---------------------------------------------------------------------
   UTILS
   --------------------------------------------------------------------- */
const TAU = Math.PI * 2;
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
function angDiff(a, b) { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; }
function shuffle(arr) { for (let i = arr.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; }
const WORLD = CONFIG.world.size;

/* ---------------------------------------------------------------------
   POOLS - units and particles are pre-allocated and recycled (no GC churn).
   --------------------------------------------------------------------- */
const units = [];
const freeUnits = [];
for (let i = 0; i < CONFIG.units.maxUnits; i++) {
  const u = { uid: i, active: false, x: 0, y: 0, vx: 0, vy: 0, r: CONFIG.units.radius,
              crowd: null, idx: 0, ox: 0, oy: 0, isLeader: false, shade: 0, face: 1, popT: -9, w: 1 };
  units.push(u);
  freeUnits.push(u);
}
function allocUnit(x, y) {
  const u = freeUnits.pop();
  if (!u) return null;
  u.active = true; u.x = x; u.y = y; u.vx = 0; u.vy = 0; u.crowd = null; u.isLeader = false;
  u.r = CONFIG.units.radius; u.ox = rnd(-1, 1); u.oy = rnd(-1, 1); u.shade = (Math.random() * 3) | 0; u.face = Math.random() < 0.5 ? 1 : -1; u.popT = -9; u.w = 1; // w = how many people this figure stands for
  return u;
}
function freeUnit(u) { if (!u.active) return; u.active = false; u.crowd = null; freeUnits.push(u); }

const particles = [];
for (let i = 0; i < CONFIG.fx.maxParticles; i++) particles.push({ on: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, size: 3, color: '#fff', ring: false });
let particleCursor = 0;
function spawnParticle(x, y, vx, vy, life, size, color, ring) {
  // ring-buffer reuse: the oldest particle gets overwritten when the pool is full
  const p = particles[particleCursor]; particleCursor = (particleCursor + 1) % particles.length;
  p.on = true; p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.life = life; p.max = life; p.size = size; p.color = color; p.ring = !!ring;
}

/* ---------------------------------------------------------------------
   INPUT - keyboard + virtual joystick (touch)
   --------------------------------------------------------------------- */
const input = { keys: {}, joyActive: false, joyId: null, joyX: 0, joyY: 0, boost: false, touch: false };
const joystick = { baseX: 0, baseY: 0, radius: 62 };
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d', { alpha: false });   // opaque canvas: cheaper compositing
let W = 0, H = 0, DPR = 1;
/* Render quality ladder. The governor in frame() steps down when frames get slow and back up when there is headroom. */
const QUALITY = [{ dpr: 2, rows: 1, spark: 1 }, { dpr: 1.5, rows: 1.3, spark: 0.6 }, { dpr: 1.25, rows: 1.6, spark: 0.35 }, { dpr: 1, rows: 2, spark: 0.2 }, { dpr: 0.8, rows: 2.6, spark: 0 }];
let qLevel = 0, qBase = 0, govAvg = 0.0167, govT = 0, govUp = 0, lastRaw = 0, mmTick = 0;

window.addEventListener('keydown', (e) => {
  if (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;     // typing a name / room code
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  input.keys[k] = true;
  if (k === 'm') toggleMute();
  if (k === 'r' && !shopIsOpen && net.mode === 'solo' && !net.uiOpen) startGame();
  if ((k === 'enter' || k === ' ') && game.state !== 'playing' && !shopIsOpen && net.mode === 'solo' && !net.uiOpen) startGame();
  if (k === 'escape' && shopIsOpen) openShop(false);
});
window.addEventListener('keyup', (e) => { input.keys[e.key.toLowerCase()] = false; });
window.addEventListener('blur', () => { input.keys = {}; });

function joyFromTouch(t) {
  let dx = t.clientX - joystick.baseX, dy = t.clientY - joystick.baseY;
  const d = Math.hypot(dx, dy);
  if (d > joystick.radius) { dx = dx / d * joystick.radius; dy = dy / d * joystick.radius; }
  input.joyX = dx / joystick.radius; input.joyY = dy / joystick.radius;
}
input.touch = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || 'ontouchstart' in window;
// Floating joystick: it appears wherever the thumb lands on the left 60% of the screen.
canvas.addEventListener('touchstart', (e) => {
  input.touch = true; initAudio();
  for (const t of e.changedTouches) {
    if (!input.joyActive && t.clientX < window.innerWidth * 0.6) {
      input.joyActive = true; input.joyId = t.identifier;
      joystick.baseX = t.clientX; joystick.baseY = t.clientY; joyFromTouch(t);
    } else if (input.zoneBoostId === null || input.zoneBoostId === undefined) {
      input.zoneBoostId = t.identifier; input.boost = true; haptic(10); // any right-side thumb = boost
    }
  }
  e.preventDefault();
}, { passive: false });
canvas.addEventListener('touchmove', (e) => {
  for (const t of e.changedTouches) if (t.identifier === input.joyId) joyFromTouch(t);
  e.preventDefault();
}, { passive: false });
const touchEnd = (e) => {
  for (const t of e.changedTouches) if (t.identifier === input.zoneBoostId) { input.zoneBoostId = null; input.boost = false; }
  for (const t of e.changedTouches) if (t.identifier === input.joyId) {
    input.joyActive = false; input.joyId = null; input.joyX = input.joyY = 0;
    joystick.baseX = 90; joystick.baseY = window.innerHeight - 110; // return to the resting spot
  }
};
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('gesturestart', (e) => e.preventDefault());
canvas.addEventListener('touchend', touchEnd); canvas.addEventListener('touchcancel', touchEnd);

const boostBtn = document.getElementById('boostBtn');
boostBtn.addEventListener('touchstart', (e) => { input.touch = true; input.boost = true; boostBtn.classList.add('on'); e.preventDefault(); }, { passive: false });
const boostUp = (e) => { input.boost = false; boostBtn.classList.remove('on'); e.preventDefault(); };
boostBtn.addEventListener('touchend', boostUp, { passive: false }); boostBtn.addEventListener('touchcancel', boostUp, { passive: false });

// Mouse (desktop): the crowd steers toward the cursor; hold left button to boost.
input.mouse = { x: 0, y: 0, active: false, down: false };
canvas.addEventListener('mousemove', (e) => { input.mouse.x = e.clientX; input.mouse.y = e.clientY; input.mouse.active = true; });
input.mouse.active = true; input.mouse.downAt = 0; input.mouse.boostUntil = 0;
canvas.addEventListener('mousedown', (e) => { if (e.button === 0) { input.mouse.down = true; input.mouse.downAt = performance.now(); initAudio(); } });
window.addEventListener('mouseup', () => {
  // a quick tap (touchpad click) gives a short boost burst; holding keeps boosting
  if (input.mouse.down && performance.now() - input.mouse.downAt < 250) input.mouse.boostUntil = performance.now() + 700;
  input.mouse.down = false;
});
canvas.style.cursor = 'crosshair';
function haptic(ms) { if (input.touch && !muted && navigator.vibrate) { try { navigator.vibrate(ms); } catch (e) { /* ignore */ } } }

/* Reads the player's desired heading. Returns null if there is no input. */
function readPlayerDirection() {
  const k = input.keys;
  let dx = (k['d'] || k['arrowright'] ? 1 : 0) - (k['a'] || k['arrowleft'] ? 1 : 0);
  let dy = (k['s'] || k['arrowdown'] ? 1 : 0) - (k['w'] || k['arrowup'] ? 1 : 0);
  if (dx !== 0 || dy !== 0) { input.mouse.active = false; return Math.atan2(dy, dx); } // keys win over the mouse
  if (input.joyActive && Math.hypot(input.joyX, input.joyY) > 0.12) return Math.atan2(input.joyY, input.joyX);
  if (input.mouse.active && !input.touch && player) {
    // steer toward the point on the ground under the pointer (the view is tilted, so the screen position is un-projected)
    const L = player.leader, w = unproj(input.mouse.x, input.mouse.y);
    const mx = w.x - L.x, my = w.y - L.y;
    if (Math.hypot(mx, my) > 20 / cam.zoom) return Math.atan2(my, mx);
  }
  return null;
}
const wantsBoost = () => !!(input.keys[' '] || input.keys['shift'] || input.boost || input.mouse.down || performance.now() < input.mouse.boostUntil);

/* ---------------------------------------------------------------------
   AUDIO - tiny Web Audio synth, no assets
   --------------------------------------------------------------------- */
let audioCtx = null, muted = false, lastBeep = 0, combo = 0, comboTime = 0;
function initAudio() {
  if (audioCtx) { if (audioCtx.state === 'suspended') audioCtx.resume(); return; }
  try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { audioCtx = null; }
}
function beep(freq, dur, type, vol, slideTo) {
  if (muted || !audioCtx) return;
  const t = audioCtx.currentTime, o = audioCtx.createOscillator(), g = audioCtx.createGain();
  o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(vol || 0.08, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(audioCtx.destination); o.start(t); o.stop(t + dur + 0.02);
}
function sfxCollect() {
  const now = performance.now();
  if (now - lastBeep < 35) return; lastBeep = now;
  combo = now - comboTime < 450 ? Math.min(combo + 1, 14) : 0; comboTime = now; // pitch climbs on chains
  beep(480 + combo * 45, 0.09, 'sine', 0.07);
}
let lastKillSfx = 0;
function sfxKill() { const n = performance.now(); if (n - lastKillSfx < 60) return; lastKillSfx = n; beep(170, 0.08, 'square', 0.04, 80); }
function sfxBig() { beep(220, 0.35, 'sawtooth', 0.09, 60); }
function sfxPower() { [660, 880, 1320].forEach((f, i) => setTimeout(() => beep(f, 0.12, 'triangle', 0.09), i * 70)); }
function sfxWin() { [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => beep(f, 0.18, 'triangle', 0.1), i * 110)); }
function sfxLose() { [392, 330, 262, 196].forEach((f, i) => setTimeout(() => beep(f, 0.22, 'sawtooth', 0.08), i * 130)); }
function toggleMute() {
  muted = !muted; initAudio();
  document.getElementById('muteBtn').textContent = 'Sound: ' + (muted ? 'off' : 'on') + ' (M)';
}

/* ---------------------------------------------------------------------
   SPATIAL GRID - rebuilt every frame; used for collisions, flocking, AI
   --------------------------------------------------------------------- */
const CELL = CONFIG.grid.cell;
const GC = Math.ceil(WORLD / CELL);
const grid = Array.from({ length: GC * GC }, () => []);
const cellOf = (v) => clamp((v / CELL) | 0, 0, GC - 1);
function rebuildGrid() {
  for (let i = 0; i < grid.length; i++) grid[i].length = 0;
  for (let i = 0; i < units.length; i++) { const u = units[i]; if (u.active) grid[cellOf(u.y) * GC + cellOf(u.x)].push(u); }
}

/* ---------------------------------------------------------------------
   GAME STATE
   --------------------------------------------------------------------- */
/* Multiplayer state (see net.js). mode: 'solo' | 'host' (this browser runs the match) | 'client' (follows the host). */
const net = { mode: 'solo', id: null, room: null, team: 0, uiOpen: false, events: [] };
const allied = (a, b) => a.team !== 0 && a.team === b.team;     // teammates never fight or merge
let crowdSeq = 0;
const game = { state: 'menu', time: 0, timeLeft: CONFIG.round.seconds, shake: 0, peak: 0 };
let crowds = [];
let player = null;
const cam = { px: -9999, py: 0, x: WORLD / 2, y: WORLD / 2, zoom: 1, shx: 0, shy: 0, Wc: 1280, Hc: 720, yh: 144, yf: 504, Dp: 600, dyN: 1500, dyS: 400 };
let save = { best: 0, wins: 0, skin: 0, coins: 0, name: '', owned: null, up: { head: 0, magnet: 0, boost: 0 } };
try { const s = JSON.parse(localStorage.getItem('crowdrush.v1')); if (s) save = Object.assign(save, s); } catch (e) { /* storage unavailable */ }
if (!Array.isArray(save.owned)) {              // first run with the shop: keep skins earned under the old unlock rules
  const legacy = { Crimson: save.best >= 30, Lime: save.best >= 75, Violet: save.wins >= 1, Gold: save.best >= 300, Rose: save.wins >= 3 };
  save.owned = [0]; CONFIG.skins.forEach((sk, i) => { if (legacy[sk.name]) save.owned.push(i); });
}
function persist() { try { localStorage.setItem('crowdrush.v1', JSON.stringify(save)); } catch (e) { /* ignore */ } }

const crowdSize = (c) => c.count; // exact number of people (leader + every follower, counting merged figures by their weight)
/* Is a world point inside the visible (trapezoid-shaped) part of the ground? Used to skip work on far-away things. */
const inView = (x, y, m) => {
  const dy = y - cam.y; if (dy < -cam.dyN - m || dy > cam.dyS + m) return false;
  const k = cam.Dp / (cam.Dp - clamp(dy, -cam.dyN, cam.dyS));
  return Math.abs(x - cam.x) < cam.Wc / 2 / (cam.zoom * Math.max(k, 0.05)) + m;
};

/* ---------------------------------------------------------------------
   WORLD - city map background, civilians
   --------------------------------------------------------------------- */
/* Solid buildings: some city blocks are 3D towers nobody can walk through. */
const BSTEP = CONFIG.world.blockSize + CONFIG.world.road, BN = Math.floor(WORLD / BSTEP);
function blockHash(gx, gy) { let h = (Math.imul(gx + 11, 374761393) + Math.imul(gy + 7, 668265263)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return (h ^ (h >>> 16)) >>> 0; }
/* Returns the building style 0-3 for a block, or -1 for a walkable block (the centre block, where you spawn, is always open). */
function buildingAt(gx, gy) {
  if (gx < 0 || gy < 0 || gx >= BN || gy >= BN || (gx === BN >> 1 && gy === BN >> 1)) return -1;
  const h = blockHash(gx, gy);
  return (h % 100) < CONFIG.world.buildingChance * 100 ? (h >>> 8) % 4 : -1;
}
/* Circle-vs-footprint push-out for any unit. Cheap: checks only the 1-4 blocks the circle overlaps. */
function resolveBuildings(u) {
  const { road, blockSize: S, buildingInset: I } = CONFIG.world, r = u.r, h = road / 2;
  const gx0 = Math.floor((u.x - r - h) / BSTEP), gx1 = Math.floor((u.x + r - h) / BSTEP);
  const gy0 = Math.floor((u.y - r - h) / BSTEP), gy1 = Math.floor((u.y + r - h) / BSTEP);
  for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) {
    if (buildingAt(gx, gy) < 0) continue;
    const l = gx * BSTEP + h + I, t = gy * BSTEP + h + I, rt = l + S - 2 * I, b = t + S - 2 * I;
    const cx = clamp(u.x, l, rt), cy = clamp(u.y, t, b), dx = u.x - cx, dy = u.y - cy, d2 = dx * dx + dy * dy;
    if (d2 >= r * r) continue;
    if (d2 > 0.0001) { const d = Math.sqrt(d2); u.x = cx + dx / d * r; u.y = cy + dy / d * r; }
    else { const dl = u.x - l, dr = rt - u.x, dt = u.y - t, db = b - u.y, m = Math.min(dl, dr, dt, db);
      if (m === dl) u.x = l - r; else if (m === dr) u.x = rt + r; else if (m === dt) u.y = t - r; else u.y = b + r; }
  }
}
function insideBuilding(x, y, pad) {
  const { road, blockSize: S, buildingInset: I } = CONFIG.world, h = road / 2;
  const gx = Math.floor((x - h) / BSTEP), gy = Math.floor((y - h) / BSTEP);
  if (buildingAt(gx, gy) < 0) return false;
  const l = gx * BSTEP + h + I - pad, t = gy * BSTEP + h + I - pad;
  return x > l && x < l + S - 2 * I + 2 * pad && y > t && y < t + S - 2 * I + 2 * pad;
}
/* Bots look ahead and steer around buildings instead of grinding against walls. */
function avoidBuildings(L, a) {
  const blocked = (ang) => insideBuilding(L.x + Math.cos(ang) * 60, L.y + Math.sin(ang) * 60, 14) || insideBuilding(L.x + Math.cos(ang) * 120, L.y + Math.sin(ang) * 120, 14);
  if (!blocked(a)) return a;
  for (let k = 1; k <= 6; k++) for (const s of [1, -1]) { const t = a + s * k * 0.45; if (!blocked(t)) return t; }
  return a + Math.PI;
}

/* POWER-UPS: glowing orbs on the map. Magnet = double pull range, Turbo = free boost, Shield = can't be merged away. */
const PK_TYPES = { magnet: { color: '#ff5ad1', label: 'MAGNET' }, speed: { color: '#ffd23f', label: 'TURBO' }, shield: { color: '#4cc9ff', label: 'SHIELD' } };
const pickups = [];
const fxOn = (c, t) => !!c.fx && c.fx[t] > game.time;
function spawnPickup(p) {
  const types = Object.keys(PK_TYPES); p.type = types[(Math.random() * types.length) | 0];
  for (let i = 0; i < 12; i++) { p.x = rnd(150, WORLD - 150); p.y = rnd(150, WORLD - 150); if (!insideBuilding(p.x, p.y, 30)) break; }
  p.on = true;
}
function initPickups() {
  pickups.length = 0;
  for (let i = 0; i < CONFIG.powerups.count; i++) { const p = { x: 0, y: 0, type: 'magnet', on: false, respawnAt: 0 }; spawnPickup(p); pickups.push(p); }
}
function givePowerup(c, type) {
  c.fx[type] = game.time + CONFIG.powerups.duration[type];
  if (c.isPlayer) { feed(PK_TYPES[type].label + '!', PK_TYPES[type].color, true); sfxPower(); haptic(25); }
  else if (c.remote && net.mode === 'host') net.events.push({ t: 'pw', id: c.id, type });
}
function pickupPass() {
  const R = CONFIG.powerups.radius;
  for (let i = 0; i < pickups.length; i++) {
    const p = pickups[i];
    if (!p.on) { if (game.time >= p.respawnAt) spawnPickup(p); continue; }
    for (let j = 0; j < crowds.length; j++) {
      const c = crowds[j]; if (!c.alive) continue;
      const dx = c.leader.x - p.x, dy = c.leader.y - p.y, r = R + c.leader.r;
      if (dx * dx + dy * dy < r * r) { p.on = false; p.respawnAt = game.time + CONFIG.powerups.respawnSec; givePowerup(c, p.type); break; }
    }
  }
}
/* Event feed (top-left list of short messages) and crowd-size milestones. */
const feedEl = document.getElementById('feed');
function feed(text, color, localOnly) {
  if (net.mode === 'host' && !localOnly) net.events.push({ t: 'f', x: text, c: color });
  const d = document.createElement('div'); d.className = 'feedItem'; d.textContent = text; d.style.borderLeftColor = color || '#fff';
  feedEl.appendChild(d); while (feedEl.children.length > 4) feedEl.removeChild(feedEl.firstChild);
  setTimeout(() => { if (d.parentNode) d.parentNode.removeChild(d); }, 4500);
}
function checkMilestones() {
  const M = CONFIG.milestones, size = crowdSize(player);
  while (game.milestone < M.length && size >= M[game.milestone]) { feed('Crowd of ' + M[game.milestone] + '!', '#ffe27a', true); sfxBig(); haptic(30); game.milestone++; }
}
/* Skins */
const skinOwned = (i) => save.owned.includes(i);
const upLevel = (id) => (save.up && save.up[id]) || 0;
function skinColor() { const sk = CONFIG.skins[save.skin]; return sk && skinOwned(save.skin) ? sk.color : CONFIG.skins[0].color; }

/* Magnet: crowds pull nearby civilians toward them (leaders strongly, followers a little). */
function magnetRadius(c) { const M = CONFIG.magnet; return Math.min(M.max, M.leaderRadius + Math.sqrt(crowdSize(c)) * M.perSqrt) * (fxOn(c, 'magnet') ? 1.9 : 1) * (c.isPlayer && net.mode === 'solo' ? 1 + 0.12 * upLevel('magnet') : 1); }
function pullNeutrals(src, R, accel, dt) {
  const M = CONFIG.magnet, cr = Math.ceil(R / CELL), gx = cellOf(src.x), gy = cellOf(src.y), R2 = R * R;
  for (let yy = Math.max(0, gy - cr); yy <= Math.min(GC - 1, gy + cr); yy++) {
    for (let xx = Math.max(0, gx - cr); xx <= Math.min(GC - 1, gx + cr); xx++) {
      const cell = grid[yy * GC + xx];
      for (let j = 0; j < cell.length; j++) {
        const b = cell[j]; if (b.crowd || !b.active) continue;
        const dx = src.x - b.x, dy = src.y - b.y, d2 = dx * dx + dy * dy;
        if (d2 > R2 || d2 < 4) continue;
        const d = Math.sqrt(d2), f = accel * (0.35 + 0.65 * (1 - d / R)) * dt;   // stronger when closer
        b.vx += dx / d * f; b.vy += dy / d * f;
        const sp = Math.hypot(b.vx, b.vy); if (sp > M.maxSpeed) { b.vx *= M.maxSpeed / sp; b.vy *= M.maxSpeed / sp; }
      }
    }
  }
}
function magnetPass(dt) {
  const M = CONFIG.magnet;
  for (let i = 0; i < crowds.length; i++) {
    const c = crowds[i]; if (!c.alive) continue;
    pullNeutrals(c.leader, magnetRadius(c), M.accel * (fxOn(c, 'magnet') ? 1.8 : 1), dt);
    for (let j = 0; j < c.units.length; j++) pullNeutrals(c.units[j], M.followerRadius, M.accel * 0.5, dt);
  }
}

function spawnNeutral(x, y, vx, vy) {
  if (insideBuilding(x, y, 10)) return null;
  const u = allocUnit(clamp(x, 20, WORLD - 20), clamp(y, 20, WORLD - 20));
  if (!u) return null;
  u.vx = vx || 0; u.vy = vy || 0; return u;
}
function spawnCivilianGroup(offscreenOnly) {
  const C = CONFIG.civilians;
  let cx = 0, cy = 0;
  for (let tries = 0; tries < 8; tries++) {
    cx = rnd(60, WORLD - 60); cy = rnd(60, WORLD - 60);
    if (!offscreenOnly || !inView(cx, cy, 150)) break;
  }
  const n = Math.random() < C.clusterChance ? 3 + ((Math.random() * 5) | 0) : 1;
  for (let i = 0; i < n; i++) spawnNeutral(cx + rnd(-70, 70), cy + rnd(-70, 70));
}
function countNeutrals() { let n = 0; for (let i = 0; i < units.length; i++) if (units[i].active && !units[i].crowd) n++; return n; }


/* ---------------------------------------------------------------------
   UNITS / CROWDS - creation, flocking, snake-like following
   --------------------------------------------------------------------- */
function makeCrowd(name, color, x, y, isPlayer, followers, opts) {
  const L = allocUnit(x, y);
  L.isLeader = true; L.r = CONFIG.units.leaderRadius;
  resolveBuildings(L); x = L.x; y = L.y;     // never spawn inside a building
  const c = {
    id: (opts && opts.id) || 'c' + (++crowdSeq), team: (opts && opts.team) || 0, remote: !!(opts && opts.remote), inAngle: 0, inBoost: false, respawnAt: 0, net: null,
    name, color, isPlayer, alive: true, leader: L, units: [], angle: rnd(0, TAU), targetAngle: 0,
    boost: CONFIG.boost.max, boostLock: false, boosting: false, speed: 0, kills: 0,
    count: 1, fx: {}, trail: new Float32Array(CONFIG.flock.trailLen * 2), trailHead: 0,
    ai: { timer: Math.random(), tx: x, ty: y, boost: false, chaseUntil: 0, chase: null, aggression: rnd(CONFIG.bots.aggressionMin, CONFIG.bots.aggressionMax) },
  };
  c.targetAngle = c.angle; c.inAngle = c.angle; L.crowd = c;
  // pre-fill the breadcrumb trail behind the leader so followers spawn in a line
  const bx = Math.cos(c.angle), by = Math.sin(c.angle);
  for (let i = 0; i < CONFIG.flock.trailLen; i++) {
    c.trail[i * 2] = clamp(x - bx * i * CONFIG.flock.trailStep, 10, WORLD - 10);
    c.trail[i * 2 + 1] = clamp(y - by * i * CONFIG.flock.trailStep, 10, WORLD - 10);
  }
  for (let i = 0; i < followers; i++) addFollower(c, x - bx * (14 + i * 9), y - by * (14 + i * 9));
  c.spr = getSprite(c.color, false); c.sprL = getSprite(c.color, true); // prebuild sprites
  crowds.push(c);
  return c;
}
/* Brings an eliminated crowd back as a lone leader (multiplayer respawns), with a few seconds of shield. */
function respawnCrowd(c, x, y) {
  const L = allocUnit(x, y); if (!L) return false;
  L.isLeader = true; L.r = CONFIG.units.leaderRadius; L.crowd = c; resolveBuildings(L);
  c.leader = L; c.units.length = 0; c.count = 1; c.alive = true; c.fx = {}; c.boost = CONFIG.boost.max; c.boostLock = false; c.boosting = false;
  c.angle = rnd(0, TAU); c.targetAngle = c.angle; c.inAngle = c.angle; c.respawnAt = 0; c.net = c.net && Object.assign(c.net, { x: L.x, y: L.y });
  for (let i = 0; i < CONFIG.flock.trailLen; i++) { c.trail[i * 2] = L.x; c.trail[i * 2 + 1] = L.y; }
  c.trailHead = 0; c.fx.shield = game.time + 4;                  // spawn protection
  return true;
}
function addFollower(c, x, y) {
  const u = allocUnit(x, y);
  if (!u) return null;
  u.crowd = c; u.idx = c.units.length; c.units.push(u); c.count += 1;
  return u;
}
/* Swap-and-pop removal from the owning crowd (O(1)). */
function detachFromCrowd(u) {
  const c = u.crowd; if (!c || u.isLeader) return;
  c.count -= u.w;
  const last = c.units.pop();
  if (last !== u) { c.units[u.idx] = last; last.idx = u.idx; }
  u.crowd = null;
}
const weightScale = (w) => 1 + 0.45 * Math.log(w) / Math.log(5);
/* LEVEL OF DETAIL: when a crowd has too many figures, every 5 same-sized ones merge into a single bigger figure.
   The people count is unchanged; only the number of simulated/drawn figures drops, which keeps 1000+ crowds smooth. */
function compactCrowd(c) {
  const CAP = CONFIG.crowd.maxVisual, G = CONFIG.crowd.mergeGroup;
  if (c.units.length <= CAP + 15) return;                       // hysteresis: act only when clearly over
  for (let w = 1; c.units.length > CAP && w < 100000; w *= G) {
    const group = [];
    for (let i = 0; i < c.units.length; i++) if (c.units[i].w === w) group.push(c.units[i]);
    let i = 0;
    while (group.length - i >= G && c.units.length > CAP - 10) {
      const keep = group[i++];
      for (let k = 1; k < G; k++) { const r = group[i++]; detachFromCrowd(r); freeUnit(r); }   // -(G-1)*w people ...
      keep.w = w * G; keep.r = CONFIG.units.radius * weightScale(keep.w); keep.popT = game.time;  // ... +(G-1)*w: the count is unchanged
      c.count += (G - 1) * w;
      popRing(keep.x, keep.y, c.color);
    }
  }
}
/* Point k steps back along the leader's breadcrumb trail (k=0 is the leader). */
function trailPoint(c, k, out) {
  if (k <= 0) { out.x = c.leader.x; out.y = c.leader.y; return; }
  const N = CONFIG.flock.trailLen, i = (c.trailHead - (k - 1) + N * 4) % N;
  out.x = c.trail[i * 2]; out.y = c.trail[i * 2 + 1];
}
function pushTrail(c) {
  const N = CONFIG.flock.trailLen, h = c.trailHead, L = c.leader;
  if (Math.hypot(L.x - c.trail[h * 2], L.y - c.trail[h * 2 + 1]) >= CONFIG.flock.trailStep) {
    c.trailHead = (h + 1) % N; c.trail[c.trailHead * 2] = L.x; c.trail[c.trailHead * 2 + 1] = L.y;
  }
}

const _tp = { x: 0, y: 0 };
function updateFollower(u, c, i, dt, full) {
  const F = CONFIG.flock, sq = Math.sqrt(i);
  // 1) seek a point on the leader's trail (further back for later followers) with a random offset
  const k = Math.min(F.trailLen - 1, ((F.baseDistance + sq * F.distPerSqrt) / F.trailStep) | 0);
  trailPoint(c, k, _tp);
  const spread = F.spreadBase + sq * F.spreadPerSqrt;
  const tx = _tp.x + u.ox * spread, ty = _tp.y + u.oy * spread;
  const maxV = c.speed * CONFIG.speed.followerBoost;
  let dx = (tx - u.x) * 3.2, dy = (ty - u.y) * 3.2;

  // 2) simple flocking against same-crowd neighbours (only when near the camera)
  if (full) {
    let sx = 0, sy = 0, ax = 0, ay = 0, cx = 0, cy = 0, n = 0;
    const gx = cellOf(u.x), gy = cellOf(u.y), nr2 = F.neighborRadius * F.neighborRadius, minD = u.r * 2.3;
    outer:
    for (let yy = Math.max(0, gy - 1); yy <= Math.min(GC - 1, gy + 1); yy++) {
      for (let xx = Math.max(0, gx - 1); xx <= Math.min(GC - 1, gx + 1); xx++) {
        const cell = grid[yy * GC + xx];
        for (let j = 0; j < cell.length; j++) {
          const o = cell[j];
          if (o === u || o.crowd !== c || !o.active) continue;
          const ex = u.x - o.x, ey = u.y - o.y, d2 = ex * ex + ey * ey;
          if (d2 > nr2) continue;
          const d = Math.sqrt(d2) || 0.01;
          if (d < minD) { const p = (minD - d) / minD; sx += ex / d * p; sy += ey / d * p; } // separation
          ax += o.vx; ay += o.vy; cx += o.x; cy += o.y; n++;                                  // alignment + cohesion
          if (n >= F.maxNeighbors) break outer;
        }
      }
    }
    dx += sx * F.separation;
    dy += sy * F.separation;
    if (n > 0) { dx += (ax / n - u.vx) * F.alignment + (cx / n - u.x) * F.cohesion * 0.5; dy += (ay / n - u.vy) * F.alignment + (cy / n - u.y) * F.cohesion * 0.5; }
  }
  const m = Math.hypot(dx, dy);
  if (m > maxV) { dx = dx / m * maxV; dy = dy / m * maxV; }
  const s = Math.min(1, 9 * dt); // velocity smoothing gives the "lag" feel
  u.vx += (dx - u.vx) * s; u.vy += (dy - u.vy) * s;
  u.x = clamp(u.x + u.vx * dt, 8, WORLD - 8); u.y = clamp(u.y + u.vy * dt, 8, WORLD - 8);
  resolveBuildings(u);
}

function updateNeutral(u, dt) {
  // scattered units skid to a halt, then idle with the occasional shuffle
  u.vx *= Math.max(0, 1 - 3 * dt); u.vy *= Math.max(0, 1 - 3 * dt);
  if (Math.random() < 0.01) { u.vx += rnd(-14, 14); u.vy += rnd(-14, 14); }
  u.x = clamp(u.x + u.vx * dt, 10, WORLD - 10); u.y = clamp(u.y + u.vy * dt, 10, WORLD - 10);
  resolveBuildings(u);
}

/* Leader steering + boost + trail, shared by player and bots. */
function updateLeader(c, dt) {
  const L = c.leader, S = CONFIG.speed, B = CONFIG.boost;
  let wantBoost, desired;
  if (c.isPlayer) { desired = readPlayerDirection(); wantBoost = wantsBoost(); }
  else if (c.remote) { desired = c.inAngle; wantBoost = c.inBoost; }
  else { desired = avoidBuildings(L, Math.atan2(c.ai.ty - L.y, c.ai.tx - L.x)); wantBoost = c.ai.boost; }
  if (desired !== null) c.targetAngle = desired;
  const diff = angDiff(c.angle, c.targetAngle), maxTurn = (c.isPlayer || c.remote ? S.turnRate : CONFIG.bots.turnRate) * dt;
  c.angle += clamp(diff, -maxTurn, maxTurn); // smooth turning

  if (c.boostLock && c.boost >= B.minToStart) c.boostLock = false;
  const free = fxOn(c, 'speed');                      // Turbo power-up: boost without draining the meter
  c.boosting = free || (wantBoost && !c.boostLock && c.boost > 0);
  if (c.boosting && !free) { c.boost -= B.drain * dt; if (c.boost <= 0) { c.boost = 0; c.boostLock = true; } }
  else if (!c.boosting) c.boost = Math.min(B.max, c.boost + B.regen * (c.isPlayer && net.mode === 'solo' ? 1 + 0.35 * upLevel('boost') : 1) * dt);

  const sizeMul = Math.max(S.minSizeSpeed, 1 - crowdSize(c) * S.sizeSlowPerUnit);
  const diffMul = c.isPlayer || c.remote ? 1 : CONFIG.bots.speedMult * (1 + difficulty() * 0.25);
  c.speed = S.leader * sizeMul * diffMul * (c.boosting ? S.boostMult : 1);
  L.vx = Math.cos(c.angle) * c.speed; L.vy = Math.sin(c.angle) * c.speed; // always moving
  L.x = clamp(L.x + L.vx * dt, 12, WORLD - 12); L.y = clamp(L.y + L.vy * dt, 12, WORLD - 12);
  resolveBuildings(L);
  pushTrail(c);
  if (c.boosting && Math.random() < 0.6 && inView(L.x, L.y, 40)) // dust puffs behind a boosting leader
    spawnParticle(L.x - Math.cos(c.angle) * 10, L.y - Math.sin(c.angle) * 10 + 4, rnd(-25, 25), rnd(-25, 25), 0.45, rnd(3, 6.5), 'rgba(255,255,255,0.55)', false);
}

/* ---------------------------------------------------------------------
   BOTS - wander to civilians, flee stronger crowds, sometimes hunt weaker ones
   --------------------------------------------------------------------- */
function difficulty() { return player ? Math.min(CONFIG.bots.difficultyMax, crowdSize(player) * CONFIG.bots.difficultyPerUnit) : 0; }

function nearestNeutral(x, y, radius) {
  const cr = Math.ceil(radius / CELL), gx = cellOf(x), gy = cellOf(y);
  let best = null, bd = radius * radius;
  for (let yy = Math.max(0, gy - cr); yy <= Math.min(GC - 1, gy + cr); yy++) {
    for (let xx = Math.max(0, gx - cr); xx <= Math.min(GC - 1, gx + cr); xx++) {
      const cell = grid[yy * GC + xx];
      for (let j = 0; j < cell.length; j++) {
        const o = cell[j]; if (o.crowd) continue;
        const d2 = (o.x - x) * (o.x - x) + (o.y - y) * (o.y - y);
        if (d2 < bd) { bd = d2; best = o; }
      }
    }
  }
  return best;
}
/* Bots judge EVERY crowd (the player and other bots) by the same rules - no one is special.
   Each think they score their options and pick the best:
   - flee from any crowd noticeably bigger than themselves that is close,
   - hunt a smaller crowd (worth more the bigger it is and the closer it is),
   - grab civilians (worth more the closer they are),
   - otherwise wander. Bots won't walk civilians-wards into a bigger crowd's face. */
/* Scans the grid for the juiciest clump of civilians: more people and closer is better. */
function bestNeutralTarget(x, y, R, avoid) {
  const cr = Math.ceil(R / CELL), gx = cellOf(x), gy = cellOf(y);
  let best = null, bs = 0;
  for (let yy = Math.max(0, gy - cr); yy <= Math.min(GC - 1, gy + cr); yy++) {
    for (let xx = Math.max(0, gx - cr); xx <= Math.min(GC - 1, gx + cr); xx++) {
      const cell = grid[yy * GC + xx];
      let n = 0, sx = 0, sy = 0;
      for (let j = 0; j < cell.length; j++) { const b = cell[j]; if (!b.crowd) { n++; sx += b.x; sy += b.y; } }
      if (!n) continue;
      const cx = sx / n, cy = sy / n, d = Math.hypot(cx - x, cy - y);
      if (d > R || (avoid && Math.hypot(cx - avoid.x, cy - avoid.y) < avoid.r)) continue;
      const score = (n + 0.5) / (1 + d / 160);
      if (score > bs) { bs = score; best = { x: cx, y: cy, n, d, score }; }
    }
  }
  return best;
}

/* Bot brain. Every crowd (player or bot) is judged by the same rules:
   1. THREATS: all bigger crowds nearby push the bot away, weighted by size and closeness; walls push too, so it
      doesn't flee into a corner. It sprints only when the danger is close.
   2. PREY: a smaller crowd is only hunted if no bigger crowd is lurking near it (no walking into a trap).
      The bot aims where the prey WILL be (interception) rather than where it is.
   3. FOOD: it heads for the richest clump of civilians, not just the nearest one.
   It scores hunting vs feeding and picks the better; hunts are sticky for a few seconds.
   Boost is spent only when it will matter. */
function botThink(c) {
  const B = CONFIG.bots, A = c.ai, L = c.leader, sz = crowdSize(c), diff = difficulty();
  const sight = B.sight * (1 + diff);
  let fx = 0, fy = 0, threat = null, td = Infinity;
  const preys = [];
  for (let i = 0; i < crowds.length; i++) {
    const o = crowds[i]; if (o === c || !o.alive || allied(c, o)) continue;
    const d = Math.max(1, Math.hypot(o.leader.x - L.x, o.leader.y - L.y)); if (d > sight) continue;
    const os = crowdSize(o);
    if (os > sz * B.fleeRatio) {
      const danger = Math.min(3, os / sz) * (1 - d / sight);
      fx += (L.x - o.leader.x) / d * danger; fy += (L.y - o.leader.y) / d * danger;
      if (d < td) { td = d; threat = o; }
    } else if (sz > os * B.chaseRatio && game.time > B.graceSeconds) preys.push({ o, d, os });
  }
  A.boost = false;
  const fleeDist = threat ? 150 + Math.min(260, Math.sqrt(crowdSize(threat)) * 12) : 0;
  if (threat && td < fleeDist) {
    const M = 350;                                                        // walls repel so we never run into a corner
    if (L.x < M) fx += (M - L.x) / M * 1.5; if (L.x > WORLD - M) fx -= (L.x - (WORLD - M)) / M * 1.5;
    if (L.y < M) fy += (M - L.y) / M * 1.5; if (L.y > WORLD - M) fy -= (L.y - (WORLD - M)) / M * 1.5;
    const m = Math.hypot(fx, fy) || 1;
    A.tx = L.x + fx / m * 400; A.ty = L.y + fy / m * 400; A.chase = null; A.chaseUntil = game.time + 1.5;
    A.boost = td < 210 && c.boost > 25;
  } else {
    let bestPrey = null, pu = 0, stillChasing = false;
    for (let i = 0; i < preys.length; i++) {
      const p = preys[i]; let trap = false;
      for (let q = 0; q < crowds.length && !trap; q++) {                   // is a bigger crowd guarding this prey?
        const g = crowds[q]; if (g === c || g === p.o || !g.alive || allied(c, g) || crowdSize(g) <= sz * B.fleeRatio) continue;
        if (Math.hypot(g.leader.x - p.o.leader.x, g.leader.y - p.o.leader.y) < 420) trap = true;
      }
      if (trap) continue;
      if (p.o === A.chase && game.time < A.chaseUntil) stillChasing = true;
      const u = (3 + p.os * 0.6) / (1 + p.d / 250) * (0.5 + A.aggression * (1 + diff));
      if (u > pu) { pu = u; bestPrey = p; }
    }
    const food = bestNeutralTarget(L.x, L.y, sight * 0.9, threat ? { x: threat.leader.x, y: threat.leader.y, r: fleeDist + 60 } : null);
    const foodU = food ? 2.5 * food.score : 0;
    let pk = null, pd = Infinity;                               // bots like power-ups too
    for (let i = 0; i < pickups.length; i++) { const q = pickups[i]; if (!q.on) continue; const dq = Math.hypot(q.x - L.x, q.y - L.y); if (dq < sight * 1.1 && dq < pd) { pd = dq; pk = q; } }
    const pkU = pk ? 7 / (1 + pd / 220) : 0;
    if (!stillChasing) A.chase = null;
    if (!A.chase && bestPrey && pu > foodU && game.time > A.chaseUntil) { A.chase = bestPrey.o; A.chaseUntil = game.time + rnd(3, 6); }
    if (A.chase) {
      const o = A.chase, d = Math.hypot(o.leader.x - L.x, o.leader.y - L.y), t = Math.min(1.2, d / Math.max(80, c.speed));
      A.tx = o.leader.x + o.leader.vx * t; A.ty = o.leader.y + o.leader.vy * t;   // aim at where it is going
      A.boost = d < 260 && c.boost > 35;
    } else if (pk && pkU > foodU) { A.tx = pk.x; A.ty = pk.y; }
    else if (food) { A.tx = food.x; A.ty = food.y; }
    else if (Math.hypot(A.tx - L.x, A.ty - L.y) < 90 || Math.random() < 0.03) { A.tx = rnd(150, WORLD - 150); A.ty = rnd(150, WORLD - 150); }
  }
  A.tx = clamp(A.tx, 100, WORLD - 100); A.ty = clamp(A.ty, 100, WORLD - 100);
}
function updateBot(c, dt) {
  c.ai.timer -= dt;
  if (c.ai.timer <= 0) { c.ai.timer = CONFIG.bots.thinkInterval * rnd(0.8, 1.3); botThink(c); }
}

/* ---------------------------------------------------------------------
   COMBAT - one-on-one fights, collecting, eliminations
   --------------------------------------------------------------------- */
function burst(x, y, color, n, speed) {
  if (!inView(x, y, 60)) return;
  for (let i = 0; i < n; i++) { const a = rnd(0, TAU), s = rnd(speed * 0.3, speed); spawnParticle(x, y, Math.cos(a) * s, Math.sin(a) * s, rnd(0.25, 0.55), rnd(1.5, 3.5), color, false); }
}
function popRing(x, y, color) { if (inView(x, y, 40)) spawnParticle(x, y, 0, 0, 0.3, 6, color, true); }
function addShake(v) { game.shake = Math.max(game.shake, v); }

function convert(n, c) {                       // neutral joins a crowd
  n.crowd = c; n.idx = c.units.length; c.units.push(n); c.count += n.w; n.popT = game.time; // popT drives the squash-and-stretch on joining
  if (c.units.length > CONFIG.crowd.maxVisual + 15) compactCrowd(c);
  popRing(n.x, n.y, c.color);
  if (c.isPlayer) { sfxCollect(); bounceCount(); haptic(8); }
}
function killUnit(u) {                          // removes one unit from play with a splat
  if (!u.active) return;
  const col = u.crowd ? u.crowd.color : '#ddd';
  burst(u.x, u.y, col, 8, 140); addDecal(u.x, u.y, col);
  if (inView(u.x, u.y, 0)) { sfxKill(); if (u.crowd && u.crowd.isPlayer) haptic(14); }
  detachFromCrowd(u); freeUnit(u);
}
function eliminate(c, killer) {
  if (!c.alive) return;
  c.alive = false;
  const L = c.leader, size = crowdSize(c);
  burst(L.x, L.y, c.color, 24, 220);
  for (let i = 0; i < c.units.length; i++) { const u = c.units[i]; u.crowd = null; u.w = 1; u.r = CONFIG.units.radius; const a = rnd(0, TAU), s = rnd(60, 190); u.vx = Math.cos(a) * s; u.vy = Math.sin(a) * s; } // scatter as civilians
  c.units.length = 0;
  freeUnit(L);
  if (killer) killer.kills++;
  feed(killer ? killer.name + ' absorbed ' + c.name : c.name + ' was eliminated', killer ? killer.color : '#fff');
  if (size >= CONFIG.combat.shakeOnKillSize && inView(L.x, L.y, 200)) { addShake(10 + Math.min(14, size * 0.3)); sfxBig(); }
  if (net.mode === 'host') {                                    // multiplayer: everyone respawns, the match ends on the timer
    c.respawnAt = game.time + (c.remote || c.isPlayer ? 4 : 7); net.events.push({ t: 'd', id: c.id });
    if (c === player) feed('You were absorbed - respawning...', '#ffffff', true);
    return;
  }
  if (c.isPlayer) endRound(false, killer ? 'Crushed by ' + killer.name : 'Eliminated');
  else if (!crowds.some((o) => o.alive && !o.isPlayer)) endRound(true, 'Last crowd standing!');
}
function leaderHit(c, enemyUnit) {              // enemy unit touches a leader
  const killer = enemyUnit.crowd;
  killUnit(enemyUnit);
  if (c.units.length > 0) killUnit(c.units[c.units.length - 1]);
  else eliminate(c, killer);
}
function leaderDuel(a, b) {
  const sa = crowdSize(a), sb = crowdSize(b), R = CONFIG.combat.leaderDuelRatio;
  if (sa >= sb * R) eliminate(b, a);
  else if (sb >= sa * R) eliminate(a, b);
  else for (const [c, o] of [[a, b], [b, a]]) { if (!c.alive) continue; if (c.units.length) killUnit(c.units[c.units.length - 1]); else eliminate(c, o); }
}
/* The bigger crowd swallows the smaller one: every follower AND the leader join the winner (15 vs 10 -> 25). */
function absorbCrowd(winner, loser) {
  const size = crowdSize(loser), L = loser.leader, lx = L.x, ly = L.y;
  for (let i = 0; i < loser.units.length; i++) {
    const u = loser.units[i];
    u.crowd = winner; u.idx = winner.units.length; winner.units.push(u); winner.count += u.w; u.popT = game.time + (i % 12) * 0.02; // staggered pop
    if (i < 14) popRing(u.x, u.y, winner.color);
  }
  loser.units.length = 0;
  compactCrowd(winner);
  const f = addFollower(winner, lx, ly); if (f) f.popT = game.time;      // the old leader becomes a follower
  burst(lx, ly, winner.color, 22, 220);
  winner.kills++;
  if (inView(lx, ly, 200)) { addShake(Math.min(24, 6 + size * 0.6)); if (size >= 4) sfxBig(); else sfxCollect(); }
  if (winner.isPlayer) { bounceCount(); haptic(size >= 6 ? 40 : 15); }
  eliminate(loser, winner);   // frees the leader and ends the round if that was the player / the last bot
}
function grabUnit(winner, loser, u) {
  // MERGE: the unit just changes sides in place - no kill, no splat. A soft ring and sparkles in the winner's colour mark the join.
  detachFromCrowd(u);
  u.crowd = winner; u.idx = winner.units.length; winner.units.push(u); winner.count += u.w; u.popT = game.time;
  if (winner.units.length > CONFIG.crowd.maxVisual + 15) compactCrowd(winner);
  popRing(u.x, u.y, winner.color);
  if (inView(u.x, u.y, 0)) for (let i = 0; i < 3; i++) spawnParticle(u.x, u.y - 8, rnd(-30, 30), rnd(-60, -20), 0.5, rnd(1.5, 2.8), '#ffffff', false);
  if (winner.isPlayer) { sfxCollect(); bounceCount(); haptic(8); } else if (loser.isPlayer) haptic(12);
}
function resolveFight(a, b) {
  const ca = a.crowd, cb = b.crowd, sa = crowdSize(ca), sb = crowdSize(cb);
  if (sa !== sb) {
    if (fxOn(sa > sb ? cb : ca, 'shield')) return;      // the smaller crowd has a shield: nothing happens
    // The bigger crowd merges the smaller one's units into itself, a few at a time. Run away to stop it.
    const winner = sa > sb ? ca : cb, loser = sa > sb ? cb : ca, lu = a.crowd === loser ? a : b;
    if (game.time < (loser.grabReady || 0)) return;
    loser.grabReady = game.time + CONFIG.combat.grabInterval;
    if (!lu.isLeader) grabUnit(winner, loser, lu);
    else if (loser.units.length > 0) grabUnit(winner, loser, loser.units[loser.units.length - 1]);
    else absorbCrowd(winner, loser);          // nothing left but the leader: it joins the winner
    return;
  }
  // equal sizes: fight one-on-one
  if (a.isLeader && b.isLeader) leaderDuel(ca, cb);
  else if (a.isLeader) leaderHit(ca, b);
  else if (b.isLeader) leaderHit(cb, a);
  else { killUnit(a); killUnit(b); }
}

const members = [];
function collisionPass() {
  // Gather crowd members first so list mutations during the pass can't skip anyone.
  members.length = 0;
  for (let i = 0; i < crowds.length; i++) {
    const c = crowds[i]; if (!c.alive) continue;
    members.push(c.leader);
    for (let j = 0; j < c.units.length; j++) members.push(c.units[j]);
  }
  const E = CONFIG.units;
  for (let m = 0; m < members.length; m++) {
    const a = members[m];
    if (!a.active || !a.crowd) continue;
    const gx = cellOf(a.x), gy = cellOf(a.y);
    for (let yy = Math.max(0, gy - 1); yy <= Math.min(GC - 1, gy + 1) && a.active; yy++) {
      for (let xx = Math.max(0, gx - 1); xx <= Math.min(GC - 1, gx + 1) && a.active; xx++) {
        const cell = grid[yy * GC + xx];
        for (let j = 0; j < cell.length; j++) {
          const b = cell[j];
          if (!a.active || !a.crowd) break;                   // a may have been merged away by a compaction this pass
          if (b === a || !b.active) continue;
          const dx = a.x - b.x, dy = a.y - b.y, rr = a.r + b.r;
          if (!b.crowd) {                                   // collect a civilian
            const lim = rr + E.collectExtra;
            if (dx * dx + dy * dy < lim * lim) convert(b, a.crowd);
          } else if (b.crowd !== a.crowd && !allied(a.crowd, b.crowd) && a.uid < b.uid) { // enemy contact => fight
            const lim = rr + E.fightExtra;
            if (dx * dx + dy * dy < lim * lim) { resolveFight(a, b); if (!a.active || !a.crowd) break; }
          }
        }
        if (!a.active || !a.crowd) break;
      }
    }
  }
}

/* ---------------------------------------------------------------------
   CAMERA - follows the leader, zooms out as the crowd grows, shakes
   --------------------------------------------------------------------- */
function updateCamera(dt) {
  const L = player.leader, C = CONFIG.camera;
  const zMax = input.touch ? C.touchZoomMax : C.zoomMax;
  const targetZoom = clamp(zMax * Math.pow(1 + (crowdSize(player) - 1) / C.zoomSizeScale, -C.zoomPower), zMax * C.minZoomRatio, zMax);
  cam.zoom += (targetZoom - cam.zoom) * Math.min(1, C.zoomFollow * dt);
  // look ahead a little in the direction of travel
  const lead = 60 * (player.boosting ? 1.4 : 1), tx = L.x + Math.cos(player.angle) * lead, ty = L.y + Math.sin(player.angle) * lead;
  if (player.alive) { cam.x += (tx - cam.x) * Math.min(1, C.follow * dt * 0.7); cam.y += (ty - cam.y) * Math.min(1, C.follow * dt * 0.7); }
  game.shake *= Math.max(0, 1 - CONFIG.fx.shakeDecay * dt);
  if (game.shake < 0.3) game.shake = 0;
  updatePerspective();
}

/* ---------------------------------------------------------------------
   RENDERING
   --------------------------------------------------------------------- */
/* ---------------------------------------------------------------------
   GRAPHICS - sprites are pre-rendered once per colour, then stamped with drawImage
   --------------------------------------------------------------------- */
const SS = 2;                       // sprite supersampling for crisp edges
const UNIT_SCALE = 1.25;
const spriteCache = new Map();
/* One person, lit from the top-left: shaded torso, sphere head with a face, swinging arms and legs. */
function drawPerson(g, color, leader, k, dir) {
  const sw = Math.sin(k * Math.PI / 2), edge = leader ? '#ffffff' : 'rgba(0,0,0,0.55)', lw = leader ? 1.5 : 1.1;
  const shade = (a) => 'rgba(0,0,0,' + a + ')', light = (a) => 'rgba(255,255,255,' + a + ')';
  g.fillStyle = shade(0.34); g.beginPath(); g.ellipse(dir * 0.5, 1.6, 10, 4, 0, 0, TAU); g.fill();            // ground shadow
  for (const [lx, ly] of [[-3.5, 1.2 - Math.max(0, sw) * 3.2], [3.5, 1.2 - Math.max(0, -sw) * 3.2]]) {      // legs + shoes
    g.fillStyle = color; g.beginPath(); g.roundRect(lx - 2.3, -6, 4.6, ly + 6, 2); g.fill();
    g.fillStyle = shade(0.42); g.fill(); g.strokeStyle = edge; g.lineWidth = lw * 0.7; g.stroke();
    g.fillStyle = '#171b26'; g.beginPath(); g.ellipse(lx + dir * 0.9, ly + 0.7, 3.2, 2, 0, 0, TAU); g.fill();
  }
  // torso
  g.beginPath(); g.roundRect(-6.6, -13.5, 13.2, 13, 5.2);
  g.fillStyle = color; g.fill();
  let gr = g.createLinearGradient(-6.6, 0, 6.6, 0);
  gr.addColorStop(0, light(0.42)); gr.addColorStop(0.45, light(0)); gr.addColorStop(1, shade(0.42));
  g.fillStyle = gr; g.fill();
  gr = g.createLinearGradient(0, -13.5, 0, -0.5); gr.addColorStop(0, light(0.18)); gr.addColorStop(0.6, shade(0)); gr.addColorStop(1, shade(0.3));
  g.fillStyle = gr; g.fill(); g.strokeStyle = edge; g.lineWidth = lw; g.stroke();
  g.fillStyle = shade(0.35); g.fillRect(-6.2, -4.2, 12.4, 1.8);                                              // belt
  // arms (swing opposite to the legs) with hands
  for (const [ax, sg] of [[-8.4, 1], [8.4, -1]]) {
    const hy = -5.2 + sw * 2.8 * sg;
    g.lineCap = 'round'; g.strokeStyle = edge; g.lineWidth = 4.6 + lw * 0.6; g.beginPath(); g.moveTo(ax * 0.82, -11); g.lineTo(ax, hy); g.stroke();
    g.strokeStyle = color; g.lineWidth = 3.6; g.stroke();
    g.strokeStyle = ax < 0 ? light(0.3) : shade(0.3); g.lineWidth = 1.4; g.stroke();
    g.fillStyle = '#f2c9a5'; g.beginPath(); g.arc(ax, hy + 1.4, 2.2, 0, TAU); g.fill();
  }
  // head: sphere with specular highlight and a lighter face patch turned to the walking direction
  g.beginPath(); g.arc(0, -19, 7.2, 0, TAU); g.fillStyle = color; g.fill();
  gr = g.createRadialGradient(-2.8, -22, 0.8, 0, -19, 8);
  gr.addColorStop(0, light(0.8)); gr.addColorStop(0.5, light(0.06)); gr.addColorStop(1, shade(0.4));
  g.fillStyle = gr; g.fill(); g.strokeStyle = edge; g.lineWidth = lw; g.stroke();
  g.fillStyle = '#f6d6b8'; g.beginPath(); g.ellipse(dir * 1.9, -18.4, 4.5, 3.8, 0, 0, TAU); g.fill();
  g.strokeStyle = shade(0.25); g.lineWidth = 0.7; g.stroke();
  g.fillStyle = '#12161f'; g.beginPath(); g.arc(dir * 1.9 - 1.6, -18.6, 0.95, 0, TAU); g.arc(dir * 1.9 + 1.6, -18.6, 0.95, 0, TAU); g.fill();
  if (leader) {                                                                                                // crown
    g.beginPath(); g.moveTo(-5.6, -24.2); g.lineTo(-6.2, -31); g.lineTo(-3, -28); g.lineTo(0, -32.4); g.lineTo(3, -28); g.lineTo(6.2, -31); g.lineTo(5.6, -24.2); g.closePath();
    gr = g.createLinearGradient(-6, 0, 6, 0); gr.addColorStop(0, '#fff0a0'); gr.addColorStop(0.5, '#ffd23f'); gr.addColorStop(1, '#c58a12');
    g.fillStyle = gr; g.fill(); g.strokeStyle = '#8a5a0c'; g.lineWidth = 1; g.stroke();
    g.fillStyle = '#ff4d6d'; g.beginPath(); g.arc(0, -26.6, 1.2, 0, TAU); g.fill();
  }
}
/* 4 walk frames x 2 facing directions per colour, pre-rendered once. */
function getSprite(color, leader) {
  const key = color + (leader ? 'L' : '');
  let s = spriteCache.get(key); if (s) return s;
  const sc = (leader ? 1.5 : 1) * UNIT_SCALE, w = Math.ceil(38 * sc), h = Math.ceil(46 * sc), frames = [[], []];
  for (let d = 0; d < 2; d++) for (let k = 0; k < 4; k++) {
    const cv = document.createElement('canvas'); cv.width = w * SS; cv.height = h * SS;
    const g = cv.getContext('2d'); g.scale(SS, SS); g.translate(w / 2, h - 10 * sc); g.scale(sc, sc);
    drawPerson(g, color, leader, k, d ? 1 : -1);
    frames[d].push(cv);
  }
  s = { frames, w, h, ox: w / 2, oy: h - 10 * sc };
  spriteCache.set(key, s); return s;
}
const neutralSprites = CONFIG.civilians.colors.map((c) => getSprite(c, false));

/* City blocks: four painted variants (park, plaza, pitch, market), cached as images. */
const blockSprites = [];
function buildBlockSprites() {
  const S = CONFIG.world.blockSize, K = 2;
  const mk = (paint) => {
    const cv = document.createElement('canvas'); cv.width = cv.height = S * K;
    const g = cv.getContext('2d'); g.scale(K, K);
    g.fillStyle = '#9aa2b3'; g.beginPath(); g.roundRect(0, 0, S, S, 34); g.fill();           // sidewalk
    g.strokeStyle = '#c3c9d6'; g.lineWidth = 3; g.beginPath(); g.roundRect(2, 2, S - 4, S - 4, 32); g.stroke();
    g.save(); g.beginPath(); g.roundRect(12, 12, S - 24, S - 24, 22); g.clip(); g.translate(12, 12); paint(g, S - 24); g.restore();
    g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 2; g.beginPath(); g.roundRect(12, 12, S - 24, S - 24, 22); g.stroke();
    return cv;
  };
  const tree = (g, x, y, r) => {
    g.fillStyle = 'rgba(0,0,0,0.28)'; g.beginPath(); g.ellipse(x + 5, y + 8, r, r * 0.8, 0, 0, TAU); g.fill();
    g.fillStyle = '#5a3d22'; g.beginPath(); g.arc(x, y, 3, 0, TAU); g.fill();               // trunk base (the crown is a 3D prop)
  };
  blockSprites.push(mk((g, s) => {            // park
    for (let i = 0; i < s; i += 20) { g.fillStyle = (i / 20) % 2 ? '#4fa563' : '#47995b'; g.fillRect(0, i, s, 20); }
    g.fillStyle = '#e0d2ae'; g.fillRect(s / 2 - 8, 0, 16, s); g.fillRect(0, s / 2 - 8, s, 16);
    [[36, 36], [s - 40, 44], [44, s - 36], [s - 38, s - 40], [s / 2 + 30, s / 2 - 36], [s / 2 - 34, s / 2 + 34]].forEach(([x, y]) => tree(g, x, y, 15));
  }));
  blockSprites.push(mk((g, s) => {            // plaza with fountain
    for (let y = 0; y < s; y += 22) for (let x = 0; x < s; x += 22) { g.fillStyle = ((x + y) / 22) % 2 ? '#d3cdbf' : '#c4bdac'; g.fillRect(x, y, 22, 22); }
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.beginPath(); g.arc(s / 2 + 4, s / 2 + 6, 40, 0, TAU); g.fill();
    g.fillStyle = '#8f97a8'; g.beginPath(); g.arc(s / 2, s / 2, 38, 0, TAU); g.fill();
    g.fillStyle = '#5fc3e8'; g.beginPath(); g.arc(s / 2, s / 2, 31, 0, TAU); g.fill();
    g.fillStyle = '#9fe6ff'; g.beginPath(); g.arc(s / 2, s / 2, 14, 0, TAU); g.fill();
    g.fillStyle = '#e9fbff'; g.beginPath(); g.arc(s / 2 - 4, s / 2 - 4, 5, 0, TAU); g.fill();
    tree(g, 30, 30, 14); tree(g, s - 30, 30, 14); tree(g, 30, s - 30, 14); tree(g, s - 30, s - 30, 14);
  }));
  blockSprites.push(mk((g, s) => {            // football pitch
    for (let i = 0; i < s; i += 24) { g.fillStyle = (i / 24) % 2 ? '#3f9b50' : '#379146'; g.fillRect(i, 0, 24, s); }
    g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 3;
    g.strokeRect(14, 14, s - 28, s - 28); g.beginPath(); g.moveTo(14, s / 2); g.lineTo(s - 14, s / 2); g.stroke();
    g.beginPath(); g.arc(s / 2, s / 2, 26, 0, TAU); g.stroke();
    g.strokeRect(s / 2 - 34, 14, 68, 26); g.strokeRect(s / 2 - 34, s - 40, 68, 26);
  }));
  blockSprites.push(mk((g, s) => {            // market stalls
    g.fillStyle = '#b8ad98'; g.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 18) { g.fillStyle = 'rgba(0,0,0,0.05)'; g.fillRect(0, y, s, 1); }
    for (let r = 0; r < 3; r++) for (let c = 0; c < 2; c++) {                                // stall shadows (the stalls are 3D props)
      const x = 14 + c * ((s - 28) / 2), y = 18 + r * 58, w = (s - 28) / 2 - 12;
      g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(x + 6, y + 10, w, 34);
    }
  }));
  blockSprites.push(mk((g, s) => {            // plot under a building: dark concrete
    g.fillStyle = '#4a4f5c'; g.fillRect(0, 0, s, s);
    g.strokeStyle = 'rgba(255,255,255,0.06)'; g.lineWidth = 1;
    for (let i = 0; i < s; i += 24) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, s); g.moveTo(0, i); g.lineTo(s, i); g.stroke(); }
  }));
}
buildBlockSprites();

/* 3D-style towers: roof on top, front wall with windows below it. Drawn depth-sorted with the people. */
const buildingSprites = [];
const BUILD_H = [110, 150, 92, 130];
function buildBuildingSprites() {
  const B = CONFIG.world.blockSize - 2 * CONFIG.world.buildingInset, K = 2;
  const pal = [{ wall: '#3b6ea5', roof: '#6b9bd2', win: '#cfe9ff' }, { wall: '#a5473b', roof: '#cf7466', win: '#ffe7a8' },
               { wall: '#b9a577', roof: '#e3d3a9', win: '#5c6f84' }, { wall: '#2f8f8a', roof: '#5cc0ba', win: '#e1fffc' }];
  for (let i = 0; i < 4; i++) {
    const H = BUILD_H[i], p = pal[i], cv = document.createElement('canvas'); cv.width = B * K; cv.height = (B + H) * K;
    const g = cv.getContext('2d'); g.scale(K, K);
    // front wall
    const wg = g.createLinearGradient(0, B, 0, B + H); wg.addColorStop(0, p.wall); wg.addColorStop(1, 'rgba(0,0,0,0.55)');
    g.fillStyle = p.wall; g.fillRect(0, B, B, H); g.fillStyle = wg; g.fillRect(0, B, B, H);
    const cols = 7, rows = Math.floor((H - 22) / 24), cw = (B - 20) / cols;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const lit = ((i * 31 + r * 7 + c * 13) % 5) !== 0;
      g.fillStyle = lit ? p.win : 'rgba(10,14,22,0.7)'; g.globalAlpha = lit ? 0.85 : 1;
      g.fillRect(10 + c * cw + 3, B + 8 + r * 24, cw - 6, 14);
    }
    g.globalAlpha = 1;
    g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(B / 2 - 14, B + H - 22, 28, 22);                 // door
    g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(0, B, B, 3);                              // roof-edge highlight
    // roof
    g.fillStyle = p.roof; g.fillRect(0, 0, B, B);
    g.strokeStyle = 'rgba(255,255,255,0.55)'; g.lineWidth = 5; g.strokeRect(2.5, 2.5, B - 5, B - 5);
    g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(16, 16, B - 32, B - 32);
    [[40, 40, 38, 28], [B - 90, 50, 44, 34], [60, B - 80, 30, 30], [B - 80, B - 70, 40, 26]].forEach(([x, y, w, h]) => {
      g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(x + 4, y + 5, w, h);
      g.fillStyle = '#cfd5df'; g.fillRect(x, y, w, h); g.fillStyle = '#9aa3b2'; g.fillRect(x, y + h - 6, w, 6);
    });
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, B - 6, B, 6);                                 // parapet shadow
    buildingSprites.push({ cv, w: B, h: B + H, H });
  }
}
buildBuildingSprites();

/* Ground splats left behind by kills; they fade out. */
const decals = [];
for (let i = 0; i < 140; i++) decals.push({ on: false, x: 0, y: 0, c: '#fff', life: 0, max: 1, r: 5, a: 0 });
let decalCursor = 0;
function addDecal(x, y, color) {
  if (!inView(x, y, 40)) return;
  const d = decals[decalCursor]; decalCursor = (decalCursor + 1) % decals.length;
  d.on = true; d.x = x + rnd(-3, 3); d.y = y + rnd(-3, 3); d.c = color; d.life = d.max = 5; d.r = rnd(4, 8); d.a = rnd(0, TAU);
}

/* Arrows at the screen edge pointing at off-screen crowds (red = bigger than you, green = smaller). */
function drawJoystick() {
  if (!input.touch) return;
  const jx = joystick.baseX, jy = joystick.baseY, R = joystick.radius, act = input.joyActive;
  ctx.globalAlpha = act ? 1 : 0.55;
  const bg = ctx.createRadialGradient(jx, jy, R * 0.2, jx, jy, R);
  bg.addColorStop(0, 'rgba(255,255,255,0.04)'); bg.addColorStop(1, 'rgba(255,255,255,0.2)');
  ctx.fillStyle = bg; ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(jx, jy, R, 0, TAU); ctx.fill(); ctx.stroke();
  const kx = jx + input.joyX * R * 0.85, ky = jy + input.joyY * R * 0.85;
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.arc(kx + 2, ky + 4, R * 0.42, 0, TAU); ctx.fill();
  const kg = ctx.createRadialGradient(kx - 8, ky - 8, 2, kx, ky, R * 0.45);
  kg.addColorStop(0, '#ffffff'); kg.addColorStop(1, '#9fc8ff');
  ctx.fillStyle = kg; ctx.beginPath(); ctx.arc(kx, ky, R * 0.42, 0, TAU); ctx.fill();
  ctx.globalAlpha = 1;
}

/* ---------------------------------------------------------------------
   THIRD-PERSON CAMERA - a tilted "behind the crowd" view with a horizon and distance fog.
   The ground is drawn row by row (Mode-7 style) from a pre-rendered map texture, and everything that stands on it
   (people, buildings, rings, particles) is projected with the same perspective, so far things are small and fade out.
   screen row  y = horizon + (playerRow - horizon) * k        k = 1 at the player, -> 0 at the horizon
   k for a world point south(+)/north(-) of the camera focus:  k = Dp / (Dp - dy)
   --------------------------------------------------------------------- */
const BPAL = [{ wall: '#3b6ea5', roof: '#6b9bd2' }, { wall: '#a5473b', roof: '#cf7466' }, { wall: '#b9a577', roof: '#e3d3a9' }, { wall: '#2f8f8a', roof: '#5cc0ba' }];
const FOG = '#1a2c48';
const _pp = { k: 0, s: 0, x: 0, y: 0 };

/* Recomputes the projection constants. Dp scales with 1/zoom so zooming out also lets you see further. */
function updatePerspective() {
  const C = CONFIG.camera;
  cam.Wc = window.innerWidth; cam.Hc = window.innerHeight;
  cam.yh = cam.Hc * C.horizon; cam.yf = cam.Hc * C.playerRow;
  cam.Dp = (cam.yf - cam.yh) / (C.tilt * cam.zoom);
  cam.dyN = cam.Dp * (1 / C.kFogEnd - 1) + 100;                 // how far north anything can matter
  const kB = (cam.Hc - cam.yh) / (cam.yf - cam.yh);
  cam.dyS = cam.Dp - cam.Dp / kB + 60;                          // how far south is still on screen
}
/* World point -> screen (css px). Returns false when the point is behind the camera. */
function proj(wx, wy, o) {
  const den = cam.Dp - (wy - cam.y); if (den < 50) return false;
  const k = cam.Dp / den; o.k = k; o.s = cam.zoom * k;
  o.x = cam.Wc / 2 + (wx - cam.x) * o.s + cam.shx; o.y = cam.yh + (cam.yf - cam.yh) * k + cam.shy; return true;
}
/* Screen point -> point on the ground plane (used for mouse/touchpad steering). */
function unproj(sx, sy) {
  const k = Math.max(0.04, (sy - cam.yh) / (cam.yf - cam.yh));
  return { x: cam.x + (sx - cam.Wc / 2) / (cam.zoom * k), y: cam.y + cam.Dp - cam.Dp / k };
}
const fogAlpha = (k) => { const C = CONFIG.camera; return k >= C.kFogStart ? 1 : k <= C.kFogEnd ? 0 : (k - C.kFogEnd) / (C.kFogStart - C.kFogEnd); };

/* THE COAST: the city is an island. Beyond the seawall there is a sand beach, shallow turquoise water that fades to deep blue,
   piers, and animated life (sparkles, foam waves, buoys, sailing boats). The still part is painted once into the ground texture. */
const MG = 600;                          // how much water is painted around the island (world units)
let groundCv = null; const GS = input.touch ? 0.45 : 0.55;           // smaller map texture on phones (less memory, faster upload)
const mixHex = (a, b, t) => {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16), ch = (sh) => Math.round(((pa >> sh) & 255) * (1 - t) + ((pb >> sh) & 255) * t);
  return 'rgb(' + ch(16) + ',' + ch(8) + ',' + ch(0) + ')';
};
function buildGround() {
  const side = Math.ceil((WORLD + 2 * MG) * GS);
  const cv = document.createElement('canvas'); cv.width = cv.height = side;
  const g = cv.getContext('2d'); g.setTransform(GS, 0, 0, GS, MG * GS, MG * GS);   // world coordinates, island at 0..WORLD
  const rr = (d, r) => { g.beginPath(); g.roundRect(-d, -d, WORLD + 2 * d, WORLD + 2 * d, r); };
  // water: turquoise shallows near the beach, deep blue further out
  for (let d = MG + 80; d >= 0; d -= 30) { g.fillStyle = mixHex('#35bfc9', '#10345c', Math.pow(Math.min(1, d / 540), 0.65)); rr(d, 90 + d * 0.4); g.fill(); }
  // beach: dark wet sand, then dry sand, with a few speckles
  g.fillStyle = '#bfa974'; rr(132, 80); g.fill();
  g.fillStyle = '#e9d6a0'; rr(118, 74); g.fill();
  g.fillStyle = 'rgba(120,95,50,0.18)';
  for (let i = 0; i < 900; i++) { const a = rnd(0, 4 * (WORLD + 200)), L = WORLD + 200, sd = Math.floor(a / L), u = a - sd * L - 100, o = rnd(40, 110);
    const x = sd === 0 ? u : sd === 1 ? WORLD + o : sd === 2 ? WORLD - u : -o, y = sd === 0 ? -o : sd === 1 ? u : sd === 2 ? WORLD + o : WORLD - u; g.fillRect(x, y, 3, 2); }
  // seawall: shadowed stone with a lighter top edge, then the island itself
  g.fillStyle = '#5d6577'; rr(40, 28); g.fill();
  g.fillStyle = '#aab2c3'; rr(34, 24); g.fill();
  g.fillStyle = '#c9d0de'; rr(28, 20); g.fill();
  g.fillStyle = '#272d3a'; g.fillRect(0, 0, WORLD, WORLD);
  const { road, blockSize } = CONFIG.world, step = blockSize + road;
  for (let gy = 0; gy < BN; gy++) for (let gx = 0; gx < BN; gx++)
    g.drawImage(blockSprites[buildingAt(gx, gy) >= 0 ? 4 : blockVariant(gx, gy)], gx * step + road / 2, gy * step + road / 2, blockSize, blockSize);
  // road markings: white edge lines, yellow centre dashes (broken at junctions) and zebra crossings
  const R2 = road / 2;
  for (let i = 1; i < BN; i++) for (let j = 0; j < BN; j++) {
    const c = i * step, a0 = j * step + R2, a1 = (j + 1) * step - R2;
    g.setLineDash([22, 18]); g.strokeStyle = 'rgba(255,214,90,0.6)'; g.lineWidth = 3; g.beginPath();
    g.moveTo(c, a0); g.lineTo(c, a1); g.moveTo(a0, c); g.lineTo(a1, c); g.stroke();
    g.setLineDash([16, 26]); g.strokeStyle = 'rgba(255,255,255,0.32)'; g.lineWidth = 2.5; g.beginPath();   // lane dividers (wide roads have 4 lanes)
    for (const o of [-R2 / 2, R2 / 2]) { g.moveTo(c + o, a0); g.lineTo(c + o, a1); g.moveTo(a0, c + o); g.lineTo(a1, c + o); }
    g.stroke();
    g.setLineDash([]); g.strokeStyle = 'rgba(255,255,255,0.4)'; g.lineWidth = 2.5; g.beginPath();
    for (const o of [-(R2 - 10), R2 - 10]) { g.moveTo(c + o, a0); g.lineTo(c + o, a1); g.moveTo(a0, c + o); g.lineTo(a1, c + o); }
    g.stroke();
  }
  const nb = Math.floor((R2 - 6) / 13);                                                        // zebra stripes that span the whole road
  for (let i = 1; i < BN; i++) for (let j = 1; j < BN; j++) {                                  // junction box: slightly different asphalt
    g.fillStyle = 'rgba(255,255,255,0.045)'; g.fillRect(i * step - R2, j * step - R2, road, road);
  }
  g.fillStyle = 'rgba(255,255,255,0.6)';
  for (let i = 1; i < BN; i++) for (let j = 1; j < BN; j++) {
    const cx = i * step, cy = j * step, d = R2 + 16;
    for (let k = -nb; k <= nb; k++) {
      g.fillRect(cx + k * 13 - 4, cy - d - 14, 8, 28); g.fillRect(cx + k * 13 - 4, cy + d - 14, 8, 28);
      g.fillRect(cx - d - 14, cy + k * 13 - 4, 28, 8); g.fillRect(cx + d - 14, cy + k * 13 - 4, 28, 8);
    }
  }
  g.strokeStyle = 'rgba(0,0,0,0.4)'; g.lineWidth = 6; g.strokeRect(0, 0, WORLD, WORLD);        // curb where the street meets the wall
  // bollards along the wall
  const post = (x, y) => { g.fillStyle = 'rgba(0,0,0,0.3)'; g.beginPath(); g.ellipse(x + 3, y + 4, 7, 5, 0, 0, TAU); g.fill();
    g.fillStyle = '#e8ecf5'; g.beginPath(); g.arc(x, y, 6, 0, TAU); g.fill(); g.strokeStyle = '#4a5163'; g.lineWidth = 1.5; g.stroke();
    g.fillStyle = '#ff5a5f'; g.beginPath(); g.arc(x, y, 2.4, 0, TAU); g.fill(); };
  for (let p = 45; p < WORLD; p += 95) { post(p, -16); post(p, WORLD + 16); post(-16, p); post(WORLD + 16, p); }
  // two wooden piers
  const pier = (x, y, w, h, vertical) => {
    g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(x + 8, y + 10, w, h);
    g.fillStyle = '#9b6b3d'; g.fillRect(x, y, w, h);
    g.strokeStyle = 'rgba(0,0,0,0.28)'; g.lineWidth = 2; g.beginPath();
    if (vertical) for (let i = 0; i < h; i += 14) { g.moveTo(x, y + i); g.lineTo(x + w, y + i); } else for (let i = 0; i < w; i += 14) { g.moveTo(x + i, y); g.lineTo(x + i, y + h); }
    g.stroke(); g.strokeStyle = '#6e4a27'; g.lineWidth = 4; g.strokeRect(x, y, w, h);
    g.fillStyle = '#5a3c1e'; if (vertical) for (let i = 20; i < h; i += 70) { g.fillRect(x - 6, y + i, 8, 8); g.fillRect(x + w - 2, y + i, 8, 8); } else for (let i = 20; i < w; i += 70) { g.fillRect(x + i, y - 6, 8, 8); g.fillRect(x + i, y + h - 2, 8, 8); }
  };
  pier(WORLD * 0.3, WORLD + 36, 70, 300, true);
  pier(WORLD + 36, WORLD * 0.62, 280, 70, false);
  groundCv = cv;
}
buildGround();

/* Water life that moves: sparkles, foam waves rolling onto the beach, buoys and sailing boats. */
const sparkles = [], boats = [], buoys = [];
(function initWater() {
  for (let i = 0; i < 380; i++) {
    let x, y;
    for (let t = 0; t < 10; t++) { x = rnd(-MG + 40, WORLD + MG - 40); y = rnd(-MG + 40, WORLD + MG - 40); if (x < -150 || x > WORLD + 150 || y < -150 || y > WORLD + 150) break; }
    sparkles.push({ x, y, ph: rnd(0, TAU), sp: rnd(0.8, 1.8) });
  }
  for (let i = 0; i < 14; i++) buoys.push({ t: i * (4 * (WORLD + 640)) / 14, off: 320 });
  for (let i = 0; i < 5; i++) boats.push({ t: i * (4 * (WORLD + 900)) / 5, off: 450 + (i % 2) * 90, speed: 38 + i * 6, col: ['#ff5a5f', '#ffd23f', '#4cc9ff', '#7bd83a', '#c084fc'][i] });
})();
/* A point travelling clockwise around the island at distance `off` from it. */
function perimeterPoint(t, off, o) {
  const L = WORLD + 2 * off; t = ((t % (4 * L)) + 4 * L) % (4 * L);
  const sd = Math.floor(t / L), u = t - sd * L - off;
  if (sd === 0) { o.x = u; o.y = -off; o.face = 1; } else if (sd === 1) { o.x = WORLD + off; o.y = u; o.face = 1; }
  else if (sd === 2) { o.x = WORLD - u; o.y = WORLD + off; o.face = -1; } else { o.x = -off; o.y = WORLD - u; o.face = -1; }
}
const _bp = { x: 0, y: 0, face: 1 };
function drawBoat(b) {
  perimeterPoint(b.t + b.speed * game.time, b.off, _bp);
  if (!proj(_bp.x, _bp.y, _pp)) return;
  const fa = fogAlpha(_pp.k); if (fa < 0.1) return;
  const s = _pp.s, f = _bp.face, bob = Math.sin(game.time * 2 + b.t) * 2 * s, x = _pp.x, y = _pp.y + bob;
  if (x < -80 || x > cam.Wc + 80) return;
  ctx.globalAlpha = fa;
  ctx.fillStyle = 'rgba(255,255,255,0.28)'; ctx.beginPath(); ctx.ellipse(x - f * 34 * s, _pp.y + 3 * s, 40 * s, 5 * s * _pp.k + 2, 0, 0, TAU); ctx.fill();   // wake
  ctx.fillStyle = b.col; ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(x - 28 * s, y - 10 * s); ctx.lineTo(x + 28 * s, y - 10 * s); ctx.lineTo(x + 18 * s, y + 5 * s); ctx.lineTo(x - 18 * s, y + 5 * s); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.strokeStyle = '#4a3a2a'; ctx.lineWidth = 2 * Math.max(0.6, s); ctx.beginPath(); ctx.moveTo(x, y - 10 * s); ctx.lineTo(x, y - 58 * s); ctx.stroke();
  ctx.fillStyle = '#f4f7ff'; ctx.beginPath(); ctx.moveTo(x + f * 2 * s, y - 56 * s); ctx.lineTo(x + f * 2 * s, y - 16 * s); ctx.lineTo(x + f * 28 * s, y - 16 * s); ctx.closePath(); ctx.fill();
  ctx.globalAlpha = 1;
}
function drawBuoy(b) {
  perimeterPoint(b.t, b.off, _bp);
  if (!proj(_bp.x, _bp.y, _pp)) return;
  const fa = fogAlpha(_pp.k); if (fa < 0.1) return;
  const s = _pp.s, bob = Math.sin(game.time * 2.2 + b.t) * 3 * s, x = _pp.x, y = _pp.y + bob;
  if (x < -40 || x > cam.Wc + 40) return;
  ctx.globalAlpha = fa;
  ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.ellipse(x, _pp.y + 4 * s, 16 * s, 5 * s + 1, 0, 0, TAU); ctx.stroke();
  ctx.fillStyle = '#ff4d4d'; ctx.beginPath(); ctx.arc(x, y - 6 * s, 8 * s, 0, TAU); ctx.fill();
  ctx.fillStyle = '#ffffff'; ctx.fillRect(x - 8 * s, y - 8 * s, 16 * s, 3 * s);
  ctx.fillStyle = '#ffd23f'; ctx.beginPath(); ctx.arc(x, y - 16 * s, 2.5 * s, 0, TAU); ctx.fill();
  ctx.globalAlpha = 1;
}
function drawWater() {
  const t = game.time, tilt = CONFIG.camera.tilt;
  // glittering sparkles on the surface
  ctx.lineWidth = 1.6; ctx.lineCap = 'round';
  const nSpark = Math.floor(sparkles.length * QUALITY[qLevel].spark);
  for (let i = 0; i < nSpark; i++) {
    const sp = sparkles[i]; if (!proj(sp.x, sp.y, _pp)) continue;
    const fa = fogAlpha(_pp.k); if (fa < 0.08) continue;
    const x = _pp.x + Math.sin(t * sp.sp + sp.ph) * 6 * _pp.s; if (x < -20 || x > cam.Wc + 20) continue;
    const a = (0.08 + 0.32 * (0.5 + 0.5 * Math.sin(t * 1.6 * sp.sp + sp.ph))) * fa;
    ctx.strokeStyle = 'rgba(255,255,255,' + a.toFixed(3) + ')'; ctx.beginPath(); ctx.moveTo(x - 9 * _pp.s, _pp.y); ctx.lineTo(x + 9 * _pp.s, _pp.y); ctx.stroke();
  }
  // foam: two wavy lines that roll in and out along every side of the beach
  for (let pass = 0; pass < 2; pass++) {
    ctx.strokeStyle = 'rgba(255,255,255,' + (pass ? 0.32 : 0.6) + ')'; ctx.lineWidth = pass ? 2 : 3.2;
    const base = 138 + pass * 26;
    for (let sd = 0; sd < 4; sd++) {
      ctx.beginPath(); let pen = false;
      for (let u = -base; u <= WORLD + base; u += 48) {
        const w = Math.sin(u * 0.022 + t * 1.5 + pass * 1.7) * 8 + Math.sin(t * 1.05 + pass * 2.1) * 7, o = base + w;
        const x = sd === 0 ? u : sd === 1 ? WORLD + o : sd === 2 ? u : -o, y = sd === 0 ? -o : sd === 1 ? u : sd === 2 ? WORLD + o : u;
        if (!inView(x, y, 120) || !proj(x, y, _pp) || fogAlpha(_pp.k) < 0.35) { pen = false; continue; }
        if (pen) ctx.lineTo(_pp.x, _pp.y); else ctx.moveTo(_pp.x, _pp.y); pen = true;
      }
      ctx.stroke();
    }
  }
  for (let i = 0; i < buoys.length; i++) drawBuoy(buoys[i]);
  for (let i = 0; i < boats.length; i++) drawBoat(boats[i]);
}

function drawGround() {
  const C = CONFIG.camera, Wc = cam.Wc, Hc = cam.Hc, yh = cam.yh, yf = cam.yf, Dp = cam.Dp, S = GS;
  const sky = ctx.createLinearGradient(0, 0, 0, yh + 2); sky.addColorStop(0, '#05080e'); sky.addColorStop(1, FOG);
  ctx.fillStyle = sky; ctx.fillRect(0, 0, Wc, yh + 2);
  ctx.fillStyle = '#10345c'; ctx.fillRect(0, yh, Wc, Hc - yh);
  const yFarRow = yh + (yf - yh) * C.kFogEnd, rowsMul = QUALITY[qLevel].rows;
  let y = Math.floor(yFarRow);                                             // rows above this are completely hidden by fog
  while (y < Hc) {                                                         // thin strips; far rows are fogged so they can be coarser
    const k = (y - yh) / (yf - yh), step = Math.round((k < 0.5 ? 4 : k < 0.8 ? 3 : 2) * rowsMul);
    const k2 = (y + step - yh) / (yf - yh);
    const wy = cam.y + Dp - Dp / k, wy2 = cam.y + Dp - Dp / k2;
    if (wy2 >= -MG && wy <= WORLD + MG) {
      const halfW = (Wc / 2) / (cam.zoom * k);
      ctx.drawImage(groundCv, (cam.x - halfW + MG - cam.shx / (cam.zoom * k)) * S, (wy + MG) * S, 2 * halfW * S, Math.max(0.5, (wy2 - wy) * S), 0, y + cam.shy, Wc, step);
    }
    y += step;
  }
  // distance fog: the world fades into the horizon so you never see where it ends
  const yNear = yh + (yf - yh) * C.kFogStart, yFar = yh + (yf - yh) * C.kFogEnd;
  const fog = ctx.createLinearGradient(0, yh, 0, yNear);
  fog.addColorStop(0, FOG); fog.addColorStop(Math.max(0.001, (yFar - yh) / (yNear - yh)), FOG);
  fog.addColorStop(1, 'rgba(26,44,72,0)');
  ctx.fillStyle = fog; ctx.fillRect(0, yh, Wc, yNear - yh);
}

/* 3D STREET FURNITURE: trees, football goals and market stalls stand up from the ground, and sidewalks have a raised curb. */
function blockVariant(gx, gy) { return (gx * 7 + gy * 13 + ((gx * gy) % 3)) & 3; }
const props = [];
(function buildProps() {
  const { road, blockSize: S } = CONFIG.world, h = road / 2, s = S - 24, cols = ['#e4572e', '#f3a712', '#29a3a3', '#a24bcf', '#4f9d2d', '#d94f8a'];
  for (let gy = 0; gy < BN; gy++) for (let gx = 0; gx < BN; gx++) {
    if (buildingAt(gx, gy) >= 0) continue;
    const L = gx * BSTEP + h + 12, T = gy * BSTEP + h + 12, v = blockVariant(gx, gy);
    if (v === 0) [[36, 36], [s - 40, 44], [44, s - 36], [s - 38, s - 40], [s / 2 + 30, s / 2 - 36], [s / 2 - 34, s / 2 + 34]].forEach(([x, y]) => props.push({ type: 'tree', x: L + x, y: T + y, r: 15 }));
    else if (v === 1) [[30, 30], [s - 30, 30], [30, s - 30], [s - 30, s - 30]].forEach(([x, y]) => props.push({ type: 'tree', x: L + x, y: T + y, r: 14 }));
    else if (v === 2) for (const north of [true, false]) { const ym = north ? T + 30 : T + s - 30, yb = north ? T + 14 : T + s - 14; props.push({ type: 'goal', x: L + s / 2, ym, yb, y: Math.max(ym, yb) }); }
    else for (let r = 0; r < 3; r++) for (let c = 0; c < 2; c++) {
      const l = L + 14 + c * 84, t = T + 18 + r * 58; props.push({ type: 'stall', l, t, r: l + 72, b: t + 34, col: cols[(r * 2 + c) % 6], x: l + 36, y: t + 34 });
    }
  }
})();

let treeSpr = null;
function getTreeSprite() {
  if (treeSpr) return treeSpr;
  const K = 3, cv = document.createElement('canvas'); cv.width = 40 * K; cv.height = 52 * K;
  const g = cv.getContext('2d'); g.scale(K, K); g.translate(20, 52);
  g.fillStyle = '#6b4a2b'; g.fillRect(-2.6, -20, 5.2, 20);                                      // trunk
  g.fillStyle = '#1f5c36'; g.beginPath(); g.arc(1.5, -29, 18, 0, TAU); g.fill();                  // shaded back of the crown
  const gr = g.createRadialGradient(-6, -40, 2, 0, -32, 18.9);
  gr.addColorStop(0, '#86e29d'); gr.addColorStop(0.5, '#3f9e5c'); gr.addColorStop(1, '#23653f');
  g.fillStyle = gr; g.beginPath(); g.arc(0, -32, 18, 0, TAU); g.fill();
  return (treeSpr = cv);
}
function drawTree(p) {
  if (!proj(p.x, p.y, _pp)) return;
  const fa = fogAlpha(_pp.k); if (fa <= 0.05) return;
  const s = _pp.s * (p.r / 15), x = _pp.x, by = _pp.y;
  if (x < -60 || x > cam.Wc + 60) return;
  ctx.globalAlpha = player.alive && p.y > player.leader.y && Math.abs(p.x - player.leader.x) < 50 && p.y - player.leader.y < 170 ? fa * 0.35 : fa;
  ctx.drawImage(getTreeSprite(), x - 20 * s, by - 52 * s, 40 * s, 52 * s);
  ctx.globalAlpha = 1;
}

const _ga = { k: 0, s: 0, x: 0, y: 0 }, _gb = { k: 0, s: 0, x: 0, y: 0 }, _gc = { k: 0, s: 0, x: 0, y: 0 }, _gd = { k: 0, s: 0, x: 0, y: 0 };
function drawGoal(p) {
  const W = 56, H = 26, x0 = p.x - W / 2, x1 = p.x + W / 2;
  if (!proj(x0, p.ym, _ga) || !proj(x1, p.ym, _gb) || !proj(x0, p.yb, _gc) || !proj(x1, p.yb, _gd)) return;
  const fa = fogAlpha(_ga.k); if (fa <= 0.08 || _ga.x > cam.Wc + 100 || _gb.x < -100) return;
  const hA = H * _ga.s, hB = H * _gb.s, hC = H * _gc.s, hD = H * _gd.s;
  ctx.globalAlpha = fa;
  const poly = (pts) => { ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]); ctx.closePath(); };
  ctx.fillStyle = 'rgba(255,255,255,0.13)'; ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.lineWidth = 1;
  poly([_gc.x, _gc.y, _gd.x, _gd.y, _gd.x, _gd.y - hD, _gc.x, _gc.y - hC]); ctx.fill(); ctx.stroke();                                  // back net
  poly([_ga.x, _ga.y, _gc.x, _gc.y, _gc.x, _gc.y - hC, _ga.x, _ga.y - hA]); ctx.fill();                                              // side nets
  poly([_gb.x, _gb.y, _gd.x, _gd.y, _gd.x, _gd.y - hD, _gb.x, _gb.y - hB]); ctx.fill();
  poly([_ga.x, _ga.y - hA, _gb.x, _gb.y - hB, _gd.x, _gd.y - hD, _gc.x, _gc.y - hC]); ctx.fill();                                    // roof net
  ctx.beginPath();                                                                                                                  // net mesh
  for (let i = 1; i < 7; i++) { const u = i / 7, bx = _gc.x + (_gd.x - _gc.x) * u, by = _gc.y + (_gd.y - _gc.y) * u; ctx.moveTo(bx, by); ctx.lineTo(bx, by - (hC + (hD - hC) * u)); }
  for (let i = 1; i < 4; i++) { const u = i / 4; ctx.moveTo(_gc.x, _gc.y - hC * u); ctx.lineTo(_gd.x, _gd.y - hD * u); }
  ctx.stroke();
  ctx.strokeStyle = '#ffffff'; ctx.lineCap = 'round';                                                                                 // frame
  ctx.lineWidth = Math.max(1.5, 3.2 * _ga.s); ctx.beginPath();
  ctx.moveTo(_ga.x, _ga.y); ctx.lineTo(_ga.x, _ga.y - hA); ctx.lineTo(_gb.x, _gb.y - hB); ctx.lineTo(_gb.x, _gb.y); ctx.stroke();
  ctx.lineWidth = Math.max(1, 1.8 * _ga.s); ctx.beginPath();
  ctx.moveTo(_gc.x, _gc.y); ctx.lineTo(_gc.x, _gc.y - hC); ctx.moveTo(_gd.x, _gd.y); ctx.lineTo(_gd.x, _gd.y - hD); ctx.stroke();
  ctx.globalAlpha = 1;
}

function drawStall(p) {
  const { l, t, r, b, col } = p, H = 24;
  if (b - cam.y > cam.Dp - 90) return;
  const kf = cam.Dp / (cam.Dp - (b - cam.y)), kb = cam.Dp / (cam.Dp - (t - cam.y)), fa = fogAlpha(kf); if (fa <= 0.05) return;
  const sf = cam.zoom * kf, sb = cam.zoom * kb, cx = cam.Wc / 2 + cam.shx, span = cam.yf - cam.yh;
  const yGf = cam.yh + span * kf + cam.shy, yGb = cam.yh + span * kb + cam.shy;
  const xlf = cx + (l - cam.x) * sf, xrf = cx + (r - cam.x) * sf, xlb = cx + (l - cam.x) * sb, xrb = cx + (r - cam.x) * sb;
  const yTf = yGf - H * sf, yTb = yGb - H * sb;
  if (Math.max(xrf, xrb) < -20 || Math.min(xlf, xlb) > cam.Wc + 20) return;
  ctx.globalAlpha = fa;
  if (cam.x > r || cam.x < l) {                                                  // side wall
    const xf = cam.x > r ? xrf : xlf, xb = cam.x > r ? xrb : xlb;
    ctx.beginPath(); ctx.moveTo(xf, yGf); ctx.lineTo(xb, yGb); ctx.lineTo(xb, yTb); ctx.lineTo(xf, yTf); ctx.closePath(); ctx.fillStyle = '#5b4636'; ctx.fill();
  }
  ctx.fillStyle = '#5b4636'; ctx.fillRect(xlf, yTf, xrf - xlf, yGf - yTf);       // counter
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(xlf, yTf + (yGf - yTf) * 0.5, xrf - xlf, (yGf - yTf) * 0.5);
  const n = 8, aw = (yGf - yTf) * 0.42;                                          // striped awning along the front
  for (let i = 0; i < n; i++) { ctx.fillStyle = i % 2 ? '#ffffff' : col; ctx.fillRect(xlf + (xrf - xlf) * i / n, yTf, (xrf - xlf) / n + 0.5, aw); }
  ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(xlf, yTf); ctx.lineTo(xrf, yTf); ctx.lineTo(xrb, yTb); ctx.lineTo(xlb, yTb); ctx.closePath(); ctx.fill();   // roof
  ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.globalAlpha = 1;
}

function drawProp(p) { if (p.type === 'tree') drawTree(p); else if (p.type === 'goal') drawGoal(p); else drawStall(p); }

/* Raised sidewalks: each walkable block gets a visible curb face so the streets look sunken between them. */
function drawCurbs() {
  const { road, blockSize: S } = CONFIG.world, h = road / 2, H = 14, span = cam.yf - cam.yh, cx = cam.Wc / 2 + cam.shx;
  for (let gy = 0; gy < BN; gy++) for (let gx = 0; gx < BN; gx++) {
    if (buildingAt(gx, gy) >= 0) continue;
    const l = gx * BSTEP + h, t = gy * BSTEP + h, r = l + S, b = t + S;
    if (!inView(l + S / 2, t + S / 2, S)) continue;
    if (b - cam.y > cam.Dp - 90) continue;
    const kf = cam.Dp / (cam.Dp - (b - cam.y)), kb = cam.Dp / (cam.Dp - (t - cam.y)), fa = fogAlpha(kf); if (fa <= 0.05) continue;
    const sf = cam.zoom * kf, sb = cam.zoom * kb, yGf = cam.yh + span * kf + cam.shy, yGb = cam.yh + span * kb + cam.shy;
    const xlf = cx + (l - cam.x) * sf, xrf = cx + (r - cam.x) * sf, xrb = cx + (r - cam.x) * sb, xlb = cx + (l - cam.x) * sb;
    if (Math.max(xrf, xrb) < -10 || Math.min(xlf, xlb) > cam.Wc + 10) continue;
    ctx.globalAlpha = fa;
    if (cam.x > r || cam.x < l) {                                               // side face
      const xf = cam.x > r ? xrf : xlf, xb = cam.x > r ? xrb : xlb;
      ctx.beginPath(); ctx.moveTo(xf, yGf); ctx.lineTo(xb, yGb); ctx.lineTo(xb, yGb + H * sb); ctx.lineTo(xf, yGf + H * sf); ctx.closePath();
      ctx.fillStyle = '#6b7388'; ctx.fill();
    }
    const gr = ctx.createLinearGradient(0, yGf, 0, yGf + H * sf); gr.addColorStop(0, '#aab2c3'); gr.addColorStop(1, '#4d5468');
    ctx.fillStyle = gr; ctx.fillRect(xlf, yGf, xrf - xlf, H * sf);              // front face
    ctx.globalAlpha = 1;
  }
}

/* A building as a 3D box: front wall (textured), a visible side wall, and a roof that shrinks with distance. */
const pickupSprites = {};
function getPickupSprite(type) {
  if (pickupSprites[type]) return pickupSprites[type];
  const K = 3, T = PK_TYPES[type], cv = document.createElement('canvas'); cv.width = 48 * K; cv.height = 48 * K;
  const g = cv.getContext('2d'); g.scale(K, K); g.translate(24, 24);
  const gr = g.createRadialGradient(-5, -5, 2, 0, 0, 18);
  gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.4, T.color); gr.addColorStop(1, 'rgba(0,0,0,0.55)');
  g.fillStyle = gr; g.beginPath(); g.arc(0, 0, 16, 0, TAU); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke();
  g.fillStyle = '#10141f'; g.strokeStyle = '#10141f'; g.beginPath();
  if (type === 'speed') { g.moveTo(2, -9); g.lineTo(-5, 1); g.lineTo(-1, 1); g.lineTo(-3, 9); g.lineTo(5, -2); g.lineTo(1, -2); g.closePath(); g.fill(); }
  else if (type === 'magnet') { g.lineWidth = 3.6; g.arc(0, 0, 6, Math.PI, 0); g.lineTo(6, 7); g.moveTo(-6, 0); g.lineTo(-6, 7); g.stroke(); }
  else { g.moveTo(0, -9); g.lineTo(7, -6); g.lineTo(6, 3); g.quadraticCurveTo(4, 8, 0, 10); g.quadraticCurveTo(-4, 8, -6, 3); g.lineTo(-7, -6); g.closePath(); g.fill(); }
  return (pickupSprites[type] = cv);
}
function drawPickup(p) {
  if (!proj(p.x, p.y, _pp)) return;
  const fa = fogAlpha(_pp.k); if (fa <= 0.05) return;
  const s = _pp.s, T = PK_TYPES[p.type], cy = _pp.y - 26 * s + Math.sin(game.time * 3 + p.x) * 4 * s;
  ctx.fillStyle = T.color; ctx.globalAlpha = (0.22 + 0.1 * Math.sin(game.time * 4)) * fa;
  ctx.beginPath(); ctx.ellipse(_pp.x, _pp.y, 28 * s, 28 * s * CONFIG.camera.tilt * _pp.k, 0, 0, TAU); ctx.fill();   // glow on the ground
  ctx.globalAlpha = fa; ctx.drawImage(getPickupSprite(p.type), _pp.x - 24 * s, cy - 24 * s, 48 * s, 48 * s); ctx.globalAlpha = 1;
}
const _R = { xlf: 0, xrf: 0, xlb: 0, xrb: 0, yTf: 0, yTb: 0 }, ROOF_UNITS = [[0.14, 0.18, 0.2, 0.14], [0.62, 0.3, 0.22, 0.18], [0.22, 0.68, 0.16, 0.16], [0.6, 0.72, 0.2, 0.13]];
let _rx = 0, _ry = 0;
function roofPoint(u, v) {
  const xa = _R.xlf + (_R.xrf - _R.xlf) * u, xb = _R.xlb + (_R.xrb - _R.xlb) * u;
  _rx = xa + (xb - xa) * v; _ry = _R.yTf + (_R.yTb - _R.yTf) * v;
}
function roofQuad(u0, v0, u1, v1) {
  ctx.beginPath(); roofPoint(u0, v0); ctx.moveTo(_rx, _ry); roofPoint(u1, v0); ctx.lineTo(_rx, _ry);
  roofPoint(u1, v1); ctx.lineTo(_rx, _ry); roofPoint(u0, v1); ctx.lineTo(_rx, _ry); ctx.closePath();
}
function drawBuilding(gx, gy, kind) {
  const { road, blockSize: S, buildingInset: I } = CONFIG.world, h = road / 2, bs = buildingSprites[kind], pal = BPAL[kind], H = bs.H;
  const l = gx * BSTEP + h + I, t = gy * BSTEP + h + I, r = l + S - 2 * I, b = t + S - 2 * I;
  if (b - cam.y > cam.Dp - 90) return;                                      // too close / behind the camera
  const kf = cam.Dp / (cam.Dp - (b - cam.y)), kb = cam.Dp / (cam.Dp - (t - cam.y));
  const fa = fogAlpha(kf); if (fa <= 0.02) return;
  const sf = cam.zoom * kf, sb = cam.zoom * kb, cx = cam.Wc / 2 + cam.shx, span = cam.yf - cam.yh;
  const yGf = cam.yh + span * kf + cam.shy, yGb = cam.yh + span * kb + cam.shy;
  const xlf = cx + (l - cam.x) * sf, xrf = cx + (r - cam.x) * sf, xlb = cx + (l - cam.x) * sb, xrb = cx + (r - cam.x) * sb;
  const yTf = yGf - H * sf, yTb = yGb - H * sb;
  if (Math.max(xrf, xrb) < -20 || Math.min(xlf, xlb) > cam.Wc + 20 || yGf < -20) return;
  // x-ray: a building standing between the camera and your crowd turns see-through so you never lose yourself behind it
  const hides = player.alive && b > player.leader.y - 20 && cam.px > Math.min(xlf, xlb) - 50 && cam.px < Math.max(xrf, xrb) + 50 && cam.py > Math.min(yTf, yTb) - 20 && cam.py < yGf + 10;
  ctx.globalAlpha = hides ? fa * 0.28 : fa;
  if (cam.x > r || cam.x < l) {                                             // the side wall that faces the camera
    const xf = cam.x > r ? xrf : xlf, xb = cam.x > r ? xrb : xlb;
    ctx.beginPath(); ctx.moveTo(xf, yGf); ctx.lineTo(xb, yGb); ctx.lineTo(xb, yTb); ctx.lineTo(xf, yTf); ctx.closePath();
    ctx.fillStyle = pal.wall; ctx.fill(); ctx.fillStyle = 'rgba(0,0,0,0.38)'; ctx.fill();
  }
  const B = bs.w, K = bs.cv.width / bs.w;
  ctx.drawImage(bs.cv, 0, B * K, B * K, H * K, xlf, yTf, xrf - xlf, yGf - yTf);   // front wall with windows
  // roof
  _R.xlf = xlf; _R.xrf = xrf; _R.xlb = xlb; _R.xrb = xrb; _R.yTf = yTf; _R.yTb = yTb;
  roofQuad(0, 0, 1, 1); ctx.fillStyle = pal.roof; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 2; ctx.stroke();
  roofQuad(0.07, 0.07, 0.93, 0.93); ctx.fillStyle = 'rgba(0,0,0,0.12)'; ctx.fill();
  for (let i = 0; i < ROOF_UNITS.length; i++) {
    const r = ROOF_UNITS[i], u = r[0], v = r[1], du = r[2], dv = r[3];
    roofQuad(u + 0.02, v - 0.03, u + du + 0.02, v + dv - 0.03); ctx.fillStyle = 'rgba(0,0,0,0.28)'; ctx.fill();   // drop shadow
    roofQuad(u, v, u + du, v + dv); ctx.fillStyle = '#cfd5df'; ctx.fill();                                      // rooftop unit
  }
  ctx.globalAlpha = 1;
}

const tagWidth = new Map();            // measureText is slow: remember label widths
const drawList = [];
/* One reusable draw-list entry per building and prop, so nothing is allocated per frame. */
const bldItems = [];
(function () {
  const { road, blockSize: S, buildingInset: I } = CONFIG.world;
  for (let gy = 0; gy < BN; gy++) for (let gx = 0; gx < BN; gx++) {
    const kind = buildingAt(gx, gy); if (kind < 0) continue;
    bldItems.push({ y: gy * BSTEP + road / 2 + S - I, bld: true, gx, gy, kind, cx: gx * BSTEP + road / 2 + S / 2, cy: gy * BSTEP + road / 2 + S / 2 });
  }
  for (let i = 0; i < props.length; i++) props[i].prop = props[i];
})();
function render() {
  if (!(window.innerWidth > 20 && window.innerHeight > 20)) return;     // hidden / minimised window: nothing to draw
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  cam.shx = game.shake ? rnd(-game.shake, game.shake) : 0; cam.shy = game.shake ? rnd(-game.shake, game.shake) : 0;
  const Wc = cam.Wc, Hc = cam.Hc, tilt = CONFIG.camera.tilt;
  if (player.alive && proj(player.leader.x, player.leader.y, _pp)) { cam.px = _pp.x; cam.py = _pp.y; } else cam.px = -9999;
  drawGround();
  drawWater();
  drawCurbs();

  // ground splats
  for (let i = 0; i < decals.length; i++) {
    const d = decals[i]; if (!d.on || !proj(d.x, d.y, _pp)) continue;
    ctx.globalAlpha = Math.min(0.55, d.life / d.max) * fogAlpha(_pp.k); ctx.fillStyle = d.c;
    const rx = d.r * 1.5 * _pp.s; ctx.beginPath(); ctx.ellipse(_pp.x, _pp.y, rx, rx * 0.6 * tilt / 0.6 * _pp.k, d.a * 0.2, 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // leader ground discs (+ the magnet field around the player)
  for (let i = 0; i < crowds.length; i++) {
    const c = crowds[i]; if (!c.alive) continue;
    const L = c.leader; if (!proj(L.x, L.y, _pp)) continue;
    const fa = fogAlpha(_pp.k); if (fa <= 0.02) continue;
    const pulse = 1 + Math.sin(game.time * 5) * 0.06, rx = 34 * pulse * _pp.s, ry = rx * tilt * _pp.k, cy = _pp.y + 6 * _pp.s;
    ctx.globalAlpha = 0.22 * fa; ctx.fillStyle = c.color; ctx.beginPath(); ctx.ellipse(_pp.x, cy, rx, ry, 0, 0, TAU); ctx.fill();
    ctx.globalAlpha = (c.isPlayer ? 0.9 : 0.55) * fa; ctx.strokeStyle = c.color; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.ellipse(_pp.x, cy, rx, ry, 0, 0, TAU); ctx.stroke();
    if (fxOn(c, 'shield')) {                                    // shield bubble around the leader
      ctx.globalAlpha = 0.16 * fa; ctx.fillStyle = '#4cc9ff'; ctx.beginPath(); ctx.arc(_pp.x, _pp.y - 22 * _pp.s, 44 * _pp.s, 0, TAU); ctx.fill();
      ctx.globalAlpha = 0.7 * fa; ctx.strokeStyle = '#bfeaff'; ctx.lineWidth = 2.5; ctx.stroke();
    }
    if (c.isPlayer) {
      const R = magnetRadius(c) * (1 + Math.sin(game.time * 3) * 0.02) * _pp.s, Ry = R * tilt * _pp.k;
      ctx.globalAlpha = 0.07; ctx.beginPath(); ctx.ellipse(_pp.x, cy, R, Ry, 0, 0, TAU); ctx.fill();
      ctx.globalAlpha = 0.3; ctx.lineWidth = 2; ctx.setLineDash([10, 10]); ctx.lineDashOffset = -game.time * 20;
      ctx.beginPath(); ctx.ellipse(_pp.x, cy, R, Ry, 0, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.globalAlpha = 1;
  }

  // people and buildings, sorted back (north) to front (south) so nearer things overlap farther ones
  drawList.length = 0;
  for (let i = 0; i < units.length; i++) { const u = units[i]; if (u.active && inView(u.x, u.y, 40)) drawList.push(u); }
  for (let i = 0; i < bldItems.length; i++) { const q = bldItems[i]; if (inView(q.cx, q.cy, CONFIG.world.blockSize)) drawList.push(q); }
  for (let i = 0; i < pickups.length; i++) { const q = pickups[i]; if (q.on && inView(q.x, q.y, 60)) drawList.push({ y: q.y, pk: q }); }
  for (let i = 0; i < props.length; i++) { const q = props[i]; if (inView(q.x, q.y, 100)) drawList.push(q); }
  drawList.sort((a, b) => a.y - b.y);
  for (let i = 0; i < drawList.length; i++) {
    const u = drawList[i];
    if (u.bld) { drawBuilding(u.gx, u.gy, u.kind); continue; }
    if (u.pk) { drawPickup(u.pk); continue; }
    if (u.prop) { drawProp(u.prop); continue; }
    const c = u.crowd;
    if (!proj(u.x, u.y, _pp)) continue;
    const fa = fogAlpha(_pp.k); if (fa <= 0.02) continue;
    if (!c && _pp.k < 0.42 && qLevel >= 2) continue;               // on slower phones skip tiny far-away civilians
    const s = !c ? neutralSprites[u.shade] : u.isLeader ? (c.sprL || (c.sprL = getSprite(c.color, true))) : (c.spr || (c.spr = getSprite(c.color, false)));
    const sp2 = u.vx * u.vx + u.vy * u.vy, moving = sp2 > 400;
    if (u.vx > 4) u.face = 1; else if (u.vx < -4) u.face = -1;
    let frame = 0, bob;
    if (moving) { const ph = game.time * (6 + Math.sqrt(sp2) * 0.035) + u.uid * 0.7; frame = Math.floor(ph) & 3; bob = -Math.abs(Math.sin(ph * Math.PI / 2)) * 3; }
    else bob = Math.sin(game.time * 2.4 + u.uid) * 0.8;                     // idle breathing
    const pt = game.time - u.popT, pop = pt >= 0 && pt < 0.3 ? 1 + 0.5 * Math.sin(pt / 0.3 * Math.PI) : 1;
    const m = pop * (u.isLeader ? 1 : u.r / CONFIG.units.radius) * _pp.s;   // sprite px per sprite unit at this depth
    const x = _pp.x - s.ox * m, y = _pp.y + (5 - s.oy) * m + bob * _pp.s;
    if (x > Wc || x + s.w * m < 0 || y > Hc) continue;
    if (fa < 1) ctx.globalAlpha = fa;
    ctx.drawImage(s.frames[u.face > 0 ? 1 : 0][frame], x, y, s.w * m, s.h * m);
    if (fa < 1) ctx.globalAlpha = 1;
  }

  // particles
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i]; if (!p.on || !proj(p.x, p.y, _pp)) continue;
    const t = clamp(p.life / p.max, 0, 1); ctx.globalAlpha = t * fogAlpha(_pp.k);
    if (p.ring) { const rx = Math.max(0, p.size + (1 - t) * 24) * _pp.s; ctx.strokeStyle = p.color; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.ellipse(_pp.x, _pp.y, rx, rx * tilt * _pp.k, 0, 0, TAU); ctx.stroke(); }
    else { ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(_pp.x, _pp.y, Math.max(0.3, p.size * _pp.s), 0, TAU); ctx.fill(); }
  }
  ctx.globalAlpha = 1;

  // name tags
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (let i = 0; i < crowds.length; i++) {
    const c = crowds[i]; if (!c.alive) continue;
    const L = c.leader; if (!proj(L.x, L.y, _pp)) continue;
    const fa = fogAlpha(_pp.k); if (fa <= 0.25) continue;
    const fs = Math.round(clamp(13 * (0.55 + 0.45 * _pp.k), 9, 15)), label = c.name + '  ' + crowdSize(c);
    ctx.font = '800 ' + fs + 'px "Segoe UI", system-ui, sans-serif';
    const tk = fs + label; let tm = tagWidth.get(tk); if (tm === undefined) { tm = ctx.measureText(label).width; if (tagWidth.size > 300) tagWidth.clear(); tagWidth.set(tk, tm); }
    const tw = tm + fs, th = fs + 6, sc = c.sprL || getSprite(c.color, true);
    const ty = _pp.y + (5 - sc.oy) * _pp.s - th * 0.7;
    ctx.globalAlpha = fa; ctx.fillStyle = 'rgba(10,14,22,0.72)'; ctx.beginPath(); ctx.roundRect(_pp.x - tw / 2, ty - th / 2, tw, th, th / 2); ctx.fill();
    ctx.strokeStyle = c.color; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = c.isPlayer ? '#ffe27a' : '#fff'; ctx.fillText(label, _pp.x, ty + 1); ctx.globalAlpha = 1;
  }

  drawEdgeArrows();
  drawJoystick();
  if ((mmTick++ % 3) === 0) drawMinimap();                  // the minimap only needs ~20 updates a second
}

/* Arrows at the screen edge pointing at crowds you can't see (red = bigger than you, green = smaller). Fog hides far crowds, the arrows don't. */
function drawEdgeArrows() {
  const Wc = cam.Wc, Hc = cam.Hc, cx = Wc / 2, cy = (cam.yh + Hc) / 2, P = player.leader, mine = crowdSize(player);
  for (let i = 0; i < crowds.length; i++) {
    const c = crowds[i]; if (!c.alive || c.isPlayer) continue;
    const L = c.leader, dist = Math.hypot(L.x - P.x, L.y - P.y); if (dist > 1500) continue;
    let sx, sy;
    if (proj(L.x, L.y, _pp)) { sx = _pp.x; sy = _pp.y; } else { sx = cx + (L.x - cam.x) * cam.zoom * 1.5; sy = Hc + 80; }
    const fa = fogAlpha(_pp.k || 0);
    if (sx > 30 && sx < Wc - 30 && sy > cam.yh + 30 && sy < Hc - 30 && fa > 0.5) continue;     // visible on screen
    const dx = sx - cx, dy = sy - cy, k = Math.min((cx - 30) / Math.abs(dx || 1e-6), ((Hc - cam.yh) / 2 - 30) / Math.abs(dy || 1e-6));
    const px = cx + dx * k, py = cy + dy * k, a = Math.atan2(dy, dx), big = crowdSize(c) > mine * 1.1;
    ctx.save(); ctx.translate(px, py); ctx.rotate(a); ctx.globalAlpha = clamp(1.2 - dist / 1500, 0.35, 1);
    ctx.fillStyle = allied(player, c) ? '#6ea8ff' : big ? '#ff5a5f' : '#4ade80'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(10, 0); ctx.lineTo(-7, -8); ctx.lineTo(-3, 0); ctx.lineTo(-7, 8); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

const mm = document.getElementById('minimap'), mctx = mm.getContext('2d');
function drawMinimap() {
  const S = mm.width, k = S / WORLD;
  mctx.clearRect(0, 0, S, S);
  mctx.fillStyle = 'rgba(255,255,255,0.05)'; mctx.fillRect(0, 0, S, S);
  mctx.strokeStyle = 'rgba(255,255,255,0.35)'; mctx.lineWidth = 1;
  { const a = unproj(0, cam.yh + 10), b = unproj(cam.Wc, cam.yh + 10), c = unproj(cam.Wc, cam.Hc), d = unproj(0, cam.Hc);   // what you can see
    mctx.beginPath(); mctx.moveTo(a.x * k, a.y * k); mctx.lineTo(b.x * k, b.y * k); mctx.lineTo(c.x * k, c.y * k); mctx.lineTo(d.x * k, d.y * k); mctx.closePath(); mctx.stroke(); }
  const P = player.leader;
  for (let i = 0; i < pickups.length; i++) { const q = pickups[i]; if (!q.on) continue; mctx.fillStyle = PK_TYPES[q.type].color; mctx.fillRect(q.x * k - 3, q.y * k - 3, 7, 7); }
  mctx.fillStyle = 'rgba(180,195,225,0.3)';
  for (let gy = 0; gy < BN; gy++) for (let gx = 0; gx < BN; gx++) if (buildingAt(gx, gy) >= 0)
    mctx.fillRect((gx * BSTEP + CONFIG.world.road / 2 + 12) * k, (gy * BSTEP + CONFIG.world.road / 2 + 12) * k, (CONFIG.world.blockSize - 24) * k, (CONFIG.world.blockSize - 24) * k);
  for (let i = 0; i < crowds.length; i++) {
    const c = crowds[i]; if (!c.alive) continue;
    const L = c.leader, near = Math.hypot(L.x - P.x, L.y - P.y) < 1400;
    if (!c.isPlayer && !near) continue; // only nearby crowds are shown
    mctx.fillStyle = c.color; mctx.beginPath();
    mctx.arc(L.x * k, L.y * k, 3 + Math.min(7, Math.sqrt(crowdSize(c)) * 0.8), 0, TAU); mctx.fill();
    if (c.isPlayer) { mctx.strokeStyle = '#fff'; mctx.lineWidth = 2; mctx.stroke(); }
  }
}
function resize() {
  if (!resize.init) { resize.init = true; qBase = qLevel = input.touch ? 1 : 0; }   // phones start at a lower resolution
  DPR = Math.min(window.devicePixelRatio || 1, QUALITY[qLevel].dpr);
  W = Math.round(window.innerWidth * DPR); H = Math.round(window.innerHeight * DPR);
  canvas.width = W; canvas.height = H;
  if (!input.joyActive) { joystick.baseX = 90; joystick.baseY = window.innerHeight - 110; }
  boostBtn.style.display = input.touch ? 'flex' : 'none';
  document.body.classList.toggle('touch', input.touch);
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 150));

/* Mobile app niceties: fullscreen, landscape-friendly, keep screen awake, PWA offline. */
let wakeLock = null;
async function mobileSetup() {
  try { if (input.touch && !document.fullscreenElement && document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); } catch (e) { /* denied */ }
  try { if (input.touch && screen.orientation && screen.orientation.lock) await screen.orientation.lock('landscape'); } catch (e) { /* unsupported */ }
  try { if (navigator.wakeLock && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch (e) { /* ignore */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && game.state === 'playing') mobileSetup(); });
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});

/* ---------------------------------------------------------------------
   UI - HUD, leaderboard, overlay
   --------------------------------------------------------------------- */
const el = {
  count: document.getElementById('count'), rank: document.getElementById('rank'),
  boost: document.getElementById('boostBar'), timer: document.getElementById('timer'),
  board: document.getElementById('boardList'), overlay: document.getElementById('overlay'),
  title: document.getElementById('ovTitle'), msg: document.getElementById('ovMsg'),
  btn: document.getElementById('ovBtn'), hint: document.getElementById('ovHint'),
};
let shownCount = -1, boardTimer = 0, hudBoost = -1, hudLock = null, hudTime = -1;
const fxEl = document.getElementById('fx');
function bounceCount() { el.count.classList.remove('bounce'); void el.count.offsetWidth; el.count.classList.add('bounce'); }
function ranking() { return crowds.filter((c) => c.alive).sort((a, b) => crowdSize(b) - crowdSize(a)); }
function updateHud(dt) {
  const mine = player.alive ? crowdSize(player) : 0;
  if (mine !== shownCount) { shownCount = mine; el.count.textContent = mine; }
  const bp = Math.round(player.boost / CONFIG.boost.max * 100);
  if (bp !== hudBoost || player.boostLock !== hudLock) {
    hudBoost = bp; hudLock = player.boostLock;
    el.boost.style.width = bp + '%'; el.boost.style.opacity = player.boostLock ? 0.4 : 1; boostBtn.style.setProperty('--p', bp + '%');
  }
  const t = Math.max(0, Math.ceil(game.timeLeft));
  if (t !== hudTime) { hudTime = t; el.timer.textContent = Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); }
  boardTimer -= dt;
  if (boardTimer > 0) return;
  boardTimer = 0.25;
  const list = ranking(), myRank = list.indexOf(player) + 1;
  el.rank.textContent = player.alive ? 'Rank #' + myRank + ' of ' + list.length : 'Eliminated';
  let html = '';
  const row = (c, n) => '<li class="' + (c.isPlayer ? 'me' : '') + '"><span class="nm"><span style="color:' + c.color + '">&#9632;</span> ' + n + '. ' + c.name + '</span><span>' + crowdSize(c) + '</span></li>';
  for (let i = 0; i < Math.min(5, list.length); i++) html += row(list[i], i + 1);
  if (myRank > 5) html += '<li class="sep">...</li>' + row(player, myRank);
  el.board.innerHTML = html;
  if (net.mode !== 'solo') netTeamsHud();
  let chips = '';                                                // active power-ups with seconds left
  for (const t in PK_TYPES) if (fxOn(player, t)) chips += '<span class="chip" style="background:' + PK_TYPES[t].color + '">' + PK_TYPES[t].label + ' ' + Math.ceil(player.fx[t] - game.time) + '</span>';
  fxEl.innerHTML = chips;
}
function showOverlay(title, msg, btn) {
  el.title.textContent = title; el.msg.textContent = msg; el.btn.textContent = btn; el.overlay.classList.remove('hidden');
}
function bestLine() { return 'Best crowd: ' + save.best + '   |   Wins: ' + save.wins + '   |   Coins: ' + save.coins; }
function endRound(win, reason) {
  if (game.state !== 'playing') return;
  game.state = 'over';
  const size = Math.max(game.peak, 0);
  if (size > save.best) save.best = size;
  if (win) save.wins++;
  const E = CONFIG.economy, earned = win ? E.winCoins + Math.floor(size / 5) : Math.floor(size / E.loseDivisor);
  save.coins += earned; persist();
  win ? sfxWin() : sfxLose();
  showOverlay(win ? 'Victory!' : 'Eliminated', reason + '\nPeak crowd: ' + size + '\n+' + earned + ' coins' + (win ? ' for winning!' : '') + ' (total ' + save.coins + ')', 'Play again');
  el.hint.textContent = 'Press R, Enter or Space to restart instantly';
}

/* ---------------------------------------------------------------------
   GAME LOOP
   --------------------------------------------------------------------- */
function startGame() {
  initAudio(); mobileSetup();
  // wipe pools
  for (let i = 0; i < units.length; i++) { const u = units[i]; if (u.active) { u.active = false; u.crowd = null; freeUnits.push(u); } }
  for (let i = 0; i < particles.length; i++) particles[i].on = false;
  for (let i = 0; i < decals.length; i++) decals[i].on = false;
  crowds = []; game.time = 0; game.timeLeft = CONFIG.round.seconds; game.shake = 0; game.peak = 0; shownCount = -1;

  const P = CONFIG.player;
  player = makeCrowd(save.name || P.name, skinColor(), WORLD / 2 + rnd(-200, 200), WORLD / 2 + rnd(-200, 200), true, P.startFollowers + 2 * upLevel('head'));
  // bots: spread out on a jittered ring so nobody spawns on top of the player
  const hues = shuffle(CONFIG.botHues.slice()), names = shuffle(CONFIG.names.slice());
  for (let i = 0; i < CONFIG.bots.count; i++) {
    const a = (i / CONFIG.bots.count) * TAU + rnd(-0.2, 0.2), r = rnd(0.28, 0.42) * WORLD;
    const bx = clamp(WORLD / 2 + Math.cos(a) * r, 150, WORLD - 150), by = clamp(WORLD / 2 + Math.sin(a) * r, 150, WORLD - 150);
    const c = makeCrowd(names[i % names.length], 'hsl(' + hues[i % hues.length] + ',75%,55%)', bx, by, false,
      Math.round(rnd(CONFIG.bots.startMin, CONFIG.bots.startMax)));
    c.ai.tx = bx; c.ai.ty = by;
  }
  while (countNeutrals() < CONFIG.civilians.count) spawnCivilianGroup(false);

  cam.x = player.leader.x; cam.y = player.leader.y; cam.zoom = input.touch ? CONFIG.camera.touchZoomMax : CONFIG.camera.zoomMax; updatePerspective();
  game.state = 'playing';
  el.overlay.classList.add('hidden');
  el.count.classList.remove('bounce');
  boardTimer = 0;
  game.milestone = 0; initPickups(); feedEl.innerHTML = ''; feed('Grab people. Bigger crowds absorb smaller ones.', '#ffffff'); updateSkinUI();
}

/* Particles and ground splats age out. Shared by solo, host and client. */
function updateFx(dt) {
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i]; if (!p.on) continue;
    p.life -= dt; if (p.life <= 0) { p.on = false; continue; }
    p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.9; p.vy *= 0.9;
  }
  for (let i = 0; i < decals.length; i++) { const d = decals[i]; if (d.on && (d.life -= dt) <= 0) d.on = false; }
}
let last = 0, civAcc = 0, civCheck = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.max(0, Math.min(0.05, (now - last) / 1000 || 0.016)); last = now;
  const raw = (now - lastRaw) / 1000; lastRaw = now;
  if (raw > 0 && raw < 0.25) {                                  // performance governor: trade resolution for smoothness
    govAvg += (raw - govAvg) * 0.06; govT += raw;
    if (govT > 1.5) {
      govT = 0;
      if (govAvg > 0.027 && qLevel < QUALITY.length - 1) { qLevel++; govUp = 0; resize(); }
      else if (govAvg < 0.0185 && qLevel > qBase) { if (++govUp >= 3) { govUp = 0; qLevel--; resize(); } }
      else govUp = 0;
    }
  }
  if (!player) { render0(); return; }
  if (net.mode === 'client') { netClientFrame(dt); render(); return; }   // followers of a multiplayer host only mirror its world

  const running = true; // the menu shows bots roaming as an attract mode
  if (running) {
    game.time += dt;
    rebuildGrid();
    updateCamera(dt);                                // camera first so cam.l/r/t/b are current
    // leaders (player is frozen after the round ends, bots keep roaming behind the overlay)
    for (let i = 0; i < crowds.length; i++) {
      const c = crowds[i]; if (!c.alive) continue;
      if (c.isPlayer) { if (game.state === 'playing') updateLeader(c, dt); }
      else if (c.remote) updateLeader(c, dt);
      else { updateBot(c, dt); updateLeader(c, dt); }
    }
    // followers: full flocking only near the camera, cheap seek elsewhere
    for (let i = 0; i < crowds.length; i++) {
      const c = crowds[i]; if (!c.alive) continue;
      for (let j = 0; j < c.units.length; j++) {
        const u = c.units[j];
        updateFollower(u, c, j, dt, inView(u.x, u.y, 60));
      }
    }
    // civilians: only simulate those near the camera
    for (let i = 0; i < units.length; i++) { const u = units[i]; if (u.active && !u.crowd && (inView(u.x, u.y, 100) || u.vx * u.vx + u.vy * u.vy > 1)) updateNeutral(u, dt); }
    if (game.state === 'playing') { magnetPass(dt); collisionPass(); pickupPass(); if (player.alive) checkMilestones(); }
    if (net.mode === 'host') netHostTick(dt);

    updateFx(dt);
    // keep the map stocked with civilians, spawning off-screen
    civAcc += CONFIG.civilians.respawnPerSec * dt; civCheck -= dt;
    if (civCheck <= 0) { civCheck = 0.5; game.neutrals = countNeutrals(); }
    while (civAcc >= 1) { civAcc -= 1; if ((game.neutrals || 0) < CONFIG.civilians.count) { spawnCivilianGroup(true); game.neutrals = (game.neutrals || 0) + 1; } }

    if (game.state === 'playing') {
      if (player.alive) game.peak = Math.max(game.peak, crowdSize(player));
      game.timeLeft -= dt;
      if (game.timeLeft <= 0 && game.state === 'playing') {
        if (net.mode === 'host') netFinishMatch();
        else { const list = ranking(), rank = list.indexOf(player) + 1;
          endRound(rank === 1, rank === 1 ? "Time's up - biggest crowd wins!" : "Time's up - you finished #" + rank); }
      }
    }
    updateHud(dt);
  }
  render();
}
function render0() { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = CONFIG.colors.bg; ctx.fillRect(0, 0, canvas.width, canvas.height); }

/* ---------------------------------------------------------------------
   BOOT
   --------------------------------------------------------------------- */
const skinSw = document.getElementById('skinSw'), skinName = document.getElementById('skinName'), coinChip = document.getElementById('coinChip');
function updateSkinUI() {
  const sk = CONFIG.skins[save.skin] && skinOwned(save.skin) ? CONFIG.skins[save.skin] : CONFIG.skins[0];
  skinSw.style.background = sk.color; skinName.textContent = sk.name;
  coinChip.textContent = 'Coins: ' + save.coins;
  const chips = document.getElementById('statChips');
  if (chips) chips.innerHTML = '<span class="chip2">Best <b>' + save.best + '</b></span><span class="chip2">Wins <b>' + save.wins + '</b></span><span class="chip2 coin">Coins <b>' + save.coins + '</b></span>';
}
function cycleSkin(dir) {                                          // the arrows only cycle through skins you own
  const n = CONFIG.skins.length; let i = save.skin;
  for (let t = 0; t < n; t++) { i = (i + dir + n) % n; if (skinOwned(i)) { save.skin = i; break; } }
  persist(); updateSkinUI();
}
document.getElementById('skinPrev').addEventListener('click', () => cycleSkin(-1));
document.getElementById('skinNext').addEventListener('click', () => cycleSkin(1));

/* SHOP: spend coins on skins and permanent upgrades. */
const shopOv = document.getElementById('shopOverlay'), shopList = document.getElementById('shopList');
let shopIsOpen = false;
function renderShop() {
  let h = '<h3>Skins</h3>';
  CONFIG.skins.forEach((sk, i) => {
    const owned = skinOwned(i), eq = owned && save.skin === i;
    h += '<div class="item"><span class="sw" style="background:' + sk.color + '"></span><span class="nm">' + sk.name + '</span>' +
      (owned ? '<button class="buy" data-act="equip" data-i="' + i + '"' + (eq ? ' disabled' : '') + '>' + (eq ? 'Equipped' : 'Equip') + '</button>'
             : '<button class="buy" data-act="skin" data-i="' + i + '"' + (save.coins < sk.price ? ' disabled' : '') + '>' + sk.price + ' coins</button>') + '</div>';
  });
  h += '<h3>Upgrades</h3>';
  CONFIG.upgrades.forEach((u) => {
    const lv = upLevel(u.id), max = u.prices.length;
    h += '<div class="item"><span class="nm">' + u.name + ' <small>Lv ' + lv + '/' + max + '</small><br><small>' + u.desc + '</small></span>' +
      (lv >= max ? '<button class="buy" disabled>MAX</button>'
                 : '<button class="buy" data-act="up" data-id="' + u.id + '"' + (save.coins < u.prices[lv] ? ' disabled' : '') + '>' + u.prices[lv] + ' coins</button>') + '</div>';
  });
  shopList.innerHTML = h;
  document.getElementById('shopCoins').textContent = 'Coins: ' + save.coins;
}
function openShop(open) { shopIsOpen = open; shopOv.classList.toggle('hidden', !open); if (open) renderShop(); else updateSkinUI(); }
shopList.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b || b.disabled) return;
  const act = b.dataset.act;
  if (act === 'equip') save.skin = +b.dataset.i;
  else if (act === 'skin') { const i = +b.dataset.i, price = CONFIG.skins[i].price; if (save.coins < price) return; save.coins -= price; save.owned.push(i); save.skin = i; sfxPower(); }
  else if (act === 'up') { const u = CONFIG.upgrades.find((x) => x.id === b.dataset.id), lv = upLevel(u.id); if (lv >= u.prices.length || save.coins < u.prices[lv]) return; save.coins -= u.prices[lv]; save.up[u.id] = lv + 1; sfxPower(); }
  persist(); renderShop();
});
document.getElementById('shopBtn').addEventListener('click', () => openShop(true));
document.getElementById('shopClose').addEventListener('click', () => openShop(false));
document.getElementById('muteBtn').addEventListener('click', toggleMute);
document.getElementById('restartBtn').addEventListener('click', () => { if (net.mode === 'solo') startGame(); else netLeave(); });
el.btn.addEventListener('click', () => { if (net.mode === 'solo') startGame(); });
resize();
showOverlay('Crowd Rush',
  'Collect people to grow your crowd. Bigger crowds absorb smaller ones.\n' + (input.touch ? 'Drag the left side to steer, hold the right side to boost.' : 'Move your mouse or touchpad to steer. Click or SPACE to boost.'), 'Play');
// Build a background world so the menu has something behind it.
startGame(); game.state = 'menu'; el.overlay.classList.remove('hidden');
requestAnimationFrame(frame);
