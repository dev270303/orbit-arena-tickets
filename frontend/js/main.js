import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { DEFAULT_TIERS, buildSections, rowSeatOf } from './layout.js';
import { buildEnvironment, buildSeats, buildSectionHits, createSeatGeometry, sectionFrame } from './stadium.js';
import { buildCrowd, createCrowdMaterial, createPersonGeometry, crowdTime, updateCrowd } from './crowd.js';
import { createLiveApi, createDemoApi } from './api.js';

// Refuse to run inside someone else's frame (clickjacking protection; GitHub Pages can't send X-Frame-Options).
if (window.top !== window.self) {
  document.documentElement.innerHTML = '';
  throw new Error('Framing is not allowed');
}

const CFG = window.APP_CONFIG || {};
const MAX_SEATS = 6;
const POLL_MS = 15000;
const OVERVIEW = { pos: new THREE.Vector3(0, 135, 165), target: new THREE.Vector3(0, 0, 0) };
const isTouch = window.matchMedia('(pointer: coarse)').matches;

// On tall/portrait screens, view from behind a goal and pull back so the whole bowl fits.
function updateOverviewPos() {
  const aspect = window.innerWidth / window.innerHeight;
  if (aspect < 1) {
    const k = Math.min(1.8, 0.85 / aspect);
    OVERVIEW.pos.set(150 * k, 150 * k, 0.01);
  } else {
    const k = aspect < 1.4 ? 1.25 : 1;
    OVERVIEW.pos.set(0, 135 * k, 165 * k);
  }
}
updateOverviewPos();

const COL = {
  seat1: new THREE.Color(0x1f4fa8), // real seat colours
  seat2: new THREE.Color(0x1a4392),
  free: new THREE.Color().setRGB(0.25, 1.15, 0.85),
  taken: new THREE.Color(0x102029),
  freeFocus: new THREE.Color().setRGB(0.35, 1.55, 1.1),
  takenFocus: new THREE.Color(0x0d1c20),
  selected: new THREE.Color().setRGB(2.8, 1.8, 0.3),
  hover: new THREE.Color().setRGB(2.4, 2.4, 2.4),
};

const $ = (id) => document.getElementById(id);
const ui = {
  canvas: $('scene'), tooltip: $('tooltip'), hint: $('hint'),
  bigNum: $('bigNum'), infoTitle: $('infoTitle'), infoSub: $('infoSub'), chips: $('chips'),
  backBtn: $('backBtn'), viewBtn: $('viewBtn'), buyBtn: $('buyBtn'),
  loader: $('loader'), loaderMsg: $('loaderMsg'), demoBtn: $('demoBtn'), modeBadge: $('modeBadge'),
  matchName: $('matchName'), matchMeta: $('matchMeta'),
  modal: $('modal'), checkoutView: $('checkoutView'), successView: $('successView'),
  countdown: $('countdown'), summary: $('summary'), totalAmt: $('totalAmt'),
  form: $('checkoutForm'), nameInput: $('nameInput'), emailInput: $('emailInput'),
  payBtn: $('payBtn'), cancelBtn: $('cancelBtn'), doneBtn: $('doneBtn'),
  ticketCode: $('ticketCode'), ticketSeats: $('ticketSeats'), ticketName: $('ticketName'), ticketTotal: $('ticketTotal'),
  toast: $('toast'), availBtn: $('availBtn'), turnstileBox: $('turnstileBox'),
};

const state = {
  api: null,
  mode: 'overview', // overview | section | seatview
  sections: [],
  byCode: new Map(),
  status: {},
  focused: null,
  hoverSection: null,
  hoverSeat: null,
  selection: new Map(), // key "code|index" -> { code, index, row, seat, price }
  hold: null,
  holdTimer: null,
  event: null,
  tween: null,
  showAvail: false,
};

const rupees = (n) => '₹' + Number(n).toLocaleString('en-IN');
const tierName = (t) => (t === 1 ? 'Lower tier' : 'Upper tier');

