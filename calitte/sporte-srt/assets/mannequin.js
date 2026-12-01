// Seated reference figure: a frosted, artist's-mannequin style body that sits in the chair.
// Segment lengths are fractions of stature from standard 50th-percentile data (ISO 7250,
// Drillis–Contini). The pose is solved against the real chair surfaces (seat top, backrest front,
// armrest pads) every time the chair or the stature changes, so it follows the chair as it moves.
import * as THREE from 'three';

const DEG = Math.PI / 180;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;

// Body ratios (x stature H). Seated landmarks above the compressed seat, trunk upright:
//   sitting height 0.52 · shoulder (acromion) 0.34 · elbow rest 0.133 · nape 0.42
//   popliteal 0.25 + shoe · buttock–popliteal 0.28 · buttock–knee 0.34
// Torso offsets are from the midpoint of the hip joints, in the torso frame (y up the trunk, z forward).
export const R = {
  hipAboveSeat: 0.05,             // hip joint centres above the compressed seat
  buttock: 0.065,                 // back of the buttocks behind the hip joints
  hipHalf: 0.050, kneeHalf: 0.062, ankleHalf: 0.066,
  thigh: 0.245, shank: 0.246,     // hip joint–knee joint, knee joint–ankle joint
  kneeR: 0.035,                   // back of the knee (thigh underside) below the knee joint
  ankleH: 0.053,                  // ankle joint above the floor, foot flat: 0.039 + a 0.014 shoe sole (≈2.5 cm)
  pelvis: [0, 0.016, -0.004],     // pelvis egg centre (half sizes 0.09 · 0.066 · 0.061)
  lumbar: [0, 0.094, -0.03],      // waist ball centre
  chest: [0, 0.22, -0.022],       // chest egg centre
  shoulder: [0.105, 0.265, -0.012], shoulderR: 0.028,   // joint centre; acromion = joint + ball radius
  neckBase: [0, 0.285, -0.016], neck: 0.095, headUp: 0.026,
  nape: 0.37,                     // back of the neck, above the hip joints along the trunk
  upperArm: 0.163, forearm: 0.146, hand: 0.098,
  elbowR: 0.0195,                 // elbow underside below the elbow joint
};
export const SHOE = 0.025;        // metres, for the seat-height rule (popliteal height + shoe)

// radius profiles (x H) along each limb, shared by the meshes and the solver
const PROF = {
  thigh: [[0, 0.05], [0.3, 0.047], [1, 0.035]],
  shank: [[0, 0.032], [0.28, 0.034], [1, 0.019]],
  upper: [[0, 0.029], [0.25, 0.03], [1, 0.0195]],
  fore: [[0, 0.0195], [0.3, 0.0215], [1, 0.015]],
  neck: [[0, 0.026], [1, 0.021]],
};
function profAt(prof, t) {
  let k = 0; while (k < prof.length - 2 && prof[k + 1][0] < t) k++;
  const [ta, ra] = prof[k], [tb, rb] = prof[k + 1];
  const u = clamp((t - ta) / (tb - ta), 0, 1);
  return lerp(ra, rb, u * u * (3 - 2 * u));
}

/* ---------------- geometry (unit stature; parts are scaled by H when placed) ---------------- */
function limb(len, prof, seg = 28) {
  // lathe along +Y from 0 (proximal joint) to len (distal joint), smooth radius profile, round caps
  const pts = [];
  const r0 = prof[0][1], r1 = prof[prof.length - 1][1];
  for (let i = 0; i <= 8; i++) { const a = -Math.PI / 2 + (i / 8) * (Math.PI / 2); pts.push(new THREE.Vector2(Math.cos(a) * r0, Math.sin(a) * r0)); }
  const N = 24;
  for (let i = 1; i < N; i++) pts.push(new THREE.Vector2(profAt(prof, i / N), (i / N) * len));
  for (let i = 0; i <= 8; i++) { const a = (i / 8) * (Math.PI / 2); pts.push(new THREE.Vector2(Math.cos(a) * r1, len + Math.sin(a) * r1)); }
  pts[0].x = 0; pts[pts.length - 1].x = 0;
  return new THREE.LatheGeometry(pts, seg);
}
function egg(ax, ay, az, k = 0, seg = 40, rings = 30) {
  // unit sphere profile, wider at the top (k > 0) or at the bottom (k < 0), scaled to half-sizes
  const pts = [];
  for (let i = 0; i <= rings; i++) {
    const a = -Math.PI / 2 + (i / rings) * Math.PI;
    const y = Math.sin(a), r = Math.cos(a) * (1 + k * y);
    pts.push(new THREE.Vector2(Math.max(0, r), y));
  }
  pts[0].x = 0; pts[pts.length - 1].x = 0;
  const g = new THREE.LatheGeometry(pts, seg);
  g.scale(ax, ay, az);
  return g;
}
const ball = (r) => new THREE.SphereGeometry(r, 28, 18);
// footrest: a low block with softly rounded edges (metres; bottom on the floor, centred in x and z)
const FOOTREST = { w: 0.44, d: 0.33, r: 0.035 };
function footrestGeometry(h) {
  const { w, d, r } = FOOTREST, sh = new THREE.Shape();
  sh.moveTo(-w / 2 + r, -d / 2); sh.lineTo(w / 2 - r, -d / 2); sh.quadraticCurveTo(w / 2, -d / 2, w / 2, -d / 2 + r);
  sh.lineTo(w / 2, d / 2 - r); sh.quadraticCurveTo(w / 2, d / 2, w / 2 - r, d / 2);
  sh.lineTo(-w / 2 + r, d / 2); sh.quadraticCurveTo(-w / 2, d / 2, -w / 2, d / 2 - r);
  sh.lineTo(-w / 2, -d / 2 + r); sh.quadraticCurveTo(-w / 2, -d / 2, -w / 2 + r, -d / 2);
  const b = Math.min(0.006, h / 3);
  const g = new THREE.ExtrudeGeometry(sh, { depth: Math.max(h - 2 * b, 0.0005), bevelEnabled: true, bevelThickness: b, bevelSize: Math.min(0.006, b * 1.5), bevelSegments: 3, curveSegments: 6 });
  g.rotateX(-Math.PI / 2); g.translate(0, b, 0);
  g.computeVertexNormals();
  return g;
}

