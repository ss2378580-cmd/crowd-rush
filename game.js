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
  world: { size: 4444, blockSize: 220, road: 184, buildingChance: 0.35, buildingInset: 12 }, // buildingChance = share of blocks that are solid 3D buildings. size must be a whole multiple of blockSize + road
  // Map power-ups (grab them with your leader; bots grab them too)
  powerups: { count: 13, respawnSec: 10, radius: 24, duration: { magnet: 9, speed: 6, shield: 6 } },
  // Coins: earned every round (a lot more when you WIN), spent in the shop on skins and permanent upgrades.
  economy: { winCoins: 100, loseDivisor: 20 },   // win = winCoins + peak/5; loss = peak/loseDivisor
  skins: [
    { name: 'Azure', kind: 'citizen', color: '#2f9bff', price: 0 }, { name: 'Crimson', kind: 'ninja', color: '#ff4d4d', price: 150 }, { name: 'Lime', kind: 'zombie', color: '#7bd83a', price: 300 },
    { name: 'Violet', kind: 'robot', color: '#a855f7', price: 500 }, { name: 'Rose', kind: 'cowboy', color: '#ff6fb5', price: 800 }, { name: 'Gold', kind: 'viking', color: '#ffcf33', price: 1000 },
    { name: 'Teal', kind: 'astro', color: '#2ec4b6', price: 650 },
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
  units: { radius: 8, leaderRadius: 13, maxUnits: 3200, collectExtra: 3, fightExtra: 5, netExtra: 10 }, // netExtra: extra reach for online players, whose screen is a moment behind the host // fightExtra = extra reach when crowds touch (bigger = easier to catch someone)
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
    speedMult: 0.82,      // bots' leader speed vs the player's
    thinkInterval: 0.65,  // sec between AI decisions
    sight: 360,           // px they can see crowds
    fleeRatio: 1.15,      // flee crowds bigger than own * this
    chaseRatio: 1.3,      // consider chasing crowds smaller than own / this
    aggressionMin: 0.3, aggressionMax: 0.9, // per-bot chance to chase prey
    difficultyPerUnit: 0.004, // difficulty bonus per player unit...
    difficultyMax: 0.3,      // ...capped (scales bot speed, sight, aggression)
  },
  combat: {
    // Eating: while crowds touch, people flow from the smaller to the bigger one at drainBase + drainPerSqrt * sqrt(size when the contact began)
    // per second (10 people: about 0.6 s, 100: about 2.3 s, 1000: about 8 s). Break contact to escape.
    drainBase: 5, drainPerSqrt: 4, contactMemory: 0.35,
    absorbBoost: 20, absorbTurbo: 0, streakWindow: 9, // rewards for swallowing a whole crowd (no sudden speed burst)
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
  camera: { tilt: 0.6, horizon: 0.2, playerRow: 0.7, kFogStart: 0.6, kFogEnd: 0.28, portrait: { horizon: 0.09, playerRow: 0.74, kFogStart: 0.4, kFogEnd: 0.17 }, // tilt: 0 = flat top-down, higher = steeper foreshortening; fog hides the far map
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
              crowd: null, idx: 0, ox: 0, oy: 0, isLeader: false, shade: 0, face: 1, view: 1, popT: -9, w: 1 };
  units.push(u);
  freeUnits.push(u);
}
function allocUnit(x, y) {
  const u = freeUnits.pop();
  if (!u) return null;
  u.active = true; u.x = x; u.y = y; u.vx = 0; u.vy = 0; u.crowd = null; u.isLeader = false;
  u.r = CONFIG.units.radius; u.ox = rnd(-1, 1); u.oy = rnd(-1, 1); u.shade = (Math.random() * CIV_VARIANTS) | 0; u.view = 1; u.face = Math.random() < 0.5 ? 1 : -1; u.popT = -9; u.w = 1; // w = how many people this figure stands for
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
/* GPU GROUND: the street map is drawn by one WebGL shader (exact perspective, trilinear + anisotropic filtering) on a canvas BEHIND the game canvas.
   That removes the stair-steps and shimmer the old strip-by-strip drawing had, and is much cheaper. If WebGL2 is missing the old strips are used. */
const GL = (function () {
  try {
    const c = document.createElement('canvas'); c.id = 'groundGl';
    c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:block;pointer-events:none';
    const gl = c.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    if (!gl) return null;
    const sh = (type, src) => { const o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, '#version 300 es\nin vec2 p;void main(){gl_Position=vec4(p,0.0,1.0);}'));
    const FRAG = [
      '#version 300 es',
      'precision highp float;',
      'uniform sampler2D uBase; uniform sampler2D uDet;',
      'uniform vec2 uRes; uniform float uDpr, uYh, uSpan, uShx, uShy, uDp, uCamX, uCamY, uZoom, uWc, uKE, uMG, uGS, uSide, uDetOn, uDetSize, uDetScale, uWorld;',
      'uniform vec3 uSea;',
      'uniform vec2 uDetOrg;',
      'out vec4 o;',
      'void main(){',
      '  vec2 f = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uDpr;',
      '  float k0 = (f.y - uShy - uYh) / uSpan, k = max(k0, uKE);',
      '  float wy = uCamY + uDp - uDp / k;',
      '  float wx = uCamX + (f.x - uWc * 0.5 - uShx) / (uZoom * k);',
      '  vec2 w = vec2(wx, wy);',
      '  vec3 col = texture(uBase, (w + uMG) * uGS / uSide).rgb;',
      '  vec2 ov = max(max(-w, w - vec2(uWorld)), vec2(0.0));',
      '  col = mix(col, uSea, smoothstep(150.0, 450.0, max(ov.x, ov.y)) * (1.0 - smoothstep(0.25, 0.55, k)));   // far open sea: one calm colour, so the edge of the map texture never shows',
      '  vec2 d = w - uDetOrg;',
      '  vec4 t = texture(uDet, w / uDetSize);',
      '  if (uDetOn > 0.5) {',
      '    float edge = min(min(d.x, uDetSize - d.x), min(d.y, uDetSize - d.y));',
      '    float a = clamp(edge / 60.0, 0.0, 1.0) * t.a * smoothstep(0.5, 0.75, k);',
      '    col = mix(col, t.rgb, a);',
      '  }',
      '  o = k0 < uKE ? vec4(0.0) : vec4(col, 1.0);',
      '}'
    ].join('\n');
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.bindAttribLocation(prog, 0, 'p'); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const U = {};
    ['uBase', 'uDet', 'uRes', 'uDpr', 'uYh', 'uSpan', 'uShx', 'uShy', 'uDp', 'uCamX', 'uCamY', 'uZoom', 'uWc', 'uKE', 'uMG', 'uGS', 'uSide', 'uDetOn', 'uDetSize', 'uDetScale', 'uDetOrg', 'uWorld', 'uSea'].forEach((n) => { U[n] = gl.getUniformLocation(prog, n); });
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    const mkTex = (unit) => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); return t; };
    const api = { cv: c, ready: false, lost: false, detOk: false };
    // a 1x1 placeholder keeps the detail sampler valid until the first detail window is uploaded
    const ph = mkTex(1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.uniform1i(U.uDet, 1);
    let baseTex = null;
    api.setBase = (src) => {
      if (src.width > gl.getParameter(gl.MAX_TEXTURE_SIZE)) throw new Error('map texture too large for this GPU');
      if (!baseTex) baseTex = mkTex(0); else { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, baseTex); }   // reused when the map changes
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(16, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      gl.uniform1i(U.uBase, 0); api.ready = true;
    };
    api.detInit = (T) => {                                    // wrap-around close-up texture, filled strip by strip
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, ph);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, T, T, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    };
    api.detPut = (x, y, src) => { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, ph); gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, gl.RGBA, gl.UNSIGNED_BYTE, src); };
    api.draw = (W, H, d) => {
      if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
      gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(U.uRes, W, H); gl.uniform1f(U.uDpr, d.dpr); gl.uniform1f(U.uYh, d.yh); gl.uniform1f(U.uSpan, d.span); gl.uniform1f(U.uShx, d.shx); gl.uniform1f(U.uShy, d.shy);
      gl.uniform1f(U.uDp, d.Dp); gl.uniform1f(U.uCamX, d.cx); gl.uniform1f(U.uCamY, d.cy); gl.uniform1f(U.uZoom, d.zoom); gl.uniform1f(U.uWc, d.Wc); gl.uniform1f(U.uKE, d.kE);
      gl.uniform1f(U.uWorld, WORLD); gl.uniform3f(U.uSea, d.sea[0] / 255, d.sea[1] / 255, d.sea[2] / 255); gl.uniform1f(U.uMG, d.MG); gl.uniform1f(U.uGS, d.GS); gl.uniform1f(U.uSide, d.side);
      gl.uniform1f(U.uDetOn, api.detOk ? 1 : 0); gl.uniform1f(U.uDetSize, d.detSize); gl.uniform1f(U.uDetScale, d.detScale); gl.uniform2f(U.uDetOrg, d.detX, d.detY);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    c.addEventListener('webglcontextlost', (e) => { e.preventDefault(); api.lost = true; c.style.display = 'none'; });
    canvas.parentNode.insertBefore(c, canvas);
    return api;
  } catch (e) { if (window.console) console.warn('WebGL ground unavailable, using the 2D fallback:', e && e.message); return null; }
})();
const ctx = canvas.getContext('2d', { alpha: !!GL });   // an opaque canvas is cheaper, but with the GPU ground it must be see-through below the horizon
let W = 0, H = 0, DPR = 1;
/* Render quality ladder. The governor in tick() steps down when frames get slow and back up when there is headroom.
   Effects go first and resolution last; it never drops below 1.25x, because a lower picture looks blurry. Phones are capped at PHONE_DPR. */