/* ------------------------------------------------------------------ */
/* Scene                                                               */
/* ------------------------------------------------------------------ */
const isSmall = Math.min(window.innerWidth, window.innerHeight) < 700;
const renderer = new THREE.WebGLRenderer({ canvas: ui.canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, isSmall ? 1.5 : 1.75));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x060a10);
scene.fog = new THREE.FogExp2(0x0a1220, 0.0017);

const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 4000);
camera.position.set(0, 300, 460);

const controls = new OrbitControls(camera, ui.canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.enablePan = false;
controls.autoRotateSpeed = 0.35;
controls.addEventListener('start', () => { controls.autoRotate = false; });

// Floodlit night: soft sky fill + four lights from the roof corners
scene.add(new THREE.HemisphereLight(0x9cbcff, 0x0a0e14, 0.75));
for (const [x, z] of [[70, 50], [-70, 50], [70, -50], [-70, -50]]) {
  const l = new THREE.DirectionalLight(0xfff4e6, 0.62);
  l.position.set(x, 60, z);
  scene.add(l);
}
scene.add(new THREE.AmbientLight(0xffffff, 0.12));

const rt = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, rt);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth / 2, window.innerHeight / 2), 0.7, 0.5, 0.85);
composer.addPass(bloom);
composer.addPass(new OutputPass());

let hitMeshes = [];

function applyControls(mode) {
  controls.rotateSpeed = 1;
  controls.enableZoom = true;
  controls.minPolarAngle = 0;
  if (mode === 'overview') {
    controls.minDistance = 60; controls.maxDistance = 520; controls.maxPolarAngle = 1.38;
  } else if (mode === 'section') {
    controls.minDistance = 5; controls.maxDistance = 90; controls.maxPolarAngle = 1.5;
  } else {
    // First-person look-around from the seat
    controls.minDistance = 0; controls.maxDistance = Infinity;
    controls.enableZoom = false; controls.rotateSpeed = -0.35;
    controls.minPolarAngle = 0.35; controls.maxPolarAngle = 2.2;
  }
}

/* Smooth camera flight (position + look-at target together) */
function flyTo(pos, target, { duration = 1600, done } = {}) {
  if (state.tween) cancelAnimationFrame(state.tween);
  controls.enabled = false;
  const p0 = camera.position.clone();
  const t0 = controls.target.clone();
  const start = performance.now();
  const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const step = (now) => {
    const k = Math.min(1, (now - start) / duration);
    const e = ease(k);
    camera.position.lerpVectors(p0, pos, e);
    controls.target.lerpVectors(t0, target, e);
    camera.lookAt(controls.target);
    if (k < 1) {
      state.tween = requestAnimationFrame(step);
    } else {
      state.tween = null;
      controls.enabled = true;
      controls.update();
      if (done) done();
    }
  };
  state.tween = requestAnimationFrame(step);
}

/* ------------------------------------------------------------------ */
/* Seat colours                                                        */
/* ------------------------------------------------------------------ */
const tmpColor = new THREE.Color();
function paintSection(s) {
  const str = state.status[s.code] || '';
  const focused = state.focused === s;
  const avail = focused || state.showAvail;
  const real = s.tier === 1 ? COL.seat1 : COL.seat2;
  let free = 0;
  for (let i = 0; i < s.total; i++) {
    const st = str[i] || 'A';
    const mine = state.selection.has(s.code + '|' + i);
    if (st === 'A' || mine) free++;
    if (mine) tmpColor.copy(COL.selected);
    else if (state.hoverSeat && state.hoverSeat.s === s && state.hoverSeat.i === i) tmpColor.copy(COL.hover);
    else if (st === 'A') tmpColor.copy(focused ? COL.freeFocus : avail ? COL.free : real);
    else tmpColor.copy(focused ? COL.takenFocus : avail ? COL.taken : real);
    s.mesh.setColorAt(i, tmpColor);
  }
  s.mesh.instanceColor.needsUpdate = true;
  s.free = free;
  // Sold seats have a fan sitting in them
  updateCrowd(s, (i) => str[i] === 'S' && !state.selection.has(s.code + '|' + i));
}
const paintAll = () => state.sections.forEach(paintSection);

