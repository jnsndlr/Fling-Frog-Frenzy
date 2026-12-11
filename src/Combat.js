import * as THREE from 'three';
import { twists } from './Modifiers.js';
import { takeLoss } from './Fairness.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

// COMBAT — stomps (docs/DESIGN.md, Core loop). A frog dropping onto another frog
// stomps it: the victim coughs up ceil(25%) of its bugs as loose, grabbable bugs
// and is stunned for STUN_TIME (no flinging, no AI, no tongue) with dizzy stars.
//
// Shared pads: any number of frogs may sit on one pad (loads add up). A frog
// landing on an occupied pad hits EVERY frog already there: each one either puffed
// in time (the attacker is repelled into the water) or is stomped (cough-up + stun).
// A clean landing keeps the attacker on the pad; it does not bounce.
//
// PUFF (Shift / right-click, PUFF_COOLDOWN): the frog swells up like a puffer fish
// for PUFF_TIME. A stomper hitting a puffed frog is flung off into the water
// (no pad grab) and loses ceil(25%) of its bugs; the puffed frog is not stunned.
// Puffed frogs weigh almost nothing on their pad, so a sinking pad recovers.
// A puff that saved you (repelled a stomp, or puffed on a sinking pad) uses up
// your save: the next puff is a dud until you fling onto a pad again.

export let STUN_TIME = 3; // live binding: Lily Rally shortens it (setStunTime)
export const setStunTime = (t = 3) => { STUN_TIME = t; };
export const STOMP_SHARE = 0.25;
export const POST_STUN_HUNT = 3; // s after a stun that the bass still prefers the dazed frog
export const STOMP_COOLDOWN = 5; // s before the same attacker may stomp/stun the same victim again
const HIT_R = 1.1;         // horizontal stomp radius (× frog size)
const HIT_H = 0.9;         // stomper feet within this height above the victim

export const PUFF_TIME = 1.2;
export const PUFF_COOLDOWN = 5;
export const PUFF_LOAD = 0.1; // pad load multiplier while puffed
const REPEL_H = 7, REPEL_VY = 5;

const STARS_PER = 5;
const STAR_R = 0.1; // star model radius before per-frog scaling
const MAX_STUNNED = 4;

