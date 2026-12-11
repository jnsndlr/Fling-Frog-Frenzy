import * as THREE from 'three';
import { takeLoss } from './Fairness.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { FrogController } from './FrogController.js';
import { Combat, puffAmount, PUFF_LOAD } from './Combat.js';
import { loadSkinTextures } from './Shop.js';

// RIVALS — three AI frogs sharing one brain, tuned by personality weights
// (docs/DESIGN.md, "Meta wrapper" B). They fling with the player's launch physics
// (main.js passes it in), eat with the tongue auto-snap, sink pads by weight, and
// drown/respawn like the player. Shared-pad landings go through `onLandShared` (wired to Combat in main.js).

import { iceFor, startSlide, iceStep } from './Ice.js';
import { twists } from './Modifiers.js';
export const RIVAL_DEFS = [
  {
    name: 'Brutus', title: 'the Bully', tint: '#c9503c', skin: './rivals/skins/brutus/', hat: 'helmet',
    w: { bug: 1.0, loose: 0.3, leader: 2.2, rival: 1.2, safety: 0.3, dist: 0.6, stomp: 3.0 },
    sparkle: 'bully',   // hunts whoever is closest to the SPARKLEBUG
    think: [0.6, 1.2], aimErr: 0.07, miss: 1.4, bugMassMul: 1.0, puff: 0.12, grudge: 1.6,
  },
  {
    name: 'Sly', title: 'the Scavenger', tint: '#8c6bd6', skin: './rivals/skins/sly/', hat: 'cap',
    w: { bug: 1.3, loose: 2.4, leader: 0, rival: 0, safety: 0.5, dist: 0.5, stomp: 0.3 },
    sparkle: 'lurk',    // hovers on pads near it, pounces when it lands close
    think: [0.5, 1.0], aimErr: 0.05, miss: 1.0, bugMassMul: 1.0, puff: 0.2, grudge: 0.8,
  },
  {
    name: 'Gulp', title: 'the Hoarder', tint: '#d9b13a', skin: './rivals/skins/gulp/', hat: 'crown',
    w: { bug: 1.6, loose: 0.2, leader: 0, rival: -0.6, safety: 2.5, dist: 1.4, stomp: 0 },
    sparkle: 'chase',   // beelines for its pad
    think: [1.4, 2.4], aimErr: 0.03, miss: 0.5, bugMassMul: 1.35, puff: 0.35, grudge: 0.35,
  },
  {
    name: 'Dart', title: 'the Sprinter', tint: '#3fb8a8', skin: './rivals/skins/dart/', hat: 'cap',
    w: { bug: 1.4, loose: 1.0, leader: 0.6, rival: 0.4, safety: 0.2, dist: 0.2, stomp: 1.0 },
    sparkle: 'chase',   // fast and twitchy: always first to the SPARKLEBUG
    think: [0.35, 0.8], aimErr: 0.08, miss: 1.2, bugMassMul: 0.85, puff: 0.1, grudge: 1.0,
  },
  {
    name: 'Moss', title: 'the Ambusher', tint: '#e06fa8', skin: './rivals/skins/moss/', hat: 'helmet',
    w: { bug: 0.9, loose: 1.6, leader: 1.4, rival: 0.8, safety: 1.2, dist: 0.9, stomp: 2.2 },
    sparkle: 'lurk',    // patient: waits near the action, then pounces
    think: [1.0, 1.8], aimErr: 0.04, miss: 0.8, bugMassMul: 1.1, puff: 0.25, grudge: 1.3,
  },
];

/**
 * Per-bot skill levels (picked on the round setup screen). Every level runs the SAME brain:
 * the same pad scoring, stomps, puffs, sparkle chases and personality weights. A level only
 * turns dials, each a multiplier ('normal' = all 1; a dial a level leaves out is 1):
 *   react — how fast it responds: tongue snap delay, time between snaps, puff reaction.
 *   aim   — how accurate it is: everyday aim error, botched-fling chance, pad-choice noise.
 *   plan  — how fast it re-plans: think time between hops.
 *   wind  — how long it winds up before a fling (Lily Rally has its own, RALLYB.pace).
 *   reach — tongue reach.
 *   puff  — how often it puffs against a stomp (× def.puff, capped at PUFF_MAX).
 *   greed — how hard bugs pull its pad choice.
 * Don't add a per-level switch that turns a behaviour on or off; scale one of these instead.
 */
export const SKILL_LEVELS = {
  easy:   { label: 'Easy',   react: 1.4,  aim: 1.5,  plan: 1.3 },
  normal: { label: 'Normal', react: 1,    aim: 1,    plan: 1 },
  hard:   { label: 'Hard',   react: 0.5,  aim: 0.35, plan: 0.55, wind: 0.75, reach: 1.2, puff: 1.8, greed: 1.35 },
  brutal: { label: 'Brutal', react: 0.25, aim: 0.1,  plan: 0.3, wind: 0.5, reach: 1.45, puff: 3, greed: 1.8 },
};
const PUFF_MAX = 0.85; // even the best bot can be stomped
const puffChance = (b) => Math.min(PUFF_MAX, b.def.puff * (b.skill?.puff ?? 1));

/**
 * DIFFICULTY — every bot-strength knob in one place (live-editable: window.__difficulty).
 * missChance × def.miss is the chance a fling is botched (power off by missPower, angle off
 * by missAngle) so it usually drops short or long into the water.
 */
export const DIFFICULTY = {
  missChance: 0.2,   // base chance a fling misses (Brutus ×1.4, Sly ×1, Gulp ×0.5)
  missPower: [0.3, 0.55], // botched fling: power off by this fraction (random sign)
  missAngle: 0.25,   // botched fling: up to this many radians sideways
  aimErrMul: 1.5,    // scales each bot's everyday aimErr
  thinkMul: 1.7,     // scales think/hesitation time between hops
  reachMul: 0.75,    // tongue reach vs the player's (reach dial)
  snapDelay: 0.45,   // s a bot waits after a bug comes into reach before snapping
  eatCooldown: 0.5,  // s between bot tongue snaps
  puffDelay: 0.12,   // s from spotting a falling stomper to deciding whether to puff
  dodgeDelay: 0.55,  // s from a lightning warning on its pad to deciding to hop off (Thunderstorm)
  choiceNoise: 2.2,  // random noise in pad choice (higher = less optimal picks)
};

/** Which skill dial scales each DIFFICULTY knob (knobs not listed are the same at every level). */
const KNOB_DIAL = {
  snapDelay: 'react', eatCooldown: 'react', puffDelay: 'react', dodgeDelay: 'react',
  aimErrMul: 'aim', missChance: 'aim', choiceNoise: 'aim',
  thinkMul: 'plan',
  reachMul: 'reach',
};

/** DIFFICULTY knob k scaled by bot b's skill level. */
const dk = (b, k) => DIFFICULTY[k] * (b.skill?.[KNOB_DIAL[k]] ?? 1);

/**
 * MOOD — grudges and comeback mode (docs/DESIGN.md stack rank #4; live-editable: window.__mood).
 * Same at every skill level: easier bots just react, aim and re-plan slower (the dials above).
 *   Grudge: each stomp taken raises heat toward the stomper (× def.grudge: Brutus most, Gulp
 *     least); it fades with time constant grudgeFade (~30 s to under 10%). Past grudgeMin the bot
 *     picks that frog as its chase target and weighs landing on its pad (a revenge stomp).
 *   Comeback: far behind the leader (gap scaled by the leader's haul, with hysteresis) the bot
 *     hunts the leader's pad and takes riskier, longer hops (less safety, less distance penalty).
 *   No gang-ups: at most maxChasers bots may chase the same frog; the rest play normally.
 */
export const MOOD = {
  grudgePerHit: 1,      // heat per stomp taken
  grudgePerBug: 0.15,   // + this per bug coughed up by it
  grudgeRepel: 0.6,     // heat toward a frog whose puff bounced me into the water
  grudgeMax: 4,
  grudgeFade: 12,       // s, exponential time constant
  grudgeMin: 0.8,       // heat at which a bot starts chasing its stomper
  grudgeW: 2.2,         // pad-score pull per unit of heat toward the grudge frog
  behindOn: [6, 0.4],   // comeback starts at a gap of max(6 bugs, 40% of the leader's)
  behindOff: [3, 0.2],  // and ends below max(3, 20%)
  comebackW: 4,         // pad-score pull toward the leader at full comeback
  comebackSafety: 0.6,  // safety weight × (1 - this × behind)
  comebackDist: 0.6,    // distance penalty × (1 - this × behind)
  maxChasers: 2,        // most bots hunting the same frog at once
  revengeBarkGap: 8,    // s between revenge barks from one bot
};
/**
 * CROWN — King of the Pad (KingOfPad.js; live-editable: window.__crownBots). Bots want the golden
 * pad (or its next spot once the trail shows), stomp whoever holds it, and a bot that is king stays
 * put until its pad is nearly under or about to move. The 2-chaser cap applies to the golden pad
 * too: past it, the rest wait near the pad (or its next spot) instead of piling on.
 */
export const CROWN = {
  goldW: 7,          // pad-score pull of the golden pad itself
  nextW: 5,          // ...of the pad it's about to move to
  nearW: 2.5,        // ...of pads within nearR of the golden pad (closer = more)
  nearR: 20,
  leaveSink: 0.7,    // a king hops off once its pad has sunk this fraction of the way to ripping
  leaveMove: 1.2,    // ...or when the move is this close (s)
};
window.__crownBots = CROWN;

