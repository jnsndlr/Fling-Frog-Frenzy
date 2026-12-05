# Voice script v2: two jobs

**Documentarian:** the slow, dry lines go where the game slows down: start screen, round intros, respawns, pause and results. During play he only gets **quick asides of 1–2 s**, used rarely.
**Arena Announcer:** owns the live action, unchanged from v1 (clock, rounds, events).

Trigger key:
- ✅ wire-able today: the hook already exists in the code.
- 🟡 small new trigger: a counter or timer we'd add (noted in each row).
- 🔴 needs a new mechanic or system.

---

## 1. Start screen: rotating lines (`doc-title-<n>`)
Plays a few seconds after the title shows, then another line every ~20–30 s while you sit there. Shuffled, no repeats.
Trigger: title visible ✅ (`titleEl.hidden === false`, the Play button, and Quit to title from the pause menu).

| # | Line |
|---|---|
| 1 | The marsh. Home to three frogs… and you. |
| 2 | Here, in the shallows, the frog prepares for battle. Mostly by sitting. |
| 3 | Every frog dreams of glory. Most of them drown first. |
| 4 | The lily pad. A frog's most trusted friend. Until it sinks. |
| 5 | We've been filming this marsh for three years. Nobody has learned anything. |
| 6 | It's quiet. Too quiet. Press Play, would you? |
| 7 | The bugs are plentiful. The frogs are not careful. |
| 8 | Somewhere out there, a bass is thinking about you. |
| 9 | Our crew has asked me to stop getting attached to the frogs. |
| 10 | The tongue: twelve times the length of the body. Zero times the sense. |
| 11 | Brutus, the largest frog in the marsh. He'd like you to know that. |
| 12 | Sly. Never trust a frog that smiles. |
| 13 | Gulp. Not a fighter. A diner. |
| 14 | Whenever you're ready. The frogs certainly aren't. |

Only after a long wait (🟡 a title idle timer, e.g. 60 s+):
| 15 | Still here? Remarkable. The frog, too, has nowhere to be. |
| 16 | In nature, hesitation is fatal. In menus, apparently not. |

## 2. Match / round intros (`doc-intro-*`)
Plays after "ROUND ONE!… FLING!", or before the Announcer if we hold "FLING!" back for ~2 s, which would make it a proper cold open.

| Event | Trigger | Lines |
|---|---|---|
| match-start | Play / Play again ✅ | 1. Three rounds. Three minutes each. One very small pond. 2. Four frogs enter. Four frogs, frankly, will leave. Repeatedly. 3. Let the frenzy… begin. |
| round-2 | round 2 start ✅ | 1. Round two. The survivors have learned nothing. 2. The marsh resets. The grudges do not. |
| round-3 | round 3 start ✅ | 1. The final round. Everything comes down to this pond. 2. Round three. Tensions rise. As does the water temperature. |
| exhibition | round 3 played after the match is decided ✅ | 1. The match is decided. They're doing it again anyway. For pride. 2. An exhibition. Like a real round… but sillier. |
| leading-in | round 2/3 start, player has more round wins ✅ (`roundWins`) | 1. Our frog leads the series. The others have noticed. |
| trailing-in | round 2/3 start, player is behind ✅ | 1. Behind… but not beaten. Not yet, anyway. |

## 3. During play: quick asides only (`doc-q-*`, 1–2 s each, dry, a bit faster)
Use these sparingly: about one every 20–30 s at most, and only after the Announcer finishes.

| Event | Trigger | Lines |
|---|---|---|
| drown | player drowns ✅ | 1. Splash. 2. Sank. 3. Glub. 4. Not a swimmer, then. |
| burn | player burns ✅ | 1. Cooked. 2. Crispy. 3. Medium-well. |
| bass | eaten by the bass ✅ | 1. Lunch. 2. Fish food. 3. Gulp. Wrong gulp. |
| hawk | taken by the hawk ✅ | 1. Airlifted. 2. Bon voyage. 3. Takeaway. |
| stomp | player stomps a rival ✅ | 1. Flattened. 2. Brutal. 3. Rude. Effective. |
| stunned | player stomped ✅ | 1. Ow. 2. Squashed. 3. Seeing stars. |
| puff | puff saves the player ✅ | 1. Puffed. Saved. 2. Inflated. Undefeated. |
| haul | every 5th bug ✅ | 1. Greedy. 2. Five. 3. Still hungry. |
| fling | full-power fling ✅ | 1. Ambitious. 2. Wheee. 3. Committed. |
| closecall | left a sinking pad just in time ✅ | 1. Close. 2. Phew. |
| lead | player takes the lead ✅ | 1. He leads! 2. Top frog. |
| lostlead | player loses the lead ✅ | 1. Overtaken. 2. Demoted. |
| sparkle | player eats the Sparklebug ✅ | 1. Magnificent! 2. Sparkle-fed! |
| boil | boil phase ✅ | 1. It's getting warm. 2. Bath time. |
| eruption | lava phase ✅ | 1. Oh dear. Lava. 2. That's… not water. |
| idle | sitting 8 s ✅ | 1. Napping? Now? 2. Fish bait. |
| streak-deaths | 3 deaths in 30 s 🟡 (death timestamps) | 1. Again? 2. A pattern emerges. |
| skip | first stone-skip of the round 🟡 (hook in the skip code) | 1. Skipping! A frog, skipping! |
| last-10 | 0:10 left, player leading 🟡 (check at the 10 s call) | 1. Hold on… hold on… |
| photo-finish | 0:10 left, lead within 1 bug 🟡 | 1. It's neck and neck. Well. Neck and… frog. |