/* ------------------------------------------------------------------ */
/* UI                                                                  */
/* ------------------------------------------------------------------ */
let toastTimer;
function toast(msg, ms = 3500) {
  ui.toast.textContent = msg;
  ui.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { ui.toast.hidden = true; }, ms);
}

function selectionTotal() {
  let t = 0;
  for (const x of state.selection.values()) t += x.price;
  return t;
}

function updateBar() {
  const s = state.focused;
  if (state.mode === 'overview' || !s) {
    ui.bigNum.textContent = '';
    ui.infoTitle.textContent = 'Pick a section';
    const free = state.sections.reduce((n, x) => n + (x.free || 0), 0);
    ui.infoSub.textContent = state.sections.length ? `${free.toLocaleString('en-IN')} seats available · from ${rupees(Math.min(...state.sections.map((x) => x.price)))}` : 'Loading seats…';
    ui.hint.textContent = isTouch ? 'Drag to orbit · pinch to zoom · tap a section' : 'Drag to orbit · scroll to zoom · click a section';
  } else {
    ui.bigNum.textContent = s.code;
    ui.infoTitle.textContent = `${tierName(s.tier)} · ${rupees(s.price)} per seat`;
    ui.infoSub.textContent = `${s.free} of ${s.total} seats free`;
    ui.hint.textContent = state.mode === 'seatview'
      ? 'Drag to look around · Esc to go back'
      : isTouch ? `Tap glowing seats to select (max ${MAX_SEATS})` : `Click glowing seats to select (max ${MAX_SEATS}) · Esc for stadium`;
  }

  ui.chips.innerHTML = '';
  for (const [key, x] of state.selection) {
    const b = document.createElement('button');
    b.className = 'chip';
    b.title = 'Remove';
    b.textContent = `${x.code} · R${x.row} · S${x.seat} ✕`;
    b.onclick = () => {
      if (state.hold) return toast('Finish or cancel checkout first.');
      state.selection.delete(key);
      paintSection(state.byCode.get(x.code));
      updateBar();
    };
    ui.chips.appendChild(b);
  }

  const n = state.selection.size;
  ui.buyBtn.disabled = n === 0 || !!state.hold;
  ui.buyBtn.textContent = n ? `Buy ${n} ticket${n > 1 ? 's' : ''} · ${rupees(selectionTotal())}` : 'Select seats';
  ui.backBtn.hidden = state.mode === 'overview';
  ui.backBtn.textContent = state.mode === 'seatview' ? '← Back to section' : '← Stadium';
  ui.viewBtn.hidden = state.mode !== 'section' || n === 0;
}

function showTooltip(html, ev) {
  ui.tooltip.innerHTML = html;
  ui.tooltip.hidden = false;
  const x = Math.min(ev.clientX + 16, window.innerWidth - ui.tooltip.offsetWidth - 8);
  const y = Math.min(ev.clientY + 16, window.innerHeight - ui.tooltip.offsetHeight - 8);
  ui.tooltip.style.transform = `translate(${x}px, ${y}px)`;
}
const hideTooltip = () => { ui.tooltip.hidden = true; };

/* ------------------------------------------------------------------ */
/* Navigation                                                          */
/* ------------------------------------------------------------------ */
function setHoverSection(s) {
  if (state.hoverSection === s) return;
  if (state.hoverSection) state.hoverSection.hit.material.opacity = 0;
  state.hoverSection = s;
  if (s && s !== state.focused) s.hit.material.opacity = 0.16;
}

function setHoverSeat(h) {
  const prev = state.hoverSeat;
  if (prev && h && prev.s === h.s && prev.i === h.i) return;
  state.hoverSeat = h;
  if (prev) paintSection(prev.s);
  if (h && h.s !== prev?.s) paintSection(h.s);
}

