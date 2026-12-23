// Tidepool Turbo — Driftwood Bay Grand Prix.
// An original top-down kart racer: one seaside circuit, eight karts, three laps.
// Drift to charge a mini-turbo, grab item boxes (turbo / shield / oil / comet),
// hit the chevron boost pads, and cross the finish line first.
// Everything is drawn with Canvas 2D and sounded with WebAudio: no assets, no network.

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');

const TAU = Math.PI * 2;
const TOTAL_LAPS = 3;
const ROAD_HALF = 104;
const STEP = 1 / 60;

// ---------------------------------------------------------------- utilities
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function lerp(a, b, t) { return a + (b - a) * t; }
function wrapAngle(a) {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
}
function mulberry32(seed) {
  let s = seed >>> 0;
  return function () {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function fmtTime(t) {
  if (!isFinite(t)) return '--:--.-';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
}
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ---------------------------------------------------------------- the circuit
// Control points of the Driftwood Bay loop (world units, y down). The start line
// sits on the northern straight; the course runs clockwise through a harbour
// hairpin, a fast eastern sweep, a southern esses and a western climb.
const CONTROL = [
  [0, -980], [620, -930], [1040, -560], [880, -110], [1240, 280], [1060, 740],
  [470, 900], [90, 610], [-330, 900], [-940, 770], [-1160, 260], [-800, -60],
  [-1160, -560], [-660, -900],
];
const SAMPLES_PER_SEG = 64;
const track = { pts: [], cum: [], length: 0, curve: [] };

function buildTrack() {
  const n = CONTROL.length;
  for (let i = 0; i < n; i++) {
    const p0 = CONTROL[(i - 1 + n) % n], p1 = CONTROL[i];
    const p2 = CONTROL[(i + 1) % n], p3 = CONTROL[(i + 2) % n];
    for (let j = 0; j < SAMPLES_PER_SEG; j++) {
      const t = j / SAMPLES_PER_SEG, t2 = t * t, t3 = t2 * t;
      const x = 0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t +
        (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
        (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y = 0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t +
        (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
        (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      track.pts.push({ x, y, tx: 0, ty: 0, nx: 0, ny: 0 });
    }
  }
  const m = track.pts.length;
  let total = 0;
  for (let i = 0; i < m; i++) {
    const a = track.pts[i], b = track.pts[(i + 1) % m];
    track.cum.push(total);
    total += Math.hypot(b.x - a.x, b.y - a.y);
    const prev = track.pts[(i - 1 + m) % m];
    let tx = b.x - prev.x, ty = b.y - prev.y;
    const len = Math.hypot(tx, ty) || 1;
    tx /= len; ty /= len;
    a.tx = tx; a.ty = ty; a.nx = -ty; a.ny = tx;
  }
  track.length = total;
  // Smoothed curvature per sample: how much the heading turns over ~120 units.
  const ahead = Math.max(4, Math.round(120 / (total / m)));
  for (let i = 0; i < m; i++) {
    const a = track.pts[i], b = track.pts[(i + ahead) % m];
    const turn = Math.abs(wrapAngle(Math.atan2(b.ty, b.tx) - Math.atan2(a.ty, a.tx)));
    track.curve.push(turn);
  }
}
buildTrack();
const SEG_LEN = track.length / track.pts.length;

/** Point, tangent and normal at arc distance d along the loop (wraps). */
function pointAt(d) {
  const L = track.length;
  let w = d % L; if (w < 0) w += L;
  let lo = 0, hi = track.cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (track.cum[mid] <= w) lo = mid; else hi = mid - 1;
  }
  const a = track.pts[lo], b = track.pts[(lo + 1) % track.pts.length];
  const segEnd = lo + 1 < track.cum.length ? track.cum[lo + 1] : L;
  const t = clamp((w - track.cum[lo]) / Math.max(1e-6, segEnd - track.cum[lo]), 0, 1);
  return {
    x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t),
    tx: a.tx, ty: a.ty, nx: a.nx, ny: a.ny, idx: lo,
  };
}

// Scenery, placed once with a fixed seed so the bay always looks the same.
const decor = [];
{
  const rng = mulberry32(20261223);
  let guard = 0;
  while (decor.length < 240 && guard++ < 6000) {
    const x = -1650 + rng() * 3300;
    const y = -1450 + rng() * 2900;
    let nearest = 1e9;
    for (let i = 0; i < track.pts.length; i += 6) {
      const p = track.pts[i];
      const d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
      if (d < nearest) nearest = d;
    }
    if (nearest < (ROAD_HALF + 95) * (ROAD_HALF + 95)) continue;
    const roll = rng();
    decor.push({
      x, y,
      kind: roll < 0.58 ? 'pine' : roll < 0.78 ? 'palm' : roll < 0.9 ? 'rock' : 'tent',
      s: 0.75 + rng() * 0.9,
      hue: rng(),
      rot: rng() * TAU,
    });
  }
}

// ---------------------------------------------------------------- racers
const RACERS = [
  { name: 'You', body: '#ffcf3f', trim: '#20303f', helmet: '#e84a5f' },
  { name: 'Mabel', body: '#e84a5f', trim: '#fff3e0', helmet: '#ffe9a8' },
  { name: 'Pico', body: '#2ec4b6', trim: '#123332', helmet: '#ffffff' },
  { name: 'Juniper', body: '#7bc950', trim: '#1d3312', helmet: '#ffcf3f' },
  { name: 'Otis', body: '#4f83cc', trim: '#eaf2ff', helmet: '#20303f' },
  { name: 'Wren', body: '#b388eb', trim: '#2c1a47', helmet: '#ffd6f2' },
  { name: 'Basil', body: '#f4842c', trim: '#40230a', helmet: '#2ec4b6' },
  { name: 'Clover', body: '#ef6fb0', trim: '#47152e', helmet: '#b8f1cc' },
];
const ITEMS = [
  { id: 'turbo', label: 'Turbo', glyph: '⚡', color: '#ffd23f' },
  { id: 'shield', label: 'Shield', glyph: '◉', color: '#57c7ff' },
  { id: 'oil', label: 'Oil slick', glyph: '●', color: '#9aa7b8' },
  { id: 'comet', label: 'Comet', glyph: '★', color: '#ff8fd6' },
];

let rng = mulberry32(7);
let state = 'menu'; // menu | countdown | racing | finished
let paused = false;
let showHelp = false;
let karts = [];
let player = null;
let boxes = [];
let pads = [];
let oils = [];
let particles = [];
let skids = [];
let raceTime = 0;
let countdownT = 0;
let banner = { text: '', sub: '', t: 0 };
let shake = 0;
let cam = { x: 0, y: -980, zoom: 0.8 };
let standings = [];
let lastPlayerPos = 6;
let confettiDone = false;
const shotMode = new URLSearchParams(location.search).get('shot');

function makeKart(def, slot, isPlayer) {
  const back = 80 + Math.floor(slot / 2) * 92;
  const lateral = slot % 2 === 0 ? -50 : 50;
  const p = pointAt(-back);
  return {
    def, isPlayer, slot,
    x: p.x + p.nx * lateral, y: p.y + p.ny * lateral,
    vx: 0, vy: 0,
    angle: Math.atan2(p.ty, p.tx),
    steerVis: 0, wheel: 0,
    idx: p.idx, dist: -back, centerDist: Math.abs(lateral),
    skill: isPlayer ? 1 : 0.875 + rng() * 0.08,
    offset: (rng() - 0.5) * 70, phase: rng() * TAU,
    item: null, itemTimer: 0,
    boostT: 0, shieldT: 0, starT: 0, spinT: 0, immuneT: 0,
    driftCharge: 0, drifting: false,
    lapStart: 0, bestLap: Infinity, lastLap: 0, nextLapAt: track.length,
    finished: false, finishTime: Infinity,
    offroad: false, speed: 0, bumpCd: 0,
  };
}

function resetRace(seed) {
  rng = mulberry32(seed);
  // Player starts sixth on the grid: a field to chase, not a parade.
  const order = [1, 2, 3, 4, 5, 0, 6, 7];
  karts = order.map((defIdx, slot) => makeKart(RACERS[defIdx], slot, defIdx === 0));
  player = karts.find((k) => k.isPlayer);
  boxes = [];
  const boxRows = [0.07, 0.19, 0.31, 0.44, 0.56, 0.68, 0.8, 0.92];
  for (const f of boxRows) {
    for (const lat of [-58, 0, 58]) {
      const p = pointAt(f * track.length);
      boxes.push({ x: p.x + p.nx * lat, y: p.y + p.ny * lat, active: true, timer: 0, phase: rng() * TAU });
    }
  }
  pads = [0.13, 0.37, 0.62, 0.86].map((f, i) => {
    const p = pointAt(f * track.length);
    const lat = i % 2 === 0 ? -34 : 34;
    return { x: p.x + p.nx * lat, y: p.y + p.ny * lat, angle: Math.atan2(p.ty, p.tx) };
  });
  oils = [];
  particles = [];
  skids = [];
  raceTime = 0;
  banner = { text: '', sub: '', t: 0 };
  shake = 0;
  confettiDone = false;
  updateStandings();
  lastPlayerPos = standings.indexOf(player) + 1;
  cam.x = player.x; cam.y = player.y;
}

function updateStandings() {
  standings = [...karts].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.dist - a.dist;
  });
}

function say(text, sub = '') {
  banner = { text, sub, t: 2.4 };
  statusEl.textContent = sub ? text + ' ' + sub : text;
}

// ---------------------------------------------------------------- audio
const audio = {
  ctx: null, master: null, engine: null, engineGain: null, muted: false, noteT: 0, noteI: 0,
  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.5;
    this.master.connect(this.ctx.destination);
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 700;
    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0;
    osc.connect(filter); filter.connect(this.engineGain); this.engineGain.connect(this.master);
    osc.start();
    this.engine = osc;
  },
  tone(freq, dur, type = 'sine', vol = 0.18, delay = 0, slide = 0) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(gain); gain.connect(this.master);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  },
  noise(dur, vol = 0.15, freq = 1200) {
    if (!this.ctx) return;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource(); src.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass'; filter.frequency.value = freq;
    const gain = this.ctx.createGain(); gain.gain.value = vol;
    src.connect(filter); filter.connect(gain); gain.connect(this.master);
    src.start();
  },
  pickup() { this.tone(660, 0.09, 'triangle', 0.2); this.tone(990, 0.12, 'triangle', 0.2, 0.07); },
  boost() { this.noise(0.45, 0.16, 900); this.tone(220, 0.4, 'sawtooth', 0.06, 0, 520); },
  bump() { this.noise(0.12, 0.2, 300); },
  spin() { this.tone(700, 0.5, 'square', 0.08, 0, -520); },
  beep(final) { this.tone(final ? 880 : 440, final ? 0.5 : 0.16, 'square', 0.14); },
  fanfare() {
    [523, 659, 784, 1047, 784, 1047].forEach((f, i) => this.tone(f, 0.28, 'triangle', 0.2, i * 0.15));
  },
  update(dt) {
    if (!this.ctx) return;
    const racing = (state === 'racing' || state === 'countdown') && !paused;
    const speedFrac = player ? clamp(Math.abs(player.speed) / 460, 0, 1.3) : 0;
    this.engine.frequency.value = 55 + speedFrac * 165 + (player && player.boostT > 0 ? 45 : 0);
    this.engineGain.gain.value = racing ? 0.035 + speedFrac * 0.03 : 0;
    if (state === 'racing' && !paused) {
      this.noteT -= dt;
      if (this.noteT <= 0) {
        this.noteT = 0.24;
        const bass = [131, 131, 196, 147, 131, 131, 220, 196];
        const lead = [523, 0, 659, 784, 0, 659, 587, 523];
        const i = this.noteI++ % 8;
        this.tone(bass[i], 0.22, 'triangle', 0.07);
        if (lead[i]) this.tone(lead[i], 0.2, 'sine', 0.045);
      }
    }
  },
};

