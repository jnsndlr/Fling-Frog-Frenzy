/**
 * Bug type registry. Each entry = one model + flight and rest timing + a power-up on eat.
 *
 * To add a new bug:
 *   1. Drop the .glb in the repo root.
 *   2. Add an entry below: { model, count, scale, speed (m/s), rest (seconds), mass, powerUp }.
 *   3. Register new effects in POWER_UPS.
 *
 * `yawOffset` corrects the model's forward axis (0 = model nose points +Z).
 */
export const BUG_TYPES = {
  fly: {
    model: './flying-bug.glb',
    count: 6, scale: 2.0, speed: 7, rest: 5, mass: 0.1, yawOffset: 0,
    powerUp: null, // plain snack: mass only
  },
  // From bug-kit.glb: `node` picks the bug's root, `clip` its animation.
  bumblebee: { model: './bug-kit.glb', node: 'Bug_Bumblebee', clip: 'Bumblebee_Hover',
    count: 2, scale: 2, speed: 5, rest: 8, mass: 0.4,
    powerUp: { id: 'heavy', duration: 6 } },
  dragonfly: { model: './bug-kit.glb', node: 'Bug_Dragonfly', clip: 'Dragonfly_Hover',
    count: 2, scale: 2, speed: 12, rest: 2, mass: 0.15,
    powerUp: { id: 'superFling', duration: 8 } },
  ladybug: { model: './bug-kit.glb', node: 'Bug_Ladybug', clip: 'Ladybug_Hover',
    count: 2, scale: 2, speed: 7.5, rest: 6, mass: 0.1, trail: 'ember',
    powerUp: { id: 'fire', duration: 10 } }, // +2 burning power arrows
  mosquito: { model: './bug-kit.glb', node: 'Bug_Mosquito', clip: 'Mosquito_Hover',
    count: 3, scale: 2, speed: 9, rest: 3, mass: 0.03,
    powerUp: { id: 'slowMo', duration: 4 } },
  pondfly: { model: './bug-kit.glb', node: 'Bug_PondFly', clip: 'PondFly_Hover',
    count: 4, scale: 2, speed: 8, rest: 4, mass: 0.1, powerUp: null },
  sparklebug: { model: './bug-kit.glb', node: 'Bug_SparkleBug', clip: 'SparkleBug_Hover',
    count: 1, scale: 2, speed: 11, rest: 1, mass: 0.2, trail: 'sparkle',
    powerUp: { id: 'frenzy', duration: 6 } },
  yellowjacket: { model: './meadow-bug-kit.glb', node: 'Bug_Yellowjacket', clip: 'Yellowjacket_Hover',
    count: 1, scale: 2, speed: 11, rest: 3, mass: 0.12, powerUp: null },
  jewelBeetle: { model: './meadow-bug-kit.glb', node: 'Bug_JewelBeetle', clip: 'JewelBeetle_Hover',
    count: 1, scale: 2, speed: 6, rest: 7, mass: 0.25, powerUp: null },
  hawkmoth: { model: './meadow-bug-kit.glb', node: 'Bug_Hawkmoth', clip: 'Hawkmoth_Hover',
    count: 1, scale: 2, speed: 10, rest: 3, mass: 0.18, powerUp: null },
  cicada: { model: './meadow-bug-kit.glb', node: 'Bug_Cicada', clip: 'Cicada_Hover',
    count: 1, scale: 2, speed: 8, rest: 7, mass: 0.22, powerUp: null },
  monarch: { model: './meadow-bug-kit.glb', node: 'Bug_Monarch', clip: 'Monarch_Hover',
    count: 1, scale: 2, speed: 5, rest: 5, mass: 0.08, powerUp: null },
  lunaMoth: { model: './meadow-bug-kit.glb', node: 'Bug_LunaMoth', clip: 'LunaMoth_Hover',
    count: 1, scale: 2, speed: 6, rest: 6, mass: 0.12, powerUp: null },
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
  fire:       { mods: {} },             // ladybug: 2 burning arrows past full pull (main.js)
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
