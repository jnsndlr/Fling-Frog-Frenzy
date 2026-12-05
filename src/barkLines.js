// Rival bark lines, voiced offline with ElevenLabs (eleven_v4) into public/barks/<name>-<event>-<n>.mp3.
// The [bracketed] direction tags were part of the prompt; they're stripped for the speech bubble.
// Voices: Brutus = Fjalar (TLS15X9bCEDl1vGoUK57), Sly = Callum (N2lVS1w4EtoT3dr4eOWO), Gulp = Quibble (Pc8v3DjQV7T6YEsmz5IE).
export const BARK_LINES = {
  "Brutus": {
    "taunt": [
      "[shouting, menacing] This pond's MINE, tadpole!",
      "[sneering] Hop along home, little tadpole.",
      "[booming laugh] Is that all the jumping ye've got?",
      "[growling] Every bug here pays tax to Brutus!",
      "[mocking] Ooh, wee frog thinks he's a contender.",
      "[bellowing] Out of my pond, ye soggy sprat!"
    ],
    "stomp": [
      "[triumphant roar] SQUASHED!",
      "[gleeful] Flat as a lily pad!",
      "[roaring] Down ye go!"
    ],
    "stunned": [
      "[furious] Who DARES?!",
      "[dazed growl] Och… my head…",
      "[enraged] Ye'll pay for that!"
    ],
    "drown": [
      "[gurgling, outraged] Glub — not fair!",
      "[spluttering] Who put WATER in the pond?!",
      "[gargling rage] I'll be back, mark me!"
    ],
    "puff": [
      "[defiant] Can't sink me!",
      "[booming] Brutus does not SINK!",
      "[smug] Built like a boulder!"
    ],
    "haul": [
      "[flexing, growling] More muscle!",
      "[chomping] Another for the king!",
      "[satisfied grunt] That's the stuff!"
    ],
    "round": [
      "[booming] Bow to Brutus!",
      "[triumphant] That's how it's done!",
      "[laughing] Kneel, the lot of ye!"
    ],
    "match": [
      "[victorious bellow] KING of the pond!",
      "[roaring] Undefeated! UNDEFEATED!",
      "[proud bellow] Carve my name in the mud!"
    ],
    "lead": [
      "[booming] Brutus leads! As it should be!",
      "[gloating] Look who's on top now!",
      "[laughing] Top of the pond, where I belong!"
    ],
    "lostlead": [
      "[outraged] WHAT? Who's ahead of me?!",
      "[furious] That lead is MINE, give it back!",
      "[growling] Enjoy it while it lasts, whelp."
    ],
    "sparkle": [
      "[greedy roar] That shiny one's MINE!",
      "[excited bellow] A sparkle bug! Out of my way!",
      "[hungry growl] Come here, ye glittery wee thing!"
    ],
    "lava": [
      "[panicked] Lava?! Nobody said LAVA!",
      "[yelping] Hot hot HOT! My toes!",
      "[shouting] The pond's on FIRE! Run!"
    ],
    "bass": [
      "[startled] Gah! Big fish! BIG FISH!",
      "[shouting] Keep yer fins off me, ye overgrown minnow!",
      "[shaken] That thing nearly swallowed a king!"
    ],
    "hawk": [
      "[alarmed] Hawk! Heads down!",
      "[defiant] Try lifting ME, bird-brain!",
      "[nervous] I'm… too heavy for ye. Right? RIGHT?"
    ],
    "snake": [
      "[disgusted] Ugh, snake in the reeds!",
      "[backing off] Off the bank, snake!",
      "[bravado wobbling] I'm not scared of a… big… long… nope."
    ]
  },
  "Sly": {
    "taunt": [
      "[sly whisper] Psst… nice bugs. Shame if someone took ’em.",
      "[purring] You jump like a wet sock.",
      "[whispering] I'll be right behind you. Always.",
      "[sing-song] Your bugs, my bugs… what's the difference?",
      "[amused] Cute strategy. Truly. Adorable.",
      "[conspiratorial] Between you and me? You're losing."
    ],
    "stomp": [
      "[smug chuckle] Thanks for the leftovers!",
      "[smirking] Oops. Did I do that?",
      "[laughs] Mind if I help myself?"
    ],
    "stunned": [
      "[wincing] Ow… that was rude.",
      "[annoyed hiss] Cheap shot.",
      "[groaning] Okay… I'll remember that."
    ],
    "drown": [
      "[sputtering, unconvincing] I meant to do that…",
      "[gargling] Totally… on purpose…",
      "[sputtering] Just… taking a dip."
    ],
    "puff": [
      "[mocking] Ha, missed me.",
      "[laughs] Too slippery for you.",
      "[teasing] Close! Not really."
    ],
    "haul": [
      "[sneaky] Finders keepers.",
      "[smug] Mine now.",
      "[chuckling] Easy pickings."
    ],
    "round": [
      "[self-satisfied] Slick as ever.",
      "[smug] Did anyone else even try?",
      "[laughs softly] Too easy."
    ],
    "match": [
      "[gloating] Too clever by half. [laughs] Ha!",
      "[gloating] Champion of the pond. Obviously.",
      "[chuckles] Never stood a chance, darlings."
    ],
    "lead": [
      "[smug] Oh look, I'm winning. Shocking.",
      "[purring] Out in front. Fancy that.",
      "[sly chuckle] Quietly taking the lead…"
    ],
    "lostlead": [
      "[irritated] Hmm. That wasn't in the plan.",
      "[tight laugh] Fine. Have a turn.",
      "[scheming] Lead's yours… for now."
    ],
    "sparkle": [
      "[gasping, delighted] Ooh, shiny! I want it.",
      "[sneaky whisper] Nobody move. That sparkle's mine.",
      "[excited] Now THAT is a prize worth stealing!"
    ],
    "lava": [
      "[alarmed] Okay, that is NOT a hot tub!",
      "[panicking] Lava? We're doing lava now?!",
      "[yelping] My feet! My beautiful feet!"
    ],
    "bass": [
      "[shrieking] Fish! Big, toothy fish!",
      "[nervous laugh] Nice fishy… stay down there.",
      "[relieved] Better you than me, pal."
    ],
    "hawk": [
      "[hissing] Hawk! Look small!",
      "[nervous] Grab the big one, bird. Not me.",
      "[ducking] Nope, nope, nope!"
    ],
    "snake": [
      "[uneasy] Something's slithering…",
      "[whispering] Snake. Stay off the bank.",
      "[disgusted] Ew. Scales. Hate scales."
    ]
  },
  "Gulp": {
    "taunt": [
      "[hungry, sniffing] Mmm, I can smell snacks from here.",
      "[giggling] Are you gonna eat that? Can I?",
      "[slurping] My tummy says your bugs look yummy.",
      "[cheerful] Last one to the snacks is a tadpole!",
      "[munching] Mmf… sorry, what? I was eating.",
      "[sing-song] Snacky snack, come to Gulp!"
    ],
    "stomp": [
      "[excited] Cough it up, cough it UP!",
      "[happy] Bugs everywhere! Yay!",
      "[slurps] Thanks for sharing!"
    ],
    "stunned": [
      "[indignant] Hey! My lunch!",
      "[whiny] Owie! Not the belly!",
      "[dizzy] Whoa… pond's spinning…"
    ],
    "drown": [
      "[sinking, gasping] Too… heavy…",
      "[bubbling] Shoulda… skipped… dessert…",
      "[gurgling] Help… I'm… blub…"
    ],
    "puff": [
      "[proud, puffing up] Big boy coming through!",
      "[proud] Can't move the Gulp!",
      "[giggling] Extra padding, baby!"
    ],
    "haul": [
      "[burps] Burp. Oh, pardon me.",
      "[satisfied] Mmm… crunchy!",
      "[happy] Yummy yummy in my tummy!"
    ],
    "round": [
      "[greedy cackle] Mine, all mine!",
      "[cheering] Full belly, full win!",
      "[giggles] I ate the most! I win!"
    ],
    "match": [
      "[overjoyed] The whole pond's my pantry now!",
      "[ecstatic] Champion of snacks! Forever!",
      "[happy belch] Best… meal… EVER!"
    ],
    "lead": [
      "[delighted] Ooh, I'm winning? Neat!",
      "[excited] Most bugs! Mine! Mine!",
      "[giggles] Top of the menu, baby!"
    ],
    "lostlead": [
      "[whining] Hey! Those were MY bugs!",
      "[pouty] No fair, I was gonna eat those!",
      "[grumpy] My tummy's sad now."
    ],
    "sparkle": [
      "[gasping] Ooh! Rainbow snack!",
      "[squealing] Sparkly bug! Dibs! DIBS!",
      "[drooling] It's so pretty… and so crunchy…"
    ],
    "lava": [
      "[panicking] Too spicy! TOO SPICY!",
      "[yelping] Lava! My bum's on fire!",
      "[wailing] I don't wanna be a frog kebab!"
    ],
    "bass": [
      "[screaming] The fish wants to eat ME?!",
      "[terrified] I'm the snack?! I'm never the snack!",
      "[whimpering] Big fish… big mouth… nope."
    ],
    "hawk": [
      "[terrified] Bird! Bird! Don't eat me!",
      "[squeaking] I'm too chubby to fly!",
      "[panicked] Hide me! Somebody hide me!"
    ],
    "snake": [
      "[scared] Eek! Snek!",
      "[nervous] Nice snakey… go eat a bug instead?",
      "[whimpering] It's looking at me like I look at bugs…"
    ]
  }
};

/** Every bark file, for preloading. */
export const BARK_FILES = Object.entries(BARK_LINES).flatMap(([name, evs]) =>
  Object.entries(evs).flatMap(([ev, lines]) => lines.map((_, i) => `barks/${name.toLowerCase()}-${ev}-${i + 1}.mp3`)));