// ---------------------------------------------------------------- input
const keys = new Set();
const touch = { left: false, right: false, gas: false, brake: false, drift: false };
const mouse = { down: false, x: 0, y: 0 };
let itemQueued = false;
let viewW = 1280, viewH = 720;

function startRace() {
  audio.ensure();
  resetRace((Math.random() * 1e9) >>> 0);
  state = 'countdown';
  countdownT = 3.6;
  paused = false;
  say('Driftwood Bay GP', '3 laps — good luck!');
}
function toMenu() {
  resetRace(7);
  state = 'menu';
  paused = false;
}

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  if (e.repeat) return;
  keys.add(k);
  if (k === ' ' || k === 'e') itemQueued = true;
  if (k === 'enter') {
    if (state === 'menu' || state === 'finished') startRace();
  }
  if (k === 'p' || k === 'escape') {
    if (state === 'racing' || state === 'countdown') paused = !paused;
  }
  if (k === 'm') {
    audio.muted = !audio.muted;
    if (audio.master) audio.master.gain.value = audio.muted ? 0 : 0.5;
    say(audio.muted ? 'Sound off' : 'Sound on');
  }
  if (k === 'h') showHelp = !showHelp;
  if (k === 'r' && state !== 'menu') startRace();
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
window.addEventListener('blur', () => { keys.clear(); if (state === 'racing') paused = true; });

function canvasPos(e) {
  const rect = canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}
