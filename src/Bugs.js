import * as THREE from 'three';
import { FAIRNESS } from './Fairness.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { BugTrail } from './BugTrail.js';

const previousPosition = new THREE.Vector3();
const _toward = new THREE.Vector3(), _seg = new THREE.Vector3();
const PILE_TIME = 6;      // s a death pile-up hovers at the death spot before scattering
const SKIT_RADIUS = 4.2;  // Skittish Bugs: a frog this close (m) for SKIT_DELAY seconds spooks a perched bug
const SKIT_DELAY = 0.35;
const PILE_BURST = 0.45;  // s to burst out from the pop to its hover slot
export const pileUps = []; // live piles: { x, z, y, t, n } (reused slots)
const canLand = pad => pad && !pad.sinking && !pad.swallowed && !(pad.underTimer > 0) && pad.shrink >= 0.9;

/** Bugs perch on drifting lily pads and fly between them. */
export class Bugs {
  /** `kinds` = [{ key, def (from BUG_TYPES), gltf }]. */
  constructor(kinds, lilyPads, opts = {}) {
    this.pads = lilyPads;
    this.opts = {
      reach: 3.2,          // tongue range (m)
      heightMin: 0.8, heightMax: 2.6,
      hopRadius: 22,       // prefer flights between nearby pads
      respawnDelay: 1.5,
      ...opts,
    };
    this.group = new THREE.Group();
    this.bugs = [];
    this.kinds = kinds;
    this.mul = 1;
    this.skittish = false; // Skittish Bugs twist: perched bugs bolt when a frog lingers close
    this.threats = [];     // frog positions ({ x, z }) the skittish bugs watch; main.js refills it each frame
    for (const k of kinds) {
      for (let i = 0; i < (k.def.count ?? 1); i++) this.bugs.push(this._make(k));
    }
  }

  /**
   * Twists (Swarm): keep round(count × mul) of each kind in play (the sparklebug stays single).
   * Extra bugs are cloned once, appended in kind order (so host and friends index them alike),
   * and parked as `dormant` when the multiplier drops again.
   */
  setMul(mul) {
    this.mul = mul;
    for (const k of this.kinds) {
      const want = k.key === 'sparklebug' ? (k.def.count ?? 1) : Math.max(1, Math.round((k.def.count ?? 1) * mul));
      let have = 0;
      for (const b of this.bugs) if (b.kind === k.key) have++;
      for (; have < want; have++) this.bugs.push(this._make(k));
      let n = 0;
      for (const b of this.bugs) {
        if (b.kind !== k.key) continue;
        const sleep = n++ >= want;
        if (sleep && !b.dormant) {
          b.alive = b.mesh.visible = false; b.targeted = false; b.hover = null; b.drawn = false;
          b.pad = null; b.padIndex = -1; b.flying = false;
        }
        if (b.reserve) continue; // waiting in the clouds (Bug Rain)
        if (!sleep && b.dormant) b.respawnT = Math.random() * 2; // wake up staggered
        b.dormant = sleep;
      }
    }
  }

