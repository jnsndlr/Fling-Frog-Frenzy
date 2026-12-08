import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { BugTrail } from './BugTrail.js';

// SPARKLEBUG — the mid-round event bug (spawns 1:30–2:00 in, main.js). One per round, a golden snitch: it zips pad to pad,
// never perches longer than PERCH_MAX, shies away from frogs (the leader most of all) and
// can't be tongued. The only way to eat it is to LAND on its pad while it's perched there:
// too early and it reroutes away, too late and it's already gone.
export const SPARKLE = {
  reward: 5,                  // bugs added to the catcher's count
  powerUps: [                 // granted to the player on catch
    { id: 'bugMagnet', duration: 6 },
    { id: 'padHopper', duration: 10 }, // skip off the water
    { id: 'longTongue', duration: 8 },
  ],
  spawnDelay: 2.5,            // s after the announcer call
  perchMin: 0.9, perchMax: 2, // s it sits on a pad
  speed: 17,                  // m/s zip speed
  hopMin: 5, hopMax: 24,      // m: next pad distance window
  spookR: 5,                  // m: a frog landing this close (not on its pad) sends it off early
  frogAvoid: 9,               // m: pads within this of a frog score lower
  leaderAvoid: 1.7,           // × extra avoidance for the leader
  colors: [0xffffff, 0x5ab8ff, 0x6dff7a, 0xffe45a], // white, blue, green, yellow
};

const canLand = p => p && !p.sinking && !p.swallowed && !(p.underTimer > 0) && !(p.ripT > 0) && (p.shrink ?? 1) >= 0.9;
const _c = new THREE.Color(), _c2 = new THREE.Color(), _prev = new THREE.Vector3();

export class SparkleEvent {
  /** `template` = { mesh, clip } from the bug kit's Bug_SparkleBug. */
  constructor(lilyPads, template) {
    this.pads = lilyPads;
    this.group = new THREE.Group();
    this.mesh = cloneSkinned(template.mesh);
    this.mesh.visible = false;
    this.mesh.scale.setScalar(2.4);
    this.mats = [];
    this.mesh.traverse(o => {
      if (!o.isMesh) return;
      o.frustumCulled = false;
      o.material = o.material.clone();
      if ('emissive' in o.material) { o.material.emissiveIntensity = 1.4; this.mats.push(o.material); }
      if ('iridescence' in o.material) { o.material.iridescence = 1; o.material.iridescenceIOR = 1.6; }
    });
    this.group.add(this.mesh);
    this.mixer = template.clip ? new THREE.AnimationMixer(this.mesh) : null;
    this.mixer?.clipAction(template.clip).play();
    this.trail = new BugTrail('rainbow');
    this.group.add(this.trail.mesh);
    this.light = new THREE.PointLight(0xffffff, 0, 9, 1.5);
    this.group.add(this.light);
    // BugTrail reads these fields off a "bug".
    this.alive = false; this.targeted = false; this.vel = new THREE.Vector3();
    this.padIndex = -1; this.flying = false; this.t = 0; this.pending = -1;
    this.prevPad = -1; this.leftAt = -1e9; // last perch and when it left (online catch grace)
    this.wasAir = new Map(); // frog -> airborne last frame (a fresh nearby landing spooks it)
    this.onCatch = null; // (frog) => {} with frog = a scoreFrogs entry
  }

  get pos() { return this.mesh.position; }
  /** Where it's heading (or sitting): bots aim here. */
  get targetPadIndex() { return this.padIndex; }

  /** Queue a spawn `delay` s from now. */
  schedule(delay = SPARKLE.spawnDelay) { this.pending = delay; }

  reset() {
    this.alive = this.mesh.visible = false;
    this.pending = -1; this.padIndex = -1; this.flying = false;
    this.prevPad = -1; this.leftAt = -1e9;
    this.light.intensity = 0;
  }

