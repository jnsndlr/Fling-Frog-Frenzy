// ==============================================================================
// CHALLENGE LINK — docs/DESIGN.md "Replayability stack rank" #9.
// After a match, "Challenge a friend" builds a link with the slot roll, the player's bug total
// for the match, the rival line-up and an optional name. Opening it shows a challenge card and
// plays a match with that exact roll (the slot still spins and lands on it; no respin). A match
// played without the slot has no `tw`, and neither does its challenge: it starts plain.
// No server: everything lives in the URL, so it works offline. Every value is checked on the
// way in; anything unknown or out of range drops the whole challenge (or just the name).
//
//   ?c=1&sky=night&tw=doubleBass&b=42&r=3&lv=nnhb&n=Kevin
//     sky / tw  Sky and twist ids (Slot.js / Modifiers.js); sky 'clear' = no Sky; no tw = plain mode
//     b         the challenger's score over the whole match (0..MAX_BUGS): bugs, or points in King of the Pad
//     m         mode id (Slot.js MODES); absent = classic
//     r, lv     rival count and one letter per rival: e(asy) n(ormal) h(ard) b(rutal)
//     n         name, up to 16 characters (optional)
// ==============================================================================
import { SKIES, faceFor, modeById } from './Slot.js';
import { TWISTS, clashes } from './Modifiers.js';
import { jackpotOf } from './Jackpots.js';
import { RIVAL_DEFS, SKILL_LEVELS } from './Rivals.js';

export const MAX_BUGS = 600; // 3 rounds; ~100 a round is already a legendary haul
const LEVEL_CODE = { easy: 'e', normal: 'n', hard: 'h', brutal: 'b' };
const CODE_LEVEL = Object.fromEntries(Object.entries(LEVEL_CODE).map(([k, v]) => [v, k]));

/** A name safe to show: printable, trimmed, at most 16 characters (or null). */
export function cleanName(n) {
  if (typeof n !== 'string') return null;
  const s = n.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16);
  return s || null;
}

/** Build the share URL. c: { result: { sky, twist }, bugs, count, levels: [level id], name } */
export function challengeUrl(c, base = location.origin + location.pathname) {
  const q = new URLSearchParams({
    c: '1', sky: c.result.sky, b: String(c.bugs | 0), r: String(c.count),
    lv: c.levels.slice(0, c.count).map(l => LEVEL_CODE[l] ?? 'n').join(''),
  });
  if (c.result.twist) q.set('tw', c.result.twist);
  if (c.result.mode && c.result.mode !== 'classic') q.set('m', c.result.mode);
  const name = cleanName(c.name);
  if (name) q.set('n', name);
  return `${base}?${q}`;
}

/** Read and validate a challenge from a query string; null if there isn't a valid one. */
export function readChallenge(search = location.search) {
  const q = new URLSearchParams(search);
  if (q.get('c') !== '1') return null;
  const sky = q.get('sky'), twist = q.get('tw'), mode = q.get('m') ?? 'classic';
  if (!modeById(mode)) return null;
  if (!SKIES.some(f => f.id === sky)) return null;
  if (twist === null ? sky !== 'clear' : !TWISTS.some(t => t.id === twist)) return null;
  if (sky !== 'clear' && clashes(twist, [sky])) return null;
  const bugsRaw = q.get('b') ?? '';
  if (!/^\d{1,4}$/.test(bugsRaw)) return null;
  const bugs = Number(bugsRaw);
  if (bugs > MAX_BUGS) return null;
  const count = Number(q.get('r'));
  if (!Number.isInteger(count) || count < 3 || count > RIVAL_DEFS.length) return null;
  const lv = (q.get('lv') ?? '').slice(0, RIVAL_DEFS.length);
  const levels = RIVAL_DEFS.map((_, i) => {
    const l = CODE_LEVEL[lv[i]];
    return l && SKILL_LEVELS[l] ? l : 'normal';
  });
  return { result: { mode, sky, twist }, bugs, count, levels, name: cleanName(q.get('n')) };
}

/** "42 bugs" / "1 bug", or points in King of the Pad. */
export const scoreWord = (mode, n) => `${n} ${mode === 'king' ? 'point' : 'bug'}${n === 1 ? '' : 's'}`;

/** "Night + Double Bass", "Double Bass" (clear skies), or a jackpot's name; King of the Pad says so first. A plain match is just its mode. */
export function comboName(result) {
  if (!result.twist) return modeById(result.mode)?.name ?? 'Classic';
  const pre = result.mode && result.mode !== 'classic' ? `${modeById(result.mode)?.name ?? result.mode}: ` : '';
  const jp = jackpotOf(result);
  if (jp) return pre + jp.name;
  const tw = faceFor('twist', result.twist).name;
  return pre + (result.sky === 'clear' ? tw : `${faceFor('sky', result.sky).name} + ${tw}`);
}

/** The rivals line: "Brutus (Hard), Sly (Normal), Gulp (Brutal)". */
export function rivalsLine(c) {
  return RIVAL_DEFS.slice(0, c.count).map((d, i) => `${d.name} (${SKILL_LEVELS[c.levels[i]]?.label ?? 'Normal'})`).join(', ');
}

/** Share the link (system share sheet where there is one) or copy it. Resolves 'shared' | 'copied' | 'cancelled' | 'failed'. */
export async function shareChallenge(url, text) {
  if (navigator.share) {
    try { await navigator.share({ title: 'Fling Frog Frenzy challenge', text, url }); return 'shared'; }
    catch (e) { if (e?.name === 'AbortError') return 'cancelled'; /* else fall back to copying */ }
  }
  const full = `${text} ${url}`;
  try { await navigator.clipboard.writeText(full); return 'copied'; } catch { /* no clipboard API or permission */ }
  try {
    const ta = Object.assign(document.createElement('textarea'), { value: full });
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok ? 'copied' : 'failed';
  } catch { return 'failed'; }
}
