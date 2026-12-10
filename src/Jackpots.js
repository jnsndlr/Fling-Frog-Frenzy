// ==============================================================================
// JACKPOTS — named slot combos (docs/DESIGN.md "Replayability stack rank" #7).
// When the slot's reels land on one of these Sky + Twist pairs, the slot shows a big title card,
// plays the jackpot fanfare, and the match's coin multiplier gets the jackpot's `bonus` on top
// of the rarity payout. Hunting them is what hold-and-respin is for.
//
// Every jackpot the player has landed is saved (localStorage 'jackpots': id -> times landed),
// so achievements (#8) can unlock hats and skins from them later.
//
// Two kinds: a friendly combo is a JACKPOT; one with `hard: true` is HAZARD PAY (a combo that is
// hard on you, so it pays more). Same bonus coins, different card.
// Adding one: append { id, name, sky, twist, bonus, blurb, say, hard? }. `sky` / `twist` are ids from
// Modifiers.js ('clear' for no Sky). `mode` (optional) joins in when the Mode reel spins; a
// jackpot without one lands in any mode. `say` is the narrator's line: it plays once the take
// is recorded as voice/doc3-jp-<id>-1.mp3 and listed in voiceLines.js (key 'jp-<id>').
// ==============================================================================

export const JACKPOTS = [
  { id: 'nightmarePond', name: 'Nightmare Pond', sky: 'foggyNight', twist: 'hawkSeason', bonus: 1, hard: true,
    blurb: 'Two hawks, fog and no light to see them by', say: '[hushed, ominous] Night falls. And two hawks are hungry. Nightmare Pond.' },
  { id: 'somethingInTheWater', name: 'Something in the Water', sky: 'fog', twist: 'doubleBass', bonus: 1, hard: true,
    blurb: 'You can\'t see them. They can see you.', say: '[uneasy] Thick fog... and two bass below. There\'s something in the water.' },
  { id: 'blownAway', name: 'Blown Away', sky: 'wind', twist: 'lowGravity', bonus: 0.5,
    blurb: 'Floaty frogs in a gale', say: '[delighted] Low gravity in a gale. Hold on to your hats. Blown away!' },
  { id: 'frogFondue', name: 'Frog Fondue', sky: 'goldenHour', twist: 'eruption', bonus: 1, hard: true,
    blurb: 'A lovely sunset. Then the lava.', say: '[cheerful, then grim] A golden evening by the pond. Followed by molten rock. Frog fondue.' },
  { id: 'pondpocalypse', name: 'Pond-pocalypse', sky: 'bloodMoon', twist: 'eruption', bonus: 1.5, hard: true,
    blurb: 'Blood moon over a lava lake', say: '[awed, dramatic] A blood moon. A volcano. This is the Pond-pocalypse.' },
  { id: 'bloodbath', name: 'Bloodbath', sky: 'bloodMoon', twist: 'glassJaw', bonus: 1, hard: true,
    blurb: 'Every stomp knocks out half a mouthful', say: '[grim] Blood moon. Glass jaws. It\'s going to be a bloodbath.' },
  { id: 'soggyBottoms', name: 'Soggy Bottoms', sky: 'storm', twist: 'fatFrogs', bonus: 0.5,
    blurb: 'Waterlogged pads, heavyset frogs', say: '[amused] Rain-soaked pads. Very heavy frogs. Soggy bottoms all round.' },
  { id: 'powerSurge', name: 'Power Surge', sky: 'storm', twist: 'powerFrenzy', bonus: 0.5,
    blurb: 'Lightning outside, power-ups inside', say: '[excited] Lightning in the sky, power in every bug. Power surge!' },
  { id: 'fireflyFestival', name: 'Firefly Festival', sky: 'night', twist: 'swarm', bonus: 0.5,
    blurb: 'A night sky full of glowing snacks', say: '[warm, wondering] A summer night, and the air is full of glowing bugs. A firefly festival.' },
  { id: 'lazySunday', name: 'Lazy Sunday', sky: 'goldenHour', twist: 'peacefulPond', bonus: 0.5,
    blurb: 'No predators, warm light, just frogs', say: '[relaxed, content] No hawks. No bass. Just warm light and frogs. A lazy Sunday.' },
  { id: 'lostAtSea', name: 'Lost at Sea', sky: 'fog', twist: 'tinyPads', bonus: 1, hard: true,
    blurb: 'Tiny pads you can barely see', say: '[worried] Tiny pads, lost in the fog. Good luck finding one. Lost at sea.' },
  { id: 'pinballPond', name: 'Pinball Pond', sky: 'wind', twist: 'bouncyPads', bonus: 0.5,
    blurb: 'Bounce, drift, bounce again', say: '[giddy] Bouncy pads and a crosswind. Welcome to Pinball Pond!' },
  // --- Second twist batch ---
  { id: 'coldFeet', name: 'Cold Feet', sky: 'night', twist: 'frozenPond', bonus: 1, hard: true,
    blurb: 'A frozen pond in the dark, and fish under the ice', say: '[shivering] A frozen pond at night. And something big under the ice. Cold feet.' },
  { id: 'sunburnt', name: 'Sunburnt', sky: 'goldenHour', twist: 'heatwave', bonus: 1, hard: true,
    blurb: 'The pads shrink in the sunset heat', say: '[wry] A golden evening, a heatwave, and shrinking pads. Sunburnt.' },
  { id: 'raindropCatcher', name: 'Raindrop Catcher', sky: 'storm', twist: 'bugRain', bonus: 0.5,
    blurb: 'Open wide: it\'s raining bugs', say: '[delighted] Rain falling, and the rain is bugs. Open wide. A raindrop catcher.' },
  { id: 'snakeCharmer', name: 'Snake Charmer', sky: 'fog', twist: 'snakeParty', bonus: 1, hard: true,
    blurb: 'Something fast slithers out of the mist', say: '[low, uneasy] Fog on the bank, and a snake that moves fast. Snake charmer.' },
  { id: 'strictDiet', name: 'Strict Diet', sky: 'bloodMoon', twist: 'hungry', bonus: 1, hard: true,
    blurb: 'Eat or lose a life, under a blood moon', say: '[stern] Eat, or lose a life. Under a blood moon. A strict diet.' },
  { id: 'driftAway', name: 'Drift Away', sky: 'wind', twist: 'drifting', bonus: 0.5,
    blurb: 'Wind and current, the whole pond on the move', say: '[dreamy] A gale, a current, and every pad drifting. Drift away.' },
  { id: 'cloudNine', name: 'Cloud Nine', sky: 'goldenHour', twist: 'puffParty', bonus: 0.5,
    blurb: 'Puff up and float across the pond at sunset', say: '[blissful] Puffed up and floating on the golden water. Cloud nine.' },
  { id: 'headlights', name: 'Headlights', sky: 'night', twist: 'bigHeads', bonus: 0.5,
    blurb: 'Huge heads, long tongues, a night full of bugs', say: '[amused] Huge heads in the dark. Mind the tongues. Headlights.' },
  { id: 'perfectStorm', name: 'Perfect Storm', sky: 'electricStorm', twist: 'whirlStorm', bonus: 1.5, hard: true,
    blurb: 'Lightning above, whirlpools below', say: '[awed] Lightning above and whirlpools below. The perfect storm.' },
];

