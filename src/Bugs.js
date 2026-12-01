import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { BEHAVIORS } from './BugTypes.js';

/**
 * A swarm of flying bugs that hover and wander over the lily pads. The frog's tongue
 * auto-snaps any bug that drifts within reach (on a pad or mid-fling), Fling Frog style;
 * each one eaten adds mass. Eaten bugs respawn elsewhere so the pond keeps ~`count` bugs.
 */
export class Bugs {
  /** `kinds` = [{ key, def (from BUG_TYPES), gltf }]. */
  constructor(kinds, lilyPads, opts = {}) {
    this.pads = lilyPads;
    this.opts = {
      reach: 3.2,          // tongue range (m)
      heightMin: 0.8, heightMax: 2.6,
      wanderRadius: 2.5,   // how far a bug strays from its home point
      respawnDelay: 1.5,
      ...opts,
    };
    this.group = new THREE.Group();
    this.bugs = [];
    for (const k of kinds) {
      for (let i = 0; i < (k.def.count ?? 1); i++) this.bugs.push(this._make(k));
    }
    this.bugs.forEach(b => this._place(b));
  }

  _make({ key, def, gltf }) {
    // Kits hold several bugs: clone just the named root and recentre it.
    const src = def.node ? gltf.scene.getObjectByName(def.node) : gltf.scene;
    if (!src) throw new Error(`Bug node ${def.node} not found in ${def.model}`);
    const mesh = cloneSkinned(src);
    mesh.position.set(0, 0, 0);
    mesh.scale.setScalar(def.scale ?? 2);
    const clip = (def.clip ? THREE.AnimationClip.findByName(gltf.animations, def.clip) : gltf.animations[0]) || null;
    mesh.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    this.group.add(mesh);
    let mixer = null;
    if (clip) {
      mixer = new THREE.AnimationMixer(mesh);
      const a = mixer.clipAction(clip);
      a.time = Math.random() * clip.duration;
      a.timeScale = 0.9 + Math.random() * 0.3;
      a.play();
    }
    return { kind: key, def, state: {}, speedMul: 1, mesh, mixer, home: new THREE.Vector3(), target: new THREE.Vector3(),
      vel: new THREE.Vector3(), phase: Math.random() * 10, alive: true, respawnT: 0, targeted: false };
  }

  /** Put a bug above a random pad (not the one the frog's on, if `avoid` given). */
  _place(b, avoid = null) {
    const pads = this.pads.pads;
    let pad;
    for (let tries = 0; tries < 10; tries++) {
      pad = pads[Math.floor(Math.random() * pads.length)];
      if (!avoid || Math.hypot(pad.x - avoid.x, pad.z - avoid.z) > 6) break;
    }
    const o = this.opts;
    b.home.set(pad.x, o.heightMin + Math.random() * (o.heightMax - o.heightMin), pad.z);
    b.mesh.position.copy(b.home);
    b.target.copy(b.home);
    b.vel.set(0, 0, 0); b.state = {};
    b.alive = true; b.targeted = false;
    b.mesh.visible = true;
  }

  update(dt, t, frogPos = null) {
    const o = this.opts;
    for (const b of this.bugs) {
      if (!b.alive) {
        b.respawnT -= dt;
        if (b.respawnT <= 0) this._place(b, this._avoid);
        continue;
      }
      if (b.targeted) continue; // frozen while the tongue is on its way
      b.mixer?.update(dt);
      (BEHAVIORS[b.def.behavior] || BEHAVIORS.wander)(b, { dt, t, opts: o, frogPos });
      const desired = b.target.clone().sub(b.mesh.position);
      const spd = (b.def.speed ?? 1.4) * b.speedMul;
      if (desired.lengthSq() > 1e-6) desired.setLength(Math.min(spd, desired.length() * 3));
      b.vel.lerp(desired, 1 - Math.exp(-2.5 * dt));
      b.mesh.position.addScaledVector(b.vel, dt);
      b.mesh.position.y += Math.sin(t * 5 + b.phase) * 0.15 * dt; // bob
      // Face direction of travel (model nose points +Z; per-type yawOffset corrects others).
      if (b.vel.lengthSq() > 1e-3) {
        const yaw = Math.atan2(b.vel.x, b.vel.z) + (b.def.yawOffset ?? 0);
        b.mesh.rotation.y += Math.atan2(Math.sin(yaw - b.mesh.rotation.y), Math.cos(yaw - b.mesh.rotation.y)) * (1 - Math.exp(-6 * dt));
      }
    }
  }

  /** Nearest live, untargeted bug within `range` of `pos`, or null. */
  nearest(pos, range = this.opts.reach) {
    let best = null, bestD = range;
    for (const b of this.bugs) {
      if (!b.alive || b.targeted) continue;
      const d = b.mesh.position.distanceTo(pos);
      if (d < bestD) { bestD = d; best = b; }
    }
    return best;
  }

  /** Remove a bug (eaten) and schedule its respawn away from `frogPos`. */
  eat(b, frogPos) {
    b.alive = false; b.targeted = false;
    b.mesh.visible = false;
    b.respawnT = this.opts.respawnDelay;
    this._avoid = frogPos.clone();
  }
}
