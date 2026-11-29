# Fling Frog Frenzy — Game Design Document

**Event:** OpenGame Game Jam #1 · **Deadline:** 2026-12-18 11:59pm PT
**Platform:** desktop browser (mouse + keyboard), static files, offline, no login/ads/payments
**Stack:** Three.js + Vite + TypeScript (new build; prototype is reference only)

## 1. Pitch
A 3-minute arcade brawl on a sinking lily-pad pond. You and 3 AI frogs fling yourselves pad to pad gobbling bugs. Stomp rivals to steal their bugs, dodge the hawk, survive the pond turning to lava. Most bugs at the buzzer wins. Then hit **Play Again**.

## 2. Session structure (arcade)
- **Title** → click to start (also unlocks audio).
- **Countdown 3-2-1** → **3:00 round** → **Results** (placement, bugs, best stomp/streak, personal best) → **Play Again** (one click / Space, back in under 2 s).
- No campaign, no unlocks, no meta. Local personal best saved in `localStorage`.
- Score = bugs in belly at the buzzer. Tiebreak: total bugs eaten this round.

## 3. Round timeline
| Time | Phase | What changes |
|---|---|---|
| 3:00–2:00 | **Calm** | Full pad field, steady bug spawns, fish dormant |
| 2:00–1:00 | **Boil** | Water bubbles/steams, pads shrink, fish active, hawk starts hunting |
| 1:00–0:00 | **Lava** | Lava breaks out: one pad cracks to lava every ~10 s, spawn rate up, sparkle bug guaranteed at 0:30 |
| 0:10 | **Final countdown** | Timer pulses, music up-tempo, bugs worth 2× |

## 4. Core mechanics
**Fling (left-drag).** Press on/near your frog, drag back, release. The tongue sticks to the pad as an anchor and the frog stretches back like a slingshot. The arc preview shows the landing spot. Power scales with drag distance (clamped).

**Belly weight.** Each bug in your belly:
- adds jump energy, so **fat frogs fly further**;
- sinks the pad you sit on faster;
- makes you bigger and a better hawk target.

**Pads.** They bob, and they sink under weight over time, so you have to keep moving. A fully sunk pad dunks you into the water. Pads resurface after a delay (not lava pads).

**Bugs.** Flies drift around pads. Auto-eat on contact, or **tongue-snap (Space / right-click)** for a short-range grab. The **green sparkle bug** is worth 10, darts erratically, and announces itself with a sound and an edge indicator.

**Stomp.** Land on a rival and they cough up ~30% of their bugs as loose bugs (anyone can grab them). You get a small bounce.

**Puff (Shift, cooldown ~6 s).** Inflate for ~0.6 s:
- A frog that stomps you while puffed is bounced off into the water and loses bugs instead.
- Puffing on a sinking pad or in water keeps you floating for the puff duration.
- It can't save you twice in quick succession: the cooldown is visible on the HUD ring.

**Death (eaten by the hawk or fish, drowned, or touched lava).** Belly drops to 0, all your bugs burst out in a fountain, and it causes a pile-up. Respawn after 2 s on a random safe pad with 1 s of invulnerability.

## 5. Hazards
- **Hawk:** from 2:00, it periodically targets the current **bug leader**. Its shadow telegraphs the dive for ~1.5 s. Puff or fling out to dodge.
- **Fish:** lurk under the most crowded pad (3+ frogs nearby). Ripples telegraph them, then they lunge.
- **Boiling water / lava:** the water kills faster in Boil; lava pads kill instantly.

## 6. AI rivals (3 bots)
One shared AI with weighted goals: chase the nearest or highest-value bug, stomp the leader, avoid sinking pads and hazards, puff when threatened. Give the bots different weights and tints so they feel distinct (one aggressive, one scavenger, one cautious). Add a small aim error and reaction delay so they're beatable. Difficulty doesn't change.

## 7. Camera, HUD and feedback
- Follow cam on the player (smoothed, slight look-ahead in the fling direction, small zoom-out while aiming).
- **Edge indicators** for off-screen rivals (with their bug counts), the hawk and the sparkle bug.
- Live **scoreboard** (4 rows, leader crown), **round timer**, belly counter and the puff cooldown ring.
- Juice: squash/stretch, floppy-limb ragdoll in the air, splash/steam/ember particles, hit-stop on stomps, screen shake on deaths, "+N" pop-ups.
- Handles window resize, and pauses when the tab is hidden.

## 8. Controls
| Input | Action |
|---|---|
| Left-drag | Aim + fling |
| Space / right-click | Tongue-snap |
| Shift | Puff |
| Esc | Pause |
| Space (Results) | Play again |

