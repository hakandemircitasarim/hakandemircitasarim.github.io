import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const DEG = Math.PI / 180;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const nf1 = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 });
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ------------------------------------------------------------------ *
 * Values measured on the model (metres unless noted).
 * ------------------------------------------------------------------ */
const M = {
  pistonRest: 0.0710,                  // visible chrome piston length at the lowest setting
  tubeRest: { R: 0.0440, L: 0.04429 }, // armrest inner tube length at the lowest setting
  backUpright: 96,                     // deg, backrest to floor in the upright position
  seatTopCm: 45.95,                    // seat cushion top (centre) at the lowest setting
  overallCm: 135.3,                    // overall height at the lowest setting (catalogue 135–145)
  armTopCm: 65.2,                      // armrest pad top at the lowest setting (catalogue 65–75)
  maxLoadKg: 130,                      // catalogue
};

/* ------------------------------------------------------------------ *
 * Adjustable parameters (UI units).
 * ------------------------------------------------------------------ */
const P = {
  seat: { min: 0, max: 10, def: 0 },      // gas-lift travel, cm (catalogue: 135–145 cm overall)
  tilt: { min: 0, max: 12, def: 0 },      // rocking, deg (illustrative)
  back: { min: 96, max: 170, def: 96 },   // backrest angle to the floor, deg (catalogue max 170°)
  armH: { min: 0, max: 10, def: 0 },      // armrest height travel, cm (catalogue 65–75 cm)
  armD: { min: -3, max: 3, def: 0 },      // armrest forward(+)/back(-), cm (illustrative)
  armW: { min: -2.5, max: 2.5, def: 0 },  // armrest outward(+)/inward(-) per side, cm (illustrative)
  armA: { min: -15, max: 15, def: 0 },    // armrest pad angle, inward(+)/outward(-), deg (illustrative)
};
const KEYS = Object.keys(P);
const VIEW_FOR = { seat: 'front34', tilt: 'side', back: 'side', armH: 'arm', armD: 'arm', armW: 'arm', armA: 'arm' };

const fmt = {
  seat: (v) => `≈ ${Math.round(M.seatTopCm + v)} cm`,
  seatSub: (v) => `Toplam yükseklik ${Math.round(M.overallCm + v)} cm`,
  tilt: (v) => `${nf1.format(Math.round(v * 2) / 2)}°`,
  back: (v) => `${Math.round(v)}°`,
  armH: (v) => `${Math.round(M.armTopCm + v)} cm`,
  armD: (v) => { const r = Math.round(v * 10) / 10; return r === 0 ? 'Orta' : `${nf1.format(Math.abs(r))} cm ${r > 0 ? 'ileri' : 'geri'}`; },
  armW: (v) => { const r = Math.round(v * 10) / 10; return r === 0 ? 'Orta' : `${nf1.format(Math.abs(r))} cm ${r > 0 ? 'dışa' : 'içe'}`; },
  armA: (v) => { const r = Math.round(v); return r === 0 ? '0°' : `${Math.abs(r)}° ${r > 0 ? 'içe' : 'dışa'}`; },
};

/* ------------------------------------------------------------------ *
 * Fit: "Bana göre ayarla"
 * ------------------------------------------------------------------ */
function computeFit(hIn, wIn) {
  const h = clamp(hIn, 150, 200), w = clamp(wIn, 40, 150);
  // Seat: popliteal height ≈ 0.25 × stature + 3 cm shoe allowance, set against the seat's loaded
  // height (lowest ≈ 40.5 cm once the cushion settles): 150 cm → lowest, 190 cm → highest.
  const seat = clamp(0.25 * h + 3 - 40.5, P.seat.min, P.seat.max);
  // Armrests follow seated elbow height (≈ 0.15 × stature above the seat).
  const armH = clamp(0.15 * (h - 160), P.armH.min, P.armH.max);
  // A slight recline for everyone (≈100°), more for tall users (190 cm ≈ +15°).
  const back = clamp(M.backUpright + 4 + (h - 160) * (11 / 30), M.backUpright, M.backUpright + 15);
  // Longer forearms: pads a little forward for tall users, back for short ones.
  const armD = clamp(0.1 * (h - 175), P.armD.min, P.armD.max);
  // Shoulder breadth grows with stature; body mass widens the seated hip/arm span.
  const bmi = w / ((h / 100) ** 2);
  const widen = 0.15 * (bmi - 23);
  const armW = clamp(0.13 * (h - 175) + widen, P.armW.min, P.armW.max);
  return {
    h, w, bmi,
    values: { seat, tilt: 0, back, armH, armD, armW, armA: 0 },
    widened: widen >= 1,
    overLoad: w > M.maxLoadKg,
    clamped: h !== hIn || w !== wIn,
  };
}

