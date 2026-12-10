// ==============================================================================
// SLOT — the pond slot machine's rules (docs/DESIGN.md "Replayability stack rank" #1).
// No DOM here: SlotUI.js (or the 3D machine that replaces it) only draws what this decides.
//
// Round Setup's Mode pick is either Pond Slots or one mode. A picked mode skips the machine and is
// played plain (plainResult): clear skies, no twist, ×1 coins, no jackpots. Classic keeps its
// round 3 eruption.
//
// Pond Slots has three reels, rolled once per match (before round 1; Play again rolls a fresh one):
//   mode  — Classic or a party mode (King of the Pad, Toad Plague, Hawk-Potato, Stash Smash, Lily Rally), weighted by MODE weight. A friend's challenge
//           link locks it (setModeLock); a locked reel is shown but never spins.
//   sky   — weather and light: Clear Skies (no modifier) or one Sky modifier (some are combos of
//           two or three), weighted by rarity.
//   twist — one twist from the Modifiers.js registry, weighted by rarity, never one that clashes
//           with a held result.
// Payout: the match's coin payouts are multiplied by the rarest result on the reels
// (Common ×1, Spicy ×1.5, Nasty ×2; RARITY in Modifiers.js). A named combo (Jackpots.js) adds
// its bonus on top and lends the payout its name.
// Respin: once per match, hold one reel and respin the others for RESPIN_COST coins.
// Online: the host rolls; friends get the finished result and only play the animation.
// ==============================================================================
import { TWISTS, SKIES as SKY_MODS, RARITY, twistById, clashes } from './Modifiers.js';
import { jackpotOf } from './Jackpots.js';

export const RESPIN_COST = 100;
/** How likely each rarity is to land, relative to the others (per twist). */
export const RARITY_WEIGHT = { common: 5, spicy: 3, nasty: 1.5 };

export const MODES = [
  { id: 'classic', name: 'Classic', rarity: 'common', blurb: '3 rounds, most bugs wins', weight: 3 },
  { id: 'king', name: 'King of the Pad', rarity: 'common', blurb: 'Hold the golden pad. First to 100', weight: 1 },
  { id: 'toad', name: 'Toad Plague', rarity: 'common', blurb: 'One toad. Stay green to the end', weight: 1 },
  { id: 'stash', name: 'Stash Smash', rarity: 'common', blurb: 'Teams bank bugs. Raid the other nest', weight: 1 },
  { id: 'potato', name: 'Hawk-Potato', rarity: 'common', blurb: 'Pass the mark. 3 lives', weight: 1 },
  { id: 'rally', name: 'Lily Rally', rarity: 'common', blurb: 'Race the hoops. Stomp the leader', weight: 1 },
];
export const modeById = (id) => MODES.find(m => m.id === id) ?? null;
// Mode reel lock (challenge links): null = the reel spins, else the mode id the reel is locked to.
let modeLock = null;
export function setModeLock(id) { modeLock = modeById(id) ? id : null; }
export const modeLocked = () => modeLock;
// Sky results: Clear Skies (no modifier, the most common face) plus every Sky modifier.
export const CLEAR = { id: 'clear', name: 'Clear Skies', rarity: 'common', blurb: 'A lovely day for it' };
export const SKIES = [CLEAR, ...SKY_MODS];
/** Clear Skies lands about as often as all the other skies together. */
const CLEAR_WEIGHT = SKY_MODS.reduce((s, f) => s + RARITY_WEIGHT[f.rarity], 0);

export const REELS = ['mode', 'sky', 'twist'];
/** Every face a reel can show (the strip the UI spins through), as { id, name, rarity, blurb, soon? }. */
export const reelFaces = (reel) => reel === 'mode' ? MODES : reel === 'sky' ? SKIES : TWISTS;
export const faceFor = (reel, id) => reelFaces(reel).find(f => f.id === id) ?? reelFaces(reel)[0];
/** The result's sky face; some skies go by another name over a Frozen Pond (Thundersnow, Blizzard). */
export function skyFace(result) {
  const f = faceFor('sky', result.sky);
  return result.twist === 'frozenPond' && f.ice ? { ...f, ...f.ice } : f;
}
export const isLocked = (reel) => reel === 'mode' && (MODES.length < 2 || !!modeLock);

