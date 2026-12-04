# Voice script — Documentarian & Arena Announcer

## Mixing rules
1. **Documentarian** (player-only play-by-play) — top priority. Cuts NPC barks. If the Announcer is talking, waits up to 1 s for it to finish, otherwise skips the cue. One line at a time; cues during a line are dropped. Cooldown ~20–40 s.
2. **Arena Announcer** (time, round, event callouts) — plays over everything except the Documentarian, under whom it ducks to 50%. Cuts NPC barks.
3. **NPC barks** — only when neither voice is talking; cut/blocked barks are dropped.

Triggers verified against the code (no eliminations: deaths respawn, score = bugs eaten, best of 3 rounds of 3:00, phases calm 0:00 / boil 1:00 / lava 2:00).

## Documentarian — `doc-<event>-<n>.mp3`
| Event | Trigger | Lines |
|---|---|---|
| round | round start | 1. And so our frog emerges… blinking… into a world that wants him dead. 2. Observe. The common marsh frog. Uncommonly overconfident. 3. A new day in the marsh. Our hero has learned nothing from yesterday. |
| fling | long player fling | 1. And here… the frog commits. A bold leap. And frankly… a foolish one. 2. Extraordinary. Airborne for nearly two seconds, and not one plan between them. 3. He leaps not because he must… but because he can. Which is worse. |
| haul | every 5th bug | 1. Remarkable. The tongue — twelve times the length of its body — and not a single bug safe from it. 2. Five bugs. And still… he hungers. 3. A feast. He will regret this when he tries to jump. |
| stomp | player stomps a rival | 1. A crushing blow. The marsh will speak of this for days. 2. From above, without warning… the oldest trick in the swamp. 3. And down he comes. Elegance… is not required. |
| puff | player puff repels a stomp / saves a sinking pad | 1. Threatened, he swells to twice his size. Intimidating to absolutely no one. 2. The puff. A display of dominance… and trapped air. 3. Behold… the frog, at maximum volume. |
| stunned | player gets stomped | 1. Dazed. Confused. Briefly reconsidering his life choices. 2. Our frog appears to be… buffering. 3. There is a lesson here. He will not learn it. |
| drown | player drowns | 1. Nature… as ever… is unforgiving. He will not be getting out of that one. 2. And the marsh takes him back. Quietly. Without ceremony. 3. A frog. That drowned. I've seen it all now. |
| burn | player burns (lava / white-hot stone) | 1. The stone grows hot. Our frog… stays exactly where he is. 2. He senses the heat. He chooses comfort. A fatal combination. 3. And so… he is cooked. A delicacy, in some cultures. |
| bass | player eaten by the bass | 1. From the depths… the bass. And our frog becomes… lunch. 2. He was warned. Well… he wasn't. But he should have been. 3. Sit still too long in these waters… and the waters sit on you. |
| hawk | player carried off by the hawk | 1. And from above… the hawk. Our frog is going on a journey. 2. Up, up and away. He did not book this flight. 3. The leader, plucked from the marsh. Success… has its price. |
| closecall | player leaves a sinking pad just in time | 1. The pad sinks… and our frog, against all reason, survives. 2. Closer than he'd care to admit. 3. Luck, it seems, is also a survival strategy. |
| eruption | lava phase starts | 1. The marsh grows warm. Our frog, regrettably… has not noticed. 2. The ground trembles. Our hero scratches himself. 3. Fire, from below. Not in the brochure. |
| sparkle | player eats the Sparklebug | 1. He's caught it! The sparklebug! A moment I have waited decades to witness. 2. Rarely seen… and now, never to be seen again. Delicious. 3. Shimmering, iridescent, magnificent… and gone in a single gulp. |
| lead | player takes the lead | 1. Against every prediction… our frog rises. 2. The underdog. Or rather… the underfrog. 3. A stunning reversal. The marsh hierarchy trembles. |
| lostlead | player loses the lead | 1. And just like that… the crown slips. 2. Overtaken. He pretends not to mind. He minds. 3. Fame in the marsh is fleeting. As is this frog's lead. |
| idle | player sits on a pad a long time | 1. Our frog… contemplates. Or perhaps he's asleep. 2. Stillness. The great predator waits. Or has forgotten what he was doing. 3. Patience is a virtue. Not one he usually has. |
| win | player wins round/match | 1. Victory. Small, damp… but victory nonetheless. 2. And so… the marsh has a new king. For now. 3. Triumphant. He will be insufferable about this. |
| lose | player loses round/match | 1. Not every story has a happy ending. This one certainly doesn't. 2. Defeated… but alive. Mostly. 3. And that… is why we don't leap first and think later. |

## Arena Announcer — `ann-<event>.mp3`
| File | Line | Trigger |
|---|---|---|
| round-1 / round-2 / round-3 | ROUND ONE! / ROUND TWO! / ROUND THREE! | round start |
| final-round | FINAL ROUND! | round 3 (or match point) |
| exhibition | EXHIBITION ROUND! | round 3 played anyway |
| fling | FLING! | play begins |
| round-over | ROUND OVER! | buzzer |
| match-over | MATCH OVER! | match decided |
| champion | WE HAVE A CHAMPION! | match winner shown |
| 2min / 1min / 30s / 10s | TWO MINUTES REMAINING! / ONE MINUTE REMAINING! / THIRTY SECONDS! / TEN SECONDS! | clock |
| 5 / 4 / 3 / 2 / 1 | FIVE! … ONE! | final countdown |
| boil | THE MARSH IS BOILING! | boil phase (1:00) |
| eruption | ERUPTION! | lava phase (2:00) |
| sparkle | SPARKLEBUG! | Sparklebug appears |
| sparkle-eaten | SPARKLEBUG… DEVOURED! | any frog eats it |
| stomp | STOMP! | any stomp |
| new-leader | NEW LEADER! | lead changes hands |

Cut from the first draft (no matching mechanic — no eliminations or kill streaks): DOUBLE/TRIPLE FLING, FIRST BLOOD, REVENGE, FLAWLESS, LAST FROG STANDING, SUDDEN DEATH, "player gets hauled".