/* ------------------------------------------------------------------ *
 * DOM
 * ------------------------------------------------------------------ */
const $ = (s, el = document) => el.querySelector(s);
const stage = $('.stage');
const canvas = $('#view');
const loaderEl = $('.loader');
const ctrls = {};
for (const el of document.querySelectorAll('.ctrl')) {
  const k = el.dataset.key;
  ctrls[k] = { el, input: $('input', el), out: $('output', el), sub: $('[data-sub]', el), dragging: false };
}

/* ------------------------------------------------------------------ *
 * State & tweening
 * ------------------------------------------------------------------ */
const target = {}, cur = {}, tw = {};
for (const k of KEYS) target[k] = cur[k] = P[k].def;
let poseDirty = true, shadowDirty = true, needs = 2, lastFit = null, ready = false;

const ease = {
  out: (u) => 1 - Math.pow(1 - u, 3),
  inout: (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2),
};
function setTarget(k, v, opts = {}) {
  v = clamp(v, P[k].min, P[k].max);
  target[k] = v;
  const range = P[k].max - P[k].min;
  const dur = opts.dur ?? clamp(0.2 + 0.8 * Math.abs(v - cur[k]) / range, 0.2, 0.9);
  if (opts.instant || reduceMotion) { cur[k] = v; delete tw[k]; poseDirty = true; wake(); return; }
  tw[k] = { from: cur[k], to: v, t0: performance.now(), dur: dur * 1000, ease: ease[opts.ease || 'out'] };
  wake();
}
function stepTweens(now) {
  let any = false;
  for (const k in tw) {
    const t = tw[k];
    const u = clamp((now - t.t0) / t.dur, 0, 1);
    cur[k] = t.from + (t.to - t.from) * t.ease(u);
    if (u >= 1) { cur[k] = t.to; delete tw[k]; }
    any = true;
  }
  if (any) poseDirty = true;
  return any;
}
function wake() { needs = Math.max(needs, 2); }

/* ------------------------------------------------------------------ *
 * Three.js
 * ------------------------------------------------------------------ */
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
} catch (e) {
  showError('Bu tarayıcı 3B görünümü açamadı. Güncel bir tarayıcıyla tekrar deneyin.');
  throw e;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.7;  // calibrated against the catalogue photo's Aytaşı grey
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.75;

const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 40);
camera.position.set(-2.2, 1.3, 2.7);

// near-overhead key light: soft shadow pooled under the chair, like a studio product shot
const key = new THREE.DirectionalLight(0xffffff, 2.0);
key.position.set(0.5, 6.0, 0.9);
key.target.position.set(0, 0.4, -0.15);
key.castShadow = true;
key.shadow.mapSize.set(1024, 1024);
Object.assign(key.shadow.camera, { left: -1.5, right: 1.5, top: 1.5, bottom: -1.5, near: 2, far: 9 });
key.shadow.radius = 12;
key.shadow.bias = -0.0005;
key.shadow.normalBias = 0.02;
scene.add(key, key.target);

const ground = new THREE.Mesh(new THREE.CircleGeometry(4, 64), new THREE.ShadowMaterial({ opacity: 0.17 }));
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.001;
ground.receiveShadow = true;
scene.add(ground);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.enablePan = false;
controls.minDistance = 0.8;
controls.maxDistance = 7;
controls.maxPolarAngle = Math.PI / 2 - 0.04;
controls.target.set(0, 0.64, 0);
controls.addEventListener('start', () => { camTween = null; setActiveView(null); stage.classList.add('touched'); });
controls.addEventListener('change', wake);

/* ------------------------------------------------------------------ *
 * Rig nodes
 * ------------------------------------------------------------------ */
const N = { arm: { R: {}, L: {} } };
const REST = new Map();
let chairRoot = null;

