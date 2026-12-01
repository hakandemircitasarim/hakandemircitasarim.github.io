// Seated reference figure: a frosted, artist's-mannequin style body that sits in the chair.
// Proportions are fractions of stature (standard anthropometric ratios), slightly slimmed for a
// stylised figure. The pose is solved against the real chair surfaces (seat top, backrest front,
// armrest pads) every time the chair or the stature changes, so it follows the chair as it moves.
import * as THREE from 'three';

const DEG = Math.PI / 180;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;

// Body ratios (x stature). Torso offsets are from the midpoint of the hip joints, in the torso frame.
export const R = {
  hipHalf: 0.050, kneeHalf: 0.062, ankleHalf: 0.066,
  hipAboveSeat: 0.054,
  thigh: 0.245, shank: 0.243,
  ankleH: 0.052,                  // ankle joint above the floor with the foot flat (incl. a shoe-like sole)
  pelvis: [0, 0.015, -0.012],     // pelvis egg centre
  lumbar: [0, 0.094, -0.03],      // waist ball centre
  chest: [0, 0.228, -0.022],      // chest egg centre
  shoulder: [0.112, 0.275, -0.012],
  neckBase: [0, 0.312, -0.016],
  neck: 0.036, headUp: 0.056,
  upperArm: 0.172, forearm: 0.146, hand: 0.098,
  elbowR: 0.0235,
};