const BY_ID = new Map(JACKPOTS.map(j => [j.id, j]));
export const jackpotById = id => BY_ID.get(id);

/** The jackpot a slot result (`{ mode, sky, twist }`) lands on, or null. */
export function jackpotOf(result) {
  if (!result) return null;
  return JACKPOTS.find(j => j.sky === result.sky && j.twist === result.twist && (!j.mode || j.mode === result.mode)) ?? null;
}

/**
 * Jackpots one more reel could still make, given a held reel. `reel` = 'sky' | 'twist', `id` its face.
 * Returns [{ jackpot, need }] where `need` is the face id the other reel must land on.
 */
export function jackpotsWith(reel, id) {
  if (reel !== 'sky' && reel !== 'twist') return [];
  const other = reel === 'sky' ? 'twist' : 'sky';
  return JACKPOTS.filter(j => j[reel] === id).map(j => ({ jackpot: j, need: j[other] }));
}

// --- Landed jackpots (saved for achievements) ---
const KEY = 'jackpots';
let landed = {};
try { landed = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* storage blocked */ }

/** Count a landed jackpot (returns true the first time this one is landed). */
export function recordJackpot(id) {
  if (!BY_ID.has(id)) return false;
  const first = !landed[id];
  landed[id] = (landed[id] || 0) + 1;
  try { localStorage.setItem(KEY, JSON.stringify(landed)); } catch { /* storage blocked */ }
  return first;
}
/** id -> how many times it has been landed (a copy). */
export const landedJackpots = () => ({ ...landed });

if (typeof window !== 'undefined') window.__jackpots = { JACKPOTS, landed: landedJackpots };
