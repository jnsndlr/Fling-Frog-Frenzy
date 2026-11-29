import * as THREE from 'three';

// ==============================================================================
// Bass — first enemy. A pond monster big enough to swallow a frog AND its lily pad whole.
//
//   lurk    — cruises deep near the frog, a faint shadow.
//   approach→ circle — the frog has sat on one pad too long: the bass swims to it and
//             circles it once just under the surface, dorsal fin cutting the water (telegraph).
//   ambush  — dives under the pad, then erupts nose-up through it and gulps pad + frog.
//   (A frog that falls in open water gets ambushed at once, no telegraph.)
//
// Model: bass.glb (clips "Swim", "Gulp"; faces +Z, origin at belly; ~2.7 m long unscaled).
// ==============================================================================

export const BASS_TUNE = {
  scale: 3.3,           // ~9 m long: frog (~1.2 m) and a pad (up to ~5.7 m) both fit down the gullet
  idleLimit: 5.0,       // seconds a frog may sit on one pad before it becomes a target
  lurkSpeed: 2.5,
  lurkOrbit: 14,        // lurking circle radius around the frog
  approachSpeed: 7,
  circleSpeed: 7,       // one lap ≈ 2π(r+gap)/speed ≈ 4–5 s of warning
  circleGap: 2.5,       // circle radius = pad radius + gap
  chargeSpeed: 10,
  turnRate: 2.6,        // rad/s
  finDepth: 0.08,       // fraction of body height left above water while circling (fin shows)
  rise: 0.55,           // s: dive-under → breach
  hang: 0.9,            // s: mouth open above the surface
  sink: 0.9,            // s: slide back under
  pitchUp: 1.15,        // rad nose-up at the breach
  mouthLocal: new THREE.Vector3(0, 0.95, 1.25), // mouth point in unscaled model space
};
const T = BASS_TUNE;
const MODEL_H = 1.7;    // unscaled model height

export class Bass {
  constructor(gltf, pond) {
    this.pond = pond;
    this.root = gltf.scene;
    this.root.scale.setScalar(T.scale);
    this.root.rotation.order = 'YXZ';
    this.root.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    pond.addSubmersible(this.root);

    this.mixer = new THREE.AnimationMixer(this.root);
    const clip = name => gltf.animations.find(a => a.name === name);
    this.swim = this.mixer.clipAction(clip('Swim')).play();
    this.gulp = this.mixer.clipAction(clip('Gulp'));
    this.gulp.setLoop(THREE.LoopOnce, 1);
    this.gulp.clampWhenFinished = true;

    this.pos = new THREE.Vector3(20, this._deepY(20, 20), 20);
    this.yaw = 0;
    this.pitch = 0;
    this.state = 'lurk';
    this.t = 0;
    this.orbitT = Math.random() * Math.PI * 2;
    this.target = { pad: -1, x: 0, z: 0, r: 0 };
    this.circleAngle = 0;
    this.circleSwept = 0;
    this.ripT = 0;

    // Hooks set by the game.
    this.onBreach = null;   // (x, z) mouth breaks the surface: splash
    this.onSwallow = null;  // (padIndex, x, z) mouth snaps shut on the pad (-1 = open water)
  }

  get height() { return MODEL_H * T.scale; }
  _bedY(x, z) {
    const u = Math.hypot(x, z) / this.pond.radiusToward(x, z);
    return this.pond.floorAt(Math.min(1, u));
  }
  _deepY(x, z) { return this._bedY(x, z) + 0.15; }
  _finY() { return this.pond.waterLevel - this.height * (1 - T.finDepth); }

  /**
   * frog: { pos, inWater, padIndex, idleT }, pads: LilyPads
   */
  update(dt, frog, pads) {
    this.mixer.update(dt);
    this.t += dt;
    const wl = this.pond.waterLevel;

    switch (this.state) {
      case 'lurk': {
        if (frog.inWater) { this._startAmbush(-1, frog.pos.x, frog.pos.z, 0); break; }
        if (frog.padIndex >= 0 && frog.idleT > T.idleLimit) {
          const p = pads.pads[frog.padIndex];
          this.target = { pad: frog.padIndex, x: p.x, z: p.z, r: p.r };
          this._go('approach');
          break;
        }
        this.orbitT += dt * T.lurkSpeed / T.lurkOrbit;
        this._steer(frog.pos.x + Math.cos(this.orbitT) * T.lurkOrbit,
          frog.pos.z + Math.sin(this.orbitT) * T.lurkOrbit, T.lurkSpeed, dt);
        this._depth(this._deepY(this.pos.x, this.pos.z), dt, 1.5);
        this.swim.timeScale = 0.8;
        break;
      }
      case 'approach': {
        if (this._lostTarget(frog)) break;
        const R = this.target.r + T.circleGap;
        const dx = this.pos.x - this.target.x, dz = this.pos.z - this.target.z;
        const ang = Math.atan2(dz, dx);
        // Aim at a point a little ahead on the circle so it merges smoothly into the lap.
        this._steer(this.target.x + Math.cos(ang + 0.5) * R, this.target.z + Math.sin(ang + 0.5) * R, T.approachSpeed, dt);
        this._depth(this._finY(), dt, 1.2);
        this.swim.timeScale = 1.6;
        if (Math.abs(Math.hypot(dx, dz) - R) < 1.5) {
          this.circleAngle = ang;
          this.circleSwept = 0;
          this._go('circle');
        }
        break;
      }
      case 'circle': {
        if (this._lostTarget(frog)) break;
        const R = this.target.r + T.circleGap;
        const dA = T.circleSpeed / R * dt;
        this.circleAngle += dA;
        this.circleSwept += dA;
        const nx = this.target.x + Math.cos(this.circleAngle) * R;
        const nz = this.target.z + Math.sin(this.circleAngle) * R;
        this.yaw = Math.atan2(nx - this.pos.x, nz - this.pos.z);
        this.pos.x = nx; this.pos.z = nz;
        this._depth(this._finY(), dt, 3);
        this.swim.timeScale = 1.8;
        this.ripT -= dt;
        if (this.ripT <= 0) { this.ripT = 0.12; this.pond.addRipple(nx, nz, 0.05); }
        if (this.circleSwept >= Math.PI * 2) this._startAmbush(this.target.pad, this.target.x, this.target.z, 0.5);
        break;
      }
      case 'ambush': this._ambush(dt, wl); break;
    }
    this._apply();
  }

