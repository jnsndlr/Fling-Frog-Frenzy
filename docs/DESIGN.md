# Fling Frog Frenzy — Design (OpenGame Jam #1)

**Deadline:** 2026-12-18 11:59pm PT. **Pitch:** a 3D frog brawl on a sinking lily-pad pond. You and 3 named rival bots fling yourselves between pads to eat bugs; most bugs at the buzzer wins.

## What carries over from the prototype (and what doesn't)
The prototype (`index.html`, `src/main.js`, `src/FrogController.js`, `frog.glb`) is a single-frog toy: drag-to-slingshot with the tongue stuck to the launch spot, spring-chain floppy limbs, blink/jaw/tongue-dart, slow-mo, an OrbitControls camera and a debug HUD. Plain JS, three@0.170 loaded from the unpkg CDN.

- **Carries over:** theme, setting, the frog art (`frog.glb` / `frog.blend`), the *feel* we're aiming for. General helpers (spring math, screen-to-ground raycast) may be rewritten freely.
- **Rebuilt from scratch (jam rule: new work):** all gameplay — fling, physics, pads, bots, scoring, camera, HUD. New repo layout: Vite + TypeScript.
- **Must fix for the rules:** the CDN import map breaks the offline requirement, so three is bundled through Vite. `frog.glb` is 6.8 MB, so compress it (Draco/meshopt + texture resize, target under 1.5 MB) for the performance score.

## Core loop (locked)
- **Fling:** mouse-drag back from your frog, release. Jump distance = drag length only (weight never changes it, so hops stay predictable); a **fat frog sinks pads faster**.
- **Score:** bugs eaten. 90-second rounds (3 minutes until 2026-12-10), 3 rounds; 1st/2nd/3rd score 3/2/1 points, most points after round 3 wins.
- **Stomp (shared pads):** landing on a pad that already has frogs on it stomps **every** frog there: each coughs up ceil(25%) of its bugs as grabbable bugs and is stunned for 3 s (dizzy stars). The attacker stays on the pad.
- **Death:** being eaten or drowning drops you to 0, and your bugs burst out in a pile-up scramble. Respawn on a safe pad after a short delay.
- **Puff (Shift / right-click, 5 s cooldown, 1.2 s active):** each occupant defends on its own. A frog puffed when the attacker lands isn't stunned, and the attacker is bounced into the water and loses ceil(25%) of its bugs; occupants who didn't puff are still stunned. Puff also keeps you afloat on a sinking pad (a puffed frog barely weighs on it). It can't save you twice in a row. Bots puff with a per-personality reaction chance (Gulp most, Brutus least).
- **Hazards hunt:** the **hawk** dives at the bug leader (with a telegraphed shadow); **fish** lurk under crowded pads.
- **Events:** the **green sparkle bug** is worth a lot, spawns mid-round, and pulls everyone together.
- **In-round escalation:** round 1 plain; round 2 the water boils from 0:45; round 3 starts boiling, and with Eruption the lava breaks out at 0:30 and covers the pond by 1:00. The sparkle bug arrives at 0:45–1:00 every round.
- **Tutorial (2026-12-10):** offered the first time Play is pressed, replayable from Help: fling to a marked pad, eat 3, tongue lash, stomp a sitting rival, 30 s practice round (`src/Tutorial.js`).
- **Camera/HUD:** follow cam on the player; edge arrows for off-screen rivals, the hawk and sparkle bugs; a live scoreboard; a round timer.

## Meta wrapper — decision
**Recommended: A + B, scoped down. Cut C.**

