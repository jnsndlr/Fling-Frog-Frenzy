import * as THREE from 'three';

// ==============================================================================
// Bass — first enemy. A pond monster big enough to swallow a frog AND its lily pad whole.
//
//   lurk     — cruises deep near the frog, a faint shadow.
//   stalk    — the frog has sat on one pad too long: the bass sprints in deep, out of sight,
//              to a strike spot right under the pad.
//   warn     — 0.5 s: the water boils around the pad and a heartbeat speeds up.
//   ambush   — one continuous move, all keyed off a single timeline so nothing pops:
//              glide under the pad → rise, jaw opening → mouth breaks the surface wide open
//              → the pad wraps into a dumpling around the frog, inside the open mouth
//              → jaw snaps shut on the pouch → hold a beat → ease back down.
//   (A frog that falls in open water gets the same ambush at once, no lap.)
//
// Model: bass.glb (clips "Swim", "Gulp"; faces +Z, origin at belly; 1.04 × 1.7 × 2.68 m unscaled).
// Gulp clip jaw (measured): opens 0.38→0.50 s, wide until 0.75 s, shut by 0.88 s, rests to 1.375 s.
// ==============================================================================

export const BASS_TUNE = {
  scale: 4.0,           // ~10.7 m long: a whole pad (up to ~5.7 m) fits in the gape
  idleLimit: 5.0,       // seconds a frog may sit on one pad before it becomes a target
  lurkSpeed: 2.5,
  lurkOrbit: 16,        // lurking circle radius around the frog
  approachSpeed: 14,    // deep sprint to under the pad
  warn: 0.5,            // bubbles + heartbeat before the strike
  waterHuntRange: 25,   // m: only goes for a frog in open water if it's this close (no teleporting)
  minStrikeDepth: 0.95, // × body height of water needed under a target (no clipping the bed)
  bubbleLead: 0.3,      // bubbles/sound start this long before the bass reaches its strike spot
  shoreMargin: 1.5,     // m of water kept over the bass's back; it stays out of the shallow shelf
  turnRate: 2.6,        // rad/s
  pitchUp: 1.4,         // rad nose-up at the surface (near vertical: the gape opens to the sky)
  // Ambush timeline (s). `peak` = mouth reaches the surface, wide open.
  glide: 0.08,          // slip in under the pad (0.3 for a frog in open water)
  rise: 0.11,           // under the pad → peak
  wrap: 0.07,           // pad folds into a dumpling inside the open mouth (from peak - 0.1)
  close: 0.05,          // jaw snaps shut, pouch goes down the hatch
  linger: 0.1,          // head stays up, mouth shut
  jawBoost: 1.8,        // exaggerate the Gulp clip's jaw swing (1 = as authored)
  sink: 0.6,            // ease back under
};
const T = BASS_TUNE;

// Bone names per model. Marsh: bass.glb's own Swim/Gulp clips. Lava: Meshy "Hell Bone Fish"
// (lava-bass.glb; faces +Z, origin at belly, 1.01 × 1.7 × 2.85 m unscaled, rigged, NO clips),
// so lavaClips() builds a Swim and a Gulp with the same key times as the marsh Gulp.
const MARSH_RIG = {
  jaws: ['Bone_005', 'Bone_003'], lipLo: 'Bone_004', lipHi: 'Bone_002', // lower, upper jaw (tips)
  mouthLocal: new THREE.Vector3(0, 0.79, 1.8), // just past the lips (jaw tips ≈ z 1.2, y 0.68–0.89), unscaled
};
const LAVA_RIG = {
  jaws: ['Bone_020', 'Bone_018'], lipLo: 'Bone_019', lipHi: 'Bone_017',
  jawOpen: [0.42, -0.16],     // rad about model X at full gape (lower down, upper up), before jawBoost
  tail: ['Bone_016', 'Bone_015', 'Bone_014', 'Bone_013', 'Bone_012', 'Bone_011', 'Bone_010', 'Bone_009'],
  fins: ['Bone_005', 'Bone_007'],
  mouthLocal: new THREE.Vector3(0, 0.6, 1.4),
  glow: 0.7,           // base colour also lights itself (the lava scene is dark; embers and eyes read)
};
const MODEL_H = 1.7;    // unscaled model height
const MODEL_L = 2.68;   // unscaled model length
// Gulp clip key times.
const CLIP_OPEN = 0.5, CLIP_HOLD_END = 0.72, CLIP_SHUT = 0.9;

