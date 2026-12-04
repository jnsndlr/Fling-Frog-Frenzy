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
    count: 6, scale: 2.0, speed: 7, rest: 5, mass: 0.15, yawOffset: 0,
    powerUp: null, // plain snack: mass only
  },
  // From bug-kit.glb: `node` picks the bug's root, `clip` its animation.
  bumblebee: { model: './bug-kit.glb', node: 'Bug_Bumblebee', clip: 'Bumblebee_Hover',
    count: 2, scale: 2, speed: 5, rest: 8, mass: 0.6,
    powerUp: { id: 'heavy', duration: 6 } },
  dragonfly: { model: './bug-kit.glb', node: 'Bug_Dragonfly', clip: 'Dragonfly_Hover',
    count: 2, scale: 2, speed: 12, rest: 2, mass: 0.225,
    powerUp: { id: 'padHopper', duration: 8 } }, // skims the water like the frog will
  ladybug: { model: './bug-kit.glb', node: 'Bug_Ladybug', clip: 'Ladybug_Hover',
    count: 2, scale: 2, speed: 7.5, rest: 6, mass: 0.15, trail: 'ember',
    powerUp: { id: 'fire', duration: 10 } }, // +2 burning power arrows
  mosquito: { model: './bug-kit.glb', node: 'Bug_Mosquito', clip: 'Mosquito_Hover',
    count: 3, scale: 2, speed: 9, rest: 3, mass: 0.045,
    powerUp: { id: 'slowMo', duration: 4 } },
  pondfly: { model: './bug-kit.glb', node: 'Bug_PondFly', clip: 'PondFly_Hover',
    count: 4, scale: 2, speed: 8, rest: 4, mass: 0.15, powerUp: null },
  sparklebug: { model: './bug-kit.glb', node: 'Bug_SparkleBug', clip: 'SparkleBug_Hover',
    count: 1, scale: 2, speed: 8, rest: 4, mass: 0.15, powerUp: null }, // plain snack; the lava-phase SPARKLEBUG event is SparkleEvent.js
  yellowjacket: { model: './meadow-bug-kit.glb', node: 'Bug_Yellowjacket', clip: 'Yellowjacket_Hover',
    count: 1, scale: 2, speed: 11, rest: 3, mass: 0.18, powerUp: null },
  jewelBeetle: { model: './meadow-bug-kit.glb', node: 'Bug_JewelBeetle', clip: 'JewelBeetle_Hover',
    count: 1, scale: 2, speed: 6, rest: 7, mass: 0.375, powerUp: null },
  hawkmoth: { model: './meadow-bug-kit.glb', node: 'Bug_Hawkmoth', clip: 'Hawkmoth_Hover',
    count: 1, scale: 2, speed: 10, rest: 3, mass: 0.27,
    powerUp: { id: 'longTongue', duration: 8 } }, // hawkmoths have famously long tongues
  cicada: { model: './meadow-bug-kit.glb', node: 'Bug_Cicada', clip: 'Cicada_Hover',
    count: 1, scale: 2, speed: 8, rest: 7, mass: 0.33, powerUp: null },
  monarch: { model: './meadow-bug-kit.glb', node: 'Bug_Monarch', clip: 'Monarch_Hover',
    count: 1, scale: 2, speed: 5, rest: 5, mass: 0.12,
    powerUp: { id: 'camo', duration: 8 } }, // monarchs taste bad: predators leave them alone
  lunaMoth: { model: './meadow-bug-kit.glb', node: 'Bug_LunaMoth', clip: 'LunaMoth_Hover',
    count: 1, scale: 2, speed: 6, rest: 6, mass: 0.18, powerUp: null },
};

/**
 * Power-ups: timed modifiers merged into `powerUps.mods`. Game code reads the mods.
 * Eating the same bug again stacks it (up to MAX_STACKS): each stack adds its full duration,
 * and numeric mods grow with diminishing returns (see `stackMod`).
 */
export const MAX_STACKS = 3;
export const POWER_UPS = {
  longTongue: { mods: { reachMul: 1.8 } },   // hawkmoth: tongue reaches farther
  heavy:      { mods: { massMul: 3 } },      // bumblebee: bugs eaten count for more mass
  slowMo:     { mods: { timeScale: 0.5 } },  // mosquito: whole game slows down
  fire:       { mods: {} },                  // ladybug: burning arrows past full pull (main.js)
  padHopper:  { mods: {} },                  // dragonfly: each stack = one skip off the water (main.js)
  bugMagnet:  { mods: { magnetRadius: 9 } }, // SPARKLEBUG event: nearby bugs get pulled to the frog
  camo:       { mods: {} },                  // monarch: bass and hawk ignore the frog (main.js)
};

/** Stack scaling: boosts add half their bonus per extra stack (3×→4×→5×); slowdowns deepen gently (0.5→0.41→0.33). */
function stackMod(v, stacks) {
  if (stacks <= 1) return v;
  return v >= 1 ? 1 + (v - 1) * (1 + 0.5 * (stacks - 1)) : Math.pow(v, 1 + 0.3 * (stacks - 1));
}

export class PowerUps {
  constructor() { this.active = new Map(); this.mods = PowerUps.base(); }
  static base() { return { reachMul: 1, massMul: 1, timeScale: 1, magnetRadius: 0 }; }

  /** Start a power-up, or add a stack (+duration, stronger) if already active. */
  grant({ id, duration }, ctx) {
    const def = POWER_UPS[id];
    if (!def) return console.warn('Unknown power-up', id);
    const cur = this.active.get(id);
    if (cur) {
      cur.stacks = Math.min(MAX_STACKS, cur.stacks + 1);
      cur.remaining = Math.min(cur.remaining + duration, duration * MAX_STACKS);
      cur.max = Math.max(cur.max, cur.remaining);
    } else {
      def.apply?.(ctx);
      this.active.set(id, { remaining: duration, max: duration, stacks: 1, ctx });
    }
    this._recompute();
  }

  stacks(id) { return this.active.get(id)?.stacks ?? 0; }

  /** Use up one stack (e.g. a pad-hopper skip). Removes the power-up at zero. */
  consume(id) {
    const p = this.active.get(id);
    if (!p) return false;
    if (--p.stacks <= 0) { POWER_UPS[id].remove?.(p.ctx); this.active.delete(id); }
    this._recompute();
    return true;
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
    for (const [id, p] of this.active) {
      for (const [k, v] of Object.entries(POWER_UPS[id].mods || {})) {
        if (k === 'magnetRadius') m[k] = Math.max(m[k], v * (1 + 0.35 * (p.stacks - 1)));
        else m[k] *= stackMod(v, p.stacks);
      }
    }
    this.mods = m;
  }
}
