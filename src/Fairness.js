// FAIRNESS — every bug-loss knob in one place (live-editable: window.__fairness).
// Applies to the player and the bots alike, except owner dibs (player's piles only).
export const FAIRNESS = {
  lossSmall: 2,      // bugs lost per hit while carrying fewer than lossBigAt
  lossBig: 3,        // bugs lost per hit at lossBigAt or more
  lossBigAt: 10,
  lossCooldown: 4,
  digestTime: 10,    // s a bug sits in the mouth before it's digested (locked in, can't be lost)   // s after losing bugs when no further hit costs bugs (stuns still land)
  ownerDibs: 4.5,    // s a player's death pile-up is off-limits to bots (≈2.5 s respawn + 2 s)
};
if (typeof window !== 'undefined') window.__fairness = FAIRNESS;

/**
 * How many bugs a hit takes from frog controller `fc` with loss-state `state`; 0 during the cooldown.
 * `minShare` raises the take to at least that share of the mouthful (Glass Jaw).
 * Only undigested bugs (still in the mouth) can be lost; the freshest go first. The tier still
 * reads the total haul. Removes the lost bugs from the mouth and starts the cooldown.
 */
export function takeLoss(state, fc, minShare = 0) {
  const bugs = fc.bugsEaten, inMouth = fc.mouth?.length ?? bugs;
  if (inMouth <= 0 || state.lossSafeT > 0) return 0;
  state.lossSafeT = FAIRNESS.lossCooldown;
  // minShare (Glass Jaw twist): take at least this share of the mouthful, rounded up.
  const tier = bugs < FAIRNESS.lossBigAt ? FAIRNESS.lossSmall : FAIRNESS.lossBig;
  const n = Math.min(inMouth, Math.max(tier, Math.ceil(inMouth * minShare)));
  fc.mouth?.splice(fc.mouth.length - n, n);
  return n;
}