const smooth = k => { k = THREE.MathUtils.clamp(k, 0, 1); return k * k * (3 - 2 * k); };
const lerp = THREE.MathUtils.lerp;

export class Bass {
  constructor(gltf, pond, lavaGltf = null) {
    this.pond = pond;
    // Holder: carries position, rotation and scale. The marsh bass and (optionally) the lava
    // bone fish sit inside it; only one is shown, swapped while it lurks deep (see setLava).
    this.root = new THREE.Group();
    this.root.scale.setScalar(T.scale);
    this.root.rotation.order = 'YXZ';
    const marsh = this._skin(gltf.scene, gltf.animations, MARSH_RIG);
    this.skins = { marsh, lava: lavaGltf ? this._skin(lavaGltf.scene, null, LAVA_RIG) : null };
    pond.addSubmersible(this.root);
    this.wantLava = false;
    this._use(marsh);

    this.pos = new THREE.Vector3(25, this._deepY(25, 25), 25);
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
    this.onBreach = null;  // (x, z)              mouth breaks the surface
    this.onClose = null;   // (padIndex, x, z)    jaw shuts on the pouch (-1 = open water)
    this.onWarn = null;       // (padIndex, x, z, seconds) strike incoming: bubbles + heartbeat
    this.onWarnCancel = null; // frog got away during the warning
    this.onDone = null;    // (padIndex)          back under; safe to regrow the pad
  }

  get height() { return MODEL_H * T.scale; }
  _bedY(x, z) {
    const u = Math.hypot(x, z) / this.pond.radiusToward(x, z);
    return this.pond.floorAt(Math.min(1, u));
  }
  _deepY(x, z) { return Math.max(this._bedY(x, z) + 0.3, this.pond.waterLevel - this.height - 5); }

  /** frog: { pos, inWater, padIndex, idleT }, pads: LilyPads */
  update(dt, frog, pads) {
    this._pads = pads;
    if (this.state === 'lurk' && this.wantLava !== (this.skin === this.skins.lava))
      this._use(this.wantLava ? this.skins.lava : this.skins.marsh);
    this._unboostJaw();
    this.mixer.update(dt);
    if (this.state === 'ambush') this._boostJaw();
    this.t += dt;

    switch (this.state) {
      case 'lurk': {
        this.pitch = lerp(this.pitch, 0, 1 - Math.exp(-3 * dt));
        if (frog.inWater) { if (this._canHunt(frog.pos.x, frog.pos.z, true)) this._huntWater(frog); break; }
        if (frog.padIndex >= 0 && frog.idleT > T.idleLimit && this._canHunt(frog.pos.x, frog.pos.z, false)) {
          const p = pads.pads[frog.padIndex];
          this.target = { pad: frog.padIndex, x: p.x, z: p.z, r: p.r };
          this.warned = false;
          this._go('stalk');
          break;
        }
        this.orbitT += dt * T.lurkSpeed / T.lurkOrbit;
        this._steer(frog.pos.x + Math.cos(this.orbitT) * T.lurkOrbit,
          frog.pos.z + Math.sin(this.orbitT) * T.lurkOrbit, T.lurkSpeed, dt);
        this._depth(this._deepY(this.pos.x, this.pos.z), dt, 1.0);
        this.swim.timeScale = 0.8;
        break;
      }
      case 'stalk': {
        // Sneak in deep (out of sight) to a spot right under the pad, already lined up to strike.
        if (this._lostTarget(frog)) { if (this.warned) this.onWarnCancel?.(); break; }
        const a = this._prep();
        const dx = a.x - this.pos.x, dy = a.y - this.pos.y, dz = a.z - this.pos.z;
        const d = Math.hypot(dx, dy, dz), step = Math.min(d, T.approachSpeed * dt);
        if (d > 1e-3) { this.pos.x += dx / d * step; this.pos.y += dy / d * step; this.pos.z += dz / d * step; }
        if (Math.hypot(dx, dz) > 0.5) this.yaw += Math.atan2(Math.sin(Math.atan2(dx, dz) - this.yaw), Math.cos(Math.atan2(dx, dz) - this.yaw)) * (1 - Math.exp(-4 * dt));
        this.swim.timeScale = 1.6;
        // Start the boil a beat early, so it's already going as the bass settles in.
        if (!this.warned && d < 1.5 + T.approachSpeed * T.bubbleLead) {
          this.warned = true;
          this.onWarn?.(this.target.pad, this.target.x, this.target.z, T.warn + (d - 1.5) / T.approachSpeed);
        }
        if (d < 1.5) {
          // Open-water frog: no warning, just strike.
          if (this.target.pad < 0) this._startAmbush(-1, this.target.x, this.target.z, T.glide);
          else this._go('warn');
        }
        break;
      }
      case 'warn': {
        // 0.5 s of bubbles + heartbeat (driven by the game) while it coils under the pad.
        if (this._lostTarget(frog)) { this.onWarnCancel?.(); break; }
        const k = smooth(this.t / T.warn);
        const a = this._prep();
        this.pos.lerp(a, 1 - Math.exp(-8 * dt));
        this.pitch = lerp(this.pitch, a.pitch, k);
        this.yaw += Math.atan2(Math.sin(a.yaw - this.yaw), Math.cos(a.yaw - this.yaw)) * (1 - Math.exp(-10 * dt));
        this.swim.timeScale = 1 + 2 * k;
        if (this.t >= T.warn) this._startAmbush(this.target.pad, this.target.x, this.target.z, T.glide);
        break;
      }
      case 'ambush': this._ambush(pads); break;
    }
    this._apply();
  }

