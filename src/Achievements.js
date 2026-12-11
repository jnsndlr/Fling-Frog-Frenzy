// ==============================================================================
// ACHIEVEMENTS — docs/DESIGN.md "Replayability stack rank" #8.
// A data table (ACHIEVEMENTS) plus a tracker main.js feeds with game events. Progress and
// unlocks are saved per browser (localStorage 'fff.achievements').
//
// Counted in single player only: online, the host decides stomps, catches and deaths, so a
// friend's game never sees most of these events, and a host could farm friends. (main.js
// simply doesn't feed the tracker while net.role !== 'offline'.)
//
// Adding one: append an entry. Counter achievements name a `stat` and a `goal` (the tracker
// bumps stats from events; progress bars come for free). One-off ones are unlocked by id in
// the tracker's event handlers below. Fields:
//   id, name, desc (shown once earned), hint (shown while locked; defaults to desc),
//   color (placeholder trophy colour), shape ('cup' | 'star' | 'ball' | 'obelisk' | 'plate'),
//   trophy (one line: the funny 3D model it should get), glb (optional './trophies/<id>.glb':
//   set it once the model exists and the shelf shows it instead of the placeholder),
//   reward ({ coins } or { hat } / { skin }: a cosmetic only earnable here, locked in the Shop),
//   say (narrator line; plays once recorded as key 'ach-<id>' in voiceLines.js).
// ==============================================================================

import { partsOf } from './Modifiers.js';

/** The achievement for winning under each sky. */
const SKY_WINS = { night: 'nightOwl', fog: 'foghorn', wind: 'weathervane', storm: 'stormChaser', goldenHour: 'sundowner', bloodMoon: 'bloodMoonWin' };

