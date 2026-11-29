import * as THREE from 'three';

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _v5 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _m1 = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _v6 = new THREE.Vector3();
const _v7 = new THREE.Vector3();
const _v8 = new THREE.Vector3();
const _m3 = new THREE.Matrix3();

/**
 * Spring-Bone / Verlet Trailing Chain for a single frog limb.
 *
 * - Sitting / grounded: pulls smoothly back into the frog's exact rest crouch pose.
 * - Dragged back or flung airborne: inertia + velocity drag + gravity whip the
 *   limb naturally behind the moving body, clamped to anatomical joint cones.
 */
class SpringLimbChain {
  constructor(bones, sideSign, config = {}) {
    this.bones = bones;
    this.sideSign = sideSign; // +1 Left, -1 Right
    this.count = bones.length - 1;

    this.maxAngles = config.maxAngles || bones.slice(0, -1).map(() => THREE.MathUtils.degToRad(115));
    this.windWeights = config.windWeights || bones.slice(0, -1).map((_, i) => 0.75 + i * 0.25);

    this.restQuats = [];
    this.restChildDirs = [];
    this.segLens = [];
    this.currTips = [];
    this.prevTips = [];
    this.isArm = !!config.isArm;
    this.prevParentMatrix = new THREE.Matrix4();
    this.hasPrevParent = false;

    for (let i = 0; i < this.count; i++) {
      const b = bones[i];
      const child = bones[i + 1];
      this.restQuats.push(b.quaternion.clone());
      const len = Math.max(child.position.length(), 0.001);
      this.segLens.push(len);
      this.restChildDirs.push(child.position.clone().divideScalar(len));

      const tipW = new THREE.Vector3();
      child.getWorldPosition(tipW);
      this.currTips.push(tipW.clone());
      this.prevTips.push(tipW.clone());
    }
  }

  snapToRest() {
    for (let i = 0; i < this.count; i++) {
      this.bones[i].quaternion.copy(this.restQuats[i]);
    }
    this.bones[0].parent?.updateMatrixWorld(true);
    for (let i = 0; i < this.count; i++) {
      this.bones[i + 1].getWorldPosition(this.currTips[i]);
      this.prevTips[i].copy(this.currTips[i]);
    }
    this.hasPrevParent = false;
  }

  update(dt, rootQuat, bodyVelocity, ragdollBlend, params, isAirborne = true, reach = 0) {
    const safeDt = Math.min(dt, 0.033);
    const {
      groundedStiffness,
      airStiffness,
      damping,
      windDrag,
      gravity,
      outwardBias,
    } = params;

    for (let i = 0; i < this.count; i++) {
      this.bones[i].quaternion.copy(this.restQuats[i]);
    }
    this.bones[0].parent?.updateMatrixWorld(true);

    // While grounded (incl. slingshot pull-back), carry the simulated tips rigidly with the
    // body so dragging/rotating the frog doesn't leave them lagging in world space — that
    // lag was swinging the arms up over the head.
    const parent = this.bones[0].parent;
    if (parent) {
      if (!isAirborne && this.hasPrevParent) {
        _m2.copy(this.prevParentMatrix).invert().premultiply(parent.matrixWorld);
        for (let i = 0; i < this.count; i++) {
          this.currTips[i].applyMatrix4(_m2);
          this.prevTips[i].applyMatrix4(_m2);
        }
      }
      this.prevParentMatrix.copy(parent.matrixWorld);
      this.hasPrevParent = true;
    }

    const outwardDir = _v5.set(this.sideSign, 0, 0).applyQuaternion(rootQuat);
    // Landing reach (arms only): stretch hands forward & down toward the pad.
    const armReach = this.isArm ? reach : 0;
    const fwdDir = _v7.set(0, 0, 1).applyQuaternion(rootQuat);
    const stiffness = THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(groundedStiffness, airStiffness, ragdollBlend), 40, armReach);
    const dragFactor = Math.max(0.0, 1.0 - damping * safeDt);