  /** Is (x, z) fair game? Deep enough to rise from, and (for open water) close enough to reach believably. */
  _canHunt(x, z, water) {
    if (this._bedY(x, z) > this.pond.waterLevel - this.height * T.minStrikeDepth) return false;
    if (Math.hypot(x, z) > this._maxR(x, z)) return false; // too close to shore to strike from inside

    return !water || Math.hypot(x - this.pos.x, z - this.pos.z) <= T.waterHuntRange;
  }
  _huntWater(frog) {
    this.target = { pad: -1, x: frog.pos.x, z: frog.pos.z, r: 0 };
    this.warned = true; // no bubbles/sound for an open-water strike
    this._go('stalk');
  }

  /** Strike-ready pose under the target pad: deep, nose tipped up, jaw facing the camera. */
  _prep() {
    const { x, z } = this.target, wl = this.pond.waterLevel;
    const yaw = this.viewer ? Math.atan2(this.viewer.position.x - x, this.viewer.position.z - z) : this.yaw;
    const pitch = T.pitchUp * 0.75, saved = this.yaw;
    this.yaw = yaw;
    const p = this._bodyFor(x, this._strikeY(), z, pitch, _prep);
    this.yaw = saved;
    p.yaw = yaw; p.pitch = pitch;
    return p;
  }
  _strikeY() { return this.pond.waterLevel - this.height * 0.55; }

  /** Frog hopped away mid-telegraph: give up and go back to lurking. */
  _lostTarget(frog) {
    if (this.target.pad < 0) {
      // Hunting a frog in open water: lost once it's out (respawned).
      if (frog.inWater) { this.target.x = frog.pos.x; this.target.z = frog.pos.z; return false; }
      this._go('lurk');
      return true;
    }
    if (frog.inWater) {
      // Pad target fell in: switch to hunting it in the water if it's close and deep enough.
      if (this._canHunt(frog.pos.x, frog.pos.z, true)) this._huntWater(frog); else this._go('lurk');
      return true;
    }
    if (frog.padIndex === this.target.pad) return false;
    this._go('lurk');
    return true;
  }

  _startAmbush(pad, x, z, glide) {
    this.target = { pad, x, z, r: 0 };
    const wl = this.pond.waterLevel;
    this.amb = {
      glide,
      fromPos: this.pos.clone(),
      fromPitch: this.pitch,
      startMouthY: this._strikeY(),
      startPitch: T.pitchUp * 0.75,
      peakY: wl + 1.6,               // jaws carry the pad up clear of the water
      fromYaw: this.yaw,
      // Face the open jaw toward the camera so the head never hides the pouch.
      toYaw: this.viewer ? Math.atan2(this.viewer.position.x - x, this.viewer.position.z - z) : this.yaw,
      breached: false, closed: false,
    };
    // Timeline marks (relative to ambush start).
    const a = this.amb;
    a.peak = glide + T.rise;
    a.wrapStart = a.peak - 0.07; // fold is already under way as the lips reach the pad
    a.closeStart = a.wrapStart + T.wrap;
    a.closeEnd = a.closeStart + T.close;
    a.sinkStart = a.closeEnd + T.linger;
    a.end = a.sinkStart + T.sink;
    // Jaw opens on the way up so it's wide before the surface.
    // Jaw is already gaping before the lips reach the pad.
    a.clipStart = Math.max(0, a.glide - 0.06);
    if (pad >= 0) {
      // Pad stays solid (the frog keeps standing on it) until the jaw shuts.
      this._pads?.markSwallowing(pad);
    }
    this._go('ambush');
  }