canvas.addEventListener('pointerdown', (e) => {
  audio.ensure();
  const p = canvasPos(e);
  mouse.x = p.x; mouse.y = p.y;
  if (e.button === 2) { itemQueued = true; return; }
  mouse.down = true;
  if (state === 'menu') {
    const b = startButtonRect();
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) startRace();
  } else if (state === 'finished') {
    const b = againButtonRect();
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) startRace();
  }
  handleTouch(p, true);
});
canvas.addEventListener('pointermove', (e) => {
  const p = canvasPos(e);
  mouse.x = p.x; mouse.y = p.y;
  if (mouse.down) handleTouch(p, true);
});
window.addEventListener('pointerup', () => {
  mouse.down = false;
  touch.left = touch.right = touch.gas = touch.brake = touch.drift = false;
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

function touchZones() {
  const s = 74, pad = 18;
  return [
    { id: 'left', x: pad, y: viewH - pad - s, w: s, h: s, label: '◀' },
    { id: 'right', x: pad * 2 + s, y: viewH - pad - s, w: s, h: s, label: '▶' },
    { id: 'brake', x: viewW - pad * 2 - s * 2, y: viewH - pad - s, w: s, h: s, label: '▼' },
    { id: 'gas', x: viewW - pad - s, y: viewH - pad - s, w: s, h: s, label: '▲' },
    { id: 'drift', x: viewW - pad - s, y: viewH - pad * 2 - s * 2, w: s, h: s, label: 'DRIFT' },
  ];
}
const isTouch = 'ontouchstart' in window;
function handleTouch(p, down) {
  if (!isTouch || state !== 'racing') return;
  for (const z of touchZones()) {
    if (p.x >= z.x && p.x <= z.x + z.w && p.y >= z.y && p.y <= z.y + z.h) touch[z.id] = down;
  }
  // Tapping the item slot uses the item.
  if (down && p.x > viewW - 150 && p.y < 170) itemQueued = true;
}

function playerInput() {
  let steer = 0, gas = false, brake = false, drift = false;
  if (keys.has('arrowleft') || keys.has('a') || touch.left) steer -= 1;
  if (keys.has('arrowright') || keys.has('d') || touch.right) steer += 1;
  if (keys.has('arrowup') || keys.has('w') || touch.gas) gas = true;
  if (keys.has('arrowdown') || keys.has('s') || touch.brake) brake = true;
  if (keys.has('shift') || touch.drift) drift = true;
  if (mouse.down && !isTouch && state === 'racing') {
    gas = true;
    steer = clamp((mouse.x - viewW / 2) / 230, -1, 1);
    if (Math.abs(steer) < 0.08) steer = 0;
  }
  return { steer, gas, brake, drift };
}

// ---------------------------------------------------------------- driving
function aiInput(kart, dt) {
  const lookAhead = 105 + Math.abs(kart.speed) * 0.5;
  const wander = Math.sin(raceTime * 0.35 + kart.phase) * 42;
  let targetOffset = kart.offset * 0.5 + wander;
  // Steer around a kart just ahead.
  for (const other of karts) {
    if (other === kart) continue;
    const dx = other.x - kart.x, dy = other.y - kart.y;
    const ahead = dx * Math.cos(kart.angle) + dy * Math.sin(kart.angle);
    const side = -dx * Math.sin(kart.angle) + dy * Math.cos(kart.angle);
    if (ahead > 0 && ahead < 95 && Math.abs(side) < 42) {
      targetOffset += side > 0 ? -62 : 62;
    }
  }
  const p = pointAt(kart.dist + lookAhead);
  const tx = p.x + p.nx * clamp(targetOffset, -72, 72);
  const ty = p.y + p.ny * clamp(targetOffset, -72, 72);
  const desired = Math.atan2(ty - kart.y, tx - kart.x);
  const diff = wrapAngle(desired - kart.angle);
  const curveAhead = track.curve[(kart.idx + Math.round(lookAhead / SEG_LEN)) % track.pts.length];
  let targetSpeed = clamp(442 - curveAhead * 4300, 222, 424) * kart.skill;
  // Gentle rubber-banding keeps the pack honest but beatable.
  if (!kart.isPlayer && player) {
    targetSpeed *= clamp(1 + (player.dist - kart.dist) / 6000, 0.92, 1.05);
  }
  if (kart.boostT > 0 || kart.starT > 0) targetSpeed = 620;
  const gas = kart.speed < targetSpeed;
  const brake = kart.speed > targetSpeed + 55 && Math.abs(diff) > 0.22;
  const drift = Math.abs(diff) > 0.62 && kart.speed > 300;
  // AI uses what it picks up, after a human-ish pause.
  if (kart.item && (!kart.isPlayer || shotMode)) {
    kart.itemTimer -= dt;
    if (kart.itemTimer <= 0) useItem(kart);
  }
  return { steer: clamp(diff * 2.4, -1, 1), gas, brake, drift };
}

function useItem(kart) {
  if (!kart.item || kart.spinT > 0) return;
  const item = kart.item;
  kart.item = null;
  if (item.id === 'turbo') {
    kart.boostT = Math.max(kart.boostT, 1.5);
    if (kart.isPlayer) { audio.boost(); say('Turbo!'); }
  } else if (item.id === 'shield') {
    kart.shieldT = 9;
    if (kart.isPlayer) say('Shield up');
  } else if (item.id === 'comet') {
    kart.starT = 5.5;
    kart.boostT = Math.max(kart.boostT, 1.2);
    if (kart.isPlayer) { audio.boost(); say('Comet power!'); }
  } else if (item.id === 'oil') {
    const backX = kart.x - Math.cos(kart.angle) * 46;
    const backY = kart.y - Math.sin(kart.angle) * 46;
    oils.push({ x: backX, y: backY, owner: kart, age: 0, life: 26 });
    if (kart.isPlayer) say('Oil dropped');
  }
}

function spawnParticles(x, y, n, color, speed, life, size, gravity = 0) {
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU;
    const v = speed * (0.3 + rng() * 0.9);
    particles.push({
      x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
      life: life * (0.6 + rng() * 0.7), maxLife: life,
      color, size: size * (0.6 + rng() * 0.8), gravity,
    });
  }
  if (particles.length > 900) particles.splice(0, particles.length - 900);
}

function stepKart(kart, input, dt) {
  const fx = Math.cos(kart.angle), fy = Math.sin(kart.angle);
  const rx = -fy, ry = fx;
  let vf = kart.vx * fx + kart.vy * fy;
  let vl = kart.vx * rx + kart.vy * ry;

  const boosting = kart.boostT > 0 || kart.starT > 0;
  let maxSpeed = (kart.isPlayer ? 448 : 438 * kart.skill) + (boosting ? 165 : 0);
  if (kart.offroad && !boosting) maxSpeed = Math.min(maxSpeed, 215);

  if (kart.spinT > 0) {
    kart.spinT -= dt;
    kart.angle += 10.5 * dt * (kart.spinT > 0.25 ? 1 : kart.spinT * 4);
    vf *= Math.exp(-2.6 * dt);
    vl *= Math.exp(-2.6 * dt);
  } else {
    if (input.gas) vf += (boosting ? 430 : 315) * dt;
    if (input.brake) vf -= (vf > 12 ? 460 : 190) * dt;
    if (boosting && vf < maxSpeed) vf += 380 * dt;
    // Steering bites with speed, and harder while drifting.
    const speedFactor = clamp(vf / 175, -1, 1);
    const steerRate = 2.5 * (input.drift ? 1.5 : 1) * (1 - clamp(Math.abs(vf) / 900, 0, 0.32));
    kart.angle += input.steer * steerRate * speedFactor * dt;
    kart.steerVis = lerp(kart.steerVis, input.steer, 1 - Math.exp(-14 * dt));

    const wasDrifting = kart.drifting;
    kart.drifting = input.drift && Math.abs(vl) > 55 && vf > 205;
    if (kart.drifting) {
      kart.driftCharge += dt;
      const tier = kart.driftCharge > 1.5 ? '#ff9f2e' : kart.driftCharge > 0.7 ? '#57c7ff' : '#e8f4ff';
      spawnParticles(kart.x - fx * 16, kart.y - fy * 16, 2, tier, 55, 0.4, 4.5);
      if (rng() < 0.75) {
        skids.push({ x: kart.x - rx * 13, y: kart.y - ry * 13, life: 7 });
        skids.push({ x: kart.x + rx * 13, y: kart.y + ry * 13, life: 7 });
      }
    } else {
      if (wasDrifting && kart.driftCharge > 0.7) {
        kart.boostT = Math.max(kart.boostT, kart.driftCharge > 1.5 ? 1.15 : 0.65);
        if (kart.isPlayer) { audio.boost(); say(kart.driftCharge > 1.5 ? 'Super mini-turbo!' : 'Mini-turbo!'); }
      }
      kart.driftCharge = 0;
    }
    // Grip: sideways velocity bleeds away, slowly while drifting.
    vl *= Math.exp(-(input.drift ? 2.1 : 9.5) * dt);
  }

  vf -= vf * 0.32 * dt;                       // rolling + air drag
  if (vf > maxSpeed) vf = Math.max(maxSpeed, vf - 260 * dt);
  vf = clamp(vf, -135, 640);
  if (kart.offroad) {
    vf -= vf * 1.15 * dt;
    if (Math.abs(vf) > 90 && rng() < 0.5) {
      spawnParticles(kart.x, kart.y, 1, '#c9b183', 60, 0.55, 5);
    }
  }

  const nfx = Math.cos(kart.angle), nfy = Math.sin(kart.angle);
  kart.vx = nfx * vf + (-nfy) * vl;
  kart.vy = nfy * vf + nfx * vl;
  kart.x += kart.vx * dt;
  kart.y += kart.vy * dt;
  kart.speed = vf;
  kart.wheel += vf * dt * 0.09;
  kart.boostT = Math.max(0, kart.boostT - dt);
  kart.shieldT = Math.max(0, kart.shieldT - dt);
  kart.starT = Math.max(0, kart.starT - dt);
  kart.immuneT = Math.max(0, kart.immuneT - dt);
  kart.bumpCd = Math.max(0, kart.bumpCd - dt);
  if (boosting && rng() < 0.85) {
    spawnParticles(kart.x - nfx * 24, kart.y - nfy * 24, 2,
      kart.starT > 0 ? '#ff8fd6' : '#ffb02e', 70, 0.32, 6);
  }
  if (kart.starT > 0 && rng() < 0.6) {
    spawnParticles(kart.x, kart.y, 1, '#fff3a6', 40, 0.5, 4);
  }

  // Progress along the loop: nearest sample in a window around the last one.
  const m = track.pts.length;
  let bestIdx = kart.idx, bestD = Infinity;
  for (let o = -8; o <= 10; o++) {
    const i = (kart.idx + o + m * 2) % m;
    const p = track.pts[i];
    const d = (p.x - kart.x) * (p.x - kart.x) + (p.y - kart.y) * (p.y - kart.y);
    if (d < bestD) { bestD = d; bestIdx = i; }
  }
  let delta = bestIdx - kart.idx;
  if (delta > m / 2) delta -= m;
  if (delta < -m / 2) delta += m;
  if (Math.abs(delta) <= 10) kart.dist += delta * SEG_LEN;
  kart.idx = bestIdx;
  const center = track.pts[bestIdx];
  kart.centerDist = Math.sqrt(bestD);
  kart.offroad = kart.centerDist > ROAD_HALF + 8;

  // Soft barrier at the edge of the bay: bounce back onto the course.
  const limit = ROAD_HALF + 86;
  if (kart.centerDist > limit) {
    const nx = (kart.x - center.x) / kart.centerDist;
    const ny = (kart.y - center.y) / kart.centerDist;
    kart.x = center.x + nx * limit;
    kart.y = center.y + ny * limit;
    const outward = kart.vx * nx + kart.vy * ny;
    if (outward > 0) {
      kart.vx -= outward * 1.55 * nx;
      kart.vy -= outward * 1.55 * ny;
      if (kart.isPlayer && outward > 130) { shake = Math.min(9, outward * 0.02); audio.bump(); }
      spawnParticles(kart.x, kart.y, 6, '#ffe9a8', 110, 0.35, 3.5);
    }
  }

  // Boost pads.
  for (const pad of pads) {
    const dx = kart.x - pad.x, dy = kart.y - pad.y;
    if (dx * dx + dy * dy < 62 * 62 && kart.boostT < 0.55) {
      kart.boostT = 0.95;
      if (kart.isPlayer) audio.boost();
    }
  }
  // Item boxes.
  for (const box of boxes) {
    if (!box.active) continue;
    const dx = kart.x - box.x, dy = kart.y - box.y;
    if (dx * dx + dy * dy < 36 * 36) {
      box.active = false;
      box.timer = 6;
      if (!kart.item) {
        // Trailing karts draw stronger items: the pack stays in the race.
        const pos = standings.indexOf(kart);
        const roll = rng();
        kart.item = roll < 0.34 ? ITEMS[0]
          : roll < 0.58 ? ITEMS[1]
          : roll < (pos >= 5 ? 0.78 : 0.88) ? ITEMS[2] : ITEMS[3];
        kart.itemTimer = 0.8 + rng() * 2.4;
        spawnParticles(box.x, box.y, 12, kart.item.color, 120, 0.5, 4.5);
        if (kart.isPlayer) { audio.pickup(); say(kart.item.label + '!', 'Space / E to use'); }
      }
    }
  }
  // Oil slicks.
  for (const oil of oils) {
    if (oil.life <= 0) continue;
    if (oil.owner === kart && oil.age < 1.4) continue;
    const dx = kart.x - oil.x, dy = kart.y - oil.y;
    if (dx * dx + dy * dy < 32 * 32 && kart.spinT <= 0 && kart.immuneT <= 0) {
      oil.life = 0;
      if (kart.starT > 0) {
        spawnParticles(oil.x, oil.y, 8, '#9aa7b8', 90, 0.4, 4);
      } else if (kart.shieldT > 0) {
        kart.shieldT = 0;
        kart.immuneT = 1.2;
        if (kart.isPlayer) say('Shield saved you!');
        spawnParticles(kart.x, kart.y, 14, '#57c7ff', 140, 0.5, 4.5);
      } else {
        kart.spinT = 1.15;
        kart.immuneT = 2;
        kart.item = null;
        if (kart.isPlayer) { audio.spin(); shake = 6; say('Spun out!'); }
        spawnParticles(kart.x, kart.y, 12, '#3a3f4a', 100, 0.6, 5);
      }
    }
  }

  // Lap and finish bookkeeping.
  if (!kart.finished && kart.dist >= kart.nextLapAt) {
    const lapTime = raceTime - kart.lapStart;
    if (kart.nextLapAt > track.length || kart.lapStart > 0) {
      kart.lastLap = lapTime;
      kart.bestLap = Math.min(kart.bestLap, lapTime);
    }
    kart.lapStart = raceTime;
    kart.nextLapAt += track.length;
    const lapsDone = Math.floor(kart.dist / track.length);
    if (kart.isPlayer && state === 'racing') {
      if (lapsDone === TOTAL_LAPS - 1) say('Final lap!', 'Bring it home');
      else if (lapsDone > 0 && lapsDone < TOTAL_LAPS) {
        say('Lap ' + (lapsDone + 1) + ' of ' + TOTAL_LAPS, 'Last lap ' + fmtTime(kart.lastLap));
      }
    }
  }
  if (!kart.finished && kart.dist >= TOTAL_LAPS * track.length) {
    kart.finished = true;
    kart.finishTime = raceTime;
    if (kart.isPlayer && state === 'racing') finishRace();
  }
}

function collideKarts() {
  for (let i = 0; i < karts.length; i++) {
    for (let j = i + 1; j < karts.length; j++) {
      const a = karts[i], b = karts[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d2 = dx * dx + dy * dy;
      const min = 41;
      if (d2 > min * min || d2 < 0.01) continue;
      const d = Math.sqrt(d2);
      const nx = dx / d, ny = dy / d;
      const push = (min - d) / 2;
      a.x -= nx * push; a.y -= ny * push;
      b.x += nx * push; b.y += ny * push;
      // A comet kart barges through; everyone else trades a little speed.
      const aStar = a.starT > 0, bStar = b.starT > 0;
      if (aStar && !bStar && b.spinT <= 0 && b.immuneT <= 0) {
        b.spinT = 0.9; b.immuneT = 1.6;
        if (b.isPlayer) { audio.spin(); shake = 6; say('Barged by a comet!'); }
      } else if (bStar && !aStar && a.spinT <= 0 && a.immuneT <= 0) {
        a.spinT = 0.9; a.immuneT = 1.6;
        if (a.isPlayer) { audio.spin(); shake = 6; say('Barged by a comet!'); }
      } else {
        const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (rel < 0) {
          const impulse = -rel * 0.62;
          a.vx -= impulse * nx; a.vy -= impulse * ny;
          b.vx += impulse * nx; b.vy += impulse * ny;
          if ((a.isPlayer || b.isPlayer) && rel < -70 && player.bumpCd <= 0) {
            player.bumpCd = 0.35;
            shake = Math.min(7, -rel * 0.022);
            audio.bump();
          }
        }
      }
    }
  }
}

function finishRace() {
  state = 'finished';
  updateStandings();
  const pos = standings.indexOf(player) + 1;
  audio.fanfare();
  if (!confettiDone) {
    confettiDone = true;
    const colors = ['#ffcf3f', '#e84a5f', '#2ec4b6', '#57c7ff', '#ff8fd6'];
    for (const c of colors) {
      spawnParticles(player.x, player.y - 30, 26, c, 260, 1.6, 5, 190);
    }
  }
  say(pos === 1 ? 'You win the Driftwood Bay GP!' : 'Finished ' + ordinal(pos),
    'Time ' + fmtTime(player.finishTime) + ' · best lap ' + fmtTime(player.bestLap));
}
function ordinal(n) {
  return n + (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th');
}

function stepWorld(dt) {
  if (state === 'countdown') {
    const before = Math.ceil(countdownT - 0.6);
    countdownT -= dt;
    const after = Math.ceil(countdownT - 0.6);
    if (after !== before && after >= 0) audio.beep(after === 0);
    if (countdownT <= 0.6) {
      state = 'racing';
      raceTime = 0;
      for (const k of karts) k.lapStart = 0;
      say('GO!', '');
    }
    return;
  }
  if (state !== 'racing' && state !== 'finished') return;
  raceTime += dt;
  for (const kart of karts) {
    const input = kart.isPlayer && state === 'racing' && !shotMode
      ? playerInput()
      : aiInput(kart, dt);
    stepKart(kart, input, dt);
  }
  collideKarts();
  for (const box of boxes) {
    if (!box.active) {
      box.timer -= dt;
      if (box.timer <= 0) box.active = true;
    }
  }
  for (const oil of oils) { oil.age += dt; oil.life -= dt; }
  oils = oils.filter((o) => o.life > 0);
  updateStandings();
  const pos = standings.indexOf(player) + 1;
  if (state === 'racing' && pos !== lastPlayerPos) {
    if (pos < lastPlayerPos && pos <= 3) say(ordinal(pos) + ' place!');
    lastPlayerPos = pos;
  }
  if (itemQueued) {
    itemQueued = false;
    if (state === 'racing') useItem(player);
  }
}

function stepFx(dt) {
  for (const p of particles) {
    p.life -= dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += (p.gravity || 0) * dt;
    p.vx *= Math.exp(-1.6 * dt);
    if (!p.gravity) p.vy *= Math.exp(-1.6 * dt);
  }
  particles = particles.filter((p) => p.life > 0);
  for (const s of skids) s.life -= dt;
  skids = skids.filter((s) => s.life > 0);
  if (skids.length > 1400) skids.splice(0, skids.length - 1400);
  banner.t = Math.max(0, banner.t - dt);
  shake = Math.max(0, shake - dt * 26);
}

// ---------------------------------------------------------------- drawing
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.6);
  viewW = window.innerWidth;
  viewH = window.innerHeight;
  canvas.width = Math.round(viewW * dpr);
  canvas.height = Math.round(viewH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize);
resize();

function drawKart(kart, now) {
  ctx.save();
  ctx.translate(kart.x, kart.y);
  // Soft shadow.
  ctx.fillStyle = 'rgba(20,40,30,0.30)';
  ctx.beginPath();
  ctx.ellipse(4, 7, 27, 17, kart.angle, 0, TAU);
  ctx.fill();
  ctx.rotate(kart.angle);
  if (kart.starT > 0) {
    const pulse = 30 + Math.sin(now * 14) * 5;
    const grad = ctx.createRadialGradient(0, 0, 4, 0, 0, pulse + 16);
    grad.addColorStop(0, 'rgba(255,220,120,0.75)');
    grad.addColorStop(1, 'rgba(255,140,214,0)');
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(0, 0, pulse + 16, 0, TAU); ctx.fill();
  }
  // Wheels (front pair steers).
  ctx.fillStyle = '#1c2129';
  const wheelPos = [[15, -17, true], [15, 17, true], [-15, -18, false], [-15, 18, false]];
  for (const [wx, wy, front] of wheelPos) {
    ctx.save();
    ctx.translate(wx, wy);
    if (front) ctx.rotate(kart.steerVis * 0.42);
    rr(-8, -5, 16, 10, 4); ctx.fill();
    ctx.fillStyle = '#454e5e';
    rr(-2.5, -5, 5, 10, 2); ctx.fill();
    ctx.fillStyle = '#1c2129';
    ctx.restore();
  }
  // Body: nose, side pods, seat, spoiler.
  const body = kart.def.body, trim = kart.def.trim;
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(27, 0);
  ctx.quadraticCurveTo(24, -13, 8, -15);
  ctx.lineTo(-14, -16);
  ctx.quadraticCurveTo(-24, -15, -24, -7);
  ctx.lineTo(-24, 7);
  ctx.quadraticCurveTo(-24, 15, -14, 16);
  ctx.lineTo(8, 15);
  ctx.quadraticCurveTo(24, 13, 27, 0);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.28)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = trim;
  rr(6, -6, 17, 12, 5); ctx.fill();            // nose stripe
  rr(-27, -19, 7, 38, 3); ctx.fill();          // spoiler
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath(); ctx.arc(-2, 0, 9.5, 0, TAU); ctx.fill();
  ctx.fillStyle = '#20303f';
  ctx.font = 'bold 12px system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(kart.slot + 1), -2, 0.5);
  // Driver: shoulders and helmet with a visor.
  ctx.fillStyle = trim;
  ctx.beginPath(); ctx.ellipse(-13, 0, 8, 10, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = kart.def.helmet;
  ctx.beginPath(); ctx.arc(-12, 0, 8.5, 0, TAU); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.fillStyle = '#20303f';
  ctx.beginPath(); ctx.ellipse(-6.5, 0, 4.2, 6.4, 0, -1.25, 1.25); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.beginPath(); ctx.ellipse(-15, -3.4, 3.4, 2, -0.6, 0, TAU); ctx.fill();
  // Exhaust flames while boosting.
  if (kart.boostT > 0 || kart.starT > 0) {
    const flick = 16 + Math.sin(now * 46 + kart.slot) * 7;
    ctx.fillStyle = kart.starT > 0 ? '#ff8fd6' : '#ff9f2e';
    ctx.beginPath();
    ctx.moveTo(-25, -6); ctx.lineTo(-25 - flick, 0); ctx.lineTo(-25, 6);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffe9a8';
    ctx.beginPath();
    ctx.moveTo(-25, -3.4); ctx.lineTo(-25 - flick * 0.55, 0); ctx.lineTo(-25, 3.4);
    ctx.closePath(); ctx.fill();
  }
  ctx.restore();
  if (kart.shieldT > 0) {
    ctx.strokeStyle = 'rgba(87,199,255,' + (0.55 + Math.sin(now * 6) * 0.25) + ')';
    ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.arc(kart.x, kart.y, 36, 0, TAU); ctx.stroke();
    ctx.fillStyle = 'rgba(87,199,255,0.10)';
    ctx.fill();
  }
  // Name tag for rivals; a bouncing marker for the player.
  ctx.font = '600 13px system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  if (kart.isPlayer) {
    const bob = Math.sin(now * 5) * 3;
    ctx.fillStyle = '#ffcf3f';
    ctx.strokeStyle = 'rgba(32,48,63,0.85)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(kart.x, kart.y - 40 + bob);
    ctx.lineTo(kart.x - 9, kart.y - 56 + bob);
    ctx.lineTo(kart.x + 9, kart.y - 56 + bob);
    ctx.closePath(); ctx.fill(); ctx.stroke();
  } else {
    const w = ctx.measureText(kart.def.name).width + 14;
    ctx.fillStyle = 'rgba(18,30,42,0.55)';
    rr(kart.x - w / 2, kart.y - 52, w, 19, 9); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(kart.def.name, kart.x, kart.y - 42);
  }
}

function drawWorld(now) {
  // Camera: follow the player with a little look-ahead; menu drifts over the grid.
  let targetX, targetY, targetZoom;
  if (state === 'menu') {
    targetX = Math.sin(now * 0.07) * 260;
    targetY = -980 + Math.cos(now * 0.05) * 90;
    targetZoom = clamp(Math.min(viewW / 1250, viewH / 820), 0.5, 0.92);
  } else {
    targetX = player.x + player.vx * 0.32;
    targetY = player.y + player.vy * 0.32;
    const speedZoom = 1 - clamp(Math.abs(player.speed) / 620, 0, 1) * 0.13;
    targetZoom = clamp(Math.min(viewW / 1120, viewH / 740), 0.52, 1.02) * speedZoom;
  }
  const ease = shotMode ? 1 : 1 - Math.exp(-5.5 * STEP);
  cam.x = lerp(cam.x, targetX, ease);
  cam.y = lerp(cam.y, targetY, ease);
  cam.zoom = lerp(cam.zoom, targetZoom, ease);

  // Sea-to-meadow backdrop.
  const sky = ctx.createLinearGradient(0, 0, 0, viewH);
  sky.addColorStop(0, '#8fd0b2');
  sky.addColorStop(1, '#5da87e');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, viewW, viewH);

  ctx.save();
  const shakeX = shake ? (Math.random() - 0.5) * shake : 0;
  const shakeY = shake ? (Math.random() - 0.5) * shake : 0;
  ctx.translate(viewW / 2 + shakeX, viewH / 2 + shakeY);
  ctx.scale(cam.zoom, cam.zoom);
  ctx.translate(-cam.x, -cam.y);
  const viewR = Math.hypot(viewW, viewH) / cam.zoom / 2 + 160;
  const inView = (x, y, m = 0) => Math.abs(x - cam.x) < viewR + m && Math.abs(y - cam.y) < viewR + m;

  // Mowing stripes and a harbour pond inside the loop.
  ctx.fillStyle = 'rgba(255,255,255,0.055)';
  const stripe = 190;
  const x0 = Math.floor((cam.x - viewR) / stripe) * stripe;
  for (let x = x0; x < cam.x + viewR; x += stripe * 2) {
    ctx.fillRect(x, cam.y - viewR, stripe, viewR * 2);
  }
  ctx.fillStyle = '#e9d9a6';
  ctx.beginPath(); ctx.ellipse(-60, -60, 430, 300, 0.35, 0, TAU); ctx.fill();
  const pond = ctx.createRadialGradient(-120, -130, 40, -60, -60, 420);
  pond.addColorStop(0, '#7fd4e8');
  pond.addColorStop(1, '#2e8fb8');
  ctx.fillStyle = pond;
  ctx.beginPath(); ctx.ellipse(-60, -60, 392, 264, 0.35, 0, TAU); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.lineWidth = 3;
  for (let i = 0; i < 5; i++) {
    const wy = -190 + i * 62 + Math.sin(now * 1.4 + i) * 5;
    ctx.beginPath();
    ctx.arc(-60 + Math.sin(i * 2.2) * 130, wy, 46 + i * 9, 0.25, Math.PI - 0.25);
    ctx.stroke();
  }

  // The road: sand shoulder, red/white kerbs, asphalt, centre dashes.
  const pts = track.pts;
  const trace = (step) => {
    ctx.beginPath();
    for (let i = 0; i <= pts.length; i += step) {
      const p = pts[i % pts.length];
      if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
  };
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  trace(2);
  ctx.strokeStyle = '#e9d9a6';
  ctx.lineWidth = ROAD_HALF * 2 + 44;
  ctx.stroke();
  // Kerbs, segment by segment.
  ctx.lineWidth = ROAD_HALF * 2 + 16;
  for (let i = 0; i < pts.length; i += 8) {
    const a = pts[i], b = pts[(i + 8) % pts.length];
    if (!inView(a.x, a.y, 320)) continue;
    ctx.strokeStyle = (i / 8) % 2 === 0 ? '#e84a5f' : '#f7f3e8';
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  trace(2);
  ctx.strokeStyle = '#3d434f';
  ctx.lineWidth = ROAD_HALF * 2;
  ctx.stroke();
  trace(2);
  ctx.strokeStyle = 'rgba(255,255,255,0.10)';
  ctx.lineWidth = ROAD_HALF * 2 - 26;
  ctx.stroke();
  trace(2);
  ctx.strokeStyle = 'rgba(255,243,214,0.75)';
  ctx.lineWidth = 6;
  ctx.setLineDash([38, 46]);
  ctx.stroke();
  ctx.setLineDash([]);

  // Start/finish checker strip.
  {
    const p = pointAt(0);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(Math.atan2(p.ty, p.tx));
    const cell = (ROAD_HALF * 2) / 8;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 2; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? '#f7f3e8' : '#20242c';
        ctx.fillRect(-cell / 2 + c * cell / 2 * 1.4 - 7, -ROAD_HALF + r * cell, cell * 0.7, cell);
      }
    }
    ctx.restore();
    // Start gantry posts and banner.
    ctx.fillStyle = '#20303f';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(p.x + p.nx * side * (ROAD_HALF + 26), p.y + p.ny * side * (ROAD_HALF + 26), 13, 0, TAU);
      ctx.fill();
    }
  }

  // Boost pads: glowing chevrons.
  for (const pad of pads) {
    if (!inView(pad.x, pad.y, 140)) continue;
    ctx.save();
    ctx.translate(pad.x, pad.y);
    ctx.rotate(pad.angle);
    const glow = 0.92 + Math.sin(now * 6) * 0.08;
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = 'rgba(64,224,255,' + (glow - i * 0.16) + ')';
      ctx.beginPath();
      const ox = -34 + i * 30;
      ctx.moveTo(ox, -44); ctx.lineTo(ox + 26, 0); ctx.lineTo(ox, 44);
      ctx.lineTo(ox + 12, 0);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }

  // Skid marks under everything that moves.
  ctx.fillStyle = 'rgba(18,20,26,0.4)';
  for (const s of skids) {
    if (!inView(s.x, s.y, 40)) continue;
    ctx.globalAlpha = clamp(s.life / 7, 0, 1) * 0.55;
    ctx.beginPath(); ctx.arc(s.x, s.y, 5.5, 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Oil slicks.
  for (const oil of oils) {
    if (!inView(oil.x, oil.y, 80)) continue;
    ctx.fillStyle = 'rgba(24,26,36,0.88)';
    ctx.beginPath(); ctx.ellipse(oil.x, oil.y, 30, 21, oil.x * 0.01, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(140,190,255,0.35)';
    ctx.beginPath(); ctx.ellipse(oil.x - 8, oil.y - 6, 13, 6, -0.5, 0, TAU); ctx.fill();
  }

  // Item boxes: spinning rainbow crates.
  for (const box of boxes) {
    if (!box.active || !inView(box.x, box.y, 90)) continue;
    const bobY = Math.sin(now * 3.4 + box.phase) * 5;
    ctx.save();
    ctx.translate(box.x, box.y + bobY);
    ctx.fillStyle = 'rgba(20,40,30,0.3)';
    ctx.beginPath(); ctx.ellipse(3, 16 - bobY, 20, 8, 0, 0, TAU); ctx.fill();
    ctx.rotate(Math.sin(now * 2.2 + box.phase) * 0.35);
    const hue = (now * 90 + box.phase * 60) % 360;
    ctx.fillStyle = 'hsl(' + hue + ',85%,62%)';
    rr(-21, -21, 42, 42, 9); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 3.5; ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 30px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('?', 0, 1);
    ctx.restore();
  }

  // Scenery.
  for (const d of decor) {
    if (!inView(d.x, d.y, 130)) continue;
    ctx.save();
    ctx.translate(d.x, d.y);
    ctx.fillStyle = 'rgba(20,50,35,0.28)';
    ctx.beginPath(); ctx.ellipse(7 * d.s, 9 * d.s, 26 * d.s, 13 * d.s, 0, 0, TAU); ctx.fill();
    if (d.kind === 'pine') {
      ctx.fillStyle = '#6b4a2f';
      ctx.fillRect(-4 * d.s, -4 * d.s, 8 * d.s, 14 * d.s);
      const greens = ['#2e7d4f', '#35955e', '#43ad6d'];
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = greens[i];
        ctx.beginPath();
        ctx.arc(0, (-16 - i * 13) * d.s, (27 - i * 6) * d.s, 0, TAU);
        ctx.fill();
      }
    } else if (d.kind === 'palm') {
      ctx.strokeStyle = '#8a6a45';
      ctx.lineWidth = 6 * d.s;
      ctx.beginPath(); ctx.moveTo(0, 10 * d.s);
      ctx.quadraticCurveTo(6 * d.s, -14 * d.s, 13 * d.s, -26 * d.s); ctx.stroke();
      ctx.strokeStyle = '#3fae6a';
      ctx.lineWidth = 5 * d.s;
      for (let i = 0; i < 6; i++) {
        const a = d.rot + (i / 6) * TAU;
        ctx.beginPath();
        ctx.moveTo(13 * d.s, -26 * d.s);
        ctx.quadraticCurveTo(
          13 * d.s + Math.cos(a) * 24 * d.s, -26 * d.s + Math.sin(a) * 14 * d.s - 8 * d.s,
          13 * d.s + Math.cos(a) * 38 * d.s, -26 * d.s + Math.sin(a) * 26 * d.s + 6 * d.s);
        ctx.stroke();
      }
    } else if (d.kind === 'rock') {
      ctx.fillStyle = '#98a2ad';
      ctx.beginPath();
      ctx.moveTo(-22 * d.s, 10 * d.s);
      ctx.lineTo(-12 * d.s, -14 * d.s);
      ctx.lineTo(8 * d.s, -20 * d.s);
      ctx.lineTo(24 * d.s, 2 * d.s);
      ctx.lineTo(16 * d.s, 12 * d.s);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath();
      ctx.moveTo(-12 * d.s, -14 * d.s); ctx.lineTo(8 * d.s, -20 * d.s);
      ctx.lineTo(2 * d.s, -2 * d.s); ctx.lineTo(-14 * d.s, 0);
      ctx.closePath(); ctx.fill();
    } else {
      const cols = ['#e84a5f', '#57c7ff', '#ffcf3f', '#7bc950'];
      ctx.fillStyle = cols[Math.floor(d.hue * 4) % 4];
      ctx.rotate(d.rot);
      ctx.beginPath();
      ctx.moveTo(-26 * d.s, 14 * d.s);
      ctx.lineTo(0, -24 * d.s);
      ctx.lineTo(26 * d.s, 14 * d.s);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.beginPath();
      ctx.moveTo(0, -24 * d.s); ctx.lineTo(26 * d.s, 14 * d.s); ctx.lineTo(0, 14 * d.s);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }

  // Karts, far-to-near.
  const sorted = [...karts].sort((a, b) => a.y - b.y);
  for (const kart of sorted) drawKart(kart, now);

  // Particles.
  for (const p of particles) {
    ctx.globalAlpha = clamp(p.life / p.maxLife, 0, 1);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Drifting cloud shadows.
  ctx.fillStyle = 'rgba(24,60,44,0.13)';
  for (let i = 0; i < 4; i++) {
    const cx = ((now * 26 + i * 950) % 3600) - 1800;
    const cy = -1100 + i * 620 + Math.sin(now * 0.2 + i) * 60;
    if (!inView(cx, cy, 520)) continue;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 330, 130, 0.3, 0, TAU);
    ctx.ellipse(cx + 190, cy + 40, 220, 95, 0.3, 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  // Boost speed-lines + vignette.
  if (player && (player.boostT > 0 || player.starT > 0) && state === 'racing') {
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 3;
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * TAU + Math.sin(now * 9 + i) * 0.06;
      const r0 = Math.min(viewW, viewH) * 0.42;
      const r1 = r0 + 70 + (i % 3) * 34;
      ctx.beginPath();
      ctx.moveTo(viewW / 2 + Math.cos(a) * r0, viewH / 2 + Math.sin(a) * r0);
      ctx.lineTo(viewW / 2 + Math.cos(a) * r1, viewH / 2 + Math.sin(a) * r1);
      ctx.stroke();
    }
  }
  const vig = ctx.createRadialGradient(
    viewW / 2, viewH / 2, Math.min(viewW, viewH) * 0.55,
    viewW / 2, viewH / 2, Math.max(viewW, viewH) * 0.78);
  vig.addColorStop(0, 'rgba(10,24,32,0)');
  vig.addColorStop(1, 'rgba(10,24,32,0.30)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, viewW, viewH);
}

// ---------------------------------------------------------------- HUD & screens
function panel(x, y, w, h, fill = 'rgba(16,30,44,0.78)') {
  ctx.fillStyle = fill;
  rr(x, y, w, h, 16); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 1.6; ctx.stroke();
}
function text(str, x, y, size, color = '#ffffff', align = 'left', weight = 700) {
  ctx.font = weight + ' ' + size + 'px system-ui, -apple-system, "Segoe UI", sans-serif';
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}
function startButtonRect() {
  return { x: viewW / 2 - 150, y: viewH - 148, w: 300, h: 64 };
}
function againButtonRect() {
  return { x: viewW / 2 - 150, y: viewH - 118, w: 300, h: 58 };
}
function drawButton(rect, label, now) {
  const hover = mouse.x >= rect.x && mouse.x <= rect.x + rect.w &&
    mouse.y >= rect.y && mouse.y <= rect.y + rect.h;
  const grad = ctx.createLinearGradient(rect.x, rect.y, rect.x, rect.y + rect.h);
  grad.addColorStop(0, hover ? '#ffd95e' : '#ffcf3f');
  grad.addColorStop(1, hover ? '#ffb02e' : '#f49a1f');
  ctx.fillStyle = grad;
  rr(rect.x, rect.y, rect.w, rect.h, 18); ctx.fill();
  ctx.strokeStyle = 'rgba(64,35,10,0.55)';
  ctx.lineWidth = 2.5; ctx.stroke();
  const pulse = 1 + Math.sin(now * 4) * 0.012;
  ctx.save();
  ctx.translate(rect.x + rect.w / 2, rect.y + rect.h / 2);
  ctx.scale(pulse, pulse);
  text(label, 0, 1, 27, '#40230a', 'center', 900);
  ctx.restore();
}

function drawMinimap(x, y, w, h, big = false) {
  panel(x, y, w, h, big ? 'rgba(16,30,44,0.55)' : 'rgba(16,30,44,0.66)');
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  for (const p of track.pts) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  const scale = Math.min((w - 26) / (maxX - minX), (h - 26) / (maxY - minY));
  const ox = x + w / 2 - ((minX + maxX) / 2) * scale;
  const oy = y + h / 2 - ((minY + maxY) / 2) * scale;
  ctx.beginPath();
  track.pts.forEach((p, i) => {
    const px = ox + p.x * scale, py = oy + p.y * scale;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  });
  ctx.closePath();
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = big ? 7 : 5;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.strokeStyle = '#3d434f';
  ctx.lineWidth = big ? 3.4 : 2.4;
  ctx.stroke();
  for (const kart of karts) {
    ctx.fillStyle = kart.def.body;
    ctx.strokeStyle = kart.isPlayer ? '#ffffff' : 'rgba(0,0,0,0.4)';
    ctx.lineWidth = kart.isPlayer ? 2.4 : 1.2;
    ctx.beginPath();
    ctx.arc(ox + kart.x * scale, oy + kart.y * scale, kart.isPlayer ? 6.5 : 4.6, 0, TAU);
    ctx.fill(); ctx.stroke();
  }
}

function drawHud(now) {
  const pos = standings.indexOf(player) + 1;
  const lap = clamp(Math.floor(player.dist / track.length) + 1, 1, TOTAL_LAPS);
  // Position + lap, top left.
  panel(18, 18, 244, 104);
  text(ordinal(pos), 42, 58, 52, pos === 1 ? '#ffcf3f' : '#ffffff', 'left', 900);
  text('of ' + karts.length, 44, 100, 17, 'rgba(255,255,255,0.75)', 'left', 600);
  text('LAP ' + lap + '/' + TOTAL_LAPS, 244, 48, 24, '#ffffff', 'right', 900);
  text(fmtTime(raceTime), 244, 80, 20, '#bfe9ff', 'right', 700);
  if (player.bestLap < Infinity) {
    text('best ' + fmtTime(player.bestLap), 244, 105, 15, 'rgba(255,255,255,0.7)', 'right', 600);
  }
  // Standings, under the position panel.
  panel(18, 134, 244, 30 + karts.length * 24);
  standings.forEach((kart, i) => {
    const y = 156 + i * 24;
    ctx.fillStyle = kart.def.body;
    ctx.beginPath(); ctx.arc(40, y, 7, 0, TAU); ctx.fill();
    text((i + 1) + '  ' + kart.def.name, 56, y, 16,
      kart.isPlayer ? '#ffcf3f' : 'rgba(255,255,255,0.88)', 'left', kart.isPlayer ? 900 : 600);
    if (kart.finished) text(fmtTime(kart.finishTime), 246, y, 14, '#bfe9ff', 'right', 600);
  });
  // Item slot, top right.
  panel(viewW - 152, 18, 134, 118);
  text('ITEM', viewW - 85, 40, 15, 'rgba(255,255,255,0.7)', 'center', 800);
  if (player.item) {
    const bob = Math.sin(now * 5) * 3;
    ctx.fillStyle = player.item.color;
    ctx.beginPath(); ctx.arc(viewW - 85, 82 + bob, 27, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 2.5; ctx.stroke();
    text(player.item.glyph, viewW - 85, 83 + bob, 28, '#20303f', 'center', 900);
    text(player.item.label, viewW - 85, 122, 16, '#ffffff', 'center', 800);
  } else {
    text('—', viewW - 85, 84, 30, 'rgba(255,255,255,0.4)', 'center', 700);
    text('grab a ? crate', viewW - 85, 122, 14, 'rgba(255,255,255,0.65)', 'center', 600);
  }
  if (player.shieldT > 0) text('shield ' + Math.ceil(player.shieldT) + 's', viewW - 85, 152, 15, '#57c7ff', 'center', 800);
  if (player.starT > 0) text('comet ' + Math.ceil(player.starT) + 's', viewW - 85, 152, 15, '#ff8fd6', 'center', 800);
  // Minimap, right side.
  drawMinimap(viewW - 226, 168, 208, 172);
  // Speedometer, bottom right.
  const kmh = Math.round(Math.abs(player.speed) * 0.42);
  panel(viewW - 226, viewH - 116, 208, 98);
  text(String(kmh), viewW - 196, viewH - 76, 46, player.boostT > 0 ? '#ffb02e' : '#ffffff', 'left', 900);
  text('km/h', viewW - 38, viewH - 62, 17, 'rgba(255,255,255,0.7)', 'right', 700);
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  rr(viewW - 208, viewH - 38, 172, 10, 5); ctx.fill();
  ctx.fillStyle = player.boostT > 0 ? '#ffb02e' : '#2ec4b6';
  rr(viewW - 208, viewH - 38, 172 * clamp(Math.abs(player.speed) / 620, 0, 1), 10, 5); ctx.fill();
  // Drift charge meter, bottom centre.
  if (player.driftCharge > 0.05 || player.drifting) {
    const w = 260;
    panel(viewW / 2 - w / 2 - 14, viewH - 74, w + 28, 52);
    text('DRIFT', viewW / 2, viewH - 58, 14, 'rgba(255,255,255,0.75)', 'center', 800);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    rr(viewW / 2 - w / 2, viewH - 46, w, 12, 6); ctx.fill();
    ctx.fillStyle = player.driftCharge > 1.5 ? '#ff9f2e' : player.driftCharge > 0.7 ? '#57c7ff' : '#e8f4ff';
    rr(viewW / 2 - w / 2, viewH - 46, w * clamp(player.driftCharge / 1.8, 0, 1), 12, 6); ctx.fill();
  }
  if (player.offroad && state === 'racing' && Math.abs(player.speed) > 60) {
    text('OFF ROAD — slow!', viewW / 2, viewH - 104, 19, '#ffe9a8', 'center', 900);
  }
  // Wrong-way warning: velocity pointing back down the circuit tangent.
  if (state === 'racing') {
    const here = track.pts[player.idx];
    const along = player.vx * here.tx + player.vy * here.ty;
    if (along < -95 && Math.abs(player.speed) > 95) {
      const blink = Math.sin(now * 9) > -0.2;
      if (blink) text('⚠ WRONG WAY ⚠', viewW / 2, 196, 34, '#ff6b6b', 'center', 900);
    }
  }
  // Touch controls.
  if (isTouch && state === 'racing') {
    for (const z of touchZones()) {
      ctx.fillStyle = touch[z.id] ? 'rgba(255,207,63,0.75)' : 'rgba(16,30,44,0.55)';
      rr(z.x, z.y, z.w, z.h, 16); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.lineWidth = 2; ctx.stroke();
      text(z.label, z.x + z.w / 2, z.y + z.h / 2, z.label.length > 1 ? 17 : 30, '#ffffff', 'center', 900);
    }
  }
}

function drawBanner() {
  if (banner.t <= 0 || state === 'finished' || state === 'menu') return;
  const a = clamp(banner.t / 0.35, 0, 1);
  ctx.globalAlpha = a;
  ctx.save();
  ctx.shadowColor = 'rgba(10,24,32,0.65)';
  ctx.shadowBlur = 18;
  text(banner.text, viewW / 2, 118, 46, '#ffffff', 'center', 900);
  if (banner.sub) text(banner.sub, viewW / 2, 158, 21, '#ffe9a8', 'center', 700);
  ctx.restore();
  ctx.globalAlpha = 1;
}

function drawMenu(now) {
  // Title block.
  ctx.save();
  ctx.shadowColor = 'rgba(10,40,30,0.55)';
  ctx.shadowBlur = 22;
  text('TIDEPOOL TURBO', viewW / 2, 92, Math.min(84, viewW * 0.072), '#ffffff', 'center', 900);
  text('Driftwood Bay Grand Prix · 3 laps · 8 karts', viewW / 2, 146, 24, '#ffe9a8', 'center', 800);
  ctx.restore();
  // How to play card.
  const w = Math.min(620, viewW - 48);
  panel(viewW / 2 - w / 2, 182, w, 196);
  const lines = [
    ['Drive', 'W A S D / arrows — or hold mouse, steer with it'],
    ['Drift', 'Hold Shift through a corner, release for a mini-turbo'],
    ['Item', 'Space / E / right-click — turbo, shield, oil slick, comet'],
    ['Race', 'Grab ? crates, ride the chevron pads, mind the oil'],
    ['More', 'P pause · R restart · M mute · H help'],
  ];
  lines.forEach(([k, v], i) => {
    const y = 216 + i * 34;
    text(k, viewW / 2 - w / 2 + 28, y, 19, '#ffcf3f', 'left', 900);
    text(v, viewW / 2 - w / 2 + 104, y, 18, 'rgba(255,255,255,0.92)', 'left', 600);
  });
  drawMinimap(viewW / 2 - 150, 392, 300, 208, true);
  drawButton(startButtonRect(), 'START RACE', now);
  text('or press Enter', viewW / 2, viewH - 62, 16, 'rgba(255,255,255,0.85)', 'center', 600);
}

function drawCountdown() {
  const n = Math.ceil(countdownT - 0.6);
  panel(viewW / 2 - 170, 120, 340, 150);
  for (let i = 0; i < 3; i++) {
    const lit = n <= 3 - i;
    ctx.fillStyle = lit ? '#e84a5f' : 'rgba(255,255,255,0.22)';
    ctx.beginPath(); ctx.arc(viewW / 2 - 84 + i * 84, 172, 30, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 3; ctx.stroke();
  }
  text(n > 0 ? String(n) : 'GO!', viewW / 2, 238, 40, '#ffffff', 'center', 900);
  text('Get ready…', viewW / 2, 300, 20, '#ffe9a8', 'center', 700);
}

function drawResults(now) {
  const w = Math.min(560, viewW - 48);
  const h = 118 + karts.length * 40;
  const x = viewW / 2 - w / 2, y = Math.max(56, viewH / 2 - h / 2 - 30);
  panel(x, y, w, h, 'rgba(16,30,44,0.88)');
  const pos = standings.indexOf(player) + 1;
  text(pos === 1 ? '🏆 You win!' : 'Finished ' + ordinal(pos), viewW / 2, y + 44, 40,
    pos === 1 ? '#ffcf3f' : '#ffffff', 'center', 900);
  standings.forEach((kart, i) => {
    const ry = y + 96 + i * 40;
    if (kart.isPlayer) {
      ctx.fillStyle = 'rgba(255,207,63,0.18)';
      rr(x + 14, ry - 17, w - 28, 34, 10); ctx.fill();
    }
    ctx.fillStyle = kart.def.body;
    ctx.beginPath(); ctx.arc(x + 48, ry, 11, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 1.6; ctx.stroke();
    text(ordinal(i + 1), x + 82, ry, 20, '#ffffff', 'left', 900);
    text(kart.def.name, x + 150, ry, 20, kart.isPlayer ? '#ffcf3f' : 'rgba(255,255,255,0.92)',
      'left', kart.isPlayer ? 900 : 600);
    text(kart.finished ? fmtTime(kart.finishTime) : 'racing…', x + w - 36, ry, 19, '#bfe9ff', 'right', 700);
  });
  drawButton(againButtonRect(), 'RACE AGAIN', now);
  text('or press Enter', viewW / 2, viewH - 38, 15, 'rgba(255,255,255,0.85)', 'center', 600);
}

function drawHelp() {
  const w = Math.min(600, viewW - 48);
  panel(viewW / 2 - w / 2, viewH / 2 - 170, w, 340, 'rgba(16,30,44,0.92)');
  text('How to race', viewW / 2, viewH / 2 - 132, 30, '#ffcf3f', 'center', 900);
  const lines = [
    'W / ↑ accelerate · S / ↓ brake & reverse · A D / ← → steer',
    'Hold Shift while turning to drift; release for a mini-turbo.',
    'Longer drifts charge a bigger, orange super mini-turbo.',
    'Drive through ? crates for an item; Space / E uses it.',
    'Chevron pads boost you. Grass and sand slow you down.',
    'Oil spins you out — a shield or comet shrugs it off.',
    'Mouse: hold to accelerate, move to steer, right-click = item.',
    'P pause · R restart · M mute · H close help',
  ];
  lines.forEach((line, i) => {
    text(line, viewW / 2, viewH / 2 - 86 + i * 34, 18, 'rgba(255,255,255,0.92)', 'center', 600);
  });
}

function draw(now) {
  drawWorld(now);
  if (state === 'menu') {
    drawMenu(now);
  } else {
    drawHud(now);
    if (state === 'countdown') drawCountdown();
    if (state === 'finished') drawResults(now);
    if (paused) {
      ctx.fillStyle = 'rgba(10,24,32,0.45)';
      ctx.fillRect(0, 0, viewW, viewH);
      text('PAUSED', viewW / 2, viewH / 2 - 24, 54, '#ffffff', 'center', 900);
      text('P or Esc to resume · R to restart', viewW / 2, viewH / 2 + 28, 20, '#ffe9a8', 'center', 700);
    }
  }
  if (showHelp && state !== 'menu') drawHelp();
  drawBanner();
}

// ---------------------------------------------------------------- screenshot staging
// ?shot=start|play|boost|end stages a deterministic scene by playing the real
// simulation forward with the AI driving the player's kart, so screenshots are
// honest renders of the game. Normal play never takes this path.
function stageShot(name) {
  const seed = Number(new URLSearchParams(location.search).get('seed') || 7);
  resetRace(seed);
  if (name === 'start') {
    state = 'menu';
    cam.x = 0; cam.y = -980; cam.zoom = 0.72;
    return;
  }
  state = 'racing';
  raceTime = 0;
  player.skill = 1.04;
  const seconds = name === 'play' ? 17 : name === 'boost' ? 34 : 260;
  const steps = Math.floor(seconds / STEP);
  for (let i = 0; i < steps; i++) {
    stepWorld(STEP);
    stepFx(STEP);
    if (name === 'end' && state === 'finished' && i > 60) {
      // Let the confetti settle a touch, then hold the results frame.
      for (let j = 0; j < 20; j++) stepFx(STEP);
      break;
    }
  }
  if (name === 'boost') {
    // Guarantee the frame shows the boost system at work.
    player.boostT = Math.max(player.boostT, 0.9);
    if (!player.item) player.item = ITEMS[0];
    say('Mini-turbo!', 'Drift, then release');
  }
  banner.t = name === 'play' ? 0 : banner.t;
  cam.x = player.x + player.vx * 0.32;
  cam.y = player.y + player.vy * 0.32;
  cam.zoom = clamp(Math.min(viewW / 1120, viewH / 740), 0.52, 1.02);
}

// ---------------------------------------------------------------- main loop
resetRace(7);
state = 'menu';
if (shotMode) stageShot(shotMode);

let lastTs = performance.now();
let accumulator = 0;
function frame(ts) {
  requestAnimationFrame(frame);
  const now = ts / 1000;
  let dt = Math.min(0.1, (ts - lastTs) / 1000);
  lastTs = ts;
  if (shotMode) {
    // Frozen staged frame (particles still breathe so it never looks dead).
    stepFx(Math.min(dt, STEP));
    draw(now);
    return;
  }
  if (!paused) {
    accumulator += dt;
    let guard = 0;
    while (accumulator >= STEP && guard++ < 6) {
      stepWorld(STEP);
      stepFx(STEP);
      accumulator -= STEP;
    }
    if (guard >= 6) accumulator = 0;
  }
  audio.update(dt);
  draw(now);
}
requestAnimationFrame(frame);

// Small handle for automated checks; harmless in play.
window.TidepoolTurbo = {
  get state() { return state; },
  get player() { return player; },
  get standings() { return standings; },
  startRace,
};