/**
 * PLAGUE — Toad Plague (ToadPlague.js; live-editable: window.__plagueBots). Toad bots hunt the nearest green
 * frog (at most maxChasers toads on the same one) and don't cluster; green bots keep away from toads and
 * puff when one drops on them (the normal puff roll, at their skill's reaction speed).
 */
export const PLAGUE = {
  huntW: 4,        // pad-score pull toward the toad's chosen green (on or near its pad)
  huntFar: 2.5,    // ...and toward any green from afar
  fleeW: 3,        // a green's pad-score penalty for pads near a toad
  fleeR: 32,       // ...within this many metres of one
  maxChasers: 3,   // most toads hunting the same green at once
};
window.__plagueBots = PLAGUE;

/**
 * STASHBOTS — Stash Smash (StashSmash.js; live-editable: window.__stashBots). Bots forage as usual, but a bot
 * carrying homeAt bugs (any, with homeLate s left) heads for its own nest and sits there until it has unloaded; a
 * bot whose team stash is being raided goes to stomp the raider (at most maxGuards teammates per raid); and the
 * raider on each team (its first bot) trips to the enemy nest when that stash is worth raiding and sits there
 * stealing until its mouth is full.
 */
export const STASHB = {
  homeAt: 4,       // bugs in the mouth that send a bot home to bank
  homeLate: 45,    // s left in the round when any bug is worth banking
  homeW: 6,        // pad-score pull toward its own nest while carrying enough
  homeNear: 3,     // ...and toward pads on the way (within homeR m of the nest)
  homeR: 40,
  raidW: 4.5,      // raider: pull toward an enemy nest with a stash worth raiding
  raidMin: 3,      // smallest enemy stash worth a trip
  guardW: 6,       // pull toward a raider sitting on its own nest
  maxGuards: 2,    // most teammates going after the same raider
};
window.__stashBots = STASHB;

/**
 * RALLYBOTS — Lily Rally (LilyRally.js; live-editable: window.__rallyBots). Every bot races: a pad scores higher the
 * closer it gets to the bot's next hoop (hoopW), and a pad that sits inside the hoop's ring scores a lot (inW).
 * Chasing the leader is the usual comeback / grudge machinery plus a little extra pull (leaderW).
 */
export const RALLYB = {
  hoopW: 6,        // pad-score pull toward the next hoop (per full hop of progress)
  inW: 4,          // a pad inside the hoop's ring: land there and you're through
  inR: 4.2,        // m from the hoop's centre that counts as inside
  leaderW: 1.0,    // extra pull toward pads near the race leader
  // Race pace by the skill picked in Round Setup: `think` × the pause between hops, `pull` × the draw of the next
  // hoop, `stray` × everything that distracts from it (bugs, coughed-up piles, random choice), `wind` × the wind-up before a fling.
  pace: {
    easy:   { think: 1.2,  pull: 1,   stray: 1,    wind: 1 },
    normal: { think: 0.55, pull: 1.5, stray: 0.65, wind: 0.8 },
    hard:   { think: 0.22, pull: 2.2, stray: 0.3,  wind: 0.5 },
    brutal: { think: 0.08, pull: 2.8, stray: 0.15, wind: 0.3 },
  },
};
window.__rallyBots = RALLYB;

/** A frog's identity for grudges: the bot itself, or the player's / an online friend's state. */
const keyOf = (f) => f.self ?? f.state;

const WATER_RESPAWN_TIME = 2.5;
const COUGH_TIME = 0.5;
const SINK_IMMUNE_TIME = 4; // seconds after respawn a bot weighs nothing on pads
const RESPAWN_GRACE = 4; // shorter than the player's: bots are fair game sooner
const WINDUP = 0.32;     // s of visible pull-back before a bot flings
const _sit = { n: 0, bugs: 0, leader: false, risk: 0 };
const DROWN_SHARE = 0.25; // drowning burps up ceil(25%) of a frog's bugs (same as a stomp)
export const HAZARD_SHARE = 0.25; // eaten by the bass/hawk: also ceil(25%)
const COUGH_MEMORY = 8;  // s a cough site stays interesting to Sly

const _v = new THREE.Vector3();
const _vel = new THREE.Vector3();
const _capT = new THREE.Vector3();

export class Rivals {
  /**
   * @param ctx { scene, pond, lilyPads, physics, getBugs, coughBubble(), splash, onWaterFx }
   * physics: { FLING, GRAVITY, CAPTURE, LAND_MARGIN, MAX_PULL, dragDistanceFactor, flingScale(), loftScale() }
   */
  constructor(frogScene, ctx) {
    this.ctx = ctx;
    this.bots = [];
    this.coughSites = []; // { x, z, t } recent drown spots (Sly bait)
    this.dangerPad = -1;     // pad lightning is about to strike (Thunderstorm): bots leave it and stay off
    this.onLandShared = null; // hook for shared-pad landings: (bot) => occupants hit
    this.canStomp = null;    // hook: (attackerState, victimState) => off cooldown?
    this.onPuff = null;      // hook for puffing up: (bot, onSinkingPad) => puffed?
    for (let i = 0; i < RIVAL_DEFS.length; i++) this.bots.push(this._makeBot(frogScene, RIVAL_DEFS[i], i));
  }

  _makeBot(src, def, index) {
    const root = cloneSkinned(src);
    const tint = !def.skin ? new THREE.Color(def.tint) : null;
    const matCache = new Map(); // clone each source material once per bot
    root.traverse(o => {
      if (!o.isMesh) return;
      const cloneOne = (m) => {
        let c = matCache.get(m);
        if (!c) {
          c = m.clone();
          if (tint && c.color) c.color.lerp(tint, 0.55);
          matCache.set(m, c);
        }
        return c;
      };
      o.material = Array.isArray(o.material) ? o.material.map(cloneOne) : cloneOne(o.material);
    });
    if (def.skin) loadSkinTextures(def.skin).catch(() => {}); // kick off preload; applySkins() binds after FrogBurn.attach
    this.ctx.scene.add(root);
    this.ctx.pond.addSubmersible?.(root);
    const fc = new FrogController(root);
    return {
      def, index, name: def.name, root, fc,
      pos: new THREE.Vector3(), prevPos: new THREE.Vector3(), vel: new THREE.Vector3(),
      yaw: 0, pitch: 0, roll: 0, squashY: 1, stretchZ: 1, squashVel: 0,
      stunT: 0, puffT: 0, puffCd: 0, puffSaved: false, puffedOff: false, puffRollT: 0, isAirborne: false, inWater: false, waterT: 0, coughed: false, eaten: false, carried: false,
      padIndex: -1, landPad: -1, launchPad: -1, capturePad: -1, targetPad: -1, centerSlide: false,
      idlePad: -1, idleT: 0, graceT: 0, respawnT: 0,
      thinkT: 1 + index * 0.4, deathX: null, deathZ: null, windupT: 0, launchVel: new THREE.Vector3(),
      mood: { grudge: new Map(), behind: 0, chase: null, why: '', revengeT: -99, revenges: 0 }, // see MOOD
      eatenKinds: [], shownSize: 1, gulpPulse: 0, rideX: 0, rideZ: 0,
      body: { x: 0, z: 0, mass: 1, grounded: false },
    };
  }