  /** Gulp clip time for ambush time t: open on the rise, hold wide through the wrap, snap shut. */
  _clipTime(t) {
    const a = this.amb;
    if (t < a.clipStart) return 0;
    if (t < a.wrapStart) return lerp(0, CLIP_OPEN, (t - a.clipStart) / (a.wrapStart - a.clipStart));
    if (t < a.closeStart) return lerp(CLIP_OPEN, CLIP_HOLD_END, (t - a.wrapStart) / (a.closeStart - a.wrapStart));
    if (t < a.closeEnd) return lerp(CLIP_HOLD_END, CLIP_SHUT, (t - a.closeStart) / T.close);
    return Math.min(this.gulpLen, lerp(CLIP_SHUT, this.gulpLen, (t - a.closeEnd) / (a.end - a.closeEnd)));
  }

  _bodyFor(mx, my, mz, pitch, out) {
    const off = this.mouthLocal.clone().multiplyScalar(T.scale).applyEuler(new THREE.Euler(-pitch, this.yaw, 0, 'YXZ'));
    return out.set(mx - off.x, my - off.y, mz - off.z);
  }

  _ambush(padsObj) {
    const a = this.amb, t = this.t, wl = this.pond.waterLevel;
    const { x, z, pad } = this.target;
    const P = pad >= 0 && padsObj ? padsObj.pads[pad] : null;

    // Blend from swim into the (hand-timed) gulp clip.
    if (t >= a.clipStart && !a.clipOn) {
      a.clipOn = true;
      this.gulp.reset().play();
      this.gulp.paused = true;
      this.gulp.fadeIn(0.05);
      this.swim.fadeOut(0.08);
    }
    if (a.clipOn) this.gulp.time = this._clipTime(t);

    if (t < a.glide) {
      // Glide body-first from wherever it was into the pre-rise pose — no snap.
      const k = smooth(t / a.glide);
      const end = this._bodyFor(x, a.startMouthY, z, a.startPitch, _v);
      this.pos.lerpVectors(a.fromPos, end, k);
      this.pitch = lerp(a.fromPitch, a.startPitch, k);
      this.yaw = a.fromYaw + Math.atan2(Math.sin(a.toYaw - a.fromYaw), Math.cos(a.toYaw - a.fromYaw)) * k;
      this.swim.timeScale = 1.8;
    } else {
      let my, pitch;
      if (t < a.peak) {
        const k = (t - a.glide) / T.rise, e = 1 - Math.pow(1 - k, 1.6);
        my = lerp(a.startMouthY, a.peakY, e);
        pitch = lerp(a.startPitch, T.pitchUp, e);
      } else if (t < a.sinkStart) {
        // Up at the surface: a little bob as the jaw shuts.
        const c = smooth((t - a.closeStart) / T.close);
        my = a.peakY + Math.sin(c * Math.PI) * 0.15;
        pitch = T.pitchUp;
      } else {
        const k = smooth((t - a.sinkStart) / T.sink);
        my = lerp(a.peakY, wl - this.height * 0.9, k);
        pitch = lerp(T.pitchUp, 0, k);
      }
      this.pitch = pitch;
      a.my = my;
      this._bodyFor(x, my, z, pitch, this.pos);
      if (!a.breached && my > wl - 0.4) { a.breached = true; this.onBreach?.(x, z); }
    }

    // Drive the pad: wrap inside the open mouth, then vanish down the throat as the jaw shuts.
    if (P) {
      // Fold is keyed to the mouth's height, not a timer: the pad is already a closed
      // dumpling by the time the jaws are 0.6 m under, so they never poke through it.
      P.fold = a.my === undefined ? 0 : smooth((a.my - (wl - 3.0)) / 2.4);
      const c = smooth((t - a.closeStart) / (T.close * 1.2));
      P.shrink = 1 - c;
      // Rides up on the lips, then drops down the throat.
      P.lift = Math.max(0, (a.my ?? -1e9) - wl) - c * 1.4;
    }
    // Snap the real gape (midpoint between the lip bones) onto the dumpling, so the pouch
    // always sits right between the jaws whatever the clip / pitch / scale does.
    {
      let gy;
      if (P) {
        const pouchR = (P.r / 2.85) * P.fold * P.shrink;   // closed-pouch radius (matches padFold)
        // Track the carried height (not the down-the-throat drop, or the head would dive with it).
        // Below the surface the gape just follows the rise (no early tug up to the pad);
        // above it, the gape grips the pouch's lower half.
        const my = a.my ?? a.startMouthY;
        gy = my < wl ? my : wl + 0.03 + (my - wl) + pouchR * 0.45;
      } else gy = a.my ?? a.startMouthY;
      const w = t < a.glide ? smooth(t / a.glide) : 1;    // ease the correction in during the glide
      this._apply();
      this.root.updateMatrixWorld(true);
      const lo = this.lipLo.getWorldPosition(_v), hi = this.lipHi.getWorldPosition(_v2);
      const mid = lo.add(hi).multiplyScalar(0.5);
      this.pos.x += (x - mid.x) * w;
      this.pos.y += (gy - mid.y) * w;
      this.pos.z += (z - mid.z) * w;
    }
    if (!a.closed && t >= a.closeStart + T.close * 0.4) { a.closed = true; this.onClose?.(pad, x, z); }

    if (t >= a.end) {
      this.gulp.fadeOut(0.4);
      this.swim.reset().fadeIn(0.4).play();
      this.onDone?.(pad);
      this._go('lurk');
    }
  }