function focusSection(s) {
  const prev = state.focused;
  state.focused = s;
  state.mode = 'section';
  controls.autoRotate = false;
  setHoverSection(null);
  setHoverSeat(null);
  hideTooltip();
  if (prev && prev !== s) paintSection(prev);
  paintSection(s);
  const { center, normal } = sectionFrame(s);
  const pos = center.clone().addScaledVector(normal, -30).add(new THREE.Vector3(0, 11, 0));
  applyControls('section');
  flyTo(pos, center);
  updateBar();
}

function backToOverview() {
  const prev = state.focused;
  state.focused = null;
  state.mode = 'overview';
  setHoverSeat(null);
  if (prev) paintSection(prev);
  applyControls('overview');
  flyTo(OVERVIEW.pos, OVERVIEW.target, { duration: 1800 });
  updateBar();
}

function viewFromSeat() {
  const last = [...state.selection.values()].pop();
  if (!last) return;
  const s = state.byCode.get(last.code);
  if (state.focused !== s) { state.focused = s; paintAll(); }
  const info = s.seatInfo[last.index];
  const eye = new THREE.Vector3(info.x - info.nx * 0.1, info.y + 1.2, info.z - info.nz * 0.1);
  const look = new THREE.Vector3(0, 0, 0).sub(eye).normalize();
  const target = eye.clone().addScaledVector(look, 0.6);
  state.mode = 'seatview';
  setHoverSeat(null);
  hideTooltip();
  applyControls('seatview');
  flyTo(eye, target, { duration: 2200 });
  updateBar();
}

function goBack() {
  if (state.mode === 'seatview') focusSection(state.focused);
  else if (state.mode === 'section') backToOverview();
}

/* ------------------------------------------------------------------ */
/* Picking                                                             */
/* ------------------------------------------------------------------ */
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();

function pick(ev) {
  const r = ui.canvas.getBoundingClientRect();
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  if (state.mode === 'seatview') return null;
  if (state.mode === 'section' && state.focused) {
    const hit = raycaster.intersectObject(state.focused.mesh, false)[0];
    if (hit) return { type: 'seat', s: state.focused, i: hit.instanceId };
  }
  const h = raycaster.intersectObjects(hitMeshes, false)[0];
  if (h) return { type: 'section', s: h.object.userData.section };
  return null;
}

function seatLabel(s, i) {
  const { row, seat } = rowSeatOf(s, i);
  return { row, seat };
}

function onHover(ev) {
  if (state.tween || !state.sections.length) return;
  const p = pick(ev);
  if (p?.type === 'seat') {
    setHoverSection(null);
    const st = (state.status[p.s.code] || '')[p.i] || 'A';
    const mine = state.selection.has(p.s.code + '|' + p.i);
    const { row, seat } = seatLabel(p.s, p.i);
    setHoverSeat(st === 'A' && !mine ? p : null);
    showTooltip(`<b>Row ${row} · Seat ${seat}</b><span>${mine ? 'Your pick — click to remove' : st === 'A' ? rupees(p.s.price) : 'Taken'}</span>`, ev);
    ui.canvas.style.cursor = st === 'A' || mine ? 'pointer' : 'not-allowed';
  } else if (p?.type === 'section') {
    setHoverSeat(null);
    setHoverSection(p.s);
    showTooltip(`<b>Section ${p.s.code}</b><span>${tierName(p.s.tier)} · ${p.s.free} free · ${rupees(p.s.price)}</span>`, ev);
    ui.canvas.style.cursor = 'pointer';
  } else {
    setHoverSeat(null);
    setHoverSection(null);
    hideTooltip();
    ui.canvas.style.cursor = '';
  }
}

function toggleSeat(s, i) {
  if (state.hold) return toast('Finish or cancel checkout first.');
  const key = s.code + '|' + i;
  if (state.selection.has(key)) {
    state.selection.delete(key);
  } else {
    if ((state.status[s.code] || '')[i] !== 'A') return toast('That seat is already taken.');
    if (state.selection.size >= MAX_SEATS) return toast(`You can pick up to ${MAX_SEATS} seats.`);
    const { row, seat } = rowSeatOf(s, i);
    state.selection.set(key, { code: s.code, index: i, row, seat, price: s.price });
  }
  state.hoverSeat = null;
  paintSection(s);
  updateBar();
}