  /**
   * Swap each bot's skin and eyelid maps to its portrait-matched texture set (call after FrogBurn.attach).
   * Resolves once every set is bound: re-run the shader warm-up then, or the changed materials
   * recompile the first time they draw mid-match.
   */
  applySkins() {
    return Promise.all(this.bots.filter(b => b.def.skin).map(b =>
      loadSkinTextures(b.def.skin).then(set => {
        const seen = new Set();
        b.root.traverse(o => {
          if (!o.isMesh) return;
          for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
            if (seen.has(m)) continue;
            seen.add(m);
            const want = m.name === 'Mat_Frog_Skin' ? set
              : m.name === 'Mat_Frog_Eyelid' ? { map: set.eyelid, normalMap: m.normalMap, roughnessMap: m.roughnessMap } : null;
            if (!want) continue;
            if (m.emissiveMap && m.emissiveMap === m.map) m.emissiveMap = want.map;
            m.map = want.map; m.normalMap = want.normalMap; m.roughnessMap = want.roughnessMap;
            m.needsUpdate = true;
          }
        });
      }).catch(err => console.error(`Rival skin textures failed (${b.name})`, err))));
  }

  /** Keep only the first `count` bots (the rest leave the scene) and give each a skill level. */
  setRoster(count, levels = []) {
    for (const b of this.bots.splice(count)) { b.fc.cancelTongue(); b.root.parent?.remove(b.root); } // free the bug it was after
    this.bots.forEach((b, i) => { b.level = levels[i] ?? 'normal'; b.skill = SKILL_LEVELS[b.level] ?? SKILL_LEVELS.normal; });
  }

  equipHats(kit) {
    for (const b of this.bots) {
      const { def, fc } = b;
      const hat = b.ownHat = kit.getObjectByName(def.hat).clone();
      // The child mesh is fitted in Head space. Its parent is posed for the kit display.
      hat.position.set(0, 0, 0);
      hat.quaternion.identity();
      hat.scale.setScalar(1);
      hat.traverse(o => { if (o.isMesh) o.castShadow = true; });
      fc.bones.Head.add(hat);
      this.ctx.pond.addSubmersible?.(hat);
      b.outfit?.apply(); // a friend's look was put on before the hats arrived
    }
  }

  /** Is pad i taken by any frog (player included) or claimed as a bot's landing target? */
  _occupied(i, self, player) {
    if (player.padIndex === i || player.capturePad === i) return true;
    for (const b of this.bots) {
      if (b === self) continue;
      if (b.padIndex === i || b.targetPad === i || b.capturePad === i || b.landPad === i && !b.inWater && !b.isAirborne) return true;
    }
    return false;
  }

  /** Drop every bot onto a free pad (call when pads/bugs are ready). */
  spawnAll(player) {
    for (const b of this.bots) this._respawn(b, player);
  }

  _respawn(b, player) {
    b.fc.cancelTongue();
    if (b.out) { b.eaten = true; b.respawnT = Infinity; b.root.visible = false; b.padIndex = -1; return; } // Hawk-Potato: out of lives stays out
    if (this.rally?.active) { const r = this.rally.respawnAt(b); if (r) { b.deathX = r.x; b.deathZ = r.z; } } // Lily Rally: back at its last checkpoint
    const pads = this.ctx.lilyPads.pads;
    let best = -1, bestS = -Infinity;
    for (let i = 1; i < pads.length; i++) {
      const p = pads[i];
      if (p.underTimer > 0 || p.ripT > 0 || p.swallowed || p.capacity < b.fc.baseMass * 1.5 || this._occupied(i, b, player)) continue;
      // Died somewhere: drop back on the nearest free pad so it can chase its coughed-up bugs.
      const s = b.deathX !== null ? -Math.hypot(p.x - b.deathX, p.z - b.deathZ)
        : Math.min(Math.hypot(p.x - player.pos.x, p.z - player.pos.z), 25) + Math.random() * 10; // not on top of the player
      if (s > bestS) { bestS = s; best = i; }
    }
    b.deathX = b.deathZ = null;
    const p = pads[Math.max(0, best)];
    b.inWater = b.eaten = b.carried = b.onShore = b.onIce = b.rebounding = false;
    b.carrier = b.eatenBy = null;
    this.ctx.burn?.reset(b);
    b.root.visible = true;
    b.isAirborne = true;
    b.targetPad = best;
    b.launchPad = -1;
    b.capturePad = -1;
    b.pos.set(p.x, 4, p.z);
    b.prevPos.copy(b.pos);
    b.vel.set(0, 0, 0);
    b.pitch = b.roll = 0;
    b.stunT = b.puffT = 0;
    b.puffSaved = b.puffedOff = false;
    b.graceT = RESPAWN_GRACE;
    b.sinkSafeT = SINK_IMMUNE_TIME;
    b.thinkT = 0.8;
    b.windupT = 0;
    if (b.remote) b.hostHeld = true; // an online friend's frog is the host's until it lands
  }

  /** Leader among all frogs by bug count (for Brutus and the hawk). */
  static leaderOf(frogs) {
    let best = null;
    for (const f of frogs) if (!best || f.count > best.count) best = f;
    return best;
  }

  noteCough(x, z) {
    let s = this.coughSites.find(c => c.t <= 0);
    if (!s) { if (this.coughSites.length >= 8) return; s = { x: 0, z: 0, t: 0 }; this.coughSites.push(s); }
    s.x = x; s.z = z; s.t = COUGH_MEMORY;
  }

  // ---------------------------------------------------------------- AI
  /** Horizontal distance a fling of `power` covers for this bot. */
  _range(b, power) {
    const P = this.ctx.physics, F = P.FLING;
    const m = P.airMul?.() ?? 1; // gravity twists: longer/shorter airtime, same distance
    const avg = (F.minSpeed + power * (F.maxSpeed - F.minSpeed)) * P.flingScale(b) / m; // flingScale(b): a toad's farther flings
    const air = (F.airtimeMin + power * (F.airtimeMax - F.airtimeMin)) * P.loftScale() * m;
    return avg * air;
  }

  /** Airtime (s) of a fling of `power` for this bot. */
  _air(b, power) {
    const P = this.ctx.physics, F = P.FLING;
    return (F.airtimeMin + power * (F.airtimeMax - F.airtimeMin)) * P.loftScale() * (P.airMul?.() ?? 1);
  }

  /** Same impulse as computeLaunchVelocity in main.js, written into `out`. */
  _launchVel(b, dx, dz, power, out) {
    const P = this.ctx.physics, F = P.FLING;
    const m = P.airMul?.() ?? 1; // gravity twists: longer/shorter airtime, same distance
    const avg = (F.minSpeed + power * (F.maxSpeed - F.minSpeed)) * P.flingScale(b) / m;
    const air = (F.airtimeMin + power * (F.airtimeMax - F.airtimeMin)) * P.loftScale() * m;
    const h = avg * air / P.dragDistanceFactor(air);
    const len = Math.hypot(dx, dz) || 1;
    return out.set(dx / len * h, P.GRAVITY * air / 2, dz / len * h);
  }

  /** Power (0..1) whose range matches `dist`, or -1 if out of reach. */
  _powerFor(b, dist) {
    if (dist > this._range(b, 1)) return -1;
    let lo = 0, hi = 1;
    for (let k = 0; k < 12; k++) { const m = (lo + hi) / 2; if (this._range(b, m) < dist) lo = m; else hi = m; }
    return hi;
  }

  _think(b, player, frogs) {
    const { lilyPads } = this.ctx, pads = lilyPads.pads, w = this._weights(b);
    const bugs = this.ctx.getBugs()?.bugs;
    const maxR = this._range(b, 1) * (0.95 + 0.05 * b.mood.behind); // comeback: hops to the limit
    this._pickChase(b, frogs);
    const leader = Rivals.leaderOf(frogs);
    const here = pads[b.padIndex];
    const sp = this._sparkleGoal(b, frogs);
    const pl = this.plague?.active ? this.plague : null;
    const po = this.potato?.active ? this.potato : null; // Hawk-Potato
    const rl = this.rally?.active ? this.rally : null; // Lily Rally: race for the next hoop
    let hoopX = 0, hoopZ = 0, hoopD = 0, hoopOn = false;
    if (rl && !b.rlDone) { const h = rl.hoop(b.rlNext ?? 0); if (h) { hoopOn = true; hoopX = h.x; hoopZ = h.z; hoopD = Math.hypot(h.x - b.pos.x, h.z - b.pos.z); } }
    const pace = rl ? RALLYB.pace[b.level] ?? RALLYB.pace.normal : null, stray = pace?.stray ?? 1; // Lily Rally: faster levels stick to the race
    const greed = b.skill?.greed ?? 1;
    const sm = this.stash?.active && b.team >= 0 ? this.stash : null; // Stash Smash: where to bank, whom to rob, whom to guard against
    let carry = 0, needHome = false, home = -1, away = -1, raiding = false, guardPad = -1, guardK = 1;
    if (sm) {
      carry = b.fc.mouth?.length ?? 0;
      home = sm.nests[b.team]; away = sm.nests[1 - b.team];
      needHome = carry >= STASHB.homeAt || (carry > 0 && this.roundLeft != null && this.roundLeft <= STASHB.homeLate);
      // The team's raider is its first bot (the player may play it too): it robs a worthwhile stash while its mouth has room.
      const mates = this.bots.filter(o => o.team === b.team && !o.human);
      raiding = mates[0] === b && sm.stash[1 - b.team] >= STASHB.raidMin && !needHome;
      // Someone of the other team is sitting on my nest: go and stomp them (a couple of teammates at most).
      for (const f of frogs) {
        const fs = f.self ?? f.state;
        if (!fs || f.gone || fs.team === b.team || fs.padIndex !== home || fs.isAirborne) continue;
        guardPad = home;
        let n = 0;
        for (const o of this.bots) if (o !== b && o.team === b.team && !o.eaten && (o.targetPad === home || o.padIndex === home)) n++;
        guardK = n >= STASHB.maxGuards ? 0.1 : 1;
        break;
      }
    }
    // King of the Pad: how many other bots are already going for (or sitting on) the golden pad.
    const kg = this.crown?.active && this.crown.pad >= 0 ? this.crown : null;
    const gold = kg ? pads[kg.pad] : null;
    let goldCrowd = 0;
    if (kg) for (const o of this.bots) if (o !== b && !o.eaten && !o.human && (o.targetPad === kg.pad || o.padIndex === kg.pad)) goldCrowd++;
    const goldK = goldCrowd >= MOOD.maxChasers ? 0.15 : 1;
    let best = -1, bestS = -Infinity;
    const br = this.ctx.getIceBreak?.(); // a whirlpool breaking the ice: nowhere inside it is safe
    const fleeing = br && Math.hypot(b.pos.x - br.x, b.pos.z - br.z) < br.r;
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (i === b.padIndex || i === this.dangerPad || p.underTimer > 0 || p.ripT > 0 || p.swallowed) continue;
      if (br && Math.hypot(p.x - br.x, p.z - br.z) < br.r) continue;
      const dx = p.x - b.pos.x, dz = p.z - b.pos.z, d = Math.hypot(dx, dz);
      if (d > maxR || d < 1.5) continue;
      let s = -w.dist * d / maxR * stray + Math.random() * dk(b,'choiceNoise') * stray;
      // Shared pads: landing on frogs stuns them all, unless one puffs (then I'm in the drink).
      // Stompers (Brutus) love crowded pads; careful frogs weigh the puff risk.
      if (this._sittersOn(i, b, frogs, _sit)) {
        if (_sit.cooled) s -= 1.5; // someone here I can't stomp yet: go elsewhere, don't hover
        s += w.stomp * (0.6 + Math.min(_sit.bugs, 30) * 0.06) * _sit.n + (_sit.leader ? w.leader * 0.5 : 0);
        s -= (0.5 + w.safety * 1.5) * _sit.risk * (1 + 0.3 * Math.min(b.count ?? b.fc.bugsEaten, 20) / 10);
      }
      // Bugs perched on or near the pad; loose (flying) ones count for Sly.
      if (bugs) for (const bug of bugs) {
        if (!bug.alive || bug.targeted || (bug.hover?.pile?.dibsT > 0 && bug.hover.pile.owner !== b)) continue;
        const bd = Math.hypot(bug.mesh.position.x - p.x, bug.mesh.position.z - p.z);
        if (bd > p.r + 3) continue;
        s += stray * greed * w.bug * (bug.padIndex === i && !bug.flying ? 1 : 0.5);
        if (bug.flying) s += stray * greed * w.loose * 0.6;
        if (bug.hover) s += stray * greed * (0.8 + w.loose * 0.9); // pile-up: everyone rushes it, Sly hardest
      }
      if (kg) {
        if (i === kg.pad) s += CROWN.goldW * goldK;
        else if (i === kg.next) s += CROWN.nextW;
        else if (gold) s += CROWN.nearW * Math.max(0, 1 - Math.hypot(gold.x - p.x, gold.z - p.z) / CROWN.nearR);
      }
      if (sp) {
        const gd = Math.hypot(sp.x - p.x, sp.z - p.z);
        if (sp.exact >= 0 && i === sp.exact) s += sp.w;          // its pad: jump in now
        else s += sp.w * 0.6 * Math.max(0, 1 - gd / sp.r);       // get near it
      }
      if (hoopOn) {
        const pd = Math.hypot(hoopX - p.x, hoopZ - p.z);
        s += RALLYB.hoopW * pace.pull * (hoopD - pd) / maxR;
        if (pd <= RALLYB.inR) s += RALLYB.inW;
      }
      if (sm) {
        if (needHome && home >= 0) {
          if (i === home) s += STASHB.homeW;
          else { const hp = pads[home]; if (hp) s += STASHB.homeNear * Math.max(0, 1 - Math.hypot(hp.x - p.x, hp.z - p.z) / STASHB.homeR); }
        }
        if (raiding && away >= 0) {
          if (i === away) s += STASHB.raidW;
          else { const ap = pads[away]; if (ap) s += STASHB.raidW * 0.4 * Math.max(0, 1 - Math.hypot(ap.x - p.x, ap.z - p.z) / STASHB.homeR); }
        }
        if (guardPad >= 0 && i === guardPad) s += STASHB.guardW * guardK;
      }
      for (const c of this.coughSites) if (c.t > 0) {
        const cd = Math.hypot(c.x - p.x, c.z - p.z);
        if (cd < 8) s += stray * w.loose * (1 - cd / 8) * 1.5;
      }
      // Safety: will this pad hold me? (load ratio once I'm aboard, sinking, size)
      const ratio = (p.load + b.fc.mass) / p.capacity;
      s -= w.safety * Math.max(0, ratio - 0.6) * 2;
      if (p.sinking && !(kg && i === kg.pad)) s -= w.safety * 2; // the golden pad always sinks under its king: worth it
      if (ratio > 1) s -= 1 + w.safety * 2;
      // Aggression: get close to the leader / any rival.
      for (const f of frogs) {
        if (f.self === b || f.gone) continue;
        if (sm && (f.self ?? f.state)?.team === b.team) continue; // teammates aren't prey
        const fd = Math.hypot(f.pos.x - p.x, f.pos.z - p.z);
        const near = Math.max(0, 1 - fd / 10);
        s += w.rival * near;
        // Stompers hunt from afar: drift toward frogs worth stomping.
        if (w.stomp > 0 && f.count > 0 && this._canStomp(b, f)) s += w.stomp * 0.35 * Math.max(0, 1 - fd / 40);
        if (f === leader && leader.count > 0) s += w.leader * near + (rl ? RALLYB.leaderW * near : 0);
        s += this._moodPull(b, f, fd);
        if (pl) { // Toad Plague: toads hunt greens, greens keep away from toads, nobody cuddles a toad
          const fs = f.self ?? f.state;
          if (fs.toad) s -= w.rival * near;
          if (fs.toad && !b.toad) s -= PLAGUE.fleeW * Math.max(0, 1 - fd / PLAGUE.fleeR);
          else if (b.toad && !fs.toad) s += PLAGUE.huntW * 0.3 * near + PLAGUE.huntFar * Math.max(0, 1 - fd / 45);
        }
        if (po) { // Hawk-Potato: the marked bot hunts the nearest frog to pass the mark; the rest keep away from the marked frog's pad (the flock dives there)
          const fs = f.self ?? f.state;
          if (fs.marked && !b.marked) s -= PLAGUE.fleeW * Math.max(0, 1 - fd / PLAGUE.fleeR) + w.rival * near;
          else if (b.marked && !fs.marked && !fs.out) s += PLAGUE.huntW * 0.3 * near + PLAGUE.huntFar * Math.max(0, 1 - fd / 45);
        }
      }
      if (s > bestS) { bestS = s; best = i; }
    }
    // Staying put is an option for careful frogs on a healthy pad.
    let stayS = here && !here.sinking && here.loadRatio < 0.9 && b.padIndex !== this.dangerPad ? (w.safety - 1) * 0.15 - Math.random() * 0.6 : -Infinity;
    // The king stays on its throne until it's nearly under or about to move.
    if (kg && b.padIndex === kg.pad && kg.king === b && here && b.padIndex !== this.dangerPad) {
      const o = lilyPads.opts;
      const sunk = here.ripT > 0 || here.sink >= o.sinkDepth * o.noReturn * CROWN.leaveSink;
      const moving = kg.next >= 0 && kg.moveT <= CROWN.leaveMove;
      stayS = sunk || moving ? -Infinity : 1e3;
    }
    // Stash Smash: sit on the nest while unloading; the raider sits on the enemy nest while it still has room and loot.
    if (sm && here && b.padIndex !== this.dangerPad && !here.sinking && !b.stunT) {
      if (b.padIndex === home && carry > 0) stayS = 1e3;
      else if (b.padIndex === away && raiding && sm.stash[1 - b.team] > 0) stayS = 1e3;
    }
    if (fleeing) stayS = -Infinity;
    let p = pads[best];
    if (fleeing && best < 0) { // no pad in reach: hop straight out onto sound ice
      const ox = b.pos.x - br.x, oz = b.pos.z - br.z, od = Math.hypot(ox, oz) || 1;
      const out = Math.min(br.r + 3, od + maxR * 0.95);
      p = { x: br.x + ox / od * out, z: br.z + oz / od * out };
    } else if (best < 0 || bestS < stayS) return false;
    const err = b.def.aimErr * dk(b,'aimErrMul');
    let dx = p.x - b.pos.x, dz = p.z - b.pos.z;
    let d = Math.hypot(dx, dz) * (1 + (Math.random() * 2 - 1) * err);
    let power = this._powerFor(b, d);
    if (power < 0) return false;
    // Wind sky: aim upwind by the drift the hop's airtime will pick up. Bots misjudge it by their
    // aim error (×4: wind is harder to read than distance), so easier bots still get blown about.
    const W = this.ctx.physics.wind;
    if (W && (W.x || W.z)) {
      const judge = 1 + (Math.random() * 2 - 1) * Math.min(0.6, err * 4);
      for (let i = 0; i < 2; i++) { // airtime depends on power, which depends on the aimed distance
        const T = this._air(b, power) * judge;
        dx = p.x - W.x * T - b.pos.x; dz = p.z - W.z * T - b.pos.z;
        d = Math.hypot(dx, dz) * (1 + (Math.random() * 2 - 1) * err * 0.5);
        power = this._powerFor(b, d);
        if (power < 0) return false;
      }
    }
    let a = Math.atan2(dx, dz) + (Math.random() * 2 - 1) * err * 0.5;
    b.missed = Math.random() < dk(b,'missChance') * (b.def.miss ?? 1);
    if (b.missed) { // botched fling: short or long, a bit sideways — usually a splash
      const [lo, hi] = DIFFICULTY.missPower;
      const off = lo + Math.random() * (hi - lo);
      power = THREE.MathUtils.clamp(power * (Math.random() < 0.5 ? 1 - off : 1 + off), 0, 1);
      if (power >= 0.99) power = THREE.MathUtils.clamp(power * (1 - off), 0, 1); // can't overshoot past full power: go short
      a += (Math.random() * 2 - 1) * DIFFICULTY.missAngle;
      this.misses = (this.misses ?? 0) + 1;
    }
    this._launchVel(b, Math.sin(a), Math.cos(a), power, b.launchVel);
    const mood = b.mood;
    if (best >= 0 && mood.why === 'grudge' && mood.chase?.padIndex === best && !mood.chase.isAirborne) { // committed to a revenge stomp
      mood.revenges++;
      if (this.t - mood.revengeT > MOOD.revengeBarkGap) { mood.revengeT = this.t; this.onBark?.(b, 'revenge'); }
    }
    b.targetPad = best;
    b.windupT = WINDUP * (pace?.wind ?? b.skill?.wind ?? 1);
    b.yaw = a;
    return true;
  }

  /**
   * Extra pull toward frog f (at distance fd from the pad being scored) from this bot's mood:
   * only its chase target (grudge or comeback, see MOOD) pulls. Same at every skill level.
   */
  _moodPull(b, f, fd) {
    const mood = b.mood;
    if (!mood.chase || keyOf(f) !== mood.chase) return 0;
    const heat = mood.why === 'plague' ? PLAGUE.huntW : mood.why === 'grudge' ? (mood.grudge.get(mood.chase) ?? 0) * MOOD.grudgeW : mood.behind * MOOD.comebackW;
    // From afar, drift its way; on (or right by) its pad, go for the stomp, unless that pair is on cooldown.
    const onIt = this._canStomp(b, f) ? 1.5 * Math.max(0, 1 - fd / 6) : 0;
    return heat * (onIt + 0.35 * Math.max(0, 1 - fd / 40));
  }

  /** b's personality weights, bent by comeback mode (riskier: less safety, less distance penalty). */
  _weights(b) {
    const x = b.mood.behind;
    if (!(x > 0)) return b.def.w;
    const o = Object.assign(b._w ??= {}, b.def.w);
    o.safety *= 1 - MOOD.comebackSafety * x;
    o.dist *= 1 - MOOD.comebackDist * x;
    return o;
  }

  /** How many bots other than `self` are chasing frog `key` right now. */
  _chasers(key, self) {
    let n = 0;
    for (const o of this.bots) if (o !== self && !o.eaten && !o.human && o.mood.chase === key) n++;
    return n;
  }

  /** Pick b's chase target: its hottest grudge past grudgeMin, else the leader in comeback mode (capped by maxChasers). */
  _pickChase(b, frogs) {
    const mood = b.mood;
    if (this.potato?.active && b.marked) { // Hawk-Potato: the marked bot hunts the nearest unmarked frog still in (capped by maxChasers)
      let near = null, nd = Infinity;
      for (const f of frogs) {
        const fs = f.self ?? f.state;
        if (f.self === b || f.gone || !fs || fs.marked || fs.out) continue;
        const d = Math.hypot(f.pos.x - b.pos.x, f.pos.z - b.pos.z);
        if (d < nd && this._chasers(keyOf(f), b) < MOOD.maxChasers) { near = keyOf(f); nd = d; }
      }
      mood.chase = near; mood.why = near ? 'plague' : '';
      return;
    }
    if (this.plague?.active && b.toad) { // Toad Plague: a toad hunts the nearest green that isn't already swarmed
      let near = null, nd = Infinity;
      for (const f of frogs) {
        const fs = f.self ?? f.state;
        if (f.self === b || f.gone || !fs || fs.toad || fs.infectPend) continue;
        const d = Math.hypot(f.pos.x - b.pos.x, f.pos.z - b.pos.z);
        if (d < nd && this._chasers(keyOf(f), b) < PLAGUE.maxChasers) { near = keyOf(f); nd = d; }
      }
      mood.chase = near; mood.why = near ? 'plague' : '';
      return;
    }
    let best = null, bestH = MOOD.grudgeMin, why = '';
    const mate = (f) => this.stash?.active && b.team >= 0 && (f.self ?? f.state)?.team === b.team; // Stash Smash: teammates
    for (const f of frogs) {
      if (f.self === b || f.gone || mate(f)) continue;
      const k = keyOf(f), h = mood.grudge.get(k) ?? 0;
      if (h >= bestH && this._chasers(k, b) < MOOD.maxChasers) { best = k; bestH = h; why = 'grudge'; }
    }
    if (!best && mood.behind > 0) {
      const leader = Rivals.leaderOf(frogs);
      if (leader && leader.self !== b && !mate(leader) && leader.count > 0 && this._chasers(keyOf(leader), b) < MOOD.maxChasers) { best = keyOf(leader); why = 'comeback'; }
    }
    mood.chase = best; mood.why = why;
  }

  /** Combat hook: `attacker` (a frog state) stomped bot `victim` for n bugs, or bounced it off with a puff. */
  noteHit(attacker, victim, n, repel = false) {
    if (attacker === victim || !this.bots.includes(victim) || victim.human) return;
    const add = (repel ? MOOD.grudgeRepel : MOOD.grudgePerHit + n * MOOD.grudgePerBug) * (victim.def.grudge ?? 1);
    const g = victim.mood.grudge;
    g.set(attacker, Math.min(MOOD.grudgeMax, (g.get(attacker) ?? 0) + add));
  }

  /** Per frame: fade grudges, switch comeback mode on/off from the gap to the leader. */
  _updateMood(b, dt, frogs) {
    const mood = b.mood, k = Math.exp(-dt / MOOD.grudgeFade);
    for (const [f, h] of mood.grudge) { if (h * k < 0.05) mood.grudge.delete(f); else mood.grudge.set(f, h * k); }
    let lead = 0, mine = 0;
    for (const f of frogs) { if (f.gone) continue; lead = Math.max(lead, f.count); if (f.self === b) mine = f.count; }
    const gap = lead - mine;
    const on = Math.max(MOOD.behindOn[0], MOOD.behindOn[1] * lead), off = Math.max(MOOD.behindOff[0], MOOD.behindOff[1] * lead);
    const was = mood.behind > 0;
    if (gap < off || (!was && gap < on)) mood.behind = 0;
    else mood.behind = THREE.MathUtils.clamp(0.5 + 0.5 * (gap - on) / on, 0.3, 1); // 0.5 at the threshold, 1 at twice it
    if (!was && mood.behind > 0) this.onBark?.(b, 'comeback');
    if (mood.chase && (mood.why === 'grudge' ? !mood.grudge.has(mood.chase) : !(mood.behind > 0))) mood.chase = null, mood.why = '';
  }

  /** Debug readout: one line per bot with its grudges, comeback level and chase target. */
  moodText() {
    const name = (k) => this._frogsCache?.find(f => keyOf(f) === k)?.name ?? '?';
    return this.bots.filter(b => !b.human).map(b => {
      const m = b.mood;
      const g = [...m.grudge].map(([k, h]) => `${name(k)} ${h.toFixed(1)}`).join(', ') || '-';
      return `${b.name.padEnd(7)} grudge[${g}]  behind ${m.behind.toFixed(2)}  chase ${m.chase ? name(m.chase) + ' (' + m.why + ')' : '-'}  revenge×${m.revenges}`;
    }).join('\n');
  }

  /** SPARKLEBUG pull for this bot's personality: { x, z, r, w, exact } or null. */
  _sparkleGoal(b, frogs) {
    const sp = this.ctx.getSparkle?.();
    if (!sp?.alive) return null;
    const perched = !sp.flying, x = sp.pos.x, z = sp.pos.z;
    switch (b.def.sparkle) {
      case 'chase': return { x, z, r: 14, w: perched ? 4 : 2.2, exact: perched ? sp.padIndex : -1 };
      case 'lurk': { // Sly: sit within pouncing range; commit only to a perched pad that's close
        const near = Math.hypot(x - b.pos.x, z - b.pos.z) < 12;
        return { x, z, r: 10, w: 1.8, exact: perched && near ? sp.padIndex : -1, };
      }
      case 'bully': { // Brutus: go stomp whoever's closest to it (or grab it if it's handy)
        let tgt = null, td = Infinity;
        for (const f of frogs) {
          if (f.self === b || f.gone) continue;
          const d = Math.hypot(f.pos.x - x, f.pos.z - z);
          if (d < td) { td = d; tgt = f; }
        }
        return tgt && td < 12 ? { x: tgt.pos.x, z: tgt.pos.z, r: 8, w: 2, exact: perched ? sp.padIndex : -1 }
          : { x, z, r: 12, w: 1.2, exact: perched ? sp.padIndex : -1 };
      }
    }
    return null;
  }

  /**
   * Fill `out` with the grounded, un-stunned frogs on pad i (not `self`): count, their
   * bugs, whether the leader is there, and `risk` = expected chance one of them puffs.
   */
  _sittersOn(i, self, frogs, out) {
    out.n = 0; out.bugs = 0; out.leader = false; out.cooled = false;
    let spare = 1;
    const leader = Rivals.leaderOf(frogs);
    for (const f of frogs) {
      const s = f.self ?? f.state;
      if (f.self === self || f.gone || !s || s.padIndex !== i || s.isAirborne || s.stunT > 0) continue;
      if (this.stash?.active && s.team === self.team && self.team >= 0) continue; // Stash Smash: a teammate is no one to stomp (or avoid)
      if (!this._canStomp(self, f)) { out.cooled = true; continue; }
      out.n++; out.bugs += f.count;
      if (f === leader && f.count > 0) out.leader = true;
      const ready = !s.toad && !(s.puffCd > 0) && !s.puffSaved; // a toad can't puff
      if (ready) spare *= 1 - (f.self ? puffChance(f.self) : 0.5); // assume a human puffs half the time
    }
    out.risk = 1 - spare;
    return out.n > 0;
  }

  /** Stomp cooldown check via the `canStomp(attackerState, victimState)` hook (wired to Combat). */
  _canStomp(b, f) {
    const s = f.self ?? f.state;
    return !this.canStomp || !s || this.canStomp(b, s);
  }

  // ---------------------------------------------------------------- update
  /**
   * AI, flight, water, eating. Call before pad loads are computed.
   * `player` = { pos, padIndex, capturePad }, `frogs` = scoreboard entries { pos, count, self, gone }.
   */
  update(dt, player, frogs) {
    const { lilyPads, pond, physics: P } = this.ctx;
    const bugs = this.ctx.getBugs();
    this._frogsCache = frogs;
    this.t = (this.t ?? 0) + dt;
    for (const c of this.coughSites) c.t -= dt;
    for (const b of this.bots) {
      b.prevPos.copy(b.pos);
      b.graceT = Math.max(0, b.graceT - dt);
      b.sinkSafeT = Math.max(0, (b.sinkSafeT || 0) - dt);
      if (b.eaten) {
        b.respawnT -= dt;
        b.padIndex = -1;
        if (b.respawnT <= 0) this._respawn(b, player);
        continue;
      }
      if (b.remote && !b.hostHeld) { this._remoteStep(b, dt); continue; }
      if (!b.human && !b.dummy) this._updateMood(b, dt, frogs);
      const grounded = !b.isAirborne && !b.inWater;

      // Decide and fling.
      if (b.onShore && !grounded) b.onShore = false;
      if (grounded && b.padIndex >= 0 && !(b.stunT > 0) && !b.human && !b.dummy) this._maybePuff(b, dt, frogs);
      if (b.stunT > 0 || (b.puffT > 0 && !twists.k.puffParty)) b.windupT = 0, b.fc.setPullStrength(0);
      else if (grounded && (b.padIndex >= 0 || b.onShore)) {
        const here = lilyPads.pads[b.padIndex];
        if (here?.sinking && here.loadRatio > 1) b.thinkT = Math.min(b.thinkT, 0.15); // panic hop
        // Lightning is about to hit this pad: once it has noticed (react dial), hop off now.
        if (b.padIndex === this.dangerPad) {
          b.dodgeT = (b.dodgeT ?? 0) + dt;
          if (b.dodgeT >= (b.dodgeAt ??= dk(b, 'dodgeDelay') * (0.7 + Math.random() * 0.6))) b.thinkT = Math.min(b.thinkT, 0);
        } else b.dodgeT = 0, b.dodgeAt = undefined;
        // The ice is breaking under it: same reaction delay, then get out.
        const br = this.ctx.getIceBreak?.();
        if (br && Math.hypot(b.pos.x - br.x, b.pos.z - br.z) < br.r) {
          b.iceT = (b.iceT ?? 0) + dt;
          if (b.iceT >= (b.iceAt ??= dk(b, 'dodgeDelay') * (0.7 + Math.random() * 0.6))) b.thinkT = Math.min(b.thinkT, 0);
        } else b.iceT = 0, b.iceAt = undefined;
        if (b.windupT > 0) {
          b.windupT -= dt;
          const t = 1 - b.windupT / WINDUP;
          b.squashY = THREE.MathUtils.lerp(1, 0.8, t);
          b.stretchZ = THREE.MathUtils.lerp(1, 1.15, t);
          b.fc.setPullStrength(t);
          if (b.windupT <= 0) this._launch(b);
        } else if (b.dummy) {
          // Tutorial: sits and waits to be stomped.
        } else if (b.human) {
          // Online friend steers this frog: the host flings it when their input arrives.
        } else if ((b.thinkT -= dt) <= 0) {
          const [lo, hi] = b.def.think;
          b.thinkT = (lo + Math.random() * (hi - lo)) * dk(b,'thinkMul');
          if (this.rally?.active) b.thinkT *= (RALLYB.pace[b.level] ?? RALLYB.pace.normal).think; // Lily Rally: the better the bot, the less it dawdles
          if (this.potato?.active && b.marked) b.thinkT *= 0.55; // the marked frog keeps moving: the flock is coming
          if (this.ctx.getSparkle?.()?.alive) b.thinkT *= 0.45; // SPARKLEBUG out: everyone gets twitchy
          if (!this._think(b, player, frogs)) b.thinkT *= 0.5;
        }
      }

      if (b.isAirborne) this._fly(b, dt, player);
      if (b.inWater) this._swim(b, dt, player);

      // Tongue auto-snap, same reach as the player's base reach.
      // Bots get a shorter reach, a reaction delay and a cooldown between snaps.
      b.eatCd = Math.max(0, (b.eatCd ?? 0) - dt);
      if (bugs && !b.remote && !b.dummy && !b.inWater && b.windupT <= 0 && !(b.stunT > 0) && !(b.puffT > 0) && b.eatCd <= 0) {
        const fc = b.fc;
        if (!fc.tongueAnim.active && !fc.tonguePin.active && !fc.tonguePin.retracting) {
          const bug = bugs.nearest(b.pos, bugs.opts.reach * dk(b,'reachMul') * (twists.k.bigHead > 1 ? 1.25 : 1), b);
          if (!bug) b.snapT = 0;
          else if ((b.snapT = (b.snapT ?? 0) + dt) >= dk(b,'snapDelay')) {
            b.snapT = 0; b.eatCd = dk(b,'eatCooldown');
            this._eat(b, bug, bugs);
          }
        }
      }
      // Bass loiter timer.
      if (b.padIndex >= 0 && b.padIndex === b.idlePad && !b.isAirborne) b.idleT += dt;
      else { b.idlePad = b.padIndex; b.idleT = 0; }
    }
  }

  // ---------------------------------------------------------------- online friends
  // A friend's frog moves on the friend's own screen; their game reports its state ~30x a
  // second (main.js 'me' messages) and the host follows it here. The host still decides
  // everything that touches others: pad loads and sinking, stomps, hazards, bugs, coughs.
  // b.fs is bumped whenever the host overrides the frog (hold, dunk, repel); reports made
  // before the friend heard about it carry the old number and are ignored.

  /** Apply one state report `m` from the friend steering bot b. */
  remoteState(b, m) {
    if (!b.remote || b.hostHeld || b.eaten || m.fs !== b.fs) return;
    const { lilyPads } = this.ctx;
    const air = !!(m.f & 1), water = !!(m.f & 2), shore = !!(m.f & 4), pull = !!(m.f & 8);
    let r = b.net;
    const first = !r;
    if (first) r = b.net = { rs: m.rs, pull: false, vx: 0, vy: 0, vz: 0 };
    if (!first && m.rs !== r.rs) { // the friend's frog drowned and dropped back in
      b.inWater = b.coughed = false;
      this.ctx.burn?.reset(b);
      b.root.visible = true;
      b.graceT = RESPAWN_GRACE;
      b.sinkSafeT = SINK_IMMUNE_TIME;
      b.stunT = b.puffT = 0;
      b.puffSaved = b.puffedOff = false;
      b.pos.set(m.x, m.y, m.z);
      b.prevPos.copy(b.pos);
    }
    if (air && !b.isAirborne && !water) { // launched
      b.launchPad = b.padIndex;
      b.centerSlide = false;
      b.squashY = 1.18; b.stretchZ = 1.12; b.squashVel = 0;
    }
    const lv = m.lv ?? [r.vx, r.vy, r.vz]; // velocity just before touching down
    if (!air && b.isAirborne && !water) { // touched down: land it on the host's pads
      b.pos.set(m.x, m.y, m.z);
      b.vel.set(lv[0], lv[1], lv[2]);
      b.isAirborne = false;
      if (shore) this.ctx.onLandShore?.(b);
      else if (m.pad >= 0 && lilyPads.pads[m.pad]) {
        const lp = lilyPads.pads[m.pad];
        b.padIndex = m.pad;
        b.landPad = m.pad;
        Combat.landed(b);
        if (!(b.sinkSafeT > 0)) lilyPads.impact(m.pad, b.fc.mass, lv[1]);
        lilyPads.push(m.pad, b.fc.mass, lv[0], lv[2]);
        this.ctx.onLand?.(lp, Math.min(0.35, 0.05 + b.fc.mass * b.vel.length() * 0.004));
        b.squashY = THREE.MathUtils.lerp(0.82, 0.66, Math.min(Math.abs(lv[1]) / 10, 1));
        b.vel.set(0, 0, 0);
        // Landed on a pad that's already gone on the host: into the water after all.
        if (lp.underTimer > 0 || lp.swallowed) { this._enterWater(b, 0.5, false); this.onRemoteDunk?.(b); return; }
        this.onLandShared?.(b); // shared pad: stomp whoever is there
      }
    }
    if (water && !b.inWater) {
      b.vel.set(lv[0], lv[1], lv[2]);
      this._enterWater(b, b.fc.mass * b.vel.length() / 9);
    }
    b.isAirborne = air;
    b.inWater = water;
    b.onShore = shore && !air && !water;
    r.pad = !air && !water ? m.pad : -1;
    if (pull) {
      if (!r.pull) b.launchPad = b.padIndex; // hazards see a pulling frog on its launch pad
      b.isPulling = true;
      b.fc.pinTongueTo(_capT.set(m.ax, lilyPads.surfaceY(b.launchPad), m.az));
      b.fc.setPullStrength(m.pw ?? 0);
      b.pullAim = [m.ax, _capT.y, m.az, m.pw ?? 0]; // drawn as power arrows (main.js)
    } else if (r.pull) {
      b.isPulling = false;
      b.pullAim = null;
      b.fc.setPullStrength(0);
      b.fc.releaseTongue();
    }
    r.pull = pull;
    r.x = m.x; r.y = m.y; r.z = m.z; r.vx = m.vx; r.vy = m.vy; r.vz = m.vz;
    r.yaw = m.yaw; r.pitch = m.pitch; r.rs = m.rs;
    r.at = performance.now();
    if (air) b.vel.set(m.vx, m.vy, m.vz);
  }

  /** Per frame for a friend's frog: glide toward its last report (carried forward along its arc). */
  _remoteStep(b, dt) {
    if (b.inWater) {
      b.waterT += dt;
      if (!b.coughed && b.waterT > COUGH_TIME) this.coughUp(b, DROWN_SHARE);
    }
    const r = b.net;
    if (r?.at !== undefined) {
      const P = this.ctx.physics, age = Math.min((performance.now() - r.at) / 1000, 0.15);
      let x = r.x, y = r.y, z = r.z;
      if (b.isAirborne) {
        const t = P.dragDistanceFactor(age);
        x += r.vx * t; z += r.vz * t;
        y += r.vy * age - 0.5 * P.GRAVITY * age * age;
      }
      const k = 1 - Math.exp(-18 * dt);
      b.pos.x += (x - b.pos.x) * k; b.pos.y += (y - b.pos.y) * k; b.pos.z += (z - b.pos.z) * k;
      let dy = r.yaw - b.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      b.yaw += dy * k;
      b.pitch += (r.pitch - b.pitch) * k;
    }
    if (b.padIndex >= 0 && b.padIndex === b.idlePad && !b.isAirborne) b.idleT += dt;
    else { b.idlePad = b.padIndex; b.idleT = 0; }
  }

  /** An online friend's puff (same cooldown rules as the bots). */
  humanPuff(b) {
    if (!b || !this.onPuff || b.eaten || b.puffT > 0 || b.puffCd > 0 || b.puffSaved) return false;
    const here = this.ctx.lilyPads.pads[b.padIndex];
    return this.onPuff(b, !!(here?.sinking && here.loadRatio > 0.95));
  }

  /** Occasionally puff when a frog is dropping onto us, or our pad is going under. */
  _maybePuff(b, dt, frogs) {
    if (!this.onPuff || b.puffT > 0 || b.puffCd > 0 || b.puffSaved) return;
    if ((b.puffRollT -= dt) > 0) return;
    const here = this.ctx.lilyPads.pads[b.padIndex];
    const sinking = here.sinking && here.loadRatio > 0.95;
    let threat = false;
    for (const f of frogs) {
      const s = f.self ?? f.state;
      if (!s || s === b || !s.isAirborne || s.vel.y >= 0) continue;
      if (Math.hypot(s.pos.x - b.pos.x, s.pos.z - b.pos.z) < 3 && s.pos.y - b.pos.y < 3.5) { threat = true; break; }
    }
    if (!threat && !sinking) { b.threatT = 0; return; }
    // Reaction time: easier bots notice later (sometimes too late, the stomper has landed).
    if ((b.threatT = (b.threatT ?? 0) + dt) < dk(b, 'puffDelay')) return;
    b.threatT = 0;
    b.puffRollT = 0.6; // one roll per threat window
    if (Math.random() < puffChance(b)) this.onPuff(b, sinking && !threat);
  }

  _eat(b, bug, bugs) {
    bug.targeted = true;
    if (!b.isAirborne) b.yaw = Math.atan2(bug.mesh.position.x - b.pos.x, bug.mesh.position.z - b.pos.z);
    b.fc.dartTongue(bug.mesh.position, () => {
      b.fc.eatBug((bug.def.mass ?? b.fc.bugMass) * b.def.bugMassMul);
      bugs.eat(bug, b.pos);
      b.eatenKinds.push(bug.kind);
      b.gulpPulse = 1;
      if ((bug.def.sparkle || b.fc.bugsEaten % 5 === 0)) this.onBark?.(b, 'haul');
    }, () => { bug.targeted = false; });
  }

  _launch(b) {
    b.rebounding = false;
    b.launchPad = b.padIndex;
    b.vel.copy(b.launchVel);
    b.isAirborne = true;
    b.centerSlide = false;
    b.squashY = 1.18; b.stretchZ = 1.12; b.squashVel = 0;
    b.yaw = Math.atan2(b.vel.x, b.vel.z);
    b.fc.setPullStrength(0);
  }

  _fly(b, dt, player) {
    const { lilyPads, pond, physics: P } = this.ctx;
    b.vel.y -= P.GRAVITY * dt;
    b.pos.y += b.vel.y * dt;
    const travel = P.dragDistanceFactor(dt);
    b.pos.x += b.vel.x * travel + (P.wind?.x ?? 0) * dt; // Wind sky: crosswind drift, same as the player
    b.pos.z += b.vel.z * travel + (P.wind?.z ?? 0) * dt;
    const drag = Math.exp(-P.FLING.drag * dt);
    b.vel.x *= drag; b.vel.z *= drag;
    const r = Math.hypot(b.pos.x, b.pos.z), limit = pond.radiusToward(b.pos.x, b.pos.z) + P.SHORE_BAND;
    if (r > limit) {
      const nx = b.pos.x / r, nz = b.pos.z / r;
      b.pos.x = nx * limit; b.pos.z = nz * limit;
      const dot = b.vel.x * nx + b.vel.z * nz;
      if (dot > 0) { const k = 1 + P.SHORE_BOUNCE; b.vel.x -= k * dot * nx; b.vel.z -= k * dot * nz; }
    }
    const hS = Math.hypot(b.vel.x, b.vel.z);
    b.pitch = THREE.MathUtils.lerp(b.pitch, -Math.atan2(b.vel.y, Math.max(hS, 2.5)) * 0.72, 1 - Math.exp(-10 * dt));
    this._capture(b, dt, player);

    let landPad = lilyPads.padAt(b.pos.x, b.pos.z, P.LAND_MARGIN);
    if (b.capturePad >= 0) landPad = b.capturePad;
    if (b.puffedOff) landPad = -1; // bounced off a puffed frog: into the water
    const shoreY = landPad < 0 && !b.puffedOff ? pond.groundAt(b.pos.x, b.pos.z) : null;
    const groundY = shoreY ?? lilyPads.surfaceY(landPad);
    if (b.pos.y > groundY) return;
    b.pos.y = groundY;
    if (b.capturePad >= 0) { b.capturePad = -1; b.fc.releaseTongue(); }
    b.targetPad = -1;
    if (shoreY !== null) { // overshot onto the bank: stand there and think again soon
      this.ctx.onLandShore?.(b);
      b.thinkT = Math.max(b.thinkT, b.def.think[0]);
      return;
    }
    if (landPad < 0 && this.ctx.speedSkip?.(b)) return; // fast enough: skips off the water like a stone
    if (landPad < 0 && iceFor(b)) { // ice: stand on the water's surface, sliding a little
      const vx = b.vel.x, vz = b.vel.z;
      this.ctx.onLandShore?.(b);
      startSlide(b, vx, vz);
      b.thinkT = Math.max(b.thinkT, b.def.think[0]);
      return;
    }
    if (landPad < 0) { this._enterWater(b, b.fc.mass * b.vel.length() / 9); return; }
    const lp = lilyPads.pads[landPad];
    const ox = b.pos.x - lp.x, oz = b.pos.z - lp.z, od = Math.hypot(ox, oz), maxD = lp.r * 0.8;
    if (od > maxD) { b.pos.x = lp.x + ox / od * maxD; b.pos.z = lp.z + oz / od * maxD; }
    b.landPad = landPad;
    b.centerSlide = true;
    Combat.landed(b);
    if (!(b.sinkSafeT > 0)) lilyPads.impact(landPad, b.fc.mass, b.vel.y);
    lilyPads.push(landPad, b.fc.mass, b.vel.x, b.vel.z);
    this.ctx.onLand?.(lp, Math.min(0.35, 0.05 + b.fc.mass * b.vel.length() * 0.004));
    const impact = Math.min(Math.abs(b.vel.y) / 10, 1);
    const fallVy = b.vel.y, rebound = b.rebounding;
    b.vel.set(0, 0, 0);
    b.isAirborne = false;
    b.squashY = THREE.MathUtils.lerp(0.82, 0.66, impact);
    b.thinkT = Math.max(b.thinkT, b.def.think[0]);
    // Shared pad: landing hits every frog already on it (combat resolves puffs/stuns).
    // A Bouncy Pads rebound comes down on the same pad: no second stomp.
    if (!rebound) this.onLandShared?.(b);
    this.ctx.padBounce?.(b, fallVy);
  }

  /** Airborne pad auto-grab, the player's CAPTURE spring (free pads only). */
  _capture(b, dt, player) {
    const { lilyPads, physics: P } = this.ctx, C = P.CAPTURE, pads = lilyPads.pads;
    if (b.capturePad >= 0 && pads[b.capturePad].underTimer > 0) { b.capturePad = -1; b.fc.releaseTongue(); }
    if (b.puffedOff) return;
    if (b.capturePad < 0) {
      if (b.vel.y >= C.apexVy || Math.hypot(b.vel.x, b.vel.z) > C.maxHSpeed) return;
      let best = -1, bestD = Infinity;
      for (let i = 0; i < pads.length; i++) {
        const p = pads[i];
        if (p.underTimer > 0 || p.ripT > 0 || i === b.launchPad) continue;
        const h = b.pos.y - lilyPads.surfaceY(i);
        if (h < 0 || h > C.maxHeight) continue;
        const d = Math.hypot(p.x - b.pos.x, p.z - b.pos.z);
        if (d <= p.r * (b.missed ? 1 : C.captureScale) && d < bestD && (i === b.targetPad || !this._occupied(i, b, player) || b.def.w.stomp >= 1)) { best = i; bestD = d; }
      }
      if (best < 0) return;
      b.capturePad = best;
    }
    const p = pads[b.capturePad];
    const dx = p.x - b.pos.x, dz = p.z - b.pos.z;
    if (Math.hypot(dx, dz) > p.r * C.captureScale * C.breakScale) { b.capturePad = -1; b.fc.releaseTongue(); return; }
    b.fc.pinTongueTo(_capT.set(p.x, lilyPads.surfaceY(b.capturePad) + 0.24, p.z));
    b.vel.x += (C.steer * dx - C.damp * b.vel.x) * dt;
    b.vel.z += (C.steer * dz - C.damp * b.vel.z) * dt;
  }

  _enterWater(b, strength, fx = true) {
    if (b.inWater) return;
    if (iceFor(b) && !this.ctx.burn?.lavaAt(b.pos.x, b.pos.z)) { // ice: stand on the surface instead of going in
      if (b.capturePad >= 0) { b.capturePad = -1; b.fc.releaseTongue(); }
      b.pos.y = this.ctx.pond.waterLevel; b.isAirborne = false; b.vel.set(0, 0, 0);
      b.padIndex = -1; b.landPad = -1; b.onShore = true; b.windupT = 0; b.targetPad = -1; startSlide(b, 0, 0);
      return;
    }
    this.onBark?.(b, 'drown');
    if (b.capturePad >= 0) { b.capturePad = -1; b.fc.releaseTongue(); }
    b.inWater = true;
    b.isAirborne = false;
    b.windupT = 0;
    b.targetPad = -1;
    b.waterT = 0;
    b.coughed = false;
    if (this.ctx.burn?.lavaAt(b.pos.x, b.pos.z)) { this.ctx.burn.start(b); b.vel.set(b.vel.x * 0.2, 0, b.vel.z * 0.2); return; } // lava: burns, no splash
    b.vel.x *= 0.3; b.vel.z *= 0.3;
    b.vel.y = Math.min(b.vel.y * 0.25, -0.6);
    b.squashY = 0.8;
    this.ctx.onSplash?.(b.pos.x, b.pos.z, fx ? strength : 0);
  }

  _swim(b, dt, player) {
    const { pond } = this.ctx;
    b.waterT += dt;
    const drag = Math.exp(-3 * dt);
    b.vel.x *= drag; b.vel.z *= drag;
    const terminal = -(0.45 + 0.3 * b.fc.size);
    b.vel.y += (terminal - b.vel.y) * (1 - Math.exp(-4 * dt));
    b.pos.addScaledVector(b.vel, dt);
    const u = Math.hypot(b.pos.x, b.pos.z) / pond.radiusToward(b.pos.x, b.pos.z);
    const bedY = pond.floorAt(Math.min(1, u)) + 0.08 * b.fc.size;
    b.pos.y = Math.max(b.pos.y, bedY, pond.waterLevel - 2.5);
    if (b.pos.y <= bedY + 1e-3) b.vel.y = Math.max(0, b.vel.y);
    if (b.burning) this.ctx.burnFloat(b, dt);
    else {
      b.pitch = THREE.MathUtils.lerp(b.pitch, 0.55, 1 - Math.exp(-1.5 * dt));
      b.roll = Math.sin(b.waterT * 2.1) * 0.12;
    }
    if (!b.coughed && b.waterT > COUGH_TIME) this.coughUp(b, DROWN_SHARE);
    if (b.waterT > WATER_RESPAWN_TIME) this._respawn(b, player);
  }

  /**
   * Burp bugs up in a bubble; they pop free as real, catchable bugs.
   * Drowning and being eaten by a hazard both use HAZARD_SHARE (ceil 25%, like a stomp).
   */
  coughUp(b, share = HAZARD_SHARE) {
    b.coughed = true;
    b.deathX = b.pos.x; b.deathZ = b.pos.z; // respawn near here
    const n = takeLoss(b, b.fc);
    if (n <= 0) return;
    const kinds = b.eatenKinds.splice(Math.max(0, b.eatenKinds.length - n));
    this.ctx.coughBubble()?.cough(b.pos, kinds, n);
    this.noteCough(b.pos.x, b.pos.z);
    b.fc.bugsEaten -= n;
    b.fc.setMass(b.fc.bugsEaten > 0 ? b.fc.mass - n * b.fc.bugMass * b.def.bugMassMul : b.fc.baseMass);
  }

  /** Write each bot's load body into `bodies` starting at `offset` (no allocation). */
  fillBodies(bodies, offset) {
    for (let i = 0; i < this.bots.length; i++) {
      const b = this.bots[i], o = b.body;
      o.x = b.pos.x; o.z = b.pos.z; o.mass = b.sinkSafeT > 0 ? 0 : b.fc.mass * (b.puffT > 0 ? PUFF_LOAD : 1); // puffed = buoyant
      o.grounded = !b.isAirborne && !b.inWater && !b.eaten;
      bodies[offset + i] = o;
    }
  }

  /** Pad hits from lilyPads.updateLoads; remember where each pad was so bots ride the drift. */
  setPads(hits, offset) {
    const pads = this.ctx.lilyPads.pads;
    for (let i = 0; i < this.bots.length; i++) {
      const b = this.bots[i];
      b.padIndex = b.eaten ? -1 : b.remote && !b.hostHeld && b.net ? b.net.pad ?? -1 : hits[offset + i];
      if (b.padIndex >= 0) { b.rideX = pads[b.padIndex].x; b.rideZ = pads[b.padIndex].z; }
    }
  }

  /** After lilyPads.step: ride drift, drown on sunk pads, settle, pose and animate. */
  afterStep(dt, rawDt, sunkPads) {
    const { lilyPads } = this.ctx;
    for (const b of this.bots) {
      const on = b.padIndex;
      const grounded = !b.isAirborne && !b.inWater && !b.eaten;
      if (b.remote && !b.hostHeld) {
        // The friend's game rides the drift and centres the frog; the host only sinks pads under it.
        if (on >= 0 && grounded && sunkPads.includes(on)) { b.padIndex = -1; this._enterWater(b, 0.5, false); this.onRemoteDunk?.(b); }
        else if (on >= 0 && grounded) b.pos.y = lilyPads.surfaceAt(on, b.pos.x, b.pos.z);
        this._pose(b, dt, rawDt);
        continue;
      }
      if (on >= 0 && grounded) {
        b.pos.x += lilyPads.pads[on].x - b.rideX;
        b.pos.z += lilyPads.pads[on].z - b.rideZ;
        if (sunkPads.includes(on)) { b.padIndex = -1; this._enterWater(b, 0.5, false); }
      }
      if (b.centerSlide) {
        if (b.isAirborne || b.inWater) b.centerSlide = false;
        else {
          const lp = lilyPads.pads[b.landPad], k = 1 - Math.exp(-14 * dt);
          b.pos.x += (lp.x - b.pos.x) * k; b.pos.z += (lp.z - b.pos.z) * k;
          if (Math.hypot(lp.x - b.pos.x, lp.z - b.pos.z) < 0.01) b.centerSlide = false;
        }
      }
      if (!b.isAirborne && !b.inWater && !b.eaten) {
        if (b.onIce && iceStep(b, dt, (x, z) => this.ctx.pond.radiusToward(x, z) - 0.6, this.ctx.physics.wind)) this._enterWater(b, 0.3); // the puff ended
        if (b.padIndex >= 0) { b.onShore = false; b.onIce = false; b.pos.y = lilyPads.surfaceAt(b.padIndex, b.pos.x, b.pos.z); }
        else if (b.onShore) b.pos.y = this.ctx.pond.groundAt(b.pos.x, b.pos.z) ?? this.ctx.pond.waterLevel;
        else if (!b.carried) this._enterWater(b, 0.3); // stranded (pad gone from under it)
        b.pitch = THREE.MathUtils.lerp(b.pitch, 0, 1 - Math.exp(-14 * dt));
      }
      if (b.carried) { this.ctx.hawkTalons?.(b.pos, b); b.pos.y -= 0.3; b.prevPos.copy(b.pos); }
      this._pose(b, dt, rawDt);
    }
  }

  _pose(b, dt, rawDt) {
    if (b.windupT <= 0) {
      const springF = (1 - b.squashY) * 140;
      b.squashVel = (b.squashVel + springF * dt) * Math.exp(-11 * dt);
      b.squashY += b.squashVel * dt;
      b.stretchZ = THREE.MathUtils.lerp(b.stretchZ, 1, 1 - Math.exp(-12 * dt));
    }
    if (!b.root.visible) { b.fc.cancelTongue(); return; } // no update while hidden: a dart left running would hold its bug frozen
    const invSq = 1 / Math.sqrt(Math.max(0.5, b.squashY * b.stretchZ));
    b.root.position.copy(b.pos);
    b.root.rotation.set(b.pitch, b.yaw, b.roll, 'YXZ');
    b.shownSize += (b.fc.size - b.shownSize) * (1 - Math.exp(-4 * rawDt));
    b.gulpPulse = Math.max(0, b.gulpPulse - rawDt * 5);
    const grow = b.shownSize * (1 + 0.12 * Math.sin(b.gulpPulse * Math.PI)) * (b.burnScale ?? 1);
    const puff = puffAmount(b.puffT), pw = 1 + 0.7 * puff, ph = 1 + 0.55 * puff; // puffer-fish swell
    b.root.scale.set(invSq * grow * pw, b.squashY * grow * ph, b.stretchZ * grow * pw);
    const vel = b.isAirborne ? b.vel : _vel.subVectors(b.pos, b.prevPos).divideScalar(Math.max(dt, 0.001));
    b.fc.update(dt, {
      velocity: vel,
      isAirborne: b.isAirborne,
      landingReach: 0,
      armFlail: b.inWater ? 1 : b.isAirborne ? 0.9 : 0,
      armFlailSpeed: 1,
      ragdollOverride: b.windupT > 0 ? 0.55 : b.inWater ? 0.6 : undefined,
    });
  }

  /** Hazard view of bot b (same shape main.js passes to bass/hawk for the player). */
  safe(b) { return b.graceT > 0 || b.eaten || b.carried; }

  reset(player) {
    for (const b of this.bots) {
      b.eatenKinds.length = 0;
      b.fc.resetBugs();
      b.fc.setMass(b.fc.baseMass);
      b.deathX = null; // round start: usual spread-out spawn
      Object.assign(b.mood, { behind: 0, chase: null, why: '', revengeT: -99, revenges: 0 });
      b.mood.grudge.clear(); // grudges don't carry into the next round
      this._respawn(b, player);
    }
  }
}