export const ACHIEVEMENTS = [
  // --- Deaths and disasters ---
  { id: 'frogLegs', name: 'Frog Legs', desc: 'Drown 10 times.', stat: 'drowns', goal: 10,
    color: '#c98a4b', shape: 'plate', reward: { hat: 'chef' },
    trophy: 'Two crispy frog-leg drumsticks mounted on a wooden plaque, with a sprig of parsley.',
    say: '[dry] Ten drownings. At some point, you are simply an ingredient. Frog legs.' },
  { id: 'takeout', name: 'Takeout', desc: 'Get carried off by the hawk with 20 or more bugs in you.', hint: 'Be a very full meal for the hawk.',
    color: '#d9d2bf', shape: 'obelisk', reward: { coins: 300 },
    trophy: 'A Chinese takeout box with a hawk feather sticking out of the top and a frog foot dangling over the side.',
    say: '[impressed] Twenty bugs and a frog. The hawk ordered the family meal. Takeout.' },
  { id: 'snakeBit', name: 'Snake Bit', desc: 'Get eaten by the snake.', hint: 'Loiter on the shore. What could go wrong?',
    color: '#6f8f3a', shape: 'obelisk', reward: { coins: 100 },
    trophy: 'A shed snakeskin in a gilded picture frame, with a frog-shaped bulge in the middle.',
    say: '[matter-of-fact] The shore is not a safe space. Snake bit.' },
  { id: 'bellyOfTheBeast', name: 'Belly of the Beast', desc: 'Get eaten by the bass and still win the round.', hint: 'Lose to the bass, win the round anyway.',
    color: '#5c8fa8', shape: 'cup', reward: { coins: 300 },
    trophy: 'A fish skeleton standing upright on a plinth, holding a tiny gold cup in its fin.',
    say: '[astonished] Swallowed whole, and still the winner. From the belly of the beast.' },
  { id: 'lightningRod', name: 'Lightning Rod', desc: 'Get struck by lightning 3 times in one match.', hint: 'Lead during a thunderstorm. Keep leading.',
    color: '#9cc4ff', shape: 'obelisk', reward: { skin: 'techno' },
    trophy: 'A bronze bust of a frog with its hair standing straight up, smoking slightly.',
    say: '[wincing] Three strikes. The sky has taken this personally. Lightning rod.' },
  { id: 'hotFoot', name: 'Hot Foot', desc: 'Stay alive for 30 seconds once the pond is lava.', hint: 'Roll the Eruption and survive the lava.',
    color: '#ff6a2a', shape: 'obelisk', reward: { skin: 'lava' },
    trophy: 'A single singed flip-flop on a velvet cushion, still smouldering.',
    say: '[sizzling] Thirty seconds on a lake of fire. Hot foot.' },

  // --- Stomping ---
  { id: 'hatTrick', name: 'Hat Trick', desc: 'Stomp 3 frogs in one round.', stat: 'roundStomps', goal: 3, perRound: true,
    color: '#7a5bd0', shape: 'cup', reward: { coins: 150 },
    trophy: 'A top hat with three flattened frogs sticking out of it like rabbits.',
    say: '[delighted] Three stomps in one round. A hat trick.' },
  { id: 'twoForOne', name: 'Two for One', desc: 'Stomp 2 frogs with one landing.', hint: 'Land on a crowded pad.',
    color: '#d07a5b', shape: 'ball', reward: { coins: 200 },
    trophy: 'A pair of frogs squashed flat as pancakes, stacked on a plate with butter on top.',
    say: '[gleeful] One landing, two frogs. Two for one.' },
  { id: 'pileUp', name: 'Pile-Up', desc: 'Stomp 3 frogs with one landing.', hint: 'Land on a very crowded pad.',
    color: '#e0484f', shape: 'star', reward: { coins: 400 },
    trophy: 'A short stack of three pancake-flat frogs with syrup dripping down the side.',
    say: '[thrilled] Three frogs, one landing. That is a pile-up.' },
  { id: 'bully', name: 'Bully for You', desc: 'Stomp 50 frogs.', stat: 'stomps', goal: 50,
    color: '#a83a3a', shape: 'cup', reward: { hat: 'horned' },
    trophy: 'A tiny muddy boot on a pedestal, with a frog-shaped dent in the sole.',
    say: '[disapproving] Fifty stomps. Brutus would be proud. Bully for you.' },

  // --- Bugs ---
  { id: 'bigGulp', name: 'Big Gulp', desc: 'Eat 25 bugs in one round.', hint: 'Eat a very big round.',
    color: '#d9b13a', shape: 'ball', reward: { coins: 300 },
    trophy: 'A bulging, belly-shaped vase with a fly leg poking out of the spout.',
    say: '[slightly queasy] Twenty-five bugs in one round. Big gulp.' },
  { id: 'snitchSnatcher', name: 'Snitch Snatcher', desc: 'Catch 10 sparklebugs.', stat: 'sparkles', goal: 10,
    color: '#f3e27a', shape: 'star', reward: { skin: 'iridescent' },
    trophy: 'A golden sparklebug in a jam jar with holes punched in the lid.',
    say: '[admiring] Ten sparklebugs. The fastest tongue on the pond. Snitch snatcher.' },

  // --- Rounds and matches ---
  { id: 'survivor', name: 'Survivor', desc: 'Eat a bug and finish a round without dying.', hint: 'Make it to the buzzer in one piece (and eat something).',
    color: '#e8e8e8', shape: 'cup', reward: { coins: 100 },
    trophy: 'An orange life ring on a stand with a single frog footprint on it.',
    say: '[approving] Not a single death. A survivor.' },
  { id: 'cleanPlate', name: 'Clean Plate', desc: 'Win a match without being stomped.', hint: 'Win a match. Nobody lands on you.',
    color: '#bfe3f2', shape: 'plate', reward: { coins: 400 },
    trophy: 'A dinner plate licked perfectly clean, with a knife and fork crossed on top.',
    say: '[impressed] A whole match, and not one frog laid a foot on you. Clean plate.' },
  { id: 'comebackKid', name: 'Comeback Kid', desc: 'Lose round 1 and still win the match.', hint: 'Start badly. Finish well.',
    color: '#59b36b', shape: 'cup', reward: { coins: 300 },
    trophy: 'A crumpled trophy that has been ironed flat again, still visibly creased.',
    say: '[rousing] Down after round one, champion at the end. The comeback kid.' },
  { id: 'champion', name: 'Champion of the Pond', desc: 'Win 10 matches.', stat: 'matchWins', goal: 10,
    color: '#e6b422', shape: 'cup', reward: { hat: 'crown' },
    trophy: 'A huge golden lily pad bent into a cup, with a frog crown balanced on the rim.',
    say: '[grand] Ten matches won. All hail the Champion of the Pond.' },
  { id: 'brutalHonesty', name: 'Brutal Honesty', desc: 'Win a match against 3 or more Brutal rivals.', hint: 'Set every rival to Brutal and win.',
    color: '#5a2b2b', shape: 'star', reward: { hat: 'tricorn' },
    trophy: 'A cracked boxing glove on a plinth, with a tiny frog standing on top of it.',
    say: '[awed] Brutal rivals, all of them, and you beat them. Brutal honesty.' },

  // --- Skies: win a match under each ---
  { id: 'nightOwl', name: 'Night Owl', desc: 'Win a match at Night.', hint: 'Win a match under the moon.',
    color: '#3a4f9c', shape: 'ball', reward: { skin: 'midnight-ripple' },
    trophy: 'A sleepy frog in a nightcap, holding a candle, on a crescent-moon stand.',
    say: '[softly] A win in the dark. Night owl.' },
  { id: 'foghorn', name: 'Foghorn', desc: 'Win a match in the Fog.', hint: 'Win a match you can barely see.',
    color: '#9aa7a8', shape: 'obelisk', reward: { coins: 250 },
    trophy: 'A brass foghorn with a frog stuck halfway inside the bell.',
    say: '[booming] Couldn\'t see a thing, and won anyway. Foghorn.' },
  { id: 'weathervane', name: 'Weathervane', desc: 'Win a match in the Wind.', hint: 'Win a match in a crosswind.',
    color: '#7fb8c9', shape: 'obelisk', reward: { coins: 250 },
    trophy: 'A rooftop weathervane with a flying frog in place of the rooster.',
    say: '[windswept] You read the wind and won. Weathervane.' },
  { id: 'stormChaser', name: 'Storm Chaser', desc: 'Win a match in a Thunderstorm.', hint: 'Win a match under the lightning.',
    color: '#4e6b8f', shape: 'star', reward: { hat: 'sailor' },
    trophy: 'A tiny frog in a yellow raincoat clinging to a bent umbrella on a stand.',
    say: '[thrilled] Thunder, lightning, and a win. Storm chaser.' },
  { id: 'sundowner', name: 'Sundowner', desc: 'Win a match at Golden Hour.', hint: 'Win a match at sunset.',
    color: '#f0a24a', shape: 'cup', reward: { coins: 250 },
    trophy: 'A frog in sunglasses reclining on a deck chair, cocktail umbrella in hand.',
    say: '[relaxed] A golden win at the end of the day. Sundowner.' },
  { id: 'bloodMoonWin', name: 'Once in a Blood Moon', desc: 'Win a match under a Blood Moon.', hint: 'Win a match under a rare red moon.',
    color: '#b3262e', shape: 'ball', reward: { hat: 'witch' },
    trophy: 'A red glass moon on a gothic iron stand, with a bat-winged frog perched on top.',
    say: '[ominous, impressed] A win under the blood moon. That happens once in a blood moon.' },

  // --- The slot machine ---
  { id: 'jackpot', name: 'Jackpot!', desc: 'Land any named combo on the slot.', hint: 'Hit a named combo on the slot machine.',
    color: '#ffd23f', shape: 'star', reward: { coins: 200 },
    trophy: 'A tiny slot machine with lily pads for cherries, coins spilling out of the tray.',
    say: '[excited] The reels line up. Jackpot!' },
  { id: 'nightmareWin', name: 'Nightmare Pond', desc: 'Win a match on the Nightmare Pond jackpot.', hint: 'Win on Foggy Night + Hawk Season.',
    color: '#26254a', shape: 'obelisk', reward: { coins: 500 },
    trophy: 'A frog sleeping in a bed while two hawk shadows loom on the wall behind it.',
    say: '[hushed] Two hawks in the dark, and you won. You survived the Nightmare Pond.' },
  { id: 'highRoller', name: 'High Roller', desc: 'Land 6 different named combos.', stat: 'jackpotKinds', goal: 6,
    color: '#2f9e6b', shape: 'cup', reward: { hat: 'jester' },
    trophy: 'A frog in a green visor stacking a tower of frog coins taller than itself.',
    say: '[smooth] Six different jackpots. A high roller.' },
  { id: 'fullHouse', name: 'Full House', desc: 'Land every named combo.', stat: 'jackpotKinds', goal: 21,
    color: '#c06bd6', shape: 'star', reward: { skin: 'sequin' },
    trophy: 'A slot machine overflowing so badly the coins have buried a frog up to its eyes.',
    say: '[ecstatic] Every combo on the machine. Full house!' },

  // --- Stash Smash (one round, so "in one match" is a per-round counter) ---
  { id: 'pantryBandit', name: 'Pantry Bandit', desc: 'Steal 20 bugs from enemy nests in one Stash Smash match.', stat: 'roundStolen', goal: 20, perRound: true,
    hint: 'Sit on the other team\'s nest and keep helping yourself.',
    color: '#e8473f', shape: 'plate', reward: { coins: 300 },
    trophy: 'A striped burglar\'s swag sack with a frog mask on top, a trail of crumbs and one stolen fly sticking out.',
    say: '[amused] Twenty bugs lifted from the other pantry. A bandit, and an unrepentant one.' },
  { id: 'fullLarder', name: 'Full Larder', desc: 'Bank 50 bugs in one Stash Smash match.', stat: 'roundBanked', goal: 50, perRound: true,
    hint: 'Carry a lot of bugs home to your nest.',
    color: '#3f86e8', shape: 'cup', reward: { coins: 300 },
    trophy: 'A pantry shelf of jam jars, every jar full of neatly labelled flies, with a frog proudly standing on the top shelf.',
    say: '[impressed] Fifty bugs in the larder. That is a very well-stocked pantry.' },
  { id: 'homeGuard', name: 'Home Guard', desc: 'Stomp 5 raiders off your own nest in one Stash Smash match.', stat: 'roundGuards', goal: 5, perRound: true,
    hint: 'Defend your nest: land on whoever sits on it.',
    color: '#8a6b3f', shape: 'obelisk', reward: { coins: 300 },
    trophy: 'A tiny guard-frog in a bearskin hat standing to attention beside a pad-shaped sentry box, with a flattened raider as a doormat.',
    say: '[approving] Five raiders sent packing. The nest is in safe hands. Home guard.' },

  // --- Challenges ---
  { id: 'challenger', name: 'Challenge Accepted', desc: 'Beat a friend\'s challenge link.', hint: 'Open a friend\'s challenge and beat their score.',
    color: '#4bb3e0', shape: 'cup', reward: { coins: 300 },
    trophy: 'A tiny gauntlet thrown down on a lily pad, with a frog standing on it triumphantly.',
    say: '[triumphant] Challenge sent, challenge beaten. Challenge accepted.' },
];

