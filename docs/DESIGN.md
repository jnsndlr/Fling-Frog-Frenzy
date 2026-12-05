# Fling Frog Frenzy — Design (OpenGame Jam #1)

**Deadline:** 2026-12-18 11:59pm PT. **Pitch:** a 3D frog brawl on a sinking lily-pad pond. You and 3 named rival bots fling yourselves between pads to eat bugs; most bugs at the buzzer wins.

## What carries over from the prototype (and what doesn't)
The prototype (`index.html`, `src/main.js`, `src/FrogController.js`, `frog.glb`) is a single-frog toy: drag-to-slingshot with the tongue stuck to the launch spot, spring-chain floppy limbs, blink/jaw/tongue-dart, slow-mo, an OrbitControls camera and a debug HUD. Plain JS, three@0.170 loaded from the unpkg CDN.

- **Carries over:** theme, setting, the frog art (`frog.glb` / `frog.blend`), the *feel* we're aiming for. General helpers (spring math, screen-to-ground raycast) may be rewritten freely.
- **Rebuilt from scratch (jam rule: new work):** all gameplay — fling, physics, pads, bots, scoring, camera, HUD. New repo layout: Vite + TypeScript.
- **Must fix for the rules:** the CDN import map breaks the offline requirement, so three is bundled through Vite. `frog.glb` is 6.8 MB, so compress it (Draco/meshopt + texture resize, target under 1.5 MB) for the performance score.

## Core loop (locked)
- **Fling:** mouse-drag back from your frog, release. Jump distance = drag length only (weight never changes it, so hops stay predictable); a **fat frog sinks pads faster**.
- **Score:** bugs eaten. 3-minute rounds, 3 rounds; 1st/2nd/3rd score 3/2/1 points, most points after round 3 wins.
- **Stomp (shared pads):** landing on a pad that already has frogs on it stomps **every** frog there: each coughs up ceil(25%) of its bugs as grabbable bugs and is stunned for 3 s (dizzy stars). The attacker stays on the pad.
- **Death:** being eaten or drowning drops you to 0, and your bugs burst out in a pile-up scramble. Respawn on a safe pad after a short delay.
- **Puff (Shift / right-click, 5 s cooldown, 1.2 s active):** each occupant defends on its own. A frog puffed when the attacker lands isn't stunned, and the attacker is bounced into the water and loses ceil(25%) of its bugs; occupants who didn't puff are still stunned. Puff also keeps you afloat on a sinking pad (a puffed frog barely weighs on it). It can't save you twice in a row. Bots puff with a per-personality reaction chance (Gulp most, Brutus least).
- **Hazards hunt:** the **hawk** dives at the bug leader (with a telegraphed shadow); **fish** lurk under crowded pads.
- **Events:** the **green sparkle bug** is worth a lot, spawns mid-round, and pulls everyone together.
- **In-round escalation:** calm (0:00–1:00), then boiling water (pads shrink, steam vents), then lava breakout (1 lava pad cracks open per 15 s).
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