/* ---------------- frosted material ----------------
 * A depth-only pass first, then a soft translucent colour pass with depthFunc <=, so overlapping
 * parts never double up; edges get denser and a little cooler, like thick frosted glass. */
function makeMaterials() {
  const depth = new THREE.MeshBasicMaterial({ colorWrite: false });
  const color = new THREE.MeshStandardMaterial({
    color: 0xcddcee, roughness: 0.24, metalness: 0,
    transparent: true, depthWrite: false, depthFunc: THREE.LessEqualDepth,
  });
  const u = { uEdge: { value: new THREE.Color(0x46689a) }, uA: { value: 0.3 }, uB: { value: 0.92 }, uFade: { value: 1 } };
  color.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.fragmentShader = 'uniform vec3 uEdge; uniform float uA; uniform float uB; uniform float uFade;\n' + sh.fragmentShader.replace(
      '#include <opaque_fragment>',
      `float fr = 1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0);
       float e = pow(fr, 1.6);
       vec3 col = mix(outgoingLight, uEdge, e * 0.7);
       gl_FragColor = vec4(col, mix(uA, uB, e) * uFade);`,
    );
  };
  color.customProgramCacheKey = () => 'frosted-v4';
  return { depth, color, u };
}

/* ---------------- mannequin ---------------- */
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const NY = new THREE.Vector3(0, -1, 0);
// rotate about +X so that a positive angle leans +Y backwards (towards -Z)
const rotX = (a, v) => v.applyAxisAngle(X, -a);
function decimate(arr, n) {
  if (arr.length <= n) return arr;
  const out = [], step = arr.length / n;
  for (let i = 0; i < n; i++) out.push(arr[Math.floor(i * step)]);
  return out;
}
const THIGH_T = [0.16, 0.22, 0.28, 0.34, 0.40, 0.46, 0.52, 0.58, 0.64, 0.70, 0.76, 0.82, 0.88, 0.94];

