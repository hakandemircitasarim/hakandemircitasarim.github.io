import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { Mannequin, R as BODY, SHOE } from './mannequin.js';

const DEG = Math.PI / 180;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (u) => u * u * (3 - 2 * u);
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const $ = (s, el = document) => el.querySelector(s);
const html = document.documentElement;
const EMBED = html.classList.contains('embed');

/* ------------------------------------------------------------------ *
 * Model facts (metres unless noted). Measured on the rigged model; ranges from the catalogue.
 * ------------------------------------------------------------------ */
const M = {
  pistonRest: 0.0710,                  // visible chrome piston at the lowest setting
  tubeRest: { R: 0.0440, L: 0.04429 }, // armrest inner tube at the lowest setting
  backUpright: 96,                     // deg, backrest to floor in the upright position
};
const P = {
  seat: { min: 0, max: 10, def: 0 },      // gas-lift travel, cm (catalogue: 135-145 cm overall)
  tilt: { min: 0, max: 12, def: 0 },      // rocking, deg (illustrative)
  back: { min: 96, max: 170, def: 96 },   // backrest angle to the floor, deg (catalogue max 170)
  armH: { min: 0, max: 10, def: 0 },      // armrest height travel, cm (catalogue 65-75 cm)
  armD: { min: -3, max: 3, def: 0 },      // armrest forward(+)/back(-), cm (illustrative)
  armW: { min: -2.5, max: 2.5, def: 0 },  // armrest outward(+)/inward(-) per side, cm (illustrative)
  armA: { min: -15, max: 15, def: 0 },    // armrest pad angle, inward(+)/outward(-), deg (illustrative)
  neck: { min: -22, max: 12.5, def: 0 },  // neck pillow slid along the backrest on its strap, cm
};
const KEYS = Object.keys(P);
const DEFAULTS = Object.fromEntries(KEYS.map((k) => [k, P[k].def]));

// Suggested sitting styles (backrest angle, armrests). The armrest height itself follows the elbow.
const PRESETS = {
  calisma: { back: 100, armA: 0, armH: 0, rest: false, label: 'Çalışma' },
  oyun: { back: 105, armA: 6, armH: 0, rest: false, label: 'Oyun' },
  dinlenme: { back: 135, armA: 0, armH: -1.5, rest: true, label: 'Dinlenme' },
};

/* ------------------------------------------------------------------ *
 * DOM
 * ------------------------------------------------------------------ */
const stage = $('#stage'), canvas = $('#view'), dock = $('#dock'), panes = $('#panes');
const loaderEl = $('.loader'), svg = $('#annot'), tagsEl = $('#tags');
const boy = $('#boy'), boyOut = $('#boyOut'), tipsEl = $('#tips'), manToggle = $('#manToggle');
const demoNow = $('#demoNow');