const BY_ID = new Map(ACHIEVEMENTS.map(a => [a.id, a]));
export const achievementById = id => BY_ID.get(id);
/** Shop items only an achievement can unlock: item id -> achievement. */
export const EARNED_ITEMS = new Map(ACHIEVEMENTS.filter(a => a.reward?.hat || a.reward?.skin).map(a => [a.reward.hat ?? a.reward.skin, a]));

const KEY = 'fff.achievements';
const STOMP_LANDING = 0.35; // s: stomps by the player this close together came from one landing
const HOT_FOOT_S = 30;

/** Tracks stats and unlocks. Feed it events; it calls onUnlock(achievement) once per unlock. */
export class AchievementTracker {
  constructor() {
    this.data = { unlocked: {}, stats: {} };
    try { Object.assign(this.data, JSON.parse(localStorage.getItem(KEY)) || {}); } catch { /* storage blocked */ }
    this.onUnlock = null;
    this.round = this._freshRound();
    this.match = this._freshMatch(null);
  }
  _freshRound() { return { stomps: 0, deaths: 0, bass: false, lava: 0, landing: 0, landAt: -99, banked: 0, stolen: 0, guards: 0 }; }
  _freshMatch(ctx) { return { ctx, stomped: false, zaps: 0, roundWins: [] }; }
  save() { try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* storage blocked */ } }

  isUnlocked(id) { return !!this.data.unlocked[id]; }
  stat(name) { return this.data.stats[name] ?? 0; }
  /** Progress 0..1 and a label, for counters ('3 / 10'); null for one-offs. */
  progress(a) {
    if (!a.stat) return null;
    const have = a.perRound ? (this.data.stats['best_' + a.stat] ?? 0) : this.stat(a.stat);
    const n = Math.min(have, a.goal);
    return { p: n / a.goal, label: `${n} / ${a.goal}` };
  }
  get count() { return Object.keys(this.data.unlocked).filter(id => BY_ID.has(id)).length; }

  unlock(id) {
    const a = BY_ID.get(id);
    if (!a || this.data.unlocked[id]) return false;
    this.data.unlocked[id] = Date.now();
    this.save();
    this.onUnlock?.(a);
    return true;
  }
  _bump(stat, n = 1) {
    this.data.stats[stat] = (this.data.stats[stat] ?? 0) + n;
    this._checkStat(stat, this.data.stats[stat]);
    this.save();
  }
  _set(stat, v) { this.data.stats[stat] = v; this._checkStat(stat, v); this.save(); }
  _checkStat(stat, v, perRound = false) {
    for (const a of ACHIEVEMENTS) if (a.stat === stat && !!a.perRound === perRound && v >= a.goal) this.unlock(a.id);
  }
  _bumpRound(stat, v) { // per-round counters: keep the best for the progress bar
    const best = 'best_' + stat;
    if (v > (this.data.stats[best] ?? 0)) { this.data.stats[best] = v; this.save(); }
    this._checkStat(stat, v, true);
  }

  // --- Events (main.js) ---
  /** ctx: { sky, twist, jackpot (id|null), allBrutal (bool), challenge (bool) } */
  matchStart(ctx) { this.match = this._freshMatch(ctx); this.round = this._freshRound(); }
  roundStart() { this.round = this._freshRound(); }
  /** The player died: cause 'drown' | 'burn' | 'bass' | 'hawk' | 'snake'. `bugs` = in the frog at the time. */
  died(cause, bugs = 0) {
    this.round.deaths++;
    this.round.lava = 0;
    if (cause === 'drown') this._bump('drowns');
    if (cause === 'bass') this.round.bass = true;
    if (cause === 'hawk' && bugs >= 20) this.unlock('takeout');
    if (cause === 'snake') this.unlock('snakeBit');
  }
  /** The player stomped one frog (a landing on a crowded pad calls this once per victim). `t` in seconds. */
  stomp(t) {
    this._bump('stomps');
    this._bumpRound('roundStomps', ++this.round.stomps);
    const r = this.round;
    if (t - r.landAt > STOMP_LANDING) { r.landAt = t; r.landing = 0; }
    r.landing++;
    if (r.landing >= 2) this.unlock('twoForOne');
    if (r.landing >= 3) this.unlock('pileUp');
  }
  stomped() { this.match.stomped = true; }
  /** Stash Smash (the player): bugs banked, one bug stolen from an enemy nest, a raider stomped off the player's own nest. */
  stashBank(n) { this._bumpRound('roundBanked', this.round.banked += n); }
  stashSteal() { this._bumpRound('roundStolen', ++this.round.stolen); }
  stashGuard() { this._bumpRound('roundGuards', ++this.round.guards); }
  zapped() { if (++this.match.zaps >= 3) this.unlock('lightningRod'); }
  sparkle() { this._bump('sparkles'); }
  /** Each frame in play: `onLava` = the pond is lava and the player is alive and in it. */
  tick(dt, onLava) {
    if (!onLava) return;
    this.round.lava += dt;
    if (this.round.lava >= HOT_FOOT_S) this.unlock('hotFoot');
  }
  /** A jackpot landed on the slot; `kinds` = how many different ones have been landed so far. */
  jackpot(kinds) { this.unlock('jackpot'); this._set('jackpotKinds', Math.max(kinds, this.stat('jackpotKinds'))); }
  /** End of a scoring round: won = the player won (or tied for) the round; bugs = eaten this round. */
  roundEnd({ won, bugs }) {
    this.match.roundWins.push(won);
    if (this.round.deaths === 0 && bugs > 0) this.unlock('survivor'); // standing still all round doesn't count
    if (bugs >= 25) this.unlock('bigGulp');
    if (won && this.round.bass) this.unlock('bellyOfTheBeast');
  }
  /** The match is decided. won = the player won (or shares) it; beatChallenge = beat a friend's link. */
  matchEnd({ won, beatChallenge }) {
    const c = this.match.ctx ?? {};
    if (beatChallenge) this.unlock('challenger');
    if (!won) return;
    this._bump('matchWins');
    if (!this.match.stomped) this.unlock('cleanPlate');
    if (this.match.roundWins[0] === false) this.unlock('comebackKid');
    if (c.allBrutal) this.unlock('brutalHonesty');
    for (const part of partsOf(c.sky)) if (SKY_WINS[part]) this.unlock(SKY_WINS[part]); // a combo sky counts for each part
    if (c.jackpot === 'nightmarePond') this.unlock('nightmareWin');
  }

  /** Debug: wipe everything. */
  reset() { this.data = { unlocked: {}, stats: {} }; this.save(); }
}
