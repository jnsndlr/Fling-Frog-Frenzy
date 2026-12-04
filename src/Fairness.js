// FAIRNESS — every bug-loss knob in one place (live-editable: window.__fairness).
// Applies to the player and the bots alike, except owner dibs (player's piles only).
export const FAIRNESS = {
  lossSmall: 2,      // bugs lost per hit while carrying fewer than lossBigAt
  lossBig: 3,        // bugs lost per hit at lossBigAt or more
  lossBigAt: 10,
  lossCooldown: 4,   // s after losing bugs when no further hit costs bugs (stuns still land)
  ownerDibs: 4.5,    // s a player's death pile-up is off-limits to bots (≈2.5 s respawn + 2 s)
};
if (typeof window !== 'undefined') window.__fairness = FAIRNESS;

/** How many bugs a hit takes from a frog holding `bugs` with loss-state `state`; 0 during the cooldown. Starts the cooldown. */
export function takeLoss(state, bugs) {
  if (bugs <= 0 || state.lossSafeT > 0) return 0;
  state.lossSafeT = FAIRNESS.lossCooldown;
  return Math.min(bugs, bugs < FAIRNESS.lossBigAt ? FAIRNESS.lossSmall : FAIRNESS.lossBig);
}
