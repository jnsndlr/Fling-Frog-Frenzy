import * as THREE from 'three';

// COMBAT — stomps (docs/DESIGN.md, Core loop). A frog dropping onto another frog
// stomps it: the victim coughs up ceil(25%) of its bugs as loose, grabbable bugs
// and is stunned for STUN_TIME (no flinging, no AI, no tongue) with dizzy stars.
//
// Stomper choice: it bounces straight back up (BOUNCE_VY) keeping some forward
// speed, pushed away from the victim, and may not re-grab the victim's pad. The
// mid-air pad auto-grab usually reels it onto a neighbour pad; otherwise it splashes.
//
// PUFF (Shift / right-click, PUFF_COOLDOWN): the frog swells up like a puffer fish
// for PUFF_TIME. A stomper hitting a puffed frog is flung off into the water
// (no pad grab) and loses ceil(25%) of its bugs; the puffed frog is not stunned.
// Puffed frogs weigh almost nothing on their pad, so a sinking pad recovers.
// A puff that saved you (repelled a stomp, or puffed on a sinking pad) uses up
// your save: the next puff is a dud until you fling onto a pad again.

export const STUN_TIME = 3;
export const STOMP_SHARE = 0.25;
export const POST_STUN_HUNT = 3; // s after a stun that the bass still prefers the dazed frog
const BOUNCE_VY = 8;
const BOUNCE_KEEP = 0.45;  // fraction of horizontal speed kept
const BOUNCE_PUSH = 2.5;   // m/s away from the victim
const HIT_R = 1.1;         // horizontal stomp radius (× frog size)
const HIT_H = 0.9;         // stomper feet within this height above the victim

export const PUFF_TIME = 1.2;
export const PUFF_COOLDOWN = 5;
export const PUFF_LOAD = 0.1; // pad load multiplier while puffed
const REPEL_H = 7, REPEL_VY = 5;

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
/** 0..1 inflation for a puff with `t` seconds left: fast pop in, slow sag out. */
export function puffAmount(t) {
  if (!(t > 0)) return 0;
  const age = PUFF_TIME - t;
  return Math.min(1, age / 0.12, t / 0.3);
}
const _zero = new THREE.Matrix4().makeScale(0, 0, 0);

export class Combat {
  /**
   * frogs(): array of { state, fc, kinds, isPlayer } views (reused, no allocation required).
   * hooks: { releaseBugs(pos, n), padAt(x, z) → pad index, onStomp(stomper, victim, n), ... }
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
    // A frog mid-pull-back is mid-launch (its body is off its pad): it can't be stomped.
    if (B.isAirborne || B.isPulling || B.inWater || B.eaten || B.carried || B.stunT > 0 || B.padIndex < 0) return false;
    // Landing anywhere on the victim's pad counts (one frog per pad), or right on top of it.
    const r = HIT_R * Math.max(a.fc.size, b.fc.size);
    const onTop = Math.hypot(A.pos.x - B.pos.x, A.pos.z - B.pos.z) <= r;
    if (!onTop && this.hooks.padAt?.(A.pos.x, A.pos.z) !== B.padIndex) return false;
    const dy = A.pos.y - B.pos.y;
    if (dy < -0.2 || dy > HIT_H * b.fc.size * (1 + 0.5 * puffAmount(B.puffT))) return false;
    if (B.puffT > 0 && !B.puffDud) this._repel(a, b);
    else this._stomp(a, b);
    return true;
  }

  /** Lose ceil(share) of a frog's bugs as loose, catchable bugs. Returns the count. */
  _lose(f, share) {
    const n = Math.ceil(f.fc.bugsEaten * share);
    if (n <= 0) return 0;
    const take = Math.min(n, f.kinds.length);
    f.kinds.splice(f.kinds.length - take, take);
    f.fc.bugsEaten -= n;
    f.fc.setMass(f.fc.mass - n * f.fc.bugMass * (f.massMul ?? 1));
    this.hooks.releaseBugs(f.state.pos, n);
    return n;
  }

  /** Stomper hit a puffed frog: it's flung off into the water and coughs up bugs. */
  _repel(a, b) {
    const A = a.state, B = b.state;
    let ax = A.pos.x - B.pos.x, az = A.pos.z - B.pos.z;
    const l = Math.hypot(ax, az);
    if (l < 1e-3) { const y = Math.random() * Math.PI * 2; ax = Math.sin(y); az = Math.cos(y); } else { ax /= l; az /= l; }
    const n = this._lose(a, STOMP_SHARE);
    A.vel.set(ax * REPEL_H, REPEL_VY, az * REPEL_H);
    A.isAirborne = true;
    A.centerSlide = false;
    A.pos.y = Math.max(A.pos.y, B.pos.y + 0.4);
    A.squashY = 0.6;
    A.puffedOff = true; // no pad grab, no landing: straight into the drink
    A.launchPad = B.padIndex;
    A.targetPad = -1;
    if (A.capturePad >= 0) { A.capturePad = -1; a.fc.releaseTongue(); }
    B.puffSaved = true;
    B.squashY = 0.8;
    this.hooks.onRepel?.(a, b, n);
  }

  /** Shift / right-click / bot: puff up. Returns true if it puffed (false on cooldown or a dud). */
  puff(f, sinkingPad = false) {
    const S = f.state;
    if (S.isPulling || S.puffT > 0 || S.puffCd > 0 || S.stunT > 0 || S.eaten || S.inWater || S.carried) return false;
    S.puffCd = PUFF_COOLDOWN;
    if (S.puffSaved) { // can't save you twice in a row: a sad little pfft
      S.puffDud = true; S.puffT = 0; S.squashY = 0.85;
      this.hooks.onPuff?.(f, false);
      return false;
    }
    S.puffT = PUFF_TIME;
    S.puffDud = false;
    S.windupT = 0;
    if (sinkingPad) S.puffSaved = true;
    this.hooks.onPuff?.(f, true);
    return true;
  }

  /** Landed a fling on a pad: the puff save is ready again. */
  static landed(state) { state.puffSaved = false; state.puffedOff = false; }

  _stomp(a, b) {
    const A = a.state, B = b.state;
    // Victim: cough up ceil(25%) and get stunned.
    const n = this._lose(b, STOMP_SHARE);
    B.stunT = STUN_TIME;
    B.windupT = 0;
    B.squashY = 0.55;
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
      if (s.puffCd > 0) s.puffCd = Math.max(0, s.puffCd - dt);
      if (s.puffT > 0) {
        s.puffT = Math.max(0, s.puffT - dt);
        if (s.eaten || s.inWater) s.puffT = 0;
      }
      if (s.inWater || s.eaten) s.puffedOff = false;
      if (s.stunT > 0) {
        s.stunT = Math.max(0, s.stunT - dt);
        s.postStun = 0;
        if (s.eaten || s.inWater) s.stunT = 0, s.postStun = -1; // death clears the stun
      } else if (s.postStun >= 0) {
        // Seconds since the stun ended (the bass's window); dropped after POST_STUN_HUNT.
        s.postStun += dt;
        if (s.postStun > POST_STUN_HUNT || s.isAirborne || s.inWater || s.eaten) s.postStun = -1;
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
    for (const f of frogs) f.state.stunT = f.state.puffT = f.state.puffCd = 0;
  }
}