/* ------------------------------------------------------------------ *
 * Renderer, scene, light (calibrated earlier against the catalogue photo)
 * ------------------------------------------------------------------ */
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: false });
} catch (e) {
  showError('Bu tarayıcı 3D görünümü açamadı. Güncel bir tarayıcıyla tekrar deneyin.');
  throw e;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.7;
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
controls.minDistance = 0.9;
controls.maxDistance = 7;
controls.maxPolarAngle = Math.PI / 2 - 0.03;
controls.rotateSpeed = 0.8;
controls.autoRotateSpeed = -0.75;
controls.target.set(0, 0.64, 0);

/* ------------------------------------------------------------------ *
 * Rig (node names and pivots from the rigged GLB)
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
  N.seatBody = get('Seat');
  N.back = get('Backrest_Recline_Pivot');
  N.pillow = get('Headrest_Pillow');
  N.strap = get('Headrest_Pillow_Strap');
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
  N.seat.position.y = r(N.seat).p.y + lift;
  N.piston.scale.y = 1 + lift / M.pistonRest;
  N.tilt.rotation.x = -V.tilt * DEG;
  N.back.rotation.x = -(V.back - M.backUpright) * DEG;
  const ah = V.armH / 100;
  for (const S of ['R', 'L']) {
    const a = N.arm[S], out = S === 'R' ? -1 : 1;
    a.h.position.y = r(a.h).p.y + ah;
    a.tube.scale.y = 1 + ah / M.tubeRest[S];
    a.w.position.x = r(a.w).p.x + out * V.armW / 100;
    a.sw.rotation.y = -out * V.armA * DEG;
    a.d.position.z = r(a.d).p.z + V.armD / 100;
  }
  // neck pillow: slides along the backrest; its strap follows the backrest's cross-section there
  const dy = (V.neck || 0) / 100, pz = pillowDZ(dy), k = strapK(dy), g = r(N.pillow), st = r(N.strap);
  N.pillow.position.y = g.p.y + dy;
  N.pillow.position.z = g.p.z + pz;
  N.strap.scale.set(st.s.x * k.x, st.s.y, st.s.z * k.z);
  N.strap.position.x = st.p.x * k.x;
  N.strap.position.z = k.z * (g.p.z + st.p.z) - g.p.z - pz;
}
// (backrest frame) the pillow keeps to the backrest's front surface, the strap hugs its sides and back
function pillowDZ(dy) {
  if (!dy || !SURF.back0) return 0;
  const f = (y) => { const z = SURF.back0.at(0, y); return z > -Infinity ? z : 0; };
  return 0.5 * (f(SURF.pillowY0 + dy) - f(SURF.pillowY0));
}
function strapK(dy) {
  if (!dy || !SURF.secW) return { x: 1, z: 1 };
  const at = (arr, y) => { const f = clamp((y - 0.40) / 0.01, 0, arr.length - 1.001), i = Math.floor(f); return lerp(arr[i], arr[i + 1], f - i); };
  const y0 = SURF.strapY0, y1 = y0 + dy, kx = at(SURF.secW, y1) / at(SURF.secW, y0);
  // deep enough that the strap's back stays just outside the backrest's back everywhere across it
  const row = SURF.secBack[Math.round(clamp((y1 - 0.40) / 0.01, 0, 50))];
  let kz = 0.5;
  SURF.strapBack.forEach((zs, i) => { if (zs < -0.03) kz = Math.max(kz, (row[Math.min(25, Math.round(i * kx))] - 0.002) / zs); });
  return { x: kx, z: kz };
}

/* ------------------------------------------------------------------ *
 * Chair surfaces for the figure: seat top, backrest front, pad lines
 * ------------------------------------------------------------------ */
class Grid {
  constructor(u0, u1, v0, v1, step) {
    Object.assign(this, { u0, v0, step });
    this.nu = Math.round((u1 - u0) / step) + 1; this.nv = Math.round((v1 - v0) / step) + 1;
    this.a = new Float32Array(this.nu * this.nv).fill(-Infinity);
  }
  put(u, v, val) {
    const i = Math.round((u - this.u0) / this.step), j = Math.round((v - this.v0) / this.step);
    if (i < 0 || j < 0 || i >= this.nu || j >= this.nv) return;
    const k = j * this.nu + i; if (val > this.a[k]) this.a[k] = val;
  }
  fill() { // close single-cell holes
    const { a, nu, nv } = this, b = a.slice();
    for (let j = 1; j < nv - 1; j++) for (let i = 1; i < nu - 1; i++) {
      const k = j * nu + i; if (a[k] > -Infinity) continue;
      const n = [a[k - 1], a[k + 1], a[k - nu], a[k + nu]].filter((x) => x > -Infinity);
      if (n.length >= 3) b[k] = n.reduce((s, x) => s + x, 0) / n.length;
    }
    this.a = b;
  }
  at(u, v) {
    const fu = (u - this.u0) / this.step, fv = (v - this.v0) / this.step;
    const i = Math.floor(fu), j = Math.floor(fv);
    if (i < 0 || j < 0 || i >= this.nu - 1 || j >= this.nv - 1) return -Infinity;
    const k = j * this.nu + i, a = this.a;
    const q00 = a[k], q10 = a[k + 1], q01 = a[k + this.nu], q11 = a[k + this.nu + 1];
    if (q00 === -Infinity || q10 === -Infinity || q01 === -Infinity || q11 === -Infinity) return Math.max(q00, q10, q01, q11);
    const tu = fu - i, tv = fv - j;
    return (q00 * (1 - tu) + q10 * tu) * (1 - tv) + (q01 * (1 - tu) + q11 * tu) * tv;
  }
}
const SURF = {};
function scanInto(names, frame, fn) {
  const inv = frame.matrixWorld.clone().invert(), m = new THREE.Matrix4(), v = new THREE.Vector3();
  for (const name of names) {
    const root = chairRoot.getObjectByName(name);
    if (!root) continue;
    // a mesh with several materials loads as a group of meshes; triangles are sampled densely
    // enough that large flat triangles still cover every 1 cm cell
    root.traverse((o) => {
      if (!o.isMesh) return;
      m.multiplyMatrices(inv, o.matrixWorld);
      const p = o.geometry.attributes.position, idx = o.geometry.index;
      const W = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m); W[i * 3] = v.x; W[i * 3 + 1] = v.y; W[i * 3 + 2] = v.z; fn(v); }
      const nt = idx ? idx.count / 3 : p.count / 3;
      for (let t = 0; t < nt; t++) {
        const a = idx ? idx.getX(t * 3) : t * 3, b = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, c = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        const ax = W[a * 3], ay = W[a * 3 + 1], az = W[a * 3 + 2], bx = W[b * 3], by = W[b * 3 + 1], bz = W[b * 3 + 2], cx = W[c * 3], cy = W[c * 3 + 1], cz = W[c * 3 + 2];
        const e = Math.max(Math.hypot(bx - ax, by - ay, bz - az), Math.hypot(cx - bx, cy - by, cz - bz), Math.hypot(ax - cx, ay - cy, az - cz));
        const n = Math.ceil(e / 0.006);
        if (n < 2) continue;
        for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
          const u = i / n, w = j / n, s = 1 - u - w;
          v.set(ax * s + bx * u + cx * w, ay * s + by * u + cy * w, az * s + bz * u + cz * w); fn(v);
        }
      }
    });
  }
}
function eachVertex(name, frame, fn) {
  const inv = frame.matrixWorld.clone().invert(), m = new THREE.Matrix4(), v = new THREE.Vector3();
  chairRoot.getObjectByName(name)?.traverse((o) => {
    if (!o.isMesh) return;
    m.multiplyMatrices(inv, o.matrixWorld);
    const p = o.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) fn(v.fromBufferAttribute(p, i).applyMatrix4(m));
  });
}
function buildSurfaces() {
  applyRig(DEFAULTS); chairRoot.updateMatrixWorld(true);
  const seat = new Grid(-0.32, 0.32, -0.27, 0.40, 0.01);
  scanInto(['Seat_Cushion', 'Seat_Stitching'], N.seatBody, (v) => seat.put(v.x, v.z, v.y));
  seat.fill();
  // backrest front without the neck pillow, and the pillow on its own (it slides along the backrest)
  const back0 = new Grid(-0.30, 0.30, -0.10, 0.96, 0.01);
  scanInto(['Backrest_Upholstery', 'Backrest_Stitching', 'Backrest_Top_Embroidery', 'Lumbar_Support_Cover', 'Lumbar_Support_Emblem'],
    N.back, (v) => back0.put(v.x, v.y, v.z));
  back0.fill();
  const pillow = new Grid(-0.30, 0.30, -0.10, 0.96, 0.01);
  scanInto(['Headrest_Pillow_Cover', 'Headrest_Pillow_Emblem'], N.back, (v) => pillow.put(v.x, v.y, v.z));
  pillow.fill();
  let p0 = 9, p1 = -9, s0 = 9, s1 = -9;
  eachVertex('Headrest_Pillow_Cover', N.back, (v) => { p0 = Math.min(p0, v.y); p1 = Math.max(p1, v.y); });
  eachVertex('Headrest_Pillow_Strap', N.back, (v) => { s0 = Math.min(s0, v.y); s1 = Math.max(s1, v.y); });
  SURF.pillowY0 = (p0 + p1) / 2; SURF.strapY0 = (s0 + s1) / 2;
  // backrest cross-section every cm from 0.40 m up (half width; back surface per 1 cm of x), and the
  // strap's own back profile at rest, so the strap can be fitted around the backrest where it slides
  const secW = new Float32Array(51), back = Array.from({ length: 51 }, () => new Float32Array(26));
  eachVertex('Backrest_Upholstery', N.back, (v) => {
    const j = Math.round((v.y - 0.40) / 0.01); if (j < 0 || j > 50) return;
    const i = Math.min(25, Math.round(Math.abs(v.x) / 0.01));
    secW[j] = Math.max(secW[j], Math.abs(v.x)); back[j][i] = Math.min(back[j][i], v.z);
  });
  for (let j = 1; j <= 50; j++) if (!secW[j]) { secW[j] = secW[j - 1]; back[j] = back[j - 1]; }
  const strapBack = new Float32Array(26);
  eachVertex('Headrest_Pillow_Strap', N.back, (v) => { const i = Math.min(25, Math.round(Math.abs(v.x) / 0.01)); strapBack[i] = Math.min(strapBack[i], v.z); });
  SURF.secW = secW; SURF.secBack = back; SURF.strapBack = strapBack;
  // lean of the backrest's front surface (upper part, above the lumbar support), at rest
  let sy = 0, sz = 0, syy = 0, syz = 0, n = 0;
  for (let y = 0.22; y <= 0.54; y += 0.01) { const z = back0.at(0, y); if (z > -Infinity) { sy += y; sz += z; syy += y * y; syz += y * z; n++; } }
  const slope = (n * syz - sy * sz) / (n * syy - sy * sy);
  SURF.lean0 = Math.atan(-slope);
  SURF.seat = seat; SURF.back0 = back0; SURF.pillow = pillow;
  // seat front along the thigh line: the front roll's crest and the edge
  let cz = 0.2, ct = -Infinity, ez = 0.3;
  for (let z = 0; z <= 0.40; z += 0.005) { const t = seat.at(0.09, z); if (t === -Infinity) continue; ez = z; if (t > ct) { ct = t; cz = z; } }
  SURF.crestZ = cz; SURF.edgeZ = ez;
  // front of the base (casters) across the width of a footrest, so one stands clear of it
  let bz = 0.3;
  eachVertex('Base_Star', chairRoot, (v) => { if (Math.abs(v.x) < 0.24) bz = Math.max(bz, v.z); });
  SURF.baseFrontZ = bz + 0.015;
  for (const S of ['R', 'L']) {
    let x0 = 9, x1 = -9, z0 = 9, z1 = -9, top = -9;
    scanInto([`Armrest_${S}_Pad`], N.arm[S].d, (v) => { x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); z0 = Math.min(z0, v.z); z1 = Math.max(z1, v.z); top = Math.max(top, v.y); });
    const cx = (x0 + x1) / 2;
    SURF['pad' + S] = { a: new THREE.Vector3(cx, top, z0 + 0.03), b: new THREE.Vector3(cx, top, z1 - 0.03) };
  }
}
const _p = new THREE.Vector3(), _q = new THREE.Vector3();
function makeEnv(V) {
  // world <-> local transforms for the current pose (call after applyRig + updateMatrixWorld)
  const _inv = N.seatBody.matrixWorld.clone().invert(), _invB = N.back.matrixWorld.clone().invert();
  const seatM = N.seatBody.matrixWorld.clone();
  const backN = new THREE.Vector3(0, 0, 1).transformDirection(N.back.matrixWorld);
  // backrest front: the backrest itself, or the neck pillow where it is now
  const dy = (V.neck || 0) / 100, pz = pillowDZ(dy), pY = SURF.pillowY0 + dy;
  const surfZ = (x, y) => { const z0 = SURF.back0.at(x, y), zp = SURF.pillow.at(x, y - dy); return zp > -Infinity ? Math.max(z0, zp + pz) : z0; };
  const crest = new THREE.Vector3(0.09, 0.5, SURF.crestZ).applyMatrix4(seatM), edge = new THREE.Vector3(0.09, 0.5, SURF.edgeZ).applyMatrix4(seatM);
  const pads = {};
  for (const S of ['R', 'L']) {
    const m = N.arm[S].d.matrixWorld;
    pads[S] = { a: SURF['pad' + S].a.clone().applyMatrix4(m), b: SURF['pad' + S].b.clone().applyMatrix4(m) };
  }
  return {
    // seat top (side bolsters count a little lower: they give way under the hips)
    seatTop(x, z) {
      _p.set(x, 0.5, z).applyMatrix4(_inv);
      const y = SURF.seat.at(_p.x, _p.z);
      if (y === -Infinity) return -Infinity;
      return _q.set(_p.x, y, _p.z).applyMatrix4(seatM).y - 0.025 * clamp((Math.abs(_p.x) - 0.16) / 0.06, 0, 1);
    },
    crestZ: crest.z, edgeZ: edge.z,
    // penetration beyond what the padding allows: the lumbar and neck cushions give more
    backPen(p) {
      _p.copy(p).applyMatrix4(_invB);
      const z = surfZ(_p.x, _p.y);
      if (z === -Infinity) return -1;
      const y = _p.y, ax = Math.abs(_p.x);
      let give = y < 0.2 ? 0.055 : y < 0.26 ? lerp(0.055, 0.008, (y - 0.2) / 0.06) : (Math.abs(y - pY) < 0.09 ? 0.016 : 0.008);
      give += 0.03 * clamp((ax - 0.13) / 0.07, 0, 1);   // padded side wings
      return z - _p.z - give;
    },
    // how far p is inside the (undeformed) backrest front; negative = in front of it
    backDepth(p) { _p.copy(p).applyMatrix4(_invB); const z = surfZ(_p.x, _p.y); return z === -Infinity ? -1 : z - _p.z; },
    toBack: (p) => p.clone().applyMatrix4(_invB),
    pillowY: pY,
    baseFrontZ: SURF.baseFrontZ,
    backN,
    lean: SURF.lean0 + (V.back - M.backUpright + V.tilt) * DEG,
    pads: { L: pads.L, R: pads.R },
    rest: false,
  };
}
function withPose(V, fn) {
  applyRig(V); chairRoot.updateMatrixWorld(true);
  const out = fn();
  applyRig(cur); chairRoot.updateMatrixWorld(true);
  return out;
}

