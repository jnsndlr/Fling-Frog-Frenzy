import * as THREE from 'three';

// ==============================================================================
// Snake — third enemy, lives in the bank grass. The bass punishes loitering on a pad;
// the snake punishes loitering on the shore.
//
//   hide    — out of sight in the reeds. Each frog's time standing on the bank is counted.
//   warn    — a frog has stood on the bank too long: the snake slithers down through the grass
//             toward it, low, the reeds parting around it. Leave the shore and it turns back.
//   pause   — stops a lunge-length short and rears up out of the reeds, mouth opening.
//   strike  — lunges down onto the frog, jaws wide.
//   hold    — jaw snaps shut on the frog (eaten → respawn), a beat with it in its mouth.
//   retreat — slides back up the bank into the grass and is gone.
//
// Model: snake.glb (Meshy "long snake, open mouth"; faces +Z, rigged, NO clips, so the slither
// and jaw are posed procedurally). 1.6 × 1.7 × 17.9 m unscaled. Spine runs from the middle
// (Bone_000, z ≈ 1) to the head (Bone_009 … Bone_001, z ≈ 8) and the tail (Bone_021 … Bone_010).
// Jaw: lower Bone_023 (tip Bone_022), upper/snout Bone_025 (tip Bone_024). Mouth modelled open.
// ==============================================================================

export const SNAKE_TUNE = {
  scale: 0.75,          // ~13 m long, head ~1.3 m: big enough to swallow a frog whole
  shoreLimit: 2.5,      // s a frog may stand on the bank before the snake sets off for it
  approach: 1.6,        // s slithering down through the grass toward it (visible, reeds parting)
  approachFrom: 17,     // m up the bank it sets off from
  pause: 0.7,           // s reared up, a lunge-length away, before it strikes
  strike: 0.28,         // s lunge
  lunge: 6,             // m the head travels during the lunge
  hold: 0.35,
  retreat: 0.9,
  cooldown: 3,          // s after a strike before it can come again
  slitherAmp: 0.13,     // rad per spine bone, lateral wave
  slitherRate: 2.2,     // waves/s
  jawOpen: 0.45,        // rad extra gape on the lunge
  jawShut: 0.55,        // rad past the (open) rest pose when it bites
  rear: 1.1,            // rad the neck lifts the head up out of the reeds before it strikes down
};
const T = SNAKE_TUNE;
const HEAD = ['Bone_009', 'Bone_008', 'Bone_007', 'Bone_006', 'Bone_005', 'Bone_004', 'Bone_003', 'Bone_002', 'Bone_001'];
const TAIL = ['Bone_021', 'Bone_020', 'Bone_019', 'Bone_018', 'Bone_017', 'Bone_016', 'Bone_015', 'Bone_014', 'Bone_013', 'Bone_012', 'Bone_011'];
const MARSH_RIG = {
  spine: [...HEAD].reverse().concat(TAIL), neck: ['Bone_006', 'Bone_005'], skull: 'Bone_003',
  jawLo: 'Bone_023', jawHi: 'Bone_025', lipLo: 'Bone_022', lipHi: 'Bone_024',
  mouth: new THREE.Vector3(-0.35, 0.85, 8.6), scaleFactor: 1, jawOffset: 0,
};
// Bite drives Spine_17 (the last neck joint) and Mandible. The other joints carry the slither and rear.
const LAVA_RIG = {
  spine: ['Skull', ...Array.from({ length: 17 }, (_, i) => 'Spine_' + String(16 - i).padStart(2, '0'))],
  neck: ['Spine_14', 'Spine_15'], skull: 'Skull', jawLo: 'Mandible',
  lipLo: 'LowerLip', lipHi: 'UpperLip', mouth: new THREE.Vector3(0, 0.78, 6.35),
  scaleFactor: 1.38, jawOffset: -0.45, glow: 0.7,
};
// Landmarks in the 60 fps Bite action, mapped to each gameplay phase even if its duration is tuned.
const BITE_READY = 18 / 60, BITE_CONTACT = 32 / 60, BITE_HELD = 46 / 60;
const smooth = k => { k = THREE.MathUtils.clamp(k, 0, 1); return k * k * (3 - 2 * k); };
const lerp = THREE.MathUtils.lerp;
const AXIS_Y = new THREE.Vector3(0, 1, 0), AXIS_X = new THREE.Vector3(1, 0, 0);