    for (let i = 0; i < this.count; i++) {
      const bone = this.bones[i];
      const child = this.bones[i + 1];
      bone.updateMatrixWorld(true);

      const headWorld = _v1;
      const restTipWorld = _v2;
      bone.getWorldPosition(headWorld);
      child.getWorldPosition(restTipWorld);

      const restDirWorld = _v3.subVectors(restTipWorld, headWorld).normalize();
      const curr = this.currTips[i];
      const prev = this.prevTips[i];

      const vel = _v4.subVectors(curr, prev).multiplyScalar(dragFactor);
      prev.copy(curr);
      curr.add(vel);

      if (armReach > 0.001) {
        // Forward, a bit down and slightly outward; the hand tips down more to "catch" the pad.
        const down = i === this.count - 1 ? 0.9 : 0.35;
        _v8.copy(fwdDir).addScaledVector(outwardDir, 0.3).y -= down;
        _v8.normalize();
        _v8.multiplyScalar(this.segLens[i]).add(headWorld);
        restTipWorld.lerp(_v8, armReach);
      }

      const springAlpha = 1.0 - Math.exp(-stiffness * safeDt);
      curr.lerp(restTipWorld, springAlpha);

      if (ragdollBlend > 0.01) {
        const w = this.windWeights[i] * ragdollBlend * (1 - armReach);
        _v6.copy(bodyVelocity).multiplyScalar(-windDrag * w * safeDt);
        // Limbs only trail sideways/down from drag; never get blown upward.
        if (_v6.y > 0) _v6.y = 0;
        // Grounded drag velocity comes from raw mouse movement and can spike; cap it so a
        // fast drag can't fling limbs to the edge of their joint cones.
        if (!isAirborne) {
          const maxPush = this.segLens[i] * 0.35;
          if (_v6.lengthSq() > maxPush * maxPush) _v6.setLength(maxPush);
        }
        curr.add(_v6);
        curr.y -= gravity * 0.22 * w * safeDt;
        curr.addScaledVector(outwardDir, outwardBias * ragdollBlend * safeDt);
      }

      const aimDirWorld = _v4.subVectors(curr, headWorld);
      if (aimDirWorld.lengthSq() < 1e-8) {
        aimDirWorld.copy(restDirWorld);
      } else {
        aimDirWorld.normalize();
      }

      const maxAng = this.maxAngles[i];
      const dot = THREE.MathUtils.clamp(restDirWorld.dot(aimDirWorld), -1, 1);
      const ang = Math.acos(dot);
      if (ang > maxAng) {
        const axis = new THREE.Vector3().crossVectors(restDirWorld, aimDirWorld);
        if (axis.lengthSq() > 1e-8) {
          axis.normalize();
          aimDirWorld.copy(restDirWorld).applyAxisAngle(axis, maxAng);
        }
      }

      curr.copy(headWorld).addScaledVector(aimDirWorld, this.segLens[i]);

      _m1.copy(bone.matrixWorld).invert();
      _m3.setFromMatrix4(_m1);
      const aimDirLocal = aimDirWorld.clone().applyMatrix3(_m3).normalize();
      _q1.setFromUnitVectors(this.restChildDirs[i], aimDirLocal);

      if (ragdollBlend < 0.005 && vel.lengthSq() < 1e-5) {
        bone.quaternion.copy(this.restQuats[i]);
      } else {
        bone.quaternion.copy(this.restQuats[i]).multiply(_q1);
      }
      bone.updateMatrixWorld(true);
    }
  }
}

/**
 * Reusable Three.js Controller for frog.glb:
 * - Slingshot Tongue Pinning: `pinTongueTo(worldAnchor)` keeps the tongue stuck in place
 *   while the player pulls the frog's body back like a slingshot, then `releaseTongue()`
 *   snaps it cleanly back inside the mouth on launch!
 * - Fast-Arcade Spring-Limb Trailing: arms & hind legs flop/trail behind the body when
 *   flung (and drag organically during pull-back), then snap back to sitting crouch on land.
 * - Optional quick `dartTongue(worldTarget)` for zapping targets + auto/manual eyelid blink.
 */