function bindRig(root) {
  const get = (name) => {
    const o = root.getObjectByName(name);
    if (!o) throw new Error('missing node ' + name);
    REST.set(o, { p: o.position.clone(), r: o.rotation.clone(), s: o.scale.clone() });
    return o;
  };
  N.seat = get('Seat_Height_Slide');
  N.piston = get('GasLift_Piston_Pivot');
  N.tilt = get('Seat_Tilt_Pivot');
  N.back = get('Backrest_Recline_Pivot');
  for (const S of ['R', 'L']) {
    N.arm[S] = {
      h: get(`Armrest_${S}_Height_Slide`), w: get(`Armrest_${S}_Width_Slide`),
      sw: get(`Armrest_${S}_Swivel_Pivot`), d: get(`Armrest_${S}_Depth_Slide`), tube: get(`Armrest_${S}_Tube_Pivot`),
    };
  }
  root.traverse((o) => {
    if (!o.isMesh) return;
    const contact = /Contact_Shadow/.test(o.name) || /Contact_Shadow/.test(o.parent?.name || '');
    o.castShadow = !contact;
    o.receiveShadow = !contact;
  });
}

function applyRig(V) {
  const r = (o) => REST.get(o);
  const lift = V.seat / 100;
  N.seat.position.y = r(N.seat).p.y + lift;          // gas lift
  N.piston.scale.y = 1 + lift / M.pistonRest;        // chrome piston extends out of the cylinder
  N.tilt.rotation.x = -V.tilt * DEG;                 // rocking: seat front rises
  N.back.rotation.x = -(V.back - M.backUpright) * DEG; // recline about the hinge at the seat rear
  const ah = V.armH / 100;
  for (const S of ['R', 'L']) {
    const a = N.arm[S], out = S === 'R' ? -1 : 1;
    a.h.position.y = r(a.h).p.y + ah;                // post slides up
    a.tube.scale.y = 1 + ah / M.tubeRest[S];         // inner tube stays engaged in the sleeve
    a.w.position.x = r(a.w).p.x + out * V.armW / 100;
    a.sw.rotation.y = -out * V.armA * DEG;           // positive = pad front turns inward
    a.d.position.z = r(a.d).p.z + V.armD / 100;      // slides along the (rotated) pad
  }
}
function applyPose() {
  applyRig(cur);
  poseDirty = false;
  shadowDirty = true;
}

/* ------------------------------------------------------------------ *
 * Camera views: framed on the pose's bounding box
 * ------------------------------------------------------------------ */
const VIEWS = {
  front34: { az: -38, el: 13 },
  side: { az: -90, el: 6 },
  front: { az: 0, el: 8 },
  back34: { az: 148, el: 15 },
  arm: { az: -28, el: 34 },
};
let activeView = 'front34', camTween = null, autoCam = true, reframeTimer = 0;
const UP = new THREE.Vector3(0, 1, 0);

