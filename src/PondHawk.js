import * as THREE from 'three';
import { clone as skClone } from 'three/addons/utils/SkeletonUtils.js';
import { HawkPath, PATH_TUNE } from './HawkPath.js';

// ==============================================================================
// Hawk — second enemy. The bass comes up from below; the hawk drops in from above.
//
//   soar   — wide gliding circles over the pond, the odd lazy wingbeat.
//   mark   — picks the pad the frog is sitting on. Its shadow appears on the pad, grows
//            and darkens while the hawk drops lower and lines up, wings set (the telegraph).
//   swoop  — one smooth U-shaped strafing pass: down from where it is, talons skim the pad
//            at the bottom, straight on and up the far side. A frog still there gets
//            plucked off in passing.
//   climb  — coasts away on the swoop's momentum (with the frog, off-screen → respawn).
//
// Model: hawk.glb (Meshy "Sky Sovereign"; faces +Z, origin at feet; 1.9 m wingspan, 1.7 m tall
// unscaled; rigged but NO clips, so the wingbeat is posed procedurally on the wing bones).
// Wing chains (root → tip): left 047-046-045-044-043 (−X), right 052-051-050-049-048 (+X).
// Talons ≈ (±0.13, 0.2, 0.5) unscaled.
// ==============================================================================

export const HAWK_TUNE = {
  soarHeight: 55,       // m above the water: above the camera's view, only its shadow shows
  soarRadius: 18,
  soarSpeed: 9,
  cooldown: [9, 16],    // s between attacks (random in range)
  firstDelay: 14,       // grace period at the start
  warn: 1.6,            // s the shadow sits on the pad before the dive
  approachDist: 60,     // m out from the pad where the straight-line swoop starts
  approachHeight: 16,   // m up at that point (≈15° glide slope)
  swoopSpeed: 78,       // m/s horizontal through the swoop
  screechLead: 0.22,    // s before the incoming bird reaches the camera frame
  blurSamples: 10,      // motion blur: copies smeared along the motion within one "shutter"
  shutter: 1 / 30,      // s of travel the smear covers
  blurOpacity: 0.16,    // per sample
  grabR: 1.2,           // m beyond the pad radius that still counts as "there"
  grabH: 3.0,           // m above the pad that still counts (a low hop doesn't save you)
  climb: 2.2,           // s coasting away after the pass
};
const T = HAWK_TUNE;

// Per model. Marsh: hawk.glb as described above. Lava: Meshy "HellHawk" (lava-hawk.glb; faces +Z,
// origin at feet, wings spread, 3.8 m span × 1.7 m unscaled, rigged, NO clips).
// wing = [left shoulder, left outer, right shoulder, right outer]; talon = unscaled.
const SIL_E = 1.15;   // marsh silhouette half-extent (model units); the decal geometry is built for it
const MARSH_RIG = {
  scale: 2.6, wing: ['Bone_046', 'Bone_044', 'Bone_051', 'Bone_049'], legs: ['Bone_008', 'Bone_012'],
  talon: new THREE.Vector3(0, 0.2, 0.5), silE: SIL_E,
};
const LAVA_RIG = {
  scale: 1.45, wing: ['Bone_022', 'Bone_020', 'Bone_027', 'Bone_025'], legs: ['Bone_009', 'Bone_013'],
  talon: new THREE.Vector3(0, 0.1, 0), silE: 2.05, glow: 0.7,
};

const smooth = k => { k = THREE.MathUtils.clamp(k, 0, 1); return k * k * (3 - 2 * k); };
const lerp = THREE.MathUtils.lerp;
const AXIS_Z = new THREE.Vector3(0, 0, 1);
const AXIS_X = new THREE.Vector3(1, 0, 0);