export class FrogController {
  constructor(gltfScene, options = {}) {
    this.root = gltfScene;
    this.bones = {};

    this.root.traverse((obj) => {
      if (obj.isBone) {
        this.bones[obj.name] = obj;
      }
      if (obj.isSkinnedMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        obj.frustumCulled = false;
        // Clamp specularColor <= 1.0 to guarantee spec-compliant PBR diffuse in Three.js
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && m.specularColor) {
            m.specularColor.setRGB(
              Math.min(m.specularColor.r, 1.0),
              Math.min(m.specularColor.g, 1.0),
              Math.min(m.specularColor.b, 1.0)
            );
          }
        }
      }
    });

    this.params = {
      groundedStiffness: 42.0,
      airStiffness: 4.5,
      damping: 6.5,
      windDrag: 1.55,
      gravity: 16.0,
      outwardBias: 0.55,
      ...options,
    };

    this.root.updateMatrixWorld(true);

    this.limbs = [
      new SpringLimbChain(
        [this.bones.UpperArm_L, this.bones.Forearm_L, this.bones.Hand_L, this.bones.Hand_End_L],
        1,
        {
          maxAngles: [THREE.MathUtils.degToRad(115), THREE.MathUtils.degToRad(120), THREE.MathUtils.degToRad(65)],
          windWeights: [0.85, 1.15, 1.35],
          isArm: true,
        }
      ),
      new SpringLimbChain(
        [this.bones.UpperArm_R, this.bones.Forearm_R, this.bones.Hand_R, this.bones.Hand_End_R],
        -1,
        {
          maxAngles: [THREE.MathUtils.degToRad(115), THREE.MathUtils.degToRad(120), THREE.MathUtils.degToRad(65)],
          windWeights: [0.85, 1.15, 1.35],
          isArm: true,
        }
      ),
      new SpringLimbChain(
        [this.bones.Thigh_L, this.bones.Shin_L, this.bones.Tarsus_L, this.bones.Foot_L, this.bones.Foot_End_L],
        1,
        {
          maxAngles: [
            THREE.MathUtils.degToRad(120),
            THREE.MathUtils.degToRad(145),
            THREE.MathUtils.degToRad(115),
            THREE.MathUtils.degToRad(65),
          ],
          windWeights: [0.85, 1.25, 1.55, 1.75],
        }
      ),
      new SpringLimbChain(
        [this.bones.Thigh_R, this.bones.Shin_R, this.bones.Tarsus_R, this.bones.Foot_R, this.bones.Foot_End_R],
        -1,
        {
          maxAngles: [
            THREE.MathUtils.degToRad(120),
            THREE.MathUtils.degToRad(145),
            THREE.MathUtils.degToRad(115),
            THREE.MathUtils.degToRad(65),
          ],
          windWeights: [0.85, 1.25, 1.55, 1.75],
        }
      ),
    ];

    this.jawRestQuat = this.bones.Jaw.quaternion.clone();
    this.spineRestQuat = this.bones.Spine.quaternion.clone();
    this.headRestQuat = this.bones.Head.quaternion.clone();
    this.lidRest = {
      Up_L: this.bones.Eyelid_Up_L.quaternion.clone(),
      Low_L: this.bones.Eyelid_Low_L.quaternion.clone(),
      Up_R: this.bones.Eyelid_Up_R.quaternion.clone(),
      Low_R: this.bones.Eyelid_Low_R.quaternion.clone(),
    };

    // Tongue rest data in Jaw local space
    this.tongueBones = [];
    for (let i = 1; i <= 8; i++) {
      const b = this.bones[`Tongue_0${i}`];
      this.tongueBones.push({
        bone: b,
        restPos: b.position.clone(),
        restQuat: b.quaternion.clone(),
      });
    }
    this.tongueTip = {
      bone: this.bones.Tongue_Tip,
      restPos: this.bones.Tongue_Tip.position.clone(),
      restQuat: this.bones.Tongue_Tip.quaternion.clone(),
    };
    this.tongueBaseRest = this.tongueBones[0].restPos.clone();
    this.tongueTipRest = this.tongueTip.restPos.clone();
    this.tongueRestDir = new THREE.Vector3().subVectors(this.tongueTipRest, this.tongueBaseRest).normalize();

    this.ragdollBlend = 0.0;
    this.jawOpen = 0.0;
    this.jawTarget = 0.0;

    this.blinkTimer = 2.2;
    this.blinkProgress = 0.0;
    this.isBlinking = false;

    // Slingshot pinned tongue state!
    this.tonguePin = {
      active: false,
      retracting: false,
      retractT: 0.0,
      retractDuration: 0.14,
      worldAnchor: new THREE.Vector3(),
      extend: 0.0,
    };

    // One-shot tongue dart animation (optional Spacebar zap)
    this.tongueAnim = {
      active: false,
      t: 0,
      duration: 0.42,
      worldTarget: new THREE.Vector3(),
      onHit: null,
      hitFired: false,
    };

    this.breatheTime = 0;

    // --- Mass / growth ---
    // Mass is the source of truth; size is derived (volume ∝ size³, so size = ∛(mass/base)).
    // Lily pads read `mass` for load; the "looks fatter" pass will read `size`.
    this.baseMass = options.baseMass ?? 1.0;
    this.bugMass = options.bugMass ?? 0.1; // mass gained per bug eaten
    this.mass = this.baseMass;
    this.bugsEaten = 0;
  }

  /** Relative body size (1 = baseline), derived from mass. */
  get size() {
    return Math.cbrt(this.mass / this.baseMass);
  }

  /** Eat a bug: gain mass. Returns the new mass. */
  eatBug(bugMass = this.bugMass) {
    this.bugsEaten++;
    this.mass += bugMass;
    return this.mass;
  }

  setMass(mass) {
    this.mass = Math.max(this.baseMass * 0.25, mass);
  }

  blink() {
    this.isBlinking = true;
    this.blinkProgress = 0.0;
  }

  setJawOpen(amount) {
    this.jawTarget = THREE.MathUtils.clamp(amount, 0, 1);
  }

  /**
   * Pin the tongue's sticky tip to a fixed world position (`worldAnchor`) like a slingshot!
   * Call continuously while pulling the frog backward — the mouth opens wide and the tongue
   * stays anchored in place, stretching taut between the frog's open mouth and `worldAnchor`.
   */
  pinTongueTo(worldAnchor) {
    this.tongueAnim.active = false;
    this.tonguePin.active = true;
    this.tonguePin.retracting = false;
    this.tonguePin.worldAnchor.copy(worldAnchor);
  }

  /**
   * Release the slingshot tongue so it snaps swiftly back inside the mouth!
   */
  releaseTongue() {
    if (!this.tonguePin.active) return;
    this.tonguePin.active = false;
    this.tonguePin.retracting = true;
    this.tonguePin.retractT = 0.0;
  }

  /** Quick one-shot tongue dart to zap a target. */
  dartTongue(worldTarget, onHit = null) {
    this.tonguePin.active = false;
    this.tonguePin.retracting = false;
    this.tongueAnim.active = true;
    this.tongueAnim.t = 0.0;
    this.tongueAnim.worldTarget.copy(worldTarget);
    this.tongueAnim.onHit = onHit;
    this.tongueAnim.hitFired = false;
  }

  snapLimbsToRest() {
    for (const limb of this.limbs) limb.snapToRest();
  }

  /**
   * Update frog rig every frame after setting `root.position` and `root.quaternion`.
   * @param {number} dt Delta seconds
   * @param {{ velocity?: THREE.Vector3, isAirborne?: boolean, ragdollOverride?: number }} state
   */
  update(dt, state = {}) {
    const safeDt = Math.min(dt, 0.05);
    const velocity = state.velocity || _v1.set(0, 0, 0);
    const isAirborne = !!state.isAirborne;
    this.breatheTime += safeDt;
    const reachTarget = isAirborne ? (state.landingReach || 0) : 0;
    this.landingReach = THREE.MathUtils.lerp(this.landingReach || 0, reachTarget,
      1.0 - Math.exp(-(reachTarget > (this.landingReach || 0) ? 18.0 : 6.0) * safeDt));

    const targetBlend = state.ragdollOverride !== undefined
      ? state.ragdollOverride
      : (isAirborne ? 1.0 : 0.0);
    const blendSpeed = targetBlend > this.ragdollBlend ? 14.0 : 7.5;
    this.ragdollBlend = THREE.MathUtils.lerp(
      this.ragdollBlend,
      targetBlend,
      1.0 - Math.exp(-blendSpeed * safeDt)
    );

    // Subtle idle breathing + flight arch
    const breathe = Math.sin(this.breatheTime * 3.1) * (1.0 - this.ragdollBlend) * 0.025;
    const airArch = this.ragdollBlend * THREE.MathUtils.clamp(velocity.y * 0.025, -0.18, 0.22);
    this.bones.Spine.quaternion.copy(this.spineRestQuat).multiply(
      _q1.setFromAxisAngle(new THREE.Vector3(1, 0, 0), breathe + airArch)
    );
    this.bones.Head.quaternion.copy(this.headRestQuat).multiply(
      _q1.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -breathe * 0.6 - airArch * 0.5)
    );

    this.root.updateMatrixWorld(true);
    this._updateTongueAndJaw(safeDt, isAirborne, velocity);
    this._updateBlink(safeDt);

    this.root.updateMatrixWorld(true);
    for (const limb of this.limbs) {
      limb.update(safeDt, this.root.quaternion, velocity, this.ragdollBlend, this.params, isAirborne, this.landingReach);
    }
  }

  _updateTongueAndJaw(dt, isAirborne, velocity) {
    let tongueExtend = 0.0;
    let activeWorldTarget = null;
    let animJaw = 0.0;
    let tautSlingshot = false;

    if (this.tonguePin.active) {
      // Slingshot pull-back mode: open mouth wide & keep tongue tip pinned at worldAnchor!
      this.tonguePin.extend = THREE.MathUtils.lerp(this.tonguePin.extend, 1.0, 1.0 - Math.exp(-32.0 * dt));
      tongueExtend = this.tonguePin.extend;
      activeWorldTarget = this.tonguePin.worldAnchor;
      animJaw = 0.92;
      tautSlingshot = true;
    } else if (this.tonguePin.retracting) {
      // Elastic snap back into mouth right after launch!
      this.tonguePin.retractT += dt;
      const f = Math.min(1.0, this.tonguePin.retractT / this.tonguePin.retractDuration);
      tongueExtend = (1.0 - f) * (1.0 - f) * this.tonguePin.extend;
      activeWorldTarget = this.tonguePin.worldAnchor;
      animJaw = (1.0 - f) * 0.85;
      tautSlingshot = true;
      if (f >= 1.0) {
        this.tonguePin.retracting = false;
        this.tonguePin.extend = 0.0;
      }
    } else if (this.tongueAnim.active) {
      this.tongueAnim.t += dt;
      const u = this.tongueAnim.t / this.tongueAnim.duration;
      activeWorldTarget = this.tongueAnim.worldTarget;

      if (u < 0.16) {
        const f = u / 0.16;
        animJaw = f * f * (3 - 2 * f);
        tongueExtend = 0.0;
      } else if (u < 0.42) {
        animJaw = 1.0;
        const f = (u - 0.16) / 0.26;
        tongueExtend = 1.0 - Math.pow(1.0 - f, 3);
      } else if (u < 0.58) {
        animJaw = 1.0;
        tongueExtend = 1.0;
        if (!this.tongueAnim.hitFired) {
          this.tongueAnim.hitFired = true;
          if (this.tongueAnim.onHit) this.tongueAnim.onHit(this.tongueAnim.worldTarget);
        }
      } else if (u < 0.86) {
        const f = (u - 0.58) / 0.28;
        tongueExtend = Math.pow(1.0 - f, 2);
        animJaw = 1.0 - Math.max(0, (f - 0.45) / 0.55);
      } else if (u < 1.0) {
        tongueExtend = 0.0;
        animJaw = 0.0;
        if (!this.isBlinking && u < 0.91) this.blink();
      } else {
        this.tongueAnim.active = false;
      }
    } else if (isAirborne && velocity.length() > 4.5) {
      animJaw = THREE.MathUtils.clamp((velocity.length() - 4.5) * 0.05, 0, 0.30);
    }

    const desiredJaw = Math.max(this.jawTarget, animJaw);
    this.jawOpen = THREE.MathUtils.lerp(this.jawOpen, desiredJaw, 1.0 - Math.exp(-30.0 * dt));

    const jawRad = THREE.MathUtils.degToRad(58.0) * this.jawOpen;
    this.bones.Jaw.quaternion.copy(this.jawRestQuat).multiply(
      _q1.setFromAxisAngle(new THREE.Vector3(1, 0, 0), jawRad)
    );
    this.bones.Jaw.updateMatrixWorld(true);

    if (tongueExtend > 0.002 && activeWorldTarget) {
      const localTarget = activeWorldTarget.clone();
      this.bones.Jaw.worldToLocal(localTarget);

      const p0 = this.tongueBaseRest;
      const p2 = _v2.copy(this.tongueTipRest).lerp(localTarget, tongueExtend);
      const totalDist = Math.max(p0.distanceTo(p2), 0.01);

      // Slingshot mode pulls taut straight from open mouth exit to anchor;
      // Dart mode adds a subtle mouth-exit curve so high targets never clip the upper lip!
      const straightMid = _v4.addVectors(p0, p2).multiplyScalar(0.5);
      const mouthExit = _v3.copy(p0).addScaledVector(this.tongueRestDir, Math.min(0.42, totalDist * 0.40));
      const p1 = mouthExit.lerp(straightMid, tautSlingshot ? 0.72 : 0.35);

      const evalBezier = (t, out) => {
        const it = 1 - t;
        out.set(
          it * it * p0.x + 2 * it * t * p1.x + t * t * p2.x,
          it * it * p0.y + 2 * it * t * p1.y + t * t * p2.y,
          it * it * p0.z + 2 * it * t * p1.z + t * t * p2.z
        );
        return out;
      };

      const pa = new THREE.Vector3();
      const pb = new THREE.Vector3();
      const segVec = new THREE.Vector3();
      let lastQuat = this.tongueTip.restQuat;

      // Uniform (1,1,1) bone scale keeps vertex normals 100% clean across the stretched shaft & bulbous tip!
      const tipCapLen = Math.min(0.032, totalDist * 0.15);
      const shaftMax = Math.max(0.65, 1.0 - tipCapLen / totalDist);

      for (let i = 0; i < 8; i++) {
        const tA = (i / 7) * shaftMax;
        const tB = Math.min(1.0, tA + 0.08);
        evalBezier(tA, pa);
        evalBezier(tB, pb);
        segVec.subVectors(pb, pa);
        const len = Math.max(segVec.length(), 0.001);
        const dir = segVec.clone().divideScalar(len);

        const entry = this.tongueBones[i];
        entry.bone.position.copy(pa);
        _q1.setFromUnitVectors(this.tongueRestDir, dir);
        entry.bone.quaternion.copy(_q1).multiply(entry.restQuat);
        entry.bone.scale.set(1, 1, 1);
        lastQuat = entry.bone.quaternion;
      }

      this.tongueTip.bone.position.copy(p2);
      this.tongueTip.bone.quaternion.copy(lastQuat);
      this.tongueTip.bone.scale.set(1, 1, 1);
    } else {
      for (let i = 0; i < 8; i++) {
        const entry = this.tongueBones[i];
        entry.bone.position.copy(entry.restPos);
        entry.bone.quaternion.copy(entry.restQuat);
        entry.bone.scale.set(1, 1, 1);
      }
      this.tongueTip.bone.position.copy(this.tongueTip.restPos);
      this.tongueTip.bone.quaternion.copy(this.tongueTip.restQuat);
      this.tongueTip.bone.scale.set(1, 1, 1);
    }
  }

  _updateBlink(dt) {
    if (!this.isBlinking) {
      this.blinkTimer -= dt;
      if (this.blinkTimer <= 0) {
        this.blink();
        this.blinkTimer = 2.4 + Math.random() * 3.2;
      }
    }

    let blinkAmt = 0.0;
    if (this.isBlinking) {
      this.blinkProgress += dt / 0.16;
      if (this.blinkProgress >= 1.0) {
        this.isBlinking = false;
        blinkAmt = 0.0;
      } else {
        blinkAmt = Math.sin(this.blinkProgress * Math.PI);
      }
    }

    const lidAngle = THREE.MathUtils.degToRad(78.0) * blinkAmt;
    const axisX = new THREE.Vector3(1, 0, 0);
    this.bones.Eyelid_Up_L.quaternion.copy(this.lidRest.Up_L).multiply(_q1.setFromAxisAngle(axisX, -lidAngle));
    this.bones.Eyelid_Low_L.quaternion.copy(this.lidRest.Low_L).multiply(_q1.setFromAxisAngle(axisX, lidAngle));
    this.bones.Eyelid_Up_R.quaternion.copy(this.lidRest.Up_R).multiply(_q1.setFromAxisAngle(axisX, -lidAngle));
    this.bones.Eyelid_Low_R.quaternion.copy(this.lidRest.Low_R).multiply(_q1.setFromAxisAngle(axisX, lidAngle));
  }
}