/* ------------------------------------------------------------------ *
 * State: every parameter follows its target on a critically damped spring
 * ------------------------------------------------------------------ */
const target = { ...DEFAULTS }, cur = { ...DEFAULTS }, vel = Object.fromEntries(KEYS.map((k) => [k, 0]));
let omega = 9;   // spring stiffness (rad/s); lower = slower, smoother
const stat = { target: 1.75, cur: 1.75, vel: 0 };
let poseDirty = true, shadowDirty = true, needs = 3, ready = false;
function setTargets(values, w = 9) {
  for (const k in values) if (k in P) target[k] = clamp(values[k], P[k].min, P[k].max);
  omega = w;
  if (reduceMotion) { for (const k of KEYS) { cur[k] = target[k]; vel[k] = 0; } poseDirty = true; }
  wake();
}
function stepSprings(dt) {
  let moving = false;
  for (const k of KEYS) {
    const x = cur[k], t = target[k];
    if (x === t && vel[k] === 0) continue;
    const range = P[k].max - P[k].min;
    const a = omega * omega * (t - x) - 2 * omega * vel[k];
    vel[k] += a * dt; cur[k] = x + vel[k] * dt;
    if (Math.abs(cur[k] - t) < range * 2e-4 && Math.abs(vel[k]) < range * 2e-3) { cur[k] = t; vel[k] = 0; }
    moving = true;
  }
  if (stat.cur !== stat.target || stat.vel !== 0) {
    const w = 10, a = w * w * (stat.target - stat.cur) - 2 * w * stat.vel;
    stat.vel += a * dt; stat.cur += stat.vel * dt;
    if (Math.abs(stat.cur - stat.target) < 2e-4 && Math.abs(stat.vel) < 2e-3) { stat.cur = stat.target; stat.vel = 0; }
    if (reduceMotion) { stat.cur = stat.target; stat.vel = 0; }
    moving = true;
  }
  if (moving) poseDirty = true;
  return moving;
}
function wake() { needs = Math.max(needs, 2); }

/* ------------------------------------------------------------------ *
 * Figure
 * ------------------------------------------------------------------ */
const man = new Mannequin();
scene.add(man.group);
man.setFade(0);
let manOn = true, manFade = 0, manFadeTarget = 0;
// footrest: fades in when the feet are more than 1.5 cm short of the floor at the lowest seat
// (decided by the fit, like the tip; its height follows the live pose)
let footV = 0, footOn = false;
function stepFootrest(dt) {
  footOn = (lastFit?.info.footDeficit || 0) > 0.015;
  const t = footOn ? 1 : 0;
  if (footV === t) return false;
  footV = reduceMotion ? t : clamp(footV + Math.sign(t - footV) * dt / 0.3, 0, 1);
  poseDirty = true;
  return true;
}
let preset = 'calisma';

function solveFigure() {
  if (manFade <= 0.001) { dentU.uDentOn.value = 0; return; }
  const env = makeEnv(cur);
  env.rest = PRESETS[preset].rest;
  env.footrestV = footV;
  man.solve(env, stat.cur);
  const sp = man.spheres;
  for (let i = 0; i < DENT_N; i++) {
    const s = sp[i];
    if (s) dentU.uDent.value[i].set(s.c.x, s.c.y, s.c.z, s.r); else dentU.uDent.value[i].set(0, -10, 0, 0);
  }
  dentU.uDentOn.value = smooth(manFade);
}

/* Soft upholstery: where the figure sits, the cushion surface gives way instead of cutting
   through the body (vertices inside the figure's sphere set move in along their normal). */
const DENT_N = 26;
const dentU = { uDent: { value: Array.from({ length: DENT_N }, () => new THREE.Vector4(0, -10, 0, 0)) }, uDentOn: { value: 0 } };
const DENT_MESHES = ['Seat_Cushion', 'Seat_Stitching', 'Lumbar_Support_Cover', 'Lumbar_Support_Emblem', 'Backrest_Upholstery',
  'Backrest_Stitching', 'Headrest_Pillow_Cover', 'Headrest_Pillow_Emblem', 'Headrest_Pillow_Strap', 'Backrest_Top_Embroidery'];
function patchDents() {
  const done = new Map();
  for (const name of DENT_MESHES) {
    const root = chairRoot.getObjectByName(name);
    if (!root) continue;
    root.traverse((o) => {
      if (!o.isMesh) return;
      let m = done.get(o.material);
      if (!m) {
        m = o.material.clone();
        m.onBeforeCompile = (sh) => {
          sh.uniforms.uDent = dentU.uDent; sh.uniforms.uDentOn = dentU.uDentOn;
          sh.vertexShader = sh.vertexShader
            .replace('#include <common>', `#include <common>\nuniform vec4 uDent[${DENT_N}];\nuniform float uDentOn;`)
            .replace('#include <begin_vertex>', `#include <begin_vertex>
if (uDentOn > 0.001) {
  vec3 wp = (modelMatrix * vec4(transformed, 1.0)).xyz;
  float push = 0.0;
  for (int i = 0; i < ${DENT_N}; i++) {
    vec4 c = uDent[i];
    if (c.w <= 0.0) continue;
    float d = length(wp - c.xyz) - c.w;
    const float m = 0.012;
    float k = d < -m ? -d : (d < m ? (m - d) * (m - d) / (4.0 * m) : 0.0);
    push = max(push, k);
  }
  transformed -= normalize(objectNormal) * (push * uDentOn / length(modelMatrix[0].xyz));
}`);
        };
        m.customProgramCacheKey = () => 'dent' + DENT_N;
        done.set(o.material, m);
      }
      o.material = m;
    });
  }
}

/* ------------------------------------------------------------------ *
 * "Sana göre": chair settings from the same body geometry the figure uses
 * ------------------------------------------------------------------ */
const fitCache = new Map();
function fitFor(Hm, presetKey) {
  const key = presetKey + ':' + Math.round(Hm * 1000);
  if (fitCache.has(key)) return fitCache.get(key);
  const pr = PRESETS[presetKey];
  // (each solve starts from the previous one; arms only matter in the last)
  let warm = null;
  const solveAt = (V, arms = false) => withPose(V, () => {
    const env = makeEnv(V); env.rest = pr.rest;
    const r = man.solve(env, Hm, true, { warm, arms });
    warm = r.warm;
    return { r, env, nape: env.toBack(r.nape) };
  });
  // 1) seat height = popliteal height (0.25 H) + shoe, within the gas lift's travel: the seat
  //    goes up until the back of the knee, resting on the cushion, is that high above the floor
  const low = solveAt({ ...DEFAULTS, back: pr.back, armA: pr.armA }).r;
  const rawLift = (0.25 * Hm + SHOE - (low.kneeY - BODY.kneeR * Hm)) * 100;
  const seat = clamp(rawLift, P.seat.min, P.seat.max);
  // 2) armrests (4D): pad centre line a little outside the shoulder, pad back under the elbow,
  //    pad top at the elbow with the upper arm hanging straight down to it (elbow about 90°)
  const base = { ...DEFAULTS, seat, back: pr.back, armA: pr.armA };
  const { r: r0, env: e0 } = solveAt(base);
  const S = r0.shoulderR, pad = e0.pads.R, L = BODY.upperArm * Hm;
  const armW = clamp((Math.abs(S.x) + 0.13 - Math.abs(pad.a.x)) * 100, P.armW.min, P.armW.max);
  const armD = clamp((S.z - 0.03 - pad.a.z) * 100, P.armD.min, 0);
  const dx = Math.abs(pad.a.x) + armW / 100 - Math.abs(S.x);
  const elbowY = S.y - Math.sqrt(Math.max(1e-4, L * L - dx * dx));
  const armH = clamp((elbowY - BODY.elbowR * Hm - pad.a.y) * 100 + pr.armH, P.armH.min, P.armH.max);
  // 3) neck pillow: slid along the backrest until its centre sits at the nape
  const v = { ...base, armW, armD, armH };
  let neck = 0, neckRaw = 0;
  for (let i = 0; i < 2; i++) {
    const { nape } = solveAt({ ...v, neck });
    neckRaw = (nape.y - SURF.pillowY0) * 100;
    neck = clamp(neckRaw, P.neck.min, P.neck.max);
  }
  const values = { ...v, neck };
  const info = solveAt(values, true).r;
  const fit = { values, rawLift, neckRaw, info };
  fitCache.set(key, fit);
  return fit;
}

