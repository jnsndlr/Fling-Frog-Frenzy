import { FAIRNESS } from './Fairness.js';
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
const _v9 = new THREE.Vector3();
const _q2 = new THREE.Quaternion();
const _m3 = new THREE.Matrix3();
// Per-frame scratch objects (no allocation in the update loop → no GC hitches).
const _axis = new THREE.Vector3(), _aimLocal = new THREE.Vector3(), _localTarget = new THREE.Vector3();
const _pa = new THREE.Vector3(), _pb = new THREE.Vector3(), _seg = new THREE.Vector3();
const _pupilPos = new THREE.Vector3(), _groupQ = new THREE.Quaternion();
const _AXIS_X = new THREE.Vector3(1, 0, 0);
const _AXIS_Y = new THREE.Vector3(0, 1, 0);
const _AXIS_Z = new THREE.Vector3(0, 0, 1);
const FLAIL_MAX_ANGLES = [
  THREE.MathUtils.degToRad(155),
  THREE.MathUtils.degToRad(140),
  THREE.MathUtils.degToRad(95),
];
const FLAIL_STIFFNESS = [56, 42, 30];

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

  update(dt, rootQuat, bodyVelocity, ragdollBlend, params, isAirborne = true, reach = 0, flail = 0, flailPhase = 0) {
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
    // Landing reach & panic arm flail apply to front arms only.
    const armFlail = this.isArm ? flail : 0;
    const armReach = this.isArm ? reach * (1 - armFlail) : 0;
    const fwdDir = _v7.set(0, 0, 1).applyQuaternion(rootQuat);
    const upDir = _v9.set(0, 1, 0).applyQuaternion(rootQuat);
    const baseStiffness = THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(groundedStiffness, airStiffness, ragdollBlend), 40, armReach);
    const effDamping = THREE.MathUtils.lerp(damping, 9.5, armFlail);
    const dragFactor = Math.max(0.0, 1.0 - effDamping * safeDt);
    // Alternating left/right windmill phase (slight offset avoids robotic symmetry).
    const armBasePhase = flailPhase + (this.sideSign > 0 ? 0 : Math.PI * 0.96);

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

      if (armFlail > 0.001) {
        // Frantic alternating overhead windmill with overlapping-action lag down the arm.
        const segPhase = armBasePhase - i * 0.65;
        const s = Math.sin(segPhase);
        const c = Math.cos(segPhase);
        const flutter = Math.sin(segPhase * 2.0 + this.sideSign * 0.5) * 0.22;

        let outAmt, upAmt, fwdAmt;
        if (i === 0) {
          // Upper arm stays flared wide & high so silhouette reads clearly even from far out.
          outAmt = 0.85 - 0.14 * s;
          upAmt = 0.48 + 0.68 * s;
          fwdAmt = 0.18 + 0.44 * c;
        } else if (i === 1) {
          // Forearm whips through a big oval arc with rapid flutter.
          outAmt = 0.65 + 0.24 * c;
          upAmt = 0.58 + 0.88 * s + flutter;
          fwdAmt = 0.28 + 0.56 * c;
        } else {
          // Webbed hand slaps/waves at the end of the chain.
          outAmt = 0.50 + 0.34 * c;
          upAmt = 0.48 + 0.96 * s + flutter * 1.4;
          fwdAmt = 0.32 + 0.62 * c;
        }

        _v8.set(0, 0, 0)
          .addScaledVector(outwardDir, outAmt)
          .addScaledVector(upDir, upAmt)
          .addScaledVector(fwdDir, fwdAmt)
          .normalize()
          .multiplyScalar(this.segLens[i])
          .add(headWorld);
        restTipWorld.lerp(_v8, armFlail);
      }

      const stiffness = armFlail > 0.001
        ? THREE.MathUtils.lerp(baseStiffness, FLAIL_STIFFNESS[i] ?? 36, armFlail)
        : baseStiffness;
      const springAlpha = 1.0 - Math.exp(-stiffness * safeDt);
      curr.lerp(restTipWorld, springAlpha);

      if (ragdollBlend > 0.01) {
        const w = this.windWeights[i] * ragdollBlend * (1 - armReach) * (1 - armFlail);
        _v6.copy(bodyVelocity).multiplyScalar(-windDrag * w * safeDt);
        // Limbs only trail sideways/down from drag; never get blown upward.
        if (_v6.y > 0) _v6.y = 0;
        // Grounded drag velocity comes from raw mouse movement and can spike; cap it so a
        // fast drag can't fling limbs to the edge of their joint cones.
        if (!isAirborne) {
          const maxPush = this.segLens[i] * 0.35;
          if (_v6.lengthSq() > maxPush * maxPush) _v6.setLength(maxPush);
        }
        if (this.isArm && isAirborne) {
          // Arms trail a bit harder and flail loosely in flight: wobble across out/up/fwd
          // with lag down the chain so it reads as floppy, not a windmill.
          _v6.multiplyScalar(1.35);
          const t = performance.now() * 0.001;
          const ph = t * 13.0 + (this.sideSign > 0 ? 0 : 2.1) - i * 0.8;
          const amp = this.segLens[i] * (0.55 + 0.25 * i)
            * ragdollBlend * (1 - armFlail) * (1 - armReach);
          _v8.set(0, 0, 0)
            .addScaledVector(upDir, Math.sin(ph) * amp)
            // Biased outward so the arms flare away from the body and read clearly.
            .addScaledVector(outwardDir, (0.7 + Math.sin(ph * 1.7 + 0.9) * 0.6) * amp)
            .addScaledVector(fwdDir, Math.cos(ph * 0.8) * amp * 0.4);
          curr.addScaledVector(_v8, Math.min(1, safeDt * 10));
        }
        curr.add(_v6);
        curr.y -= gravity * 0.22 * w * safeDt;
        curr.addScaledVector(outwardDir, outwardBias * ragdollBlend * (1 - armFlail) * safeDt);
      }

      const aimDirWorld = _v4.subVectors(curr, headWorld);
      if (aimDirWorld.lengthSq() < 1e-8) {
        aimDirWorld.copy(restDirWorld);
      } else {
        aimDirWorld.normalize();
      }

      const maxAng = armFlail > 0.001
        ? THREE.MathUtils.lerp(this.maxAngles[i], FLAIL_MAX_ANGLES[i] ?? this.maxAngles[i], armFlail)
        : this.maxAngles[i];
      const dot = THREE.MathUtils.clamp(restDirWorld.dot(aimDirWorld), -1, 1);
      const ang = Math.acos(dot);
      if (ang > maxAng) {
        const axis = _axis.crossVectors(restDirWorld, aimDirWorld);
        if (axis.lengthSq() > 1e-8) {
          axis.normalize();
          aimDirWorld.copy(restDirWorld).applyAxisAngle(axis, maxAng);
        }
      }

      curr.copy(headWorld).addScaledVector(aimDirWorld, this.segLens[i]);

      _m1.copy(bone.matrixWorld).invert();
      _m3.setFromMatrix4(_m1);
      const aimDirLocal = _aimLocal.copy(aimDirWorld).applyMatrix3(_m3).normalize();
      _q1.setFromUnitVectors(this.restChildDirs[i], aimDirLocal);

      if (ragdollBlend < 0.005 && armReach < 0.005 && armFlail < 0.005 && vel.lengthSq() < 1e-5) {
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
        if (obj.material && obj.material.name === 'Mat_Frog_Tongue') {
          // Own copy per frog: while lashed out the tongue ignores depth so pads/rocks never cut it.
          // Transparent (opacity 1) puts it in the late pass, after the transparent pads.
          obj.material = obj.material.clone();
          obj.material.transparent = true;
          obj.renderOrder = 7;
          this.tongueMesh = obj;
        }
        if (obj.name === 'Frog_Body_Mesh' || (obj.material && obj.material.name === 'Mat_Frog_Skin')) this.bodyMesh ??= obj;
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

    // Mouth occluder: the lashed-out tongue skips the depth test (so pads never cut it) but still
    // writes depth; this second draw of the body, after the tongue, then hides the part of the
    // tongue that is inside the head. It uses LessDepth so it only repaints pixels the tongue
    // pushed deeper than the skin, leaving everything else (water, bubbles) untouched.
    if (this.bodyMesh && this.tongueMesh) {
      const occ = this.bodyMesh.clone();
      occ.material = this.bodyMesh.material.clone();
      occ.castShadow = false;
      occ.receiveShadow = true;
      occ.frustumCulled = false;
      occ.renderOrder = 8;
      occ.visible = false;
      occ.name = 'Frog_Body_MouthOccluder';
      this.bodyMesh.parent.add(occ);
      this.mouthOccluder = occ;
    }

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
    this.shoulderRest = {
      L: this.bones.Shoulder_L?.quaternion.clone(),
      R: this.bones.Shoulder_R?.quaternion.clone(),
    };
    this.lidRest = {
      Up_L: this.bones.Eyelid_Up_L.quaternion.clone(),
      Low_L: this.bones.Eyelid_Low_L.quaternion.clone(),
      Up_R: this.bones.Eyelid_Up_R.quaternion.clone(),
      Low_R: this.bones.Eyelid_Low_R.quaternion.clone(),
    };
    this._initGooglyEyes();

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
      duration: 0.72,
      lashSpeed: 1,  // time multiplier until the tip lands (manual Space lashes run fast)
      leashMul: 1,   // scales maxAirTongueLen for this dart
      worldTarget: new THREE.Vector3(),
      onHit: null,
      hitFired: false,
    };

    this.breatheTime = 0;
    this.armFlail = 0.0;
    this.armFlailSpeed = 1.0;
    this.flailPhase = 0.0;

    // --- Mass / growth ---
    // Mass is the source of truth; size is derived (volume ∝ size³, so size = ∛(mass/base)).
    // Lily pads read `mass` for load; the "looks fatter" pass will read `size`.
    this.baseMass = options.baseMass ?? 1.0;
    this.bugMass = options.bugMass ?? 0.2; // mass gained per bug eaten (fallback; bugs set their own in BugTypes.js)
    this.mass = this.baseMass;
    this.bugsEaten = 0;
    this.mouth = []; // seconds left to digest, one per undigested bug (oldest first)
  }

  /** Bugs digested — locked in, safe from hits. */
  get bugsDigested() { return this.bugsEaten - this.mouth.length; }

  /** Empty the haul (match reset). */
  resetBugs() { this.bugsEaten = 0; this.mouth.length = 0; }

  /** Relative body size (1 = baseline), derived from mass. */
  get size() {
    return Math.cbrt(this.mass / this.baseMass);
  }

  /** Eat a bug: gain mass. Returns the new mass. */
  eatBug(bugMass = this.bugMass) {
    // Blood Moon: every bug counts FrogController.bugValue (each count digests and can be lost like a bug).
    for (let i = 0; i < FrogController.bugValue; i++) { this.bugsEaten++; this.mouth.push(FAIRNESS.digestTime); }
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
    this._cancelDart();
    this._dropCarry();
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

  /** Put the tongue away at once. Call when a frog stops being updated (hidden, removed) or is moved by a respawn. */
  cancelTongue() {
    this._cancelDart();
    this._dropCarry();
    this.tongueAnim.active = this.tonguePin.active = this.tonguePin.retracting = false;
    this.tonguePin.extend = 0;
  }

  /** A dart cut off before it reached its target tells its caller (e.g. to free the bug). */
  _cancelDart() {
    const a = this.tongueAnim;
    if (a.active && !a.hitFired && a.onCancel) a.onCancel();
    a.onCancel = null;
  }

  /** `opts.lashSpeed` speeds up the open + lash-out (until the hit); `opts.leashMul` lets it stretch further in the air. */
  dartTongue(worldTarget, onHit = null, onCancel = null, opts = {}) {
    this._cancelDart();
    this.tongueAnim.lashSpeed = opts.lashSpeed ?? 1;
    this.tongueAnim.leashMul = opts.leashMul ?? 1;
    this.tongueAnim.onCancel = onCancel;
    this.tonguePin.active = false;
    this.tonguePin.retracting = false;
    this.tongueAnim.active = true;
    this.tongueAnim.t = 0.0;
    this.tongueAnim.worldTarget.copy(worldTarget);
    this.tongueAnim.onHit = onHit;
    this.tongueAnim.hitFired = false;
    this._dropCarry();
  }

  snapLimbsToRest() {
    this.armFlail = 0.0;
    if (this.shoulderRest.L) this.bones.Shoulder_L.quaternion.copy(this.shoulderRest.L);
    if (this.shoulderRest.R) this.bones.Shoulder_R.quaternion.copy(this.shoulderRest.R);
    for (const limb of this.limbs) limb.snapToRest();
  }

  /**
   * Update frog rig every frame after setting `root.position` and `root.quaternion`.
   * @param {number} dt Delta seconds
   * @param {{ velocity?: THREE.Vector3, isAirborne?: boolean, ragdollOverride?: number, landingReach?: number, armFlail?: number, armFlailSpeed?: number }} state
   */
  update(dt, state = {}) {
    const safeDt = Math.min(dt, 0.05);
    // Digestion: bugs move mouth → stomach after FAIRNESS.digestTime.
    for (let i = 0; i < this.mouth.length; i++) this.mouth[i] -= dt;
    while (this.mouth.length && this.mouth[0] <= 0) this.mouth.shift();
    const velocity = state.velocity || _v1.set(0, 0, 0);
    const isAirborne = !!state.isAirborne;
    this.breatheTime += safeDt;
    const reachTarget = isAirborne ? (state.landingReach || 0) : 0;
    this.landingReach = THREE.MathUtils.lerp(this.landingReach || 0, reachTarget,
      1.0 - Math.exp(-(reachTarget > (this.landingReach || 0) ? 18.0 : 6.0) * safeDt));

    const flailTarget = THREE.MathUtils.clamp((state.armFlail || 0) * (1 - this.landingReach), 0, 1);
    const flailEase = flailTarget > this.armFlail ? 18.0 : 8.0;
    this.armFlail = THREE.MathUtils.lerp(this.armFlail, flailTarget, 1.0 - Math.exp(-flailEase * safeDt));
    const speedTarget = Math.max(0.1, state.armFlailSpeed ?? 1.0);
    this.armFlailSpeed = THREE.MathUtils.lerp(this.armFlailSpeed, speedTarget, 1.0 - Math.exp(-10.0 * safeDt));
    if (this.armFlail > 0.002) {
      this.flailPhase += safeDt * THREE.MathUtils.lerp(8.0, 12.0, this.armFlail) * this.armFlailSpeed;
    }

    const targetBlend = state.ragdollOverride !== undefined
      ? state.ragdollOverride
      : (isAirborne ? 1.0 : 0.0);
    const blendSpeed = targetBlend > this.ragdollBlend ? 14.0 : 7.5;
    this.ragdollBlend = THREE.MathUtils.lerp(
      this.ragdollBlend,
      targetBlend,
      1.0 - Math.exp(-blendSpeed * safeDt)
    );

    // Subtle idle breathing + flight arch + flail torso/head/shoulder motion
    const breathe = Math.sin(this.breatheTime * 3.1) * (1.0 - this.ragdollBlend) * (1.0 - this.armFlail) * 0.025;
    const airArch = this.ragdollBlend * THREE.MathUtils.clamp(velocity.y * 0.025, -0.18, 0.22);
    const f = this.armFlail;
    const fp = this.flailPhase;
    // Scale frantic head-shake/gasp with flail speed so slower mid-air flails stay playful.
    const panic = THREE.MathUtils.clamp((this.armFlailSpeed - 0.3) / 0.7, 0.25, 1.0);

    this.bones.Spine.quaternion.copy(this.spineRestQuat).multiply(
      _q1.setFromAxisAngle(_AXIS_X, breathe + airArch + 0.10 * f * panic)
    );
    if (f > 0.002) {
      this.bones.Spine.quaternion
        .multiply(_q2.setFromAxisAngle(_AXIS_Y, Math.sin(fp) * 0.11 * f))
        .multiply(_q2.setFromAxisAngle(_AXIS_Z, Math.cos(fp) * 0.09 * f));
    }

    this.bones.Head.quaternion.copy(this.headRestQuat).multiply(
      _q1.setFromAxisAngle(_AXIS_X, -breathe * 0.6 - airArch * 0.5 + (0.06 + Math.sin(fp * 2.0) * 0.05) * f * panic)
    );
    this.bones.Head.scale.setScalar(FrogController.headScale); // Big Heads twist
    if (f > 0.002) {
      this.bones.Head.quaternion
        .multiply(_q2.setFromAxisAngle(_AXIS_Y, -Math.sin(fp) * 0.10 * f))
        .multiply(_q2.setFromAxisAngle(_AXIS_Z, Math.sin(fp * 0.5) * 0.14 * f * panic));
    }

    // Alternating panicked shoulder shrugs (localX lifts both shoulders up; localZ swings fore/aft).
    if (this.shoulderRest.L) {
      this.bones.Shoulder_L.quaternion.copy(this.shoulderRest.L);
      if (f > 0.002) {
        this.bones.Shoulder_L.quaternion
          .multiply(_q2.setFromAxisAngle(_AXIS_X, (0.24 + 0.16 * Math.sin(fp)) * f))
          .multiply(_q2.setFromAxisAngle(_AXIS_Z, 0.14 * Math.cos(fp) * f));
      }
    }
    if (this.shoulderRest.R) {
      this.bones.Shoulder_R.quaternion.copy(this.shoulderRest.R);
      if (f > 0.002) {
        const fpR = fp + Math.PI * 0.96;
        this.bones.Shoulder_R.quaternion
          .multiply(_q2.setFromAxisAngle(_AXIS_X, (0.24 + 0.16 * Math.sin(fpR)) * f))
          .multiply(_q2.setFromAxisAngle(_AXIS_Z, -0.14 * Math.cos(fpR) * f));
      }
    }

    this.root.updateMatrixWorld(true);
    this._updateTongueAndJaw(safeDt, isAirborne, velocity);
    this._updateBlink(safeDt);
    this._updateGooglyEyes(safeDt);

    this.root.updateMatrixWorld(true);
    for (const limb of this.limbs) {
      limb.update(
        safeDt,
        this.root.quaternion,
        velocity,
        this.ragdollBlend,
        this.params,
        isAirborne,
        this.landingReach,
        this.armFlail,
        this.flailPhase
      );
    }
    this._updateCarry();
  }

  /**
   * Stick a caught bug's mesh to the tongue tip for the rest of the current dart: it rides the
   * tongue back in and shrinks into the mouth, then is removed from the scene.
   */
  carryOnTongue(obj) {
    this._dropCarry();
    this.tongueCarry = obj;
    this.tongueCarryScale = obj.scale.x;
  }

  _dropCarry() {
    if (this.tongueCarry) this.tongueCarry.removeFromParent();
    this.tongueCarry = null;
  }

  _updateCarry() {
    const c = this.tongueCarry;
    if (!c) return;
    const a = this.tongueAnim;
    if (!a.active || !a.hitFired) { this._dropCarry(); return; }
    const u = a.t / a.duration;
    if (u > 0.84) { this._dropCarry(); return; }
    this.tongueTip.bone.getWorldPosition(c.position);
    // Shrink as it nears the mouth (reel-in runs u 0.35 -> 0.86).
    const k = u < 0.65 ? 1 : Math.max(0.15, 1 - (u - 0.65) / 0.21);
    c.scale.setScalar(this.tongueCarryScale * k);
  }

  _syncMouthOccluder(on) {
    const occ = this.mouthOccluder;
    if (!occ) return;
    occ.visible = on && this.bodyMesh.visible;
    if (!occ.visible) return;
    // Mirror the body's current look (skins, burns, sparkle swaps), drawn late in the transparent pass.
    const src = this.bodyMesh.material;
    const m = Array.isArray(src) ? src[0] : src;
    if (this._occSrc !== m || this._occSrcVersion !== m.version || occ.material.map !== m.map) {
      occ.material.copy(m);
      occ.material.onBeforeCompile = m.onBeforeCompile;
      occ.material.customProgramCacheKey = m.customProgramCacheKey;
      occ.material.transparent = true;
      occ.material.opacity = 1;
      occ.material.depthWrite = true;
      occ.material.depthFunc = THREE.LessDepth;
      occ.material.needsUpdate = true;
      this._occSrc = m;
      this._occSrcVersion = m.version;
    }
  }

  _updateTongueAndJaw(dt, isAirborne, velocity) {
    // Airborne leash: a tongue stretched past maxAirTongueLen lets go and snaps home.
    if (isAirborne && Number.isFinite(this.maxAirTongueLen)) {
      const target = this.tonguePin.active || this.tonguePin.retracting ? this.tonguePin.worldAnchor
        : this.tongueAnim.active ? this.tongueAnim.worldTarget : null;
      const leash = this.maxAirTongueLen * (this.tongueAnim.active ? this.tongueAnim.leashMul : 1);
      if (target && this.bones.Jaw.getWorldPosition(_v2).distanceTo(target) > leash) {
        this._cancelDart();
        this.tongueAnim.active = false;
        this.tonguePin.active = false;
        this.tonguePin.retracting = false;
        this.tonguePin.extend = 0.0;
      }
    }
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
      this.tongueAnim.t += dt * (this.tongueAnim.hitFired ? 1 : this.tongueAnim.lashSpeed);
      const u = this.tongueAnim.t / this.tongueAnim.duration;
      activeWorldTarget = this.tongueAnim.worldTarget;

      // Timeline (of 0.72s): open 0.07s, lash out 0.11s, stick 0.07s, reel in 0.37s, close.
      if (u < 0.1) {
        const f = u / 0.1;
        animJaw = f * f * (3 - 2 * f);
        tongueExtend = 0.0;
      } else if (u < 0.25) {
        animJaw = 1.0;
        const f = (u - 0.1) / 0.15;
        tongueExtend = 1.0 - Math.pow(1.0 - f, 3);
      } else if (u < 0.35) {
        animJaw = 1.0;
        tongueExtend = 1.0;
        if (!this.tongueAnim.hitFired) {
          this.tongueAnim.hitFired = true;
          if (this.tongueAnim.onHit) this.tongueAnim.onHit(this.tongueAnim.worldTarget);
        }
      } else if (u < 0.86) {
        // Visible reel-in: eases in, travels steadily, settles into the mouth.
        const f = (u - 0.35) / 0.51;
        tongueExtend = 1.0 - f * f * (3 - 2 * f);
        animJaw = 1.0 - Math.max(0, (f - 0.7) / 0.3);
      } else if (u < 1.0) {
        tongueExtend = 0.0;
        animJaw = 0.0;
        if (!this.isBlinking && u < 0.91) this.blink();
      } else {
        this.tongueAnim.active = false;
      }
    } else if (this.armFlail > 0.05 && (!isAirborne || this.armFlailSpeed > 0.65)) {
      // Panicked open-mouth gasp while flailing on a sinking pad or in the water!
      animJaw = this.armFlail * (0.48 + 0.14 * Math.sin(this.flailPhase * 0.75));
    } else if (isAirborne && velocity.length() > 4.5) {
      animJaw = THREE.MathUtils.clamp((velocity.length() - 4.5) * 0.05, 0, 0.30);
    }

    const desiredJaw = Math.max(this.jawTarget, animJaw);
    this.jawOpen = THREE.MathUtils.lerp(this.jawOpen, desiredJaw, 1.0 - Math.exp(-30.0 * dt));

    const jawRad = THREE.MathUtils.degToRad(58.0) * this.jawOpen;
    this.bones.Jaw.quaternion.copy(this.jawRestQuat).multiply(
      _q1.setFromAxisAngle(_AXIS_X, jawRad)
    );
    this.bones.Jaw.updateMatrixWorld(true);

    const tongueOut = tongueExtend > 0.002 && !!activeWorldTarget;
    if (this.tongueMesh) {
      // Out: always pass the depth test but keep writing depth (see mouthOccluder).
      const tm = this.tongueMesh.material;
      const want = tongueOut ? THREE.AlwaysDepth : THREE.LessEqualDepth;
      if (tm.depthFunc !== want) tm.depthFunc = want;
    }
    this._syncMouthOccluder(tongueOut);
    if (tongueOut) {
      const localTarget = _localTarget.copy(activeWorldTarget);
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

      const pa = _pa, pb = _pb, segVec = _seg;
      let lastQuat = this.tongueTip.restQuat;

      // Local Y runs along the tongue. Plump its cross-section as it unfurls.
      const fullness = THREE.MathUtils.smoothstep(tongueExtend, 0, 1);
      const tipScale = 1 + 1.3 * fullness;
      const tipCapLen = Math.min(0.032 * tipScale, totalDist * 0.15);
      const shaftMax = Math.max(0.65, 1.0 - tipCapLen / totalDist);

      for (let i = 0; i < 8; i++) {
        const tA = (i / 7) * shaftMax;
        const tB = Math.min(1.0, tA + 0.08);
        evalBezier(tA, pa);
        evalBezier(tB, pb);
        segVec.subVectors(pb, pa);
        const len = Math.max(segVec.length(), 0.001);
        const dir = segVec.divideScalar(len);

        const entry = this.tongueBones[i];
        entry.bone.position.copy(pa);
        _q1.setFromUnitVectors(this.tongueRestDir, dir);
        entry.bone.quaternion.copy(_q1).multiply(entry.restQuat);
        entry.bone.scale.set(1 + 1.0 * fullness, 1, 1 + 1.35 * fullness);
        lastQuat = entry.bone.quaternion;
      }

      this.tongueTip.bone.position.copy(p2);
      this.tongueTip.bone.quaternion.copy(lastQuat);
      this.tongueTip.bone.scale.setScalar(tipScale);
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

  // ---- Slingshot "googly eye" bulge -------------------------------------------------
  _initGooglyEyes() {
    this.eyeCharge = 0;
    this.pullStrength = 0;
    this.dartTimer = 0;
    this.dartSide = 1;
    this.eyeChargeVel = 0;
    this.googly = [];
    this.root.updateMatrixWorld(true);
    const rootQ = this.root.getWorldQuaternion(new THREE.Quaternion());
    const sideBones = { L: ['Eye_L', 'Eyelid_Up_L', 'Eyelid_Low_L'], R: ['Eye_R', 'Eyelid_Up_R', 'Eyelid_Low_R'] };
    for (const side of ['L', 'R']) {
      const eyeBone = this.bones[`Eye_${side}`];
      if (!eyeBone) continue;
      let radius = 0.07;
      const mesh = this.root.getObjectByName(`Frog_Eye_${side}`);
      if (mesh?.geometry) {
        // Measure the posed eye in world space: compressed (quantized) geometry keeps its
        // real scale in the node transform, so the raw geometry bounds are far too big.
        const box = new THREE.Box3().setFromObject(mesh, true);
        const boneScale = eyeBone.getWorldScale(new THREE.Vector3()).x || 1;
        radius = box.getSize(new THREE.Vector3()).length() / (2 * Math.sqrt(3)) / boneScale;
      }
      // Frog-forward (+Z in model space) expressed in the eye bone's local frame.
      const boneQ = eyeBone.getWorldQuaternion(new THREE.Quaternion());
      const fwdLocal = new THREE.Vector3(0, 0, 1).applyQuaternion(rootQ).applyQuaternion(boneQ.invert()).normalize();

      const group = new THREE.Group();
      // Front cap only (faces +Z, rotated to frog-forward) so the back of the eye never pokes out.
      // Same size as the real eyeball so the (scaled) lids sit over it exactly as at rest.
      const scleraGeo = new THREE.SphereGeometry(radius * 0.995, 32, 24);
      const sclera = new THREE.Mesh(
        scleraGeo,
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25, transparent: true, opacity: 0 })
      );
      const pupil = new THREE.Mesh(
        new THREE.SphereGeometry(radius * 0.5, 20, 12),
        new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.15, transparent: true, opacity: 0 })
      );
      pupil.scale.set(1, 1, 0.35);
      group.add(sclera, pupil);
      group.visible = false;
      eyeBone.add(group);

      this.googly.push({
        bones: sideBones[side].map((n) => this.bones[n]).filter(Boolean),
        restScales: sideBones[side].map((n) => this.bones[n]?.scale.clone()).filter(Boolean),
        eyeBone, group, sclera, pupil, radius, fwdLocal,
        offset: new THREE.Vector3(), offsetVel: new THREE.Vector3(),
        prevPos: null, prevVel: new THREE.Vector3(),
      });
    }
  }

  /** 0..1 slingshot tension; drives how far the eyes bulge. */
  setPullStrength(t) {
    this.pullStrength = THREE.MathUtils.clamp(t, 0, 1);
  }

  _updateGooglyEyes(dt) {
    if (!this.googly?.length) return;
    // Springy charge so the bulge overshoots/pops when grabbed and released.
    const target = this.tonguePin.active ? Math.max(0.15, this.pullStrength) : 0;
    if (!this.tonguePin.active) this.pullStrength = 0;
    this.eyeChargeVel += ((target - this.eyeCharge) * 260 - this.eyeChargeVel * 18) * dt;
    this.eyeCharge = Math.max(0, this.eyeCharge + this.eyeChargeVel * dt);
    const c = this.eyeCharge;
    const show = Math.min(1, c * 4.0);
    // Near max pull: pupils nervously glance side to side.
    const frantic = THREE.MathUtils.smoothstep(this.pullStrength, 0.75, 0.95) * (this.tonguePin.active ? 1 : 0);
    this.dartTimer -= dt;
    if (frantic > 0 && this.dartTimer <= 0) {
      this.dartSide = -this.dartSide;
      this.dartTimer = 0.35 + Math.random() * 0.3;
    }

    for (const g of this.googly) {
      const s = 1 + 0.75 * c;
      g.bones.forEach((b, i) => b.scale.copy(g.restScales[i]).multiplyScalar(s));
      g.group.visible = show > 0.02;
      g.sclera.material.opacity = show;
      g.pupil.material.opacity = show;

      g.eyeBone.updateWorldMatrix(true, false);
      const center = g.eyeBone.getWorldPosition(_v1);
      const eyeQ = g.eyeBone.getWorldQuaternion(_q2);
      const fwd = _v2.copy(g.fwdLocal).applyQuaternion(eyeQ);
      const R = g.radius * s;

      // Eye's world acceleration -> pseudo-force on the loose pupil (inertia), plus gravity.
      if (!g.prevPos) g.prevPos = center.clone();
      const vel = _v3.subVectors(center, g.prevPos).divideScalar(Math.max(dt, 1e-4));
      const acc = _v4.subVectors(vel, g.prevVel).divideScalar(Math.max(dt, 1e-4));
      if (acc.length() > 400) acc.setLength(400);
      g.prevPos.copy(center);
      g.prevVel.copy(vel);

      const force = _v5.set(0, -9.8 * 2.0, 0).sub(acc.multiplyScalar(0.6));
      force.addScaledVector(fwd, -force.dot(fwd)); // keep in eye-face tangent plane
      // Unit-less offset (1 = rim of the eye face)
      g.offsetVel.addScaledVector(force, dt / Math.max(R, 1e-3) * 0.12);
      g.offsetVel.addScaledVector(g.offset, -14 * dt); // faint centering
      g.offsetVel.multiplyScalar(Math.exp(-2.5 * dt));
      g.offset.addScaledVector(g.offsetVel, dt);
      g.offset.addScaledVector(fwd, -g.offset.dot(fwd));
      if (frantic > 0) {
        // Snap toward a left/right target (frog-side axis), with a slight downward glare.
        const side = _v6.set(1, 0, 0).applyQuaternion(this.root.getWorldQuaternion(_q1)).multiplyScalar(this.dartSide * 0.5);
        side.y += 0.12; // glance up-and-around, nervous rather than glaring
        side.addScaledVector(fwd, -side.dot(fwd));
        const k = 1 - Math.exp(-9 * dt * frantic);
        g.offset.lerp(side, k);
        g.offsetVel.multiplyScalar(1 - k);
      }
      const maxO = 0.62;
      const len = g.offset.length();
      if (len > maxO) {
        const n = _v6.copy(g.offset).divideScalar(len);
        g.offset.copy(n).multiplyScalar(maxO);
        const vn = g.offsetVel.dot(n);
        if (vn > 0) g.offsetVel.addScaledVector(n, -1.6 * vn); // bouncy rattle off the rim
      }

      // Pupil rides the sclera surface.
      const dir = _v7.copy(fwd).add(g.offset).normalize();
      const worldPos = _v8.copy(center).addScaledVector(dir, R * 0.93);
      g.group.updateWorldMatrix(true, false);
      g.pupil.position.copy(g.group.worldToLocal(_pupilPos.copy(worldPos)));
      const localDir = _v9.copy(dir).applyQuaternion(g.group.getWorldQuaternion(_groupQ).invert());
      g.pupil.quaternion.setFromUnitVectors(_AXIS_Z, localDir.normalize());
    }
  }
}

/** Points per bug eaten (Blood Moon sky = 2); weight gained stays one bug's. */
FrogController.bugValue = 1;
FrogController.headScale = 1; // Big Heads: × head size, for every frog
