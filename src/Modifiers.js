// ==============================================================================
// MODIFIERS — pond twists and Sky modifiers (docs/DESIGN.md "Replayability stack rank" #2, #5).
//
// A twist is a rule change for a whole match: gravity, pad size, more bugs, two hawks...
// Each one only edits KNOBS (plain numbers the game reads every frame), so turning twists on
// or off is just a recompute from the defaults: nothing has to be "undone". A twist that needs
// to build or tear something down (a second bass) also gets enter(ctx) / exit(ctx) hooks.
//
// The slot machine (Slot.js) picks the active set for every match; the Debug tab can toggle
// them live for testing. Online, the host's set wins (sent with 'start'); everyone applies it locally,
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
  current: 0,     // m/s of steady circulating current that carries every pad around the pond (Drifting Pads)
  whirlStorm: false, // whirlpools form every ~12-20 s instead of every 40-60 s
  snakeSwift: false, // the snake sets off the moment a frog touches the bank, and strikes fast
  noPuff: false,  // nobody can puff
  puffParty: false, // puffs last 4x, almost no cooldown, and a puffed frog floats and may fling
  heat: false,    // pads dry out and shrink over the round (to ~60%)
  hunger: 0,      // > 0: a frog that eats nothing for this many seconds loses a life (3 lives a round)
  payback: false, // a stomped frog sees a line to its stomper for 10 s
  bigHead: 1,     // × frog head size (and tongue reach)
  skittish: false, // bugs bolt away when a frog is close
  bugRain: false, // bursts of bugs drop onto random pads every ~20 s
  frozen: false,  // the water freezes: no drowning, ice slide, snow, and fish that crack through
  lava: false,    // the final round boils over into lava (Eruption.js); without it round 3 only boils
  // Sky (weather and light). At most one Sky is live (a combo sky is one); it also overlays the theme (Sky.js).
  sky: 'clear',   // which Sky look is on
  wind: 0,        // m/s of mean crosswind drift on frogs in flight (gusts add more)
  electric: false, // Electric Storm: lightning every ~8 s on a random pad; it burns for the round and kills what's on or near it
  storm: false,   // rain + lightning that strikes the leader's pad
  fogView: 0,     // > 0: edge arrows only for frogs within this many metres (Fog)
  sparkleMul: 1,  // sparklebugs per round (Golden Hour = 2, and earlier)
  bugValue: 1,    // each bug eaten counts this many (Blood Moon = 2)
  fury: 1,        // predators: idle/stalk times ÷ fury, telegraphs a touch faster (Blood Moon)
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
  { id: 'bugRain', name: 'Bug Rain', rarity: 'common', blurb: 'Bugs fall from the sky in bursts',
    apply: k => { k.bugRain = true; } },
  { id: 'skittish', name: 'Skittish Bugs', rarity: 'common', blurb: 'Bugs bolt if you linger',
    apply: k => { k.skittish = true; } },
  { id: 'drifting', name: 'Drifting Pads', rarity: 'common', blurb: 'A current carries the pads round the pond',
    apply: k => { k.current = 1.3; } },
  { id: 'whirlStorm', name: 'Whirlpool Storm', rarity: 'nasty', blurb: 'Whirlpools every few seconds',
    apply: k => { k.whirlStorm = true; } },
  { id: 'snakeParty', name: 'Snake Party', rarity: 'spicy', blurb: 'The snake is waiting in the grass. Right now.',
    excludes: ['peacefulPond'], notIn: [], apply: k => { k.snakeSwift = true; } },
  { id: 'noPuff', name: 'No Puff', rarity: 'spicy', blurb: 'Nobody can puff. Stomps always land.',
    excludes: ['puffParty'], notIn: ['toad', 'potato'], apply: k => { k.noPuff = true; } },
  { id: 'puffParty', name: 'Puff Party', rarity: 'common', blurb: 'Puffs last 4x. Puffed frogs float and still fling.',
    excludes: ['noPuff'], notIn: ['toad', 'potato'], apply: k => { k.puffParty = true; } },
  { id: 'frozenPond', name: 'Frozen Pond', rarity: 'nasty', blurb: 'Solid ice. Whirlpools and something below can break it.',
    excludes: ['heatwave', 'eruption', 'peacefulPond', 'doubleBass', 'electricStorm'],
    apply: k => { k.frozen = true; k.bassCount = 3; } },
  { id: 'hungry', name: 'Hungry', rarity: 'spicy', blurb: 'Eat or lose a life. 3 lives a round.',
    notIn: ['king', 'toad', 'stash', 'potato', 'rally'], apply: k => { k.hunger = 15; } },
  { id: 'payback', name: 'Payback', rarity: 'spicy', blurb: 'Stomped? A line leads you to the one who did it.',
    apply: k => { k.payback = true; } },
  { id: 'bigHeads', name: 'Big Heads', rarity: 'common', blurb: 'Enormous heads. Longer tongues.',
    apply: k => { k.bigHead = 1.7; } },
  { id: 'heatwave', name: 'Heatwave', rarity: 'spicy', blurb: 'The pads dry out and shrink',
    excludes: ['frozenPond', 'eruption', 'storm', 'electricStorm'], apply: k => { k.heat = true; } },
  { id: 'eruption', name: 'Eruption', rarity: 'nasty', blurb: 'The final round boils over into lava',
    excludes: ['heatwave', 'frozenPond'], notIn: ['rally'], apply: k => { k.lava = true; } }, // (a race over melting pads would be a lottery)
];

/**
 * Sky modifiers: weather and light for the whole match. Each one is a Sky reel result, and only
 * one can be live (they all clash with each other). Their look is an overlay on the pond theme
 * (SKY_LOOKS in Sky.js); their rules are knobs like the twists'.
 */
