import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

/**
 * A swarm of flying bugs that hover and wander over the lily pads. The frog's tongue
 * auto-snaps any bug that drifts within reach (on a pad or mid-fling), Fling Frog style;
 * each one eaten adds mass. Eaten bugs respawn elsewhere so the pond keeps ~`count` bugs.
 */
export class Bugs {
  constructor(gltf, lilyPads, opts = {}) {
    this.pads = lilyPads;
    this.opts = {
      count: 10,
      scale: 2.0,
      reach: 3.2,          // tongue range (m)
      heightMin: 0.8, heightMax: 2.6,
      wanderRadius: 2.5,   // how far a bug strays from its home point
      speed: 1.4,
      respawnDelay: 1.5,
      ...opts,
    };
    this.template = gltf.scene;
    this.clip = gltf.animations[0] || null;
    this.group = new THREE.Group();
    this.bugs = [];
    for (let i = 0; i < this.opts.count; i++) this.bugs.push(this._make());
    this.bugs.forEach(b => this._place(b));
  }

  _make() {
    const mesh = cloneSkinned(this.template);
    mesh.scale.setScalar(this.opts.scale);
    mesh.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    this.group.add(mesh);
    let mixer = null;
    if (this.clip) {
      mixer = new THREE.AnimationMixer(mesh);
      const a = mixer.clipAction(this.clip);
      a.time = Math.random() * this.clip.duration;
      a.timeScale = 0.9 + Math.random() * 0.3;
      a.play();
    }
    return { mesh, mixer, home: new THREE.Vector3(), target: new THREE.Vector3(),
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
    b.vel.set(0, 0, 0);
    b.alive = true; b.targeted = false;
    b.mesh.visible = true;
  }

  update(dt, t) {
    const o = this.opts;
    for (const b of this.bugs) {
      if (!b.alive) {
        b.respawnT -= dt;
        if (b.respawnT <= 0) this._place(b, this._avoid);
        continue;
      }
      if (b.targeted) continue; // frozen while the tongue is on its way
      b.mixer?.update(dt);
      // Wander: pick a new nearby target when close to the current one.
      if (b.mesh.position.distanceTo(b.target) < 0.3) {
        const a = Math.random() * Math.PI * 2, r = Math.random() * o.wanderRadius;
        b.target.set(b.home.x + Math.cos(a) * r,
          THREE.MathUtils.clamp(b.home.y + (Math.random() - 0.5), o.heightMin, o.heightMax),
          b.home.z + Math.sin(a) * r);
      }
      const desired = b.target.clone().sub(b.mesh.position).setLength(o.speed);
      b.vel.lerp(desired, 1 - Math.exp(-2.5 * dt));
      b.mesh.position.addScaledVector(b.vel, dt);
      b.mesh.position.y += Math.sin(t * 5 + b.phase) * 0.15 * dt; // bob
      // Face direction of travel (model nose points -Z).
      if (b.vel.lengthSq() > 1e-4) {
        const yaw = Math.atan2(-b.vel.x, -b.vel.z);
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