  _make({ key, def, gltf }) {
    // Kits hold several bugs: clone just the named root and recentre it.
    const src = def.node ? gltf.scene.getObjectByName(def.node) : gltf.scene;
    if (!src) throw new Error(`Bug node ${def.node} not found in ${def.model}`);
    const mesh = cloneSkinned(src);
    mesh.position.set(0, 0, 0);
    mesh.scale.setScalar(def.scale ?? 2);
    const clip = (def.clip ? THREE.AnimationClip.findByName(gltf.animations, def.clip) : gltf.animations[0]) || null;
    mesh.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; o.userData.bug = true; } }); // bug: Sky.js night glow
    this.group.add(mesh);
    const trail = def.trail ? new BugTrail(def.trail) : null;
    if (trail) this.group.add(trail.mesh);
    let mixer = null;
    if (clip) {
      mixer = new THREE.AnimationMixer(mesh);
      const a = mixer.clipAction(clip);
      a.time = Math.random() * clip.duration;
      a.timeScale = 0.9 + Math.random() * 0.3;
      a.play();
    }
    mesh.visible = false;
    mesh.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(mesh, true);
    return {
      kind: key, def, mesh, clip, mixer, trail, footOffset: bounds.isEmpty() ? 0 : -bounds.min.y,
      pad: null, padIndex: -1, flying: false, restLeft: 0,
      start: new THREE.Vector3(), vel: new THREE.Vector3(),
      alive: false, targeted: false, respawnT: 0,
    };
  }

  _nearBlock(pos) {
    for (const i of this.blockPads) {
      const p = this.pads.pads[i];
      if (p && Math.hypot(p.x - pos.x, p.z - pos.z) < p.r + 1) return true;
    }
    return false;
  }

  _choosePad(b, frogPad, avoid = null) {
    const available = [], nearby = [];
    for (const [i, pad] of this.pads.pads.entries()) {
      if (i === frogPad || pad === b.pad || !canLand(pad) || this.blockPads?.has(i)) continue;
      if (avoid && Math.hypot(pad.x - avoid.x, pad.z - avoid.z) <= 6) continue;
      if (this.bugs.some(other => other.alive && other.pad === pad)) continue;
      available.push(i);
      const pos = b.mesh.position;
      if (b.alive && Math.hypot(pad.x - pos.x, pad.z - pos.z) <= this.opts.hopRadius) nearby.push(i);
    }
    const choices = nearby.length ? nearby : available;
    return choices.length ? choices[Math.floor(Math.random() * choices.length)] : -1;
  }

  /** Skittish Bugs: the nearest pad that's a few metres away from the frog, to bolt to. -1 if none. */
  _fleePad(b, frogPad, from) {
    let best = -1, bestD = Infinity;
    for (const [i, pad] of this.pads.pads.entries()) {
      if (i === frogPad || pad === b.pad || !canLand(pad) || this.blockPads?.has(i)) continue;
      if (this.bugs.some(o => o.alive && o.pad === pad)) continue;
      const hop = Math.hypot(pad.x - b.mesh.position.x, pad.z - b.mesh.position.z);
      if (hop < 4 || hop > 14) continue;                                   // several metres, not across the pond
      if (Math.hypot(pad.x - from.x, pad.z - from.z) < SKIT_RADIUS + 2) continue; // and away from the frog
      if (hop < bestD) { bestD = hop; best = i; }
    }
    return best;
  }

  /**
   * Bug Rain: 40% of each kind's bugs wait in the clouds (parked, `reserve`). rain(n) drops up to n of them onto
   * random pads from above; one that gets eaten goes back to the clouds, so the pond stays at a steady count.
   */
  setRain(on) {
    this.rainOn = on;
    for (const k of this.kinds) {
      if (k.key === 'sparklebug') continue;
      const mine = this.bugs.filter(b => b.kind === k.key && !b.dormant || b.kind === k.key && b.reserve);
      const hold = on ? Math.min(mine.length - 1, Math.round(mine.length * 0.4)) : 0;
      mine.forEach((b, i) => {
        const want = i >= mine.length - hold;
        if (want && !b.reserve) { b.reserve = b.dormant = true; b.alive = b.mesh.visible = false; b.targeted = false; b.hover = null; b.pad = null; b.padIndex = -1; b.flying = false; b.rainDrop = false; }
        else if (!want && b.reserve) { b.reserve = b.dormant = false; b.respawnT = Math.random() * 2; }
      });
    }
  }
  reserveCount() { let n = 0; for (const b of this.bugs) if (b.reserve) n++; return n; }

  rain(n, frogPad = -1) {
    const open = [];
    for (const [i, pad] of this.pads.pads.entries()) if (i !== frogPad && canLand(pad) && !this.blockPads?.has(i)) open.push(i);
    for (const pick of this.bugs) {
      if (n <= 0 || !open.length) break;
      if (!pick.reserve) continue;
      n--;
      const idx = open.splice(Math.floor(Math.random() * open.length), 1)[0], pad = this.pads.pads[idx];
      pick.reserve = pick.dormant = false; pick.rainDrop = true;
      pick.alive = pick.mesh.visible = true; pick.drawn = false; pick.avoid = null; pick.targeted = false;
      pick.mesh.position.set(pad.x + (Math.random() - 0.5) * 5, this.pads.surfaceAt(idx, pad.x, pad.z) + 16 + Math.random() * 4, pad.z + (Math.random() - 0.5) * 5);
      this._depart(pick, idx);
      pick.duration = 1.3 + Math.random() * 0.5; pick.height = 0.4; pick.amplitude = 0.15; // a drop, not a flight
    }
  }

  _perch(b) {
    const { x, z } = b.pad;
    b.mesh.position.set(x, this.pads.surfaceAt(b.padIndex, x, z) + b.footOffset, z);
    b.vel.set(0, 0, 0);
  }

  _depart(b, index) {
    b.padIndex = index;
    b.pad = this.pads.pads[index];
    b.start.copy(b.mesh.position);
    const dx = b.pad.x - b.start.x, dz = b.pad.z - b.start.z;
    const distance = Math.hypot(dx, dz);
    b.mesh.rotation.y = Math.atan2(dx, dz) + (b.def.yawOffset ?? 0);
    b.sideX = -dz / (distance || 1);
    b.sideZ = dx / (distance || 1);
    b.amplitude = THREE.MathUtils.randFloat(0.3, 0.7);
    b.wiggles = THREE.MathUtils.randFloat(6, 10);
    b.height = THREE.MathUtils.randFloat(this.opts.heightMin, this.opts.heightMax);
    b.duration = Math.max(0.6, distance / (b.def.speed * THREE.MathUtils.randFloat(0.85, 1.15)));
    b.flightTime = 0;
    b.flying = true;
  }

  _fly(b, dt) {
    const pos = b.mesh.position;
    previousPosition.copy(pos);
    b.flightTime += dt;
    const u = Math.min(1, b.flightTime / b.duration);
    if (u === 1) {
      b.flying = false;
      b.restLeft = b.def.rest;
      this._perch(b);
      return;
    }
    const { x, z } = b.pad;
    const y = this.pads.surfaceAt(b.padIndex, x, z) + b.footOffset;
    // Fling Frog's sideways zigzag tapers into the landing. Lift it into a 3D arc.
    const side = Math.sin(u * Math.PI * 2 * b.wiggles) * b.amplitude * (1 - u);
    pos.set(THREE.MathUtils.lerp(b.start.x, x, u) + b.sideX * side,
      THREE.MathUtils.lerp(b.start.y, y, u) + Math.sin(Math.PI * u) * b.height,
      THREE.MathUtils.lerp(b.start.z, z, u) + b.sideZ * side);
    if (dt > 0) b.vel.subVectors(pos, previousPosition).divideScalar(dt);
  }

  /** `magnet`: optional { pos, radius } — live bugs inside it are drawn straight to `pos`. */
  update(dt, frogPad = -1, magnet = null) {
    for (const b of this.bugs) {
      if (b.dormant) continue; // parked extra (Swarm off)
      // Pads with a frog on them at round start (blockPads + blockAt): any bug there, in any state, re-perches elsewhere.
      if (b.alive && this.blockPads?.size && (this.blockPads.has(b.padIndex) || this._nearBlock(b.mesh.position))) {
        b.alive = b.mesh.visible = false; b.pad = null; b.padIndex = -1; b.respawnT = 0;
        b.targeted = false; b.hover = null; b.flying = false;
      }
      if (b.targeted) continue; // frozen while the tongue is on its way
      if (b.alive && this._magnet(b, dt, magnet)) { b.hover = null; continue; }
      if (b.alive && b.hover) { this._hover(b, dt); continue; }
      if (!b.alive) {
        b.respawnT -= dt;
        if (b.respawnT > 0) continue;
        const index = this._choosePad(b, frogPad, b.avoid);
        if (index < 0) { b.respawnT = 0.3; continue; }
        b.padIndex = index;
        b.pad = this.pads.pads[index];
        b.alive = b.mesh.visible = true;
        b.flying = false;
        b.restLeft = Math.random() * b.def.rest; // stagger the first departures
        b.avoid = null;
        this._perch(b);
        continue;
      }

      b.mixer?.update(dt * (b.flying ? 1 : 0.5));
      const valid = this.pads.pads[b.padIndex] === b.pad && canLand(b.pad);
      let scare = null;
      if (this.skittish && !b.flying && valid && this.threats.length) { // a frog lingering within reach spooks it
        const pos = b.mesh.position;
        for (const th of this.threats) if (Math.hypot(th.x - pos.x, th.z - pos.z) < SKIT_RADIUS) { scare = th; break; }
        b.alarm = scare ? (b.alarm || 0) + dt : 0;
        if (b.alarm < SKIT_DELAY) scare = null; else b.alarm = 0;
      }
      if (!scare && !b.flying && valid) {
        this._perch(b);
        b.restLeft -= dt;
        if (b.restLeft > 0) continue;
      }
      if (!b.flying || !valid || b.padIndex === frogPad || scare) {
        const flee = scare ? this._fleePad(b, frogPad, scare) : -1;
        const next = flee >= 0 ? flee : scare ? -2 : this._choosePad(b, frogPad);
        if (next === -2) { b.restLeft = 0.5; continue; } // nowhere to bolt to: stay put (and risk the tongue)
        if (next < 0) {
          if (valid && !b.flying) b.restLeft = 0.3;
          else {
            b.alive = b.mesh.visible = false;
            b.pad = null;
            b.respawnT = 0.3;
          }
          continue;
        }
        this._depart(b, next);
        if (flee >= 0) b.duration = Math.max(0.35, b.duration * 0.4); // a bolt, not a stroll
      }
      this._fly(b, dt);
    }
    // Existing drops keep drifting and fading while a bug is caught or respawning.
    for (const b of this.bugs) b.trail?.update(dt, b);
  }

  /** Pile-up bug: bursts to a slot around the death spot (pad or open water) and buzzes there. */
  _hover(b, dt) {
    const h = b.hover, pos = b.mesh.position;
    h.t += dt;
    b.mixer?.update(dt * 1.3);
    if (h.t >= PILE_TIME) { // scatter: fly off to a pad like any loose bug
      b.hover = null; b.flying = false; b.pad = null; b.padIndex = -1;
      return;
    }
    const a = h.a + h.t * h.spin;
    const tx = h.x + Math.cos(a) * h.r, tz = h.z + Math.sin(a) * h.r;
    const ty = h.y + Math.sin(h.t * 5 + h.a * 3) * 0.18;
    previousPosition.copy(pos);
    if (h.t < PILE_BURST) {
      const u = h.t / PILE_BURST, e = 1 - (1 - u) * (1 - u);
      pos.set(THREE.MathUtils.lerp(h.sx, tx, e), THREE.MathUtils.lerp(h.sy, ty, e) + Math.sin(Math.PI * u) * 1.2,
        THREE.MathUtils.lerp(h.sz, tz, e));
    } else pos.set(tx, ty, tz);
    b.mesh.rotation.y = a + Math.PI / 2 * Math.sign(h.spin) + (b.def.yawOffset ?? 0);
    if (dt > 0) b.vel.subVectors(pos, previousPosition).divideScalar(dt);
  }

  _magnet(b, dt, magnet) {
    const pos = b.mesh.position;
    const d = magnet ? pos.distanceTo(magnet.pos) : Infinity;
    if (d > (magnet?.radius ?? 0)) {
      if (b.drawn) { b.drawn = false; b.flying = false; b.restLeft = 0; } // released: pick a new pad from here
      return false;
    }
    b.drawn = true;
    b.mixer?.update(dt * 1.5);
    const speed = 4 + 10 * (1 - d / magnet.radius); // accelerates as it closes in
    previousPosition.copy(pos);
    pos.addScaledVector(_toward.subVectors(magnet.pos, pos).normalize(), Math.min(d, speed * dt));
    pos.y += Math.sin(performance.now() * 0.02 + b.mesh.id) * 0.02; // helpless flutter
    b.mesh.rotation.y = Math.atan2(magnet.pos.x - pos.x, magnet.pos.z - pos.z) + (b.def.yawOffset ?? 0);
    if (dt > 0) b.vel.subVectors(pos, previousPosition).divideScalar(dt);
    return true;
  }

  /** Tongue distance: flat range, with hovering height (up to heightMax above the feet) forgiven. */
  _reachDist(b, pos) {
    const p = b.mesh.position;
    const dy = Math.max(0, Math.abs(p.y - pos.y) - this.opts.heightMax * 0.5);
    return Math.hypot(p.x - pos.x, p.z - pos.z, dy);
  }

  _reachDistSeg(b, a, c) {
    const p = b.mesh.position, dx = c.x - a.x, dy = c.y - a.y, dz = c.z - a.z;
    const len2 = dx * dx + dy * dy + dz * dz;
    const t = len2 > 1e-6 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy + (p.z - a.z) * dz) / len2)) : 0;
    _seg.set(a.x + dx * t, a.y + dy * t, a.z + dz * t);
    return this._reachDist(b, _seg);
  }

  /** Nearest live, untargeted bug within `range` of `pos`, or null. */
  /** Is `bug` in someone else's pile-up that `who` (a bot) may not touch yet? */
  dibbed(bug, who) {
    const p = bug.hover?.pile;
    return !!(who && p && p.dibsT > 0 && p.owner !== who);
  }

  nearest(pos, range = this.opts.reach, who = null) {
    let best = null, bestD = range;
    for (const b of this.bugs) {
      if (!b.alive || b.targeted || this.dibbed(b, who)) continue;
      const d = this._reachDist(b, pos);
      if (d < bestD) { bestD = d; best = b; }
    }
    return best;
  }

  /** Every live, untargeted bug within `range` of `pos`, nearest first, into `out` (reused).
   *  With `to`, measures from the nearest point on the segment pos..to (a fast frog's path). */
  allInReach(pos, range, out, to = null) {
    out.length = 0;
    for (const b of this.bugs) {
      if (!b.alive || b.targeted) continue;
      b._rd = to ? this._reachDistSeg(b, pos, to) : this._reachDist(b, pos);
      if (b._rd < range) out.push(b);
    }
    out.sort((a, c) => a._rd - c._rd);
    return out;
  }

  /** Pile-ups still on the water, with their remaining time. */
  updatePiles(dt) {
    for (const p of pileUps) if (p.t > 0) {
      p.t -= dt;
      if (p.dibsT > 0) p.dibsT -= dt;
      p.n = 0;
      for (const b of this.bugs) if (b.alive && b.hover && b.hover.pile === p) p.n++;
      if (!p.n) p.t = 0;
    }
  }

  /**
   * Coughed-up bugs: `n` bugs burst out of `pos` and fly off loose to nearby pads,
   * grabbable by anyone. Uses respawning bugs first, then the farthest perched ones.
   */
  release(pos, n, pile = false, owner = null) {
    let pp = null;
    if (pile && n > 0) {
      pp = pileUps.find(q => q.t <= 0);
      if (!pp) { pp = { x: 0, z: 0, y: 0, t: 0, n: 0, born: 0 }; pileUps.push(pp); }
      pp.x = pos.x; pp.z = pos.z; pp.y = pos.y + 1.3; pp.t = PILE_TIME; pp.n = n; pp.born = performance.now();
      pp.owner = owner; pp.dibsT = owner ? FAIRNESS.ownerDibs : 0;
    }
    for (let k = 0; k < n; k++) {
      let pick = null, far = -1;
      for (const b of this.bugs) {
        if (b.targeted || b.released || b.dormant) continue;
        if (!b.alive) { pick = b; break; }
        const d = b.mesh.position.distanceToSquared(pos);
        if (d > far) { far = d; pick = b; }
      }
      if (!pick) return;
      pick.released = true;
      pick.alive = pick.mesh.visible = true;
      pick.drawn = false;
      pick.avoid = null;
      pick.mesh.position.set(pos.x + (Math.random() - 0.5) * 0.6, pos.y + 0.9 + Math.random() * 0.5, pos.z + (Math.random() - 0.5) * 0.6);
      pick.pad = null;
      if (pp) { // death pile-up: hover in a cluster at the death spot, pad or water
        const h = pick.hover ?? (pick.hover = {});
        h.pile = pp; h.t = 0;
        h.sx = pick.mesh.position.x; h.sy = pick.mesh.position.y; h.sz = pick.mesh.position.z;
        h.x = pos.x; h.z = pos.z; h.y = pp.y + (k % 3) * 0.35;
        h.a = (k / n) * Math.PI * 2 + Math.random() * 0.4;
        h.r = 0.6 + Math.min(2.2, 0.25 * Math.sqrt(n)) * (0.6 + 0.4 * Math.random());
        h.spin = (Math.random() < 0.5 ? -1 : 1) * (0.8 + Math.random() * 0.6);
        pick.flying = false; pick.padIndex = -1;
        continue;
      }
      const next = this._choosePad(pick, -1);
      if (next < 0) { pick.alive = pick.mesh.visible = false; pick.respawnT = 0.3; continue; }
      this._depart(pick, next);
      pick.height += 1.2; // pop up before arcing away
    }
    for (const b of this.bugs) b.released = false;
  }

  /** Remove a bug (eaten) and schedule its respawn away from `frogPos`. */
  eat(b, frogPos) {
    b.alive = false; b.targeted = false; b.drawn = false; b.hover = null;
    b.mesh.visible = false;
    if (b.rainDrop && this.rainOn) { b.rainDrop = false; b.reserve = b.dormant = true; return; } // back to the clouds
    b.respawnT = this.opts.respawnDelay;
    b.avoid = frogPos.clone();
  }
}