const QUALITY = [{ dpr: 2, rows: 1, spark: 1 }, { dpr: 2, rows: 1.3, spark: 0.4 }, { dpr: 1.6, rows: 1.6, spark: 0.2 }, { dpr: 1.4, rows: 2, spark: 0.1 }, { dpr: 1.25, rows: 2.6, spark: 0 }];
const PHONE_DPR = 1.5;
let govProbe = null, govLockUntil = 0;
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
const KB = (k) => (input.touch ? '' : ' (' + k + ')');          // keyboard hint, hidden on phones
function toggleMute() {
  muted = !muted; initAudio();
  document.getElementById('muteBtn').textContent = 'Sound: ' + (muted ? 'off' : 'on') + KB('M');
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
const cam = { kS: 0.6, kE: 0.28, px: -9999, py: 0, x: WORLD / 2, y: WORLD / 2, zoom: 1, shx: 0, shy: 0, Wc: 1280, Hc: 720, yh: 144, yf: 504, Dp: 600, dyN: 1500, dyS: 400 };
let save = { best: 0, wins: 0, skin: 0, coins: 0, name: '', map: 'night', level: 'normal', owned: null, up: { head: 0, magnet: 0, boost: 0 } };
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
/* MAPS: same size and road grid, different look and layout. 'night' is the original city. */
const MAPS = [
  { id: 'night', name: 'Night City', buildingChance: CONFIG.world.buildingChance, variants: null,
    sky: ['#070c22', '#1b3260'], horizon: '#5b7db8', fog: '#2a4470', stars: true, orb: ['#eef4ff', 'rgba(200,220,255,0.5)'], cloud: 'rgba(190,210,245,0.13)',
    skyline: ['#050a18', 0.6], skyLights: 'rgba(255,230,160,0.45)', asphalt: '#272d3a', water: ['#35bfc9', '#10345c'], lamps: true, tint: null, roofMix: null, tree: ['#1f5c36', '#86e29d', '#3f9e5c', '#23653f'], snow: false },
  { id: 'day', name: 'Sunny Park', buildingChance: 0.14, variants: [0, 0, 0, 1, 2, 2, 3],
    sky: ['#2f7fd8', '#6fb6ee'], horizon: '#d9f1ff', fog: '#9fcdec', stars: false, orb: ['#fff4b0', 'rgba(255,240,170,0.75)'], cloud: 'rgba(255,255,255,0.75)',
    skyline: ['#3d6f9c', 0.55], skyLights: null, asphalt: '#4b5362', water: ['#52e0d4', '#2680bd'], lamps: false, tint: 'rgba(255,248,214,0.12)', roofMix: null, tree: ['#2c7a34', '#b4f07a', '#58b848', '#2f8038'], snow: false },
  { id: 'snow', name: 'Snow Town', buildingChance: 0.3, variants: null,
    sky: ['#41506e', '#8393b2'], horizon: '#dfe8f6', fog: '#a9b8d3', stars: false, orb: ['#ffffff', 'rgba(255,255,255,0.35)'], cloud: 'rgba(235,242,255,0.5)',
    skyline: ['#38455f', 0.5], skyLights: 'rgba(255,225,150,0.55)', asphalt: '#59637a', water: ['#a5d8e6', '#3a6488'], lamps: true, tint: 'rgba(238,245,255,0.66)', roofMix: ['#ffffff', 0.72], tree: ['#6f8fa0', '#ffffff', '#cfe4ee', '#7fa3b6'], snow: true },
  { id: 'desert', name: 'Desert Downtown', buildingChance: 0.52, variants: [1, 3, 3, 1, 2, 0],
    sky: ['#2c1a4d', '#a8426a'], horizon: '#ffb673', fog: '#a9606a', stars: true, orb: ['#ffd27a', 'rgba(255,170,90,0.65)'], cloud: 'rgba(255,190,150,0.3)',
    skyline: ['#2a1130', 0.62], skyLights: 'rgba(255,214,130,0.5)', asphalt: '#46393a', water: ['#46b9ae', '#27486b'], lamps: true, tint: 'rgba(222,150,70,0.42)', roofMix: ['#e8a35c', 0.28], tree: ['#4d5a22', '#d6d874', '#93a03c', '#5f6c28'], snow: false },
];
/* DIFFICULTY: only changes the bots (and the coins you earn). 'Normal' is the original tuning. */
const LEVELS = [
  { id: 'easy', name: 'Easy', bots: -2, speed: 0.9, aggr: 0.55, sight: 0.85, grace: 2, think: 1.35, start: [1, 2], coins: 0.75 },
  { id: 'normal', name: 'Normal', bots: 0, speed: 1, aggr: 1, sight: 1, grace: 1, think: 1, start: null, coins: 1 },
  { id: 'hard', name: 'Hard', bots: 2, speed: 1.12, aggr: 1.4, sight: 1.25, grace: 0.5, think: 0.7, start: [4, 9], coins: 1.5 },
];
let curMap = MAPS[0], curLevel = LEVELS[1];
const mapById = (id) => MAPS.find((m) => m.id === id) || MAPS[0];
const levelById = (id) => LEVELS.find((l) => l.id === id) || LEVELS[1];

/* Solid buildings: some city blocks are 3D towers nobody can walk through. */
const BSTEP = CONFIG.world.blockSize + CONFIG.world.road, BN = Math.floor(WORLD / BSTEP);
function blockHash(gx, gy) { let h = (Math.imul(gx + 11, 374761393) + Math.imul(gy + 7, 668265263)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return (h ^ (h >>> 16)) >>> 0; }
/* Returns the building style 0-3 for a block, or -1 for a walkable block (the centre block, where you spawn, is always open). */
function buildingAt(gx, gy) {
  if (gx < 0 || gy < 0 || gx >= BN || gy >= BN || (gx === BN >> 1 && gy === BN >> 1)) return -1;
  const h = blockHash(gx, gy);
  return (h % 100) < curMap.buildingChance * 100 ? (h >>> 8) % 4 : -1;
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
function skinKind() { const sk = CONFIG.skins[save.skin]; return sk && skinOwned(save.skin) ? sk.kind : CONFIG.skins[0].kind; }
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
    id: (opts && opts.id) || 'c' + (++crowdSeq), kind: (opts && KINDS.includes(opts.kind) ? opts.kind : KINDS[(Math.random() * KINDS.length) | 0]), team: (opts && opts.team) || 0, remote: !!(opts && opts.remote), inAngle: 0, inBoost: false, respawnAt: 0, net: null,
    name, color, isPlayer, alive: true, leader: L, units: [], angle: rnd(0, TAU), targetAngle: 0,
    boost: CONFIG.boost.max, boostLock: false, boosting: false, speed: 0, kills: 0,
    count: 1, fx: {}, trail: new Float32Array(CONFIG.flock.trailLen * 2), trailHead: 0,
    ai: { timer: Math.random(), tx: x, ty: y, boost: false, chaseUntil: 0, chase: null, aggression: rnd(CONFIG.bots.aggressionMin, CONFIG.bots.aggressionMax) * curLevel.aggr },
  };
  c.targetAngle = c.angle; c.inAngle = c.angle; L.crowd = c;
  // pre-fill the breadcrumb trail behind the leader so followers spawn in a line
  const bx = Math.cos(c.angle), by = Math.sin(c.angle);
  for (let i = 0; i < CONFIG.flock.trailLen; i++) {
    c.trail[i * 2] = clamp(x - bx * i * CONFIG.flock.trailStep, 10, WORLD - 10);
    c.trail[i * 2 + 1] = clamp(y - by * i * CONFIG.flock.trailStep, 10, WORLD - 10);
  }
  for (let i = 0; i < followers; i++) addFollower(c, x - bx * (14 + i * 9), y - by * (14 + i * 9));
  crowdSprite(c, true, 0); crowdSprite(c, false, 0); crowdSprite(c, false, 1);   // create the looks up front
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
  const diffMul = c.isPlayer || c.remote ? 1 : CONFIG.bots.speedMult * curLevel.speed * (1 + difficulty() * 0.25);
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
  const sight = B.sight * curLevel.sight * (1 + diff);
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
    } else if (sz > os * B.chaseRatio && game.time > B.graceSeconds * curLevel.grace) preys.push({ o, d, os });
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
  if (c.ai.timer <= 0) { c.ai.timer = CONFIG.bots.thinkInterval * curLevel.think * rnd(0.8, 1.3); botThink(c); }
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
  // FUN: every crowd you swallow refills boost, gives a short turbo, and chains into streak call-outs
  winner.boost = Math.min(CONFIG.boost.max, winner.boost + CONFIG.combat.absorbBoost); winner.boostLock = false;
  winner.fx.speed = Math.max(winner.fx.speed || 0, game.time + CONFIG.combat.absorbTurbo);
  if (game.time - (winner.streakAt || -99) < CONFIG.combat.streakWindow) winner.streak = (winner.streak || 1) + 1; else winner.streak = 1;
  winner.streakAt = game.time;
  if (winner.isPlayer) {
    const names = ['', 'ABSORBED!', 'DOUBLE ABSORB!', 'TRIPLE ABSORB!', 'RAMPAGE!', 'UNSTOPPABLE!'];
    feed(names[Math.min(winner.streak, 5)] + ' +' + size, winner.color, true);
  }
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
    // The bigger crowd drains the smaller one while they touch (see drainPass). Run away to stop it.
    const winner = sa > sb ? ca : cb, loser = sa > sb ? cb : ca, lu = a.crowd === loser ? a : b;
    startDrain(winner, loser, lu.x, lu.y);
    return;
  }
  // equal sizes: fight one-on-one
  if (a.isLeader && b.isLeader) leaderDuel(ca, cb);
  else if (a.isLeader) leaderHit(ca, b);
  else if (b.isLeader) leaderHit(cb, a);
  else { killUnit(a); killUnit(b); }
}

/* EATING, one person at a time, at a steady rate while the crowds are touching. A big crowd's grouped figures
   (one figure = 5 or 25 people) give up one person at a time too, so big and small crowds lose people at the same pace. */