// a few hundred vertices per part are enough to frame precisely without walking every vertex
const framePts = [];
function prepFraming(root) {
  root.traverse((o) => {
    if (!o.isMesh || /Contact_Shadow/.test(o.name)) return;
    const pos = o.geometry.attributes.position, n = pos.count;
    const step = Math.max(1, Math.floor(n / 240));
    const ext = new Array(6).fill(0), arr = [];
    for (let i = 0; i < n; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      if (x < pos.getX(ext[0])) ext[0] = i; if (x > pos.getX(ext[1])) ext[1] = i;
      if (y < pos.getY(ext[2])) ext[2] = i; if (y > pos.getY(ext[3])) ext[3] = i;
      if (z < pos.getZ(ext[4])) ext[4] = i; if (z > pos.getZ(ext[5])) ext[5] = i;
      if (i % step === 0) arr.push(x, y, z);
    }
    for (const i of ext) arr.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    framePts.push({ mesh: o, pts: new Float32Array(arr) });
  });
}
const _p = new THREE.Vector3();
function boxAt(V, obj) {
  applyRig(V); chairRoot.updateMatrixWorld(true);
  const b = new THREE.Box3();
  for (const f of framePts) {
    let a = f.mesh, inside = false;
    while (a) { if (a === obj) { inside = true; break; } a = a.parent; }
    if (!inside || !f.mesh.visible) continue;
    const m = f.mesh.matrixWorld, P = f.pts;
    for (let i = 0; i < P.length; i += 3) b.expandByPoint(_p.set(P[i], P[i + 1], P[i + 2]).applyMatrix4(m));
  }
  applyRig(cur); chairRoot.updateMatrixWorld(true);
  return b;
}
function viewPose(name) {
  const v = VIEWS[name];
  const az = v.az * DEG, el = v.el * DEG;
  const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  let box;
  if (name === 'arm') {
    // both armrests and the seat between them, so all four armrest movements read clearly
    box = boxAt(target, N.arm.R.h).union(boxAt(target, N.arm.L.h));
    box.expandByVector(new THREE.Vector3(0.17, 0.13, 0.12));
  } else {
    box = boxAt(target, chairRoot);
  }
  const c = box.getCenter(new THREE.Vector3());
  const fwd = dir.clone().negate();
  const right = new THREE.Vector3().crossVectors(fwd, UP).normalize();
  const up = new THREE.Vector3().crossVectors(right, fwd).normalize();
  const tV = Math.tan(camera.fov * DEG / 2), tH = tV * camera.aspect;
  // keep clear of the overlays on the stage: title (top) and view buttons + hint (bottom)
  const { mt, mb } = overlayMargins();
  const padH = 0.9, padV = 1 - mt - mb;
  let d = 0;
  const o = new THREE.Vector3();
  for (let i = 0; i < 8; i++) {
    o.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(c);
    const u = o.dot(right), w = o.dot(dir), h = o.dot(up);
    d = Math.max(d, w + Math.abs(u) / (tH * padH), w + Math.abs(h) / (tV * padV));
  }
  // centre the chair in the free band between the overlays
  c.addScaledVector(up, -(mb - mt) * d * tV);
  return { p: c.clone().addScaledVector(dir, d), t: c };
}
function overlayMargins() {
  const sr = stage.getBoundingClientRect(), H = sr.height || 1;
  const tr = $('.title').getBoundingClientRect(), vr = $('.views').getBoundingClientRect(), hr = $('.hint').getBoundingClientRect();
  // the title only matters when it reaches over the middle of the stage (phones)
  const titleOverChair = tr.right - sr.left > sr.width * 0.36;
  const mt = titleOverChair ? clamp((tr.bottom - sr.top + 4) / H, 0.03, 0.22) : 0.04;
  const mb = clamp((sr.bottom - Math.min(vr.top, hr.top) + 6) / H, 0.04, 0.24);
  return { mt, mb };
}
function goView(name, opts = {}) {
  if (!ready) return;
  const { p, t } = viewPose(name);
  setActiveView(name);
  // flush any orbit damping left over from a drag so it cannot fight the move
  controls.enableDamping = false; controls.update(); controls.enableDamping = true;
  if (opts.instant || reduceMotion) {
    camera.position.copy(p); controls.target.copy(t); camTween = null; camera.lookAt(t); wake(); return;
  }
  camTween = { p0: camera.position.clone(), t0: controls.target.clone(), p1: p, t1: t, start: performance.now(), dur: (opts.dur ?? 0.95) * 1000 };
  wake();
}
const _s0 = new THREE.Spherical(), _s1 = new THREE.Spherical(), _v = new THREE.Vector3(), _sp = new THREE.Spherical();
function stepCam(now) {
  if (!camTween) return false;
  const c = camTween;
  const u = clamp((now - c.start) / c.dur, 0, 1), e = ease.inout(u);
  const t = c.t0.clone().lerp(c.t1, e);
  _s0.setFromVector3(_v.copy(c.p0).sub(c.t0));
  _s1.setFromVector3(_v.copy(c.p1).sub(c.t1));
  let dTheta = _s1.theta - _s0.theta;
  if (dTheta > Math.PI) dTheta -= 2 * Math.PI;
  if (dTheta < -Math.PI) dTheta += 2 * Math.PI;
  _sp.set(_s0.radius + (_s1.radius - _s0.radius) * e, _s0.phi + (_s1.phi - _s0.phi) * e, _s0.theta + dTheta * e);
  camera.position.setFromSpherical(_sp).add(t);
  controls.target.copy(t);
  camera.lookAt(t);
  if (u >= 1) camTween = null;
  return true;
}
function setActiveView(name) {
  activeView = name;
  for (const b of document.querySelectorAll('.views [data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === name));
}
function autoView(k) {
  if (!autoCam || !ready) return;
  const v = VIEW_FOR[k];
  if (v && v !== activeView) goView(v);
}
// after a change settles, re-frame the current preset view so nothing leaves the picture
function scheduleReframe() {
  if (!autoCam || !activeView) return;
  clearTimeout(reframeTimer);
  reframeTimer = setTimeout(() => { if (activeView && !Object.values(ctrls).some((c) => c.dragging)) goView(activeView, { dur: 0.8 }); }, 450);
}

/* ------------------------------------------------------------------ *
 * UI wiring
 * ------------------------------------------------------------------ */
function paintInput(k, v) {
  const c = ctrls[k]; if (!c) return;
  const span = P[k].max - P[k].min;
  const pct = ((v - P[k].min) / span) * 100;
  // bipolar controls (centre = 0) fill from the centre, the others from the left
  const zero = P[k].min < 0 ? ((0 - P[k].min) / span) * 100 : 0;
  c.input.style.setProperty('--a', Math.min(zero, pct).toFixed(2) + '%');
  c.input.style.setProperty('--b', Math.max(zero, pct).toFixed(2) + '%');
}
function syncUI() {
  for (const k of KEYS) {
    const c = ctrls[k];
    const v = c.dragging ? target[k] : cur[k];
    c.out.textContent = fmt[k](v);
    if (k === 'seat' && c.sub) c.sub.textContent = fmt.seatSub(v);
    if (!c.dragging) c.input.value = String(cur[k]);
    c.input.setAttribute('aria-valuetext', fmt[k](v));
    paintInput(k, c.dragging ? +c.input.value : cur[k]);
  }
  updateFitApply();
}
for (const k in ctrls) {
  const c = ctrls[k];
  c.input.addEventListener('pointerdown', () => { c.dragging = true; autoView(k); });
  c.input.addEventListener('focus', () => autoView(k));
  const end = () => { if (c.dragging) { c.dragging = false; scheduleReframe(); } };
  c.input.addEventListener('pointerup', end);
  c.input.addEventListener('pointercancel', end);
  c.input.addEventListener('change', end);
  c.input.addEventListener('blur', end);
  c.input.addEventListener('input', () => {
    autoView(k);
    setTarget(k, +c.input.value);
    paintInput(k, +c.input.value);
    c.out.textContent = fmt[k](+c.input.value);
    if (!c.dragging) scheduleReframe();
  });
}
$('#reset').addEventListener('click', () => {
  for (const k of KEYS) setTarget(k, P[k].def, { dur: 1.1, ease: 'inout' });
  if (autoCam || !activeView) goView('front34', { dur: 1.1 });
});
for (const b of document.querySelectorAll('.views [data-view]')) {
  b.addEventListener('click', () => goView(b.dataset.view));
}
const autoBtn = $('.views [data-auto]');
autoBtn.addEventListener('click', () => {
  autoCam = !autoCam;
  autoBtn.setAttribute('aria-pressed', String(autoCam));
});

// fit form
const inH = $('#inH'), inW = $('#inW'), warn = $('#fitWarn');
const fitResult = $('#fitResult'), fitList = $('#fitList'), fitNotes = $('#fitNotes'), fitApply = $('#fitApply');
const FIT_ROWS = [
  ['seat', 'Oturak yüksekliği'], ['back', 'Sırt açısı'], ['armH', 'Kolçak yüksekliği'],
  ['armD', 'Kolçak ileri–geri'], ['armW', 'Kolçak içe–dışa'], ['armA', 'Kolçak açısı'],
];
function applyFit(fit) {
  for (const k of KEYS) setTarget(k, fit.values[k], { dur: 1.35, ease: 'inout' });
  syncUI();
  if (autoCam || !activeView) goView('front34', { dur: 1.3 });
}
function updateFitApply() {
  if (!lastFit) return;
  fitApply.hidden = KEYS.every((k) => Math.abs(target[k] - lastFit.values[k]) < 1e-6);
}
$('#fitForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const h = parseFloat(String(inH.value).replace(',', '.'));
  const w = parseFloat(String(inW.value).replace(',', '.'));
  if (!Number.isFinite(h) || !Number.isFinite(w)) {
    warn.textContent = 'Boy ve kiloyu sayı olarak girin.';
    warn.hidden = false;
    return;
  }
  const fit = computeFit(h, w);
  warn.hidden = !fit.clamped;
  if (fit.clamped) {
    warn.textContent = `Boy 150–200 cm, kilo 40–150 kg aralığında değerlendirildi (${fit.h} cm, ${fit.w} kg).`;
    inH.value = String(fit.h); inW.value = String(fit.w);
  }
  lastFit = fit;
  fitList.replaceChildren(...FIT_ROWS.map(([k, label]) => {
    const row = document.createElement('div');
    const dt = document.createElement('dt'); dt.textContent = label;
    const dd = document.createElement('dd'); dd.textContent = fmt[k](fit.values[k]);
    row.append(dt, dd);
    return row;
  }));
  const notes = [];
  if (fit.widened) notes.push('Kolçaklar kilonuza göre biraz dışa açıldı.');
  if (fit.overLoad) notes.push(`Bu modelin taşıma kapasitesi ${M.maxLoadKg} kg (katalog değeri).`);
  fitNotes.replaceChildren(...notes.map((t) => { const p = document.createElement('p'); p.className = 'note'; p.textContent = t; return p; }));
  fitResult.hidden = false;
  fitResult.classList.remove('flash'); void fitResult.offsetWidth; fitResult.classList.add('flash');
  applyFit(fit);
  if (matchMedia('(max-width: 860px)').matches) fitResult.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' });
});
fitApply.addEventListener('click', () => { if (lastFit) applyFit(lastFit); });

/* ------------------------------------------------------------------ *
 * Resize, loop, load
 * ------------------------------------------------------------------ */
function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (ready && activeView && !camTween) goView(activeView, { instant: true });
  wake();
}
new ResizeObserver(resize).observe(stage);