  /** Did it sit on pad i just now (still there, or left within `graceMs`)? Online catches arrive late. */
  perchedOn(i, graceMs) {
    if (!this.alive) return false;
    if (!this.flying && this.padIndex === i) return true;
    return this.prevPad === i && performance.now() - this.leftAt < graceMs;
  }

  /** Online friend: draw the host's sparklebug. `e` = [x, y, z, flying, padIndex, yaw] or 0 when gone. */
  puppet(dt, time, e) {
    this.trail.update(dt, this);
    if (!e) {
      if (this.alive) { this.alive = this.mesh.visible = false; this.light.intensity = 0; this.padIndex = -1; }
      return;
    }
    const pos = this.mesh.position;
    if (!this.alive) { pos.set(e[0], e[1], e[2]); this.alive = this.mesh.visible = true; }
    _prev.copy(pos);
    const k = 1 - Math.exp(-20 * dt);
    pos.x += (e[0] - pos.x) * k; pos.y += (e[1] - pos.y) * k; pos.z += (e[2] - pos.z) * k;
    this.flying = !!e[3];
    this.padIndex = e[4];
    this.mesh.rotation.y = e[5];
    this.mixer?.update(dt * (this.flying ? 2.2 : 1));
    this._shimmer(time);
    if (dt > 0) this.vel.subVectors(pos, _prev).divideScalar(dt);
    if (this.vel.lengthSq() < 0.01) this.vel.set(0, 0.2, 0);
    this.light.position.copy(pos);
  }

  _spawn(frogs) {
    const i = this._choosePad(frogs, null);
    if (i < 0) { this.pending = 0.5; return; }
    const p = this.pads.pads[i];
    this.mesh.position.set(p.x, this.pads.surfaceAt(i, p.x, p.z) + 6, p.z); // drops in from above
    this.alive = this.mesh.visible = true;
    this._zip(i);
  }