function onClick(ev) {
  if (state.tween || !state.sections.length) return;
  const p = pick(ev);
  if (!p) return;
  if (p.type === 'seat') toggleSeat(p.s, p.i);
  else if (p.type === 'section' && p.s !== state.focused) focusSection(p.s);
}

let down = null;
ui.canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
ui.canvas.addEventListener('pointerup', (e) => {
  if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) onClick(e);
  down = null;
});
ui.canvas.addEventListener('pointermove', (e) => {
  if (down && e.buttons) { hideTooltip(); return; }
  if (e.pointerType === 'mouse') onHover(e);
});
ui.canvas.addEventListener('pointerleave', () => { hideTooltip(); setHoverSection(null); setHoverSeat(null); });
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ui.modal.hidden) goBack(); });
ui.backBtn.onclick = goBack;
ui.availBtn.onclick = () => {
  state.showAvail = !state.showAvail;
  ui.availBtn.setAttribute('aria-pressed', String(state.showAvail));
  ui.availBtn.textContent = state.showAvail ? 'Hide availability' : 'Show availability';
  paintAll();
};
ui.viewBtn.onclick = viewFromSeat;

/* ------------------------------------------------------------------ */
/* Data                                                                */
/* ------------------------------------------------------------------ */
async function refreshStatus() {
  if (!state.api) return;
  try {
    const res = await state.api.status();
    for (const s of state.sections) if (res.sections[s.code]) state.status[s.code] = res.sections[s.code];
    if (!state.hold) {
      let lost = 0;
      for (const [k, x] of state.selection) {
        if ((state.status[x.code] || '')[x.index] !== 'A') { state.selection.delete(k); lost++; }
      }
      if (lost) toast(`${lost} of your picked seat${lost > 1 ? 's were' : ' was'} just taken by someone else.`);
    }
    paintAll();
    updateBar();
  } catch (e) {
    console.warn('Status refresh failed', e);
  }
}

function connect() {
  const raw = (CFG.API_BASE || '').trim();
  // 'self' = the API is on this same website under /api (e.g. the Oracle Cloud setup)
  const base = raw === 'self' ? window.location.origin : raw.replace(/\/$/, '');
  if (!base) {
    const demo = createDemoApi();
    return demo.event().then((data) => ({ api: demo, data }));
  }
  const live = createLiveApi(base);
  return new Promise((resolve) => {
    let done = false;
    const finish = (api, data, note) => {
      if (done) return;
      done = true;
      clearTimeout(slow);
      if (note) setTimeout(() => toast(note, 6000), 500);
      resolve({ api, data });
    };
    const useDemo = (note) => { const d = createDemoApi(); d.event().then((data) => finish(d, data, note)); };
    const slow = setTimeout(() => {
      ui.loaderMsg.innerHTML = 'Waking up the ticket server…<small>Free hosting sleeps when idle — this can take up to a minute.</small>';
      ui.demoBtn.hidden = false;
    }, 2500);
    ui.demoBtn.onclick = () => useDemo();
    live.event()
      .then((data) => finish(live, data))
      .catch((e) => { console.warn(e); useDemo('Could not reach the ticket server — showing demo mode.'); });
  });
}