  /** Frog hopped away mid-telegraph: give up and go back to lurking. */
  _lostTarget(frog) {
    if (frog.inWater) { this._startAmbush(-1, frog.pos.x, frog.pos.z, 0); return true; }
    if (frog.padIndex === this.target.pad) return false;
    this._go('lurk');
    return true;
  }

  _startAmbush(pad, x, z, dive) {
    this.target = { pad, x, z, r: 0 };
    this.ambushFrom = this.pos.clone();
    this.ambushDive = dive; // extra seconds to slip under the pad first
    this.swallowed = false;
    this.breached = false;
    this._go('ambush');
  }

  _ambush(dt, wl) {
    const t = this.t, dive = this.ambushDive, tr = dive + T.rise, th = tr + T.hang, ts = th + T.sink;
    const mouth = new THREE.Vector3();
    let pitch;
    if (t < dive) {
      // Slip down and in under the pad.
      const k = t / dive;
      mouth.set(THREE.MathUtils.lerp(this.ambushFrom.x, this.target.x, k), 0, THREE.MathUtils.lerp(this.ambushFrom.z, this.target.z, k));
      mouth.y = wl - this.height * 0.9;
      pitch = -0.2 * k;
    } else if (t < tr) {
      // Explode upward, nose to the sky.
      const k = (t - dive) / T.rise, e = 1 - Math.pow(1 - k, 3);
      mouth.set(this.target.x, THREE.MathUtils.lerp(wl - this.height * 0.9, wl + this.height * 0.3, e), this.target.z);
      pitch = THREE.MathUtils.lerp(-0.2, T.pitchUp, e);
      if (!this.breached && mouth.y > wl - 0.3) { this.breached = true; this.onBreach?.(this.target.x, this.target.z); }
      if (k > 0.35 && !this.gulpStarted) {
        this.gulpStarted = true;
        this.swim.fadeOut(0.1);
        this.gulp.reset().fadeIn(0.08).play();
      }
    } else if (t < th) {
      mouth.set(this.target.x, wl + this.height * 0.3, this.target.z);
      pitch = T.pitchUp;
      if (!this.swallowed) { this.swallowed = true; this.onSwallow?.(this.target.pad, this.target.x, this.target.z); }
    } else if (t < ts) {
      const k = (t - th) / T.sink, e = k * k;
      mouth.set(this.target.x, THREE.MathUtils.lerp(wl + this.height * 0.3, wl - this.height * 1.2, e), this.target.z);
      pitch = THREE.MathUtils.lerp(T.pitchUp, -0.3, e);
    } else {
      this.gulpStarted = false;
      this.gulp.fadeOut(0.3);
      this.swim.reset().fadeIn(0.3).play();
      this.pitch = 0;
      this.pos.y = Math.max(this.pos.y, this._deepY(this.pos.x, this.pos.z));
      this._go('lurk');
      return;
    }
    this.pitch = pitch;
    // Place the body so its mouth sits at `mouth`.
    const off = T.mouthLocal.clone().multiplyScalar(T.scale)
      .applyEuler(new THREE.Euler(-this.pitch, this.yaw, 0, 'YXZ'));
    this.pos.copy(mouth).sub(off);
  }

  _go(state) { this.state = state; this.t = 0; }

  _steer(tx, tz, speed, dt) {
    const want = Math.atan2(tx - this.pos.x, tz - this.pos.z);
    const d = Math.atan2(Math.sin(want - this.yaw), Math.cos(want - this.yaw));
    const tr = T.turnRate * dt * (speed / T.lurkSpeed) ** 0.5;
    this.yaw += THREE.MathUtils.clamp(d, -tr, tr);
    this.pos.x += Math.sin(this.yaw) * speed * dt;
    this.pos.z += Math.cos(this.yaw) * speed * dt;
    const R = this.pond.radiusToward(this.pos.x, this.pos.z), u = Math.hypot(this.pos.x, this.pos.z) / R;
    if (u > 0.85) { this.pos.x *= 0.85 / u; this.pos.z *= 0.85 / u; }
  }

  _depth(y, dt, rate) {
    this.pos.y += (y - this.pos.y) * (1 - Math.exp(-rate * dt));
    this.pos.y = Math.max(this.pos.y, this._bedY(this.pos.x, this.pos.z) + 0.05);
  }

  _apply() {
    this.root.position.copy(this.pos);
    this.root.rotation.set(-this.pitch, this.yaw, 0);
  }
}
