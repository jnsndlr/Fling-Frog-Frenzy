// ==============================================================================
// SLOT — the pond slot machine's rules (docs/DESIGN.md "Replayability stack rank" #1).
// No DOM here: SlotUI.js (or the 3D machine that replaces it) only draws what this decides.
//
// Three reels, rolled once per match (before round 1; Play again rolls a fresh one):
//   mode  — locked to Classic until party modes exist. Shown, never spins.
//   sky   — weather and light. No Sky modifiers exist yet, so it always lands on Clear Skies;
//           the strip shows the ones coming next so the reel isn't a blank.
//   twist — one twist from the Modifiers.js registry, weighted by rarity, never one that clashes
//           with a held result.
// Payout: the match's coin payouts are multiplied by the rarest result on the reels
// (Common ×1, Spicy ×1.5, Nasty ×2; RARITY in Modifiers.js).
// Respin: once per match, hold one reel and respin the others for RESPIN_COST coins.
// Online: the host rolls; friends get the finished result and only play the animation.
// ==============================================================================
import { TWISTS, RARITY, twistById, clashes } from './Modifiers.js';

export const RESPIN_COST = 100;
/** How likely each rarity is to land, relative to the others (per twist). */
export const RARITY_WEIGHT = { common: 5, spicy: 3, nasty: 1.5 };

export const MODES = [{ id: 'classic', name: 'Classic', rarity: 'common', blurb: '3 rounds, most bugs wins' }];
// Sky results: only Clear Skies is live; the rest are on the strip as "coming soon".
export const SKIES = [
  { id: 'clear', name: 'Clear Skies', rarity: 'common', blurb: 'A lovely day for it' },
  ...['Night', 'Fog', 'Wind', 'Thunderstorm', 'Golden Hour', 'Blood Moon']
    .map(name => ({ id: name.toLowerCase().replace(/ /g, ''), name, rarity: 'common', blurb: 'Coming soon', soon: true })),
];

export const REELS = ['mode', 'sky', 'twist'];
/** Every face a reel can show (the strip the UI spins through), as { id, name, rarity, blurb, soon? }. */
export const reelFaces = (reel) => reel === 'mode' ? MODES : reel === 'sky' ? SKIES : TWISTS;
export const faceFor = (reel, id) => reelFaces(reel).find(f => f.id === id) ?? reelFaces(reel)[0];
export const isLocked = (reel) => reel === 'mode'; // nothing to roll yet

function weighted(list, rand) {
  const total = list.reduce((s, f) => s + RARITY_WEIGHT[f.rarity], 0);
  let r = rand() * total;
  for (const f of list) if ((r -= RARITY_WEIGHT[f.rarity]) < 0) return f;
  return list[list.length - 1];
}

/** Roll the reels. `keep` = a previous result whose `hold` reel stays put. */
export function roll({ keep = null, hold = null, rand = Math.random } = {}) {
  const r = { mode: 'classic', sky: 'clear', twist: null };
  if (keep && hold) r[hold] = keep[hold];
  if (!(keep && hold === 'twist')) {
    const pool = TWISTS.filter(t => !clashes(t.id, [r.sky]) && t.id !== keep?.twist); // a respin always changes the twist
    r.twist = weighted(pool.length ? pool : TWISTS, rand).id;
  }
  return r;
}

/** The rarest rarity on the reels, its label and coin multiplier. */
export function payoutOf(result) {
  if (!result) return { rarity: 'common', ...RARITY.common };
  const order = ['common', 'spicy', 'nasty'];
  let best = 'common';
  for (const reel of REELS) {
    const rar = faceFor(reel, result[reel])?.rarity ?? 'common';
    if (order.indexOf(rar) > order.indexOf(best)) best = rar;
  }
  return { rarity: best, ...RARITY[best] };
}

/** Twist ids the result turns on (Sky ones join here once they exist). */
export const twistIdsOf = (result) => (result?.twist && twistById(result.twist) ? [result.twist] : []);

/** One match's slot: the current result, and whether the respin has been used. */
export class SlotState {
  constructor() { this.reset(); }
  reset() { this.result = null; this.respinUsed = false; this.hold = null; }
  spin(rand) { this.result = roll({ rand }); this.respinUsed = false; this.hold = null; return this.result; }
  canRespin(coins) { return !!this.result && !this.respinUsed && coins >= RESPIN_COST; }
  /** Hold `hold` (a reel id, or null to respin everything) and roll the rest. Caller charges the coins. */
  respin(hold, rand) {
    this.result = roll({ keep: this.result, hold, rand });
    this.respinUsed = true; this.hold = hold;
    return this.result;
  }
  get payout() { return payoutOf(this.result); }
}