  /**
   * Put back the clip's own jaw pose before the mixer runs. The mixer only rewrites a bone
   * when the clip value changes, so during a held pose it would leave last frame's boosted
   * jaw in place and _boostJaw would boost it again every frame (the gape compounds and the
   * mesh tears apart).
   */
  _unboostJaw() {
    for (const j of this.jaws) if (j.src) { j.b.quaternion.copy(j.src); j.src = null; }
  }

  /** Scale each jaw bone's swing away from its rest pose by jawBoost (wider gape). */
  _boostJaw() {
    for (const j of this.jaws) {
      (j.src ??= new THREE.Quaternion()).copy(j.b.quaternion);
      _q.copy(j.rest).invert().multiply(j.b.quaternion);       // delta from rest
      if (_q.w < 0) { _q.x *= -1; _q.y *= -1; _q.z *= -1; _q.w *= -1; }
      const ang = 2 * Math.acos(Math.min(1, _q.w));
      if (ang < 1e-4) continue;
      const sn = Math.sin(ang / 2);
      _ax.set(_q.x / sn, _q.y / sn, _q.z / sn);
      _q.setFromAxisAngle(_ax, ang * T.jawBoost);
      j.b.quaternion.copy(j.rest).multiply(_q);
    }
  }

  /** One model inside the holder: its mixer, Swim/Gulp actions and jaw/lip bones. */
  _skin(model, clips, rig) {
    model.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    if (rig.glow) glowFromMap(model, rig.glow);
    model.visible = false;
    this.root.add(model);
    const bone = n => model.getObjectByName(n);
    clips ??= lavaClips(model, rig);
    const mixer = new THREE.AnimationMixer(model);
    const clip = name => clips.find(a => a.name === name);
    const swim = mixer.clipAction(clip('Swim')).play();
    const gulp = mixer.clipAction(clip('Gulp'));
    gulp.setLoop(THREE.LoopOnce, 1);
    gulp.clampWhenFinished = true;
    return {
      model, mixer, swim, gulp, gulpLen: clip('Gulp').duration, mouthLocal: rig.mouthLocal,
      jaws: rig.jaws.map(n => ({ b: bone(n), rest: bone(n).quaternion.clone() })),
      lipLo: bone(rig.lipLo), lipHi: bone(rig.lipHi),
    };
  }

  _use(skin) {
    if (this.skin) this.skin.model.visible = false;
    this.skin = skin;
    skin.model.visible = true;
    ({ mixer: this.mixer, swim: this.swim, gulp: this.gulp, gulpLen: this.gulpLen, jaws: this.jaws,
      lipLo: this.lipLo, lipHi: this.lipHi, mouthLocal: this.mouthLocal } = skin);
  }

  /** Marsh bass or lava bone fish. Takes effect the next time it is lurking deep (no pop on screen). */
  setLava(on) { this.wantLava = on && !!this.skins.lava; }

  _go(state) { this.state = state; this.t = 0; }

  _steer(tx, tz, speed, dt) {
    const want = Math.atan2(tx - this.pos.x, tz - this.pos.z);
    const d = Math.atan2(Math.sin(want - this.yaw), Math.cos(want - this.yaw));
    const tr = T.turnRate * dt * (speed / T.lurkSpeed) ** 0.5;
    this.yaw += THREE.MathUtils.clamp(d, -tr, tr);
    this.pos.x += Math.sin(this.yaw) * speed * dt;
    this.pos.z += Math.cos(this.yaw) * speed * dt;
    this._clampToPond();
  }