function startDrain(winner, loser, x, y) {
  if (fxOn(loser, 'shield')) {                                // shielded: nothing happens, but say so instead of silently failing
    if ((winner.isPlayer || loser.isPlayer) && game.time - (loser.shNote || -9) > 1.5) {
      loser.shNote = game.time; popRing(x, y, '#4cc9ff');
      feed(winner.isPlayer ? loser.name + ' has a shield!' : 'Your shield saved you!', '#4cc9ff', true);
    }
    return;
  }
  if (loser.drainBy !== winner || game.time - (loser.drainAt || -9) > CONFIG.combat.contactMemory) { loser.drainStart = crowdSize(loser); loser.drainAcc = 0; }
  loser.drainBy = winner; loser.drainAt = game.time; loser.drainX = x; loser.drainY = y;
}
const crowdRadius = (c) => Math.min(260, 20 + 6 * Math.sqrt(crowdSize(c)));   // rough size of a crowd's blob on the ground
function drainPass(dt) {
  const C = CONFIG.combat;
  // two crowds standing on top of each other always start eating, even if no two figures happen to be touching
  for (let i = 0; i < crowds.length; i++) {
    const a = crowds[i]; if (!a.alive) continue;
    for (let j = i + 1; j < crowds.length; j++) {
      const b = crowds[j]; if (!b.alive || allied(a, b) || crowdSize(a) === crowdSize(b)) continue;
      const d = Math.hypot(a.leader.x - b.leader.x, a.leader.y - b.leader.y);
      if (d < 0.5 * (crowdRadius(a) + crowdRadius(b))) { const w = crowdSize(a) > crowdSize(b) ? a : b, l = w === a ? b : a; if (!l.drainBy || l.drainBy === w) startDrain(w, l, w.leader.x, w.leader.y); }
    }
  }
  for (let i = 0; i < crowds.length; i++) {
    const c = crowds[i]; if (!c.alive || !c.drainBy) continue;
    const w = c.drainBy; if (!w.alive || allied(w, c) || crowdSize(w) <= crowdSize(c) || fxOn(c, 'shield')) { c.drainBy = null; continue; }
    // once they have touched, eating goes on while the two crowds overlap (not only while two figures happen to touch),
    // and stops when the smaller one gets away
    const d = Math.hypot(w.leader.x - c.leader.x, w.leader.y - c.leader.y), near = d < 0.8 * (crowdRadius(w) + crowdRadius(c));
    if (near) { c.drainAt = game.time; c.drainX = w.leader.x; c.drainY = w.leader.y; }
    else if (game.time - c.drainAt > C.contactMemory) { c.drainBy = null; continue; }
    c.drainAcc += (C.drainBase + C.drainPerSqrt * Math.sqrt(c.drainStart || 1)) * dt;
    for (let n = 0; c.drainAcc >= 1 && c.alive && n < 60; n++) { c.drainAcc -= 1; takeOne(w, c); }
  }
}
function takeOne(winner, loser) {
  if (!loser.units.length) { absorbCrowd(winner, loser); return; }    // only the leader is left: it joins the winner
  let best = null, bd = Infinity;
  for (let i = 0; i < loser.units.length; i++) { const u = loser.units[i], d = (u.x - loser.drainX) ** 2 + (u.y - loser.drainY) ** 2; if (d < bd) { bd = d; best = u; } }
  if (best.w === 1) { grabUnit(winner, loser, best); return; }
  best.w -= 1; best.r = CONFIG.units.radius * weightScale(best.w); loser.count -= 1;   // a grouped figure hands over one person
  const u = allocUnit(best.x, best.y);
  if (u) { u.crowd = winner; u.idx = winner.units.length; winner.units.push(u); winner.count += 1; u.popT = game.time; if (winner.units.length > CONFIG.crowd.maxVisual + 15) compactCrowd(winner); }
  else { const t = winner.units[winner.units.length - 1]; if (t) { t.w += 1; t.r = CONFIG.units.radius * weightScale(t.w); winner.count += 1; } else { best.w += 1; best.r = CONFIG.units.radius * weightScale(best.w); loser.count += 1; return; } }
  popRing(best.x, best.y, winner.color);
  if (winner.isPlayer) { sfxCollect(); bounceCount(); haptic(8); } else if (loser.isPlayer) haptic(12);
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
            if (game.time - a.popT < 0.6 || game.time - b.popT < 0.6) continue;   // someone who just switched sides is still walking over: no new fights yet
            const lim = rr + E.fightExtra + (a.crowd.remote || b.crowd.remote ? E.netExtra : 0);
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
/* =====================================================================
   CHARACTERS - seven different "species" of person, each drawn from 4 viewpoints (back, front, left, right) with a
   6-frame walk cycle. Frames are painted on demand into small canvases and then just stamped with drawImage.
   Look: glossy hyper-casual figures - sphere heads with a specular highlight, soft rim shading, dark outlines,
   a coloured ring on the ground that shows which crowd a person belongs to.
   ===================================================================== */
const SS = input.touch ? 1.5 : 2;    // sprite supersampling (lower on phones to save memory)
const UNIT_SCALE = 1.25;
const WALK_FRAMES = 6;
const KINDS = ['citizen', 'ninja', 'robot', 'zombie', 'cowboy', 'astro', 'viking'];
const KIND_LABEL = { citizen: 'Citizen', ninja: 'Ninja', robot: 'Robot', zombie: 'Zombie', cowboy: 'Cowboy', astro: 'Astronaut', viking: 'Viking' };
const SKIN_TONES = ['#f6d3ae', '#ebbb8e', '#cf9a6b', '#a9724a', '#74492b'];
const HAIR_COLS = ['#2a1b10', '#5b3b20', '#b07a35', '#e0bc62', '#1d1f27', '#8e3a2c'];
const CIV_CLOTHES = ['#8f99ab', '#a69e8c', '#7f8d88', '#9c91a2', '#8b95a3', '#b3ab97', '#7e8c9e', '#a3928a'];  // muted, so neutrals never look like a team
const CIV_PANTS = ['#4b5566', '#5a5148', '#3e4a52', '#524a5e'];
const OUT = 'rgba(12,16,30,0.78)';
const spriteCache = new Map();

/* ---- colour helpers (accept #rrggbb, hsl(...) and rgb(...)) ---- */
const _rgbCache = new Map();
function toRGB(c) {
  let v = _rgbCache.get(c); if (v) return v;
  if (c[0] === '#') { const n = parseInt(c.slice(1), 16); v = [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  else if (c[0] === 'r') { const m = c.match(/[\d.]+/g); v = [+m[0], +m[1], +m[2]]; }
  else {
    const m = c.match(/[\d.]+/g), h = +m[0] / 360, s = +m[1] / 100, l = +m[2] / 100, q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const f = (t) => { if (t < 0) t += 1; if (t > 1) t -= 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
    v = [Math.round(f(h + 1 / 3) * 255), Math.round(f(h) * 255), Math.round(f(h - 1 / 3) * 255)];
  }
  _rgbCache.set(c, v); return v;
}
function mixC(a, b, t) {
  const x = toRGB(a), y = toRGB(b);
  return 'rgb(' + Math.round(x[0] + (y[0] - x[0]) * t) + ',' + Math.round(x[1] + (y[1] - x[1]) * t) + ',' + Math.round(x[2] + (y[2] - x[2]) * t) + ')';
}
const darker = (c, t) => mixC(c, '#0a0e1c', t), lighter = (c, t) => mixC(c, '#ffffff', t);

/* ---- drawing primitives ---- */
function limb(g, x0, y0, x1, y1, w, fill) {            // a rounded tube with outline and a soft highlight
  g.lineCap = 'round';
  g.strokeStyle = OUT; g.lineWidth = w + 1.7; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
  g.strokeStyle = fill; g.lineWidth = w; g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.22)'; g.lineWidth = w * 0.28; g.beginPath(); g.moveTo(x0 - w * 0.2, y0); g.lineTo(x1 - w * 0.2, y1); g.stroke();
}
function sphere(g, x, y, r, base, hl) {                // glossy ball: base colour, specular highlight, dark rim
  g.fillStyle = base; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
  const gr = g.createRadialGradient(x - r * 0.38, y - r * 0.45, r * 0.08, x, y, r * 1.08);
  gr.addColorStop(0, 'rgba(255,255,255,' + (hl === undefined ? 0.75 : hl) + ')'); gr.addColorStop(0.42, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.4)');
  g.fillStyle = gr; g.fill(); g.strokeStyle = OUT; g.lineWidth = 1.2; g.stroke();
}
function slab(g, x, y, w, h, rad, base) {              // rounded body part lit from the top-left
  g.beginPath(); g.roundRect(x, y, w, h, rad); g.fillStyle = base; g.fill();
  let gr = g.createLinearGradient(x, 0, x + w, 0); gr.addColorStop(0, 'rgba(255,255,255,0.38)'); gr.addColorStop(0.5, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.4)');
  g.fillStyle = gr; g.fill();
  gr = g.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, 'rgba(255,255,255,0.14)'); gr.addColorStop(0.65, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.3)');
  g.fillStyle = gr; g.fill(); g.strokeStyle = OUT; g.lineWidth = 1.2; g.stroke();
}
function eye(g, x, y, rx, ry, pupil) {
  g.fillStyle = '#fff'; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, TAU); g.fill(); g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 0.6; g.stroke();
  g.fillStyle = pupil || '#151a28'; g.beginPath(); g.ellipse(x + rx * 0.1, y + ry * 0.1, rx * 0.55, ry * 0.7, 0, 0, TAU); g.fill();
  g.fillStyle = '#fff'; g.beginPath(); g.arc(x - rx * 0.12, y - ry * 0.28, rx * 0.2, 0, TAU); g.fill();
}

/* ---- the figure itself ---- */
function drawCharacter(g, sp, view, ph) {
  const kind = sp.kind, S = Math.sin(ph), moving = sp.moving !== false, v = view === 'L' ? 'R' : view, side = v === 'R';
  const main = sp.color, dark = darker(main, 0.42), light = lighter(main, 0.4);
  const skin = kind === 'zombie' ? '#9ccf72' : sp.skin, hair = sp.hair;
  const pants = kind === 'robot' ? '#aeb8ca' : kind === 'astro' ? '#eef2fa' : kind === 'ninja' ? darker(main, 0.35) : kind === 'civ' ? sp.pants : kind === 'viking' ? '#6a4a2e' : kind === 'cowboy' ? '#3e5f93' : darker(main, 0.55);
  const shoe = kind === 'robot' ? darker(main, 0.2) : kind === 'ninja' ? '#14182a' : kind === 'astro' ? darker(main, 0.1) : '#251d1a';
  g.save(); if (view === 'L') g.scale(-1, 1);
  // ground: crowd ring + contact shadow
  if (sp.ring) { g.fillStyle = main; g.globalAlpha = 0.28; g.beginPath(); g.ellipse(0, 1.4, 10.5, 4.2, 0, 0, TAU); g.fill(); g.globalAlpha = 0.95; g.strokeStyle = main; g.lineWidth = 2.1; g.stroke(); g.globalAlpha = 1; }
  g.fillStyle = 'rgba(0,0,0,0.32)'; g.beginPath(); g.ellipse(0, 1.2, 7.6, 2.9, 0, 0, TAU); g.fill();
  const bob = moving ? -Math.abs(S) * 1.15 : 0;

  // --- legs ---
  const leg = (hx, hy, fx, fy, col) => { limb(g, hx, hy, fx, fy, 4.6, col); g.fillStyle = shoe; g.beginPath(); g.ellipse(fx + (side ? 1.3 : 0), fy + 0.6, side ? 3.4 : 3.1, 2.1, 0, 0, TAU); g.fill(); g.strokeStyle = OUT; g.lineWidth = 1; g.stroke(); };
  if (side) {
    const a = 0.8 * S, L = 7.1, hy = -7.4;
    leg(0, hy, Math.sin(-a) * L, hy + Math.cos(a) * L, darker(pants, 0.28));               // far leg
  } else {
    for (const sx of [-1, 1]) { const lift = Math.max(0, S * sx) * 2.6; leg(sx * 3, -7.6, sx * 3.5, -lift - 0.2, pants); }
  }
  g.save(); g.translate(0, bob);

  // --- backpack / cape (behind the body in back view, drawn later) ---
  const bw = side ? 8.2 : 12.6, bx = -bw / 2, ty = -16.4, th = 10.4;
  if (side) {                                          // far arm
    const a = -0.9 * S; limb(g, 0.4, -14.4, 0.4 + Math.sin(a) * 6.6, -14.4 + Math.cos(a) * 6.6, 3.6, darker(kind === 'robot' ? '#aeb8ca' : kind === 'zombie' ? skin : main, 0.3));
  }
  // --- torso ---
  const torsoCol = kind === 'robot' ? '#cdd5e3' : kind === 'astro' ? '#f1f4fb' : kind === 'ninja' ? darker(main, 0.25) : kind === 'viking' ? main : kind === 'cowboy' ? lighter(main, 0.25) : main;
  if (kind === 'astro' && v === 'B') { slab(g, -5.2, -17.4, 10.4, 10, 3, '#c9cfdc'); }                   // life-support pack
  slab(g, bx, ty, bw, th, 4.2, torsoCol);
  g.save(); g.beginPath(); g.roundRect(bx, ty, bw, th, 4.2); g.clip();
  if (kind === 'citizen' || kind === 'civ') {
    g.fillStyle = 'rgba(255,255,255,0.28)'; if (v === 'F') { g.beginPath(); g.moveTo(-2.6, ty); g.lineTo(0, ty + 3); g.lineTo(2.6, ty); g.fill(); }
    if (kind === 'citizen') { g.fillStyle = lighter(main, 0.35); g.fillRect(bx, ty + 4.6, bw, 1.8); }                   // chest stripe
  } else if (kind === 'ninja') {
    g.fillStyle = sp.accent; g.fillRect(bx, ty + 6.4, bw, 2.2);                                                           // sash
    if (v === 'F') { g.strokeStyle = 'rgba(255,255,255,0.18)'; g.lineWidth = 1; g.beginPath(); g.moveTo(-4, ty); g.lineTo(2, ty + 6); g.stroke(); }
  } else if (kind === 'robot') {
    g.fillStyle = main; g.fillRect(-3.4, ty + 2, 6.8, 4.4); g.fillStyle = '#fff6'; g.fillRect(-3.4, ty + 2, 6.8, 1.2);
    g.fillStyle = '#ff5a5f'; g.beginPath(); g.arc(-1.6, ty + 4.4, 0.8, 0, TAU); g.fill(); g.fillStyle = '#4ade80'; g.beginPath(); g.arc(1.6, ty + 4.4, 0.8, 0, TAU); g.fill();
  } else if (kind === 'zombie') {
    g.fillStyle = darker(main, 0.35); for (let i = 0; i < 4; i++) { g.beginPath(); g.moveTo(bx + i * (bw / 4), ty + th); g.lineTo(bx + i * (bw / 4) + bw / 8, ty + th - 3.2); g.lineTo(bx + (i + 1) * (bw / 4), ty + th); g.fill(); }
    g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 0.8; g.beginPath(); g.moveTo(-3, ty + 2); g.lineTo(-1, ty + 4); g.moveTo(2, ty + 1); g.lineTo(4, ty + 3); g.stroke();
  } else if (kind === 'cowboy') {
    g.fillStyle = '#7a4f2b'; g.fillRect(bx, ty, bw * 0.3, th); g.fillRect(bx + bw * 0.7, ty, bw * 0.3, th);              // leather vest
    g.fillStyle = '#4a2f18'; g.fillRect(bx, ty + 7.6, bw, 1.6); g.fillStyle = '#ffd23f'; g.fillRect(-1.5, ty + 7.4, 3, 2);   // belt + buckle
  } else if (kind === 'astro') {
    g.fillStyle = main; g.fillRect(bx, ty + 1.5, bw, 2.2); g.fillStyle = '#c9cfdc'; g.fillRect(-2.2, ty + 4.5, 4.4, 3.4);
    g.fillStyle = '#ff5a5f'; g.beginPath(); g.arc(-0.9, ty + 6.2, 0.7, 0, TAU); g.fill();
  } else if (kind === 'viking') {
    g.fillStyle = '#d9d2c4'; g.fillRect(bx, ty, bw, 3);                                                                    // fur collar
    g.fillStyle = '#5a3a1e'; g.fillRect(bx, ty + 7.2, bw, 1.8);
    g.fillStyle = lighter(main, 0.3); g.fillRect(bx, ty + 4, bw, 1.4);
  }
  g.restore();
  // zombie / robot / viking extras that sit on top of the torso
  if (kind === 'viking' && v === 'B') { g.fillStyle = '#8b5a2b'; g.beginPath(); g.arc(0, ty + 5, 4.4, 0, TAU); g.fill(); g.strokeStyle = OUT; g.lineWidth = 1; g.stroke(); g.fillStyle = '#d9d2c4'; g.beginPath(); g.arc(0, ty + 5, 1.2, 0, TAU); g.fill(); }  // shield on the back

  // --- near arm(s) ---
  const armCol = kind === 'robot' ? '#aeb8ca' : kind === 'zombie' ? skin : kind === 'astro' ? '#eef2fa' : kind === 'ninja' ? darker(main, 0.3) : kind === 'civ' ? sp.sleeve : kind === 'viking' ? skin : kind === 'cowboy' ? lighter(main, 0.2) : main;
  const hand = kind === 'ninja' ? darker(main, 0.2) : kind === 'robot' ? '#8892a6' : kind === 'astro' ? main : skin;
  if (side) {
    const a = 0.9 * S, hx = 0.4 + Math.sin(a) * 6.6, hy = -14.4 + Math.cos(a) * 6.6;
    limb(g, 0.4, -14.4, hx, hy, 3.9, armCol); g.fillStyle = hand; g.beginPath(); g.arc(hx, hy + 0.6, 2.2, 0, TAU); g.fill(); g.strokeStyle = OUT; g.lineWidth = 1; g.stroke();
    // near leg drawn in front of the torso
    g.restore(); g.save();
    const la = -0.8 * S, L = 7.1, hy2 = -7.4; leg(0, hy2, Math.sin(-la) * L, hy2 + Math.cos(la) * L, pants);
    g.translate(0, bob);
  } else {
    for (const sx of [-1, 1]) {
      const sw = S * sx * -1, hx = sx * (bw / 2 + 1.5), hy = -8.6 + sw * 2.4;
      limb(g, sx * (bw / 2 - 0.6), -14.6, hx, hy, 3.9, armCol); g.fillStyle = hand; g.beginPath(); g.arc(hx, hy + 1, 2.2, 0, TAU); g.fill(); g.strokeStyle = OUT; g.lineWidth = 1; g.stroke();
    }
  }

  // --- head ---
  const hx = side ? 1 : 0, hy = -23.2, hr = 6.9;
  const headCol = kind === 'ninja' ? darker(main, 0.2) : kind === 'robot' ? '#d7deea' : skin;
  if (kind === 'viking' && v !== 'B') { /* beard behind the face edge, drawn after the head */ }
  if (kind === 'robot') {                                                                                       // boxy head + antenna
    limb(g, hx, hy - 5, hx, hy - 9.5, 1.3, '#8892a6'); sphere(g, hx, hy - 10.2, 1.7, main, 0.7);
    slab(g, hx - 6.6, hy - 6, 13.2, 11.6, 3.6, headCol);
  } else sphere(g, hx, hy, hr, headCol, kind === 'ninja' ? 0.45 : 0.75);
  // face
  if (v === 'F') {
    if (kind === 'ninja') { g.fillStyle = '#f0d2b2'; g.beginPath(); g.roundRect(-5.2, hy - 2.2, 10.4, 3.6, 1.8); g.fill(); eye(g, -2.3, hy - 0.4, 1.5, 1.1, '#101524'); eye(g, 2.3, hy - 0.4, 1.5, 1.1, '#101524'); }
    else if (kind === 'robot') { g.fillStyle = '#101a30'; g.beginPath(); g.roundRect(-5, hy - 2.4, 10, 4.6, 2.2); g.fill(); g.fillStyle = main; g.beginPath(); g.arc(-2.2, hy - 0.1, 1.2, 0, TAU); g.arc(2.2, hy - 0.1, 1.2, 0, TAU); g.fill(); g.fillStyle = 'rgba(255,255,255,0.55)'; g.fillRect(-4.4, hy - 2, 8.8, 0.8); }
    else if (kind === 'astro') { g.fillStyle = 'rgba(40,70,130,0.55)'; g.beginPath(); g.ellipse(0, hy + 0.3, 5.4, 4.6, 0, 0, TAU); g.fill(); eye(g, -2.1, hy, 1.3, 1.6); eye(g, 2.1, hy, 1.3, 1.6); }
    else if (kind === 'zombie') { eye(g, -2.3, hy - 0.8, 1.6, 1.7, '#d62828'); eye(g, 2.3, hy - 0.4, 1.3, 1.4, '#151a28'); g.strokeStyle = '#2d4a1f'; g.lineWidth = 1; g.beginPath(); g.moveTo(-2.6, hy + 3.1); g.lineTo(-1, hy + 2.6); g.lineTo(0.5, hy + 3.2); g.lineTo(2.6, hy + 2.6); g.stroke(); g.beginPath(); g.moveTo(3.4, hy - 4.5); g.lineTo(5.2, hy - 2.4); g.stroke(); }
    else { eye(g, -2.4, hy - 0.4, 1.6, 2, '#151a28'); eye(g, 2.4, hy - 0.4, 1.6, 2, '#151a28');
      g.strokeStyle = 'rgba(40,20,10,0.7)'; g.lineWidth = 0.9; g.beginPath(); g.moveTo(-3.9, hy - 3); g.lineTo(-1.3, hy - 3.5); g.moveTo(1.3, hy - 3.5); g.lineTo(3.9, hy - 3); g.stroke();
      g.strokeStyle = '#7a2e22'; g.lineWidth = 1.1; g.beginPath(); g.arc(0, hy + 1.6, 2.2, 0.25, Math.PI - 0.25); g.stroke();
      g.fillStyle = 'rgba(255,120,120,0.28)'; g.beginPath(); g.arc(-4.4, hy + 1.6, 1.4, 0, TAU); g.arc(4.4, hy + 1.6, 1.4, 0, TAU); g.fill(); }
  } else if (side) {
    const ex = hx + 3.3;
    if (kind === 'ninja') { g.fillStyle = '#f0d2b2'; g.beginPath(); g.roundRect(hx + 0.6, hy - 2, 6.2, 3.4, 1.7); g.fill(); eye(g, ex + 0.3, hy - 0.3, 1.5, 1.1, '#101524'); }
    else if (kind === 'robot') { g.fillStyle = '#101a30'; g.beginPath(); g.roundRect(hx + 0.4, hy - 2.4, 6.2, 4.6, 2.2); g.fill(); g.fillStyle = main; g.beginPath(); g.arc(ex + 0.6, hy - 0.1, 1.2, 0, TAU); g.fill(); }
    else if (kind === 'astro') { g.fillStyle = 'rgba(40,70,130,0.55)'; g.beginPath(); g.ellipse(hx + 2.4, hy + 0.2, 3.9, 4.4, 0, 0, TAU); g.fill(); eye(g, ex, hy, 1.2, 1.6); }
    else { eye(g, ex, hy - 0.4, 1.5, 2, kind === 'zombie' ? '#d62828' : '#151a28'); g.fillStyle = darker(headCol, 0.12); g.beginPath(); g.arc(hx + hr - 0.3, hy + 1.3, 1.4, 0, TAU); g.fill();       // nose
      g.strokeStyle = '#7a2e22'; g.lineWidth = 1; g.beginPath(); g.moveTo(ex - 0.5, hy + 3.2); g.lineTo(ex + 1.6, hy + 2.8); g.stroke(); }
    g.fillStyle = darker(headCol, 0.1); g.beginPath(); g.ellipse(hx - 2.4, hy + 0.4, 1.5, 2, 0, 0, TAU); g.fill();                                                    // ear
  }
  // hair, hats and helmets (they differ most between the species)
  if (kind === 'citizen' || kind === 'civ') {
    const st = sp.hairStyle;
    g.fillStyle = hair;
    if (v === 'B') { g.beginPath(); g.arc(0, hy - 0.8, hr + 0.4, Math.PI * 0.95, Math.PI * 2.05); g.lineTo(hr + 0.4, hy + (st === 1 ? 9 : 3)); g.lineTo(-hr - 0.4, hy + (st === 1 ? 9 : 3)); g.closePath(); g.fill(); }
    else { g.beginPath(); g.arc(hx, hy - 0.6, hr + 0.4, Math.PI * 1.02, Math.PI * 1.98); if (v === 'F') { g.lineTo(hr * 0.85, hy - 2.6); g.quadraticCurveTo(0, hy - 5.4, -hr * 0.85, hy - 2.6); } else { g.lineTo(hx + hr * 0.5, hy - 3); g.lineTo(hx - hr - 0.4, hy + (st === 1 ? 7 : 1)); } g.closePath(); g.fill(); if (st === 1) { g.fillRect(hx - hr - 0.4, hy - 1, 2.6, 9); if (v === 'F') g.fillRect(hx + hr - 2.2, hy - 1, 2.6, 9); } }
    if (st === 2) { g.beginPath(); g.arc(hx, hy - hr - 1.8, 2.8, 0, TAU); g.fill(); }                                                                                 // bun
    g.strokeStyle = OUT; g.lineWidth = 0.9; g.beginPath(); g.arc(hx, hy - 0.6, hr + 0.4, Math.PI * 1.02, Math.PI * 1.98); g.stroke();
    if (kind === 'citizen' && sp.cap) { g.fillStyle = main; g.beginPath(); g.arc(hx, hy - 1, hr + 0.8, Math.PI, TAU); g.fill(); g.fillRect(hx - hr - 0.8, hy - 1.4, (hr + 0.8) * 2, 1.6); if (v !== 'B') g.fillRect(hx - 1, hy - 1.6, hr + 3, 1.6); g.strokeStyle = OUT; g.lineWidth = 0.9; g.stroke(); }
  } else if (kind === 'ninja') {
    g.fillStyle = darker(main, 0.2); g.beginPath(); g.arc(hx, hy - 0.5, hr + 0.4, Math.PI * 1.0, Math.PI * 2.0); g.lineTo(hx + hr + 0.4, hy - 2.4); g.lineTo(hx - hr - 0.4, hy - 2.4); g.closePath(); g.fill();
    g.fillStyle = sp.accent; g.fillRect(hx - hr - 0.5, hy - 4.8, (hr + 0.5) * 2, 2.6);                                                                                   // headband
    if (v === 'B' || side) { g.beginPath(); g.moveTo(hx - (side ? hr : 0), hy - 3.5); g.lineTo(hx - (side ? hr : 0) - 6.5, hy - 1); g.lineTo(hx - (side ? hr : 0) - 5, hy - 4.5); g.lineTo(hx - (side ? hr : 0) - 7.5, hy - 6.5); g.lineTo(hx - (side ? hr : 0), hy - 4.3); g.closePath(); g.fill(); g.strokeStyle = OUT; g.lineWidth = 0.8; g.stroke(); }
    if (v === 'B') { g.fillStyle = darker(main, 0.2); g.beginPath(); g.arc(0, hy - 0.5, hr + 0.4, 0, Math.PI); g.fill(); }
  } else if (kind === 'robot') {
    g.fillStyle = main; g.fillRect(hx - 6.6, hy - 6, 13.2, 1.8);
  } else if (kind === 'zombie') {
    g.fillStyle = '#3d5a2b'; for (const [dx, w] of [[-4.4, 2.4], [-0.6, 3], [3, 2.2]]) { g.beginPath(); g.moveTo(hx + dx, hy - hr + 0.6); g.lineTo(hx + dx + w / 2, hy - hr - 2.6); g.lineTo(hx + dx + w, hy - hr + 0.6); g.fill(); }
    if (v === 'B') { g.beginPath(); g.arc(0, hy - 0.5, hr + 0.3, Math.PI * 1.05, Math.PI * 1.95); g.fill(); }
  } else if (kind === 'cowboy') {
    g.fillStyle = darker(main, 0.1); g.beginPath(); g.ellipse(hx, hy - 4.2, hr + 5.2, 2.4, 0, 0, TAU); g.fill(); g.strokeStyle = OUT; g.lineWidth = 1; g.stroke();           // brim
    g.beginPath(); g.roundRect(hx - 4.4, hy - 11.6, 8.8, 8, 3); g.fillStyle = main; g.fill(); g.stroke();
    g.fillStyle = '#4a2f18'; g.fillRect(hx - 4.4, hy - 6, 8.8, 1.5);
    if (v === 'F') { g.fillStyle = main; g.beginPath(); g.moveTo(-4.6, hy + 3.6); g.lineTo(4.6, hy + 3.6); g.lineTo(0, hy + 7.6); g.closePath(); g.fill(); g.strokeStyle = OUT; g.stroke(); }    // bandana
  } else if (kind === 'astro') {
    g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 2.4; g.beginPath(); g.arc(hx, hy, hr + 0.8, 0, TAU); g.stroke(); g.strokeStyle = OUT; g.lineWidth = 0.9; g.beginPath(); g.arc(hx, hy, hr + 1.9, 0, TAU); g.stroke();
    g.fillStyle = 'rgba(255,255,255,0.4)'; g.beginPath(); g.ellipse(hx - 2.4, hy - 3, 2.2, 1.1, -0.6, 0, TAU); g.fill();
    limb(g, hx + 4.8, hy - 6, hx + 6, hy - 10.5, 1.2, '#c9cfdc'); g.fillStyle = main; g.beginPath(); g.arc(hx + 6, hy - 11, 1.5, 0, TAU); g.fill();
  } else if (kind === 'viking') {
    g.fillStyle = '#a7aebd'; g.beginPath(); g.arc(hx, hy - 0.6, hr + 0.7, Math.PI * 1.0, Math.PI * 2.0); g.fill(); g.strokeStyle = OUT; g.lineWidth = 1; g.stroke();
    g.fillStyle = '#6f7686'; g.fillRect(hx - hr - 0.7, hy - 3.6, (hr + 0.7) * 2, 1.8);
    g.fillStyle = '#f1ead7'; for (const sx of [-1, 1]) { g.beginPath(); g.moveTo(hx + sx * (hr + 0.5), hy - 3.4); g.quadraticCurveTo(hx + sx * (hr + 6.5), hy - 4, hx + sx * (hr + 4.8), hy - 11.5); g.quadraticCurveTo(hx + sx * (hr + 2.8), hy - 6.6, hx + sx * (hr - 1.4), hy - 5.6); g.closePath(); g.fill(); g.strokeStyle = OUT; g.lineWidth = 0.9; g.stroke(); }
    if (v !== 'B') { g.fillStyle = sp.hair; g.beginPath(); g.moveTo(hx - 4.8, hy + 1.6); g.quadraticCurveTo(hx, hy + 11, hx + 4.8, hy + 1.6); g.quadraticCurveTo(hx, hy + 3.6, hx - 4.8, hy + 1.6); g.fill(); g.strokeStyle = OUT; g.lineWidth = 0.9; g.stroke(); }
  }
  g.restore();                                                                                                   // end of bob
  if (side) {                                                                                                    // nothing: the near leg was drawn above
  }
  // leader: golden crown + a cape in the crowd colour
  if (sp.leader) {
    g.save(); g.translate(0, bob);
    if (v === 'B') { g.fillStyle = main; g.beginPath(); g.moveTo(-6.5, -16.5); g.lineTo(6.5, -16.5); g.lineTo(8, -4); g.lineTo(-8, -4); g.closePath(); g.fill(); g.fillStyle = 'rgba(0,0,0,0.2)'; g.fill(); g.strokeStyle = OUT; g.lineWidth = 1.1; g.stroke(); }
    const cy = hy - hr - (kind === 'cowboy' ? 8.5 : kind === 'viking' ? 8 : kind === 'robot' ? 7 : 0.6);
    g.beginPath(); g.moveTo(hx - 5.6, cy); g.lineTo(hx - 6.4, cy - 6.4); g.lineTo(hx - 3, cy - 3.6); g.lineTo(hx, cy - 8); g.lineTo(hx + 3, cy - 3.6); g.lineTo(hx + 6.4, cy - 6.4); g.lineTo(hx + 5.6, cy); g.closePath();
    const gr = g.createLinearGradient(hx - 6, 0, hx + 6, 0); gr.addColorStop(0, '#fff3a8'); gr.addColorStop(0.5, '#ffd23f'); gr.addColorStop(1, '#c58a12');
    g.fillStyle = gr; g.fill(); g.strokeStyle = '#7a4d08'; g.lineWidth = 1.1; g.stroke();
    g.fillStyle = '#ff4d6d'; g.beginPath(); g.arc(hx, cy - 3, 1.2, 0, TAU); g.fill();
    g.restore();
  }
  g.restore();
}

/* A "sprite" = one look (kind + colour + variant) with lazily painted frames. */
const VIEW_IDX = { B: 0, F: 1, L: 2, R: 3 }, VIEW_NAMES = ['B', 'F', 'L', 'R'];
function makeSprite(spec) {
  const sc = (spec.leader ? 1.5 : 1) * UNIT_SCALE, w = Math.ceil(46 * sc), h = Math.ceil(54 * sc);
  return { spec, sc, w, h, ox: w / 2, oy: h - 9 * sc, frames: [[], [], [], []] };
}
let _sfBudget = 12;
function spriteFrame(s, vi, f) {                       // f = 0..WALK_FRAMES-1 (walking), or -1 for the standing pose
  const slot = f < 0 ? WALK_FRAMES : f;
  let cv = s.frames[vi][slot]; if (cv) return cv;
  if (_sfBudget-- <= 0) return null;                    // paint a few new frames per drawn frame, the rest next frame
  cv = document.createElement('canvas'); cv.width = Math.ceil(s.w * SS); cv.height = Math.ceil(s.h * SS);
  const g = cv.getContext('2d'); g.scale(SS, SS); g.translate(s.w / 2, s.h - 9 * s.sc); g.scale(s.sc, s.sc);
  s.spec.moving = f >= 0;
  drawCharacter(g, s.spec, VIEW_NAMES[vi], f < 0 ? 0 : (f / WALK_FRAMES) * TAU);
  return (s.frames[vi][slot] = cv);
}
/* Build the look for a crowd (variant = which of its few skin/hair combinations) or for a civilian. */
function lookSprite(kind, color, leader, variant) {
  const key = kind + '|' + color + '|' + (leader ? 'L' : 'U') + '|' + variant;
  let s = spriteCache.get(key); if (s) return s;
  const v = variant | 0, spec = { kind, color, leader, ring: kind !== 'civ', moving: true,
    skin: SKIN_TONES[(v * 2 + (kind === 'citizen' ? 1 : 0)) % SKIN_TONES.length], hair: HAIR_COLS[(v * 3 + 1) % HAIR_COLS.length], hairStyle: v % 3,
    accent: kind === 'ninja' ? '#f4f1ea' : lighter(color, 0.5), cap: kind === 'citizen' && v % 2 === 1 };
  if (kind === 'civ') { spec.pants = CIV_PANTS[v % CIV_PANTS.length]; spec.sleeve = darker(color, 0.12); spec.skin = SKIN_TONES[(v * 3) % SKIN_TONES.length]; spec.hair = HAIR_COLS[(v * 5 + 2) % HAIR_COLS.length]; spec.hairStyle = (v >> 1) % 3; }
  s = makeSprite(spec); spriteCache.set(key, s); return s;
}
const CIV_VARIANTS = 8;
const neutralSprites = Array.from({ length: CIV_VARIANTS }, (_, i) => lookSprite('civ', CIV_CLOTHES[i % CIV_CLOTHES.length], false, i));
/* Sprites of a crowd: leader + two variants of its ordinary members. */
function crowdSprite(c, leader, shade) { return leader ? (c.sprL || (c.sprL = lookSprite(c.kind, c.color, true, 0))) : ((shade & 1) ? (c.spr1 || (c.spr1 = lookSprite(c.kind, c.color, false, 1))) : (c.spr0 || (c.spr0 = lookSprite(c.kind, c.color, false, 0)))); }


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
const BUILD_H = [84, 112, 70, 98];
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
let HORIZON = MAPS[0].horizon;                            // warm-ish glow right at the horizon
let FOG = MAPS[0].fog;                                    // the haze colour the distance fades into (also the horizon colour)
const _pp = { k: 0, s: 0, x: 0, y: 0 };

/* Recomputes the projection constants. Dp scales with 1/zoom so zooming out also lets you see further. */
function updatePerspective() {
  const C = CONFIG.camera;
  cam.Wc = window.innerWidth; cam.Hc = window.innerHeight;
  const P = cam.Hc / cam.Wc > 1.25 ? C.portrait : C;           // tall phone screens: horizon near the top, less empty fog
  cam.yh = cam.Hc * P.horizon; cam.yf = cam.Hc * P.playerRow; cam.kS = P.kFogStart; cam.kE = P.kFogEnd;
  cam.Dp = (cam.yf - cam.yh) / (C.tilt * cam.zoom);
  cam.dyN = cam.Dp * (1 / cam.kE - 1) + 100;                   // how far north anything can matter
  const kB = (cam.Hc - cam.yh) / (cam.yf - cam.yh);
  cam.dyS = cam.Dp - cam.Dp / kB + 60;                         // how far south is still on screen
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
const fogAlpha = (k) => (k >= cam.kS ? 1 : k <= cam.kE ? 0 : (k - cam.kE) / (cam.kS - cam.kE));

/* THE COAST: the city is an island. Beyond the seawall there is a sand beach, shallow turquoise water that fades to deep blue,
   piers, and animated life (sparkles, foam waves, buoys, sailing boats). The still part is painted once into the ground texture. */
const MG = 600;                          // how much water is painted around the island (world units)
let groundMips = [];
let groundCv = null; const GS = input.touch ? 0.45 : 0.55;           // smaller map texture on phones (less memory, faster upload)
const mixHex = (a, b, t) => {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16), ch = (sh) => Math.round(((pa >> sh) & 255) * (1 - t) + ((pb >> sh) & 255) * t);
  return 'rgb(' + ch(16) + ',' + ch(8) + ',' + ch(0) + ')';
};
/* Paints the whole ground (rect = null) or only the part inside rect (used for the sharp detail window around the camera). g already has the world transform. */
function paintGround(g, rect) {
  const edge = !rect || rect.x0 < 150 || rect.y0 < 150 || rect.x1 > WORLD - 150 || rect.y1 > WORLD - 150;   // water, beach and wall only matter near the coast
  const vis = (x0, y0, x1, y1) => !rect || (x1 >= rect.x0 && x0 <= rect.x1 && y1 >= rect.y0 && y0 <= rect.y1);
  const rr = (d, r) => { g.beginPath(); g.roundRect(-d, -d, WORLD + 2 * d, WORLD + 2 * d, r); };
  if (edge) {
  // water: turquoise shallows near the beach, deep blue further out
  for (let d = MG + 80; d >= 0; d -= 30) { g.fillStyle = mixHex(curMap.water[0], curMap.water[1], Math.pow(Math.min(1, d / 540), 0.65)); rr(d, 90 + d * 0.4); g.fill(); }
  // beach: dark wet sand, then dry sand, with a few speckles
  g.fillStyle = '#bfa974'; rr(132, 80); g.fill();
  g.fillStyle = '#e9d6a0'; rr(118, 74); g.fill();
  g.fillStyle = 'rgba(120,95,50,0.18)'; let sd0 = 12345; const srnd = (a, b) => a + (b - a) * ((sd0 = (sd0 * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 900; i++) { const a = srnd(0, 4 * (WORLD + 200)), L = WORLD + 200, sd = Math.floor(a / L), u = a - sd * L - 100, o = srnd(40, 110);
    const x = sd === 0 ? u : sd === 1 ? WORLD + o : sd === 2 ? WORLD - u : -o, y = sd === 0 ? -o : sd === 1 ? u : sd === 2 ? WORLD + o : WORLD - u; g.fillRect(x, y, 3, 2); }
  // seawall: shadowed stone with a lighter top edge, then the island itself
  g.fillStyle = '#5d6577'; rr(40, 28); g.fill();
  g.fillStyle = '#aab2c3'; rr(34, 24); g.fill();
  g.fillStyle = '#c9d0de'; rr(28, 20); g.fill();
  }
  g.fillStyle = curMap.asphalt; g.fillRect(0, 0, WORLD, WORLD);
  const { road, blockSize } = CONFIG.world, step = blockSize + road;
  for (let gy = 0; gy < BN; gy++) for (let gx = 0; gx < BN; gx++)
    if (vis(gx * step, gy * step, gx * step + step, gy * step + step)) {
      g.drawImage(blockSprites[buildingAt(gx, gy) >= 0 ? 4 : blockVariant(gx, gy)], gx * step + road / 2, gy * step + road / 2, blockSize, blockSize);
      if (curMap.tint) { g.fillStyle = curMap.tint; g.beginPath(); g.roundRect(gx * step + road / 2, gy * step + road / 2, blockSize, blockSize, 34); g.fill(); }   // snow / sand / sunshine
    }
  // road markings: white edge lines, yellow centre dashes (broken at junctions) and zebra crossings
  const R2 = road / 2;
  for (let i = 1; i < BN; i++) for (let j = 0; j < BN; j++) {
    const c = i * step, a0 = j * step + R2, a1 = (j + 1) * step - R2;
    if (!vis(c - R2, a0, c + R2, a1) && !vis(a0, c - R2, a1, c + R2)) continue;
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
    if (vis(i * step - R2, j * step - R2, i * step + R2, j * step + R2)) { g.fillStyle = 'rgba(255,255,255,0.045)'; g.fillRect(i * step - R2, j * step - R2, road, road); }
  }
  g.fillStyle = 'rgba(255,255,255,0.6)';
  for (let i = 1; i < BN; i++) for (let j = 1; j < BN; j++) {
    const cx = i * step, cy = j * step, d = R2 + 16;
    if (!vis(cx - d - 30, cy - d - 30, cx + d + 30, cy + d + 30)) continue;
    for (let k = -nb; k <= nb; k++) {
      g.fillRect(cx + k * 13 - 4, cy - d - 14, 8, 28); g.fillRect(cx + k * 13 - 4, cy + d - 14, 8, 28);
      g.fillRect(cx - d - 14, cy + k * 13 - 4, 28, 8); g.fillRect(cx + d - 14, cy + k * 13 - 4, 28, 8);
    }
  }
  if (edge) {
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
  }
}
function buildGround() {
  const side = Math.ceil((WORLD + 2 * MG) * GS);
  const cv = document.createElement('canvas'); cv.width = cv.height = side;
  const g = cv.getContext('2d'); g.setTransform(GS, 0, 0, GS, MG * GS, MG * GS);   // world coordinates, island at 0..WORLD
  paintGround(g, null);
  groundCv = cv; groundMips = [cv];
  let prev = cv;                                                   // each level is half the size of the last, filtered
  for (let l = 1; l <= 2; l++) {
    const m = document.createElement('canvas'); m.width = Math.ceil(prev.width / 2); m.height = Math.ceil(prev.height / 2);
    const mg = m.getContext('2d'); mg.imageSmoothingEnabled = true; mg.imageSmoothingQuality = 'high'; mg.drawImage(prev, 0, 0, m.width, m.height);
    groundMips.push(m); prev = m;
  }
  if (GL) { try { GL.setBase(groundCv); } catch (e) { if (window.console) console.warn(e.message); GL.cv.remove(); GL.ready = false; } }
}
buildGround();
/* DETAIL WINDOW: the whole-map texture is low resolution (memory), which looks blocky when the camera is close. So a small, sharper copy of the ground around
   the camera is repainted whenever the camera has moved a bit, and near rows are drawn from that instead. */
const DET = { size: input.touch ? 1400 : 1500, scale: input.touch ? 1.0 : 1.3, cv: null, g: null, cx: 0, cy: 0, x0: 0, y0: 0, ok: false, T: 0 };
function updateDetail() {
  if (cam.zoom * DPR < GS * 1.3) { DET.ok = false; if (GL) GL.detOk = false; return; }
  if (GL && GL.ready && !GL.lost) { updateDetailGL(); return; }
  if (!DET.cv) { DET.cv = document.createElement('canvas'); DET.cv.width = DET.cv.height = Math.round(DET.size * DET.scale); DET.g = DET.cv.getContext('2d'); }
  if (DET.ok && Math.abs(cam.x - DET.cx) < DET.size * 0.12 && Math.abs(cam.y - DET.cy) < DET.size * 0.12) return;
  DET.cx = cam.x; DET.cy = cam.y; DET.x0 = cam.x - DET.size / 2; DET.y0 = cam.y - DET.size / 2;
  const g = DET.g; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, DET.cv.width, DET.cv.height);
  g.setTransform(DET.scale, 0, 0, DET.scale, -DET.x0 * DET.scale, -DET.y0 * DET.scale);
  paintGround(g, { x0: DET.x0, y0: DET.y0, x1: DET.x0 + DET.size, y1: DET.y0 + DET.size }); DET.ok = true;
}
/* GPU version: the close-up texture wraps around, so when the camera moves only the newly exposed 100-unit strip is
   painted and uploaded (a few ms) instead of the whole window (which froze phones for a moment every few steps). */
const DSTEP = 100;
let detStrip = null;
function detPaint(x0, y0, x1, y1) {
  const S = DET.size, sc = DET.scale, T = DET.T;
  if (!detStrip) detStrip = document.createElement('canvas');
  for (let ya = y0; ya < y1;) {
    const yb = Math.min(y1, (Math.floor(ya / S) + 1) * S);
    for (let xa = x0; xa < x1;) {
      const xb = Math.min(x1, (Math.floor(xa / S) + 1) * S), w = Math.round((xb - xa) * sc), h = Math.round((yb - ya) * sc);
      if (w > 0 && h > 0) {
        detStrip.width = w; detStrip.height = h; const g = detStrip.getContext('2d');
        g.setTransform(sc, 0, 0, sc, -xa * sc, -ya * sc);
        paintGround(g, { x0: xa, y0: ya, x1: xb, y1: yb });
        GL.detPut(((Math.round(xa * sc) % T) + T) % T, ((Math.round(ya * sc) % T) + T) % T, detStrip);
      }
      xa = xb;
    }
    ya = yb;
  }
}
function updateDetailGL() {
  const S = DET.size;
  if (!DET.T) { DET.T = Math.round(S * DET.scale); GL.detInit(DET.T); }
  const nx = Math.round((cam.x - S / 2) / DSTEP) * DSTEP, ny = Math.round((cam.y - S / 2) / DSTEP) * DSTEP;
  if (!DET.ok || Math.abs(nx - DET.x0) >= S / 2 || Math.abs(ny - DET.y0) >= S / 2) {     // first time / jumped far: paint it all
    DET.x0 = nx; DET.y0 = ny; detPaint(nx, ny, nx + S, ny + S); DET.ok = true; GL.detOk = true; return;
  }
  // move at most one strip per axis per frame; the shader fades the window edge so this is never visible
  if (nx !== DET.x0) { const x = DET.x0 + Math.sign(nx - DET.x0) * DSTEP; detPaint(x > DET.x0 ? DET.x0 + S : x, DET.y0, x > DET.x0 ? x + S : DET.x0, DET.y0 + S); DET.x0 = x; }
  else if (ny !== DET.y0) { const y = DET.y0 + Math.sign(ny - DET.y0) * DSTEP; detPaint(DET.x0, y > DET.y0 ? DET.y0 + S : y, DET.x0 + S, y > DET.y0 ? y + S : DET.y0); DET.y0 = y; }
}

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

/* 3D STREET FURNITURE: trees, football goals and market stalls stand up from the ground, and sidewalks have a raised curb. */
function blockVariant(gx, gy) { const v = curMap.variants; return v ? v[(blockHash(gx, gy) >>> 12) % v.length] : (gx * 7 + gy * 13 + ((gx * gy) % 3)) & 3; }
const props = [];
function buildProps() {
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
}

let treeSpr = null;
function getTreeSprite() {
  if (treeSpr) return treeSpr;
  const K = 3, cv = document.createElement('canvas'); cv.width = 40 * K; cv.height = 52 * K;
  const g = cv.getContext('2d'); g.scale(K, K); g.translate(20, 52);
  g.fillStyle = '#6b4a2b'; g.fillRect(-2.6, -20, 5.2, 20);                                      // trunk
  g.fillStyle = curMap.tree[0]; g.beginPath(); g.arc(1.5, -29, 18, 0, TAU); g.fill();                  // shaded back of the crown
  const gr = g.createRadialGradient(-6, -40, 2, 0, -32, 18.9);
  gr.addColorStop(0, curMap.tree[1]); gr.addColorStop(0.5, curMap.tree[2]); gr.addColorStop(1, curMap.tree[3]);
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
  const n = xrf - xlf < 26 ? 0 : 8, aw = (yGf - yTf) * 0.42;                   // striped awning along the front (one block of colour when it is only a few pixels wide)
  if (!n) { ctx.fillStyle = col; ctx.fillRect(xlf, yTf, xrf - xlf, aw); }
  for (let i = 0; i < n; i++) { ctx.fillStyle = i % 2 ? '#ffffff' : col; ctx.fillRect(xlf + (xrf - xlf) * i / n, yTf, (xrf - xlf) / n + 0.5, aw); }
  ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(xlf, yTf); ctx.lineTo(xrf, yTf); ctx.lineTo(xrb, yTb); ctx.lineTo(xlb, yTb); ctx.closePath(); ctx.fill();   // roof
  ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.globalAlpha = 1;
}

function drawProp(p) { if (p.type === 'tree') drawTree(p); else if (p.type === 'goal') drawGoal(p); else if (p.type === 'lamp') drawLamp(p); else drawStall(p); }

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

/* THE SKY: a dusk gradient, twinkling stars, a moon, drifting clouds and a far skyline that slides slowly as you move. */
const stars = [], clouds = [], skyline = [];
for (let i = 0; i < 90; i++) stars.push({ x: Math.random(), y: Math.random() * 0.8, r: Math.random() * 1.1 + 0.3, p: Math.random() * TAU });
for (let i = 0; i < 6; i++) clouds.push({ x: Math.random(), y: 0.35 + Math.random() * 0.45, w: 90 + Math.random() * 120, sp: 2 + Math.random() * 5 });
let skylineW = 0;
for (let i = 0; i < 90; i++) { const w = 16 + Math.random() * 38; skyline.push({ x: skylineW, w, h: 8 + Math.random() * 30, lit: Math.random() < 0.5 }); skylineW += w + 2; }
function drawSky() {
  const Wc = cam.Wc, yh = cam.yh, t = game.time; if (yh < 6) return;
  const sky = ctx.createLinearGradient(0, 0, 0, yh + 2); sky.addColorStop(0, curMap.sky[0]); sky.addColorStop(0.5, curMap.sky[1]); sky.addColorStop(1, HORIZON);
  ctx.fillStyle = sky; ctx.fillRect(0, 0, Wc, yh + 2);
  ctx.fillStyle = '#fff';
  for (let i = 0; curMap.stars && i < stars.length; i++) { const s = stars[i]; ctx.globalAlpha = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(t * 1.4 + s.p)); ctx.fillRect(s.x * Wc, s.y * yh * 0.85, s.r, s.r); }
  const mx = Wc * 0.8, my = yh * 0.4, mr = Math.min(16, yh * 0.13);
  const glow = ctx.createRadialGradient(mx, my, mr * 0.5, mx, my, mr * 5); glow.addColorStop(0, curMap.orb[1]); glow.addColorStop(1, curMap.orb[1].replace(/[\d.]+\)$/, '0)'));
  ctx.globalAlpha = 1; ctx.fillStyle = glow; ctx.fillRect(mx - mr * 5, my - mr * 5, mr * 10, mr * 10);
  ctx.fillStyle = curMap.orb[0]; ctx.beginPath(); ctx.arc(mx, my, mr, 0, TAU); ctx.fill();
  ctx.fillStyle = curMap.cloud;                                                               // slow clouds
  for (let i = 0; i < clouds.length; i++) { const c = clouds[i], x = ((c.x * Wc + t * c.sp) % (Wc + 300)) - 150, y = c.y * yh; ctx.beginPath(); ctx.ellipse(x, y, c.w, 7, 0, 0, TAU); ctx.ellipse(x - c.w * 0.4, y + 3, c.w * 0.6, 6, 0, 0, TAU); ctx.ellipse(x + c.w * 0.45, y + 2, c.w * 0.55, 5, 0, 0, TAU); ctx.fill(); }
  const ox = -((cam.x * 0.04) % skylineW), sc = Math.min(1, yh / 90) + 0.35;                    // far skyline, sliding with the camera
  ctx.fillStyle = mixC(HORIZON, curMap.skyline[0], curMap.skyline[1]);
  for (let rep = 0; rep < 3; rep++) for (let i = 0; i < skyline.length; i++) { const b = skyline[i], x = ox + b.x + rep * skylineW; if (x > Wc) break; if (x + b.w < 0) continue; ctx.fillRect(x, yh - b.h * sc, b.w, b.h * sc + 1); }
  if (!curMap.skyLights) return;
  ctx.fillStyle = curMap.skyLights;
  for (let rep = 0; rep < 3; rep++) for (let i = 0; i < skyline.length; i += 2) { const b = skyline[i]; if (!b.lit) continue; const x = ox + b.x + rep * skylineW; if (x > Wc) break; if (x + b.w < 0) continue; ctx.fillRect(x + 4, yh - b.h * sc + 4, 2, 2); ctx.fillRect(x + b.w - 7, yh - b.h * sc + 9, 2, 2); }
}
function drawGround() {
  const Wc = cam.Wc, Hc = cam.Hc, yh = cam.yh, yf = cam.yf, Dp = cam.Dp, S = GS;
  drawSky();
  const yFarRow = yh + (yf - yh) * cam.kE, rowsMul = QUALITY[qLevel].rows, top = groundMips.length - 1;
  updateDetail();
  const useGL = GL && GL.ready && !GL.lost;
  if (useGL) {
    ctx.clearRect(0, yh, Wc, Hc - yh);                                         // the street map shows through from the canvas behind
    GL.draw(W, H, { dpr: DPR, yh, span: yf - yh, shx: cam.shx, shy: cam.shy, Dp, cx: cam.x, cy: cam.y, zoom: cam.zoom, Wc, kE: cam.kE, MG, GS, side: groundCv.width, detSize: DET.size, detScale: DET.scale, detX: DET.x0, detY: DET.y0, sea: toRGB(curMap.water[1]) });
  } else { ctx.fillStyle = curMap.water[1]; ctx.fillRect(0, yh, Wc, Hc - yh); }
  let y = useGL ? Hc : Math.floor(yFarRow * DPR) / DPR;                                 // rows above this are completely hidden by fog
  while (y < Hc) {                                                         // thin strips (whole device pixels, so no seams); far rows are fogged so they can be coarser
    const k = (y - yh) / (yf - yh), step = Math.max(1, Math.round(rowsMul)) / DPR;   // 1 device pixel per strip at full quality: a taller strip shows as a staircase on every slanted road edge
    const k2 = (y + step - yh) / (yf - yh);
    const wy = cam.y + Dp - Dp / k, wy2 = cam.y + Dp - Dp / k2;
    if (wy2 >= -MG && wy <= WORLD + MG) {
      const halfW = (Wc / 2) / (cam.zoom * k), vf = Math.max(0.5, (wy2 - wy) * S) / step, hf = S / (cam.zoom * k);
      const lvl = Math.min(top, Math.max(0, Math.floor(Math.log2(Math.max(1, vf, hf)))));   // pick the pre-filtered texture that matches how far this row is minified
      const wl = cam.x - halfW - cam.shx / (cam.zoom * k), sh = Math.max(0.5, wy2 - wy);
      if (lvl === 0 && DET.ok && DET.scale / (cam.zoom * k) < 1.5 && sh * DET.scale / step < 1.5 && wl >= DET.x0 && wl + 2 * halfW <= DET.x0 + DET.size && wy >= DET.y0 && wy2 <= DET.y0 + DET.size) {
        ctx.drawImage(DET.cv, (wl - DET.x0) * DET.scale, (wy - DET.y0) * DET.scale, 2 * halfW * DET.scale, sh * DET.scale, 0, y + cam.shy, Wc, step);
        y += step; continue;
      }
      const sl = S / (1 << lvl);
      ctx.drawImage(groundMips[lvl], (cam.x - halfW + MG - cam.shx / (cam.zoom * k)) * sl, (wy + MG) * sl, 2 * halfW * sl, Math.max(0.5, (wy2 - wy) * sl), 0, y + cam.shy, Wc, step);
    }
    y += step;
  }
  // distance fog: the world fades into the haze so you never see where it ends
  const yNear = yh + (yf - yh) * cam.kS, yFar = yh + (yf - yh) * cam.kE, fc = toRGB(FOG);
  const fog = ctx.createLinearGradient(0, yh, 0, yNear);
  fog.addColorStop(0, HORIZON); fog.addColorStop(Math.max(0.01, (yFar - yh) / (yNear - yh)), FOG);
  fog.addColorStop(1, 'rgba(' + fc[0] + ',' + fc[1] + ',' + fc[2] + ',0)');
  ctx.fillStyle = fog; ctx.fillRect(0, yh, Wc, yNear - yh);
  // slow shimmering swell lines in the haze, so the open sea beyond the coast is never a flat colour
  const band = yFarRow + (yNear - yFarRow) * 0.55 - yh;
  if (band > 40 && qLevel < 3) {
    ctx.fillStyle = '#d6ebff';
    for (let i = 0; i < 16; i++) {
      const f = (i + 1) / 17, yy = yh + band * (0.15 + 0.85 * f * f), w = 50 + ((i * 37) % 90) * (0.5 + f), hh = 1 + f * 2.2, sp = 5 + i * 1.7;
      for (let j = 0; j < 3; j++) { const x = (((j * 331 + i * 173 + game.time * sp) % (Wc + 240)) + Wc + 240) % (Wc + 240) - 120; ctx.globalAlpha = 0.05 + 0.07 * f; ctx.fillRect(x, yy, w, hh); }
    }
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
  const sink = kf > 1.05 ? clamp((kf - 1.05) / 0.35, 0, 1) : 0;            // very close to the camera: the building sinks into the ground instead of ballooning or turning into a ghost
  const sf = cam.zoom * kf, sb = cam.zoom * kb, cx = cam.Wc / 2 + cam.shx, span = cam.yf - cam.yh;
  const yGf = cam.yh + span * kf + cam.shy, yGb = cam.yh + span * kb + cam.shy;
  const xlf = cx + (l - cam.x) * sf, xrf = cx + (r - cam.x) * sf, xlb = cx + (l - cam.x) * sb, xrb = cx + (r - cam.x) * sb;
  const Hs = H * (1 - 0.88 * sink), yTf = yGf - Hs * sf, yTb = yGb - Hs * sb;
  if (Math.max(xrf, xrb) < -20 || Math.min(xlf, xlb) > cam.Wc + 20 || yGf < -20) return;
  // x-ray: a building standing between the camera and your crowd turns see-through so you never lose yourself behind it
  const hides = player.alive && b > player.leader.y - 20 && cam.px > Math.min(xlf, xlb) - 14 && cam.px < Math.max(xrf, xrb) + 14 && cam.py > Math.min(yTf, yTb) - 20 && cam.py < yGf + 10;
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
  roofQuad(0, 0, 1, 1); ctx.fillStyle = roofCols[kind]; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 2; ctx.stroke();
  roofQuad(0.07, 0.07, 0.93, 0.93); ctx.fillStyle = 'rgba(0,0,0,0.12)'; ctx.fill();
  for (let i = 0; i < ROOF_UNITS.length; i++) {
    const r = ROOF_UNITS[i], u = r[0], v = r[1], du = r[2], dv = r[3];
    roofQuad(u + 0.02, v - 0.03, u + du + 0.02, v + dv - 0.03); ctx.fillStyle = 'rgba(0,0,0,0.28)'; ctx.fill();   // drop shadow
    roofQuad(u, v, u + du, v + dv); ctx.fillStyle = '#cfd5df'; ctx.fill();                                      // rooftop unit
  }
  ctx.globalAlpha = 1;
}

const tagWidth = new Map();            // measureText is slow: remember label widths
/* STREET LAMPS at every junction corner. */
function addLamps() {
  const o = CONFIG.world.road / 2 + 6;
  for (let i = 1; i < BN; i++) for (let j = 1; j < BN; j++) for (const [dx, dy] of [[-o, -o], [o, -o], [-o, o], [o, o]]) props.push({ type: 'lamp', x: i * BSTEP + dx, y: j * BSTEP + dy });
}
let _glow = null;
function getGlow() {
  if (_glow) return _glow;
  const cv = document.createElement('canvas'); cv.width = cv.height = 96; const g = cv.getContext('2d');
  const gr = g.createRadialGradient(48, 48, 2, 48, 48, 48); gr.addColorStop(0, 'rgba(255,232,160,1)'); gr.addColorStop(0.35, 'rgba(255,214,120,0.45)'); gr.addColorStop(1, 'rgba(255,200,100,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 96, 96); return (_glow = cv);
}
function drawLamp(p) {
  if (!proj(p.x, p.y, _pp)) return;
  const fa = fogAlpha(_pp.k); if (fa <= 0.05) return;
  const s = _pp.s, x = _pp.x, by = _pp.y; if (x < -50 || x > cam.Wc + 50) return;
  ctx.globalAlpha = fa;
  ctx.fillStyle = '#5b6478'; ctx.fillRect(x - 3 * s, by - 3 * s, 6 * s, 3 * s);                       // base
  ctx.fillStyle = '#a3acbf'; ctx.fillRect(x - 1.3 * s, by - 40 * s, 2.6 * s, 38 * s);                  // pole
  ctx.fillStyle = '#7e889c'; ctx.fillRect(x - 5 * s, by - 43.5 * s, 10 * s, 4 * s);                     // lamp head
  ctx.fillStyle = '#ffeab0'; ctx.beginPath(); ctx.ellipse(x, by - 39.2 * s, 4.4 * s, 2 * s, 0, 0, TAU); ctx.fill();
  if (curMap.lamps && qLevel < 2 && _pp.k > (input.touch ? 0.5 : 0.3)) {   // phones: only nearer lamps get a halo (far halos are tiny and cost a lot to draw)                                                                    // glow in the air (+ a pool of light on the road for the nearer lamps)
    const r = 40 * s;
    ctx.globalAlpha = 0.5 * fa; ctx.drawImage(getGlow(), x - r, by - 39 * s - r, 2 * r, 2 * r);
    if (qLevel < 1 && _pp.k > 0.55) { const rw = r * 1.5, rh = rw * CONFIG.camera.tilt * _pp.k; ctx.globalAlpha = 0.2 * fa; ctx.drawImage(getGlow(), x - rw, by - rh, 2 * rw, 2 * rh); }
  }
  ctx.globalAlpha = 1;
}
const _sh = new Float64Array(12);
/* Soft shadows on the ground, cast toward the bottom-right (the light is top-left). Drawn before the people so they stand on top. */
function drawShadows() {
  const { road, blockSize: S, buildingInset: I } = CONFIG.world;
  ctx.fillStyle = 'rgba(4,8,22,0.36)';
  for (let n = 0; n < bldItems.length; n++) {
    const q = bldItems[n]; if (!inView(q.cx, q.cy, S + 160)) continue;
    const l = q.gx * BSTEP + road / 2 + I, t = q.gy * BSTEP + road / 2 + I, r = l + S - 2 * I, b = t + S - 2 * I, H = BUILD_H[q.kind], dx = H * 0.42, dy = H * 0.26;
    _sh[0] = l; _sh[1] = t; _sh[2] = r; _sh[3] = t; _sh[4] = r + dx; _sh[5] = t + dy; _sh[6] = r + dx; _sh[7] = b + dy; _sh[8] = l + dx; _sh[9] = b + dy; _sh[10] = l; _sh[11] = b;
    ctx.beginPath(); let ok = true, fa = 1;
    for (let i = 0; i < 12; i += 2) { if (!proj(_sh[i], _sh[i + 1], _pp)) { ok = false; break; } if (i === 0) { fa = fogAlpha(_pp.k); ctx.moveTo(_pp.x, _pp.y); } else ctx.lineTo(_pp.x, _pp.y); }
    if (ok && fa > 0.02) { ctx.globalAlpha = fa; ctx.fill(); }
  }
  ctx.globalAlpha = 1;
}
const drawList = [];
/* One reusable draw-list entry per building and prop, so nothing is allocated per frame. */
const bldItems = [];
function buildScenery() {
  props.length = 0; bldItems.length = 0; buildProps(); addLamps();
  const { road, blockSize: S, buildingInset: I } = CONFIG.world;
  for (let gy = 0; gy < BN; gy++) for (let gx = 0; gx < BN; gx++) {
    const kind = buildingAt(gx, gy); if (kind < 0) continue;
    bldItems.push({ y: gy * BSTEP + road / 2 + S - I, bld: true, gx, gy, kind, cx: gx * BSTEP + road / 2 + S / 2, cy: gy * BSTEP + road / 2 + S / 2 });
  }
  for (let i = 0; i < props.length; i++) props[i].prop = props[i];
}
buildScenery();
let roofCols = BPAL.map((p) => p.roof);
/* Switch the whole world to another map: layout, ground texture, scenery and colours. */
function setMap(id) {
  const m = mapById(id); if (m === curMap) return;
  curMap = m; HORIZON = m.horizon; FOG = m.fog; treeSpr = null;
  roofCols = BPAL.map((p) => (m.roofMix ? mixC(p.roof, m.roofMix[0], m.roofMix[1]) : p.roof));
  buildGround(); DET.ok = false; if (GL) GL.detOk = false;
  buildScenery();
}
/* Falling snow (screen space, cheap squares; fewer flakes on phones and at low quality). */
const flakes = Array.from({ length: 150 }, () => ({ x: Math.random(), y: Math.random(), s: 1.5 + Math.random() * 2.5, v: 0.05 + Math.random() * 0.09, p: Math.random() * TAU }));
function drawWeather() {
  if (!curMap.snow) return;
  const n = Math.min(input.touch ? 60 : 150, Math.round(40 + 110 * QUALITY[qLevel].spark)), t = game.time;
  ctx.fillStyle = '#ffffff'; ctx.globalAlpha = 0.8;
  for (let i = 0; i < n; i++) {
    const f = flakes[i], x = f.x * cam.Wc + Math.sin(t * 0.9 + f.p) * 18, y = ((f.y + t * f.v) % 1) * cam.Hc;
    ctx.fillRect(x, y, f.s, f.s);
  }
  ctx.globalAlpha = 1;
}
function render() {
  if (!(window.innerWidth > 20 && window.innerHeight > 20)) return;
  _sfBudget = input.touch ? 4 : 14;     // hidden / minimised window: nothing to draw
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  cam.shx = game.shake ? rnd(-game.shake, game.shake) : 0; cam.shy = game.shake ? rnd(-game.shake, game.shake) : 0;
  const Wc = cam.Wc, Hc = cam.Hc, tilt = CONFIG.camera.tilt;
  if (player.alive && proj(player.leader.x, player.leader.y, _pp)) { cam.px = _pp.x; cam.py = _pp.y; } else cam.px = -9999;
  drawGround();
  drawWater();
  drawCurbs();
  drawShadows();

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
    const s = !c ? neutralSprites[u.shade] : crowdSprite(c, u.isLeader, u.shade);
    const sp2 = u.vx * u.vx + u.vy * u.vy, moving = sp2 > 400;
    if (sp2 > 16) { const ax = Math.abs(u.vx), ay = Math.abs(u.vy); u.view = ay > ax * 0.9 ? (u.vy < 0 ? 0 : 1) : (u.vx < 0 ? 2 : 3); }   // back / front / left / right
    let frame = -1, bob = 0;
    if (moving) frame = Math.floor(game.time * (8 + Math.sqrt(sp2) * 0.03) + u.uid * 0.7) % WALK_FRAMES;
    else bob = Math.sin(game.time * 2.4 + u.uid) * 0.8;                       // idle breathing
    const pt = game.time - u.popT, pop = pt >= 0 && pt < 0.3 ? 1 + 0.5 * Math.sin(pt / 0.3 * Math.PI) : 1;
    const m = pop * (u.isLeader ? 1 : u.r / CONFIG.units.radius) * _pp.s;   // sprite px per sprite unit at this depth
    const x = _pp.x - s.ox * m, y = _pp.y + (5 - s.oy) * m + bob * _pp.s;
    if (x > Wc || x + s.w * m < 0 || y > Hc) continue;
    if (fa < 1) ctx.globalAlpha = fa;
    const img = spriteFrame(s, u.view, frame); if (img) ctx.drawImage(img, x, y, s.w * m, s.h * m);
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
    const tw = tm + fs, th = fs + 6, sc = crowdSprite(c, true, 0);
    const ty = _pp.y + (5 - sc.oy) * _pp.s - th * 0.7;
    ctx.globalAlpha = fa; ctx.fillStyle = 'rgba(10,14,22,0.72)'; ctx.beginPath(); ctx.roundRect(_pp.x - tw / 2, ty - th / 2, tw, th, th / 2); ctx.fill();
    ctx.strokeStyle = c.color; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = c.isPlayer ? '#ffe27a' : '#fff'; ctx.fillText(label, _pp.x, ty + 1); ctx.globalAlpha = 1;
  }

  drawEdgeArrows();
  drawWeather();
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
const dprFor = (q) => Math.min(window.devicePixelRatio || 1, QUALITY[q].dpr, input.touch ? PHONE_DPR : 2);
function resize() {
  if (!resize.init) { resize.init = true; qBase = qLevel = input.touch ? 1 : 0; }   // phones start at a lower resolution
  DPR = dprFor(qLevel);
  W = Math.round(window.innerWidth * DPR); H = Math.round(window.innerHeight * DPR);
  canvas.width = W; canvas.height = H; if (GL) { GL.cv.width = W; GL.cv.height = H; }
  if (!input.joyActive) { joystick.baseX = 90; joystick.baseY = window.innerHeight - 110; }
  boostBtn.style.display = input.touch ? 'flex' : 'none';
  document.getElementById('muteBtn').textContent = 'Sound: ' + (muted ? 'off' : 'on') + KB('M');
  if (net.mode === 'solo') document.getElementById('restartBtn').textContent = 'Restart' + KB('R');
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
  const E = CONFIG.economy, earned = Math.round((win ? E.winCoins + Math.floor(size / 5) : Math.floor(size / E.loseDivisor)) * curLevel.coins);
  save.coins += earned; persist();
  win ? sfxWin() : sfxLose();
  showOverlay(win ? 'Victory!' : 'Eliminated', reason + '\n' + curMap.name + ' - ' + curLevel.name + '\nPeak crowd: ' + size + '\n+' + earned + ' coins' + (win ? ' for winning!' : '') + ' (total ' + save.coins + ')', 'Play again');
  el.hint.textContent = 'Press R, Enter or Space to restart instantly';
}

/* ---------------------------------------------------------------------
   GAME LOOP
   --------------------------------------------------------------------- */
function startGame(preview) {
  if (preview !== true) { initAudio(); mobileSetup(); }
  setMap(save.map); curLevel = levelById(save.level);
  // wipe pools
  for (let i = 0; i < units.length; i++) { const u = units[i]; if (u.active) { u.active = false; u.crowd = null; freeUnits.push(u); } }
  for (let i = 0; i < particles.length; i++) particles[i].on = false;
  for (let i = 0; i < decals.length; i++) decals[i].on = false;
  crowds = []; game.time = 0; game.timeLeft = CONFIG.round.seconds; game.shake = 0; game.peak = 0; shownCount = -1;

  const P = CONFIG.player;
  player = makeCrowd(save.name || P.name, skinColor(), WORLD / 2 + rnd(-200, 200), WORLD / 2 + rnd(-200, 200), true, P.startFollowers + 2 * upLevel('head'), { kind: skinKind() });
  // bots: spread out on a jittered ring so nobody spawns on top of the player
  const hues = shuffle(CONFIG.botHues.slice()), names = shuffle(CONFIG.names.slice());
  const botCount = CONFIG.bots.count + curLevel.bots, startRange = curLevel.start || [CONFIG.bots.startMin, CONFIG.bots.startMax];
  for (let i = 0; i < botCount; i++) {
    const a = (i / botCount) * TAU + rnd(-0.2, 0.2), r = rnd(0.28, 0.42) * WORLD;
    const bx = clamp(WORLD / 2 + Math.cos(a) * r, 150, WORLD - 150), by = clamp(WORLD / 2 + Math.sin(a) * r, 150, WORLD - 150);
    const c = makeCrowd(names[i % names.length], 'hsl(' + hues[i % hues.length] + ',75%,55%)', bx, by, false,
      Math.round(rnd(startRange[0], startRange[1])));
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
  if (document.hidden && net.mode === 'host') return;
  // slow frame (busy phone): split the time into equal simulation steps and draw once, so the game runs at the same
  // speed on every device instead of slowing down. Clients only mirror the host, so they never need this.
  const gap = now - last;
  if (last && net.mode !== 'client' && gap > 50 && gap < 400) { const steps = Math.min(4, Math.ceil(gap / 50)), h = gap / steps; for (let i = 1; i < steps; i++) tick(last + h, false); }
  tick(now, true);
}
/* One simulation step. draw=false is used by the background driver so a hosting tab that is hidden keeps the match alive. */
function tick(now, draw) {
  const rdt = Math.max(0, Math.min(0.25, (now - last) / 1000 || 0.016)), dt = Math.min(0.05, rdt); last = now;   // rdt = real time passed (multiplayer playback uses it)
  const raw = draw ? (now - lastRaw) / 1000 : 0; if (draw) lastRaw = now;   // only drawn frames count for the quality governor
  if (draw && raw > 0 && raw < 0.25) {                                  // performance governor: trade resolution for smoothness
    govAvg += (raw - govAvg) * 0.06; govT += raw;
    if (govT > 1.5) {
      govT = 0;
      if (govProbe) {                                            // judge the last step down once it has had time to show an effect
        if (--govProbe.wait <= 0) {
          if (govAvg > govProbe.before * 0.9) { qLevel = govProbe.from; govLockUntil = now + 120000; resize(); }   // no faster: keep the sharp picture
          govProbe = null;
        }
      } else if (govAvg > 0.027 && qLevel < QUALITY.length - 1 && now > govLockUntil) {
        if (dprFor(qLevel + 1) < dprFor(qLevel)) govProbe = { from: qLevel, before: govAvg, wait: 2 };
        qLevel++; govUp = 0; resize();
      } else if (govAvg < 0.0185 && qLevel > qBase) { if (++govUp >= 3) { govUp = 0; qLevel--; resize(); } }
      else govUp = 0;
    }
  }
  if (!player) { if (draw) render0(); return; }
  if (net.mode === 'client') { netClientFrame(dt, rdt); if (draw) render(); return; }   // followers of a multiplayer host only mirror its world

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
    if (game.state === 'playing') { magnetPass(dt); collisionPass(); drainPass(dt); pickupPass(); if (player.alive) checkMilestones(); }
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
  if (draw) render();
}
function render0() { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = CONFIG.colors.bg; ctx.fillRect(0, 0, canvas.width, canvas.height); }

/* ---------------------------------------------------------------------
   BOOT
   --------------------------------------------------------------------- */
const skinSw = document.getElementById('skinSw'), skinName = document.getElementById('skinName'), coinChip = document.getElementById('coinChip');
function updateSkinUI() {
  const sk = CONFIG.skins[save.skin] && skinOwned(save.skin) ? CONFIG.skins[save.skin] : CONFIG.skins[0];
  skinSw.style.background = sk.color; skinName.textContent = sk.name + ' ' + KIND_LABEL[sk.kind];
  coinChip.textContent = 'Coins: ' + save.coins;
  const lv = levelById(save.level);
  document.getElementById('mapPick').textContent = mapById(save.map).name;
  document.getElementById('lvlPick').textContent = lv.name + (lv.coins > 1 ? ' (x' + lv.coins + ' coins)' : '');
  const chips = document.getElementById('statChips');
  if (chips) chips.innerHTML = '<span class="chip2">Best <b>' + save.best + '</b></span><span class="chip2">Wins <b>' + save.wins + '</b></span><span class="chip2 coin">Coins <b>' + save.coins + '</b></span>';
}
function cycleSkin(dir) {                                          // the arrows only cycle through skins you own
  const n = CONFIG.skins.length; let i = save.skin;
  for (let t = 0; t < n; t++) { i = (i + dir + n) % n; if (skinOwned(i)) { save.skin = i; break; } }
  persist(); updateSkinUI();
}
/* Map and level buttons: each tap moves to the next one and rebuilds the world behind the menu as a preview. */
const nextOf = (list, id) => list[(list.findIndex((x) => x.id === id) + 1) % list.length].id;
function previewWorld() { persist(); startGame(true); game.state = 'menu'; el.overlay.classList.remove('hidden'); el.hint.textContent = 'Enter / Space to start'; }
document.getElementById('mapBtn').addEventListener('click', (e) => { save.map = nextOf(MAPS, save.map); e.currentTarget.blur(); previewWorld(); });
document.getElementById('lvlBtn').addEventListener('click', (e) => { save.level = nextOf(LEVELS, save.level); e.currentTarget.blur(); previewWorld(); });
document.getElementById('skinPrev').addEventListener('click', () => cycleSkin(-1));
document.getElementById('skinNext').addEventListener('click', () => cycleSkin(1));

/* SHOP: spend coins on skins and permanent upgrades. */
const shopOv = document.getElementById('shopOverlay'), shopList = document.getElementById('shopList');
let shopIsOpen = false;
function renderShop() {
  let h = '<h3>Skins</h3>';
  CONFIG.skins.forEach((sk, i) => {
    const owned = skinOwned(i), eq = owned && save.skin === i;
    h += '<div class="item"><span class="sw" style="background:' + sk.color + '"></span><span class="nm">' + sk.name + ' ' + KIND_LABEL[sk.kind] + '</span>' +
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
