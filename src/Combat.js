import * as THREE from 'three';

// COMBAT — stomps (docs/DESIGN.md, Core loop). A frog dropping onto another frog
// stomps it: the victim coughs up ceil(25%) of its bugs as loose, grabbable bugs
// and is stunned for STUN_TIME (no flinging, no AI, no tongue) with dizzy stars.
//
// Stomper choice: it bounces straight back up (BOUNCE_VY) keeping some forward
// speed, pushed away from the victim, and may not re-grab the victim's pad. The
// mid-air pad auto-grab usually reels it onto a neighbour pad; otherwise it splashes.

export const STUN_TIME = 3;
export const STOMP_SHARE = 0.25;
const BOUNCE_VY = 8;
const BOUNCE_KEEP = 0.45;  // fraction of horizontal speed kept
const BOUNCE_PUSH = 2.5;   // m/s away from the victim
const HIT_R = 1.1;         // horizontal stomp radius (× frog size)
const HIT_H = 0.9;         // stomper feet within this height above the victim

const STARS_PER = 5;
const MAX_STUNNED = 4;

function starGeometry() {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = i / 10 * Math.PI * 2 + Math.PI / 2, r = i % 2 ? 0.045 : 0.11;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    i ? s.lineTo(x, y) : s.moveTo(x, y);
  }
  return new THREE.ShapeGeometry(s);
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const _spin = new THREE.Quaternion(), _Z = new THREE.Vector3(0, 0, 1);
const _zero = new THREE.Matrix4().makeScale(0, 0, 0);

export class Combat {
  /**
   * frogs(): array of { state, fc, kinds, isPlayer } views (reused, no allocation required).
   * hooks: { releaseBugs(pos, n), onStomp(stomper, victim, n) }
   */
  constructor(scene, hooks) {
    this.hooks = hooks;
    this.stars = new THREE.InstancedMesh(starGeometry(),
      new THREE.MeshBasicMaterial({ color: '#ffe14d', side: THREE.DoubleSide, toneMapped: false }),
      STARS_PER * MAX_STUNNED);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = 6;
    for (let i = 0; i < this.stars.count; i++) this.stars.setMatrixAt(i, _zero);
    scene.add(this.stars);
    this.slots = new Array(MAX_STUNNED).fill(null); // state objects wearing stars
    this.t = 0;
  }

  static stunned(state) { return state.stunT > 0; }

  /** Per-frame stomp check: any descending airborne frog over a grounded one. */
  check(frogs) {
    for (const a of frogs) {
      const A = a.state;
      if (!A.isAirborne || A.vel.y >= 0 || A.eaten || A.inWater) continue;
      for (const b of frogs) {
        if (b === a) continue;
        if (this.tryStomp(a, b)) break;
      }
    }
  }

  /** Stomp `b` with `a` if a is landing on it. Returns true on a stomp. */
  tryStomp(a, b) {
    const A = a.state, B = b.state;
    if (B.isAirborne || B.inWater || B.eaten || B.carried || B.stunT > 0 || B.padIndex < 0) return false;
    const r = HIT_R * Math.max(a.fc.size, b.fc.size);
    if (Math.hypot(A.pos.x - B.pos.x, A.pos.z - B.pos.z) > r) return false;
    const dy = A.pos.y - B.pos.y;
    if (dy < -0.2 || dy > HIT_H * b.fc.size) return false;
    this._stomp(a, b);
    return true;
  }

  _stomp(a, b) {
    const A = a.state, B = b.state;
    // Victim: cough up ceil(25%) and get stunned.
    const n = Math.ceil(b.fc.bugsEaten * STOMP_SHARE);
    if (n > 0) {
      const kinds = b.kinds;
      const take = Math.min(n, kinds.length);
      kinds.splice(kinds.length - take, take);
      b.fc.bugsEaten -= n;
      b.fc.setMass(b.fc.mass - n * b.fc.bugMass * (b.massMul ?? 1));
      this.hooks.releaseBugs(B.pos, n);
    }
    B.stunT = STUN_TIME;
    B.windupT = 0;
    B.squashY = 0.55;
    if (B.isPulling) this.hooks.cancelPull?.();
    this._wear(B);
    // Stomper: bounce up and away; never straight back onto the victim's pad.
    let ax = A.pos.x - B.pos.x, az = A.pos.z - B.pos.z;
    const l = Math.hypot(ax, az);
    if (l < 1e-3) { ax = Math.sin(A.yaw ?? 0); az = Math.cos(A.yaw ?? 0); } else { ax /= l; az /= l; }
    A.vel.x = A.vel.x * BOUNCE_KEEP + ax * BOUNCE_PUSH;
    A.vel.z = A.vel.z * BOUNCE_KEEP + az * BOUNCE_PUSH;
    A.vel.y = BOUNCE_VY;
    A.isAirborne = true;
    A.centerSlide = false;
    A.pos.y = Math.max(A.pos.y, B.pos.y + 0.3);
    A.squashY = 0.7;
    A.launchPad = B.padIndex;
    A.targetPad = -1;
    if (A.capturePad >= 0) { A.capturePad = -1; a.fc.releaseTongue(); }
    this.hooks.onStomp?.(a, b, n);
  }

  _wear(state) {
    if (this.slots.includes(state)) return;
    const i = this.slots.indexOf(null);
    if (i >= 0) this.slots[i] = state;
  }

  /** Tick stuns and animate the dizzy stars (billboarded with `camQuat`). Head height uses state.shownSize. */
  update(dt, frogs, camQuat) {
    this.t += dt;
    for (const f of frogs) {
      const s = f.state;
      if (s.stunT > 0) {
        s.stunT = Math.max(0, s.stunT - dt);
        if (s.eaten || s.inWater) s.stunT = 0; // death clears the stun
      }
    }
    let dirty = false;
    for (let k = 0; k < MAX_STUNNED; k++) {
      const s = this.slots[k];
      if (!s) continue;
      dirty = true;
      const base = k * STARS_PER;
      if (!(s.stunT > 0)) {
        this.slots[k] = null;
        for (let j = 0; j < STARS_PER; j++) this.stars.setMatrixAt(base + j, _zero);
        continue;
      }
      const size = s.shownSize ?? 1;
      const fade = Math.min(1, s.stunT / 0.3, (STUN_TIME - s.stunT) / 0.15 + 0.2);
      const ring = 0.6 * size, headY = s.pos.y + 1.0 * size;
      for (let j = 0; j < STARS_PER; j++) {
        const a = this.t * 4 + j / STARS_PER * Math.PI * 2;
        _p.set(s.pos.x + Math.cos(a) * ring,
          headY + Math.sin(this.t * 7 + j * 1.7) * 0.07 * size,
          s.pos.z + Math.sin(a) * ring);
        // Billboard toward the camera, each star twirling in its own plane.
        _q.copy(camQuat).multiply(_spin.setFromAxisAngle(_Z, this.t * 5 + j));
        _s.setScalar(size * fade * 2.6);
        this.stars.setMatrixAt(base + j, _m.compose(_p, _q, _s));
      }
    }
    if (dirty) this.stars.instanceMatrix.needsUpdate = true;
  }

  reset(frogs) {
    for (const f of frogs) f.state.stunT = 0;
  }
}