## 9. Prototype reference: mechanics to rebuild
Taken from the first-round prototype (`src/main.js`, `src/FrogController.js`, `frog.glb`). **Don't copy the code**: rebuild these behaviours in the new project. The numbers are starting points.

| Prototype mechanic | How it works there | Include in new build |
|---|---|---|
| Tongue-anchor slingshot | Press within 1.15 m of the frog → the tongue tip pins at the press point (0.24 m high). Dragging pulls the body back (max pull 2.4 m), and the frog faces the anchor | ✅ core fling |
| Launch velocity | horiz = dir × pull × 2.55 × power, vert = max(3.8, pull × 2.5 × power + 2.2), gravity 16 m/s² | ✅ base tuning; multiply by belly bonus |
| Min-pull cancel | Pulls under 0.18 m cancel the fling | ✅ |
| Tension squash/stretch | While pulling, Y squash 1→0.84, Z stretch 1→1.18, small lift; on launch 1.18/1.12 then a spring back | ✅ |
| Tongue snap-back | The tongue stays taut ~0.075 s after release, then whips back in | ✅ |
| Arc preview | 20-point ballistic line while aiming | ✅ (show landing marker on pads) |
| Flight pitch | Nose follows velocity (pitch ≈ −atan2(vy, max(h, 2.5)) × 0.72, eased) | ✅ |
| Spring-limb ragdoll | Verlet spring chains per limb with joint-angle cones (~115°) and wind drag; they blend to the rest crouch when grounded. "Floppiness" lerps drag 0.5→2.8 and stiffness 14→2.2 | ✅ signature visual |
| Tongue dart | One-shot tongue extend to a target with a hit callback (fly respawns) | ✅ becomes tongue-snap |
| Blink / jaw / breathing | Idle blink timer (~2.2 s), jaw open amount, breathing | ✅ idle life + jaw open on eat |
| Arena wall bounce | Circular arena (r 5.8) reflects velocity × 1.65 | ❌ replace with open pond (water = death) |
| Slow-mo | Global time scale 0.25 | 🔸 use briefly as a hit-stop/sparkle-catch effect only |
| OrbitControls camera | Free orbit | ❌ replace with follow cam |
| Debug HUD (power/floppiness sliders, demo fling) | Tuning panel | 🔸 keep as a dev-only `?debug` panel |
| Window resize | Updates camera aspect + renderer size | ✅ (jam requirement) |
| Frog asset | `frog.glb` (rigged: Spine, Head, Jaw, eyelids, tongue chain, limb chains), 6.8 MB | ✅ reuse art, but compress to < 1.5 MB (meshopt/Draco + smaller textures) and tint per frog |
| three via unpkg CDN | Import map from the web | ❌ bundle via Vite (offline requirement) |

## 10. Judging targets
- **Creativity:** belly-weight tradeoff, the hawk hunts the leader, puff counterplay.
- **Depth:** risk vs reward of carrying bugs, three escalation phases, stomp/puff mind games.
- **Fun:** short arcade loop, pile-up scrambles, comebacks in the final 10 s.
- **Performance:** 60 fps on integrated GPUs; instanced pads and bugs; compressed assets; one draw call per particle system.
- **Visual fidelity:** stylized water shader (calm, boil, lava), floppy limbs, particles, warm-to-hellish lighting shift over the round.
- **Sponsor tracks (optional):** ElevenLabs for pre-baked SFX/announcer lines shipped as static files; Meshy for the hawk and fish models.

## 11. Schedule (from 2026-11-29)
| Dates | Milestone |
|---|---|
| Nov 29–30 | Scaffold Vite+TS, bundle three, compress frog.glb, resize, `opengame` deploy dry-run (ask first) |
| Dec 1–3 | Fling + ragdoll limbs, pads + sinking, water/drown, follow cam, bugs + eating |
| Dec 4–6 | Stomp/cough-up, death pile-up, puff, 3 bots |
| Dec 7–9 | Round loop: timer, phases, scoreboard, edge indicators, results/play again, sparkle bug |
| Dec 10–11 | Hawk + fish. **Vertical slice, first private deploy** |
| Dec 12–14 | Water/lava shader, particles, lighting shift, SFX/music, title screen |
| Dec 15 | Feature freeze |
| Dec 16–17 | Perf pass, offline test, balance playtests, bugs |
| Dec 18 | Submit by noon PT |

**Cut order if behind:** fish, then the sponsor audio, then the lava phase (keep Boil only), then the sparkle bug.
