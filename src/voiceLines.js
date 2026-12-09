// Documentarian-only voice set (v3 experiment): he is the sole announcer. Voiced with ElevenLabs
// (eleven_v4, voice 5rOuCGUny5hV1sPlr6Y3) into public/voice/doc3-<key>-<n>.mp3.
// Script: tools/doc-v3-lines.tsv. Split list: tools/doc-v3-split.txt.

/** Line key → number of takes. */
export const LINES = {
  title: 14, titlewait: 6, welcome: 9, welcomeback: 2, settings: 5, lobby: 6, finish: 6,
  'intro-match': 3, 'intro-match5': 1, 'intro-match6': 1, 'intro-r2': 2, 'intro-r3': 2, 'intro-exhib': 2, 'intro-leading': 1, 'intro-trailing': 1,
  'call-round1': 1, 'call-round2': 1, 'call-final': 1, 'call-exhib': 1, 'call-go': 2, 'call-marks': 1, 'call-set': 1, 'call-fling': 1,
  'call-roundover': 1, 'call-matchover': 1,
  'call-2min': 1, 'call-1min': 1, 'call-30s': 1, 'call-10s': 1,
  'call-5': 1, 'call-4': 1, 'call-3': 1, 'call-2': 1, 'call-1': 1,
  'call-king': 1, 'k-crown': 1, 'k-dethroned': 1, 'k-move': 1, 'k-sunk': 1, 'k-contested': 1,
  'call-sparkle': 2, 'call-sparkleeaten': 1, 'call-newleader': 2,
  'call-roundwin-player': 1, 'call-roundwin-brutus': 1, 'call-roundwin-sly': 1, 'call-roundwin-gulp': 1,
  'q-drown': 4, 'q-burn': 3, 'q-bass': 3, 'q-hawk': 3, 'q-stomp': 3, 'q-stunned': 3, 'q-puff': 2,
  'q-haul': 3, 'q-fling': 3, 'q-closecall': 2, 'q-lead': 2, 'q-lostlead': 2, 'q-sparkle': 2,
  'q-boil': 2, 'q-idle': 2, 'q-streak': 2, 'q-skip': 1, 'q-last10': 1, 'q-photo': 1,
  'q-comeback': 1, 'q-doublestomp': 1, 'q-hattrick': 1, 'q-laststand': 1,
  'respawn-any': 3, 'respawn-drown': 1, 'respawn-burn': 1, 'respawn-bass': 1, 'respawn-hawk': 1,
  pause: 3,
  'result-roundwin': 2, 'result-roundlose': 2, 'result-tie': 1, 'result-nobody': 1,
  'result-matchwin': 2, 'result-matchlose-brutus': 1, 'result-matchlose-sly': 1, 'result-matchlose-gulp': 1,
  'result-haul10': 1, 'result-haul20': 1, 'result-haul30': 1, 'result-haul40': 1, 'result-bugpocalypse': 1, 'result-retire': 1, 'result-blowout': 1, 'result-squeaker': 1, 'result-deaths': 1, 'result-nodeaths': 1,
};

export const lineFile = (key, n) => `voice/doc3-${key}-${n}.mp3`;

export const VOICE_FILES = Object.entries(LINES).flatMap(([k, n]) => Array.from({ length: n }, (_, i) => lineFile(k, i + 1)));
