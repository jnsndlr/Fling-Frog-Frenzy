// ==============================================================================
// MODIFIERS — pond twists (docs/DESIGN.md "Replayability stack rank" #2).
//
// A twist is a rule change for a whole match: gravity, pad size, more bugs, two hawks...
// Each one only edits KNOBS (plain numbers the game reads every frame), so turning twists on
// or off is just a recompute from the defaults: nothing has to be "undone". A twist that needs
// to build or tear something down (a second bass) also gets enter(ctx) / exit(ctx) hooks.
//
// The slot machine (#1) will pick the active set; until then it comes from the Debug tab or
// Round Setup. Online, the host's set wins (sent with 'start'); everyone applies it locally,
// so the player, the bots and every friend's frog play by the same rules.
//
// Adding a twist: append to TWISTS with { id, name, rarity, blurb, apply(k), excludes? }.
// `rarity` drives the slot's payout later: common ×1, spicy ×1.5, nasty ×2 (RARITY below).
// ==============================================================================

export const RARITY = {
  common: { label: 'Common', payout: 1 },
  spicy:  { label: 'Spicy',  payout: 1.5 },
  nasty:  { label: 'Nasty',  payout: 2 },
};

/** Knob defaults: a match with no twists. Game code reads `twists.k`. */
export const KNOB_DEFAULTS = Object.freeze({
  gravity: 1,     // × gravity in flight (player and bots)
  airtime: 1,     // × hop airtime; hop distance is kept, so the frog hangs longer (or snaps down)
  bounce: 0,      // landing on a pad rebounds the frog up at this share of its fall speed
  padSize: 1,     // × every pad's radius (and buoyancy, scaled linearly)
  bugMul: 1,      // × how many of each bug are in the pond (not the sparklebug)
  frenzy: false,  // every bug grants a power-up (plain ones grant a random one)
  bassCount: 1,   // how many bass hunt the pond
  hawkCount: 1,   // how many hawks hunt the pond
  predators: true, // false: no bass, hawk or snake at all
  hitShare: 0,    // a stomp takes at least this share of the bugs still in the mouth
  weight: 1,      // × how heavily frogs press on pads (sinking)
});

export const TWISTS = [
  { id: 'lowGravity', name: 'Low Gravity', rarity: 'common', blurb: 'Floaty hops, long hang time',
    excludes: ['heavyGravity'], apply: k => { k.gravity *= 0.7; k.airtime *= 1.4; } },
  { id: 'heavyGravity', name: 'Heavy Gravity', rarity: 'spicy', blurb: 'Short, punchy hops',
    excludes: ['lowGravity'], apply: k => { k.gravity *= 1.5; k.airtime *= 0.75; } },
  { id: 'bouncyPads', name: 'Bouncy Pads', rarity: 'common', blurb: 'Every pad is a trampoline',
    apply: k => { k.bounce = 0.6; } },
  { id: 'tinyPads', name: 'Tiny Pads', rarity: 'spicy', blurb: 'Pads shrink to two-thirds',
    apply: k => { k.padSize *= 0.68; } },
  { id: 'swarm', name: 'Swarm', rarity: 'common', blurb: 'Three times the bugs',
    apply: k => { k.bugMul = 3; } },
  { id: 'powerFrenzy', name: 'Power-up Frenzy', rarity: 'common', blurb: 'Every bug is a power-up',
    apply: k => { k.frenzy = true; } },
  { id: 'doubleBass', name: 'Double Bass', rarity: 'nasty', blurb: 'Two bass in the deep',
    excludes: ['peacefulPond'], apply: k => { k.bassCount = 2; } },
  { id: 'hawkSeason', name: 'Hawk Season', rarity: 'nasty', blurb: 'Two hawks in the sky',
    excludes: ['peacefulPond'], apply: k => { k.hawkCount = 2; } },
  { id: 'peacefulPond', name: 'Peaceful Pond', rarity: 'common', blurb: 'No predators. Just frogs.',
    excludes: ['doubleBass', 'hawkSeason'], apply: k => { k.predators = false; k.bassCount = 0; k.hawkCount = 0; } },
  { id: 'glassJaw', name: 'Glass Jaw', rarity: 'spicy', blurb: 'Stomps knock out half your mouthful',
    apply: k => { k.hitShare = 0.5; } },
  { id: 'fatFrogs', name: 'Fat Frogs', rarity: 'spicy', blurb: 'Frogs weigh double on pads',
    apply: k => { k.weight *= 2; } },
];

const BY_ID = new Map(TWISTS.map(t => [t.id, t]));
export const twistById = id => BY_ID.get(id);

/** Does `id` clash with any twist in `ids`? (exclusions work both ways) */
export function clashes(id, ids) {
  const t = BY_ID.get(id);
  return ids.some(o => o !== id && (t?.excludes?.includes(o) || BY_ID.get(o)?.excludes?.includes(id)));
}

/**
 * The live twist set. `k` is recomputed from KNOB_DEFAULTS on every change.
 * `ctx` is whatever enter/exit hooks need (main.js sets it once); onChange runs after every change.
 */
export class Twists {
  constructor() {
    this.ids = [];
    this.k = { ...KNOB_DEFAULTS };
    this.ctx = null;
    this.onChange = null;
  }

  has(id) { return this.ids.includes(id); }

  /** Replace the active set (unknown ids dropped, later clashing ones dropped). Returns the set kept. */
  set(ids) {
    const next = [];
    for (const id of ids ?? []) if (BY_ID.has(id) && !next.includes(id) && !clashes(id, next)) next.push(id);
    const gone = this.ids.filter(id => !next.includes(id)), added = next.filter(id => !this.ids.includes(id));
    if (!gone.length && !added.length) return this.ids;
    for (const id of gone) BY_ID.get(id).exit?.(this.ctx);
    this.ids = next;
    const k = { ...KNOB_DEFAULTS };
    for (const id of next) BY_ID.get(id).apply?.(k);
    this.k = k;
    for (const id of added) BY_ID.get(id).enter?.(this.ctx);
    this.onChange?.(this);
    return this.ids;
  }

  /** Turn one twist on or off. Turning on drops anything it clashes with. */
  toggle(id, on = !this.has(id)) {
    return this.set(on ? [...this.ids.filter(o => !clashes(id, [o])), id] : this.ids.filter(o => o !== id));
  }
}

export const twists = new Twists();
if (typeof window !== 'undefined') window.__twists = twists;