- **A, the Pond Tour, folded into best-of-3:** round 1 is the **Lily Marsh**, round 2 the **Hot Spring Reeds** (reed walls block flings and make lanes), and round 3 the **Lava Caldera**. Same systems with different pad layouts, palettes and escalation intensity, so it's nearly free depth and visual variety without a separate campaign mode. If round 3 isn't needed (2–0), offer "play the Caldera anyway".
- **B, named rivals** (one AI with tuned weights, not three AIs):
  - **Brutus the Bully** goes for stomps and targets the leader.
  - **Sly the Scavenger** goes for pile-ups and coughed-up bugs.
  - **Gulp the Hoarder** plays safe, eats steadily and gets fat (a hawk magnet).
  - Each gets a hat/color tint and 6–8 voiced barks (taunt, stomp, drown, win). **ElevenLabs track:** generate the barks *offline* and ship them as static `.mp3` files. No runtime API (it would break offline play and need keys).
- **C, cosmetic unlocks:** cut. It adds UI and save state without helping any judging criterion. Revisit only if we're ahead on Dec 15.
- **Optional sponsor bits if time allows:** Meshy for the hawk and fish models, fal for the title/pond-select art.

## Judging map
| Criterion | Earned by |
|---|---|
| Creativity | belly weight vs pad stability, hazards that hunt the leader, puff counterplay |
| Depth | three bot personalities × three ponds × escalation phases |
| Fun | pile-up scrambles, comeback via stomps, floppy-limb ragdoll flings |
| Performance | bundled/compressed assets, instanced pads and bugs, 60 fps target on integrated GPU |
| Visual fidelity | water shader with boil/lava states, steam/ember particles, three palettes |

## Pad and water rules (decided 2026-11-29)
- **Sinking:** the frog respawns. Later this costs bugs: the frog burps them up in an air bubble and they fly loose around the map again.
- **Shared pads (changed 2026-12-02):** any number of frogs may share a pad. Pad weight and sinking add up across every frog on it. Landing on an occupied pad stomps everyone already there (see Core loop). Bots may target occupied pads: Brutus prefers them, the others weigh the chance of being puffed.
- **Overloaded pads recover** if frogs hop off before the point of no return (60% of the way under). Past it the pad rips and goes under, but frogs on it get a **0.5 s grace window** to hop off.
- **The grace window starts when the pad starts going under** (when it rips), not on landing.
- **Still open — hopping methods to A/B test:** (a) auto-grab, where the tongue snaps to a nearby pad if the frog is close enough and slow enough; (b) manual grab, where you mouse over a pad or press Space to tongue it.
- **Landings stick:** touching a pad always holds the frog (no bounce-off). The fling preview shows the full arc and a landing ring: green for a pad, red for water.

## Schedule (today is Sun 2026-11-29, 19 days)
| Dates | Milestone |
|---|---|
| Nov 29–30 | Vite+TS scaffold, bundled three, compressed frog.glb, resize handling, `opengame` deploy dry-run (ask before each deploy) |
| Dec 1–3 | **Core feel:** fling, pads with sink-by-weight, water/drown, follow cam, bugs and eating |
| Dec 4–6 | **Combat:** stomp/cough-up, death pile-up, puff + cooldown, 3 bots (one AI, personality weights) |
| Dec 7–9 | **Round structure:** timer, scoreboard, edge indicators, best-of-3, escalation phases, sparkle bug |
| Dec 10–11 | Hazards: hawk targeting the leader, fish under crowded pads. **Playable vertical slice, first private deploy** |
| Dec 12–14 | Three ponds (layouts + palettes + water shader states), title/results screens, SFX |
| Dec 15 | ElevenLabs barks baked in; feature freeze |
| Dec 16–17 | Perf pass (profile, instancing, asset sizes), offline test, playtests and balance, bug fixing |
| Dec 18 | Final deploy and submit **by noon PT** (12 h buffer) |

**Cut order if behind:** cosmetics (already cut), then the Reeds pond (reuse Marsh), then voiced barks (text bubbles instead), then fish (keep the hawk).

## Replayability stack rank (decided 2026-12-08)
Work straight down the list. The jam cut line is wherever we are at feature freeze (Dec 15); everything below it keeps going after the jam (possible engine port and Steam release later).