export class Hawk {
  constructor(gltf, pond, lavaGltf = null) {
    this.pond = pond;
    // Holder: carries position, rotation and the model's scale. The marsh hawk and (optionally)
    // the lava hell hawk sit inside it; only one shows, swapped while soaring out of view.
    this.root = new THREE.Group();
    this.root.rotation.order = 'YXZ';

    // Sky shadow: each frame the hawk's silhouette is rendered top-down (white on black)
    // into a small texture, which masks a flat black decal on the water. One layer, so no
    // overlapping-feather streaks, and it keeps the wingbeat. (The shadow map can't reach
    // soaring height, so the hawk casts no regular shadow.)
    this.silScene = new THREE.Scene();
    this.silScene.background = new THREE.Color(0x000000);
    this.silMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const E = SIL_E;                                 // half-extent, model units (marsh)
    this.silCam = new THREE.OrthographicCamera(-E, E, E, -E, 0.1, 20);
    this.silCam.position.set(0, 10, 0);
    this.silCam.up.set(0, 0, -1);
    this.silCam.lookAt(0, 0, 0);
    this.silRT = new THREE.WebGLRenderTarget(256, 256);
    this.skyShadowMat = new THREE.MeshBasicMaterial({
      color: 0x000000, alphaMap: this.silRT.texture, transparent: true, depthWrite: false,
    });
    this.skyShadow = new THREE.Mesh(new THREE.PlaneGeometry(2 * E, 2 * E).rotateX(-Math.PI / 2), this.skyShadowMat);
    this.skyShadow.renderOrder = 10;                 // after the water

    const marsh = this._skin(gltf.scene, MARSH_RIG);
    this.skins = { marsh, lava: lavaGltf ? this._skin(lavaGltf.scene, LAVA_RIG) : null };
    this.ghosts = [marsh, this.skins.lava].flatMap(k => k ? k.ghosts : []);   // all, for scene.add
    this.wantLava = false;
    this._use(marsh);
    this.legTuck = 1;
    this.pos = new THREE.Vector3(T.soarRadius, pond.waterLevel + T.soarHeight, 0);
    this.yaw = 0; this.pitch = 0; this.roll = 0;
    this.orbit = 0;
    this.flapT = 0; this.flapAmp = 0.2; this.flapRate = 3; this.tuck = 0;
    this.state = 'soar';
    this.t = 0;
    this.cool = T.firstDelay;
    this.target = null;
    this.carrying = false;
    this.prevPos = new THREE.Vector3(); this.prevQuat = new THREE.Quaternion();
    this.blur = 0;

    // Shadow telegraph on the marked pad.
    const g = new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2);
    this.shadow = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
      color: 0x000000, transparent: true, opacity: 0, depthWrite: false,
    }));
    this.shadow.renderOrder = 5;
    this.shadow.visible = false;

    // Strafe band projected on the water along the swoop line (ported from Fling-Frog).
    this.path = new HawkPath();

    // Hooks set by the game.
    this.onScreech = null;
    this.onWarn = null;     // (padIndex, seconds) shadow is down: dive incoming
    this.onCancel = null;   // attack called off (frog eaten by the bass etc.)
    this.onStrike = null;   // (x, z) talons hit the pad
    this.onGrab = null;     // ()     frog snatched
    this.onDone = null;     // (caught) gone off-screen / back to soaring
  }

  /** World position of the talons (where a carried frog hangs). */
  talons(out) {
    this.root.updateMatrixWorld(true);
    return out.copy(this.skin.talon).applyMatrix4(this.root.matrixWorld);
  }

  /** frog: { pos, padIndex, grounded, available }, pads: LilyPads, busy: another enemy is mid-attack */
  update(dt, frog, pads, busy, timeScale = 1) {
    this.t += dt;
    const wl = this.pond.waterLevel;
    if (this.state === 'soar' && this.wantLava !== (this.skin === this.skins.lava))
      this._use(this.wantLava ? this.skins.lava : this.skins.marsh);

    switch (this.state) {
      case 'soar': {
        this._circle(0, 0, T.soarRadius, wl + T.soarHeight, T.soarSpeed, dt);
        // Mostly a glide: an occasional lazy wingbeat every few seconds.
        // A few slow beats, then a long glide on set wings, repeat.
        this._wings((this.t % 9) < 3 ? 0.45 : 0, 1.1, 0, dt);
        this._legs(1, dt);
        this.cool -= dt;
        if (this.cool <= 0 && !busy && frog.available && frog.grounded && frog.padIndex >= 0) {
          const p = pads.pads[frog.padIndex];
          this.target = { pad: frog.padIndex, x: p.x, z: p.z, r: p.r };
          this.screeched = false;
          this.shadow.visible = true;
          this._go('mark');
          this.onWarn?.(this.target.pad, T.warn);
        }
        break;
      }
      case 'mark': {
        // Telegraph: shadow on the pad grows dark while the hawk lines up, wings set.
        const { x, z, r, pad } = this.target;
        if (!frog.available || busy) { this._abort(); break; }
        const k = this.t / T.warn;
        // Out of sight, it sweeps round to a start point far out and low, lined up on the pad.
        if (!this.entry) {
          const a = Math.atan2(this.pos.x - x, this.pos.z - z);   // come in from its own side
          this.entryDir = new THREE.Vector3(-Math.sin(a), 0, -Math.cos(a));
          this.entry = new THREE.Vector3(x - this.entryDir.x * T.approachDist,
            pads.surfaceY(pad) + T.approachHeight, z - this.entryDir.z * T.approachDist);
          this.markFrom = this.pos.clone();
          this.pathW = r + T.grabR;
          this.path.place(x, z, this.entryDir.x, this.entryDir.z, this.pathW, this.pond.waterLevel + 0.2);
        }
        this.path.update(dt, { lining: true, k, time: this.t });
        const e = smooth(k);
        _v.lerpVectors(this.markFrom, this.entry, e);
        _v.y = lerp(this.markFrom.y, this.entry.y, smooth(k * 1.3));
        const mv = _v2.subVectors(_v, this.pos);
        this.pos.copy(_v);
        if (mv.lengthSq() > 1e-6 && k < 0.8) this.yaw = this._turn(this.yaw, Math.atan2(mv.x, mv.z), dt, 5);
        else this.yaw = this._turn(this.yaw, Math.atan2(this.entryDir.x, this.entryDir.z), dt, 6);
        this.pitch = lerp(this.pitch, 0, 1 - Math.exp(-4 * dt));
        this.roll = lerp(this.roll, 0, 1 - Math.exp(-4 * dt));
        this._wings(0, 1, 0.15 * k, dt, 0.12);
        this._legs(1, dt);
        const sy = pads.surfaceY(pad) + 0.05;
        this.shadow.position.set(x, sy, z);
        this.shadow.scale.setScalar(lerp(r * 2.2, r * 0.9, smooth(k)));
        this.shadow.material.opacity = 0.15 + 0.45 * smooth(k) + 0.08 * Math.sin(this.t * 20) * k;
        if (k >= 1) this._startSwoop(pads);
        break;
      }
      case 'swoop': {
        // One long, shallow, straight-line pass: glide down from far out, a tight rounded
        // bottom where the talons skim the pad, straight back up the far side.
        const S = this.swoop, { x, z, r } = this.target;
        const prevS = S.s;
        S.s = Math.min(1, this.t / S.dur);
        const u = 2 * S.s - 1;                               // -1 .. 0 (pad) .. 1
        // V with a rounded tip: f = (√(u²+ε²) − ε) / (√(1+ε²) − ε), straight lines either side.
        const EPS = 0.06, nrm = Math.sqrt(1 + EPS * EPS) - EPS;
        const f = (Math.sqrt(u * u + EPS * EPS) - EPS) / nrm, df = u / Math.sqrt(u * u + EPS * EPS) / nrm;
        _v.set(x + S.dir.x * S.L * u, S.ty + S.H * f, z + S.dir.z * S.L * u);
        this.path.update(dt, { lining: false, along: PATH_TUNE.runUp * this.pathW + S.L * u, time: this.t });
        this._feetAt(_v);
        // Body follows the path tangent: nose down coming in, nose up going out.
        this.yaw = this._turn(this.yaw, Math.atan2(S.dir.x, S.dir.z), dt, 8);
        this.pitch = Math.atan2(S.H * df, S.L) * 0.9;
        this.roll = lerp(this.roll, 0, 1 - Math.exp(-6 * dt));
        // Wings half-swept on the way down, opened (talons forward) through the grab,
        // then a couple of strong beats on the way out.
        // No flapping: it rides its dive speed. Swept back in, opened through the grab.
        if (u < -0.12) this._wings(0, 1, 0.7, dt, 0.0);
        else if (u < 0.2) this._wings(0, 1, 0.1, dt, 0.3);
        else this._wings(0, 1, 0, dt, 0.08);                 // flatten out, no curl
        // Talons thrown forward only for the grab, tucked again right after.
        this._legs(u > -0.35 && u < 0.15 ? -0.3 : (this.carrying ? 0.2 : 1), dt, 25);
        if (this.shadow.visible) this.shadow.material.opacity = 0.6 * (1 - smooth((S.s - 0.4) / 0.1));
        if (prevS < 0.5 && S.s >= 0.5) {
          this.shadow.visible = false;
          this.onStrike?.(x, z);
        }
        // Anywhere in the red band counts: the frog is taken the moment the talons sweep
        // past its spot along the line, if it's inside the band's width and low enough.
        if (!this.carrying && frog.available) {
          const fx = frog.pos.x - x, fz = frog.pos.z - z;
          const along = fx * S.dir.x + fz * S.dir.z;            // m past the pad, along the dive
          const side = Math.abs(fx * S.dir.z - fz * S.dir.x);    // m off the centre line
          const w = this.pathW;
          const prevAlong = S.L * (2 * prevS - 1), curAlong = S.L * u;
          if (along > prevAlong && along <= curAlong && side < w
              && along > -PATH_TUNE.runUp * w && along < PATH_TUNE.overshoot * w
              && frog.pos.y < S.ty + T.grabH) {
            this.carrying = true;
            this.onGrab?.();
          }
        }
        if (S.s >= 1) {
          // Exit velocity = path tangent at u=1, carried on into the climb.
          this.vel = new THREE.Vector3(S.dir.x * 2 * S.L, 2 * S.H / nrm, S.dir.z * 2 * S.L).divideScalar(S.dur);
          this._go('climb');
        }
        break;
      }
      case 'climb': {
        // Coast out on the swoop's momentum, levelling off.
        const k = this.t / T.climb;
        this.path.hide();
        this.vel.y = lerp(this.vel.y, this.carrying ? 6 : 1, 1 - Math.exp(-1.5 * dt));
        this.pos.addScaledVector(this.vel, dt);
        this.pitch = lerp(this.pitch, Math.atan2(this.vel.y, Math.hypot(this.vel.x, this.vel.z)) * 0.8, 1 - Math.exp(-4 * dt));
        this.vel.multiplyScalar(Math.exp(-1.2 * dt));      // bleed off the dive speed
        this._wings(k > 0.6 ? 0.4 : 0, 1.1, 0, dt);           // flat glide, then slow beats
        this._legs(this.carrying ? 0.2 : 1, dt);
        if (k >= 1) {
          this.onDone?.(this.carrying);
          this.carrying = false;
          this.orbit = Math.atan2(this.pos.z, this.pos.x);
          this.cool = lerp(T.cooldown[0], T.cooldown[1], Math.random());
          this._go('soar');
        }
        break;
      }
    }
    if (!this.screeched && (this.state === 'mark' || this.state === 'swoop')) {
      this._checkScreech(pads, timeScale);
    }
    this._apply();
    this._ghosts(dt);
    this._skyShadow();
  }

  _checkScreech(pads, timeScale) {
    if (!this.viewer) return;
    const diveTime = this.state === 'mark' ? this.t - T.warn : this.t;
    const ahead = diveTime + T.screechLead * timeScale;
    if (ahead < 0 || diveTime > T.approachDist / T.swoopSpeed) return;

    // Look ahead along the shallow inbound glide, allowing for the bird's wingspan.
    const remaining = Math.max(0, T.approachDist - ahead * T.swoopSpeed);
    const { x, z, pad } = this.target;
    _birdBounds.center.set(x - this.entryDir.x * remaining,
      pads.surfaceY(pad) + T.approachHeight * remaining / T.approachDist + this.skin.scale,
      z - this.entryDir.z * remaining);
    _view.setFromProjectionMatrix(_viewProjection.multiplyMatrices(this.viewer.projectionMatrix, this.viewer.matrixWorldInverse));
    if (_view.intersectsSphere(_birdBounds)) {
      this.screeched = true;
      this.onScreech?.();
    }
  }

  _skyShadow() {
    const sh = this.skyShadow, wl = this.pond.waterLevel, h = this.pos.y - wl;
    sh.visible = this.root.visible;
    // Project along the sun's direction so it lands where a real shadow would.
    let ox = 0, oz = 0;
    if (this.light) {
      const d = _v3.subVectors(this.light.position, this.light.target.position).normalize();
      if (d.y > 0.05) { ox = -d.x / d.y * h; oz = -d.z / d.y * h; }
    }
    sh.position.set(this.pos.x + ox, wl + 0.22, this.pos.z + oz);   // just above pad tops
    sh.rotation.set(0, this.yaw, 0);
    sh.scale.setScalar(this.skin.scale * this.skin.silE / SIL_E);
    // Pose the silhouette bird: same bones, pitch and roll (yaw is on the decal).
    this.silBird.rotation.set(-this.pitch, 0, this.roll);
    this.silBones.forEach((b, j) => b.quaternion.copy(this.myBones[j].quaternion));
    this.skyShadowMat.opacity = lerp(0.45, 0.28, smooth(h / 50));   // fainter the higher it flies
  }

  /** Call once per frame before the main render. */
  renderShadow(renderer) {
    if (!this.skyShadow.visible) return;
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.silRT);
    renderer.render(this.silScene, this.silCam);
    renderer.setRenderTarget(prev);
  }



  _startSwoop(pads) {
    const { x, z, pad } = this.target;
    const ty = pads.surfaceY(pad) + 0.1;
    // Starts at the lined-up entry point reached during the mark.
    const dx = x - this.pos.x, dz = z - this.pos.z, d = Math.hypot(dx, dz) || 1;
    const L = Math.max(10, d);
    this.swoop = {
      dir: new THREE.Vector3(dx / d, 0, dz / d), L, ty,
      H: Math.max(3, this.pos.y - ty - this.skin.talon.y * this.skin.scale), dur: 2 * L / T.swoopSpeed, s: 0,
    };
    this.entry = null;
    this._go('swoop');
  }

  _turn(a, want, dt, rate) {
    return a + Math.atan2(Math.sin(want - a), Math.cos(want - a)) * (1 - Math.exp(-rate * dt));
  }

  _abort() {
    this.entry = null;
    this.shadow.visible = false;
    this.path.hide();
    this.onCancel?.();
    this.cool = lerp(T.cooldown[0], T.cooldown[1], Math.random()) * 0.5;
    this._go('soar');
  }

  /** One model: its wing/leg rig, motion-blur ghosts and top-down silhouette copy. */
  _skin(model, rig) {
    // No shadow-map shadow: the flat sky shadow is its only shadow (no doubling up).
    model.traverse(o => { if (o.isMesh) { o.castShadow = false; o.frustumCulled = false; } });
    if (rig.glow) glowFromMap(model, rig.glow);
    model.visible = false;
    this.root.add(model);
    // Wing rig: store each bone's rest local rotation and its model-space rest rotation, so a
    // model-space delta (e.g. "rotate about the body's forward axis") can be applied per bone.
    model.updateMatrixWorld(true);
    const rootInv = model.getWorldQuaternion(new THREE.Quaternion()).invert();
    const bone = (name, side, weight, lag) => {
      const b = model.getObjectByName(name);
      const w = b.getWorldQuaternion(new THREE.Quaternion()).premultiply(rootInv);
      return { b, side, weight, lag, rest: b.quaternion.clone(), w, wInv: w.clone().invert() };
    };
    const [l1, l2, r1, r2] = rig.wing;
    // Shoulder carries the stroke; outer joints follow with a lag (wingtip whip).
    const wing = [bone(l1, -1, 1.0, 0), bone(l2, -1, 0.45, 0.6), bone(r1, +1, 1.0, 0), bone(r2, +1, 0.45, 0.6)];
    // Legs: thighs swing back to tuck the talons up under the tail in flight.
    const legs = rig.legs.map(n => bone(n, 0, 1, 0));
    const bonesOf = o => { const a = []; o.traverse(c => { if (c.isBone) a.push(c); }); return a; };

    // Motion blur: a dense smear of faint copies spread along the last shutter-time of
    // travel (same pose), so it reads as a blur rather than separate ghosts.
    const ghosts = [];
    for (let i = 0; i < T.blurSamples; i++) {
      const g = new THREE.Group(), m = skClone(model);
      m.visible = true;
      m.traverse(o => {
        if (!o.isMesh) return;
        o.material = o.material.clone();
        o.material.transparent = true;
        o.material.depthWrite = false;
      });
      g.add(m);
      g.visible = false;
      g.bones = bonesOf(m);
      ghosts.push(g);
    }
    const silBird = skClone(model);
    silBird.traverse(o => { if (o.isMesh) o.material = this.silMat; });
    silBird.rotation.order = 'YXZ';
    this.silScene.add(silBird);
    return {
      model, scale: rig.scale, talon: rig.talon, silE: rig.silE, wing, legs, ghosts, silBird,
      myBones: bonesOf(model), silBones: bonesOf(silBird),
    };
  }

  _use(k) {
    const old = this.skin;
    if (old) {
      old.model.visible = old.silBird.visible = false;
      for (const g of old.ghosts) g.visible = false;
    }
    this.skin = k;
    k.model.visible = k.silBird.visible = true;
    this.root.scale.setScalar(k.scale);
    ({ wing: this.wing, legs: this.legs, myBones: this.myBones, silBird: this.silBird, silBones: this.silBones } = k);
    const E = k.silE, c = this.silCam;
    c.left = c.bottom = -E; c.right = c.top = E; c.updateProjectionMatrix();
    _birdBounds.radius = 0.95 * k.scale * k.silE / SIL_E;
  }

  /** Marsh hawk or lava hell hawk. Takes effect while it soars out of view (no pop on screen). */
  setLava(on) { this.wantLava = on && !!this.skins.lava; }

  _go(s) { this.state = s; this.t = 0; }

  /** Glide round a circle, banking into the turn; eases toward the ring from anywhere. */
  _circle(cx, cz, rad, y, speed, dt) {
    this.orbit += speed / rad * dt;
    const tx = cx + Math.cos(this.orbit) * rad, tz = cz + Math.sin(this.orbit) * rad;
    const want = Math.atan2(tx - this.pos.x, tz - this.pos.z);
    const dy = Math.atan2(Math.sin(want - this.yaw), Math.cos(want - this.yaw));
    this.yaw += dy * (1 - Math.exp(-3 * dt));
    const d = Math.hypot(tx - this.pos.x, tz - this.pos.z);
    const sp = Math.min(speed * 1.6, Math.max(speed * 0.6, d * 1.5));
    this.pos.x += Math.sin(this.yaw) * sp * dt;
    this.pos.z += Math.cos(this.yaw) * sp * dt;
    this.pos.y += (y - this.pos.y) * (1 - Math.exp(-1.5 * dt));
    this.roll = lerp(this.roll, THREE.MathUtils.clamp(dy * 2, -0.7, 0.7) - 0.35, 1 - Math.exp(-3 * dt));
    this.pitch = lerp(this.pitch, 0, 1 - Math.exp(-3 * dt));
  }

  /** Place the body so the talons sit at p. */
  _feetAt(p) {
    this._apply();
    this.root.updateMatrixWorld(true);
    const off = _v3.copy(this.skin.talon).multiplyScalar(this.skin.scale)
      .applyEuler(_e.set(-this.pitch, this.yaw, this.roll, 'YXZ'));
    this.pos.copy(p).sub(off);
  }

  /** amp: stroke size (rad), rate: beats/s, tuck: 0..1 wings swept back for the dive. */
  /** 1 = talons tucked back under the tail, 0 = hanging, <0 = thrown forward. */
  _legs(goal, dt, rate = 6) {
    this.legTuck = lerp(this.legTuck, goal, 1 - Math.exp(-rate * dt));
    _q.setFromAxisAngle(AXIS_X, this.legTuck * 1.3);
    for (const j of this.legs) j.b.quaternion.copy(j.rest).multiply(_q3.copy(j.wInv).multiply(_q).multiply(j.w));
  }

  _wings(amp, rate, tuck, dt, hold = null) {
    const ease = 1 - Math.exp(-6 * dt);
    this.flapAmp = lerp(this.flapAmp, amp, ease);
    this.flapRate = lerp(this.flapRate, rate, ease);
    this.tuck = lerp(this.tuck, tuck, 1 - Math.exp(-10 * dt));
    this.flapT += this.flapRate * dt * Math.PI * 2;
    for (const j of this.wing) {
      // Up/down stroke about the body's forward axis; outer joints lag behind (whip).
      let a = hold ?? (Math.sin(this.flapT - j.lag * 1.4) * this.flapAmp + 0.1);
      a *= j.weight;
      _q.setFromAxisAngle(AXIS_Z, a * j.side);
      // Tuck: fold the wing up and back over the body.
      _q2.setFromAxisAngle(AXIS_X, -this.tuck * 0.9 * j.weight);
      _q.multiply(_q2);
      if (j.weight === 1) _q.multiply(_q2.setFromAxisAngle(AXIS_Z, this.tuck * 0.9 * j.side));
      // Model-space delta → bone-local: rest · (W⁻¹ · D · W)
      j.b.quaternion.copy(j.rest).multiply(_q3.copy(j.wInv).multiply(_q).multiply(j.w));
    }
  }

  _apply() {
    this.root.position.copy(this.pos);
    this.root.rotation.set(-this.pitch, this.yaw, this.roll);
  }

  /** Motion blur: samples between now and where it was `shutter` seconds ago. */
  _ghosts(dt) {
    const fast = this.state === 'swoop' || (this.state === 'climb' && this.t < 0.6);
    this.blur = lerp(this.blur, fast ? 1 : 0, 1 - Math.exp(-15 * dt));
    const pos = this.root.position, quat = this.root.quaternion;
    const span = Math.min(3, T.shutter / Math.max(dt, 1e-3));   // in frames of travel
    const on = this.blur > 0.02 && dt > 0;
    this.ghosts.forEach((g, i) => {
      g.visible = on;
      if (!on) return;
      const f = ((i + 1) / T.blurSamples) * span;               // 0 = now … span frames back
      g.position.copy(pos).addScaledVector(_v.subVectors(this.prevPos, pos), f);
      g.quaternion.copy(quat).slerp(this.prevQuat, Math.min(1, f));
      g.scale.copy(this.root.scale);
      g.bones.forEach((b, j) => b.quaternion.copy(this.myBones[j].quaternion));
      const w = 1 - (i + 1) / (T.blurSamples + 1);               // fades toward the tail
      g.mats ??= (() => { const m = []; g.traverse(o => { if (o.isMesh) m.push(o.material); }); return m; })();
      const opacity = T.blurOpacity * this.blur * (0.4 + 0.6 * w);
      for (const m of g.mats) m.opacity = opacity;
    });
    this.prevPos.copy(pos); this.prevQuat.copy(quat);
  }
}

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _e = new THREE.Euler();
const _view = new THREE.Frustum(), _viewProjection = new THREE.Matrix4();
const _birdBounds = new THREE.Sphere(new THREE.Vector3(), 0.95 * MARSH_RIG.scale);

/** Self-light a model by its own base-colour texture (bright embers glow, dark bone stays dark). */
function glowFromMap(model, k) {
  model.traverse(o => {
    if (!o.isMesh || !o.material.map) return;
    o.material.emissiveMap = o.material.map;
    o.material.emissive.set(0xffffff);
    o.material.emissiveIntensity = k;
  });
}