// fill the cache for the current style in idle time, so the first drag is smooth on slow phones
let warmTimer = 0;
function warmFits() {
  clearTimeout(warmTimer);
  const order = [];
  const c = +boy.value;
  for (let d = 0; d <= 50; d++) for (const h of [c + d, c - d]) if (h >= 150 && h <= 200 && !order.includes(h)) order.push(h);
  const key = preset;
  const step = () => {
    if (key !== preset) return;
    const t0 = performance.now();
    while (order.length && performance.now() - t0 < 8) fitFor(order.shift() / 100, key);
    if (order.length) warmTimer = setTimeout(step, 30);
  };
  warmTimer = setTimeout(step, 200);
}

let lastFit = null;
function updateFit(opts = {}) {
  const Hm = +boy.value / 100;
  stat.target = Hm;
  if (opts.instantStature || reduceMotion) { stat.cur = Hm; stat.vel = 0; }
  const fit = fitFor(Hm, preset);
  lastFit = fit;
  if (mode === 'sana-gore') setTargets(fit.values, opts.drag ? 14 : 8);
  renderTips(fit);
  // the sheet keeps its height while dragging; after release it follows the tips if needed
  if (!opts.drag && mode === 'sana-gore' && ready) {
    const before = panes.dataset.h;
    sizePanes(); if (panes.dataset.h !== before) measureFree();
  }
  poseDirty = true; wake();
}
function renderTips(fit) {
  const i = fit.info, pr = PRESETS[preset], tips = [];
  if (i.footDeficit > 0.015) tips.push(['info', `Bu boyda ayaklarınızın altına yaklaşık ${Math.max(2, Math.round(i.footDeficit * 100))} cm'lik bir ayak desteği önerilir.`]);
  else if (fit.rawLift > P.seat.max + 0.6) tips.push(['soft', 'Koltuk en yüksekte. Dizleriniz kalçanızdan biraz yukarıda kalabilir.']);
  else tips.push(['ok', 'Ayaklarınız yere tam basıyor.']);
  if (fit.neckRaw > P.neck.max + 1) tips.push(['soft', 'Boyun yastığı en üstte; enseniz yastığın biraz üstünde kalıyor.']);
  else if (fit.neckRaw < P.neck.min - 1) tips.push(['soft', 'Boyun yastığı en altta; ensenize biraz yüksek gelebilir.']);
  else tips.push(['ok', 'Boyun yastığı kayışıyla ensenize getirildi.']);
  if (pr.rest) tips.push(['ok', 'Sırtınız yatık, kollarınız kolçaklarda.']);
  else tips.push(['ok', i.elbowAngle <= 100 ? 'Önkollarınız kolçakta, dirsekler yaklaşık 90°.' : 'Önkollarınız kolçakta, rahat bir açıyla.']);
  tipsEl.replaceChildren(...tips.slice(0, 3).map(([k, t]) => { const li = document.createElement('li'); if (k !== 'ok') li.className = k; li.textContent = t; return li; }));
}
function paintSlider() {
  const v = +boy.value, pct = ((v - 150) / 50) * 100;
  boy.style.setProperty('--p', pct + '%');
  boyOut.querySelector('b').textContent = v;
  boy.setAttribute('aria-valuetext', v + ' santimetre');
}
let dragging = false;
boy.addEventListener('pointerdown', () => { dragging = true; });
const endDrag = () => { if (dragging) { dragging = false; updateFit(); } };
boy.addEventListener('pointerup', endDrag);
boy.addEventListener('pointercancel', endDrag);
boy.addEventListener('change', endDrag);
boy.addEventListener('input', () => { paintSlider(); if (ready) updateFit({ drag: dragging }); });
for (const b of document.querySelectorAll('.presets [data-preset]')) {
  b.addEventListener('click', () => {
    preset = b.dataset.preset;
    for (const o of document.querySelectorAll('.presets [data-preset]')) o.setAttribute('aria-checked', String(o === b));
    if (ready) { updateFit(); if (mode === 'sana-gore') { boxes.fit = figureBox(); goView(viewForMode('sana-gore')); warmFits(); } }
  });
}
manToggle.addEventListener('click', () => {
  manOn = !manOn;
  manToggle.setAttribute('aria-pressed', String(manOn));
  manToggle.querySelector('span').textContent = manOn ? 'Manken' : 'Manken gizli';
  manFadeTarget = mode === 'sana-gore' && manOn ? 1 : 0;
  wake();
});

/* ------------------------------------------------------------------ *
 * "Hareketler": short looping demos
 * ------------------------------------------------------------------ */
const ping = (u, hold = 0.12) => { // 0 -> 1 -> 0 with short holds at both ends
  const h = hold / 2;
  if (u < h) return 0;
  if (u < 0.5 - h) return smooth((u - h) / (0.5 - 2 * h));
  if (u < 0.5 + h) return 1;
  if (u < 1 - h) return 1 - smooth((u - 0.5 - h) / (0.5 - 2 * h));
  return 0;
};
const DEMOS = {
  yukseklik: { T: 4.6, view: 'lever', text: 'Gazlı amortisör: oturak 10 cm yükselip alçalır.', glow: ['Seat_Height_Lever', 'Seat_Height_Lever_Mount'], tag: 'Bu kol',
    at: (t) => ({ seat: 10 * ping(t / 4.6) }) },
  yatis: { T: 7.0, view: 'side', text: 'Sırtlık en fazla 170° yatar.',
    at: (t) => ({ back: 96 + 74 * ping(t / 7.0, 0.16) }) },
  sallanma: { T: 3.6, view: 'rock', text: 'Sallanma modu. Hareket temsilîdir.',
    at: (t) => ({ tilt: 6 - 6 * Math.cos((t / 3.6) * Math.PI * 2) }) },
  kolcak: { T: 12, view: 'arm', text: '',
    at: (t) => {
      const ph = Math.floor(t / 3) % 4, u = (t % 3) / 3, w = Math.sin(u * Math.PI * 2);
      const v = { armH: 0, armD: 0, armW: 0, armA: 0 };
      if (ph === 0) v.armH = 10 * ping(u, 0.1);
      if (ph === 1) v.armD = 3 * w;
      if (ph === 2) v.armW = 2.5 * w;
      if (ph === 3) v.armA = 15 * w;
      return v;
    },
    phase: (t) => ['Yukarı-aşağı · 65–75 cm', 'İleri-geri · temsilî', 'İçe-dışa · temsilî', 'Açı · temsilî'][Math.floor(t / 3) % 4],
    glowAt: (t) => (Math.floor(t / 3) % 4 === 0 ? ['Armrest_R_Height_Trigger', 'Armrest_L_Height_Trigger'] : null),
    tagAt: (t) => (Math.floor(t / 3) % 4 === 0 ? 'Bu tetik' : null) },
};
let demo = null, demoT0 = 0;
const glowMats = new Map();
function glowSet(names, k) {
  // soft blue glow on the named lever meshes (own material copies, so nothing else lights up)
  for (const [name, ms] of glowMats) if (!names || !names.includes(name)) for (const m of ms) m.emissiveIntensity = 0;
  if (!names) return;
  for (const name of names) {
    let ms = glowMats.get(name);
    if (!ms) {
      const root = chairRoot.getObjectByName(name);
      if (!root) continue;
      ms = [];
      root.traverse((o) => {
        if (!o.isMesh) return;
        const m = o.material.clone(); o.material = m;
        m.emissive = new THREE.Color(0x3f86ff);
        ms.push(m);
      });
      glowMats.set(name, ms);
    }
    for (const m of ms) m.emissiveIntensity = k;
  }
}
function startDemo(id) {
  if (demo) delete demo._paused;
  demo = id ? DEMOS[id] : null;
  if (demo) delete demo._paused;
  demoT0 = performance.now();
  for (const c of document.querySelectorAll('.card')) {
    const on = c.dataset.demo === id;
    c.setAttribute('aria-pressed', String(on));
    if (on) c.style.setProperty('--loop', DEMOS[id].T + 's');
  }
  demoNow.textContent = demo ? demo.text : '';
  if (!demo) { glowSet(null); setTargets(DEFAULTS, 7); return; }
  setTargets({ ...DEFAULTS, ...demo.at(0) }, 7);
  goView(demo.view === 'lever' ? 'lever' : demo.view);
}
for (const c of document.querySelectorAll('.card')) {
  c.addEventListener('click', () => startDemo(c.getAttribute('aria-pressed') === 'true' ? null : c.dataset.demo));
}
const demoTime = (now) => (demo && demo._paused !== undefined ? demo._paused : (now - demoT0) / 1000);
function stepDemo(now) {
  if (!demo) return;
  const t = demoTime(now);
  if (reduceMotion) { setTargets({ ...DEFAULTS, ...demo.at(demo.T * 0.25) }); return; }
  Object.assign(target, DEFAULTS, demo.at(t));
  omega = 14;
  const g = demo.glowAt ? demo.glowAt(t) : demo.glow;
  const pulse = 0.55 + 0.45 * Math.sin(t * Math.PI * 2 / 1.4);
  glowSet(g, g ? 1.4 * pulse + 0.3 : 0);
  const ph = demo.phase ? demo.phase(t) : demo.text;
  if (demoNow.textContent !== ph) demoNow.textContent = ph;
  poseDirty = true;
}

