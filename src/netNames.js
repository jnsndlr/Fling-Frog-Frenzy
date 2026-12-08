// Play with friends: every player gets a silly frog name (no typing). Tap the dice to reroll yours.
// Keep each one 16 characters or fewer so it fits the scoreboard.
export const FROG_NAMES = [
  'Sir Hops-a-Lot', 'Captain Ribbit', 'Lord Croakley', 'Duke of Puddle', 'Baron von Splash',
  'Toadally Rad', 'Lily Padsworth', 'Professor Plop', 'Grumbleguts', 'Wobblechops',
  'Mister Slurp', 'Madame Gloop', 'Sergeant Squish', 'Admiral Soggy', 'Count Flyula',
  'Bugsy Malone', 'Hoppity Jones', 'Big Lenny Lump', 'Tiny Tim Tadpole', 'Slippy Pete',
  'Doctor Damp', 'Agent Leapfrog', 'The Great Gulp', 'Splashy McGee', 'Nana Knees',
  'Old Man Marsh', 'Kevin', 'Sludge Lord', 'Fly Guy', 'Burpington',
  'Princess Plip', 'Squelchy Sam', 'Ribbiticus', 'Pond Scum Pat', 'Gnat Catcher',
  'Croaky Joe', 'Slimy Susan', 'Bog Boss', 'Dippy Doug', 'Muddy Buddy',
  'Swampy Sue', 'Turbo Toad', 'Leapy Larry', 'Wet Willy', 'Gary Gills',
  'Sticky Tongue', 'Belly Flop Bob', 'Bubbles', 'Moist Morris', 'Wart Wizard',
  'Fat Albert', 'Kermudgeon', 'Puddle Jumper', 'Lord Lilypad', 'Sir Soggybottom',
  'Froggy Stardust', 'Hopscotch', 'Gloopy Gus', 'Reed Runner', 'Mossy Mabel',
];

const KEY = 'fff.netName';

/** A random name, never `not` (so a reroll always changes it). */
export function randomFrogName(not) {
  let n;
  do n = FROG_NAMES[Math.floor(Math.random() * FROG_NAMES.length)]; while (n === not && FROG_NAMES.length > 1);
  return n;
}

/** This browser's name: the last one rolled, or a fresh roll. */
export function savedFrogName() {
  let n = null;
  try { n = localStorage.getItem(KEY); } catch { /* storage blocked */ }
  return n && n.length <= 16 ? n : rememberFrogName(randomFrogName());
}

export function rememberFrogName(n) {
  try { localStorage.setItem(KEY, n); } catch { /* storage blocked */ }
  return n;
}