export class Mannequin {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'Mannequin';
    this.H = 1.75;
    this.mats = makeMaterials();
    this.parts = {};
    this.samples = {};
    this.info = {};
    this.spheres = [];
    this._build();
    // footrest for short users (a plain accessory, not part of the chair)
    this.footMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.92, metalness: 0, transparent: true, opacity: 0 });
    this.footrest = new THREE.Mesh(new THREE.BufferGeometry(), this.footMat);
    this.footrest.name = 'Footrest'; this.footrest.castShadow = true; this.footrest.receiveShadow = true; this.footrest.visible = false;
    this.group.add(this.footrest);
    this._footH = -1; this._footV = 0; this._fade = 1;
  }

  _part(name, geo, filter, n = 140) {
    const dm = new THREE.Mesh(geo, this.mats.depth);
    dm.renderOrder = 1; dm.castShadow = true; dm.receiveShadow = false;
    const cm = new THREE.Mesh(geo, this.mats.color);
    cm.renderOrder = 2; cm.castShadow = false; cm.receiveShadow = false;
    dm.add(cm);
    dm.name = 'Mannequin_' + name;
    dm.matrixAutoUpdate = false;
    dm.frustumCulled = false; cm.frustumCulled = false;
    this.group.add(dm);
    this.parts[name] = dm;
    if (filter) this._sample(name, geo, filter, n);
    return dm;
  }
  _sample(key, geo, filter, n) {
    const p = geo.attributes.position, out = [];
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); if (filter(v)) out.push(v.clone()); }
    this.samples[key] = decimate(out, n);
  }

  _build() {
    const pelvis = egg(0.09, 0.066, 0.061, -0.22);
    this._part('pelvis', pelvis, (v) => v.z < -0.025, 140);        // back of the pelvis (backrest contact)
    this._sample('pelvisSeat', pelvis, (v) => v.y < -0.04, 90);     // buttocks (seat contact)
    this._part('waist', (() => { const g = ball(0.05); g.scale(1.3, 1.0, 0.92); return g; })(), (v) => v.z < 0, 60);
    this._part('chest', egg(0.096, 0.096, 0.064, 0.2), (v) => v.z < 0 && v.y > -0.015, 140);   // upper back: shoulder blades
    this._part('neck', limb(R.neck + 0.012, PROF.neck), (v) => v.z < -0.012, 60);
    this._part('head', (() => { const g = egg(0.043, 0.064, 0.053, 0.2); g.rotateX(-0.24); g.translate(0, 0, 0.004); return g; })(), (v) => v.z < 0.01, 60);
    for (const s of ['L', 'R']) {
      this._part('shoulder' + s, ball(R.shoulderR));
      this._part('upper' + s, limb(R.upperArm, PROF.upper));
      this._part('elbow' + s, ball(R.elbowR));
      this._part('fore' + s, limb(R.forearm, PROF.fore));
      this._part('hand' + s, (() => { const g = egg(0.0195, 0.046, 0.0095, 0.12); g.translate(0, 0.043, 0); return g; })());
      this._part('thigh' + s, limb(R.thigh, PROF.thigh));
      this._part('knee' + s, ball(0.034));
      this._part('shank' + s, limb(R.shank, PROF.shank));
      this._part('ankle' + s, ball(0.02));
      this._part('foot' + s, (() => {
        // shoe-last shape along +Z; flat sole at y = -ankleH (foot frame origin = ankle joint)
        const g = egg(0.0275, 0.028, 0.074, 0.0, 32, 26);
        const p = g.attributes.position;
        for (let i = 0; i < p.count; i++) {
          let x = p.getX(i), y = p.getY(i); const z = p.getZ(i);
          y *= 1 - 0.34 * clamp((z + 0.01) / 0.08, 0, 1);    // instep lower towards the toes
          x *= 1 - 0.16 * clamp(-z / 0.06, 0, 1);            // narrower heel
          y = Math.max(y, -0.021);                           // flat sole
          p.setXYZ(i, x, y, z);
        }
        g.computeVertexNormals();
        g.translate(0, -(R.ankleH - 0.021), 0.038);
        return g;
      })());
    }
  }

  setVisible(v) { this.group.visible = v; }
  setFade(f) { this.mats.u.uFade.value = f; this.group.visible = f > 0.01; this._fade = f; this._footOpacity(); }
  _footOpacity() {
    const o = this._fade * this._footV;
    this.footMat.opacity = o; this.footMat.transparent = o < 0.999; this.footMat.depthWrite = o > 0.5;
  }

  _place(name, pos, bx, by, bz) {
    const s = this.H, o = this.parts[name];
    o.matrix.makeBasis(bx.clone().multiplyScalar(s), by.clone().multiplyScalar(s), bz.clone().multiplyScalar(s)).setPosition(pos);
    o.matrixWorldNeedsUpdate = true;
  }
  static limbBasis(d, hint) {
    const bx = new THREE.Vector3().crossVectors(d, hint);
    if (bx.lengthSq() < 1e-8) bx.set(1, 0, 0); else bx.normalize();
    const bz = new THREE.Vector3().crossVectors(bx, d).normalize();
    return [bx, bz];
  }
  _limb(name, a, b, hint, lenRef) {
    const d = new THREE.Vector3().subVectors(b, a); const L = d.length(); d.normalize();
    const [bx, bz] = Mannequin.limbBasis(d, hint);
    const k = lenRef ? L / (lenRef * this.H) : 1;
    const s = this.H, o = this.parts[name];
    o.matrix.makeBasis(bx.multiplyScalar(s), d.multiplyScalar(s * k), bz.multiplyScalar(s)).setPosition(a);
    o.matrixWorldNeedsUpdate = true;
  }
  _ball(name, p) {
    const o = this.parts[name], s = this.H;
    o.matrix.makeScale(s, s, s).setPosition(p);
    o.matrixWorldNeedsUpdate = true;
  }

  /**
   * Solve the seated pose against the chair (all positions in world space, metres).
   * env.seatTop(x, z)  -> seat top y at (x, z), or -Infinity off the seat
   * env.crestZ         -> z of the front roll's crest (the thighs may clear the seat beyond it)
   * env.backPen(p)     -> how far p is inside the backrest front beyond what the padding gives
   * env.backN          -> backrest forward normal; env.lean -> backrest surface lean from vertical (rad)
   * env.pads.L / .R    -> { a, b }: rear and front points on the pad top centre line
   * env.rest           -> reclined style: the head rests back
   */
  solve(env, H, dry = false, opts = {}) {
    const keepH = this.H;
    this.H = H;
    const s = H;
    const P = (rel, a, origin) => rotX(a, new THREE.Vector3(rel[0] * s, rel[1] * s, rel[2] * s)).add(origin);
    const cloud = (name, center, a, out) => {
      for (const p of this.samples[name]) out.push(rotX(a, new THREE.Vector3(p.x * s, p.y * s, p.z * s)).add(center));
      return out;
    };
    const hipJ = (side, hip) => new THREE.Vector3((side === 'L' ? 1 : -1) * R.hipHalf * s, 0, 0).add(hip);
    const thighDir = (side, a) => new THREE.Vector3((side === 'L' ? 1 : -1) * (R.kneeHalf - R.hipHalf) / R.thigh, -Math.sin(a), Math.cos(a)).normalize();
    const TL = R.thigh * s;
    const kneeTarget = (R.ankleH + R.shank) * s;       // knee joint height with the shank vertical, feet flat

    let hip = new THREE.Vector3(0, env.seatTop(0, 0.05) + R.hipAboveSeat * s, 0.0);
    let alpha = 0, extra = 2 * DEG, iters = 18, seatFit = null;
    const nz = Math.max(0.35, env.backN.z);
    // start from a nearby earlier pose when there is one (the live figure, or a chained fit)
    const w = opts.warm || (dry ? null : this._warm);
    if (w && Math.abs(w.H - H) < 0.03 && Math.abs(w.lean - env.lean) < 4 * DEG) {
      hip.copy(w.hip); alpha = w.alpha; extra = w.extra; iters = 6;
    }

    // Seat: the buttocks sink 1.5–3.5 cm into the cushion; the thighs rest along their length
    // (no gap from mid-thigh to the front roll's crest) and press into the soft front roll as needed
    // to stay about level, knees at or a little below the hips.
    const fitSeat = (hipZ, pTilt) => {
      const base = new THREE.Vector3(0, 0, hipZ);
      let pc = -Infinity;
      for (const p of cloud('pelvisSeat', P(R.pelvis, pTilt, base), pTilt, [])) {
        const top = env.seatTop(p.x, p.z);
        if (top > -1) pc = Math.max(pc, top - p.y);
      }
      if (!Number.isFinite(pc)) return null;
      let best = null;
      const u = new THREE.Vector3();
      const tryA = (a) => {
        let yT = Infinity, yP = -Infinity;
        for (const side of ['L', 'R']) {
          const hj = hipJ(side, base), d = thighDir(side, a);
          const [, bz] = Mannequin.limbBasis(d, NY);
          for (const t of THIGH_T) {
            u.copy(hj).addScaledVector(d, t * TL).addScaledVector(bz, profAt(PROF.thigh, t) * s);
            const top = env.seatTop(u.x, u.z);
            if (top < -1) continue;
            const c = top - u.y;
            if (t >= 0.3 && u.z <= env.crestZ) yT = Math.min(yT, c);
            yP = Math.max(yP, c);
          }
        }
        if (!Number.isFinite(yT)) return;
        const y = Math.max(Math.min(yT + 0.002, pc - 0.015), pc - 0.035);
        const gap = Math.max(0, y - yT - 0.002), sink = Math.max(0, yP - y);
        const rise = -Math.sin(a) * TL;                     // knee joint above the hip joint
        const cost = 10 * gap + 0.5 * sink + 3 * Math.max(0, sink - 0.03) + Math.max(0, rise) + 0.3 * Math.max(0, -rise - 0.02);
        if (!best || cost < best.cost) best = { a, y, cost, gap, sink, rise };
      };
      for (let a = -12 * DEG; a <= 14.01 * DEG; a += 2 * DEG) tryA(a);
      if (best) { const a0 = best.a; for (const da of [-1.5, -1, -0.5, 0.5, 1, 1.5]) tryA(a0 + da * DEG); }
      return best;
    };

    for (let it = 0; it < iters; it++) {
      const lean = env.lean + extra, pTilt = lean * 0.4, wTilt = lean * 0.7;
      // 1) back: the pelvis goes all the way back into the lumbar cushion, the chest just touches
      const low = [], up = [];
      cloud('pelvis', P(R.pelvis, pTilt, hip), pTilt, low);
      cloud('waist', P(R.lumbar, wTilt, hip), wTilt, low);
      cloud('chest', P(R.chest, lean, hip), lean, up);
      let penLow = -1, penUp = -1;
      for (const p of low) penLow = Math.max(penLow, env.backPen(p));
      for (const p of up) penUp = Math.max(penUp, env.backPen(p));
      // (backPen already subtracts the padding's give, so 0 = resting on it)
      const push = Math.max(penLow, penUp);
      if (Number.isFinite(push)) hip.z += clamp(push / nz, -0.08, 0.08);
      // the trunk turns until the upper back and the lower back both rest: further back when the
      // upper back is off the backrest, more upright when it holds the pelvis off the lumbar cushion
      // (damped, so the two contacts settle instead of see-sawing; the last pass only pushes)
      const step = it < iters - 1 ? Math.min(1.2 * DEG, Math.abs(penUp - penLow) * 2) : 0;
      if (penUp < penLow - 0.003) extra = Math.min(extra + step, 18 * DEG);
      else if (penUp > penLow + 0.003) extra = Math.max(extra - step, -20 * DEG);
      // 2) seat
      const r = fitSeat(hip.z, pTilt);
      if (r && Number.isFinite(r.y)) { hip.y = r.y; alpha = r.a; seatFit = r; }
    }
    const lean = env.lean + extra, pTilt = lean * 0.4, wTilt = lean * 0.7;

    // ---------------- legs ----------------
    // Shank as near vertical as the floor allows with the feet flat; forward only as far as the
    // calf needs to clear the seat's front edge. When the seat is too high even at its lowest, the
    // feet stand flat on a footrest as high as the shortfall; up to 1.5 cm is taken up by the shoe
    // sole and the cushion, so the feet stay flat on the floor.
    const legs = {};
    let flat = true, toeOnly = false, dangling = false, kneesHigh = alpha < -7 * DEG;
    const Ls = R.shank * s, ankle0 = R.ankleH * s;
    const shankAt = (knee, sx, b) => new THREE.Vector3(sx * R.ankleHalf * s, knee.y - Math.cos(b) * Ls, knee.z + Math.sin(b) * Ls);
    const calfHits = (knee, ankle) => {
      const d = new THREE.Vector3().subVectors(ankle, knee).normalize();
      const back = new THREE.Vector3(0, -d.z, d.y);            // towards the calf (seat side), in the side plane
      for (const t of [0.06, 0.14, 0.22, 0.3, 0.4]) {
        const p = knee.clone().lerp(ankle, t).addScaledVector(back, profAt(PROF.shank, t) * s);
        const top = env.seatTop(p.x, p.z);
        if (top > -1 && top - p.y > 0.004) return true;
      }
      return false;
    };
    // 1) knees, and the least forward shank angle at which the calf clears the seat front
    let deficit = 0;
    for (const side of ['L', 'R']) {
      const sx = side === 'L' ? 1 : -1;
      const hj = hipJ(side, hip);
      const knee = hj.clone().addScaledVector(thighDir(side, alpha), TL);
      let beta0 = 0;
      for (let i = 0; i < 40 && calfHits(knee, shankAt(knee, sx, beta0)); i++) beta0 += DEG;
      legs[side] = { hj, knee, beta0, sx };
      deficit = Math.max(deficit, knee.y - Math.cos(beta0) * Ls - ankle0);   // soles above the floor
    }
    // 2) footrest: shown above 1.5 cm (env.footrestV fades it in and out), as high as the shortfall
    const fV = env.footrestV ?? (deficit > 0.015 ? 1 : 0), fu = fV * fV * (3 - 2 * fV);
    const fr = deficit > 0 ? deficit * fu : 0;
    // 3) feet on their support, the floor or the footrest
    const ankleY = fr + ankle0;
    for (const side of ['L', 'R']) {
      const g = legs[side], knee = g.knee, drop = knee.y - ankleY;
      const beta = Math.max(g.beta0, drop < Ls ? Math.acos(clamp(drop / Ls, -1, 1)) : 0);
      const ankle = shankAt(knee, g.sx, beta);
      let pitch = 0;
      if (ankle.y > ankleY + 0.0155) {
        // the foot can't reach flat: toes down towards the support
        const ty = (R.ankleH - 0.006) * s, tz = 0.105 * s;
        for (pitch = 0; pitch < 55 * DEG; pitch += 0.5 * DEG) if (ankle.y - fr - ty * Math.cos(pitch) - tz * Math.sin(pitch) <= 0.001) break;
        const lift = ankle.y - fr - ty * Math.cos(pitch) - tz * Math.sin(pitch);
        flat = false;
        if (lift > 0.01) dangling = true; else toeOnly = true;
      } else ankle.y = ankleY;   // flat (a shortfall up to 1.5 cm goes into the sole and the cushion)
      if (beta > 32 * DEG) kneesHigh = true;
      Object.assign(g, { ankle, pitch, beta });
    }

    // ---------------- head ----------------
    const neckB = P(R.neckBase, lean, hip), fwdT = rotX(lean, Z.clone());
    const headAt = (a, off = 0) => {
      const neckTop = neckB.clone().add(rotX(a, new THREE.Vector3(0, R.neck * s, 0.004 * s))).addScaledVector(fwdT, off);
      const c = neckTop.clone().add(rotX(a, new THREE.Vector3(0, R.headUp * s, 0.012 * s)));
      return { neckTop, c };
    };
    const headPen = (a, off = 0) => {
      const { c } = headAt(a, off); let pen = -1;
      for (const p of this.samples.head) pen = Math.max(pen, env.backPen(rotX(a, new THREE.Vector3(p.x * s, p.y * s, p.z * s)).add(c)));
      return pen;
    };
    let hp, hoff = 0;
    if (env.rest) {
      // the head stays about in line with the reclined trunk and rests back; it tips forward only
      // a few degrees, after that the neck eases forward instead
      const thr = 0.01;
      hp = lean - 2 * DEG;
      for (let i = 0; i < 7 && headPen(hp) > thr; i++) hp -= 1.5 * DEG;
      for (let i = 0; i < 8 && headPen(hp, hoff) > thr; i++) hoff += 0.004 * s;
      for (let i = 0; i < 5 && headPen(hp, hoff) < -0.006; i++) hp += 1.5 * DEG;
    } else {
      // upright styles: the head is carried upright above the neck pillow (soft, it gives a little)
      hp = lean * 0.3;
      for (let i = 0; i < 30 && headPen(hp) > 0.012; i++) hp -= 2 * DEG;
    }
    const head = headAt(hp, hoff);
    const headTouch = headPen(hp, hoff) > -0.02;
    // nape: back of the neck at R.nape along the trunk
    const tn = (R.nape - R.neckBase[1]) / R.neck;
    const nape = neckB.clone().lerp(head.neckTop, tn).addScaledVector(fwdT, -profAt(PROF.neck, tn) * s);

    // ---------------- arms ----------------
    // The forearm rests along the pad (wrist on its centre line), the elbow on the pad or just
    // behind it, the upper arm keeps its length; of those, the elbow closest to 90°.
    const arms = {};
    let elbowAngle = 0, onPads = true, stretchMax = 0;
    for (const side of (opts.arms === false ? [] : ['L', 'R'])) {
      const sx = side === 'L' ? 1 : -1;
      const S = P([sx * R.shoulder[0], R.shoulder[1], R.shoulder[2]], lean, hip);
      const pad = env.pads[side];
      const L = R.upperArm * s, Lf = R.forearm * s;
      const dir = new THREE.Vector3().subVectors(pad.b, pad.a); const padLen = dir.length(); dir.normalize();
      const at = (t, r) => { const e = pad.a.clone().addScaledVector(dir, t * padLen); e.y += r * s; return e; };
      const inward = new THREE.Vector3(-sx, 0, 0), out = inward.clone().negate();
      const fwd = dir.clone().setY(0).normalize(), rW = 0.0215, rE = R.elbowR;   // (rW: the forearm's thickest part rests)
      const d = new THREE.Vector3(), ua = new THREE.Vector3(), fa = new THREE.Vector3();
      let best = null;
      const tryArm = (t, th, k) => {
        if (t < 0.3 || t > 1.2001 || th < 0 || th > 30 || k < 0 || k > 3) return;
        const Wt = at(t, rW);
        d.copy(fwd).multiplyScalar(-Math.cos(th * DEG)).addScaledVector(Y, Math.sin(th * DEG)).addScaledVector(out, k * 0.09).normalize();
        const Et = Wt.clone().addScaledVector(d, Lf);
        const tE = t + (Lf * d.dot(dir)) / padLen;
        if (tE > -0.02 * s / padLen && Et.y < at(clamp(tE, 0, 1), rE).y - 1e-4) return;   // never into the pad
        ua.subVectors(S, Et).normalize(); fa.subVectors(Wt, Et).normalize();
        const ang = Math.acos(clamp(ua.dot(fa), -1, 1)) / DEG;
        const err = Math.abs(Et.distanceTo(S) - L) + 0.0004 * th * s + 0.02 * s * Math.max(0, t - 1)
          + 0.004 * s * k + 0.0002 * s * Math.max(0, ang - 90) + 0.0006 * s * Math.max(0, 90 - ang)
          + 0.002 * s * Math.max(0, -tE) * padLen / (0.1 * s);
        if (!best || err < best.err) best = { err, W: Wt, E: Et, tE, ang, t, th, k };
      };
      for (let t = 0.3; t <= 1.2001; t += 0.05) for (let th = 0; th <= 30; th += 4) for (let k = 0; k < 4; k++) tryArm(t, th, k);
      const c = best;
      for (let t = c.t - 0.04; t <= c.t + 0.0401; t += 0.01) for (let th = c.th - 3; th <= c.th + 3; th += 1) tryArm(t, th, c.k);
      const E = best.E, W = best.W;
      if (best.tE < 0) onPads = false;
      const fd = new THREE.Vector3().subVectors(W, E).setY(0).normalize();
      stretchMax = Math.max(stretchMax, Math.abs(E.distanceTo(S) / L - 1));
      // the hand lies flat on the pad, fingers easing down where they reach past its front edge
      const handLen = 0.092 * s, over = new THREE.Vector3().subVectors(W, pad.b).dot(dir) + handLen;
      const droop = 0.08 + 0.3 * clamp((over - 0.4 * handLen) / (0.4 * handLen), 0, 1);
      const Wh = W.clone(); Wh.y -= 0.004 * s;
      const hd = fd.clone().addScaledVector(inward, 0.16).add(new THREE.Vector3(0, -droop, 0)).normalize();
      arms[side] = { S, E, W, hd, Wh, tE: best.tE, padY: at(clamp(best.tE, 0, 1), 0).y };
      ua.subVectors(S, E).normalize(); fa.subVectors(W, E).normalize();
      elbowAngle += Math.acos(clamp(ua.dot(fa), -1, 1)) / DEG / 2;
    }

    const result = {
      H, alpha: alpha / DEG, lean: lean / DEG, extra: extra / DEG,
      flat, toeOnly, dangling, kneesHigh,
      elbowAngle, onPads, stretch: stretchMax, headTouch,
      kneeY: legs.L.knee.y, kneeTarget, toePitch: Math.max(legs.L.pitch, legs.R.pitch) / DEG,
      footDeficit: deficit, footrest: fr,
      hipY: hip.y, hipZ: hip.z,
      shoulderR: P([-R.shoulder[0], R.shoulder[1], R.shoulder[2]], lean, hip),
      nape,
    };
    result.warm = { H, lean: env.lean, hip: hip.clone(), alpha, extra };
    if (dry) { this.H = keepH; return result; }
    this._warm = result.warm;
    this._state = { env, s, hip: hip.clone(), lean, pTilt, wTilt, alpha, hp, legs, arms, head, nape, seatFit };

    // ---------------- place the meshes ----------------
    const basis = (a) => [X.clone(), rotX(a, Y.clone()), rotX(a, Z.clone())];
    this._place('pelvis', P(R.pelvis, pTilt, hip), ...basis(pTilt));
    this._place('waist', P(R.lumbar, wTilt, hip), ...basis(wTilt));
    this._place('chest', P(R.chest, lean, hip), ...basis(lean));
    this._limb('neck', neckB, head.neckTop, rotX(hp, Z.clone()));
    this._place('head', head.c, ...basis(hp));
    for (const side of ['L', 'R']) {
      const sx = side === 'L' ? 1 : -1;
      const g = legs[side], a = arms[side];
      this._limb('thigh' + side, g.hj, g.knee, NY);
      this._ball('knee' + side, g.knee);
      this._limb('shank' + side, g.knee, g.ankle, Z, R.shank);
      this._ball('ankle' + side, g.ankle);
      const turn = new THREE.Vector3(sx * 0.1, 0, 1).normalize();
      const side3 = new THREE.Vector3().crossVectors(Y, turn).normalize();
      const fz = turn.clone().applyAxisAngle(side3, g.pitch);
      const fx = new THREE.Vector3().crossVectors(Y, fz).normalize();
      const fy = new THREE.Vector3().crossVectors(fz, fx).normalize();
      this._place('foot' + side, g.ankle, fx, fy, fz);
      this._ball('shoulder' + side, a.S);
      this._limb('upper' + side, a.S, a.E, Z, R.upperArm);
      this._ball('elbow' + side, a.E);
      this._limb('fore' + side, a.E, a.W, Y);
      const [hx, hz] = Mannequin.limbBasis(a.hd, Y);
      this._place('hand' + side, a.Wh, hx, a.hd, hz);
    }

    // footrest: centred under the feet, heels on it, just clear of the chair's base
    this._footV = fV;
    const fm = this.footrest;
    if (fr > 0.002) {
      if (Math.abs(fr - this._footH) > 0.001) { fm.geometry.dispose(); fm.geometry = footrestGeometry(fr); this._footH = fr; }
      const back = Math.max(Math.min(legs.L.ankle.z, legs.R.ankle.z) - 0.085, env.baseFrontZ ?? -Infinity);
      fm.position.set(0, 0, back + FOOTREST.d / 2);
      fm.visible = true;
    } else fm.visible = false;
    this._footOpacity();

    // sphere set used by the upholstery to make room for the body (soft cushion)
    // (slightly larger than the visible body where it meets the upholstery)
    const sp = this.spheres; sp.length = 0;
    const add = (c, r) => sp.push({ c, r: r * s });
    for (const dx of [-0.045, 0.045]) add(P([dx, -0.002, -0.012], pTilt, hip), 0.05);
    add(P([0, 0.022, -0.026], pTilt, hip), 0.047);
    add(P(R.lumbar, wTilt, hip), 0.052);
    add(P([0, 0.175, -0.03], lean, hip), 0.06);
    for (const dx of [-0.05, 0.05]) add(P([dx, 0.245, -0.031], lean, hip), 0.056);
    add(head.c.clone(), 0.058);
    add(neckB.clone().lerp(head.neckTop, tn), profAt(PROF.neck, tn) + 0.002);
    for (const side of ['L', 'R']) {
      const g = legs[side];
      for (const t of [0.08, 0.22, 0.36, 0.5, 0.64, 0.78, 0.92]) add(g.hj.clone().lerp(g.knee, t), profAt(PROF.thigh, t) + 0.002);
      add(g.knee.clone().lerp(g.ankle, 0.12), profAt(PROF.shank, 0.12) + 0.002);
    }

    this.info = result;
    return result;
  }

  /** Contacts of the last solved pose, in cm (positive = pressing into the padding, negative = gap). */
  measure() {
    const st = this._state; if (!st) return null;
    const { env, s, hip, lean, pTilt, wTilt, alpha, hp, legs, arms, nape } = st;
    const P = (rel, a, origin) => rotX(a, new THREE.Vector3(rel[0] * s, rel[1] * s, rel[2] * s)).add(origin);
    const cloud = (name, center, a) => this.samples[name].map((p) => rotX(a, new THREE.Vector3(p.x * s, p.y * s, p.z * s)).add(center));
    const cm = (v) => Math.round(v * 1000) / 10;
    const depth = (pts, spine = true) => {
      let m = -Infinity;
      for (const p of pts) { if (spine && Math.abs(env.toBack(p).x) > 0.08) continue; m = Math.max(m, env.backDepth(p)); }
      return cm(m);
    };
    const out = { H: s, lean: Math.round(lean / DEG * 10) / 10, extra: Math.round((lean - env.lean) / DEG * 10) / 10 };
    // thighs: underside against the seat top along the length (to the front roll's crest)
    for (const side of ['L', 'R']) {
      const g = legs[side];
      const d = new THREE.Vector3().subVectors(g.knee, g.hj).normalize();
      const [, bz] = Mannequin.limbBasis(d, NY);
      let gapMax = -Infinity, sinkMax = -Infinity; const prof = [];
      for (const t of THIGH_T) {
        const u = g.hj.clone().addScaledVector(d, t * R.thigh * s).addScaledVector(bz, profAt(PROF.thigh, t) * s);
        const top = env.seatTop(u.x, u.z);
        if (top < -1) { prof.push(null); continue; }
        const gap = u.y - top; prof.push(cm(gap));
        if (t >= 0.3 && u.z <= env.crestZ) gapMax = Math.max(gapMax, gap);
        sinkMax = Math.max(sinkMax, -gap);
      }
      out['thigh' + side] = { gapMax: cm(gapMax), sinkMax: cm(sinkMax), along: prof };
      // back of the knee against the seat's front edge (positive: in front of it)
      const pop = g.hj.clone().addScaledVector(d, (R.thigh - 0.03) * s).addScaledVector(bz, R.kneeR * s);
      out['knee' + side] = { popVsEdge: cm(pop.z - env.edgeZ), kneeOverHip: cm(g.knee.y - g.hj.y), shankFromVertical: Math.round(g.beta / DEG), toesDown: Math.round(g.pitch / DEG) };
    }
    let pc = -Infinity;
    for (const p of cloud('pelvisSeat', P(R.pelvis, pTilt, hip), pTilt)) { const top = env.seatTop(p.x, p.z); if (top > -1) pc = Math.max(pc, top - p.y); }
    out.buttockSink = cm(pc);
    out.thighAngle = Math.round(alpha / DEG * 10) / 10;
    out.footrest = { height: cm(this.info.footrest || 0), shortfall: cm(this.info.footDeficit || 0), shown: (this.info.footrest || 0) > 0.002 };
    // back: how far each zone presses into the backrest / lumbar cushion (negative = gap)
    out.back = {
      pelvis: depth(cloud('pelvis', P(R.pelvis, pTilt, hip), pTilt)),
      waist: depth(cloud('waist', P(R.lumbar, wTilt, hip), wTilt)),
      chest: depth(cloud('chest', P(R.chest, lean, hip), lean)),
      shoulderBlades: depth(cloud('chest', P(R.chest, lean, hip), lean), false),   // incl. the side bolsters
    };
    // neck pillow at the nape
    const nl = env.toBack(nape);
    out.nape = { aboveSeat: cm(nape.y - (hip.y - R.hipAboveSeat * s)), vsPillowCentre: cm(nl.y - env.pillowY), pillowContact: cm(env.backDepth(nape)) };
    out.head = { contact: depth(cloud('head', st.head.c, hp)), pitchVsTrunk: Math.round((hp - lean) / DEG) };
    // arms
    for (const side of ['L', 'R']) {
      const a = arms[side];
      const ua = new THREE.Vector3().subVectors(a.S, a.E), fa = new THREE.Vector3().subVectors(a.W, a.E);
      const ang = ua.angleTo(fa) / DEG, upr = Math.acos(clamp(ua.clone().normalize().y, -1, 1)) / DEG;
      const pa = env.pads[side].a, pb = env.pads[side].b, pd = new THREE.Vector3().subVectors(pb, pa), pl = pd.length(); pd.normalize();
      const mid = a.E.clone().lerp(a.W, 0.6), tm = clamp(new THREE.Vector3().subVectors(mid, pa).dot(pd) / pl, 0, 1);
      out['arm' + side] = {
        elbowAngle: Math.round(ang), upperArmFromVertical: Math.round(upr),
        elbowOnPad: a.tE >= 0, elbowBehindPad: cm(Math.max(0, -a.tE) * pl),
        elbowGap: cm(a.E.y - R.elbowR * s - a.padY), forearmGap: cm(mid.y - profAt(PROF.fore, 0.6) * s - (pa.y + (pb.y - pa.y) * tm)),
      };
    }
    return out;
  }
}
