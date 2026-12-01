import * as THREE from 'three';

/**
 * Bug type registry. Each entry = one model + a movement behavior + a power-up on eat.
 *
 * To add a new bug:
 *   1. Drop the .glb in the repo root.
 *   2. Add an entry below: { model, count, scale, speed, mass, behavior, behaviorOpts, powerUp }.
 *   3. If it needs new movement, add a function to BEHAVIORS; new effect → POWER_UPS.
 *
 * `yawOffset` corrects the model's forward axis (0 = model nose points +Z).
 */
export const BUG_TYPES = {
  fly: {
    model: './flying-bug.glb?v=1',
    count: 6, scale: 2.0, speed: 1.4, mass: 0.1, yawOffset: 0,
    behavior: 'wander',
    powerUp: null, // plain snack: mass only
  },
  // From bug-kit.glb: `node` picks the bug's root, `clip` its animation.
  bumblebee: { model: './bug-kit.glb?v=1', node: 'Bug_Bumblebee', clip: 'Bumblebee_Hover',
    count: 2, scale: 2, speed: 0.8, mass: 0.4, behavior: 'hover',
    powerUp: { id: 'heavy', duration: 6 } },
  dragonfly: { model: './bug-kit.glb?v=1', node: 'Bug_Dragonfly', clip: 'Dragonfly_Hover',
    count: 2, scale: 2, speed: 4.5, mass: 0.15, behavior: 'dart',
    powerUp: { id: 'superFling', duration: 8 } },
  ladybug: { model: './bug-kit.glb?v=1', node: 'Bug_Ladybug', clip: 'Ladybug_Hover',
    count: 2, scale: 2, speed: 1.0, mass: 0.1, behavior: 'orbit',
    powerUp: { id: 'longTongue', duration: 10 } },
  mosquito: { model: './bug-kit.glb?v=1', node: 'Bug_Mosquito', clip: 'Mosquito_Hover',
    count: 3, scale: 2, speed: 2.2, mass: 0.03, behavior: 'flee',
    powerUp: { id: 'slowMo', duration: 4 } },
  pondfly: { model: './bug-kit.glb?v=1', node: 'Bug_PondFly', clip: 'PondFly_Hover',
    count: 4, scale: 2, speed: 1.6, mass: 0.1, behavior: 'wander', powerUp: null },
  sparklebug: { model: './bug-kit.glb?v=1', node: 'Bug_SparkleBug', clip: 'SparkleBug_Hover',
    count: 1, scale: 2, speed: 2.5, mass: 0.2, behavior: 'flee',
    powerUp: { id: 'frenzy', duration: 6 } },
};

/**
 * Movement behaviors: (bug, ctx) => sets bug.target. Called every frame before steering.
 * ctx = { dt, t, opts, frogPos }. Steering/bobbing/facing are shared in Bugs.update.
 */
const _v = new THREE.Vector3();
function pickNear(b, r, opts) {
  const a = Math.random() * Math.PI * 2, d = Math.random() * r;
  b.target.set(b.home.x + Math.cos(a) * d,
    THREE.MathUtils.clamp(b.home.y + (Math.random() - 0.5), opts.heightMin, opts.heightMax),
    b.home.z + Math.sin(a) * d);
}
export const BEHAVIORS = {
  // Lazy meander around home.
  wander(b, { opts }) {
    if (b.mesh.position.distanceTo(b.target) < 0.3) pickNear(b, opts.wanderRadius, opts);
  },
  // Sit still, then zip to a far point.
  dart(b, { dt, opts }) {
    b.state.wait = (b.state.wait ?? 0) - dt;
    if (b.mesh.position.distanceTo(b.target) < 0.4) {
      if (b.state.wait > 0) { b.target.copy(b.mesh.position); return; }
      pickNear(b, opts.wanderRadius * 2, opts);
      b.state.wait = 0.8 + Math.random() * 1.5;
    }
  },
  // Circle the home point.
  orbit(b, { t }) {
    const r = b.state.r ??= 1 + Math.random() * 1.5;
    const w = b.state.w ??= (Math.random() < 0.5 ? -1 : 1) * (0.6 + Math.random() * 0.5);
    const a = t * w + b.phase;
    b.target.set(b.home.x + Math.cos(a) * r, b.home.y + Math.sin(t * 1.3 + b.phase) * 0.3, b.home.z + Math.sin(a) * r);
  },
  // Barely moves — an easy, slow target.
  hover(b, { opts }) {
    if (b.mesh.position.distanceTo(b.target) < 0.2) pickNear(b, 0.6, opts);
  },
  // Wanders, but bolts away when the frog gets close.
  flee(b, ctx) {
    const { frogPos, opts } = ctx;
    if (frogPos && b.mesh.position.distanceTo(frogPos) < opts.reach * 1.6) {
      _v.subVectors(b.mesh.position, frogPos).setY(0).setLength(3);
      b.target.copy(b.mesh.position).add(_v);
      b.target.y = THREE.MathUtils.clamp(b.target.y + 0.5, opts.heightMin, opts.heightMax);
      b.speedMul = 2;
    } else {
      b.speedMul = 1;
      BEHAVIORS.wander(b, ctx);
    }
  },
};

/**
 * Power-ups: timed modifiers merged into `powerUps.mods`. Game code reads the mods
 * (e.g. reachMul, flingMul). apply/remove are optional for side effects.
 */
export const POWER_UPS = {
  longTongue: { mods: { reachMul: 1.8 } },
  superFling: { mods: { flingMul: 1.5 } },
  heavy:      { mods: { massMul: 3 } },     // bugs eaten while active count triple
  slowMo:     { mods: { timeScale: 0.5 } },
  frenzy:     { mods: { reachMul: 1.5, flingMul: 1.3 } }, // rare sparkle bug
};

export class PowerUps {
  constructor() { this.active = new Map(); this.mods = PowerUps.base(); }
  static base() { return { reachMul: 1, flingMul: 1, massMul: 1, timeScale: 1 }; }

  /** Start (or refresh) a power-up. `ctx` is passed to optional apply/remove hooks. */
  grant({ id, duration }, ctx) {
    const def = POWER_UPS[id];
    if (!def) return console.warn('Unknown power-up', id);
    if (!this.active.has(id)) def.apply?.(ctx);
    this.active.set(id, { remaining: duration, ctx });
    this._recompute();
  }

  update(dt) {
    let changed = false;
    for (const [id, p] of this.active) {
      p.remaining -= dt;
      if (p.remaining <= 0) { POWER_UPS[id].remove?.(p.ctx); this.active.delete(id); changed = true; }
    }
    if (changed) this._recompute();
  }

  _recompute() {
    const m = PowerUps.base();
    for (const id of this.active.keys()) {
      for (const [k, v] of Object.entries(POWER_UPS[id].mods || {})) m[k] *= v;
    }
    this.mods = m;
  }
}