  /** Max centre distance from the pond middle (toward x,z) so nose and tail stay well inside the shore. */
  _maxR(x, z) {
    if (this._uDeep === undefined) {
      // Outermost normalized radius whose bed still lets the whole body sit fully underwater.
      const need = this.pond.waterLevel - this.height - T.shoreMargin;
      let lo = 0, hi = 1;
      for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (this.pond.floorAt(m) <= need) lo = m; else hi = m; }
      this._uDeep = lo;
    }
    return Math.max(0, this.pond.radiusToward(x, z) * this._uDeep - 0.5 * MODEL_L * T.scale);
  }
  _clampToPond() {
    const d = Math.hypot(this.pos.x, this.pos.z), m = this._maxR(this.pos.x, this.pos.z);
    if (d > m) { this.pos.x *= m / d; this.pos.z *= m / d; }
  }

  _depth(y, dt, rate) {
    this.pos.y += (y - this.pos.y) * (1 - Math.exp(-rate * dt));
    this.pos.y = Math.max(this.pos.y, this._bedY(this.pos.x, this.pos.z) + 0.05);
  }

  _apply() {
    this._clampToPond();
    this.root.position.copy(this.pos);
    this.root.rotation.set(-this.pitch, this.yaw, 0);
  }
}

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _ax = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _prep = new THREE.Vector3();

/** Procedural Swim (tail wave + fin paddle, 1 s loop) and Gulp (jaw, marsh key times) clips. */
const SHUT = 0.55;   // lava jaw closing past its (open) rest pose, × jawOpen
function lavaClips(model, rig) {
  model.updateMatrixWorld(true);
  const rootInv = model.getWorldQuaternion(new THREE.Quaternion()).invert();
  const prep = n => {
    const b = model.getObjectByName(n);
    const w = b.getWorldQuaternion(new THREE.Quaternion()).premultiply(rootInv);
    return { b, rest: b.quaternion.clone(), w, wInv: w.clone().invert() };
  };
  // Model-space rotation (axis, angle) applied to a bone: local = rest · (W⁻¹ · D · W).
  const pose = (j, axis, a, out) => out.copy(j.rest).multiply(_q.copy(j.wInv)
    .multiply(new THREE.Quaternion().setFromAxisAngle(axis, a)).multiply(j.w));
  const track = (j, times, angleAt, axis) => {
    const vals = [];
    for (const t of times) vals.push(...pose(j, axis, angleAt(t), new THREE.Quaternion()).toArray());
    return new THREE.QuaternionKeyframeTrack(j.b.name + '.quaternion', times, vals);
  };
  const Y = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);
  const N = 24, swimT = Array.from({ length: N + 1 }, (_, i) => i / N);
  const swim = [
    ...rig.tail.map((n, i) => track(prep(n), swimT,
      t => Math.sin(t * Math.PI * 2 - i * 0.55) * (0.05 + 0.035 * i), Y)),
    ...rig.fins.map((n, i) => track(prep(n), swimT, t => Math.sin(t * Math.PI * 2 + i * Math.PI) * 0.35, Z)),
  ];
  // Gulp: rest → wide 0.38–0.50 s, hold to 0.75 s, snap shut by 0.88 s, ease back to rest by
  // 1.375 s. The model's rest pose already gapes, so "shut" is past rest (negative gape).
  const gulpT = [0, 0.38, 0.44, 0.5, 0.75, 0.82, 0.88, 1.15, 1.375];
  const gape = [0, 0, 0.7, 1, 1, 0.2, -SHUT, -SHUT, 0];
  const gulp = rig.jaws.map((n, k) => track(prep(n), gulpT, t => gape[gulpT.indexOf(t)] * rig.jawOpen[k], X));
  return [new THREE.AnimationClip('Swim', 1, swim), new THREE.AnimationClip('Gulp', 1.375, gulp)];
}

/** Self-light a model by its own base-colour texture (bright embers glow, dark bone stays dark). */
function glowFromMap(model, k) {
  model.traverse(o => {
    if (!o.isMesh || !o.material.map) return;
    o.material.emissiveMap = o.material.map;
    o.material.emissive.set(0xffffff);
    o.material.emissiveIntensity = k;
  });
}