export class Snake {
  constructor(gltf, pond, reeds, lavaGltf = null) {
    this.pond = pond;
    this.reeds = reeds;
    this.root = new THREE.Group();
    this.root.rotation.order = 'YXZ';
    this.root.visible = false;
    this.state = 'hide';
    this.marsh = this._skin(gltf, MARSH_RIG);
    this.lava = lavaGltf ? this._skin(lavaGltf, LAVA_RIG) : null;
    this.setLava(false);
    this.t = 0;
    this.cool = 0;
    this.wave = 0;
    this.prey = null;          // the frog state being hunted
    this.dir = new THREE.Vector3();
    this.at = new THREE.Vector3(); // where the frog was when the strike was called

    // Reed pushers (frog-shaped: pos/vel/isAirborne/eaten) at the head and along the neck,
    // so the reeds part around it like around a frog. eaten = hidden.
    this.pushers = [0, 1].map(() => ({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), isAirborne: false, inWater: false, eaten: true }));

    this.onEat = null;         // (frogState) jaw shut on the frog
    this.onWarn = null;        // (frogState, seconds)
    this.onDone = null;        // () back in the grass
  }

  _skin({ scene: model, animations }, spec) {
    model.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.frustumCulled = false;
      if (spec.glow && o.material.map) {
        o.material.emissiveMap = o.material.map;
        o.material.emissive.set(0xffffff);
        o.material.emissiveIntensity = spec.glow;
      }
    });
    model.visible = false;
    this.root.add(model);
    model.updateMatrixWorld(true);
    const rootInv = model.getWorldQuaternion(new THREE.Quaternion()).invert();
    const bone = name => model.getObjectByName(name);
    const joint = name => {
      const b = bone(name);
      const w = b.getWorldQuaternion(new THREE.Quaternion()).premultiply(rootInv);
      return { b, rest: b.quaternion.clone(), w, wInv: w.clone().invert() };
    };
    const clip = animations?.find(a => a.name === 'Bite');
    const bite = clip ? new THREE.AnimationMixer(model).clipAction(clip) : null;
    if (bite) {
      bite.play();
      bite.paused = true; // The attack state sets the action time before placing the mouth.
    }
    return {
      bite,
      model, spec, spine: spec.spine.map(joint), neck: spec.neck.map(joint), skull: joint(spec.skull),
      jawLo: joint(spec.jawLo), jawHi: spec.jawHi && joint(spec.jawHi),
      lipLo: bone(spec.lipLo), lipHi: bone(spec.lipHi),
    };
  }

  // The theme is sampled every frame. Finish a visible attack with the skin that started it.
  setLava(on) {
    const skin = on && this.lava ? this.lava : this.marsh;
    if (this.state !== 'hide' || this.skin === skin) return;
    if (this.skin) this.skin.model.visible = false;
    this.skin = skin;
    skin.model.visible = true;
    this.root.scale.setScalar(T.scale * skin.spec.scaleFactor);
  }

  /**
   * frogs: [{ st, safe }] — every frog (player and bots). st.onShore / isAirborne / eaten are read;
   * st.shoreT is kept here (time standing on the bank).
   */
  update(dt, frogs) {
    this.t += dt;
    for (const f of frogs) {
      const st = f.st;
      st.shoreT = st.onShore && !st.onIce && !st.isAirborne && !st.eaten && !st.inWater && !f.safe ? (st.shoreT ?? 0) + dt : 0;
    }
    switch (this.state) {
      case 'hide': {
        this.cool -= dt;
        if (this.cool > 0) break;
        let best = null;
        for (const f of frogs) if (f.st.shoreT > T.shoreLimit && (!best || f.st.shoreT > best.shoreT)) best = f.st;
        if (best) {
          this.prey = best;
          this.at.copy(best.pos);
          // Comes straight down the bank at it: along the outward radial, reversed.
          this.dir.set(best.pos.x, 0, best.pos.z).normalize().negate();
          this.back = T.approachFrom;
          this.root.visible = true;
          this._pose(0, 0, 0, 0.12);
          this._place(this.back, -0.8);
          this._go('warn');
          this.onWarn?.(best, T.approach + T.pause);
        }
        break;
      }
      case 'warn': {
        // Approach: slithers down through the grass toward the frog, low, the reeds parting
        // around it, and stops a lunge-length short.
        const st = this.prey;
        if (!st.onShore || st.eaten) { this._retreat(); break; }
        this.at.copy(st.pos);
        const k = this.t / T.approach;
        this.back = lerp(T.approachFrom, T.lunge, 1 - (1 - Math.min(k, 1)) ** 2);   // eases in to the stop
        this._pose(dt, lerp(1.6, 0.5, smooth(k)), 0, 0.12);
        this._place(this.back, lerp(-0.8, 0, smooth(k * 3)));
        // The reeds thrash along the whole body as it goes (the frog-style pushers only cover the head).
        this.rustleT = (this.rustleT ?? 0) - dt;
        if (this.rustleT <= 0 && this.reeds) {
          this.rustleT = 0.06;
          const along = 2 + ((this.rustleI = ((this.rustleI ?? 0) + 1) % 4)) * 2.2;   // m back from the head
          const side = Math.sin(this.wave + along) * 0.6;
          this.reeds.shove(this.mouth.x - this.dir.x * along - this.dir.z * side, this.mouth.z - this.dir.z * along + this.dir.x * side,
            0.7, 7, this.dir.x * 5, this.dir.z * 5);
        }
        if (this.t >= T.approach) this._go('pause');
        break;
      }
      case 'pause': {
        // Rears up out of the reeds, head level and swaying slightly, mouth opening: the last warning.
        const st = this.prey;
        if (!st.onShore || st.eaten) { this._retreat(); break; }
        this.at.copy(st.pos);
        const k = this.t / T.pause;
        this._pose(dt, 0.15, T.jawOpen * 0.5 * smooth(k * 2), lerp(0.12, 1, smooth(k * 2.2)), BITE_READY * Math.min(k, 1));
        this._place(T.lunge, 0);
        if (this.t >= T.pause) this._go('strike');
        break;
      }
      case 'strike': {
        // Lunges down onto the frog's spot, jaws wide.
        const k = this.t / T.strike, e = smooth(k);
        this._pose(dt, 1.2, lerp(T.jawOpen * 0.5, T.jawOpen, smooth(k * 2)), 1 - e,
          lerp(BITE_READY, BITE_CONTACT, Math.min(k, 1)));
        this._place(T.lunge * (1 - e), 0);
        const st = this.prey;
        if (this.t >= T.strike) {
          if (st.onShore && !st.eaten && st.pos.distanceTo(this.at) < 2.5) this.onEat?.(st);
          this.back = 0;
          this._go('hold');
        }
        break;
      }
      case 'hold': {
        this._pose(dt, 0.6, lerp(T.jawOpen, -T.jawShut, smooth(this.t / 0.08)), 0.25 * smooth(this.t / T.hold),
          lerp(BITE_CONTACT, BITE_HELD, Math.min(this.t / T.hold, 1)));
        this._place(0, 0);
        if (this.t >= T.hold) this._retreat();
        break;
      }
      case 'retreat': {
        const k = smooth(this.t / T.retreat);
        this._pose(dt, -1.4, -T.jawShut * (1 - k), 0.25 * (1 - k), lerp(this.biteFrom, this.biteTo, k));
        this._place(this.back + k * T.lunge * 1.4, -1.6 * k);
        this._part(dt);
        if (this.t >= T.retreat) {
          this.root.visible = false;
          for (const p of this.pushers) p.eaten = true;
          this.cool = T.cooldown;
          this.prey = null;
          this._go('hide');
          this.onDone?.();
        }
        break;
      }
    }
  }

  /** Place the body so the mouth is `back` m up the bank from the frog's spot and `dy` m below the ground. */
  _place(back, dy) {
    const mouth = this.skin.spec.mouth, s = this.root.scale.x, yaw = Math.atan2(this.dir.x, this.dir.z);
    const mx = this.at.x - this.dir.x * back, mz = this.at.z - this.dir.z * back;
    // Lie along the slope: ground under the mouth and ~half a body length back up the bank.
    const L = mouth.z * s;
    const g0 = this.pond.groundAt(mx, mz) ?? this.pond.waterLevel;
    const g1 = this.pond.groundAt(mx - this.dir.x * L, mz - this.dir.z * L) ?? g0;
    const pitch = Math.atan2(g1 - g0, L);
    this.root.rotation.set(pitch, yaw, 0);
    this.root.updateMatrix();
    _v.copy(mouth).multiplyScalar(s).applyEuler(this.root.rotation);
    this.root.position.set(mx - _v.x, g0 + dy + 0.05 - (_v.y - mouth.y * s), mz - _v.z);
    // Rearing moves the real mouth: slide the body so the mouth (between the lip bones) is on the spot.
    this.root.updateMatrixWorld(true);
    const lo = this.skin.lipLo.getWorldPosition(_v), hi = this.skin.lipHi.getWorldPosition(_v2);
    this.root.position.x += mx - (lo.x + hi.x) / 2;
    this.root.position.z += mz - (lo.z + hi.z) / 2;
    this.mouth = _m.set(mx, (lo.y + hi.y) / 2, mz);
    const neck = this.skin.neck[0].b.getWorldPosition(_v);
    this.pushers[0].pos.set(mx, g0, mz);
    this.pushers[1].pos.set((mx + neck.x) / 2, g0, (mz + neck.z) / 2);
    for (const p of this.pushers) p.eaten = !this.root.visible;
  }

  /** The reeds part around the head as it moves through them. */
  _part(dt) {
    this.partT = (this.partT ?? 0) - dt;
    if (this.partT > 0 || !this.reeds) return;
    this.partT = 0.05;
    this.reeds.shove(this.mouth.x, this.mouth.z, 1.0, 10, this.dir.x * 8, this.dir.z * 8);
  }

  /** Slither (travelling lateral wave, `speed` sets its direction/rate) and jaw (rad past rest, + = wider). */
  _pose(dt, speed, jaw, rear = 0, biteTime = 0) {
    this.wave += dt * T.slitherRate * Math.PI * 2 * speed;
    const skin = this.skin;
    for (let i = 0; i < skin.spine.length; i++) {
      const a = Math.sin(this.wave + i * 0.6) * T.slitherAmp * (i < 3 ? 0.35 : 1);
      _set(skin.spine[i], AXIS_Y, a);
    }
    for (const j of skin.neck) _set(j, AXIS_X, -T.rear * 0.5 * rear, true);
    _set(skin.skull, AXIS_X, T.rear * 0.75 * rear, true);
    if (skin.bite) {
      skin.bite.time = biteTime;
      skin.bite.getMixer().update(0);
    } else {
      _set(skin.jawLo, AXIS_X, jaw + skin.spec.jawOffset);
      if (skin.jawHi) _set(skin.jawHi, AXIS_X, -jaw * 0.35);
    }
  }

  /** Release after a bite, or unwind the wind-up if the frog escaped. */
  _retreat() {
    this.biteFrom = this.skin.bite?.time ?? 0;
    this.biteTo = this.state === 'hold' ? (this.skin.bite?.getClip().duration ?? 0) : 0;
    if (this.state === 'pause') this.back = T.lunge;
    this._go('retreat');
  }

  _go(s) { this.state = s; this.t = 0; }
}

/** Model-space rotation on a bone: local = rest · (W⁻¹ · D · W). `add` stacks it on the current pose. */
function _set(j, axis, a, add = false) {
  _q.setFromAxisAngle(axis, a);
  _q2.copy(j.wInv).multiply(_q).multiply(j.w);
  if (add) j.b.quaternion.multiply(_q2);
  else j.b.quaternion.copy(j.rest).multiply(_q2);
}
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _m = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