  /** Score pads: within hop range, free of frogs, far from frogs (leader extra), a little random. */
  _choosePad(frogs, from) {
    const pads = this.pads.pads, S = SPARKLE;
    let leader = null;
    for (const f of frogs) if (!f.gone && (!leader || f.count > leader.count)) leader = f;
    if (leader && leader.count <= 0) leader = null;
    let best = -1, bestS = -Infinity;
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (i === this.padIndex || !canLand(p)) continue;
      const d = from ? Math.hypot(p.x - from.x, p.z - from.z) : 10;
      if (from && (d < S.hopMin || d > S.hopMax)) continue;
      let s = Math.random() * 1.2, blocked = false;
      for (const f of frogs) {
        const st = f.self ?? f.state;
        if (!st || st.eaten || f.gone) continue;
        if (st.padIndex === i || st.targetPad === i) { blocked = true; break; }
        const fd = Math.hypot(st.pos.x - p.x, st.pos.z - p.z);
        if (fd < S.frogAvoid) s -= (1 - fd / S.frogAvoid) * (f === leader ? S.leaderAvoid : 1) * 1.5;
      }
      if (blocked) continue;
      s += Math.min(d, 14) * 0.03; // mild preference for a longer, showier zip
      if (s > bestS) { bestS = s; best = i; }
    }
    // Hemmed in: take any landable free pad rather than vanish.
    if (best < 0 && from) return this._choosePad(frogs, null);
    return best;
  }

  _zip(i) {
    const p = this.pads.pads[i];
    if (!this.flying && this.padIndex >= 0) { this.prevPad = this.padIndex; this.leftAt = performance.now(); }
    this.padIndex = i;
    this.from = this.mesh.position.clone();
    const d = Math.hypot(p.x - this.from.x, p.z - this.from.z);
    this.dur = Math.max(0.35, d / SPARKLE.speed);
    this.t = 0;
    this.arc = 1.2 + Math.random() * 1.8;
    this.flying = true;
    this.mesh.rotation.y = Math.atan2(p.x - this.from.x, p.z - this.from.z);
  }

  _perch() {
    const p = this.pads.pads[this.padIndex];
    this.mesh.position.set(p.x, this.pads.surfaceAt(this.padIndex, p.x, p.z) + 0.25, p.z);
  }

  /** `frogs` = scoreFrogs entries ({ count, self | state, gone }). */
  update(dt, frogs, time) {
    this.trail.update(dt, this);
    if (this.pending >= 0) {
      this.pending -= dt;
      if (this.pending < 0) this._spawn(frogs);
      return;
    }
    if (!this.alive) return;
    this.mixer?.update(dt * (this.flying ? 2.2 : 1));
    this._shimmer(time);
    const pad = this.pads.pads[this.padIndex];
    _prev.copy(this.mesh.position);

    if (this.flying) {
      // Destination lost or claimed mid-zip: reroute from here ("too early").
      const claimed = frogs.some(f => { const st = f.self ?? f.state; return st && !st.isAirborne && st.padIndex === this.padIndex; });
      if (!canLand(pad) || claimed) {
        const n = this._choosePad(frogs, this.mesh.position);
        if (n >= 0) this._zip(n);
      }
      const q = this.pads.pads[this.padIndex];
      this.t += dt;
      const u = Math.min(1, this.t / this.dur), e = u * u * (3 - 2 * u);
      const y = this.pads.surfaceAt(this.padIndex, q.x, q.z) + 0.25;
      const jit = Math.sin(u * 40) * 0.25 * (1 - u);
      this.mesh.position.set(THREE.MathUtils.lerp(this.from.x, q.x, e) + jit,
        THREE.MathUtils.lerp(this.from.y, y, e) + Math.sin(Math.PI * u) * this.arc,
        THREE.MathUtils.lerp(this.from.z, q.z, e) - jit);
      if (u >= 1) {
        this.flying = false;
        this.perchLeft = THREE.MathUtils.randFloat(SPARKLE.perchMin, SPARKLE.perchMax);
      }
    } else {
      this._perch();
      this.perchLeft -= dt;
      let go = this.perchLeft <= 0 || !canLand(pad);
      for (const f of frogs) {
        const st = f.self ?? f.state;
        if (!st || st.eaten || f.gone || st.isAirborne || st.inWater) continue;
        if (st.padIndex === this.padIndex) { this._caught(f); return; } // landed on it: gulp!
        if (this.wasAir.get(f) && Math.hypot(st.pos.x - this.pos.x, st.pos.z - this.pos.z) < SPARKLE.spookR) go = true;
      }
      if (go) {
        const n = this._choosePad(frogs, this.mesh.position);
        if (n >= 0) this._zip(n); else this.perchLeft = 0.3;
      }
    }
    for (const f of frogs) { const st = f.self ?? f.state; this.wasAir.set(f, !!st?.isAirborne); }
    if (dt > 0) this.vel.subVectors(this.mesh.position, _prev).divideScalar(dt);
    else this.vel.set(0, 0, 0);
    if (this.vel.lengthSq() < 0.01) this.vel.set(0, 0.2, 0); // keep a light shimmer of dust while perched
    this.light.position.copy(this.mesh.position);
  }

  /** Iridescent cycle white → blue → green → yellow. */
  _shimmer(time) {
    const C = SPARKLE.colors, k = (time * 1.6) % C.length, i = Math.floor(k), f = k - i;
    _c.setHex(C[i]).lerp(_c2.setHex(C[(i + 1) % C.length]), f);
    for (const m of this.mats) m.emissive.copy(_c);
    this.light.color.copy(_c);
    this.light.intensity = 14 + Math.sin(time * 9) * 4;
    this.color = _c;
  }

  _caught(f) {
    this.alive = this.mesh.visible = false;
    this.light.intensity = 0;
    this.padIndex = -1;
    this.onCatch?.(f);
  }

  /** CSS colour of the current shimmer, for the edge arrow. */
  cssColor() { return '#' + (this.color ?? _c.setHex(SPARKLE.colors[2])).getHexString(); }
}