/* ---------------- geometry (unit stature; parts are scaled by H when placed) ---------------- */
function limb(len, prof, seg = 28) {
  // lathe along +Y from 0 (proximal joint) to len (distal joint), smooth radius profile, round caps
  const pts = [];
  const r0 = prof[0][1], r1 = prof[prof.length - 1][1];
  for (let i = 0; i <= 8; i++) { const a = -Math.PI / 2 + (i / 8) * (Math.PI / 2); pts.push(new THREE.Vector2(Math.cos(a) * r0, Math.sin(a) * r0)); }
  const N = 24;
  for (let i = 1; i < N; i++) {
    const t = i / N;
    let k = 0; while (k < prof.length - 2 && prof[k + 1][0] < t) k++;
    const [ta, ra] = prof[k], [tb, rb] = prof[k + 1];
    const u = clamp((t - ta) / (tb - ta), 0, 1), sm = u * u * (3 - 2 * u);
    pts.push(new THREE.Vector2(lerp(ra, rb, sm), t * len));
  }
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
    if (filter) {
      const p = geo.attributes.position, out = [];
      const v = new THREE.Vector3();
      for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); if (filter(v)) out.push(v.clone()); }
      this.samples[name] = decimate(out, n);
    }
    return dm;
  }

  _build() {
    this._part('pelvis', egg(0.09, 0.068, 0.07, -0.22), (v) => v.y < 0.01 || v.z < -0.03, 160);
    this._part('waist', (() => { const g = ball(0.05); g.scale(1.3, 1.0, 0.92); return g; })(), (v) => v.z < 0, 60);
    this._part('chest', egg(0.096, 0.1, 0.064, 0.2), (v) => v.z < 0, 140);
    this._part('neck', limb(R.neck + 0.01, [[0, 0.025], [1, 0.022]]));
    this._part('head', (() => { const g = egg(0.043, 0.064, 0.053, 0.2); g.rotateX(-0.24); g.translate(0, 0, 0.004); return g; })(), (v) => v.z < 0.01, 60);
    for (const s of ['L', 'R']) {
      this._part('shoulder' + s, ball(0.031));
      this._part('upper' + s, limb(R.upperArm, [[0, 0.03], [0.25, 0.031], [1, 0.023]]));
      this._part('elbow' + s, ball(R.elbowR));
      this._part('fore' + s, limb(R.forearm, [[0, 0.0235], [0.3, 0.025], [1, 0.0165]]));
      this._part('hand' + s, (() => { const g = egg(0.0195, 0.046, 0.0095, 0.12); g.translate(0, 0.043, 0); return g; })());
      // thigh local +Z points down (see _limbBasis with hint -Y), so the underside is z > 0
      this._part('thigh' + s, limb(R.thigh, [[0, 0.047], [0.3, 0.044], [1, 0.031]]), (v) => v.z > 0.01 && v.y > -0.01, 70);
      this._part('knee' + s, ball(0.031));
      this._part('shank' + s, limb(R.shank, [[0, 0.03], [0.28, 0.033], [1, 0.018]]));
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
  setFade(f) { this.mats.u.uFade.value = f; this.group.visible = f > 0.01; }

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
   * env.backPen(p)     -> how far p is inside the backrest front (negative: in front of it)
   * env.backN          -> backrest forward normal; env.lean -> backrest surface lean from vertical (rad)
   * env.pads.L / .R    -> { a, b }: rear and front points on the pad top centre line
   * env.rest           -> head rests on the headrest (relax preset)
   */
  solve(env, H, dry = false) {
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
    const kneeTarget = (R.ankleH + R.shank * Math.cos(5 * DEG)) * s;

    let hip = new THREE.Vector3(0, env.seatTop(0, 0.1) + R.hipAboveSeat * s, 0.06);
    let alpha = 3 * DEG, extra = 2 * DEG, iters = 8;
    const nz = Math.max(0.35, env.backN.z);
    const w = this._warm;
    if (!dry && w && Math.abs(w.H - H) < 0.03 && Math.abs(w.lean - env.lean) < 4 * DEG) {
      hip.copy(w.hip); alpha = w.alpha; extra = w.extra; iters = 4;
    }

    for (let it = 0; it < iters; it++) {
      const lean = env.lean + extra, pTilt = lean * 0.4, wTilt = lean * 0.7;
      // 1) back: the pelvis may sink a little into the soft lumbar part, the chest only just touches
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
      // lean back a little more when the lower back is held off by the lumbar support
      if (penUp < penLow - 0.004) extra = Math.min(extra + Math.min(2.5 * DEG, (penLow - penUp) * 4), 18 * DEG);
      else if (penUp > penLow + 0.01) extra = Math.max(extra - 0.8 * DEG, 0);

      // 2) seat: the pelvis part does not depend on the thigh angle
      const base = new THREE.Vector3(hip.x, 0, hip.z);
      let needPelvis = -Infinity;
      for (const p of cloud('pelvis', P(R.pelvis, pTilt, base), pTilt, [])) {
        const top = env.seatTop(p.x, p.z);
        if (top > -1) needPelvis = Math.max(needPelvis, top - p.y);
      }
      // the buttocks carry the weight: the pelvis rests on the seat with a little cushion give, and
      // the thighs may press into the front roll a bit more, but never lift the pelvis off the seat
      const hipRest = needPelvis - 0.03;
      const evalA = (a) => {
        let need = -Infinity;
        for (const side of ['L', 'R']) {
          const hj = hipJ(side, base), d = thighDir(side, a);
          const [bx, bz] = Mannequin.limbBasis(d, NY);
          for (const p of this.samples['thigh' + side]) {
            const wx = hj.x + (bx.x * p.x + d.x * p.y + bz.x * p.z) * s;
            const wy = hj.y + (bx.y * p.x + d.y * p.y + bz.y * p.z) * s;
            const wz = hj.z + (bx.z * p.x + d.z * p.y + bz.z * p.z) * s;
            const top = env.seatTop(wx, wz);
            if (top > -1) need = Math.max(need, top - wy);
          }
        }
        const y = Math.max(hipRest, need - 0.035);
        const lifted = y - hipRest;
        const kneeY = y - Math.sin(a) * R.thigh * s;
        return { a, y, kneeY, cost: Math.abs(kneeY - kneeTarget) + 4 * lifted + 0.03 * Math.abs(a - 3 * DEG) };
      };
      let best = null;
      for (let a = -16 * DEG; a <= 26 * DEG; a += 2 * DEG) { const r = evalA(a); if (!best || r.cost < best.cost) best = r; }
      for (let a = best.a - 1.5 * DEG; a <= best.a + 1.5 * DEG; a += 0.5 * DEG) { const r = evalA(a); if (r.cost < best.cost) best = r; }
      if (Number.isFinite(best.y)) { hip.y = best.y; alpha = best.a; }
    }
    const lean = env.lean + extra, pTilt = lean * 0.4, wTilt = lean * 0.7;

    // ---------------- legs ----------------
    const legs = {};
    let flat = true, toeOnly = false, dangling = false, kneesHigh = alpha < -7 * DEG;
    for (const side of ['L', 'R']) {
      const sx = side === 'L' ? 1 : -1;
      const hj = hipJ(side, hip);
      const knee = hj.clone().addScaledVector(thighDir(side, alpha), R.thigh * s);
      const ankleY = R.ankleH * s, drop = knee.y - ankleY, Ls = R.shank * s;
      let ankle, pitch = 0, beta;
      if (drop <= Ls * 1.02) {
        beta = Math.acos(clamp(drop / Ls, -1, 1));
        ankle = new THREE.Vector3(sx * R.ankleHalf * s, ankleY, knee.z + Math.sin(beta) * Ls);
      } else {
        // seat too high for this leg: shank nearly vertical, toes reach down to the floor
        beta = 3 * DEG;
        ankle = new THREE.Vector3(sx * R.ankleHalf * s, knee.y - Math.cos(beta) * Ls, knee.z + Math.sin(beta) * Ls);
        const ty = (R.ankleH - 0.006) * s, tz = 0.105 * s;
        for (pitch = 0; pitch < 55 * DEG; pitch += 0.5 * DEG) if (ankle.y - ty * Math.cos(pitch) - tz * Math.sin(pitch) <= 0.001) break;
        const lift = ankle.y - ty * Math.cos(pitch) - tz * Math.sin(pitch);
        flat = false;
        if (lift > 0.01) dangling = true; else toeOnly = true;
      }
      if (beta > 32 * DEG) kneesHigh = true;
      legs[side] = { hj, knee, ankle, pitch, beta };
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
      // the head stays about in line with the reclined torso and sinks a little into the soft neck
      // pillow; it tips forward only a few degrees, after that the neck eases forward instead
      const thr = 0.01;
      hp = lean - 2 * DEG;
      for (let i = 0; i < 7 && headPen(hp) > thr; i++) hp -= 1.5 * DEG;
      for (let i = 0; i < 8 && headPen(hp, hoff) > thr; i++) hoff += 0.004 * s;
      for (let i = 0; i < 5 && headPen(hp, hoff) < -0.006; i++) hp += 1.5 * DEG;
    } else {
      hp = lean * 0.3;
      for (let i = 0; i < 30 && headPen(hp) > 0.002; i++) hp -= 2 * DEG;
    }
    const head = headAt(hp, hoff);
    const headTouch = headPen(hp, hoff) > -0.02;

    // ---------------- arms ----------------
    const arms = {};
    let elbowAngle = 0, onPads = true, stretchMax = 0;
    for (const side of ['L', 'R']) {
      const sx = side === 'L' ? 1 : -1;
      const S = P([sx * R.shoulder[0], R.shoulder[1], R.shoulder[2]], lean, hip);
      const pad = env.pads[side];
      const L = R.upperArm * s, Lf = R.forearm * s;
      const dir = new THREE.Vector3().subVectors(pad.b, pad.a); const padLen = dir.length(); dir.normalize();
      const at = (t, r = R.elbowR) => { const e = pad.a.clone().addScaledVector(dir, t * padLen); e.y += r * s; return e; };
      const inward = new THREE.Vector3(-sx, 0, 0);
      // reclined: the pads stay with the seat, so the elbows cannot reach them. The forearm lies
      // along the pad, the elbow just behind or over its rear end, the upper arm runs back up to the
      // shoulder (wrist on the pad centre line; the elbow never sinks into the pad)
      let rest = null;
      if (env.rest) {
        // (the wrist may reach a little past the front edge; the elbow may sit a little outward)
        const fwd = dir.clone().setY(0).normalize(), out = inward.clone().negate(), rW = 0.0175, rE = 0.0245;
        const d = new THREE.Vector3();
        let be2 = Infinity;
        for (let t = 0.3; t <= 1.2001; t += 0.02) {
          const Wt = at(t, rW);
          for (let th = 0; th <= 30; th += 2) {
            for (let k = 0; k < 4; k++) {
              d.copy(fwd).multiplyScalar(-Math.cos(th * DEG)).addScaledVector(Y, Math.sin(th * DEG)).addScaledVector(out, k * 0.09).normalize();
              const Et = Wt.clone().addScaledVector(d, Lf);
              const tE = t + (Lf * d.dot(dir)) / padLen;
              if (tE > -0.02 * s / padLen && Et.y < at(clamp(tE, 0, 1), rE).y - 1e-4) continue;
              const err = Math.abs(Et.distanceTo(S) - L) + 0.0004 * th * s + 0.02 * s * Math.max(0, t - 1) + 0.004 * s * k;
              if (err < be2) { be2 = err; rest = { W: Wt, E: Et }; }
            }
          }
        }
      }
      // a) elbow on the pad, where the upper arm keeps its length (not further forward than needed)
      let bt = 0.06, be = Infinity;
      for (let t = 0.0; t <= 0.62; t += 0.01) {
        const err = Math.abs(at(t).distanceTo(S) - L);
        if (err < be - 1e-4) { be = err; bt = t; }
      }
      let E = at(bt), W, fd;
      if (rest) {
        onPads = false;
        E = rest.E; W = rest.W;
        fd = new THREE.Vector3().subVectors(W, E).setY(0).normalize();
      } else if (be < 0.035 * s) {
        fd = dir.clone().setY(0).normalize().addScaledVector(inward, 0.1).normalize();
        W = E.clone().addScaledVector(fd, Lf);
      } else {
        // b) reclined: the pad is out of the elbow's reach, so the elbow hangs behind it and the
        //    forearm reaches forward to rest on the pad
        onPads = false;
        const toPad = new THREE.Vector3().subVectors(at(0), S);
        E = S.clone().addScaledVector(toPad.normalize(), L);
        let wt = 0.95, we = Infinity;
        for (let t = 0.1; t <= 1.0; t += 0.01) { const err = Math.abs(at(t, 0.018).distanceTo(E) - Lf); if (err < we) { we = err; wt = t; } }
        W = at(wt, 0.018);
        if (we > 0.02 * s) W = E.clone().addScaledVector(new THREE.Vector3().subVectors(W, E).normalize(), Lf);
        fd = new THREE.Vector3().subVectors(W, E).setY(0).normalize();
      }
      const stretch = E.distanceTo(S) / L;
      stretchMax = Math.max(stretchMax, Math.abs(stretch - 1));
      // the hand lies on the pad while the wrist is above it, and droops once past the front edge
      let Wh = W, droop;
      if (rest) {
        // flat on the pad, fingers easing down where they reach past its front edge
        const handLen = 0.092 * s, over = new THREE.Vector3().subVectors(W, pad.b).dot(dir) + handLen;
        droop = 0.08 + 0.3 * clamp((over - 0.4 * handLen) / (0.4 * handLen), 0, 1);
        Wh = W.clone(); Wh.y -= 0.005 * s;
      } else {
        const past = new THREE.Vector3().subVectors(W, pad.b).dot(dir) + 0.03 * s;
        droop = 0.36 * clamp(past / (0.05 * s), 0, 1);
      }
      const hd = fd.clone().addScaledVector(inward, 0.16).add(new THREE.Vector3(0, -droop, 0)).normalize();
      arms[side] = { S, E, W, hd, Wh };
      const ua = new THREE.Vector3().subVectors(S, E).normalize(), fa = new THREE.Vector3().subVectors(W, E).normalize();
      elbowAngle += Math.acos(clamp(ua.dot(fa), -1, 1)) / DEG / 2;
    }

    const result = {
      H, alpha: alpha / DEG, lean: lean / DEG, extra: extra / DEG,
      flat, toeOnly, dangling, kneesHigh,
      elbowAngle, onPads, stretch: stretchMax, headTouch,
      kneeY: legs.L.knee.y, kneeTarget,
      hipY: hip.y, hipZ: hip.z,
      shoulderR: P([-R.shoulder[0], R.shoulder[1], R.shoulder[2]], lean, hip),
    };
    if (dry) { this.H = keepH; return result; }
    this._warm = { H, lean: env.lean, hip: hip.clone(), alpha, extra };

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

    // sphere set used by the upholstery to make room for the body (soft cushion)
    // (slightly larger than the visible body where it meets the upholstery)
    const sp = this.spheres; sp.length = 0;
    const add = (c, r) => sp.push({ c, r: r * s });
    for (const dx of [-0.045, 0.045]) add(P([dx, -0.004, -0.016], pTilt, hip), 0.05);
    add(P([0, 0.022, -0.036], pTilt, hip), 0.049);
    add(P(R.lumbar, wTilt, hip), 0.052);
    add(P([0, 0.175, -0.03], lean, hip), 0.06);
    for (const dx of [-0.05, 0.05]) add(P([dx, 0.25, -0.031], lean, hip), 0.058);
    add(head.c.clone(), 0.058);
    for (const side of ['L', 'R']) {
      const g = legs[side];
      for (const [t, r] of [[0.06, 0.048], [0.26, 0.0455], [0.47, 0.0425], [0.68, 0.037], [0.88, 0.033]]) add(g.hj.clone().lerp(g.knee, t), r);
    }

    this.info = result;
    return result;
  }
}

// Shoulder and natural elbow height for a given stature, used to set the armrests.
export function elbowRestY(H, shoulderY) {
  return shoulderY - R.upperArm * H * Math.cos(10 * DEG) - R.elbowR * H;
}