export const SKIES = [
  { id: 'night', name: 'Night', rarity: 'spicy', blurb: 'Moonlight. Bugs and eyes glow.',
    apply: k => { k.sky = 'night'; } },
  { id: 'fog', name: 'Fog', rarity: 'spicy', blurb: 'Pea soup. Watch for the hawk\'s shadow.',
    apply: k => { k.sky = 'fog'; k.fogView = 25; } },
  { id: 'wind', name: 'Wind', rarity: 'common', blurb: 'Gusts push you sideways mid-air',
    apply: k => { k.sky = 'wind'; k.wind = 3.2; } }, // ~1.8 m/s lulls to ~4.6 m/s gusts
  { id: 'storm', name: 'Thunderstorm', rarity: 'spicy', blurb: 'Rain soaks the pads. Lightning favours the leader.',
    ice: { name: 'Thundersnow', blurb: 'Heavy snow. Lightning favours the leader.' },
    apply: k => { k.sky = 'storm'; k.storm = true; k.weight *= 1.25; } },
  { id: 'electricStorm', name: 'Electric Storm', rarity: 'nasty', blurb: 'Lightning on random pads. They burn for good.',
    excludes: ['heatwave', 'frozenPond', 'peacefulPond'], apply: k => { k.sky = 'electricStorm'; k.storm = true; k.electric = true; k.weight *= 1.25; } },
  { id: 'goldenHour', name: 'Golden Hour', rarity: 'common', blurb: 'Warm light. Two sparklebugs a round.',
    apply: k => { k.sky = 'goldenHour'; k.sparkleMul = 2; } },
  { id: 'bloodMoon', name: 'Blood Moon', rarity: 'nasty', blurb: 'Angry predators. Every bug counts double.',
    excludes: ['peacefulPond'], apply: k => { k.sky = 'bloodMoon'; k.bugValue = 2; k.fury = 1.6; } },
];

/**
 * Combo skies: two or three of the skies above at once, still one Sky reel face. A combo runs every
 * part's rules and clashes with whatever any part clashes with; only its look is its own (Sky.js).
 * At most one time of day (night, goldenHour, bloodMoon) and one kind of lightning per combo.
 */
const COMBO_SKIES = [
  { id: 'foggyNight', name: 'Foggy Night', parts: ['night', 'fog'], rarity: 'nasty', blurb: 'Dark and thick. Follow the glow.' },
  { id: 'nightStorm', name: 'Night Storm', parts: ['night', 'storm'], rarity: 'nasty', blurb: 'Lightning in the dark, mostly for the leader' },
  { id: 'downpour', name: 'Downpour', parts: ['fog', 'storm'], rarity: 'nasty', blurb: 'Blinding rain, and lightning in it' },
  { id: 'squall', name: 'Squall', parts: ['wind', 'storm'], rarity: 'nasty', blurb: 'Gusts, soaked pads and lightning',
    ice: { name: 'Blizzard', blurb: 'Snow, lightning and gusts across the ice' } },
  { id: 'howlingNight', name: 'Howling Night', parts: ['night', 'wind'], rarity: 'spicy', blurb: 'Crosswind jumps in the dark' },
  { id: 'ghostWind', name: 'Ghost Wind', parts: ['fog', 'wind'], rarity: 'nasty', blurb: 'Drifting toward pads you can\'t see' },
  { id: 'mistyMorning', name: 'Misty Morning', parts: ['goldenHour', 'fog'], rarity: 'spicy', blurb: 'Two sparklebugs, hidden in the haze' },
  { id: 'harvestBreeze', name: 'Harvest Breeze', parts: ['goldenHour', 'wind'], rarity: 'spicy', blurb: 'Chase sparklebugs through the gusts' },
  { id: 'bloodStorm', name: 'Blood Storm', parts: ['bloodMoon', 'storm'], rarity: 'nasty', blurb: 'Double bugs, fury and lightning' },
  { id: 'wildfire', name: 'Wildfire', parts: ['electricStorm', 'wind'], rarity: 'nasty', blurb: 'Pads burn while gusts throw you' },
  { id: 'deadOfNight', name: 'Dead of Night', parts: ['night', 'fog', 'storm'], rarity: 'nasty', blurb: 'Dark, fog and lightning. All of it.' },
];
const BASE_SKY = new Map(SKIES.map(s => [s.id, s]));
for (const c of COMBO_SKIES) {
  c.apply = k => { for (const p of c.parts) BASE_SKY.get(p).apply(k); k.sky = c.id; };
  SKIES.push(c);
}
for (const s of SKIES) s.kind = 'sky';
for (const t of TWISTS) t.kind = 'twist';
/** Every modifier (Sky first, then twists): what the pickers list. */
export const MODIFIERS = [...SKIES, ...TWISTS];

const BY_ID = new Map(MODIFIERS.map(t => [t.id, t]));
export const twistById = id => BY_ID.get(id);
/** The single modifiers `id` is made of: a combo sky's parts, otherwise just itself. */
export const partsOf = id => BY_ID.get(id)?.parts ?? [id];
const excluded = (a, b) => !!(BY_ID.get(a)?.excludes?.includes(b) || BY_ID.get(b)?.excludes?.includes(a));

/** Does `id` clash with any twist in `ids`? (exclusions work both ways) */
export function clashes(id, ids) {
  const t = BY_ID.get(id);
  return ids.some(o => o !== id && ((t?.kind === 'sky' && BY_ID.get(o)?.kind === 'sky') // one sky at a time
    || partsOf(id).some(a => partsOf(o).some(b => excluded(a, b)))));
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
