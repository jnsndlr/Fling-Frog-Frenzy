// Documentarian (player play-by-play) and Arena Announcer clips, voiced with ElevenLabs (eleven_v4)
// into public/voice/. Script and trigger notes: docs/voice-script.md.
// Voices: Documentarian = 5rOuCGUny5hV1sPlr6Y3, Arena Announcer = xdMOCiXCe5AIprHBxvM9.

/** Documentarian events; each has 3 takes: voice/doc-<event>-<n>.mp3. */
export const DOC_EVENTS = [
  'round', 'fling', 'haul', 'stomp', 'puff', 'stunned', 'drown', 'burn', 'bass', 'hawk',
  'closecall', 'eruption', 'sparkle', 'lead', 'lostlead', 'idle', 'win', 'lose',
];
export const DOC_TAKES = 3;

/** Announcer callouts: voice/ann-<key>.mp3. */
export const ANN_KEYS = [
  'round-1', 'round-2', 'round-3', 'final-round', 'exhibition', 'fling', 'round-over', 'match-over',
  'champion', '2min', '1min', '30s', '10s', '5', '4', '3', '2', '1', 'boil', 'eruption', 'sparkle',
  'sparkle-eaten', 'stomp', 'new-leader',
];

export const docFile = (event, n) => `voice/doc-${event}-${n}.mp3`;
export const annFile = (key) => `voice/ann-${key}.mp3`;

export const VOICE_FILES = [
  ...DOC_EVENTS.flatMap(e => Array.from({ length: DOC_TAKES }, (_, i) => docFile(e, i + 1))),
  ...ANN_KEYS.map(annFile),
];