/* ------------------------------------------------------------------ *
 * Camera: framed on the visible free area (the dock never covers the chair)
 * ------------------------------------------------------------------ */
const VIEWS = {
  front34: { az: -36, el: 12, turntable: true },
  fit: { az: -74, el: 7, pad: 0.9 },
  side: { az: -90, el: 6 },
  arm: { az: -30, el: 22, pad: 0.94 },
  rock: { az: -84, el: 6 },
  share: { az: -46, el: 9, box: 'fit' },
  fitRest: { az: -50, el: 10, box: 'fit', pad: 0.9 },
  lever: { az: -64, el: 3 },
  dims: { az: -30, el: 14, pad: 0.86 },
};
const UP = new THREE.Vector3(0, 1, 0);
let camTween = null, autoTouched = false, curView = 'front34';
const free = { x: 0, y: 0, w: 1, h: 1 }, freeT = { x: 0, y: 0, w: 1, h: 1 };

const framePts = [];
function prepFraming(root) {
  // a few hundred vertices per part (plus each part's extreme vertices) frame the model tightly
  root.traverse((o) => {
    if (!o.isMesh || /Contact_Shadow/.test(o.name)) return;
    const pos = o.geometry.attributes.position, n = pos.count;
    const step = Math.max(1, Math.floor(n / 240)), ext = [0, 0, 0, 0, 0, 0], arr = [];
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
// a framing target: bounding box plus the points the camera fits to the free area
class Frame {
  constructor() { this.box = new THREE.Box3(); this.pts = []; }
  add(x, y, z) { this.box.expandByPoint(new THREE.Vector3(x, y, z)); this.pts.push(x, y, z); return this; }
  union(f) { this.box.union(f.box); for (let i = 0; i < f.pts.length; i++) this.pts.push(f.pts[i]); return this; }
}
function chairBox(V, filter, every = 2) {
  return withPose(V, () => {
    const F = new Frame(), v = new THREE.Vector3();
    for (const f of framePts) {
      if (filter && !filter(f.mesh)) continue;
      const m = f.mesh.matrixWorld, A = f.pts, n = A.length / 3;
      for (let i = 0; i < n; i++) {
        if (i % every && i < n - 6) continue;   // keep the extreme vertices
        v.set(A[i * 3], A[i * 3 + 1], A[i * 3 + 2]).applyMatrix4(m); F.add(v.x, v.y, v.z);
      }
    }
    return F;
  });
}
const underArm = (S) => (m) => { let a = m; while (a) { if (a === N.arm[S].h || a.name === `Armrest_${S}_Base_Shoe`) return true; a = a.parent; } return false; };
let boxes = {};
function computeBoxes() {
  const all = chairBox(DEFAULTS);
  boxes.front34 = all;
  boxes.lever = chairBox({ ...DEFAULTS, seat: 10 }).union(all);
  boxes.side = chairBox({ ...DEFAULTS, back: 170 }).union(all);
  boxes.rock = chairBox({ ...DEFAULTS, tilt: 12 }).union(all);
  boxes.side.union(boxes.rock);
  const arms = (m) => underArm('R')(m) || underArm('L')(m);
  const arm = chairBox({ ...DEFAULTS, armH: 10, armW: 2.5, armD: 3 }, arms, 1);
  arm.union(chairBox({ ...DEFAULTS, armW: -2.5, armD: -3, armA: 15 }, arms, 1));
  arm.union(chairBox({ ...DEFAULTS, armA: -15 }, arms, 1));
  arm.union(chairBox(DEFAULTS, (m) => /^Seat_Cushion/.test(m.name) || /^Seat_Cushion/.test(m.parent?.name || '')));
  boxes.arm = arm.union(all);   // whole chair in view, armrests at their extremes
  boxes.dims = chairBox({ ...DEFAULTS, armW: 2.5 });   // + the dimension lines and labels (buildDims)
}
function figureFrame(H) {
  const pr = PRESETS[preset];
  const f = fitFor(H, preset);
  const F = chairBox(f.values, null, 3);
  withPose(f.values, () => {
    const env = makeEnv(f.values); env.rest = pr.rest; man.solve(env, H);
    const v = new THREE.Vector3();
    for (const o of Object.values(man.parts)) {
      const p = o.geometry.attributes.position;
      for (let i = 0; i < p.count; i += 9) { v.fromBufferAttribute(p, i).applyMatrix4(o.matrix); F.add(v.x, v.y, v.z); }
    }
  });
  return F;
}
function figureBox() {
  // scale for the tallest figure in the current style (the camera stays put while dragging),
  // centred on a mid-height figure so shorter people do not end up off to one side
  const F = figureFrame(2.0);
  F.centre = figureFrame(1.75);
  poseDirty = true;
  return F;
}
function viewForMode(m) {
  if (m === 'sana-gore') return preset === 'dinlenme' ? 'fitRest' : 'fit';
  if (m === 'olculer') return 'dims';
  if (m === 'hareketler') return demo ? (demo.view === 'lever' ? 'lever' : demo.view) : 'front34';
  return 'front34';
}
function camBasis(v) {
  const az = v.az * DEG, el = v.el * DEG;
  const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  const fwd = dir.clone().negate();
  const right = new THREE.Vector3().crossVectors(fwd, UP).normalize();
  const up = new THREE.Vector3().crossVectors(right, fwd).normalize();
  return { dir, right, up, el };
}
function viewPose(name) {
  const v = VIEWS[name];
  const { dir, right, up, el } = camBasis(v);
  const F = boxes[v.box || name] || boxes.front34;
  const H = stage.clientHeight || 1;
  const tV = Math.tan(camera.fov * DEG / 2);
  const tVf = tV * (freeT.h / H), tHf = tV * (freeT.w / H);
  const pad = v.pad || 0.9;
  const o = new THREE.Vector3();
  const fit = (P, Pc) => {
    // centre on the model's projected extents (the turntable view keeps its axis upright)
    const c = F.box.getCenter(new THREE.Vector3());
    let u0 = Infinity, u1 = -Infinity, h0 = Infinity, h1 = -Infinity;
    for (let i = 0; i < Pc.length; i += 3) {
      o.set(Pc[i] - c.x, Pc[i + 1] - c.y, Pc[i + 2] - c.z);
      const u = o.dot(right), h = o.dot(up);
      if (u < u0) u0 = u; if (u > u1) u1 = u; if (h < h0) h0 = h; if (h > h1) h1 = h;
    }
    if (v.turntable) c.y += (h0 + h1) / 2 / Math.cos(el);
    else c.addScaledVector(right, (u0 + u1) / 2).addScaledVector(up, (h0 + h1) / 2);
    let d = 0;
    for (let i = 0; i < P.length; i += 3) {
      o.set(P[i] - c.x, P[i + 1] - c.y, P[i + 2] - c.z);
      const u = o.dot(right), w = o.dot(dir), h = o.dot(up);
      d = Math.max(d, w + Math.abs(u) / (tHf * pad), w + Math.abs(h) / (tVf * pad));
    }
    return { p: c.clone().addScaledVector(dir, d), t: c, d };
  };
  if (!F.labels) return fit(F.pts, F.centre ? F.centre.pts : F.pts);
  // labels have a fixed size in pixels and must fit too: their corners become points at the
  // label's depth (a few passes, as the scale settles). Each label layout is tried; the first one
  // wins unless another frames the model clearly larger.
  const mpp = tV / (H / 2);   // metres per pixel at distance 1
  let best = null;
  for (const layout of F.layouts) {
    const L = F.labels(layout);
    let r = fit(F.pts, F.pts);
    for (let pass = 0; pass < 4; pass++) {
      const P = F.pts.slice();
      for (const l of L) {
        const k = (r.d - o.copy(l.p).sub(r.t).dot(dir)) * mpp;
        for (const x of [l.box[0], l.box[1]]) for (const y of [l.box[2], l.box[3]]) {
          o.copy(l.p).addScaledVector(right, x * k).addScaledVector(up, -y * k);
          P.push(o.x, o.y, o.z);
        }
      }
      r = fit(P, P);
    }
    r.layout = layout;
    if (!best || r.d < best.d * 0.97) best = r;
  }
  return best;
}
function goView(name, opts = {}) {
  if (!ready) return;
  curView = name;
  const { p, t, d, layout } = viewPose(name);
  if (layout) dimLayout = layout;
  controls.minDistance = d * 0.45; controls.maxDistance = d * 2.2;
  controls.enableDamping = false; controls.update(); controls.enableDamping = true;
  if (opts.instant || reduceMotion) { camera.position.copy(p); controls.target.copy(t); camTween = null; camera.lookAt(t); wake(); return; }
  camTween = { p0: camera.position.clone(), t0: controls.target.clone(), p1: p, t1: t, start: performance.now(), dur: (opts.dur ?? 1.1) * 1000 };
  wake();
}
const _s0 = new THREE.Spherical(), _s1 = new THREE.Spherical(), _v = new THREE.Vector3(), _sp = new THREE.Spherical();
function stepCam(now) {
  if (!camTween) return false;
  const c = camTween;
  const u = clamp((now - c.start) / c.dur, 0, 1), e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
  const t = c.t0.clone().lerp(c.t1, e);
  _s0.setFromVector3(_v.copy(c.p0).sub(c.t0));
  _s1.setFromVector3(_v.copy(c.p1).sub(c.t1));
  let dTheta = _s1.theta - _s0.theta;
  if (dTheta > Math.PI) dTheta -= 2 * Math.PI;
  if (dTheta < -Math.PI) dTheta += 2 * Math.PI;
  _sp.set(lerp(_s0.radius, _s1.radius, e), lerp(_s0.phi, _s1.phi, e), _s0.theta + dTheta * e);
  camera.position.setFromSpherical(_sp).add(t);
  controls.target.copy(t);
  camera.lookAt(t);
  if (u >= 1) camTween = null;
  return true;
}
controls.addEventListener('start', () => {
  camTween = null;
  if (controls.autoRotate) { controls.autoRotate = false; autoTouched = true; }
});
controls.addEventListener('change', wake);

// free area = the stage minus the dock and the title
function measureFree() {
  const W = stage.clientWidth, H = stage.clientHeight;
  const dr = dock.getBoundingClientRect(), br = $('.brand').getBoundingClientRect();
  const side = dr.left > W * 0.4 && dr.top < H * 0.5;   // dock on the right (desktop / landscape)
  let r;
  if (side) {
    const top = EMBED ? 8 : Math.max(16, br.bottom * 0.6);
    r = { x: 0, y: top, w: Math.max(80, dr.left - 12), h: H - top - 8 };
  } else {
    const ph = panes.dataset.h ? +panes.dataset.h : panes.getBoundingClientRect().height;
    const dockTop = H - (dr.height - panes.getBoundingClientRect().height + ph);
    const top = EMBED ? 8 : br.bottom + 4;
    r = { x: 0, y: top, w: W, h: Math.max(80, dockTop - top - 6) };
  }
  Object.assign(freeT, r);
  const fe = $('#free').style;
  stage.style.setProperty('--fx', r.x + 'px'); stage.style.setProperty('--fy', r.y + 'px');
  stage.style.setProperty('--fw', r.w + 'px'); stage.style.setProperty('--fh', r.h + 'px');
  void fe;
}
function stepFree(dt) {
  let moving = false;
  const k = reduceMotion ? 1 : 1 - Math.exp(-dt / 0.09);
  for (const key of ['x', 'y', 'w', 'h']) {
    const d = freeT[key] - free[key];
    if (Math.abs(d) > 0.3) { free[key] += d * k; moving = true; } else free[key] = freeT[key];
  }
  const W = stage.clientWidth, H = stage.clientHeight;
  const cx = free.x + free.w / 2, cy = free.y + free.h / 2;
  camera.setViewOffset(W, H, -(cx - W / 2), -(cy - H / 2), W, H);
  return moving;
}

/* ------------------------------------------------------------------ *
 * "Ölçüler": dimension lines drawn on the model (catalogue values)
 * ------------------------------------------------------------------ */
const dims = new THREE.Group(); dims.name = 'Dimensions'; dims.visible = false; scene.add(dims);
const lineMats = [];
function dimLine(points, dashed = false, width = 1.6) {
  const g = new LineGeometry(); g.setPositions(points.flatMap((p) => [p.x, p.y, p.z]));
  // a soft white halo underneath keeps the line readable where it crosses the black parts
  for (const [color, lw, op, order] of [[0xffffff, width + 3, dashed ? 0.45 : 0.7, 3], [0x17191c, width, dashed ? 0.5 : 0.9, 4]]) {
    const m = new LineMaterial({ color, linewidth: lw, transparent: true, opacity: op, dashed, dashSize: 0.012, gapSize: 0.012, depthTest: true, depthWrite: false, worldUnits: false });
    lineMats.push(m);
    const l = new Line2(g, m); l.computeLineDistances(); l.renderOrder = order;
    dims.add(l);
  }
}
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const DIM_TAGS = [];
let dimLayout = 'side';
// label placement relative to its anchor point (CSS transform, and the box it covers in px)
const ANCHORS = {
  left: { css: 'translate(calc(-100% - 12px), -50%)', box: (w, h) => [-12 - w, -12, -h / 2, h / 2] },
  right: { css: 'translate(12px, -50%)', box: (w, h) => [12, 12 + w, -h / 2, h / 2] },
  above: { css: 'translate(-50%, calc(-100% - 8px))', box: (w, h) => [-w / 2, w / 2, -8 - h, -8] },
  below: { css: 'translate(-50%, 8px)', box: (w, h) => [-w / 2, w / 2, 8, 8 + h] },
  aboveStart: { css: 'translate(-14px, calc(-100% - 8px))', box: (w, h) => [-14, w - 14, -8 - h, -8] },
  centre: { css: 'translate(-50%, -50%)', box: (w, h) => [-w / 2, w / 2, -h / 2, h / 2] },
};
function buildDims() {
  // measured on the model in the pose "Ölçüler" shows (lowest seat, armrests out)
  const V = { ...DEFAULTS, armW: 2.5 };
  const partBox = (name) => withPose(V, () => new THREE.Box3().setFromObject(chairRoot.getObjectByName(name), true));
  const all = chairBox(V, null, 1), F = boxes.dims;
  const top = all.box.max.y;                                       // ~1.353 m at the lowest seat
  let tx = 0, tz = -0.19;                                          // where the backrest top is
  for (let i = 0, b = -Infinity; i < all.pts.length; i += 3) if (all.pts[i + 1] > b) { b = all.pts[i + 1]; tx = all.pts[i]; tz = all.pts[i + 2]; }
  const padR = partBox('Armrest_R_Pad'), padL = partBox('Armrest_L_Pad'), pillow = partBox('Lumbar_Support_Cover');
  const { up, right } = camBasis(VIEWS.dims);
  const hOf = (x, y, z) => up.x * x + up.y * y + up.z * z;           // height on screen in the dims view
  const yFor = (h, x, z) => (h - up.x * x - up.z * z) / up.y;
  const add = (...pts) => { for (const p of pts) F.add(p.x, p.y, p.z); };

  // overall height: beside the chair on the side the camera looks from, floor to the top of the backrest
  const hx = all.box.min.x - 0.07, hz = tz;
  dimLine([V3(hx, 0, hz), V3(hx, top, hz)]);
  dimLine([V3(hx - 0.025, 0, hz), V3(hx + 0.025, 0, hz)]);
  dimLine([V3(hx - 0.025, top, hz), V3(hx + 0.025, top, hz)]);
  dimLine([V3(tx, top, tz), V3(hx - 0.015, top, hz)], true, 1.2);
  add(V3(hx - 0.025, 0, hz), V3(hx - 0.025, top, hz), V3(hx + 0.025, top, hz));
  // (on narrow screens the label sits above the line, clear of the backrest top below it;
  //  on small ones it sits on the line, near its top)
  const uLine = right.x * hx + right.z * hz, uSpan = 0.3, uTop = right.x * tx + right.z * tz;
  let hTop = hOf(hx, top, hz);
  hTop += (hOf(tx, top, tz) - hTop) * clamp(uSpan / (uTop - uLine), 0, 1);   // the dashed top line under it
  for (let i = 0; i < all.pts.length; i += 3) {
    const x = all.pts[i], y = all.pts[i + 1], z = all.pts[i + 2];
    if (right.x * x + right.z * z < uLine + uSpan) hTop = Math.max(hTop, hOf(x, y, z));
  }
  DIM_TAGS.push({ v: '135–145 cm', k: 'yükseklik · katalog', at: {
    side: { p: V3(hx, top * 0.52, hz), anchor: 'left' },
    over: { p: V3(hx, yFor(hTop + 0.006, hx, hz), hz), anchor: 'aboveStart' },
    compact: { p: V3(hx, top * 0.84, hz), anchor: 'centre' } } });

  // armrest to armrest: at pad height, between the outer edges of the pads
  const wy = Math.max(padR.max.y, padL.max.y) + 0.004;
  const wz = (Math.max(padR.min.z, padL.min.z) + Math.min(padR.max.z, padL.max.z)) / 2;
  const x0 = padR.min.x - 0.003, x1 = padL.max.x + 0.003;
  dimLine([V3(x0, wy, wz), V3(x1, wy, wz)]);
  for (const x of [x0, x1]) dimLine([V3(x, wy - 0.04, wz), V3(x, wy + 0.035, wz)], false, 1.2);
  add(V3(x0, wy + 0.035, wz), V3(x1, wy + 0.035, wz));
  // (on narrow screens the label goes above the middle, clear of the lumbar pillow behind the line)
  const xc = (x0 + x1) / 2;
  let hPil = -Infinity;
  for (const x of [pillow.min.x, pillow.max.x]) for (const z of [pillow.min.z, pillow.max.z]) hPil = Math.max(hPil, hOf(x, pillow.max.y, z));
  const w80 = { p: V3(xc, Math.max(wy + 0.03, yFor(hPil + 0.012, xc, wz)), wz), anchor: 'above' };
  DIM_TAGS.push({ v: '80 cm', k: 'kolçaktan kolçağa · katalog', at: {
    side: { p: V3(x1 + 0.01, wy, wz), anchor: 'right' }, over: w80, compact: w80 } });

  // seat 55 x 55: outline on the seat top, the width along its front edge
  const sy = 0.492, sx = 0.275, z0 = -0.2, z1 = 0.35;
  dimLine([V3(-sx, sy - 0.02, z1), V3(sx, sy - 0.02, z1)]);
  for (const s of [-1, 1]) dimLine([V3(s * sx, sy - 0.045, z1), V3(s * sx, sy + 0.005, z1)], false, 1.2);
  dimLine([V3(-sx, sy, z0), V3(-sx, sy, z1), V3(sx, sy, z1), V3(sx, sy, z0)], true, 1.2);
  const s55 = { p: V3(0, sy - 0.045, z1), anchor: 'below' };
  DIM_TAGS.push({ v: '55 × 55 cm', k: 'oturak · katalog', at: {
    side: { p: V3(sx + 0.01, sy - 0.02, z1), anchor: 'right' }, over: s55, compact: s55 } });

  // base: circle on the floor and its diameter
  const r = 0.685 / 2, circle = [];
  for (let i = 0; i <= 96; i++) { const a = (i / 96) * Math.PI * 2; circle.push(V3(Math.cos(a) * r, 0.004, Math.sin(a) * r + 0.015)); }
  dimLine(circle, true, 1.2);
  dimLine([V3(-r, 0.004, 0.015), V3(r, 0.004, 0.015)]);
  for (const s of [-1, 1]) dimLine([V3(s * r, 0.004, -0.015), V3(s * r, 0.004, 0.045)], false, 1.2);
  for (let i = 0; i < 96; i += 8) add(circle[i]);
  const foot = { p: V3(0, 0.004, 0.015 + r), anchor: 'below' };
  DIM_TAGS.push({ v: 'Ø 68,5 cm', k: 'yıldız ayak · katalog', at: { side: foot, over: foot, compact: foot } });

  F.layouts = ['side', 'over', 'compact'];
  F.labels = (layout) => DIM_TAGS.map((t) => {
    const a = t.at[layout], w = t.el.offsetWidth || 130, h = t.el.offsetHeight || 40;
    return { p: a.p, box: ANCHORS[a.anchor].box(w + 8, h + 8) };
  });
  for (const t of DIM_TAGS) {
    const el = document.createElement('div'); el.className = 'tag off';
    const b = document.createElement('b'); b.textContent = t.v;
    const s = document.createElement('small'); s.textContent = t.k;
    el.append(b, s); tagsEl.append(el); t.el = el;
  }
}
// lever tag: pill + leader line to the lever
const leverTag = document.createElement('div'); leverTag.className = 'tag hot off'; leverTag.innerHTML = '<b></b>'; tagsEl.append(leverTag);
const svgNS = 'http://www.w3.org/2000/svg';
const leader = document.createElementNS(svgNS, 'line'); leader.setAttribute('class', 'hotline');
const leaderDot = document.createElementNS(svgNS, 'circle'); leaderDot.setAttribute('class', 'dot'); leaderDot.setAttribute('r', '4.5');
const leaderG = document.createElementNS(svgNS, 'g'); leaderG.setAttribute('class', 'off'); leaderG.append(leader, leaderDot); svg.append(leaderG);

const _proj = new THREE.Vector3();
function toScreen(p) {
  _proj.copy(p).project(camera);
  const W = stage.clientWidth, H = stage.clientHeight;
  return { x: (_proj.x * 0.5 + 0.5) * W, y: (-_proj.y * 0.5 + 0.5) * H, z: _proj.z };
}
function updateOverlay(now) {
  const W = stage.clientWidth, H = stage.clientHeight;
  for (const m of lineMats) m.resolution.set(W, H);
  const showDims = mode === 'olculer' && ready;
  for (const t of DIM_TAGS) {
    if (!t.el) continue;
    t.el.classList.toggle('off', !showDims);
    if (!showDims) continue;
    const a = t.at[dimLayout] || t.at.side, s = toScreen(a.p);
    t.el.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px) ${ANCHORS[a.anchor].css}`;
  }
  // lever highlight
  let lever = null, label = null;
  if (mode === 'hareketler' && demo) {
    const t = demoTime(now);
    const names = demo.glowAt ? demo.glowAt(t) : demo.glow;
    label = demo.tagAt ? demo.tagAt(t) : demo.tag;
    if (names && label) {
      const o = chairRoot.getObjectByName(names[0]);
      if (o) lever = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
    }
  }
  const on = !!lever;
  leverTag.classList.toggle('off', !on); leaderG.classList.toggle('off', !on);
  if (on) {
    const s = toScreen(lever);
    const dx = s.x < free.x + free.w * 0.5 ? -1 : 1;
    const tx = clamp(s.x + dx * 70, free.x + 50, free.x + free.w - 50), ty = clamp(s.y + 52, free.y + 20, free.y + free.h - 20);
    leverTag.querySelector('b').textContent = label;
    leverTag.style.transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) translate(-50%, -50%)`;
    leader.setAttribute('x1', s.x.toFixed(1)); leader.setAttribute('y1', s.y.toFixed(1));
    leader.setAttribute('x2', tx.toFixed(1)); leader.setAttribute('y2', ty.toFixed(1));
    leaderDot.setAttribute('cx', s.x.toFixed(1)); leaderDot.setAttribute('cy', s.y.toFixed(1));
  }
}

/* ------------------------------------------------------------------ *
 * Modes
 * ------------------------------------------------------------------ */
let mode = html.dataset.mode || 'incele';
const tabs = [...document.querySelectorAll('.modes [data-mode]')];
function sizePanes(instant) {
  const pane = $(`#pane-${mode}`);
  const side = matchMedia('(min-width: 900px), (max-height: 520px) and (orientation: landscape)').matches;
  if (side) { panes.style.height = ''; delete panes.dataset.h; panes.classList.remove('capped'); return; }
  // on short screens the sheet stops at ~62% of the height and its content scrolls,
  // so the chair keeps a useful share of the screen
  const chrome = dock.getBoundingClientRect().height - panes.getBoundingClientRect().height;
  const maxH = Math.max(140, Math.round(window.innerHeight * 0.62 - chrome));
  const h = Math.min(pane.scrollHeight, maxH);
  panes.classList.toggle('capped', pane.scrollHeight > maxH);
  panes.dataset.h = h;
  if (instant) { panes.style.transition = 'none'; panes.style.height = h + 'px'; void panes.offsetHeight; panes.style.transition = ''; }
  else panes.style.height = h + 'px';
}
function setMode(m, opts = {}) {
  if (!/^(incele|sana-gore|hareketler|olculer)$/.test(m)) m = 'incele';
  const prev = mode; mode = m;
  html.dataset.mode = m;
  for (const t of tabs) { const on = t.dataset.mode === m; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; }
  for (const p of document.querySelectorAll('.pane')) p.hidden = p.id !== `pane-${m}`;
  sizePanes(opts.instant);
  measureFree();
  if (!opts.keepHash) {
    const url = new URL(location.href); url.searchParams.delete('mod'); url.hash = m === 'incele' ? '' : m;
    history.replaceState(null, '', url.pathname + url.search + url.hash);
  }
  if (!ready) return;
  if (prev === 'hareketler' && m !== 'hareketler') { demo = null; glowSet(null); for (const c of document.querySelectorAll('.card')) c.setAttribute('aria-pressed', 'false'); }
  controls.autoRotate = m === 'incele' && !autoTouched && !reduceMotion;
  manFadeTarget = m === 'sana-gore' && manOn ? 1 : 0;
  dims.visible = m === 'olculer';
  if (m === 'sana-gore') { boxes.fit = figureBox(); updateFit(); warmFits(); }
  else if (m === 'olculer') setTargets({ ...DEFAULTS, armW: 2.5 }, 8);
  else if (m === 'hareketler') { if (!demo) startDemo('yukseklik'); }
  else setTargets(DEFAULTS, 8);
  goView(viewForMode(m), { instant: opts.instant });
  wake();
}
for (const t of tabs) {
  t.addEventListener('click', () => setMode(t.dataset.mode));
  t.addEventListener('keydown', (e) => {
    const i = tabs.indexOf(t);
    const j = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null;
    if (j === null) return;
    e.preventDefault();
    const n = tabs[(j + tabs.length) % tabs.length]; n.focus(); setMode(n.dataset.mode);
  });
}
addEventListener('hashchange', () => { const m = location.hash.slice(1) || 'incele'; if (m !== mode) setMode(m, { keepHash: true }); });

/* ------------------------------------------------------------------ *
 * AR: iPhone/iPad Quick Look (USDZ) or Android Scene Viewer (GLB)
 * ------------------------------------------------------------------ */
(function setupAR() {
  const a = $('#ar');
  const ua = navigator.userAgent;
  const probe = document.createElement('a');
  const quickLook = !!(probe.relList && probe.relList.supports && probe.relList.supports('ar'));
  const android = /android/i.test(ua) && !/firefox|oculusbrowser/i.test(ua);
  if (location.hash === '#ar-yok') return;
  if (quickLook) {
    a.rel = 'ar';
    a.href = 'sporte-srt-aytasi.usdz#allowsContentScaling=0';
    a.hidden = false;
  } else if (android) {
    const file = new URL('sporte-srt-aytasi-ar.glb', location.href).href;
    const back = location.href.split('#')[0] + '#ar-yok';
    a.href = 'intent://arvr.google.com/scene-viewer/1.0?file=' + encodeURIComponent(file) +
      '&mode=ar_preferred&resizable=false&title=' + encodeURIComponent('Calitte Sporte SRT · Aytaşı') +
      '#Intent;scheme=https;package=com.google.android.googlequicksearchbox;action=android.intent.action.VIEW;S.browser_fallback_url=' +
      encodeURIComponent(back) + ';end;';
    if (EMBED) a.target = '_top';
    a.hidden = false;
  }
})();
if (!matchMedia('(pointer: coarse)').matches) $('#pane-incele .lead').textContent = 'Sürükleyip çevirin, kaydırarak yakınlaştırın.';

/* ------------------------------------------------------------------ *
 * Loop
 * ------------------------------------------------------------------ */
function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  sizePanes(true);
  measureFree();
  Object.assign(free, freeT);
  stepFree(0);
  camera.updateProjectionMatrix();
  if (ready && !camTween) goView(curView, { instant: true });
  wake();
}
new ResizeObserver(resize).observe(stage);

let last = performance.now();
renderer.setAnimationLoop((now) => {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (!ready) return;
  stepDemo(now);
  const springs = stepSprings(dt);
  const footMoving = manFade > 0.001 && stepFootrest(dt);
  const fade = manFade !== manFadeTarget;
  if (fade) {
    manFade = reduceMotion ? manFadeTarget : clamp(manFade + Math.sign(manFadeTarget - manFade) * dt / 0.35, 0, 1);
    man.setFade(smooth(manFade)); poseDirty = true;
  }
  if (poseDirty) {
    applyRig(cur); chairRoot.updateMatrixWorld(true);
    solveFigure();
    poseDirty = false; shadowDirty = true;
  }
  const freeMoving = stepFree(dt);
  if (freeMoving) camera.updateProjectionMatrix();
  const camMoving = stepCam(now);
  const ctrl = camMoving ? false : controls.update(dt);
  const active = springs || fade || footMoving || camMoving || ctrl || freeMoving || controls.autoRotate || (!!demo && demo._paused === undefined);
  if (active || needs > 0) {
    if (shadowDirty) { renderer.shadowMap.needsUpdate = true; shadowDirty = false; }
    renderer.render(scene, camera);
    updateOverlay(now);
    if (!active) needs = Math.max(0, needs - 1);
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
      gltf = await loader.loadAsync('assets/chair.glb', (e) => { if (e.total) $('.loader i').style.transform = `scaleX(${e.loaded / e.total})`; });
    } catch (err2) {
      showError('Model yüklenemedi. Sayfayı yenileyip tekrar deneyin.');
      console.error(err2);
      return;
    }
  }
  chairRoot = gltf.scene;
  bindRig(chairRoot);
  patchDents();
  scene.add(chairRoot);
  prepFraming(chairRoot);
  buildSurfaces();
  computeBoxes();
  buildDims();
  applyRig(cur); chairRoot.updateMatrixWorld(true);
  ready = true;
  resize();
  paintSlider();
  setMode(mode, { instant: true, keepHash: true });
  if (mode === 'sana-gore') { manFade = manFadeTarget; man.setFade(manFade); Object.assign(cur, target); stat.cur = stat.target; }
  applyRig(cur); chairRoot.updateMatrixWorld(true); solveFigure();
  renderer.shadowMap.needsUpdate = true;
  renderer.compile(scene, camera);
  renderer.render(scene, camera);
  requestAnimationFrame(() => html.classList.add('ready'));
  window.sporte.ready = true;
}

// small public hook (embedding, automated checks, poster rendering)
window.sporte = {
  ready: false, scene, renderer, camera, controls, man,
  get mode() { return mode; },
  setMode: (m) => setMode(m),
  setHeight(cm, opts = {}) { boy.value = String(cm); paintSlider(); updateFit({ instantStature: !!opts.instant }); if (opts.instant) { Object.assign(cur, target); for (const k of KEYS) vel[k] = 0; } },
  setPreset(p) { document.querySelector(`.presets [data-preset="${p}"]`)?.click(); },
  demo: (id) => startDemo(id),
  settle() { for (const k of KEYS) { cur[k] = target[k]; vel[k] = 0; } stat.cur = stat.target; stat.vel = 0; manFade = manFadeTarget; man.setFade(smooth(manFade)); footOn = (lastFit?.info.footDeficit || 0) > 0.015; footV = footOn ? 1 : 0; if (camTween) { camera.position.copy(camTween.p1); controls.target.copy(camTween.t1); camTween = null; } Object.assign(free, freeT); stepFree(0); camera.updateProjectionMatrix(); controls.update(); poseDirty = true; wake(); },
  info: () => ({ mode, preset, target: { ...target }, cur: { ...cur }, fit: lastFit && { values: lastFit.values, rawLift: lastFit.rawLift, info: lastFit.info }, man: man.info }),
  stopAuto() { controls.autoRotate = false; autoTouched = true; },
  // transparent PNG of the chair in the opening view, cropped to the framing box (for the poster)
  // (opts.view: a VIEWS name; opts.current: keep the current pose, e.g. the seated figure)
  posterPNG(size = 1400, opts = {}) {
    const view = opts.view || 'front34';
    const W0 = stage.clientWidth, H0 = stage.clientHeight;
    const keep = { p: camera.position.clone(), t: controls.target.clone(), free: { ...freeT } };
    if (!opts.current) { applyRig(DEFAULTS); chairRoot.updateMatrixWorld(true); }
    renderer.setPixelRatio(1); renderer.setSize(size, size, false);
    camera.aspect = 1; camera.clearViewOffset();
    Object.assign(freeT, { x: 0, y: 0, w: H0, h: H0 });
    // render smaller than the page frames it, so the soft floor shadow fits inside the image
    const keepPad = VIEWS[view].pad; VIEWS[view].pad = 0.72;
    const { p, t } = viewPose(view);
    VIEWS[view].pad = keepPad;
    camera.position.copy(p); camera.lookAt(t); camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
    // crop to the projected framing box, symmetric about the centre (the box the camera frames)
    let mx = 0, my = 0; const F = boxes[opts.box || VIEWS[view].box || view] || boxes.front34, v = new THREE.Vector3();
    for (let i = 0; i < F.pts.length; i += 3) { v.set(F.pts[i], F.pts[i + 1], F.pts[i + 2]).project(camera); mx = Math.max(mx, Math.abs(v.x)); my = Math.max(my, Math.abs(v.y)); }
    v.copy(t).project(camera);
    renderer.shadowMap.needsUpdate = true; renderer.render(scene, camera);
    // the framed content plus 10% on each side; the page shows it at 108% of the free area (CSS)
    const cw = Math.round(mx * 1.2 * size), ch = Math.round(my * 1.2 * size);
    const cx = (v.x * 0.5 + 0.5) * size, cy = (-v.y * 0.5 + 0.5) * size;
    const c2 = document.createElement('canvas'); c2.width = cw; c2.height = ch;
    c2.getContext('2d').drawImage(renderer.domElement, cx - cw / 2, cy - ch / 2, cw, ch, 0, 0, cw, ch);
    const url = c2.toDataURL('image/png');
    Object.assign(freeT, keep.free);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    camera.position.copy(keep.p); controls.target.copy(keep.t);
    resize(); applyRig(cur); chairRoot.updateMatrixWorld(true); poseDirty = true; wake();
    return url;
  },
  view(name, az, el, box) { if (az !== undefined) VIEWS[name] = { az, el, box }; goView(name, { instant: true }); },
  pauseDemo(t) { if (demo) { demo._paused = t; wake(); } },
  frame() { applyRig(cur); chairRoot.updateMatrixWorld(true); solveFigure(); renderer.shadowMap.needsUpdate = true; renderer.render(scene, camera); updateOverlay(performance.now()); },
  // contacts of the current figure in cm (positive = pressing into the padding, negative = gap)
  measure() { const m = man.measure(); return m && { ...m, fit: lastFit && { values: lastFit.values, rawLift: lastFit.rawLift, neckRaw: lastFit.neckRaw } }; },
};

paintSlider();
setMode(mode, { instant: true, keepHash: true });
load();