1. **Slot machine + modifier framework.** Three reels: Mode (locked to Classic until party modes land), Sky, Twist. Lever pull, staggered reel stops with a near-miss creep, narrator reads the roll. Rarity sets a coin payout multiplier (Common ×1, Spicy ×1.5, Nasty ×2). **Hold one reel and respin** for coins (coin sink), as many times as you can pay (2026-12-09, user; was once per match). Online play: the host spins, everyone gets the same roll. A small exclusion table stops clashing combos.
   - **Playing without it (2026-12-09):** Round Setup's Mode pick (and the host's lobby) is **Pond Slots** or one mode. A picked mode skips the machine and is played plain: clear skies, no twist, coins ×1, no jackpots (so no combo achievements). Plain Classic still has the lava in round 3. This replaces the older "the pick locks the Mode reel" behaviour mentioned in the mode sections below; only challenge links lock a reel now.
2. **Twist batch 1 (tuning-only):** Low Gravity, Heavy Gravity, Bouncy Pads, Tiny Pads, Swarm, Power-up Frenzy, Double Bass, Hawk Season, Peaceful Pond, Glass Jaw, Fat Frogs.
3. **One bot brain scaled by difficulty.** Same decisions at every level; easier = slower reactions, more aim error, slower re-planning (`window.__difficulty`).
   - **Brutal ramp (2026-12-10):** a new player could still beat Brutal in play testing. It now reacts, aims and re-plans much better, winds up faster, has a longer tongue (about the player's), puffs far more often and goes harder after bugs (dials in `SKILL_LEVELS`). Hard was then raised to sit between Normal and Brutal on the same dials. Easy and Normal are unchanged.
4. **Bot grudges + comeback mode.** Per-frog grudge raised by being stomped, fades over ~30 s, drives revenge landings (with a bark). Far behind → riskier, longer flings, hunt the leader, spend power-ups at once. Works on Easy too, just slower and sloppier.
5. **Sky batch:** Night (moonlight, glowing bugs, eyes glow), Fog (real fog, edge arrows only for nearby frogs), Wind (pushes flings in the air, windsock, preview ignores it), Rain/Thunderstorm (pads fill and sink faster; telegraphed lightning hits the leader's pad and stuns), Golden Hour (sparklebug more common), Blood Moon (rare: angry predators, bugs ×2).
   - **Combo skies (2026-12-09):** 11 more Sky faces that run two or three skies at once, so there is still one Sky reel: Foggy Night, Night Storm, Downpour (fog + storm), Squall (wind + storm), Howling Night, Ghost Wind (fog + wind), Misty Morning (golden + fog), Harvest Breeze (golden + wind), Blood Storm, Wildfire (electric + wind), Dead of Night (night + fog + storm). One time of day and one kind of lightning each. Clear Skies is about half of all rolls. Nightmare Pond is now Foggy Night + Hawk Season. Frozen Pond can roll with the Thunderstorm skies (not Electric Storm or Wildfire).
   - **Weather pass (2026-12-09):** A storm over Frozen Pond is heavy snow, not rain: Thunderstorm is shown as "Thundersnow", Squall as "Blizzard", and the whiteout hides far-off arrows like fog does. Wind pushes frogs along the ice. The ice is textured, nothing splashes on it, a fish breach throws chunks and shards, and lily pads carry snow drifts. Fog skies add a thick mist bank around the player. Lightning can hit anyone on a pad (the leader 3× as likely), warned by 1 s of static on the pad.
   - **Wind visuals and ice whirlpools (2026-12-09):** Wind skies draw air streaks (ported from Fling Frog) that follow the wind's direction and thicken with its strength; reeds lean with the same wind and stir ~1.5 s before a gust. On Frozen Pond a whirlpool has to break through: 3 s of cracks, then an 11 m hole that swallows pads and drowns anyone standing or sliding in it, closing over as it settles. Bots flee the cracks. Knobs: `STREAKS` in `src/WindStreaks.js`, `iceRadius` / `crack` in `WHIRLPOOL_TUNE`.
6. **Lava becomes a roll.** The eruption is no longer fixed to round 3; it's a Twist (or Sky) result.
7. **Named combos (jackpots).** Special reel results get a title card, a narrator line and a bonus payout (e.g. Night + Fog + Hawk Season = "Nightmare Pond"). Hunting them is what the respin is for.
8. **Achievements + trophy shelf.** A silly modelled trophy for each. Some hats/skins are only unlocked by achievements, including ones for landing specific named combos.
9. **Challenge link.** Share a URL with the roll, the score and an optional name (pre-filled from the online name); the friend lands on Round Setup with "Beat X's N bugs". Works offline (no server needed).
10. **Party mode: King of the Pad.** Score 1/s while *alone* on the golden pad (shared = contested, nobody scores). The golden pad sinks under the king, so it resets sooner; it moves every 15–30 s with a 3 s sparkle trail to the new spot. Dodging beats sitting.
11. **Party mode: Toad Plague.** One frog starts as a toad; stomped frogs turn into toads. Last green frog wins, or the toads win when time runs out.
12. **Party mode: Hawk-Potato.** Tag: the marked frog is chased by a flock that grows over time; pass the mark by stomping (no tag-backs for 3 s). 3 lives each, last frog standing.
13. **Party mode: team bug bank (name TBD, e.g. Pantry Raid).** Teams bring bugs back to their base to bank them; an undefended base can be broken into and raided.
14. **Twist batch 2:** Snow/Frozen Pond, Heatwave, Drifting Pads, Lotus Bloom, Bug Rain, Snake Party, Whirlpool Storm, Hungry, No Puff, Big Heads.
15. **Perks (single player).** Separate from skins (cosmetics stay cosmetic); unlocked through achievements. Online play stays vanilla. **TABLED 2026-12-09 (user): not building perks for now; the perk roster and the slot, unlock and bot questions were never answered.**
16. **Permanent stat upgrades (single player).** A second coin sink next to the respin. **TABLED 2026-12-09 (user): not building for now.**
17. **Party mode: Lily Rally (next up).** A gate race around the pond: first frog through a gate scores, stomp or be stomped, and the further ahead you are the bigger a target you become. Rules to be decided with the user before building.

**Tabled (needs a fairness design first):** point values per bug type + combo meter (banked combo points make a frog that gets ganged up on worse off; big-value bugs should stay vulnerable so pile-ups are real), and mini-mission races during a round ("first frog to stomp the glowing frog gets a bonus"; needs example tasks and a fair rotation so the same frog isn't always the target).
**Later:** Infinite mode (a new stacking reel every 60 s).
**Dropped:** a daily table (pads move, so a fixed layout means little in this game).

## King of the Pad (party mode, decided 2026-12-08)
- **One round, first to 100 points**, with a 4-minute limit (most points at the buzzer wins; ties share). No 3-round match.
- **Points:** 2 per second for the **king**, the one frog *alone* on the golden pad (two or more on it = contested, nobody scores). Each bug in your mouth is worth 1, so bugs still help a little; crown points are banked, while bugs can still be stomped out of you.
- **Stomping the king bounces it off** into the water (respawn as usual) and leaves the attacker alone on the pad, so the crown changes hands. A king who puffs in time bounces the attacker off instead. Stomps anywhere else work as normal.
- **The golden pad sinks under the king:** about 8 s of reign (faster when heavy) takes it under; the king drops in and the pad moves at once. It also moves every 20 s regardless. A golden trail and an edge arrow show the next spot 3 s ahead.
- **Bugs and power-ups stay on.** Hazards stay on, except that the bass never ambushes the golden pad (the sinking does that job). The hawk and lightning go for the points leader as usual. Slot Sky and twists apply; the golden pad never burns in an eruption.
- **Picking the mode:** the slot's Mode reel spins between Classic and King of the Pad; Round Setup has Mode: Random / Classic / King, which locks the reel. Payout multipliers and jackpots apply; coins come from points.
- **Bots** go for the golden pad (or its next spot once the trail shows), stomp the king (2-chaser cap still applies), and puff when someone is landing on them.
- **HUD:** the score shows points; a crown marks the king; an edge arrow points to the golden pad.
- **Online:** the host decides the golden pad, the crown and the points, and sends them to friends.
- **As built:** the Mode reel is Classic 3 : King 1 (25% of random rolls); Round Setup's Mode pick (Random / Classic / King) is saved. Coins pay 5 per point (Classic pays 10 per bug) because one King round scores far more points than a Classic round scores bugs. The first golden pad is a hop or two from the start pad. All knobs: `KING` in `src/KingOfPad.js` (`window.__king`) and `CROWN` in `src/Rivals.js` (`window.__crownBots`). Narrator text for the mode is in `KING_LINES` (unrecorded). Challenge links carry the mode (`&m=king`).

## Toad Plague (party mode, decided 2026-12-08)
- **One round.** A random frog (you included) starts as patient zero, a toad. The round ends when only one green frog is left, or at the 3-minute buzzer. Last green frog wins; at the buzzer every surviving green shares the win. Ties break on bugs eaten. Coins pay by placing, plus a bonus per infection.
- **Infection:** a toad landing on a green frog stomps it as usual (stun, 25% of its bugs coughed up). When the stun ends the victim turns into a toad. A puffed green frog bounces the toad off into the water instead (the normal puff rules). No cure.
- **Toad powers:** flings go 25% farther; toads can't puff. They still eat bugs (a tiebreak and coins).
- **Hazards** (bass, hawk, snake, twists, Sky) stay on. They can eat a frog but never infect it; an eaten toad respawns as a toad, an eaten green frog respawns green.
- **Look:** a toad's skin turns corpse grey over whatever skin it wears (the pattern shows as light and dark), with glowing yellow eyes and a floating mushroom-toad head overhead; its hat stays. (Changed 2026-12-10: the first brown-green tint didn't show.)
- **Bots:** toads hunt the nearest green frog (up to 3 chasers on one target); greens spread out, run and puff. Grudges still apply.
- **Picking the mode:** the slot's Mode reel and Round Setup's Mode setting, like King of the Pad. Payout multipliers and jackpots apply.
- **HUD:** a greens-vs-toads count; a toad icon marks each infected frog.
- **Online:** the host decides infections and sends them to friends.

## Hawk-Potato (party mode, decided 2026-12-08)
- **One round, 3 lives each, last frog standing wins.** Sudden death at 4:00 (the flock dives faster and waits half as long); a hard stop at 5:00 goes to the most lives, then bugs eaten. Out frogs spectate the marked frog. An Eruption twist's lava starts at 2:30 (the pond still boils from the start), so lava doesn't wipe everyone out in the first minute.
- **The mark (the potato):** a random frog (you included) starts marked, shown by a glowing feather over its head and a ring on its pad. Only the marked frog is hunted by the flock.
- **The flock:** the hawk model, several `Hawk` instances at once (like Hawk Season). 1 bird at the start, +1 every 25 s, up to 5. All of them go after the marked frog's pad, one pass each, staggered about a second apart, each with the usual shadow telegraph (about 1.2 s). The normal random hawk is off in this mode.
- **A hit:** a bird catching the marked frog costs it 1 life (it's carried off and respawns on a safe pad like a hawk death does), and **the mark jumps to a random other living frog**. The frog that was hit is safe from the flock for the rest of that cycle because it isn't marked.
- **Passing the mark:** stomp only. A marked frog landing on another frog stomps it as usual (stun, 25% bugs coughed up) and the mark passes to the victim when the stun starts. No tag-backs for 3 s. A puffed frog bounces the marked attacker off into the water instead (normal puff rules), so a well-timed puff means you don't get the mark.
- **Fling range:** the marked frog flings 25% farther; every unmarked frog flings 25% shorter (so the marked frog can catch up to anyone). Both tunable in `window.__potato`.
- **Other deaths:** any death costs a life (drowning, bass, snake, lightning, lava). Only the flock ever carries the mark. Hazards other than the random hawk stay on, twists and Sky apply. Bugs stay on and only matter for the tiebreak and coins.
- **Bots:** the marked bot flees to a safe pad and goes after the nearest unmarked frog to stomp (never more than 2 chasers per target as before); unmarked bots keep away from the marked frog and puff when it lands. Grudges still apply.
- **Mode choice:** the slot's Mode reel and Round Setup's Mode setting, like the other party modes. Payout multipliers and jackpots apply; coins pay by placing, plus a bonus per life left.
- **HUD:** hearts for each frog's lives on the scoreboard (the HUD counter shows your lives), a mark icon on the marked frog, and an edge arrow to the flock.
- **Online:** the host decides the mark, the flock and the lives and sends them to friends.

## Stash Smash (team party mode, decided 2026-12-08)
- **Two teams, Red vs Blue, split evenly** and filled with bots: you + 1 bot vs 2 bots solo, 3v3 with 6 frogs. Online: seats alternate teams and the lobby lets players switch. A team tint and a banner mark the side; skins and hats stay. Teammates never stomp each other and can share a pad.
- **Nest:** each team has one large nest pad, fixed on its side of the pond, with its banner and a stash counter over it. It never sinks and never burns.
- **Carrying:** bugs in your mouth are at risk until banked. **They never digest in this mode** (no 10 s lock-in). The normal stomp cough-up (25%) and Glass Jaw apply, so a frog full of bugs is a target and loose bugs scramble as usual.
- **Banking:** land on your own nest and stay put for **1.5 s** to unload your mouth into the team stash (1 point per bug). A stomp, a stun or hopping off cancels the unload. Banked bugs are safe.
- **Raiding:** an enemy frog sitting on your nest **steals 1 bug per 2 s** from your stash into *its mouth* (so the thief still has to get home to bank them, and can be stomped on the way). The longer they sit, the more they take; several raiders on one nest each steal at their own rate. Defend by landing on them (a stomp stuns the raider and ends the steal while they're stunned) or by puffing as they land (bounces the raider off). A stunned frog doesn't steal.
- **Round:** one round, 4 minutes. The team with the most banked bugs at the buzzer wins; a tie goes to the team carrying more bugs, then shares. No target score.
- **Coins:** each frog gets 10 per bug it banked, plus 100 for the winning team and 25 for the losers. Payout multipliers and jackpots apply.
- **Hazards, twists and Sky stay on.** The bass and hawk treat the nests like any pad but never ambush a nest pad; lightning still hunts the frog with the most bugs.
- **Bots:** each team's bots play carrier (eat, then head home when the mouth is full or time is short), raider (go sit on the enemy nest when its stash is big and it's lightly defended) or defender (stay within a hop of home, stomp whoever lands there). Roles shift with the score; the 2-chaser cap and grudges still apply.
- **Mode choice:** the slot's Mode reel and Round Setup's Mode setting, like the other party modes.
- **HUD:** team scores (banked, plus carried), a nest arrow for each nest, bugs-carried counter, unload ring on the nest, team tint on every frog and a banner colour on the scoreboard.
- **Achievements:** Pantry Bandit (steal 20 bugs in one match), Full Larder (bank 50 in one match), Home Guard (stomp 5 raiders off your nest in one match).
- **Online:** the host decides stashes, steals and teams and sends them to friends.

## Lily Rally (party mode, decided 2026-12-09)
- **A race around the pond.** One round. The course is a ring-shaped loop of hoops with a random direction each match, 3 laps. Each lap has **2 scoring gates** (one per half lap), so 6 scoring gates in all. Between them sit **3 checkpoints per half lap that score nothing but must be passed in order**, so cutting across the pond never helps. Scoring gates are big and gold; checkpoints are smaller and dim; each frog sees only its own next hoop bright, with an edge arrow.
- **Hoops are directional** (chevrons show the way). You pass one by flying through it the right way, or by landing inside its ring (about 4 m wide); either counts.
- **Scoring:** the 1st frog through a scoring gate scores 3, the 2nd 2, the 3rd 1. The first frog to finish all 6 scoring gates gets a finish bonus and starts a 20 s countdown for everyone else; a 4-minute cap ends the race anyway. Most points wins (ties: further along the course, then bugs eaten).
- **Falling in:** drowning, the bass or the hawk puts you back on a safe pad near your **last checkpoint** after 1.5 s. No points are lost.
- **Stomps and puffs:** the normal stomp (25% of bugs coughed up), but the **stun is 0.5 s in this mode** to keep it competitive. A puffed frog bounces the attacker off as usual.
- **The leader is a target.** The frog in front glows. Its pads sink faster the further ahead it is (the heavy-frog rule), bots weigh stomping it higher (the 2-chaser cap stays), the **hawk swoops at first place more often and the bass goes for first place first** (telegraphs stay). **Stomping the leader pays a flat +2 points.** Trailing frogs fling up to 25% farther (scaled by how far behind they are).
- **Bugs and power-ups stay on.** Bugs give coins and tiebreaks only (no race points), and eating adds weight, so greed sinks your pads faster. Power-ups work as boosts. Hazards, twists and Sky stay on, except Hungry and Eruption, which opt out of this mode.
- **HUD:** position ("2nd of 4"), scoring-gate counter, lap counter, a next-hoop edge arrow and a small mini-map of the loop with a dot per frog.
- **Bots:** racers fling at their next hoop (with the usual difficulty-scaled aim error); bots well behind turn blockers and go for the leader. Grudges still apply.
- **Mode choice:** the slot's Mode reel and Round Setup's Mode setting, like the other party modes. Payout multipliers and jackpots apply; coins pay by placing, plus a bonus per scoring gate won.
- **Online:** the host decides hoop passes, scores and the leader and sends them to friends.
- **Achievements (planned):** Hoop Dreams (first through 5 scoring gates in one race), Photo Finish, Pace Car (win without ever leading until the last gate).
- **As built:** `src/LilyRally.js` (`window.__rally` tunes the course, scoring, catch-up, weight and bounty; `window.__rallyBots` the bots' hoop pull in `src/Rivals.js`). The race runs round the outer ring of the pond: in this mode the pads are laid out as a track (`raceTrack` in `src/LilyPads.js`) whose centre line sits `inset` (15 m) inside the shoreline, with inside, middle and outside lanes a hop apart and only a scattering of pads in the middle. The 8 hoops are spaced evenly along it (about 400 m a lap), each over a big pad; hoop 8 is the start line. A seed picks the start and direction, and the host sends it so friends lay the same track. Hoops are 3.4 m fly-through radius (gates 1.25×), landing inside 4.6 m also counts, and only your next hoop is bright. Mode weight on the Mode reel is 1 (like the other party modes); Hungry and Eruption opt out (the slot rerolls them). Stun time is shortened with `setStunTime` in `src/Combat.js`. The mini-map and lap/hoop counter sit bottom-left. Narrator lines are in `RALLY_LINES` and `tools/doc-v3-lines.tsv` (unrecorded). Not built yet: the planned achievements.
- **Changed after the first playtest (it was hard to tell why someone else had the lead):** checkpoints are wide arches spanning the track (`cpHalf` 10 m either side, crossed forwards at any height, or land on the pad under them); only the two gold scoring gates are hoops. Race order is hoops passed plus the fraction of the way to the next one, and the lead changes only once a frog is clearly in front (`takeLead`). The scoreboard lists frogs in race order with metres behind the front and their points (★). Going past a gate or checkpoint without it counting shows "Missed … go back", and ranks you at your last checkpoint.