/* ------------------------------------------------------------------ */
/* Checkout                                                            */
/* ------------------------------------------------------------------ */
/* Cloudflare Turnstile (bot check) — only used when a site key is configured */
let turnstileReady = null;
let turnstileWidget = null;
let turnstilePending = null;
function loadTurnstile() {
  if (turnstileReady) return turnstileReady;
  turnstileReady = new Promise((resolve, reject) => {
    const sc = document.createElement('script');
    sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    sc.async = true;
    sc.onload = () => resolve();
    sc.onerror = () => { turnstileReady = null; reject(new Error('Could not load the bot check. Check your connection.')); };
    document.head.appendChild(sc);
  });
  return turnstileReady;
}
async function getBotToken() {
  const key = (CFG.TURNSTILE_SITE_KEY || '').trim();
  if (!key || state.api.mode !== 'live') return undefined;
  await loadTurnstile();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { turnstilePending = null; ui.turnstileBox.hidden = true; reject(new Error('Bot check timed out. Please try again.')); }, 90000);
    turnstilePending = {
      resolve: (t) => { clearTimeout(timer); ui.turnstileBox.hidden = true; resolve(t); },
      reject: (e) => { clearTimeout(timer); ui.turnstileBox.hidden = true; reject(e); },
    };
    ui.turnstileBox.hidden = false;
    if (turnstileWidget === null) {
      turnstileWidget = window.turnstile.render('#turnstileWidget', {
        sitekey: key,
        action: 'hold',
        execution: 'execute',
        appearance: 'interaction-only',
        callback: (t) => turnstilePending?.resolve(t),
        'error-callback': () => turnstilePending?.reject(new Error('Bot check failed. Please try again.')),
      });
    } else {
      window.turnstile.reset(turnstileWidget);
    }
    window.turnstile.execute(turnstileWidget);
  });
}

function seatsPayload() {
  return [...state.selection.values()].map((x) => ({ section: x.code, row: x.row, seat: x.seat }));
}

async function startCheckout() {
  if (!state.selection.size || state.hold) return;
  ui.buyBtn.disabled = true;
  ui.buyBtn.textContent = 'Holding seats…';
  try {
    const botToken = await getBotToken();
    const res = await state.api.hold(seatsPayload(), botToken);
    state.hold = res;
    openCheckout();
  } catch (e) {
    if (e.status === 409 && e.body?.unavailable) {
      for (const u of e.body.unavailable) {
        const s = state.byCode.get(u.section);
        for (const [k, x] of state.selection) if (x.code === u.section && x.row === u.row && x.seat === u.seat) state.selection.delete(k);
        if (s) paintSection(s);
      }
      await refreshStatus();
    }
    toast(e.message || 'Could not hold seats. Try again.');
  } finally {
    updateBar();
  }
}

function openCheckout() {
  ui.summary.innerHTML = '';
  for (const x of state.selection.values()) {
    const li = document.createElement('li');
    li.innerHTML = `<span>Section ${x.code} · Row ${x.row} · Seat ${x.seat}</span><b>${rupees(x.price)}</b>`;
    ui.summary.appendChild(li);
  }
  ui.totalAmt.textContent = rupees(state.hold.total ?? selectionTotal());
  ui.payBtn.textContent = `Pay ${rupees(state.hold.total ?? selectionTotal())}`;
  ui.payBtn.disabled = false;
  ui.checkoutView.hidden = false;
  ui.successView.hidden = true;
  ui.modal.hidden = false;
  tickCountdown();
  state.holdTimer = setInterval(tickCountdown, 1000);
  setTimeout(() => ui.nameInput.focus(), 50);
}

function tickCountdown() {
  if (!state.hold) return;
  const left = Math.max(0, state.hold.expiresAt - Date.now());
  const m = Math.floor(left / 60000);
  const s = Math.floor((left % 60000) / 1000);
  ui.countdown.textContent = `${m}:${String(s).padStart(2, '0')}`;
  if (left <= 0) {
    closeCheckout();
    toast('Your hold expired. Please pick your seats again.');
    refreshStatus();
  }
}

function closeCheckout() {
  clearInterval(state.holdTimer);
  state.hold = null;
  ui.modal.hidden = true;
  updateBar();
}