// Puffy low-poly star: 10 rim points on z=0, centre pushed out front and back
// (20 triangles, non-indexed so flat shading gives crisp facets).
function starGeometry() {
  const rim = [], D = 0.06, pos = [];
  for (let i = 0; i < 10; i++) {
    const a = i / 10 * Math.PI * 2 + Math.PI / 2, r = i % 2 ? 0.05 : 0.12;
    rim.push([Math.cos(a) * r, Math.sin(a) * r, 0]);
  }
  for (let i = 0; i < 10; i++) {
    const a = rim[i], b = rim[(i + 1) % 10];
    pos.push(0, 0, D, ...a, ...b);   // front (CCW from +Z)
    pos.push(0, 0, -D, ...b, ...a);  // back
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const _e = new THREE.Euler();
/** 0..1 inflation for a puff with `t` seconds left: fast pop in, slow sag out. */
export function puffAmount(t) {
  if (!(t > 0)) return 0;
  const total = PUFF_TIME * (twists.k.puffParty ? 4 : 1); // Puff Party puffs last 4x
  const age = Math.max(0, total - t);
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
    // Placeholder star until art/gold-star.glb (public/) loads, then swapped in.
    new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync('./gold-star.glb').then(gltf => {
      let mesh = null;
      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse(o => { if (o.isMesh && !mesh) mesh = o; });
      if (!mesh) return;
      // Bake the node transform into a float copy (the file is quantized), centre it, size it.
      const src = mesh.geometry, g = new THREE.BufferGeometry();
      for (const name of ['position', 'normal']) {
        const a = src.getAttribute(name), out = new Float32Array(a.count * 3);
        for (let i = 0; i < a.count; i++) out.set([a.getX(i), a.getY(i), a.getZ(i)], i * 3);
        g.setAttribute(name, new THREE.BufferAttribute(out, 3));
      }
      if (src.index) g.setIndex(Array.from(src.index.array));
      g.applyMatrix4(mesh.matrixWorld);
      g.computeBoundingBox(); g.boundingBox.getCenter(_p); g.translate(-_p.x, -_p.y, -_p.z);
      g.computeBoundingSphere(); g.scale(STAR_R / g.boundingSphere.radius, STAR_R / g.boundingSphere.radius, STAR_R / g.boundingSphere.radius);
      const mat = mesh.material;
      mat.emissive?.set('#5a3a00');
      const old = this.stars.geometry;
      this.stars.geometry = g; this.stars.material = mat;
      // The placeholder material is left alone: disposing it while the shader warm-up still waits on
      // it throws inside three.js, and the warm-up's hidden objects then stay visible for good.
      old.dispose();
    }).catch(err => console.warn('gold-star.glb failed to load', err));
    this.stars = new THREE.InstancedMesh(starGeometry(),
      new THREE.MeshLambertMaterial({ color: '#ffd21f', emissive: '#a06a00', flatShading: true }),
      STARS_PER * MAX_STUNNED);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = 6;
    for (let i = 0; i < this.stars.count; i++) this.stars.setMatrixAt(i, _zero);
    scene.add(this.stars);

    this.slots = new Array(MAX_STUNNED).fill(null); // state objects wearing stars
    this.t = 0;
    this.lastHit = new Map(); // attacker state → Map(victim state → combat time of last stomp)
  }

  /** May `aState` stomp `bState` now? (each attacker→victim pair has a STOMP_COOLDOWN). */
  canStomp(aState, bState) {
    if (this.hooks.friendly?.(aState, bState)) return false; // Toad Plague: toads don't hurt toads
    const t = this.lastHit.get(aState)?.get(bState);
    return t === undefined || this.t - t >= STOMP_COOLDOWN;
  }

  static stunned(state) { return state.stunT > 0; }

  /** Per-frame landing check: any descending airborne frog dropping onto an occupied pad. */
  check(frogs) {
    for (const a of frogs) {
      const A = a.state;
      if (!A.isAirborne || A.vel.y >= 0 || A.eaten || A.inWater || A.puffedOff) continue;
      this.landOn(a, frogs);
    }
  }

  /**
   * Shared pads: `a` is landing (or just landed) on a pad. Every frog already sitting
   * there is hit: puffed occupants repel `a` into the water and are spared; everyone
   * else coughs up ceil(25%) and is stunned. A clean landing keeps `a` on the pad.
   * Returns the number of occupants hit.
   */
  landOn(a, frogs) {
    const A = a.state;
    let pad = -1;
    for (const b of frogs) if (b !== a && this.canStomp(A, b.state) && this._hittable(a, b)) { pad = b.state.padIndex; break; }
    if (pad < 0) return 0;
    // Resolve the whole pad at once (a puffed frog's taller reach must not shield the rest).
    let hits = 0, repelBy = null;
    for (const b of frogs) {
      const B = b.state;
      if (b === a || B.padIndex !== pad || B.isAirborne || B.isPulling || B.inWater || B.eaten || B.carried || B.stunT > 0) continue;
      if (!this.canStomp(A, B)) continue; // cooldown: no stun-locking the same frog
      hits++;
      if (b.state.puffT > 0 && !b.state.puffDud) { b.state.puffSaved = true; b.state.squashY = 0.8; repelBy ??= b; }
      else this._stomp(a, b);
    }
    if (repelBy) this._repel(a, repelBy);
    return hits;
  }

  _hittable(a, b) {
    const A = a.state, B = b.state;
    // A frog mid-pull-back is mid-launch (its body is off its pad): it can't be hit.
    if (B.isAirborne || B.isPulling || B.inWater || B.eaten || B.carried || B.stunT > 0 || B.padIndex < 0) return false;
    if (A.landedOn === B.padIndex && !A.isAirborne) return false; // already resolved this landing
    const r = HIT_R * Math.max(a.fc.size, b.fc.size);
    const onTop = Math.hypot(A.pos.x - B.pos.x, A.pos.z - B.pos.z) <= r;
    if (!onTop && this.hooks.padAt?.(A.pos.x, A.pos.z) !== B.padIndex) return false;
    const dy = A.pos.y - B.pos.y;
    return dy >= -0.2 && dy <= HIT_H * b.fc.size * (1 + 0.5 * puffAmount(B.puffT));
  }

  /** Lose ceil(share) of a frog's bugs as loose, catchable bugs. Returns the count. */
  _lose(f, share) {
    const n = takeLoss(f.state, f.fc, twists.k.hitShare); // Glass Jaw: stomps take half the mouthful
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
    const n = this._lose(a, STOMP_SHARE);
    this._flingOff(a, b);
    this.hooks.onRepel?.(a, b, n);
  }

  /** Throw frog `f` off its pad, away from frog `from`, straight into the water (no pad grab). */
  _flingOff(f, from) {
    const A = f.state, B = from.state;
    let ax = A.pos.x - B.pos.x, az = A.pos.z - B.pos.z;
    const l = Math.hypot(ax, az);
    if (l < 1e-3) { const y = Math.random() * Math.PI * 2; ax = Math.sin(y); az = Math.cos(y); } else { ax /= l; az /= l; }
    const pad = A.isAirborne ? B.padIndex : A.padIndex;
    A.vel.set(ax * REPEL_H, REPEL_VY, az * REPEL_H);
    A.isAirborne = true;
    A.centerSlide = false;
    A.pos.y = Math.max(A.pos.y, B.pos.y + 0.4);
    A.squashY = 0.6;
    A.puffedOff = true; // no pad grab, no landing: straight into the drink
    A.launchPad = pad;
    A.targetPad = -1;
    if (A.capturePad >= 0) { A.capturePad = -1; f.fc.releaseTongue(); }
  }

  /** Shift / right-click / bot: puff up. Returns true if it puffed (false on cooldown or a dud). */
  puff(f, sinkingPad = false) {
    const S = f.state;
    if (S.toad) return false; // Toad Plague: toads can't puff
    if (twists.k.noPuff) return false; // No Puff twist
    if (S.isPulling || S.puffT > 0 || S.puffCd > 0 || S.stunT > 0 || S.eaten || S.inWater || S.carried) return false;
    S.puffCd = twists.k.puffParty ? 0.6 : PUFF_COOLDOWN; // Puff Party: nearly no cooldown
    if (S.puffSaved) { // can't save you twice in a row: a sad little pfft
      S.puffDud = true; S.puffT = 0; S.squashY = 0.85;
      this.hooks.onPuff?.(f, false);
      return false;
    }
    S.puffT = PUFF_TIME * (twists.k.puffParty ? 4 : 1); // Puff Party: 4x as long
    S.puffDud = false;
    S.windupT = 0;
    if (sinkingPad) S.puffSaved = true;
    this.hooks.onPuff?.(f, true);
    return true;
  }

  /** Landed a fling on a pad: the puff save is ready again. */
  static landed(state) { state.puffSaved = false; state.puffedOff = false; }

  /** Frogs sharing a pad shuffle apart so they don't overlap (no allocation). */
  separate(frogs) {
    for (let i = 0; i < frogs.length; i++) {
      const A = frogs[i].state;
      if (A.isAirborne || A.inWater || A.eaten || A.padIndex < 0) continue;
      for (let j = i + 1; j < frogs.length; j++) {
        const B = frogs[j].state;
        if (B.padIndex !== A.padIndex || B.isAirborne || B.inWater || B.eaten) continue;
        const min = 0.75 * (frogs[i].fc.size + frogs[j].fc.size);
        let dx = B.pos.x - A.pos.x, dz = B.pos.z - A.pos.z, d = Math.hypot(dx, dz);
        if (d >= min) continue;
        if (d < 1e-3) { dx = 1; dz = 0; d = 1; } else { dx /= d; dz /= d; }
        const push = (min - Math.max(d, 0)) * 0.5;
        A.centerSlide = B.centerSlide = false;
        A.pos.x -= dx * push; A.pos.z -= dz * push;
        B.pos.x += dx * push; B.pos.z += dz * push;
        this.hooks.clampToPad?.(A); this.hooks.clampToPad?.(B);
      }
    }
  }

  _stomp(a, b) {
    const A = a.state, B = b.state;
    // Victim: cough up ceil(25%) and get stunned.
    const n = this._lose(b, STOMP_SHARE);
    let m = this.lastHit.get(A);
    if (!m) this.lastHit.set(A, m = new Map());
    m.set(B, this.t);
    // The attacker keeps falling and lands on the shared pad (resolved once per landing).
    A.landedOn = B.padIndex;
    // King of the Pad: stomping the king bounces it off the golden pad (no stun) and leaves the crown to the attacker.
    if (this.hooks.isCrownPad?.(B.padIndex)) {
      this._flingOff(b, a);
      this.hooks.onStomp?.(a, b, n, true);
      return;
    }
    B.stunT = STUN_TIME;
    B.windupT = 0;
    B.squashY = 0.55;
    this._wear(B);
    this.hooks.onStomp?.(a, b, n, false);
  }

  /**
   * Lightning (Thunderstorm sky) hits pad `pad`: every frog standing on it is stunned and coughs
   * up bugs exactly as if stomped, with no stomper. Puffing doesn't save you. Returns the frogs hit.
   */
  zap(frogs, pad, out = []) {
    out.length = 0;
    for (const f of frogs) {
      const S = f.state;
      if (S.padIndex !== pad || S.isAirborne || S.inWater || S.eaten || S.carried) continue;
      const n = this._lose(f, STOMP_SHARE);
      S.stunT = STUN_TIME; S.windupT = 0; S.squashY = 0.5;
      if (!f.isPlayer) S.isPulling = false; // the player's own pull is dropped by the onZap hook
      this._wear(S);
      this.hooks.onZap?.(f, n);
      out.push(f);
    }
    return out;
  }

  _wear(state) {
    if (this.slots.includes(state)) return;
    const i = this.slots.indexOf(null);
    if (i >= 0) this.slots[i] = state;
  }

  /** Tick stuns and animate the dizzy 3D stars (`camQuat` unused, kept for the call signature). Head height uses state.shownSize. */
  update(dt, frogs, camQuat) {
    this.t += dt;
    for (const f of frogs) {
      const s = f.state;
      if (s.lossSafeT > 0) s.lossSafeT = Math.max(0, s.lossSafeT - dt);
      if (s.puffCd > 0) s.puffCd = Math.max(0, s.puffCd - dt);
      if (s.puffT > 0) {
        s.puffT = Math.max(0, s.puffT - dt);
        if (s.eaten || s.inWater) s.puffT = 0;
      }
      if (s.inWater || s.eaten) s.puffedOff = false;
      if (s.isAirborne && s.vel.y > 0) s.landedOn = -1;
      if (s.stunT > 0) {
        s.stunT = Math.max(0, s.stunT - dt);
        s.postStun = 0;
        if (s.netPuppet) s.postStun = -1; // online friend's view: the host's snapshots say when it ends
        else if (s.eaten || s.inWater) s.stunT = 0, s.postStun = -1; // death clears the stun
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
        // Cartoon-dizzy tumble: each star spins and wobbles on its own axes.
        _q.setFromEuler(_e.set(this.t * (3 + j * 0.7) + j, this.t * 5 + j * 2.1, Math.sin(this.t * 3 + j) * 0.8));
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