const weightOf = f => f === CLEAR ? CLEAR_WEIGHT : f.weight ?? RARITY_WEIGHT[f.rarity];
function weighted(list, rand) {
  const total = list.reduce((s, f) => s + weightOf(f), 0);
  let r = rand() * total;
  for (const f of list) if ((r -= weightOf(f)) < 0) return f;
  return list[list.length - 1];
}

/** Roll the reels. `keep` = a previous result whose `hold` reel stays put. */
export function roll({ keep = null, hold = null, rand = Math.random } = {}) {
  const r = { mode: modeLock ?? 'classic', sky: 'clear', twist: null };
  if (keep && hold) r[hold] = keep[hold];
  // A twist can say which modes it makes no sense in (notIn); a held twist limits the Mode reel too.
  if (!modeLock && !(keep && hold === 'mode')) {
    const held = keep && hold === 'twist' ? twistById(keep.twist) : null;
    const pool = MODES.filter(m => !held?.notIn?.includes(m.id));
    r.mode = weighted(pool.length ? pool : MODES, rand).id;
  }
  // Roll the reels that aren't held; a held reel's result limits what the others can land on.
  if (!(keep && hold === 'sky')) {
    const pool = SKIES.filter(f => !(keep && hold === 'twist' && f !== CLEAR && clashes(f.id, [r.twist])));
    r.sky = weighted(pool, rand).id;
  }
  if (!(keep && hold === 'twist')) {
    const sky = r.sky === 'clear' ? [] : [r.sky];
    const pool = TWISTS.filter(t => !clashes(t.id, sky) && !t.notIn?.includes(r.mode) && t.id !== keep?.twist); // a respin always changes the twist
    r.twist = weighted(pool.length ? pool : TWISTS, rand).id;
  }
  return r;
}

/** A match without the slot: just the mode. `twist: null` is what marks a result as plain. */
export const plainResult = (mode) => ({ mode, sky: 'clear', twist: null });

/** The rarest rarity on the reels, its label and coin multiplier, plus any jackpot's bonus. */
export function payoutOf(result) {
  if (!result?.twist) return { rarity: 'common', ...RARITY.common, jackpot: null };
  const order = ['common', 'spicy', 'nasty'];
  let best = 'common';
  for (const reel of REELS) {
    const rar = faceFor(reel, result[reel])?.rarity ?? 'common';
    if (order.indexOf(rar) > order.indexOf(best)) best = rar;
  }
  const jackpot = jackpotOf(result);
  if (jackpot) return { rarity: best, label: jackpot.name, payout: RARITY[best].payout + jackpot.bonus, jackpot };
  return { rarity: best, ...RARITY[best], jackpot: null };
}

/**
 * Modifier ids the result turns on: its Sky (unless Clear Skies) and its twist. A plain Classic keeps
 * the round 3 eruption: it's part of the mode there (on the slot it has to be rolled), and pays nothing.
 */
export const twistIdsOf = (result) => result?.mode === 'classic' && !result.twist ? ['eruption']
  : [result?.sky, result?.twist].filter(id => id && id !== 'clear' && twistById(id));

/** One match's slot: the current result, and whether the respin has been used. */
export class SlotState {
  constructor() { this.reset(); }
  reset() { this.result = null; this.respinUsed = false; this.hold = null; }
  /** Debug: the next pull lands on `rig` ({ sky, twist }), once. */
  rigNext(rig) { this.rig = rig; }
  spin(rand) {
    this.result = this.rig ? { mode: modeLock ?? 'classic', ...this.rig } : roll({ rand });
    this.rig = null; this.respinUsed = false; this.hold = null;
    return this.result;
  }
  canRespin(coins) { return !!this.result && !this.respinUsed && coins >= RESPIN_COST; }
  /** Hold `hold` (a reel id, or null to respin everything) and roll the rest. Caller charges the coins. */
  respin(hold, rand) {
    this.result = roll({ keep: this.result, hold, rand });
    this.respinUsed = true; this.hold = hold;
    return this.result;
  }
  get payout() { return payoutOf(this.result); }
}