ui.buyBtn.onclick = startCheckout;
ui.cancelBtn.onclick = () => {
  const token = state.hold?.holdToken;
  closeCheckout();
  if (token) state.api.release(token).catch(() => {}).finally(refreshStatus);
};
ui.form.onsubmit = async (e) => {
  e.preventDefault();
  if (!state.hold) return;
  ui.payBtn.disabled = true;
  ui.payBtn.textContent = 'Processing…';
  try {
    const booking = await state.api.book(state.hold.holdToken, ui.nameInput.value.trim(), ui.emailInput.value.trim());
    clearInterval(state.holdTimer);
    for (const x of state.selection.values()) {
      const str = state.status[x.code] || '';
      state.status[x.code] = str.slice(0, x.index) + 'S' + str.slice(x.index + 1);
    }
    const touched = new Set([...state.selection.values()].map((x) => x.code));
    state.selection.clear();
    state.hold = null;
    touched.forEach((c) => paintSection(state.byCode.get(c)));
    ui.ticketCode.textContent = booking.code;
    ui.ticketName.textContent = booking.name;
    ui.ticketTotal.textContent = rupees(booking.total);
    ui.ticketSeats.innerHTML = '';
    for (const x of booking.seats) {
      const li = document.createElement('li');
      li.textContent = `Section ${x.section} · Row ${x.row} · Seat ${x.seat}`;
      ui.ticketSeats.appendChild(li);
    }
    ui.checkoutView.hidden = true;
    ui.successView.hidden = false;
    updateBar();
  } catch (err) {
    ui.payBtn.disabled = false;
    ui.payBtn.textContent = `Pay ${rupees(state.hold?.total ?? selectionTotal())}`;
    toast(err.message || 'Payment failed. Try again.');
    if (err.status === 410) { closeCheckout(); refreshStatus(); }
  }
};
ui.doneBtn.onclick = () => { ui.modal.hidden = true; refreshStatus(); };

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
  bloom.resolution.set(w / 2, h / 2);
  updateOverviewPos();
}
window.addEventListener('resize', resize);

let env = null;
const clock = new THREE.Clock();
function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), 0.1);
  crowdTime.value += dt;
  if (env) env.update(dt);
  if (!state.tween) controls.update();
  composer.render();
}

function renderEvent(ev, mode) {
  ui.matchName.textContent = `${ev.homeTeam} vs ${ev.awayTeam}`;
  const when = new Date(ev.kickoff);
  const fmt = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
  ui.matchMeta.textContent = `${fmt.format(when)} · ${ev.competition}`;
  ui.modeBadge.textContent = mode === 'live' ? 'LIVE' : 'DEMO';
  ui.modeBadge.className = 'badge ' + mode;
  ui.modeBadge.title = mode === 'live' ? 'Connected to the ticket server' : 'Demo mode — bookings stay in your browser';
  document.title = `${ev.venue} · ${ev.homeTeam} vs ${ev.awayTeam}`;
}

async function boot() {
  applyControls('overview');
  controls.target.copy(OVERVIEW.target);
  // Draw the empty bowl right away so there's something to look at while the server wakes up.
  env = buildEnvironment(renderer, DEFAULT_TIERS);
  scene.add(env.group);
  loop();

  const { api, data } = await connect();
  state.api = api;
  state.event = data.event;
  renderEvent(data.event, api.mode);

  const prices = Object.fromEntries((data.sections || []).map((s) => [s.code, s.price]));
  state.sections = buildSections(data.tiers, prices);
  state.sections.forEach((s) => state.byCode.set(s.code, s));
  const seatMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  scene.add(buildSeats(state.sections, createSeatGeometry(), seatMat));
  scene.add(buildCrowd(state.sections, createPersonGeometry(), createCrowdMaterial()));
  scene.add(buildSectionHits(state.sections));
  hitMeshes = state.sections.map((s) => s.hit);

  await refreshStatus();
  ui.loader.classList.add('gone');
  setTimeout(() => { ui.loader.hidden = true; }, 600);
  flyTo(OVERVIEW.pos, OVERVIEW.target, { duration: 2600, done: () => { controls.autoRotate = true; } });
  updateBar();

  setInterval(() => { if (!document.hidden) refreshStatus(); }, POLL_MS);
  window.addEventListener('pagehide', () => {
    if (state.hold) api.release(state.hold.holdToken, { keepalive: true }).catch(() => {});
  });
}

boot().catch((e) => {
  console.error(e);
  ui.loaderMsg.textContent = 'Something went wrong loading the stadium. Please refresh.';
});

// Handy for debugging in the browser console
if (CFG.DEBUG) window.__arena = { state, camera, controls, focusSection, viewFromSeat, backToOverview };