## 4. Respawn (`doc-respawn-*`): the best spot for longer lines in play
Plays when the player drops back in: a natural pause, and the player isn't busy yet. Replaces the death line when the death aside was skipped.
Trigger: `respawnFrog()` ✅. Optionally pick by cause (🟡 store the last death cause, about 3 lines of code).

| Cause | Lines |
|---|---|
| any | 1. And he's back. Nature abhors a vacuum. 2. Reincarnation. Common, in frogs. Apparently. 3. Another life. He'll waste this one too. |
| drown | 1. Fished out, and none the wiser. |
| burn | 1. Slightly singed. Spiritually unchanged. |
| bass | 1. Spat out. Even the bass has standards. |
| hawk | 1. Dropped back in. Return to sender. |

## 5. Pause menu (`doc-pause-*`)
Trigger: Esc pause ✅ (`setPaused(true)`). This is the one place he whispers on purpose.

| Lines |
|---|
| 1. [whispering] We've paused filming. The frogs don't know. |
| 2. [whispering] A rare moment of stillness. Treasure it. |
| 3. [whispering] Take your time. The bass will wait. It's very patient. |

## 6. Results / match end (`doc-result-*`): the second slow spot
Plays over the results panel, after "ROUND OVER!" (and "MATCH OVER… WE HAVE A CHAMPION!").

| Event | Trigger | Lines |
|---|---|---|
| round-win | player won the round ✅ | 1. Victory. Small, damp… but victory. 2. The round goes to our frog. He'll be unbearable now. |
| round-lose | player lost ✅ | 1. Not this time. The marsh is a harsh teacher. 2. Defeated. He'll blame the pads. |
| round-tie | player shares the win ✅ | 1. A shared victory. How… cooperative. |
| nobody | nobody ate a bug ✅ | 1. Not a single bug. Remarkable restraint. Or incompetence. |
| match-win | player wins the match ✅ | 1. Champion of the marsh. Generations of frogs will tell of this. Briefly. 2. And so, a legend is born. A small, slimy legend. |
| match-lose | rival wins the match ✅ (per rival 🟡 if we want named lines) | 1. Brutus reigns. The marsh sighs. 2. Sly takes it. Of course he does. 3. Gulp wins. Nobody saw that coming. Least of all Gulp. |
| big-haul | player won with 30+ bugs ✅ (`count`) | 1. Thirty bugs. That frog will not fly again for a week. |
| blowout | player won by 10+ ✅ | 1. A massacre. Of bugs, mainly. |
| squeaker | won or lost by 1 ✅ | 1. By a single bug. The narrowest of margins. |
| most-deaths | player died 5+ times 🟡 (death counter) | 1. He died five times. Persistence… is also a strategy. |
| no-deaths | player never died 🟡 | 1. Not a single death. Unheard of. Possibly cheating. |

## 7. Announcer (unchanged from v1). Possible additions:
| Line | Trigger |
|---|---|
| GET READY! | before "ROUND X" ✅ |
| PLAYER ONE… WINS! / ROUND TO BRUTUS! etc. | round winner ✅ (4 names × 1) |
| COMEBACK! | player takes the lead after trailing by 5+ 🟡 |
| HAT TRICK! | player stomps 3 in one round 🟡 (stomp counter) |
| DOUBLE STOMP! | 2 stomps within 5 s 🟡 |
| LAST STAND! | 0:30 left, player last place 🟡 |

## Ideas that need a new mechanic (🔴)
- **Instant replay narration:** "Let's see that again…" over a slow-mo replay of a big stomp or death. Needs a replay system.
- **Rival bios on the start screen:** the camera cuts to each rival while he introduces them. Needs a title-screen camera sequence.
- **Golden fly / rare bug:** "A golden fly. I've only seen one before. I ate it." Needs a rare bug type.
- **Weather (rain):** "Rain. The frogs are delighted. The bugs are not." Needs weather.

## Rough count to record
Title 16 + intros ~13 + quick asides ~40 + respawn 8 + pause 3 + results ~16, so **about 95 short Documentarian lines**. The quick asides are 1–2 s each, so they're cheap. That's about 3,000–3,500 credits at 1 take each.