let lastUI = 0;
renderer.setAnimationLoop((now) => {
  if (!ready) return;
  const tweening = stepTweens(now);
  if (poseDirty) applyPose();
  const camMoving = stepCam(now);
  const ctrlMoved = camMoving ? false : controls.update();
  if (tweening && now - lastUI > 40) { syncUI(); lastUI = now; }
  if (tweening || camMoving || ctrlMoved || needs > 0) {
    if (shadowDirty) { renderer.shadowMap.needsUpdate = true; shadowDirty = false; }
    renderer.render(scene, camera);
    if (!tweening && !camMoving) {
      needs = Math.max(0, needs - 1);
      if (needs === 0) syncUI();
    }
  }
});

function showError(msg) {
  loaderEl.classList.add('error');
  const s = document.createElement('span'); s.textContent = msg;
  loaderEl.replaceChildren(s);
}

async function load() {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  let gltf;
  try {
    const buf = await window.__chairGLB;
    gltf = await new Promise((res, rej) => loader.parse(buf, 'assets/', res, rej));
  } catch (err) {
    try {
      gltf = await loader.loadAsync('assets/chair.glb', (e) => {
        if (e.total) $('.loader i').style.transform = `scaleX(${e.loaded / e.total})`;
      });
    } catch (err2) {
      showError('Model yüklenemedi. Sayfayı yenileyip tekrar deneyin.');
      console.error(err2);
      return;
    }
  }
  chairRoot = gltf.scene;
  bindRig(chairRoot);
  prepFraming(chairRoot);
  scene.add(chairRoot);
  ready = true;
  resize();
  applyPose();
  syncUI();
  goView('front34', { instant: true });
  renderer.shadowMap.needsUpdate = true;
  renderer.compile(scene, camera);
  renderer.render(scene, camera);
  requestAnimationFrame(() => stage.classList.add('ready'));
  window.chairConfigurator.ready = true;
}

// small public hook (embedding / automated checks)
window.chairConfigurator = {
  ready: false,
  scene,
  renderer,
  camera,
  controls,
  params: P,
  get: () => ({ ...target }),
  set(values, opts = {}) { for (const k in values) if (k in P) setTarget(k, values[k], opts); syncUI(); },
  fit: (h, w) => computeFit(h, w),
  view: (name, opts) => goView(name, opts),
  render: () => { if (poseDirty) applyPose(); renderer.shadowMap.needsUpdate = true; renderer.render(scene, camera); },
};

syncUI();
load();
