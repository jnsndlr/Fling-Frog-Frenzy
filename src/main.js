import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { takeLoss } from './Fairness.js';
import { showerCoins } from './CoinShower.js';
import { shop, roundPayout, FrogOutfit, initShopUI } from './Shop.js';
import { MenuScene } from './MenuScene.js';
import { initShopCoin, bakeCoinSprite } from './ShopCoin.js';
import { Net, makeRoomCode, cleanRoomCode } from './Net.js';
import { randomFrogName, savedFrogName, rememberFrogName } from './netNames.js';
import { encodeFields, applyFields, stepEase } from './NetSync.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

// Models are meshopt-compressed (npm run compress); the decoder is bundled, so loading works offline.
const makeLoader = () => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { FrogController } from './FrogController.js';
import { Pond, MAX_PAD_RING } from './Pond.js';
import { THEMES, SCHEMA, applyTheme, lerpTheme, bindFrogGlowMaps } from './themes.js';
import { SkyDome, Reeds, Motes } from './Atmosphere.js';
import { FX } from './fxQuality.js';
import { LilyPads } from './LilyPads.js';
import { Splash } from './Splash.js';
import { FrogBurn } from './FrogBurn.js';
import { installPerfLog } from './PerfLog.js';
import { LavaFx } from './LavaFx.js';
import { PadCountdown } from './PadCountdown.js';
import { PadRipples } from './PadRipples.js';
import { Bass, BASS_TUNE } from './Bass.js';
import { Hawk, HAWK_TUNE } from './PondHawk.js';
import { Bugs, pileUps } from './Bugs.js';
import { BUG_TYPES, PowerUps } from './BugTypes.js';
import { SparkleEvent, SPARKLE } from './SparkleEvent.js';
import { announce, clearAnnouncer } from './Announcer.js';
import { Bubbles } from './Bubbles.js';
import { CoughBubble } from './CoughBubble.js';
import { Rivals, DIFFICULTY, MOOD, RIVAL_DEFS, SKILL_LEVELS } from './Rivals.js';
window.__difficulty = DIFFICULTY; // live-tune bot strength from the console
window.__mood = MOOD; // live-tune grudges and comeback mode
import { Combat, puffAmount, PUFF_LOAD, PUFF_TIME, STUN_TIME, setStunTime } from './Combat.js';
import { Barks } from './Barks.js';
import { Voices } from './Voices.js';
import { Snake, SNAKE_TUNE } from './Snake.js';
import { Whirlpool, WHIRLPOOL_TUNE } from './Whirlpool.js';
import { iceFor, startSlide, iceStep } from './Ice.js';
import { WindStreaks } from './WindStreaks.js';
import { IceSheet } from './IceSheet.js';
import { Hunger } from './Hunger.js';
import { Payback } from './Payback.js';
import { Eruption, ERUPT, setEruptionTiming } from './Eruption.js';
import { Tutorial, TUTORIAL, tutorialSeen, markTutorialSeen } from './Tutorial.js';
import { twists, TWISTS, MODIFIERS, RARITY, clashes, partsOf } from './Modifiers.js';
import { SlotState, payoutOf, twistIdsOf, setModeLock, plainResult, MODES } from './Slot.js';
import { KingOfPad, KING, KING_LINES } from './KingOfPad.js';
import { ToadPlague, TOAD } from './ToadPlague.js';
import { HawkPotato, POTATO } from './HawkPotato.js';
import { LilyRally, RALLY } from './LilyRally.js';
import { StashSmash, STASH } from './StashSmash.js';
import { JACKPOTS, jackpotById, recordJackpot, landedJackpots } from './Jackpots.js';
import { AchievementTracker, ACHIEVEMENTS, achievementById } from './Achievements.js';
import { TrophyShelf } from './TrophyShelf.js';
import { readChallenge, challengeUrl, comboName, rivalsLine, shareChallenge, scoreWord } from './Challenge.js';
import { Sky } from './Sky.js';
import { WinBanner } from './WinBanner.js';
import { PadSnow } from './PadSnow.js';
import { Mist } from './Mist.js';
import { Storm, STORM } from './Storm.js';
import { SlotUI } from './SlotUI.js';
import { achievementChime, zapCrackle, thunderClap, rainLoop, iceCrack, heartbeat, stopHeartbeat, fishSplash, roundChime, landingSplat, hawkScreech, launchSwish, eatGulp, waterSplash, unlockAudio, preloadAudio, reedSwish, startRoundMusic, getVolume, setVolume, slotTick, slotWin } from './Heartbeat.js';

// ==============================================================================
// FLING FROG FRENZY — Tongue-Slingshot Pull-Back + Trailing Spring-Limbs Demo
// ==============================================================================

const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
const resolution = document.getElementById('renderResolution');
renderer.setPixelRatio(Number(resolution.value));
resolution.addEventListener('change', () => renderer.setPixelRatio(Number(resolution.value)));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#9cc3c9');
scene.fog = new THREE.Fog('#9cc3c9', 40, 260);

const camera = new THREE.PerspectiveCamera(44, window.innerWidth / window.innerHeight, 0.1, 600);
// Tuned framing (locked in from playtest): yaw is player-dragged, distance/pitch come from sliders.
const CAMERA_DEFAULTS = { distance: 30, pitchDeg: 37.5, yawDeg: 112.2 };
{
  const p = THREE.MathUtils.degToRad(CAMERA_DEFAULTS.pitchDeg);
  const y = THREE.MathUtils.degToRad(CAMERA_DEFAULTS.yawDeg);
  const d = CAMERA_DEFAULTS.distance;
  camera.position.set(Math.sin(y) * Math.cos(p) * d, 0.42 + Math.sin(p) * d, Math.cos(y) * Math.cos(p) * d);
}

const controls = new OrbitControls(camera, renderer.domElement);
window.__camera = camera; window.__controls = controls; window.__renderer = renderer; window.__scene = scene; window.__frogState = () => frogState; // debug handles
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.enableZoom = false;
controls.enablePan = false;
controls.target.set(0, 0.42, 0);

// Distance & pitch are frozen to their sliders; dragging only changes yaw.
// Aim pull-back: when you aim toward the camera, it eases higher and further out
// so you can see where you're shooting. Eased 0..1 amount, applied in animate.
let aimPullback = 0;
const AIM_PULLBACK_PITCH_DEG = 15;
const AIM_PULLBACK_DIST = 10;
function applyCameraSliders() {
  const dist = parseFloat(document.getElementById('camDistance').value) + aimPullback * AIM_PULLBACK_DIST;
  const pitch = Math.min(85, parseFloat(document.getElementById('camPitch').value) + aimPullback * AIM_PULLBACK_PITCH_DEG);
  const polar = THREE.MathUtils.degToRad(90 - pitch);
  controls.minDistance = controls.maxDistance = dist;
  controls.minPolarAngle = controls.maxPolarAngle = polar;
}
applyCameraSliders();

// Slider detents: tick marks at data-detents, and the thumb snaps to one when close.
for (const el of document.querySelectorAll('input[type=range][data-detents]')) {
  const detents = el.dataset.detents.split(',').map(Number);
  const list = document.createElement('datalist');
  list.id = el.id + 'Ticks';
  for (const v of detents) list.appendChild(Object.assign(document.createElement('option'), { value: v }));
  el.after(list);
  el.setAttribute('list', list.id);
  const snapRange = (parseFloat(el.max) - parseFloat(el.min)) * 0.025;
  el.addEventListener('input', () => {
    const v = parseFloat(el.value);
    for (const d of detents) if (Math.abs(v - d) <= snapRange) { el.value = d; break; }
  });
}
// Registered after the detent snap so the camera reads the snapped value.
document.getElementById('camDistance').addEventListener('input', applyCameraSliders);
document.getElementById('camPitch').addEventListener('input', applyCameraSliders);

// Follow-behind camera (experimental toggle).
const camFollowEl = document.getElementById('camFollow');
const camAimPullbackEl = document.getElementById('camAimPullback');
const camFollowSpeedEl = document.getElementById('camFollowSpeed');
camFollowSpeedEl.addEventListener('input', () => {
  document.getElementById('camFollowVal').textContent = parseFloat(camFollowSpeedEl.value).toFixed(1);
});
let userOrbiting = false;
controls.addEventListener('start', () => { userOrbiting = true; });
controls.addEventListener('end', () => { userOrbiting = false; });
const _followOffset = new THREE.Vector3();
const _UP = new THREE.Vector3(0, 1, 0);

// --- Studio + Pond Lighting ---
const hemi = new THREE.HemisphereLight('#cfe8ff', '#3d4a2a', 1.0);
scene.add(hemi);

const keyLight = new THREE.DirectionalLight('#ffe9c4', 2.6);
keyLight.position.set(4.5, 7.5, 5.0);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.camera.near = 1;
keyLight.shadow.camera.far = 300;
// Shadow box is refit every frame to the water area the camera can see (see fitShadowToView),
// plus a margin, so a visible shadow is never clipped by the box edge.
const KEY_OFFSET = new THREE.Vector3(4.5, 7.5, 5.0).normalize().multiplyScalar(120);
scene.add(keyLight.target);
const d = 7.5;
keyLight.shadow.camera.left = -d;
keyLight.shadow.camera.right = d;
keyLight.shadow.camera.top = d;
keyLight.shadow.camera.bottom = -d;
keyLight.shadow.bias = -0.0005;
scene.add(keyLight);

// Fit the key light's ortho shadow box to the camera's visible water footprint.
const SHADOW_MARGIN = 4;      // m: covers pad radius + how far shadows land from casters
const SHADOW_MAX_RANGE = 90;  // m: cap for rays that run toward the horizon
const _ndc = [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]];
const _ray = new THREE.Vector3(), _pt = new THREE.Vector3(), _ctr = new THREE.Vector3();
const _lightView = new THREE.Matrix4(), _pts = [], _ptPool = [];
function fitShadowToView() {
  camera.updateMatrixWorld();
  _pts.length = 0;
  _ctr.set(0, 0, 0);
  for (const [x, y] of _ndc) {
    _ray.set(x, y, 0.5).unproject(camera).sub(camera.position).normalize();
    let t = _ray.y < -1e-4 ? -camera.position.y / _ray.y : SHADOW_MAX_RANGE;
    t = Math.min(t, SHADOW_MAX_RANGE);
    const p = (_ptPool[_pts.length] ??= new THREE.Vector3()).copy(camera.position).addScaledVector(_ray, t);
    p.y = 0;
    _pts.push(p);
    _ctr.add(p);
  }
  _ctr.divideScalar(_pts.length);
  keyLight.target.position.copy(_ctr);
  keyLight.position.copy(_ctr).add(KEY_OFFSET);
  keyLight.target.updateMatrixWorld();
  keyLight.updateMatrixWorld();
  _lightView.lookAt(keyLight.position, _ctr, THREE.Object3D.DEFAULT_UP);
  _lightView.setPosition(keyLight.position).invert();
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of _pts) {
    _pt.copy(p).applyMatrix4(_lightView);
    minX = Math.min(minX, _pt.x); maxX = Math.max(maxX, _pt.x);
    minY = Math.min(minY, _pt.y); maxY = Math.max(maxY, _pt.y);
  }
  const sc = keyLight.shadow.camera;
  sc.left = minX - SHADOW_MARGIN; sc.right = maxX + SHADOW_MARGIN;
  sc.bottom = minY - SHADOW_MARGIN; sc.top = maxY + SHADOW_MARGIN;
  sc.updateProjectionMatrix();
}

const rimLight = new THREE.DirectionalLight('#b7f0ff', 1.1);
rimLight.position.set(-4.5, 3.8, -5.0);
scene.add(rimLight);

// --- Playable Arena Floor ---
const ARENA_RADIUS = 80; // meters — pond is ~160 m across
const pond = new Pond({ radius: ARENA_RADIUS, depth: 16, bankWidth: 32 });
scene.add(pond.group);

const lilyPads = new LilyPads(pond, { seed: 1, density: parseFloat(document.getElementById('padDensity').value) });
window.__lilyPads = lilyPads;
// King of the Pad (party mode): the golden pad, the crown and the trail. Idle in Classic.
const king = new KingOfPad(scene, lilyPads);
window.__kingMode = king;
// Crown changes and moves: the player's own get a banner; rivals brag; the narrator (once recorded) remarks.
king.onCrown = (now, was, contested) => {
  if (roundFrozen) return;
  if (contested) { voices.quip('k-contested'); return; }
  if (now === frogState) { announce('👑 KING!', `${KING.rate} points a second while you hold it`, { hold: 1.6 }); voices.quip('k-crown', { force: true }); }
  else if (was === frogState) { announce('DETHRONED!', 'Get back on the golden pad', { hold: 1.4 }); voices.quip('k-dethroned', { force: true }); }
  else if (now && now !== frogState) barkFor(now, 'lead');
};
king.onWarn = () => { if (!roundFrozen) voices.quip('k-move'); };
king.onMove = (from, to, why) => {
  const p = lilyPads.pads[to];
  if (p) { splash.emit(p.x, p.z, p.r * 0.5); pond.addRipple(p.x, p.z, 0.06); }
  if (why === 'sunk' && !roundFrozen) voices.quip('k-sunk');
};
// Toad Plague (party mode): patient zero, infections, the toad look. Idle in the other modes.
const plague = new ToadPlague(scene);
window.__plague = plague;
plague.onGo = (zero) => { // play has started: say who has it
  if (zero.isPlayer) { announce('🤢 PATIENT ZERO!', `You're the toad. Flings go ${Math.round((TOAD.flingMul - 1) * 100)}% farther; stomp the greens, no puffing`, { hold: 2.4 }); voices.quip('t-zero', { force: true }); }
  else { announce('🤢 PLAGUE!', `${zero.name} is a toad. Stay green: puff when it lands`, { hold: 2.4 }); voices.quip('t-zero', { force: true }); }
};
plague.onInfect = (v, by, zero) => {
  const st = v.state;
  splash.emit(st.pos.x, st.pos.z, 0.7); pond.addRipple(st.pos.x, st.pos.z, 0.06);
  if (zero) return;
  if (v.isPlayer) {
    announce('🤢 INFECTED!', 'You are a toad now: longer flings, no puffing. Spread it', { hold: 2 });
    voices.quip('t-turned', { force: true }); camShake = Math.max(camShake, 0.35);
  } else if (!roundFrozen) {
    if (plague.greens(combatFrogs) === 1) voices.quip('t-last', { force: true }); else voices.quip('t-infect');
    barkFor(by ?? st, 'stomp');
  }
};
// Hawk-Potato (party mode): the mark, 3 lives, the flock (the hawks, sized by potato.flock). Idle in the other modes.
const potato = new HawkPotato(scene, { get lilyPads() { return lilyPads; }, get waterLevel() { return pond.waterLevel; } });
window.__potatoMode = potato;
const hearts = (n) => '❤️'.repeat(Math.max(0, n));
potato.onMark = (v, from, why) => {
  if (!v) return;
  const st = v.state;
  splash.emit(st.pos.x, st.pos.z, 0.5);
  if (roundFrozen) return;
  if (why === 'start') {
    if (v.isPlayer) announce('🪶 YOU\'RE MARKED!', `The flock is coming for you. Stomp someone to pass it on. Flings go ${Math.round((POTATO.markedFling - 1) * 100)}% farther`, { hold: 2.6 });
    else announce('🪶 HAWK-POTATO!', `${v.name} is marked. Stay off its pad, and puff if it lands on you`, { hold: 2.6 });
    voices.quip('p-mark', { force: true });
  } else if (v.isPlayer) {
    announce('🪶 MARKED!', why === 'pass' ? 'It landed on you. The flock is coming. Stomp someone to pass it on' : 'The flock is on you now. Stomp someone to pass it on', { hold: 2 });
    camShake = Math.max(camShake, 0.3); voices.quip('p-mark', { force: true });
  } else voices.quip(why === 'hit' ? 'p-hit' : 'p-mark');
};
potato.onLife = (v, left) => {
  if (roundFrozen) return;
  const st = v.state;
  splash.emit(st.pos.x, st.pos.z, 0.6);
  if (v.isPlayer) { announce(left > 0 ? `${hearts(left)} ${left} ${left === 1 ? 'LIFE' : 'LIVES'} LEFT` : '💀 YOU\'RE OUT', left > 0 ? 'Stay alive' : 'Watch the rest. Last frog standing wins', { hold: 1.6 }); updateBugCounter(); }
};
// Hungry twist (Classic): 3 lives a round, lose one for every 15 s without eating.
const payback = new Payback(scene); // Payback twist
window.__payback = payback;
const hunger = new Hunger();
window.__hunger = hunger;
hunger.onLife = (v, left, why) => {
  if (roundFrozen) return;
  const st = v.state;
  if (why === 'hunger') { splash.emit(st.pos.x, st.pos.z, 0.4); if (!v.isPlayer) barkFor(st, 'stunned'); }
  if (v.isPlayer) announce(why === 'hunger' ? '🍽️ STARVING!' : (left > 0 ? `${hearts(left)} ${left} ${left === 1 ? 'LIFE' : 'LIVES'} LEFT` : '💀 YOU\'RE OUT'),
    left > 0 ? (why === 'hunger' ? `Eat something. ${left} ${left === 1 ? 'life' : 'lives'} left` : 'Stay fed') : 'Out for the round. Back next round', { hold: 1.4 });
};
potato.onOut = (v) => { if (!roundFrozen) { voices.quip('p-out', { force: v.isPlayer }); if (!v.isPlayer) barkFor(v.state, 'drown'); } };
potato.onFlock = (n) => { syncHunters(); if (!roundFrozen) { if (n > 1) announce('🦅 THE FLOCK GROWS', `${n} birds`, { hold: 1.4 }); voices.quip('p-flock'); } };
potato.onSudden = () => { if (!roundFrozen) { announce('🦅 SUDDEN DEATH', 'The flock is faster and angrier. Last frog standing', { hold: 2.4 }); voices.quip('p-sudden', { force: true }); } };
// Lily Rally (party mode): the hoops, the race and its leader. Idle in the other modes.
const rally = new LilyRally(scene, { get pond() { return pond; }, get waterLevel() { return pond.waterLevel; }, get lilyPads() { return lilyPads; } });
window.__rallyMode = rally;
const rallyOrd = (n) => ['1st', '2nd', '3rd', '4th', '5th', '6th'][n - 1] ?? `${n}th`;
rally.onHoop = (v, i, gate) => { if (v.isPlayer && !roundFrozen && !gate) slotTick(); };
rally.onGate = (v, g, place, pts) => {
  if (roundFrozen) return;
  if (v.isPlayer) {
    slotWin(place === 0 ? 1 : 0);
    announce(place === 0 ? '🥇 FIRST THROUGH!' : `🏁 ${rallyOrd(place + 1)} THROUGH`, pts ? `+${pts} point${pts === 1 ? '' : 's'} · gate ${g + 1} of ${rally.gates.length}` : `Gate ${g + 1} of ${rally.gates.length}`, { hold: 1.2 });
    if (place === 0) voices.quip('r-gate');
  } else if (place === 0) barkFor(v.state, 'lead');
};
rally.onLeader = (v, was) => {
  if (roundFrozen) return;
  if (v?.isPlayer) { announce('🏁 YOU LEAD!', 'The leader glows. Hawks, fish and stompers will come for you', { hold: 1.8 }); voices.quip('r-lead', { force: true }); }
  else if (was?.isPlayer && !was.state.rlDone) {
    announce('LEAD LOST', rally.missed(was.state) ? 'You missed one. Go back through it' : v ? `${v.name} got in front of you` : 'Someone caught you up', { hold: 1.4 });
    voices.quip('r-lost');
  }
};
rally.onBounty = (a, b) => {
  if (roundFrozen) return;
  if (a.isPlayer) { announce(`+${RALLY.bounty} BOUNTY`, 'You stomped the leader', { hold: 1.2 }); voices.quip('r-bounty', { force: true }); }
};
rally.onFinish = (v, first) => {
  if (roundFrozen) return;
  if (first) { announce(v.isPlayer ? '🏁 YOU FINISHED FIRST!' : `🏁 ${v.name.toUpperCase()} FINISHES`, `+${RALLY.finishBonus} points · ${RALLY.countdown} seconds for the rest`, { hold: 2 }); voices.quip('r-finish', { force: true }); roundChime(); }
  else if (v.isPlayer) announce('🏁 YOU FINISHED!', `${rallyOrd(rally.place(v.state))} place so far`, { hold: 1.4 });
};
// Stash Smash (team party mode): two nests, banking and raids. Idle in the other modes.
const stash = new StashSmash(scene, lilyPads);
window.__stashMode = stash;
stash.onGo = () => {
  const me = frogState.team >= 0 ? frogState.team : 0;
  announce(`${STASH.emoji[me]} STASH SMASH`, `You're on the ${STASH.names[me]} team. Land on your nest to bank your bugs, sit on theirs to steal`, { hold: 2.8 });
};
stash.onBank = (v, n, team) => {
  const st = v.state;
  splash.emit(st.pos.x, st.pos.z, 0.5); pond.addRipple(st.pos.x, st.pos.z, 0.05);
  if (v.isPlayer) { achEv(t => t.stashBank(n)); updateBugCounter(); if (!roundFrozen) announce(`${STASH.emoji[team]} BANKED +${n}`, `Team stash: ${stash.stash[team]}`, { hold: 1.1 }); }
  else if (!roundFrozen && n >= 3) voices.quip('s-bank');
};
stash.onSteal = (v, victimTeam, left) => {
  const st = v.state;
  splash.emit(st.pos.x, st.pos.z, 0.35);
  if (v.isPlayer) { updateBugCounter(); achEv(t => t.stashSteal()); }
  if (!roundFrozen && st.stolen === 1) voices.quip('s-raid');
};
stash.onNestEmpty = () => { if (!roundFrozen) voices.quip('s-empty'); };
scene.add(lilyPads.group);

// --- Pond theme: sky, reeds, motes, and every look parameter (see themes.js) ---
const skyDome = new SkyDome();
scene.add(skyDome.mesh);
const reeds = new Reeds(pond, THEMES.marsh.reedBed);
scene.add(reeds.group);
window.__reeds = reeds;
reeds.onPlayerBend = reedSwish; // the player bending reeds swishes (one at a time)
const reedFrogs = []; // player + rivals, refilled in place each frame for the reed pushers

// --- Shadow quality: map resolution, filter, and whether the reed bed casts ---
// The reeds are the bulk of the shadow pass, so Low drops them from it entirely
// (they still receive shadows). Medium halves the map and uses plain PCF.
const shadowQuality = document.getElementById('shadowQuality');
function applyShadowQuality(q) {
  const size = q === 'high' ? 2048 : 1024;
  renderer.shadowMap.type = q === 'high' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
  if (keyLight.shadow.mapSize.x !== size) {
    keyLight.shadow.mapSize.set(size, size);
    keyLight.shadow.map?.dispose();
    keyLight.shadow.map = null;
  }
  for (const m of reeds.group.children) m.castShadow = q !== 'low' && q !== 'off' && m.userData.casts;
  renderer.shadowMap.enabled = q !== 'off';
  renderer.shadowMap.needsUpdate = true;
  scene.traverse((o) => { if (o.material) [].concat(o.material).forEach((mm) => { mm.needsUpdate = true; }); });
}
shadowQuality.addEventListener('change', () => applyShadowQuality(shadowQuality.value));
applyShadowQuality(shadowQuality.value);
const motes = new Motes(pond);
scene.add(motes.points);
const syncMotePx = () => motes.setPixelRatio(renderer.getPixelRatio() * window.innerHeight / 800);
syncMotePx();
window.addEventListener('resize', syncMotePx);
resolution.addEventListener('change', syncMotePx);

// --- Graphics preset (player Settings > Graphics): bundles resolution, shadows and motes.
// High is the original look; Medium/Low trade detail for frame rate on older laptops.
const GFX_KEY = 'fff.graphics';
const GFX = {
  high:   { px: 1,    shadows: 'medium', motes: 1,   reeds: 1,    fx: 1 },
  medium: { px: 0.8,  shadows: 'low',    motes: 0.5, reeds: 0.6,  fx: 0.5 },
  low:    { px: 0.65, shadows: 'off',    motes: 0,   reeds: 0.3,  fx: 0.3 },
};
const moteCount = motes.points.geometry.attributes.position.count;
function setPixelRatioValue(v) {
  if (![...resolution.options].some((o) => o.value === String(v))) resolution.add(new Option(`${v}×`, String(v)));
  resolution.value = String(v);
  renderer.setPixelRatio(v);
  renderer.setSize(window.innerWidth, window.innerHeight);
  syncMotePx();
}
let coughBubble = null; // built once bug models load (see below); declared here for applyGraphics
function applyGraphics(level) {
  const g = GFX[level] ?? GFX.high;
  setPixelRatioValue(g.px);
  shadowQuality.value = g.shadows;
  applyShadowQuality(g.shadows);
  motes.points.visible = g.motes > 0;
  motes.points.geometry.setDrawRange(0, Math.round(moteCount * g.motes));
  reeds.setDensity(g.reeds);
  FX.k = g.fx;
  document.querySelectorAll('.gfx-opt').forEach((b) => b.classList.toggle('active', b.dataset.gfx === level));
  try { localStorage.setItem(GFX_KEY, level); } catch { /* storage blocked */ }
}
document.querySelectorAll('.gfx-opt').forEach((b) => b.addEventListener('click', () => applyGraphics(b.dataset.gfx)));
let savedGfx = 'high';
try { savedGfx = localStorage.getItem(GFX_KEY) || 'high'; } catch { /* storage blocked */ }
applyGraphics(savedGfx);
const themeTargets = {
  renderer, scene, hemi, key: keyLight, keyOffset: KEY_OFFSET, rim: rimLight, under: pond.causticLight,
  basinMat: pond.basinMat, bankMat: pond.bankMat,
  padUniforms: lilyPads.material.userData.paintUniforms, padMat: lilyPads.material,
};
let themeName = 'marsh';           // the theme the Look tab is editing
let themeBlend = 0;                // 0 = marsh .. 1 = lava (what is on screen)
const THEME_DEFAULTS = JSON.parse(JSON.stringify(THEMES));
const theme = { ...THEMES[themeName] };
// Marsh -> lava goes through a warm dusk mid-point so the sky never passes through grey.
const MID_SKY = {
  skyTop: '#4a3550', skyHorizon: '#e0925a', skyGlow: '#ffc070', sunColor: '#ffc080',
  hemiSky: '#e0b090', hemiGround: '#3a2a18', rimColor: '#ffb070', underColor: '#ff9a50',
};
const THEME_MID = { ...lerpTheme(THEMES.marsh, THEMES.lava, 0.5), ...MID_SKY };
function themePath(t, out) {
  return t <= 0.5 ? lerpTheme(THEMES.marsh, THEME_MID, t * 2, out) : lerpTheme(THEME_MID, THEMES.lava, t * 2 - 1, out);
}
/** Look tab preview of the marsh -> lava path (in rounds the Eruption drives it instead). */
function setThemeBlend(t) {
  themeBlend = Math.min(1, Math.max(0, t));
  themePath(themeBlend, theme);
  if (themeBlend > 0 && themeBlend < 1) theme.padStone = themeBlend < 0.5 ? 0 : 1; // never half-sunk pads
  applyTheme(theme, themeTargets);
}
// Eruption look (see Eruption.js): sky/light follow the path; the water stays marsh (the vents
// paint lava over it), reeds and bank burn by the shore sweep, pads turn to stone one by one.
const ERUPT_WATER_KEYS = ['waterShallow', 'waterDeep', 'waterReflect', 'waterFoam', 'waterGlow', 'absorb', 'fresnel',
  'causticGain', 'glintGain', 'capGain', 'capCover', 'waveSpeed', 'bedTint', 'bankTint'];
let eruptP = -1, eruptB = -1, eruptDriven = false;
function driveEruptionTheme() {
  if (!eruption.driving) return;
  const p = eruption.p, b = eruption.boil;
  if (eruption.done) {
    if (eruptP < 1) { eruptP = 1; eruptDriven = true; setThemeBlend(1); }
    return;
  }
  if (Math.abs(p - eruptP) < 0.002 && Math.abs(b - eruptB) < 0.01) return;
  if (p === 0 && b === 0 && !eruptDriven) return;
  eruptP = p; eruptB = b; eruptDriven = true;
  themeBlend = Math.min(1, p + ERUPT.skyBoil * b * (1 - p));
  themePath(themeBlend, theme);
  const M = THEMES.marsh, L = THEMES.lava;
  for (const k of ERUPT_WATER_KEYS) theme[k] = M[k];
  theme.padStone = 0;
  theme.reedScorch = 0;
  theme.reedEmber = p > 0 ? L.reedEmber : 0;
  theme.bankScorch = p > 0 ? L.bankScorch : 0;
  theme.lavaMix = p;
  theme.padBoil = 0.8 * b * p; // boiling only: 3D bubbles round ridden pads instead (Bubbles.simmer)
  applyTheme(theme, themeTargets);
}
let eruptDelay = 0; // s the eruption's clock runs behind the round's (Hawk-Potato: 5 minutes is long to be on lava from the start)
function resetEruption(round, delay = 0) {
  eruptDelay = delay;
  eruption.reset(round);
  if (eruptDriven) { eruptDriven = false; setThemeBlend(0); }
  eruptP = eruptB = -1;
}
setThemeBlend(0);
setupLookPanel();
window.__theme = {
  get current() { return theme; }, THEMES, get blend() { return themeBlend; }, setBlend: setThemeBlend,
  apply: (th) => { Object.assign(theme, th); applyTheme(theme, themeTargets); },
};
// Boiling-ring pad list for the water shader: the pads nearest the camera, refreshed
// only while the lava look wants it. Insertion sort over reused arrays (no allocation).
const ringIdx = new Int16Array(256), ringD = new Float32Array(256);
// Timing ring round the player's pad (Fling-Frog's sink countdown): a leaf sinking toward
// ripping and going under, or a stone pad heating toward burning through.
function drawPadCountdown(dt) {
  const i = frogState.isPulling && frogState.padIndex < 0 ? frogState.launchPad : frogState.padIndex;
  const pad = i >= 0 && !frogState.isAirborne && !frogState.inWater ? lilyPads.pads[i] : null;
  if (!pad || pad.underTimer > 0 || pad.swallowed) { padCountdown.draw(null, 0, 0, 0, 0, dt); return; }
  const o = lilyPads.opts, wl = pond.waterLevel;
  const stone = Math.max(theme.padStone, pad.stone);
  if (stone > 0) {
    if (pad.heat < 0.02) { padCountdown.draw(null, 0, 0, 0, 0, dt); return; }
    // Heating fills the first 75%; the last 25% is the white-hot burnGrace window.
    const frac = pad.heat < 1 ? 0.75 * pad.heat : 0.75 + 0.25 * pad.burnT / o.burnGrace;
    const left = (1 - pad.heat) * o.heatTime / stone + o.burnGrace - pad.burnT;
    padCountdown.draw(pad, frac, left, wl + 0.06, pad.r * 1.3 + 0.3, dt);
  } else if (pad.ripT > 0) {
    padCountdown.draw(pad, 0.8 + 0.2 * (1 - pad.ripT / o.ripGrace), pad.ripT, wl + 0.04, pad.r * 1.12 + 0.2, dt);
  } else if (pad.sinking) {
    const ripAt = o.sinkDepth * o.noReturn, rate = Math.max(1e-3, pad.sinkVel);
    padCountdown.draw(pad, 0.8 * Math.min(1, pad.sink / ripAt), (ripAt - pad.sink) / rate + o.ripGrace, wl + 0.04, pad.r * 1.12 + 0.2, dt);
  } else padCountdown.draw(null, 0, 0, 0, 0, dt);
}
function syncPadRing() {
  const ring = pond.padRing, pads = lilyPads.pads, cx = camera.position.x, cz = camera.position.z;
  let n = 0;
  for (let i = 0; i < pads.length && i < 256; i++) {
    const p = pads[i];
    if (p.underTimer > 0 || p.swallowed) continue;
    const d = (p.x - cx) ** 2 + (p.z - cz) ** 2;
    let j = Math.min(n, MAX_PAD_RING);
    if (j === MAX_PAD_RING && d >= ringD[j - 1]) continue;
    if (j === MAX_PAD_RING) j--;
    while (j > 0 && ringD[j - 1] > d) { ringD[j] = ringD[j - 1]; ringIdx[j] = ringIdx[j - 1]; j--; }
    ringD[j] = d; ringIdx[j] = i;
    if (n < MAX_PAD_RING) n++;
  }
  for (let k = 0; k < MAX_PAD_RING; k++) {
    if (k >= n) { ring[k].w = 0; continue; }
    const p = pads[ringIdx[k]];
    // Boiling water: only ridden pads bubble. Stone pads: only hot pads shimmer.
    const w = eruption.boil > 0 && !eruption.done ? (p.load > 0 ? 1 : 0) : theme.padStone > 0 ? p.heat : 1;
    ring[k].set(p.x, p.z, p.r * (p.shrink ?? 1), w);
  }
}
const splash = new Splash(pond.waterLevel);
const lavaFx = new LavaFx(pond, lilyPads);
scene.add(lavaFx.group);
const eruption = new Eruption(pond, lilyPads); // in-round marsh -> lava, per round of the match
scene.add(eruption.group);
const padCountdown = new PadCountdown(scene); // sinking / burning timer ring round the player's pad
window.__eruption = eruption; window.__ERUPT = ERUPT; // debug handles
const eruptLavaAt = (x, z) => eruption.lavaAt(x, z); // reused each frame (no per-frame closure)
eruption.onVent = () => { camShake = Math.max(camShake, ERUPT.ventShake); rivalsShout('lava'); };
const frogBurn = new FrogBurn(scene, pond.waterLevel); // lava death: frogs catch fire instead of drowning
const padRipples = new PadRipples(pond);
scene.add(padRipples.group);
scene.add(splash.group);
const bubbles = new Bubbles(pond);
const mouthPosition = new THREE.Vector3();
scene.add(bubbles.group);
// Whirlpool: forms every 40-60 s (molten on a lava pond, never mid-eruption), drags pads round and sucks the ones that reach
// the drain under, with any frog aboard (same takeLoss bug cough as the bass / hawk / snake).
const whirlpool = new Whirlpool(pond);
scene.add(whirlpool.mesh, whirlpool.spray);
let whirlTug = 0; // 0..1 smoothed: how far down the funnel the player's pad is (camera pull)
window.__whirlpool = whirlpool; // debug: __whirlpool.wait = 0
whirlpool.onForm = (x, z) => { pond.addRipple(x, z, 0.3); camShake = Math.max(camShake, 0.15); if (whirlpool.ice) iceCrack(); };
whirlpool.onSwallow = (i, x, z) => {
  pond.addRipple(x, z, 0.25);
  if (theme.lavaMix < 0.5) { splash.emit(x, z, 2.5); waterSplash(); }
  else camShake = Math.max(camShake, 0.2);
  if (net.role === 'client') return; // the host decides who goes down the drain
  const aboard = (st) => !st.isAirborne && !st.eaten && (st.padIndex === i || st.isPulling && st.launchPad === i || st.inWater && Math.hypot(st.pos.x - x, st.pos.z - z) < 3);
  for (const b of rivals?.bots ?? []) {
    if (!aboard(b)) continue;
    if (!b.coughed) rivals.coughUp(b);
    b.eaten = b.whirled = true; b.inWater = false; b.respawnT = Infinity; b.vel.set(0, 0, 0); b.root.visible = false; b.padIndex = -1;
  }
  if (!aboard(frogState)) return;
  whirlSwallowPlayer();
};
/** Player sucked down the drain: one bug cough (none if drowning already coughed), hidden until let go. */
function whirlSwallowPlayer() {
  if (!frogState.coughed) coughUpBugs(0.25);
  abortSlingshotPull();
  playerDied(theme.lavaMix >= 0.5 ? 'burn' : 'drown');
  frogState.eaten = frogState.whirled = true;
  frogState.respawnT = Infinity; // dropped back in once the whirlpool lets go
  frogState.vel.set(0, 0, 0);
  frogRoot.visible = false;
}
/** A frog in the water down the funnel's wall is sucked under (it can't float above the dip). */
function whirlSwallowSwimmers() {
  if (!whirlpool.isActive || frogBurn.lava) return; // in lava a swimmer is already burning
  const inFunnel = (st) => st.inWater && !st.eaten && whirlpool.heightAt(st.pos.x, st.pos.z) < -0.3;
  for (const b of rivals?.bots ?? []) {
    if (!inFunnel(b)) continue;
    if (!b.coughed) rivals.coughUp(b);
    b.eaten = b.whirled = true; b.inWater = false; b.respawnT = Infinity; b.vel.set(0, 0, 0); b.root.visible = false; b.padIndex = -1;
  }
  if (inFunnel(frogState)) { frogState.inWater = false; whirlSwallowPlayer(); }
}
whirlpool.onSpit = (i, x, z) => { if (theme.lavaMix < 0.5) splash.emit(x, z, 1.2); pond.addRipple(x, z, 0.1); };
/** The drain lets go: frogs it swallowed come back. */
function whirlpoolLetGo() {
  if (frogState.whirled && frogState.respawnT === Infinity) { frogState.whirled = false; frogState.respawnT = 1.0; }
  for (const b of rivals?.bots ?? []) if (b.whirled && b.respawnT === Infinity) { b.whirled = false; b.respawnT = 1.0; }
}
// Browsers only allow audio after a gesture; any click/drag on the page unlocks it.
preloadAudio();
window.addEventListener('pointerdown', unlockAudio, { once: true });
window.addEventListener('keydown', unlockAudio, { once: true });
let camShake = 0; // metres of shake, decays fast
let padSeed = 1;
function reshufflePads() {
  padSeed = Math.floor(Math.random() * 1e6);
  lilyPads.regenerate({ seed: padSeed, density: parseFloat(document.getElementById('padDensity').value) });
}
document.getElementById('btnReshuffle').addEventListener('click', reshufflePads);
document.getElementById('padDensity').addEventListener('change', (e) => {
  lilyPads.regenerate({ density: parseFloat(e.target.value) });
});
window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'p') reshufflePads();
  else if (k === 'r') respawnFrog();
});

// Flat contact ring beneath the sticky tongue tip.
const anchorRing = new THREE.Mesh(
  new THREE.RingGeometry(0.11, 0.16, 28),
  new THREE.MeshBasicMaterial({ color: '#ff8da1', side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
);
anchorRing.rotation.x = -Math.PI / 2;
anchorRing.visible = false;
scene.add(anchorRing);

// Power arrows (Fling Frog style): a row of folded lily-leaf arrows fans out from the
// anchor in the launch direction, one lighting up per 1/7 of max pull — 1–3 green,
// 4–5 yellow, 6–7 red. Reads power at a glance instead of an aiming arc.
const POWER_ARROW_COLORS = ['#7ee04a', '#7ee04a', '#7ee04a', '#ffd23a', '#ffd23a', '#ff4a3a', '#ff4a3a'];
const POWER_ARROW_START = 1.2, POWER_ARROW_SPACING = 0.75, POWER_ARROW_SIZE = 0.8;
const powerArrows = new THREE.Group();
powerArrows.visible = false;
scene.add(powerArrows);
makeLoader().loadAsync('./lily-leaf-arrow.glb').then(gltf => {
  const src = gltf.scene;
  src.updateMatrixWorld(true);
  // Find the tip (vertex farthest from the XZ centre) so the arrow can be turned to point +Z.
  const box = new THREE.Box3().setFromObject(src), c = box.getCenter(new THREE.Vector3());
  let tip = null, best = -1;
  src.traverse(o => {
    if (!o.isMesh) return;
    const pos = o.geometry.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      const d = (v.x - c.x) ** 2 + (v.z - c.z) ** 2;
      if (d > best) { best = d; tip = v.clone(); }
    }
  });
  const tipYaw = Math.atan2(tip.x - c.x, tip.z - c.z);
  const size = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
  [...POWER_ARROW_COLORS, '#ff6a10', '#ff6a10'].forEach(col => {
    const pivot = new THREE.Group();
    const m = src.clone(true);
    m.traverse(o => {
      if (!o.isMesh) return;
      o.material = o.material.clone();
      o.material.color.set(col);
      o.material.emissive = new THREE.Color(col);
      o.material.emissiveIntensity = col === '#ff6a10' ? 0.9 : 0.35;
      o.castShadow = true;
    });
    m.position.set(-c.x, -box.min.y, -c.z);
    const inner = new THREE.Group();
    inner.add(m);
    inner.rotation.y = -tipYaw;
    inner.scale.setScalar(POWER_ARROW_SIZE / size);
    pivot.add(inner);
    pivot.visible = false;
    powerArrows.add(pivot);
  });
  warmShaders();
}).catch(err => console.warn('lily-leaf-arrow.glb failed to load', err));

function updatePowerArrows(origin, dir, power01, baseY, group = powerArrows) {
  const n = Math.max(1, Math.ceil(power01 * 7)) + (group === powerArrows ? Math.ceil(firePower(power01) * 2) : 0);
  const yaw = Math.atan2(dir.x, dir.z);
  const t = performance.now() / 1000;
  group.children.forEach((a, i) => {
    a.visible = i < n;
    if (!a.visible) return;
    const d = POWER_ARROW_START + i * POWER_ARROW_SPACING;
    a.position.set(origin.x + dir.x * d, baseY + 0.03, origin.z + dir.z * d);
    a.rotation.y = yaw;
    // The newest arrow pops in; the rest breathe slightly for an arcade pulse.
    const s = (i === n - 1 ? 1.15 : 1) * (1 + 0.05 * Math.sin(t * 9 - i * 0.7));
    a.scale.setScalar(s);
  });
  group.visible = true;
}
// Online: other players' power arrows, one set per frog slot (copies of the player's).
const otherArrows = [];
window.__otherArrows = otherArrows;
const _oaO = new THREE.Vector3(), _oaD = new THREE.Vector3();
/** Slot li's arrows: aim = [anchor x, surface y, anchor z, power 0..1] while pulling, else null. */
function showOtherArrows(li, aim, from) {
  let g = otherArrows[li];
  if (!aim) { if (g) g.visible = false; return; }
  if (!g) {
    if (powerArrows.children.length < 7) return; // the arrow model is still loading
    g = otherArrows[li] = powerArrows.clone(true);
    scene.add(g);
  }
  _oaD.set(aim[0] - from.x, 0, aim[2] - from.z);
  if (_oaD.length() < 0.12) { g.visible = false; return; }
  updatePowerArrows(_oaO.set(aim[0], aim[1], aim[2]), _oaD.normalize(), Math.min(1, Math.max(0, aim[3])), aim[1], g);
}

// Burning arrows (Fling Frog's ladybug/fire power): while `fire` is active, the last
// seventh of the pull adds up to two flaming arrows past the red ones and up to 2/7
// extra launch speed. Flame shader ported from Fling-Frog's fireArrow.frag — flat on
// the water, flames licking toward screen-up whichever way the arrow points.
const firePower = (power01) => powerUps.active.has('fire') ? THREE.MathUtils.clamp((power01 - 6 / 7) * 7, 0, 1) : 0;
const FIRE_PX = POWER_ARROW_SPACING / 22; // Fling-Frog px → metres (22px arrow spacing)
const FIRE_SIZE = 72, FIRE_LIFT = 16;
const FIRE_ARROW_FRAG = /* glsl */ `
varying vec2 vUv;
uniform float uTime, uSeed, uLift;
uniform vec2 uUp;
float hash(vec2 p){ p=fract(p*vec2(123.34,345.45)); p+=dot(p,p+34.345); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p), u=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),u.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),u.x), u.y); }
float fbm(vec2 p){ float v=0.0,a=0.5; for(int i=0;i<3;i++){ v+=a*noise(p); p=p*2.03+1.7; a*=0.5; } return v; }
float sdTriangle(vec2 p, vec2 p0, vec2 p1, vec2 p2){
  vec2 e0=p1-p0,e1=p2-p1,e2=p0-p2, v0=p-p0,v1=p-p1,v2=p-p2;
  vec2 pq0=v0-e0*clamp(dot(v0,e0)/dot(e0,e0),0.0,1.0);
  vec2 pq1=v1-e1*clamp(dot(v1,e1)/dot(e1,e1),0.0,1.0);
  vec2 pq2=v2-e2*clamp(dot(v2,e2)/dot(e2,e2),0.0,1.0);
  float s=sign(e0.x*e2.y-e0.y*e2.x);
  vec2 d=min(min(vec2(dot(pq0,pq0),s*(v0.x*e0.y-v0.y*e0.x)), vec2(dot(pq1,pq1),s*(v1.x*e1.y-v1.y*e1.x))),
             vec2(dot(pq2,pq2),s*(v2.x*e2.y-v2.y*e2.x)));
  return -sqrt(d.x)*sign(d.y);
}
void main(){
  vec2 p = (vUv - 0.5) * ${FIRE_SIZE.toFixed(1)} + uUp * uLift;
  float t = uTime + uSeed * 7.3;
  vec2 side = vec2(uUp.y, -uUp.x);
  float rise = dot(p, uUp), lat = dot(p, side);
  vec2 q = vec2(rise*0.09 - t*3.2, lat*0.34 + sin(t*1.3)*0.3);
  float n = fbm(q);
  float up = clamp((rise + 6.0) / 24.0, 0.0, 1.0);
  vec2 warp = side * (noise(q*1.7 + 9.0) - 0.5) * 3.0 * up;
  float d = sdTriangle(p + warp, vec2(10.0,0.0), vec2(-5.9,5.4), vec2(-5.9,-5.4));
  float reach = 1.5 + (3.0 + 26.0*up*up) * n*n*1.8;
  float heat = clamp(1.0 - d/reach + (n - 0.5)*0.35, 0.0, 1.6);
  vec3 col = mix(vec3(0.55,0.05,0.02), vec3(1.0,0.35,0.06), smoothstep(0.0,0.5,heat));
  col = mix(col, vec3(1.0,0.72,0.18), smoothstep(0.55,0.95,heat));
  col = mix(col, vec3(1.0,0.96,0.72), smoothstep(1.05,1.4,heat));
  gl_FragColor = vec4(col, smoothstep(0.0,0.45,heat));
}`;
const fireArrows = [0, 1].map(i => {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uSeed: { value: i }, uLift: { value: FIRE_LIFT }, uUp: { value: new THREE.Vector2(0, 1) } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: FIRE_ARROW_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(FIRE_SIZE * FIRE_PX, FIRE_SIZE * FIRE_PX), mat);
  quad.rotation.x = -Math.PI / 2; // local +x = world +x, local +y = world −z
  const pivot = new THREE.Group();
  pivot.add(quad);
  pivot.visible = false;
  pivot.renderOrder = 3;
  scene.add(pivot);
  return pivot;
});
const _camFwd = new THREE.Vector3();
function updateFireArrows(origin, dir, power01, baseY) {
  const n = power01 === null ? 0 : Math.ceil(firePower(power01) * 2);
  if (!n) { fireArrows.forEach(a => (a.visible = false)); return; }
  camera.getWorldDirection(_camFwd); _camFwd.y = 0;
  if (_camFwd.lengthSq() < 1e-6) _camFwd.set(0, 0, -1);
  _camFwd.normalize(); // screen-up on the water
  const th = Math.atan2(dir.x, dir.z) - Math.PI / 2; // pivot local +x → dir
  // Quad axes in world: x = dir, y = (−sinθ, −cosθ).
  const ayx = -Math.sin(th), ayz = -Math.cos(th);
  const upX = _camFwd.x * dir.x + _camFwd.z * dir.z, upY = _camFwd.x * ayx + _camFwd.z * ayz;
  const t = (performance.now() / 1000) % 300;
  fireArrows.forEach((a, i) => {
    a.visible = i < n;
    if (!a.visible) return;
    const d = POWER_ARROW_START + (7 + i) * POWER_ARROW_SPACING;
    const lift = FIRE_LIFT * FIRE_PX; // flames get headroom toward screen-up
    a.position.set(origin.x + dir.x * d + _camFwd.x * lift, baseY + 0.25, origin.z + dir.z * d + _camFwd.z * lift);
    a.rotation.y = th;
    const u = a.children[0].material.uniforms;
    u.uTime.value = t; u.uUp.value.set(upX, upY);
  });
}


// --- Frog Slingshot & Flight Physics State ---
const MAX_PULL = 7.68; // full-power drag distance (m) — 20% shorter than the original 9.6
const FLING = {
  minSpeed: 3.6,     // average horizontal m/s at the lightest pull, before modifiers
  maxSpeed: 17,      // average horizontal m/s at full pull, before modifiers
  drag: 0.4,         // horizontal air drag (1/s)
  airtimeMin: 0.45,  // s of hop at the lightest pull
  airtimeMax: 0.95,  // s of hop at full pull
};
const GRAVITY_BASE = 26.0;
/** Gravity in flight, scaled by the active twists (Low / Heavy Gravity). */
const gravity = () => GRAVITY_BASE * twists.k.gravity;
// Landing forgiveness: touching down this far outside a pad's rim still counts, and the
// frog is pulled onto the pad so it doesn't clip off the edge.
const LAND_MARGIN = 0.4;
// Shore: the bank is solid ground. A frog that comes down past the waterline sticks
// there like on a pad (no drowning) and can fling again; past SHORE_BAND m up the bank
// the reed wall still bounces it back toward the pond.
const SHORE_BAND = 6;
// Outer edge of the shore band: share of the outward speed bounced back (0 = dead stop).
const SHORE_BOUNCE = 0.2;
// Auto-grab ("pad gravity"): while falling toward water, a slow-enough frog shoots its
// tongue at a nearby pad and reels itself onto it. Forgiving, fast arcade hopping.
const CAPTURE = {
  // Ported from Fling-Frog's FrogMotion: snag a pad within captureScale·r of its center,
  // then a near-critically-damped spring (ζ≈0.94) hauls the frog onto it.
  captureScale: 2.5, // capture radius = pad r × this (horizontal distance to center)
  breakScale: 1.55,  // let go if the frog gets farther than captureRadius × this
  maxHSpeed: 35.5,    // only capture when slower than this horizontally (m/s)
  apexVy: 0.0,       // and only past the apex (vertical speed below this), so fast flings aren't grabbed early
  maxHeight: 3.0,    // and no higher than this above the pad surface (m)
  steer: 18.0,       // spring stiffness k (1/s²)
  damp: 8.0,         // spring damping c (1/s)
  pull: 0.0,         // extra downward tongue yank while hooked (m/s²); FF has none
};
const frogState = {
  pos: new THREE.Vector3(0, 0, 0),
  prevPos: new THREE.Vector3(0, 0, 0),
  vel: new THREE.Vector3(0, 0, 0),
  yaw: 0,
  pitch: 0,
  roll: 0,
  isAirborne: false,
  isPulling: false,
  tongueAnchor: new THREE.Vector3(),
  slingshotDir: new THREE.Vector3(), // launch direction (XZ) — tongue lets go once the frog passes the anchor
  slingshotSnapTimer: 0, // keeps tongue pinned briefly right after release for juicy snap!
  squashY: 1.0,
  stretchZ: 1.0,
  squashVel: 0.0,
  timeScale: 1.0,
  padIndex: -1, // pad the frog is resting on (-1 = airborne / water)
  inWater: false, // splashed in and sinking
  waterT: 0,      // seconds since water entry
  flailOverride: 0, // optional manual/debug arm-flail preview (0..1)
  capturePad: -1, // pad the tongue has auto-grabbed mid-air (-1 = none)
  launchPad: -1,  // pad the current hop started from
  launchHSpeed: 0, // horizontal launch speed of the current hop (m/s)
  idlePad: -1,    // pad the frog has been sitting on...
  idleT: 0,       // ...and for how long (bass targets loiterers)
  eaten: false,   // swallowed by the bass, waiting to respawn
  stunT: 0,       // seconds left stunned after being stomped
};

// Optional scripted demo pull-back (triggered by "Demo Slingshot! (F)" button)
const demoPull = {
  active: false,
  t: 0,
  duration: 0.65,
  anchor: new THREE.Vector3(),
  pullDir: new THREE.Vector3(),
  maxDist: 1.75,
};

let frogController = null;
let frogRoot = null;

const loader = makeLoader();

// Compiling doesn't send textures to the GPU: each one uploads (and builds mipmaps) the first
// frame it is drawn, so an enemy or lava model's first appearance would stall. Push them now.
function uploadTextures(root) {
  const done = new Set();
  const up = t => {
    if (!t?.isTexture || done.has(t) || t.isRenderTargetTexture || t.isDataTexture) return;
    done.add(t);
    if (t.image && !renderer.properties.get(t).__webglInit) renderer.initTexture(t);
  };
  root.traverse(o => {
    for (const m of o.material ? [].concat(o.material) : []) {
      for (const k in m) up(m[k]);
      if (m.uniforms) for (const k in m.uniforms) up(m.uniforms[k].value);
    }
  });
}

// three.js draws a transparent double-sided material in two passes (back faces, then front) and
// flags it needsUpdate for each, so every wing/tongue/hawk ghost re-ran the shader lookup twice a
// frame: ~400 KB of garbage per frame. Thin wings and faint ghosts look the same in one pass.
function singlePassDoubleSided(root) {
  root.traverse(o => {
    for (const m of o.material ? [].concat(o.material) : []) {
      if (m.transparent && m.side === THREE.DoubleSide) m.forceSinglePass = true;
    }
  });
}

// The shadow pass draws every caster with one shared depth material, so each switch between a
// skinned, an instanced and a plain caster flips its shader variant and re-runs the lookup
// (~9 a frame). One depth material per kind keeps each on a single program.
const casterDepth = {
  skinned: new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }),
  instanced: new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }),
};
function splitShadowCasters(root) {
  root.traverse(o => {
    if (!o.castShadow || o.customDepthMaterial || !o.material) return;
    const m = [].concat(o.material)[0];
    if (m.alphaTest > 0 || m.displacementMap) return; // three gives these their own depth material already
    if (o.isSkinnedMesh) o.customDepthMaterial = casterDepth.skinned;
    else if (o.isInstancedMesh) o.customDepthMaterial = casterDepth.instanced;
  });
}

// Compile every shader up front (hidden effects included) so nothing compiles mid-game
// the first time it appears. Debounced: each asset load schedules one pass.
let warmTimer = 0;
function warmShaders() {
  clearTimeout(warmTimer);
  warmTimer = setTimeout(async () => {
    bindFrogGlowMaps(scene);
    singlePassDoubleSided(scene);
    splitShadowCasters(scene);
    const hidden = [];
    scene.traverse(o => { if (!o.visible) { hidden.push(o); o.visible = true; } });
    try {
      await renderer.compileAsync(scene, camera);
      for (const h of hawks) renderer.compile(h.silScene, h.silCam);
      uploadTextures(scene);
    } catch (err) {
      console.warn('Shader warm-up failed', err);
    } finally {
      for (const o of hidden) o.visible = false;
    }
  }, 100);
}
warmShaders();
Promise.all(['./pond-stones.glb', './eelgrass-kit.glb'].map(u => loader.loadAsync(u).catch(err => {
  console.error('Failed to load ' + u, err); return null;
}))).then(([rocks, grass]) => { pond.populateBed({ rocks, grass }); warmShaders(); });
// Bass: one per twists.k.bassCount (Double Bass = 2). Each keeps its own prey in b.prey.
// `bass` is the first one (debug handle; it also drives the lava fish-churn shader).
let bass = null;
const basses = [];
let bassModels = null;
// Each enemy loads its marsh and lava models together; the lava one shows past lavaMix 0.5.
const loadLava = u => loader.loadAsync(u).catch(err => { console.warn('Failed to load ' + u, err); return null; });
function makeBass(gltf, lavaGltf) {
  const bass = new Bass(gltf, pond, lavaGltf);
  bass.prey = null; bass.on = true;
  scene.add(bass.root);
  bass.viewer = camera;
  bass.onWarn = (pad, x, z, secs) => {
    if (net.role === 'client') return; // friends get the host's warning (fx 'bw')
    if (twists.k.frozen) return; // Frozen Pond: the fish give no warning at all
    const r = lilyPads.pads[pad]?.r ?? 2;
    if (net.role === 'host') net.send({ t: 'fx', k: 'bw', x: r2(x), z: r2(z), r: r2(r), s: r2(secs) });
    bubbles.boil(x, z, r, secs);
    heartbeat(secs);
  };
  bass.onWarnCancel = () => {
    if (net.role === 'client') return;
    if (net.role === 'host') net.send({ t: 'fx', k: 'bc' });
    bubbles.stop(); stopHeartbeat();
  };
  bass.onBreach = (x, z) => {
    iceSheet.crack(x, z); // Frozen Pond: the ice cracks open under the strike
    if (net.role === 'host') net.send({ t: 'fx', k: 'ic', x: r2(x), z: r2(z) });
    bubbles.stop();
    stopHeartbeat();
    if (twists.k.frozen) iceCrack(); else fishSplash();
    splash.emit(x, z, 5);
    pond.addRipple(x, z, 0.45);
    camShake = 0.45;
    rivalsShout('bass');
  };
  bass.onClose = (pad, x, z) => {
    if (net.role === 'client') { if (pad >= 0) lilyPads.hide(pad); return; } // the host decides who's eaten
    const bot = bass.prey?.bot;
    if (bot) {
      const onIt = pad >= 0 && bot.padIndex === pad && !bot.isAirborne && !bot.inWater;
      const inMouth = (bot.inWater || bot.onIce) && Math.hypot(bot.pos.x - x, bot.pos.z - z) < 3;
      if (pad >= 0) lilyPads.hide(pad);
      if (!onIt && !inMouth) return;
      if (!bot.coughed) rivals.coughUp(bot);
      bot.eaten = true; bot.eatenBy = bass; bot.inWater = false; bot.onIce = bot.onShore = false; bot.respawnT = Infinity; bot.vel.set(0, 0, 0); bot.root.visible = false;
      return;
    }
    // Jaw shut on the dumpling: the pad's gone; the frog goes with it if it was still aboard.
    const onIt = pad >= 0 && (frogState.padIndex === pad || frogState.isPulling && frogState.launchPad === pad) && !frogState.isAirborne && !frogState.inWater;
    const inMouth = (frogState.inWater || frogState.onIce) && Math.hypot(frogState.pos.x - x, frogState.pos.z - z) < 3;
    if (pad >= 0) lilyPads.hide(pad);
    if (!onIt && !inMouth) return; // escaped at the last second
    coughUpBugs(0.25); // eaten: ceil(25%) bursts out, like a stomp
    abortSlingshotPull();
    playerDied('bass');
    frogState.eaten = true; frogState.onIce = frogState.onShore = false;
    frogState.eatenBy = bass;
    frogState.respawnT = Infinity; // set once the bass is back under
    frogState.vel.set(0, 0, 0);
    frogRoot.visible = false;
  };
  bass.onDone = (pad) => {
    // Bass is back under: regrow the pad, then drop the frog back in once it's there.
    if (pad >= 0) lilyPads.release(pad, 0.6);
    if (net.role === 'client') return;
    // Only the frogs this bass swallowed (with Double Bass the other one may still hold its catch).
    const mine = st => !st.eatenBy || st.eatenBy === bass;
    if (frogState.eaten && mine(frogState)) { frogState.respawnT = 1.4; frogState.eatenBy = null; }
    for (const b of rivals?.bots ?? []) if (b.eaten && !b.carried && b.respawnT === Infinity && mine(b)) { b.respawnT = 1.4; b.eatenBy = null; }
  };
  basses.push(bass);
  return bass;
}
Promise.all([loader.loadAsync('./bass.glb'), loadLava('./lava-bass.glb')]).then(([gltf, lavaGltf]) => {
  bassModels = { gltf, lavaGltf };
  bass = makeBass(gltf, lavaGltf);
  window.__bass = bass; window.__basses = basses; window.__pads = lilyPads; // debug handles
  syncHunters();
  warmShaders();
}).catch(err => console.error('Failed to load bass.glb', err));
// Hawk: one per twists.k.hawkCount (Hawk Season = 2), each with its own prey in h.prey.
let hawk = null;
const hawks = [];
let hawkModels = null;
// --- Twists (Modifiers.js): push the active set's knobs into the systems that read them ---
const cloneModel = g => g && { ...g, scene: cloneSkinned(g.scene) };
let tutorialOn = false; // the tutorial's calm pond: no predators, no whirlpool, no sparklebug (Tutorial.js)
/** Turn one bass/hawk on or off (off = hidden, idle, no prey). */
function setHunter(h, on) {
  if (h.on === on) return;
  h.on = on; h.prey = null;
  h.root.visible = on;
  if (h.path) { h._go('soar'); h.shadow.visible = false; h.path.hide(); } // hawk: drop any dive telegraph
  else h._go('lurk');
}
/** Match the number of bass and hawks (and the snake) to twists.k; extra hunters are built once, on demand. */
function syncHunters() {
  const k = twists.k;
  const hawkN = tutorialOn ? 0 : potato.active ? potato.flock : k.hawkCount; // Hawk-Potato: the hawks are the flock
  const bassN = tutorialOn ? 0 : k.bassCount;
  if (bassModels) while (basses.length < k.bassCount) makeBass(cloneModel(bassModels.gltf), cloneModel(bassModels.lavaGltf));
  if (hawkModels) while (hawks.length < hawkN) makeHawk(cloneModel(hawkModels.gltf), cloneModel(hawkModels.lavaGltf));
  basses.forEach((b, i) => setHunter(b, i < bassN));
  hawks.forEach((h, i) => { const was = h.on; setHunter(h, i < hawkN); if (potato.active && h.on && !was) h.cool = 1.5 + i * 1.1; }); // new birds dive a beat apart
  if (snake) { snake.on = k.predators && !tutorialOn; if (!snake.on) snake.root.visible = false; }
}
// Blood Moon fury: predators wait less and telegraph a little faster (still fair: every warning stays).
const FURY_BASE = {
  bassIdle: BASS_TUNE.idleLimit, hawkCool: HAWK_TUNE.cooldown.slice(), hawkFirst: HAWK_TUNE.firstDelay, hawkWarn: HAWK_TUNE.warn,
  snakeLimit: SNAKE_TUNE.shoreLimit, snakeCool: SNAKE_TUNE.cooldown,
};
function applyFury(f) {
  BASS_TUNE.idleLimit = FURY_BASE.bassIdle / f;
  HAWK_TUNE.cooldown[0] = FURY_BASE.hawkCool[0] / f; HAWK_TUNE.cooldown[1] = FURY_BASE.hawkCool[1] / f;
  HAWK_TUNE.firstDelay = FURY_BASE.hawkFirst / f;
  HAWK_TUNE.warn = FURY_BASE.hawkWarn * (f > 1 ? 0.85 : 1);
  SNAKE_TUNE.shoreLimit = FURY_BASE.snakeLimit / f; SNAKE_TUNE.cooldown = FURY_BASE.snakeCool / f;
}
const sky = new Sky({ scene, camera, knobs: () => twists.k, reapplyTheme: () => applyTheme(theme, themeTargets) });
window.__sky = sky;
// Thunderstorm: rain everywhere; static warns, then lightning strikes a pad, usually the leader's (host decides).
const storm = new Storm(scene, { pads: () => lilyPads.pads, surfaceY: (i) => lilyPads.surfaceY(i), waterLevel: pond.waterLevel, pickTarget: pickLightningPad });
window.__storm = storm;
const iceSheet = new IceSheet(scene, pond); // Frozen Pond
iceSheet.onShatter = () => { iceCrack(); camShake = Math.max(camShake, 0.3); }; // a whirlpool broke through
window.__iceSheet = iceSheet;
const padSnow = new PadSnow(scene); // Frozen Pond: drifts on the lily pads
const mist = new Mist(scene, pond.waterLevel); // Fog skies: the thick bank around the player
const windStreaks = new WindStreaks(scene, pond.waterLevel); // Wind skies: air lines showing direction and strength
storm.setPixelRatio(renderer.getPixelRatio() * window.innerHeight / 800);
window.addEventListener('resize', () => storm.setPixelRatio(renderer.getPixelRatio() * window.innerHeight / 800));
/** The leader's pad, if the leader is standing on one with bugs to lose (else -1: try again soon). */
const LEADER_PULL = 3; // with four frogs standing, the leader takes half the strikes
function pickLightningPad() {
  if (twists.k.electric) { // Electric Storm: any pad that's still there, never the golden pad or a nest
    const open = [];
    lilyPads.pads.forEach((p, i) => { if (!p.charred && !p.nest && i !== lilyPads.crownPad && !(p.underTimer > 0) && !p.swallowed && p.shrink >= 0.9) open.push(i); });
    return open.length ? open[Math.floor(Math.random() * open.length)] : -1;
  }
  // Thunderstorm: any frog standing on a pad can be hit; the leader's pad is LEADER_PULL times likelier.
  const standing = [];
  let lead = 0;
  for (const f of combatFrogs) {
    const st = f.state;
    lead = Math.max(lead, f.fc?.bugsEaten ?? 0);
    if (st.padIndex >= 0 && !st.isAirborne && !st.inWater && !st.eaten && !st.carried && !st.out) standing.push(f);
  }
  const weight = f => lead > 0 && (f.fc?.bugsEaten ?? 0) === lead ? LEADER_PULL : 1;
  let r = Math.random() * standing.reduce((t, f) => t + weight(f), 0);
  for (const f of standing) if ((r -= weight(f)) < 0) return f.state.padIndex;
  return -1;
}
storm.onWarn = (pad) => {
  zapCrackle(STORM.warn);
  rivals.dangerPad = pad;
  if (net.role === 'host') net.send({ t: 'fx', k: 'lw', pad });
};
storm.onStrike = (pad) => {
  rivals.dangerPad = -1;
  if (net.role === 'host') net.send({ t: 'fx', k: 'ls', pad });
  strikeFx(pad);
  if (twists.k.electric) { electricStrike(pad); return; }
  combat?.zap(combatFrogs, pad);
};
/** Electric Storm: the pad burns for the rest of the round, and every frog on it or in the air close by is killed. */
function electricStrike(pad) {
  const p = lilyPads.pads[pad];
  if (!p) return;
  const victims = [];
  for (const f of combatFrogs) {
    const st = f.state;
    if (st.eaten || st.inWater || st.out || st.carried) continue;
    const near = Math.hypot(st.pos.x - p.x, st.pos.z - p.z) < Math.max(4.5, p.r + 1.5);
    if ((st.padIndex === pad && !st.isAirborne) || (st.isAirborne && near)) victims.push(f);
  }
  p.charred = true;
  lilyPads.burnPad(pad);
  for (const f of victims) electrocute(f);
}
function electrocute(f) {
  const st = f.state;
  if (f.isPlayer) {
    if (st.capturePad >= 0) { st.capturePad = -1; frogController?.releaseTongue(); }
    abortSlingshotPull();
    playerDied('burn');
  } else rivals.onBark?.(st, 'drown');
  st.inWater = true; st.isAirborne = false; st.windupT = 0; st.waterT = 0; st.coughed = false; st.padIndex = -1;
  frogBurn.start(st);
  st.vel.set(st.vel.x * 0.2, 0, st.vel.z * 0.2);
}
/** What everyone sees and hears when lightning hits `pad` (host and friends). */
function strikeFx(pad) {
  thunderClap();
  const p = lilyPads.pads[pad];
  if (!p) return;
  splash.emit(p.x, p.z, 1.4);
  pond.addRipple(p.x, p.z, 0.2, p.r);
  const d = Math.hypot(p.x - frogState.pos.x, p.z - frogState.pos.z);
  camShake = Math.max(camShake, d < 30 ? 0.5 : 0.15);
}
const flashEl = document.createElement('div');
flashEl.style.cssText = 'position:fixed;inset:0;background:#eef4ff;opacity:0;pointer-events:none;z-index:5';
document.body.appendChild(flashEl);
let flashShown = 0;
const STORM_BASE = { every: STORM.every.slice(), first: STORM.first.slice() };
// Whirlpool Storm and Snake Party retune the predators' tables; everything else resets to the base values.
const TUNE_BASE = {
  whirl: { waitMin: WHIRLPOOL_TUNE.waitMin, waitMax: WHIRLPOOL_TUNE.waitMax, firstWait: WHIRLPOOL_TUNE.firstWait },
  snake: { approach: SNAKE_TUNE.approach, approachFrom: SNAKE_TUNE.approachFrom, pause: SNAKE_TUNE.pause },
};
function applyTwistTunes(k) {
  const w = TUNE_BASE.whirl;
  WHIRLPOOL_TUNE.waitMin = k.whirlStorm ? 12 : w.waitMin; WHIRLPOOL_TUNE.waitMax = k.whirlStorm ? 20 : w.waitMax;
  WHIRLPOOL_TUNE.firstWait = k.whirlStorm ? 8 : w.firstWait;
  const sn = TUNE_BASE.snake;
  SNAKE_TUNE.approach = k.snakeSwift ? 0.5 : sn.approach; SNAKE_TUNE.approachFrom = k.snakeSwift ? 8 : sn.approachFrom;
  SNAKE_TUNE.pause = k.snakeSwift ? 0.35 : sn.pause;
  SNAKE_TUNE.shoreLimit = k.snakeSwift ? 0.3 : FURY_BASE.snakeLimit / k.fury;
  SNAKE_TUNE.cooldown = k.snakeSwift ? 1.5 : FURY_BASE.snakeCool / k.fury;
}
let heatT = 0, heatNow = 1, rainT = 8;
const skitThreats = [];
function applyTwists() {
  const k = twists.k;
  if (eruption.lava !== k.lava) { // the Eruption twist; turned off mid-eruption, the pond goes back to water
    eruption.lava = k.lava;
    if (!k.lava && (eruption.p > 0 || eruption.done)) resetEruption(eruption.round);
  }
  sky.set(k.sky);
  storm.set(k.storm);
  STORM.every = k.electric ? [6, 10] : STORM_BASE.every; STORM.first = k.electric ? [5, 8] : STORM_BASE.first;
  iceSheet.set(k.frozen);
  storm.setSnow(k.frozen);
  pond.frozen = splash.muted = padRipples.muted = k.frozen;
  padSnow.set(k.frozen);
  lilyPads.stiff = k.frozen;
  whirlpool.frozen = k.frozen;
  windStreaks.setIce(k.frozen);
  mist.set(k.fogView > 0);
  payback.active = k.payback; if (!k.payback) payback.reset();
  if (k.hunger > 0 && matchMode === 'classic' && !hunger.active && combatFrogs.length) hunger.start(combatFrogs);
  else if (!(k.hunger > 0) && hunger.active) hunger.stop();
  if (!k.storm) rivals && (rivals.dangerPad = -1);
  applyFury(k.fury);
  FrogController.bugValue = k.bugValue;
  FrogController.headScale = k.bigHead;
  heatNow = 1; lilyPads.setSizeMul(k.padSize);
  lilyPads.weightMul = k.weight;
  lilyPads.current = k.current;
  applyTwistTunes(k);
  bugs?.setMul(k.bugMul);
  if (bugs) { bugs.setRain(k.bugRain); bugs.skittish = k.skittish; rainT = 8; }
  syncHunters();
  renderTwistPickers();
  window.__twistSet = twists.ids.join(',') || 'none';
}
twists.onChange = applyTwists;

// Snake: lurks in the bank grass, eats a frog that stands on the shore too long.
let snake = null;
const snakeFrogs = []; // [{ st, safe }] player + rivals, refilled in place each frame
Promise.all([loader.loadAsync('./snake.glb'), loadLava('./lava-snake.glb')]).then(([gltf, lavaGltf]) => {
  snake = new Snake(gltf, pond, reeds, lavaGltf);
  snake.on = twists.k.predators;
  scene.add(snake.root);
  snake.onEat = (st) => {
    if (net.role === 'client') return; // the host decides who's eaten
    st.onShore = false;
    if (st !== frogState) {
      if (!st.coughed) rivals.coughUp(st);
      st.eaten = true; st.respawnT = Infinity; st.vel.set(0, 0, 0); st.root.visible = false;
      return;
    }
    coughUpBugs(0.25);
    abortSlingshotPull();
    if (!roundFrozen) achEv(t => t.died('snake'));
    frogState.eaten = true;
    frogState.respawnT = Infinity;
    frogState.vel.set(0, 0, 0);
    frogRoot.visible = false;
  };
  snake.onWarn = () => rivalsShout('snake');
  snake.onDone = () => {
    if (net.role === 'client') return;
    if (frogState.eaten && frogState.respawnT === Infinity && !frogState.carried) frogState.respawnT = 1.0;
    for (const b of rivals?.bots ?? []) if (b.eaten && !b.carried && b.respawnT === Infinity) b.respawnT = 1.0;
  };
  window.__snake = snake;
  warmShaders();
}).catch(err => console.error('Failed to load snake.glb', err));
function makeHawk(gltf, lavaGltf) {
  const hawk = new Hawk(gltf, pond, lavaGltf);
  hawk.prey = null; hawk.on = true;
  hawk.viewer = camera;
  hawk.onScreech = () => { hawkScreech(); rivalsShout('hawk'); };
  hawk.light = keyLight;
  scene.add(hawk.root, hawk.shadow, hawk.path.mesh, hawk.skyShadow, ...hawk.ghosts);
  hawk.onStrike = (x, z) => {
    splash.emit(x, z, 2.5);
    pond.addRipple(x, z, 0.2);
    camShake = 0.25;
  };
  hawk.onGrab = () => {
    if (net.role === 'client') return; // the host decides who's carried off
    const bot = hawk.prey?.bot;
    potato.onHit(bot ?? frogState); // Hawk-Potato: if that was the marked frog, the mark jumps
    if (bot) {
      if (!bot.coughed) rivals.coughUp(bot);
      bot.eaten = bot.carried = true; bot.carrier = hawk; bot.respawnT = Infinity; bot.vel.set(0, 0, 0); bot.isAirborne = false;
      return;
    }
    // Snatched: ceil(25%) of the bugs burst out; the frog rides in the talons until the hawk is off-screen.
    const held = frogController?.bugsEaten ?? 0; // for the Takeout trophy: what the hawk got away with
    coughUpBugs(0.25);
    abortSlingshotPull();
    playerDied('hawk', held);
    frogState.eaten = true;
    frogState.carried = true;
    frogState.carrier = hawk;
    frogState.camHold = true; // camera freezes in place and watches the hawk leave, until respawn
    frogState.respawnT = Infinity;
    frogState.vel.set(0, 0, 0);
  };
  hawk.onDone = (caught) => {
    if (net.role === 'client') return;
    for (const b of rivals?.bots ?? []) if (b.carried && (b.carrier ?? hawk) === hawk) { b.carried = false; b.carrier = null; b.root.visible = false; b.respawnT = 0.8; }
    if (caught && frogState.carried && (frogState.carrier ?? hawk) === hawk) { frogState.carried = false; frogState.carrier = null; frogRoot.visible = false; frogState.respawnT = 0.8; }
  };
  hawks.push(hawk);
  addEdgeTarget({ hawk: true, pos: hawk.root.position, color: '#e8e2d0', label: '🦅', active: () => hawk.on && hawk.root.visible });
  return hawk;
}
Promise.all([loader.loadAsync('./hawk.glb'), loadLava('./lava-hawk.glb')]).then(([gltf, lavaGltf]) => {
  hawkModels = { gltf, lavaGltf };
  hawk = makeHawk(gltf, lavaGltf);
  window.__hawk = hawk; window.__hawks = hawks;
  syncHunters();
  warmShaders();
}).catch(err => console.error('Failed to load hawk.glb', err));
loader.load(
  './frog.glb',
  (gltf) => {
    frogRoot = gltf.scene;
    rivals = new Rivals(frogRoot, {
      scene, pond, lilyPads,
      physics: { FLING, get GRAVITY() { return gravity(); }, airMul: () => twists.k.airtime, CAPTURE, LAND_MARGIN, SHORE_BAND, SHORE_BOUNCE, MAX_PULL, dragDistanceFactor,
        flingScale: (b) => parseFloat(document.getElementById('flingPower').value) / 2.2 * (b?.flingMul ?? 1), // Toad Plague: toads fling farther
        loftScale: () => parseFloat(document.getElementById('arcLoft').value) / 0.7,
        wind: sky.windV }, // Wind sky: drift in flight (m/s); bots lead into it
      // A whirlpool breaking the Frozen Pond: bots get off that patch of ice.
      getIceBreak: () => whirlpool.ice && whirlpool.isActive && whirlpool.phase !== 'settling'
        ? { x: whirlpool.x, z: whirlpool.z, r: whirlpool.radius * 1.15 } : null,
      getBugs: () => bugs,
      getSparkle: () => sparkle,
      coughBubble: () => coughBubble,
      hawkTalons: (out, b) => (b?.carrier ?? hawk)?.talons(out),
      onLand: (lp, amp) => { padRipples.land(lp.x, lp.z, lp.r, amp / 0.15); pond.addRipple(lp.x, lp.z, amp * 0.5); },
      onLandShore: (b) => landOnShore(b, b.fc.mass),
      padBounce: (b, vy) => padBounce(b, vy),
      speedSkip: (b) => speedSkip(b),
      burn: frogBurn, burnFloat: (b, dt) => burnFloat(b, dt),
      onSplash: (x, z, s) => { if (frogBurn.lava) return; if (s > 0) { splash.emit(x, z, s); reeds.splash(x, z, s); } pond.addRipple(x, z, 0.05 + 0.04 * Math.min(s, 3)); },
    });
    menu?.setFrog(frogRoot); // copied before it's posed, like the rivals
    loader.loadAsync('./frog-hat-kit.glb')
      .then(({ scene: kit }) => { hatKit = kit; menu?.setHatKit(kit); rivals.equipHats(kit); playerOutfit?.setKit(kit); for (const b of rivals.bots) b.outfit?.setKit(kit); })
      .catch(err => console.error('Failed to equip rival hats', err));
    rivals.spawnAll(frogState);
    initCombat();
    initScoreBoard();
    initEdgeArrows();
    initBarks();
    window.__rivals = rivals;
    if (new URLSearchParams(location.search).has('skipTitle')) applyRoster();
    scene.add(frogRoot);
    pond.addSubmersible(frogRoot);
    frogController = new FrogController(frogRoot);
    frogBurn.attach(frogState, frogRoot);
    ToadPlague.paint(frogState, frogRoot);
    playerOutfit = new FrogOutfit(frogRoot, frogController.bones.Head, pond);
    playerOutfit.onChange = warmShaders;
    for (const b of rivals.bots) { frogBurn.attach(b, b.root); ToadPlague.paint(b, b.root); }
    rivalSkinsReady = rivals.applySkins().then(warmShaders);
    frogController.setMass(parseFloat(document.getElementById('frogMass').value));
    document.getElementById('status').textContent = 'Drag frog BACK — tongue sticks like a slingshot! Release to fling!';
    window.__frogReady = true;
    warmShaders();
  },
  undefined,
  (err) => {
    console.error('Failed to load frog.glb:', err);
    document.getElementById('status').textContent = 'Error loading frog.glb (check console)';
  }
);

// --- Interactive Tongue-Slingshot Drag Controls ---
const raycaster = new THREE.Raycaster();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
let isDragging = false;
const dragAnchorWorld = new THREE.Vector3();
// Cursor travel past MAX_PULL is absorbed into this slack offset, so the moment the
// cursor heads back toward the anchor, power starts dropping (no dead zone to retrace).
const pullSlack = new THREE.Vector3();

// While aiming with pull-back on, the drag is read through a frozen copy of the camera
// taken at grab time, so the camera easing out doesn't shift the aim under a still mouse.
const aimCamera = new THREE.PerspectiveCamera();
let useAimCamera = false;

function screenToGround(clientX, clientY, out) {
  const ndc = new THREE.Vector2(
    (clientX / window.innerWidth) * 2 - 1,
    -(clientY / window.innerHeight) * 2 + 1
  );
  raycaster.setFromCamera(ndc, useAimCamera ? aimCamera : camera);
  return raycaster.ray.intersectPlane(groundPlane, out);
}

function beginSlingshotPull(anchorXZ) {
  demoPull.active = false;
  // Remember the pad we're on now: pulling back drags the frog off it, so padIndex is -1 at release.
  frogState.launchPad = frogState.padIndex;
  frogState.isPulling = true;
  frogState.isAirborne = false;
  frogState.vel.set(0, 0, 0);
  frogState.slingshotSnapTimer = 0;

  const pad = lilyPads.padAt(anchorXZ.x, anchorXZ.z);
  const surfaceY = pad >= 0 ? lilyPads.surfaceAt(pad, anchorXZ.x, anchorXZ.z)
    : frogState.onShore ? pond.groundAt(anchorXZ.x, anchorXZ.z) ?? pond.waterLevel
    : pond.waterLevel + pond.swellAt(anchorXZ.x, anchorXZ.z);
  groundPlane.constant = -(surfaceY - pond.waterLevel); // drag on the plane the frog stands on
  dragAnchorWorld.set(anchorXZ.x, surfaceY + 0.035, anchorXZ.z);
  pullSlack.set(0, 0, 0);
  frogState.tongueAnchor.copy(dragAnchorWorld);

  anchorRing.position.set(anchorXZ.x, surfaceY + 0.01, anchorXZ.z);
  anchorRing.visible = true;
}

function updateSlingshotPull(targetBodyXZ) {
  // Vector from anchor -> pulled frog body
  const offset = new THREE.Vector3(
    targetBodyXZ.x - dragAnchorWorld.x,
    0,
    targetBodyXZ.z - dragAnchorWorld.z
  );
  const dist = offset.length();
  if (dist > MAX_PULL) {
    offset.multiplyScalar(MAX_PULL / dist);
  }
  const clampedDist = offset.length();

  // Actually PULL THE FROG'S BODY BACKWARD while its tongue stays stuck at dragAnchorWorld!
  // On the shore the bank slopes, so stand on the ground under the pulled body, not the anchor's.
  const bx = dragAnchorWorld.x + offset.x, bz = dragAnchorWorld.z + offset.z;
  const footY = frogState.onShore ? Math.max(dragAnchorWorld.y - 0.035, pond.groundAt(bx, bz) ?? -Infinity)
    : dragAnchorWorld.y - 0.035;
  frogState.pos.set(
    bx,
    footY + 0.04 + (clampedDist / MAX_PULL) * 0.14, // subtle tension lift off the ground as you pull taut!
    bz
  );

  // Face the frog straight toward its anchored tongue!
  if (clampedDist > 0.04) {
    const towardAnchor = offset.clone().negate();
    frogState.yaw = Math.atan2(towardAnchor.x, towardAnchor.z);
    // Tilt nose slightly down/taut toward the sticky anchor
    frogState.pitch = THREE.MathUtils.lerp(0, 0.14, clampedDist / MAX_PULL);
  }

  // Elastic tension squash/stretch on the frog body!
  const tension01 = clampedDist / MAX_PULL;
  frogState.squashY = THREE.MathUtils.lerp(1.0, 0.84, tension01);
  frogState.stretchZ = THREE.MathUtils.lerp(1.0, 1.18, tension01);

  // Pin tongue tip rigidly to dragAnchorWorld!
  if (clampedDist > 0.08) {
    frogController?.pinTongueTo(dragAnchorWorld);
  }
  frogController?.setPullStrength(tension01);

  // Power arrows point from the anchor along the launch direction.
  const pullVec = new THREE.Vector3(dragAnchorWorld.x - frogState.pos.x, 0, dragAnchorWorld.z - frogState.pos.z);
  if (pullVec.length() > 0.12) {
    const baseY = frogState.launchPad >= 0 ? lilyPads.surfaceY(frogState.launchPad) : dragAnchorWorld.y - 0.035;
    updatePowerArrows(dragAnchorWorld, pullVec.clone().normalize(), Math.min(1, pullVec.length() / MAX_PULL), baseY);
    updateFireArrows(dragAnchorWorld, pullVec.clone().normalize(), Math.min(1, pullVec.length() / MAX_PULL), baseY);
  } else {
    powerArrows.visible = false;
    updateFireArrows(null, null, null, 0);
  }
}

/** Eaten mid-pull: drop the slingshot without launching (the frog is gone). */
function abortSlingshotPull() {
  if (!frogState.isPulling && !isDragging) return;
  isDragging = false;
  useAimCamera = false;
  controls.enabled = true;
  demoPull.active = false;
  frogState.isPulling = false;
  frogState.pullT = 0;
  powerArrows.visible = false;
  updateFireArrows(null, null, null, 0);
  frogController?.setPullStrength?.(0);
  frogController?.releaseTongue();
  anchorRing.visible = false;
}

function releaseSlingshotPull() {
  frogState.isPulling = false;
  groundPlane.constant = 0;
  powerArrows.visible = false;
  updateFireArrows(null, null, null, 0);

  const pullVec = new THREE.Vector3(
    dragAnchorWorld.x - frogState.pos.x,
    0,
    dragAnchorWorld.z - frogState.pos.z
  );

  const pullDistance = pullVec.length();
  if (pullDistance > 0.18) {
    const power = Math.min(pullDistance / MAX_PULL, 1);
    const fromPad = lilyPads.pads[frogState.padIndex];
    if (fromPad?.sinking && fromPad.sink / lilyPads.opts.sinkDepth > 0.6 && !frogState.isAirborne) voices.quip('q-closecall');
    else if (power > 0.9 && Math.random() < 0.35) voices.quip('q-fling');
    launchFrog(computeLaunchVelocity(pullVec, power));
    launchSwish(power);
    // Keep the tongue pinned while it reels the frog back toward the anchor; it lets go once the
    // frog flies over the anchor (see the snap check in the loop). The timer is only a safety cap.
    frogState.slingshotDir.copy(pullVec).normalize();
    frogState.slingshotSnapTimer = 0.8;
  } else {
    frogController?.releaseTongue();
    anchorRing.visible = false;
    frogState.pos.y = dragAnchorWorld.y - 0.035;
    frogState.squashY = 1.0;
    frogState.stretchZ = 1.0;
  }
}

let dragPointerId = -1; // the pointer (mouse or finger) holding the fling, so a second finger can't hijack it

// On-screen buttons for touch screens (shown via CSS on coarse pointers).
for (const [id, fn] of [['touchTongue', () => dartAtFly()], ['touchPuff', () => puffPlayer()]]) {
  document.getElementById(id).addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); fn(); });
}

// Fling grab radius (m) around the frog: about a large lily pad's radius.
const GRAB_RADIUS = 2.8;

canvas.addEventListener('pointerdown', (e) => {
  if (intro) return; // countdown: hands off
  if (net.role === 'client' && (!netMatchStarted || ownHeld)) return; // the host has your frog (eaten, respawning)
  if (e.button === 2) { puffPlayer(); return; }
  if (isDragging || e.button !== 0 || !frogRoot || !frogController || frogState.inWater || frogBusy()) return;
  const hit = screenToGround(e.clientX, e.clientY, new THREE.Vector3());
  if (!hit) return;

  // Grab target: a fixed circle around the frog, on pads and on the shore alike.
  if (Math.hypot(hit.x - frogState.pos.x, hit.z - frogState.pos.z) < GRAB_RADIUS) {
    isDragging = true;
    dragPointerId = e.pointerId;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* pointer already gone: window listeners still end the drag */ }
    controls.enabled = false;
    // OrbitControls already fired 'start' for this pointerdown; disabling it means
    // its 'end' never fires, so clear the orbit flag here or follow-cam stays paused.
    userOrbiting = false;
    useAimCamera = camAimPullbackEl.checked;
    if (useAimCamera) {
      camera.updateMatrixWorld();
      aimCamera.copy(camera);
      aimCamera.updateMatrixWorld();
    }
    beginSlingshotPull(frogState.pos);
    // Drag is relative to where you grabbed, so grabbing the pad rim doesn't yank the frog there.
    if (screenToGround(e.clientX, e.clientY, hit)) pullSlack.set(hit.x - dragAnchorWorld.x, 0, hit.z - dragAnchorWorld.z);
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (!isDragging || e.pointerId !== dragPointerId) return;
  const hit = screenToGround(e.clientX, e.clientY, new THREE.Vector3());
  if (!hit) return;
  hit.sub(pullSlack);
  const dx = hit.x - dragAnchorWorld.x, dz = hit.z - dragAnchorWorld.z;
  const d = Math.hypot(dx, dz);
  if (d > MAX_PULL) {
    const over = (d - MAX_PULL) / d;
    pullSlack.x += dx * over;
    pullSlack.z += dz * over;
    hit.x -= dx * over;
    hit.z -= dz * over;
  }
  updateSlingshotPull(hit);
});

function endDrag(e) {
  if (!isDragging || e.pointerId !== dragPointerId) return;
  isDragging = false;
  useAimCamera = false;
  controls.enabled = true;
  releaseSlingshotPull();
}
window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);

// Distance traveled per unit of initial horizontal speed under exponential air drag.
function dragDistanceFactor(seconds) {
  return FLING.drag === 0 ? seconds : -Math.expm1(-FLING.drag * seconds) / FLING.drag;
}

function computeLaunchVelocity(pullVec, power) {
  const slider = parseFloat(document.getElementById('flingPower').value) / 2.2;
  // Each burning arrow showing adds +15% launch power.
  const fireMul = 1 + 0.15 * Math.ceil(firePower(power) * 2);
  // Gravity twists stretch or squash the airtime but keep the hop's distance (speed ÷ the same factor).
  const air = twists.k.airtime;
  const averageSpeed = (FLING.minSpeed + power * (FLING.maxSpeed - FLING.minSpeed)) * fireMul * slider * (frogState.flingMul ?? 1) / air; // Toad Plague: toads fling farther
  const dir = pullVec.clone().normalize();
  const loft = parseFloat(document.getElementById('arcLoft').value) / 0.7;
  const airtime = (FLING.airtimeMin + power * (FLING.airtimeMax - FLING.airtimeMin)) * loft * air;
  // Cover the original distance over this hop's airtime, with more speed at release.
  const hSpeed = averageSpeed * airtime / dragDistanceFactor(airtime);
  return new THREE.Vector3(dir.x * hSpeed, gravity() * airtime / 2, dir.z * hSpeed);
}

// Bouncy Pads twist: a hard landing springs the frog straight back up off the same pad, a little
// lower each time, until the bounce is too small (then it sticks as usual). Shared with the bots.
const BOUNCE_MIN = 3.2; // m/s of fall below which a pad stops bouncing the frog
function padBounce(st, fallVy) {
  const up = -fallVy * twists.k.bounce;
  st.rebounding = up > BOUNCE_MIN;
  if (!st.rebounding) return false;
  st.vel.set(0, up, 0);
  st.isAirborne = true;
  st.squashY = 0.6; // deep squash, then the spring flings it up
  return true;
}

function launchFrog(vel) {
  frogState.rebounding = false;
  frogState.launchHSpeed = Math.hypot(vel.x, vel.z);
  frogState.vel.copy(vel);
  frogState.isAirborne = true;
  frogState.squashY = 1.18;
  frogState.stretchZ = 1.12;
  frogState.squashVel = 0;
  const horizSpeed = Math.hypot(vel.x, vel.z);
  if (horizSpeed > 0.2) {
    frogState.yaw = Math.atan2(vel.x, vel.z);
  }
}

/** Smoothly pulls the frog back with its tongue pinned, then releases to fling! */
function startDemoSlingshot() {
  if (!frogController || frogState.isPulling || frogState.inWater || frogBusy()) return;
  // Aim toward center of arena (with slight randomness) so pull-back stays cleanly on screen
  const aimAngle = Math.atan2(-frogState.pos.x, -frogState.pos.z) + (Math.random() - 0.5) * 0.9;
  demoPull.anchor.copy(frogState.pos);
  // Pull OPPOSITE the aim direction!
  demoPull.pullDir.set(-Math.sin(aimAngle), 0, -Math.cos(aimAngle));
  demoPull.t = 0;
  beginSlingshotPull(demoPull.anchor);
  demoPull.active = true;
}

/** Instantly hold the frog pulled back in the slingshot pose (great for inspecting tension!). */
function holdSlingshotPull(dist = 1.65) {
  if (!frogController) return;
  demoPull.active = false;
  const anchor = new THREE.Vector3(0.4, 0, 0.5);
  beginSlingshotPull(anchor);
  updateSlingshotPull(new THREE.Vector3(anchor.x - 0.65 * dist, 0, anchor.z - 0.76 * dist));
}

// --- Bugs fly between lily pads and can be caught in flight or at rest. ---
let bugs = null;
const eatenKinds = []; // kinds swallowed since the last drowning, coughed up on drown
const powerUps = new PowerUps();
window.__powerUps = powerUps;
const bugModelCache = {}; // kits are shared by several types: load each file once
Promise.all(Object.entries(BUG_TYPES).map(([key, def]) =>
  (bugModelCache[def.model] ??= loader.loadAsync(def.model)).then(gltf => ({ key, def, gltf }))
)).then(kinds => {
  bugs = new Bugs(kinds, lilyPads);
  window.__bugs = bugs;
  bugs.setMul(twists.k.bugMul);
  scene.add(bugs.group);
  initSparkle(kinds.find(k => k.key === 'sparklebug'));
  const templates = new Map();
  for (const b of bugs.bugs) if (!templates.has(b.kind)) templates.set(b.kind, { mesh: b.mesh, clip: b.clip });
  coughBubble = new CoughBubble(pond.waterLevel, templates);
  window.__coughBubble = coughBubble;
  sky.refreshGlow(); // bind the bug glow maps before the shaders warm up
  coughBubble.prewarm(); // pooled bubbles + bug clones, so a cough never clones mid-match
  coughBubble.onRelease = (pos, n, owner) => { bugs?.release(pos, n, true, owner); pileUpFx(pos, n); }; // death pile-up: popped bugs hover, catchable
  scene.add(coughBubble.group);
  window.__bugs = bugs;
  warmShaders();
});

// SPARKLEBUG — lava-phase event (SparkleEvent.js): announced, zips pad to pad, eaten only by
// landing on its pad while it's perched. +5 bugs; the player also gets magnet, skip and long tongue.
let sparkle = null, sparkleArrow = null;
function initSparkle(kind) {
  if (!kind) return;
  const src = kind.gltf.scene.getObjectByName(kind.def.node);
  const clip = THREE.AnimationClip.findByName(kind.gltf.animations, kind.def.clip);
  sparkle = new SparkleEvent(lilyPads, { mesh: src, clip });
  scene.add(sparkle.group);
  sparkle.onCatch = sparkleCaught;
  sparkleArrow = addEdgeTarget({ pos: sparkle.pos, color: '#ffffff', label: '✨', big: true, active: () => sparkle.alive });
  window.__sparkle = sparkle;
}
function sparkleCaught(f) {
  const bot = f.self;
  const fc = bot ? bot.fc : frogController;
  if (!fc) return;
  for (let k = 0; k < SPARKLE.reward; k++) fc.eatBug(fc.bugMass * (bot ? (bot.remote ? 1 : bot.def.bugMassMul) : powerUps.mods.massMul));
  if (bot) { bot.gulpPulse = 1; rivals?.onBark?.(bot, 'haul'); }
  sparkleCatchFx(bot ? scoreFrogs.find(f => f.self === bot)?.name ?? bot.def.name : null);
  // Online: friends see who got it (frog index in host order: 0 = host, then each rival).
  if (net.role === 'host') net.send({ t: 'fx', k: 'spk', f: bot ? rivals.bots.indexOf(bot) + 1 : 0 });
}
/** Splash and call for a sparklebug catch; `who` = the catcher's name, or null when it's you. */
function sparkleCatchFx(who) {
  splash.emit(sparkle.pos.x, sparkle.pos.z, 2.5);
  if (who) {
    announce(`${who.toUpperCase()} GOT IT!`, `+${SPARKLE.reward} bugs`, { rainbow: true });
    voices.call('call-sparkleeaten', { stale: 1.5 });
  } else {
    for (const p of SPARKLE.powerUps) powerUps.grant(p, { frogController, frogState });
    achEv(t => t.sparkle());
    gulpPulse = 1;
    updateBugCounter();
    announce('SPARKLEBUG!', `+${SPARKLE.reward} bugs · magnet · skip · long tongue`, { rainbow: true });
    voices.call('q-sparkle', { cut: true });
  }
}

// PILE-UP — a death's coughed-up bugs hover at the death spot for a few seconds: burst fx,
// a callout, and an edge arrow pointing at the live pile while it's off-screen.
const pileCalloutEl = document.getElementById('pileCallout');
const pileArrowEl = document.getElementById('pileArrow');
const _pileV = new THREE.Vector3();
let pileCalloutT = 0;
function pileUpFx(pos, n) {
  if (!n) return;
  const big = n >= 4;
  splash.emit(pos.x, pos.z, big ? 4 : 2.2);
  pond.addRipple(pos.x, pos.z, big ? 0.4 : 0.22);
  if (!pileCalloutEl) return;
  pileCalloutEl.firstChild.textContent = big ? 'BIG PILE-UP!' : 'PILE-UP!';
  pileCalloutEl.lastChild.textContent = `${n} bug${n === 1 ? '' : 's'} loose!`;
  pileCalloutEl.style.fontSize = big ? '44px' : '';
  pileCalloutEl.classList.add('show');
  clearTimeout(pileCalloutT);
  pileCalloutT = setTimeout(() => pileCalloutEl.classList.remove('show'), 1600);
}
function updatePileArrow() {
  if (!pileArrowEl) return;
  let best = null, bestD = Infinity;
  for (const p of pileUps) if (p.t > 0 && p.n > 0) {
    const d = Math.hypot(p.x - frogState.pos.x, p.z - frogState.pos.z);
    if (d < bestD) { bestD = d; best = p; }
  }
  if (!best || frogState.eaten) { pileArrowEl.style.display = 'none'; return; }
  _pileV.set(best.x, best.y, best.z).project(camera);
  const behind = _pileV.z > 1;
  let x = _pileV.x, y = _pileV.y;
  if (behind) { x = -x; y = -y; }
  if (!behind && Math.abs(x) < 0.9 && Math.abs(y) < 0.85) { pileArrowEl.style.display = 'none'; return; }
  const k = 0.88 / Math.max(Math.abs(x), Math.abs(y), 1e-3);
  x *= k; y *= k;
  const w = window.innerWidth, h = window.innerHeight;
  pileArrowEl.style.display = 'block';
  pileArrowEl.style.transform = `translate(${(x + 1) * 0.5 * w}px, ${(1 - y) * 0.5 * h}px)`;
  pileArrowEl.firstChild.style.transform = `rotate(${Math.atan2(-y, x)}rad)`;
  pileArrowEl.lastChild.textContent = `${best.n}🪰`;
}

function tongueBusy() {
  return frogController.tongueAnim.active || frogController.tonguePin.active || frogController.tonguePin.retracting;
}

// Power-up Frenzy twist: a plain bug grants one of the bug power-ups at random.
const FRENZY_POOL = Object.values(BUG_TYPES).map(d => d.powerUp).filter(Boolean);
const frenzyPowerUp = () => FRENZY_POOL[Math.floor(Math.random() * FRENZY_POOL.length)];

// Space snatch: extra bugs in tongue range ride along on the current dart and are eaten when it hits.
const snatchQueue = [], _inReach = [];
function swallow(bug) {
  frogController.eatBug((bug.def.mass ?? frogController.bugMass) * powerUps.mods.massMul);
  const pu = bug.def.powerUp ?? (twists.k.frenzy ? frenzyPowerUp() : null); // Power-up Frenzy: plain bugs grant one too
  if (pu) powerUps.grant(pu, { frogController, frogState, bug });
  if (net.role === 'client') claimBug(bug);
  else bugs.eat(bug, frogState.pos);
  eatenKinds.push(bug.kind);
  if (frogController.bugsEaten > 0 && frogController.bugsEaten % 5 === 0 && Math.random() < 0.5) voices.quip('q-haul');
}
function drainSnatch(eat) {
  for (const b of snatchQueue) { if (eat && b.alive) swallow(b); else b.targeted = false; }
  snatchQueue.length = 0;
}

// The bug riding the tongue in is a skinned clone. Reuse finished ones (FrogController drops
// them from the scene once swallowed) so a catch never builds a new skeleton mid-match.
const carryPool = new Map(); // kind -> clones
function takeCarryClone(bug) {
  let list = carryPool.get(bug.kind);
  if (!list) carryPool.set(bug.kind, list = []);
  let c = list.find(m => !m.parent);
  if (!c) { c = cloneSkinned(bug.mesh); list.push(c); }
  c.visible = true;
  return c;
}

function eatBugTarget(bug, dartOpts) {
  if (!frogController || !bug || (!dartOpts && tongueBusy())) return false;
  bug.targeted = true;
  if (!frogState.isAirborne) {
    frogState.yaw = Math.atan2(bug.mesh.position.x - frogState.pos.x, bug.mesh.position.z - frogState.pos.z);
  }
  frogController.dartTongue(bug.mesh.position, () => {
    // Juice: the caught bug rides the tongue back into the mouth.
    const carried = takeCarryClone(bug);
    bug.mesh.getWorldPosition(carried.position);
    bug.mesh.getWorldQuaternion(carried.quaternion);
    bug.mesh.getWorldScale(carried.scale);
    scene.add(carried);
    frogController.carryOnTongue(carried);
    const n = 1 + snatchQueue.filter((b) => b.alive).length;
    swallow(bug);
    drainSnatch(true);
    gulpPulse = 1;
    updateBugCounter();
    eatJuice(n);
  }, () => { bug.targeted = false; drainSnatch(false); }, dartOpts); // interrupted dart: let the bugs fly on

  return true;
}

// Eat juice: a "+N" pops up over the frog's head with a gulp + blip that climbs on quick streaks.
let eatStreak = 0, lastEatAt = -1e9;
const _popV = new THREE.Vector3();
function eatJuice(n) {
  const now = performance.now();
  eatStreak = now - lastEatAt < 1600 ? eatStreak + 1 : 0;
  lastEatAt = now;
  eatGulp(eatStreak);
  _popV.copy(frogState.pos); _popV.y += 0.9 * shownSize;
  _popV.project(camera);
  if (_popV.z > 1) return;
  const el = document.createElement('div');
  el.className = 'eat-pop' + (n > 1 || eatStreak >= 2 ? ' big' : '');
  el.textContent = `+${n}`;
  el.style.left = `${(_popV.x + 1) * 0.5 * window.innerWidth + (Math.random() - 0.5) * 24}px`;
  el.style.top = `${(1 - _popV.y) * 0.5 * window.innerHeight}px`;
  document.body.appendChild(el);
  el.addEventListener('animationend', () => el.remove());
}

// Visible growth: displayed size eases toward the mass-derived size, with a quick gulp swell.
let shownSize = 1, gulpPulse = 0;
const bugCountEl = document.getElementById('bugCount');
// Lily Rally HUD: lap and hoop counters over a small course map.
const rallyHudEl = document.createElement('div');
rallyHudEl.id = 'rallyHud'; rallyHudEl.hidden = true;
rallyHudEl.innerHTML = '<div class="rl-line"></div><canvas width="168" height="168"></canvas>';
document.body.appendChild(rallyHudEl);
const rallyLineEl = rallyHudEl.querySelector('.rl-line'), rallyMapEl = rallyHudEl.querySelector('canvas'), rallyMapCtx = rallyMapEl.getContext('2d');
let rallyMapT = 0, rallyLineShown = '';
const bugMouthEl = document.getElementById('bugMouth');
let shownMouth = -1;
/** Per frame: how many of the haul are still undigested (in the mouth, can be knocked loose). */
function updateMouthCounter() {
  const n = frogController?.mouth.length ?? 0;
  if (!bugMouthEl || n === shownMouth) return;
  shownMouth = n;
  bugMouthEl.hidden = n === 0;
  bugMouthEl.textContent = `👅 ${n}`;
}
function updateBugCounter() {
  if (!bugCountEl || !frogController) return;
  bugCountEl.textContent = frogController.bugsEaten;
  bugCountEl.parentElement.classList.remove('bump');
  void bugCountEl.parentElement.offsetWidth; // restart the bump animation
  bugCountEl.parentElement.classList.add('bump');
}

/** Tongue radius for Space; mid-flight the tongue may stretch to 2x this before letting go. */
const tongueRadius = () => bugs.opts.reach * powerUps.mods.reachMul * (twists.k.bigHead > 1 ? 1.25 : 1); // Big Heads: a longer tongue too

/** Manual Space lash: reaches further than the auto-dart, lands ~3x faster and may stretch
 *  further in flight, so it can catch bugs you're zinging past. */
const MANUAL_TONGUE = { reachMul: 1.7, lead: 0.12, lashSpeed: 3, leashMul: 1.6 };
const _lashTo = new THREE.Vector3();

/** Spacebar: snatch every bug within the (manual) tongue radius in one fast lash. Fires even
 *  while an earlier tongue is still reeling in or snapping back from a fling. */
function dartAtFly() {
  tutorial.tried();
  if (!bugs || !frogController || frogState.isPulling || frogState.inWater || frogState.eaten || frogBusy()) return;
  const snapping = frogState.slingshotSnapTimer > 0; // just launched: the tongue is still taut on the fling anchor
  if (frogController.tonguePin.active && !snapping) return; // holding a pad / mid-pull
  // In flight, reach from anywhere along the next stretch of the path (where the frog will be
  // when the tip lands), so a fast zing past a bug doesn't overshoot it.
  _lashTo.copy(frogState.pos);
  if (frogState.isAirborne) _lashTo.addScaledVector(frogState.vel, MANUAL_TONGUE.lead);
  const list = bugs.allInReach(frogState.pos, tongueRadius() * MANUAL_TONGUE.reachMul, _inReach, _lashTo);
  if (!list.length) return;
  if (snapping) { frogState.slingshotSnapTimer = 0; frogController.releaseTongue(); anchorRing.visible = false; }
  const a = frogController.tongueAnim;
  let i = 0;
  if (a.active && !a.hitFired) a.lashSpeed = Math.max(a.lashSpeed, MANUAL_TONGUE.lashSpeed); // hurry the dart already flying
  else { eatBugTarget(list[0], MANUAL_TONGUE); i = 1; }
  for (; i < list.length; i++) { list[i].targeted = true; snatchQueue.push(list[i]); }
  tutorial.lashed();
}

window.__demoSlingshot = startDemoSlingshot;
window.__holdSlingshotPull = holdSlingshotPull;
window.__releaseSlingshot = releaseSlingshotPull;
window.__dartTongue = dartAtFly;
window.__setFrogMass = (m) => frogController?.setMass(m);
const massSlider = document.getElementById('frogMass');
massSlider.addEventListener('input', (e) => frogController?.setMass(parseFloat(e.target.value)));
window.__setTimeScale = (s) => { frogState.timeScale = s; };
window.__setArmFlail = (v) => {
  frogState.flailOverride = THREE.MathUtils.clamp(Number(v) || 0, 0, 1);
  document.getElementById('btnFlail')?.classList.toggle('active', frogState.flailOverride > 0);
};

// Debug: force a whirlpool (ends any active one first). "Near me" sits 6 m off the frog so it
// gets dragged in rather than swallowed on the spot.
function debugWhirlpool(near) {
  whirlpool.reset(lilyPads); whirlpoolLetGo();
  if (!near) return whirlpool.startInPond();
  const a = Math.random() * Math.PI * 2;
  whirlpool.start(frogState.pos.x + Math.cos(a) * 6, frogState.pos.z + Math.sin(a) * 6);
}
document.getElementById('btnWhirlNear').addEventListener('click', () => debugWhirlpool(true));
document.getElementById('btnWhirlRandom').addEventListener('click', () => debugWhirlpool(false));

// UI bindings
document.getElementById('btnFling').addEventListener('click', startDemoSlingshot);
document.getElementById('btnTongue').addEventListener('click', dartAtFly);
document.getElementById('btnBlink').addEventListener('click', () => frogController?.blink());
document.getElementById('btnFlail')?.addEventListener('click', () => {
  window.__setArmFlail(frogState.flailOverride > 0 ? 0 : 1);
});
document.getElementById('btnSlowMo').addEventListener('click', (e) => {
  frogState.timeScale = frogState.timeScale < 0.5 ? 1.0 : 0.25;
  e.target.classList.toggle('active', frogState.timeScale < 0.5);
});
document.getElementById('btnReset').addEventListener('click', () => {
  demoPull.active = false;
  isDragging = false;
  frogState.isPulling = false;
  frogState.pos.set(0, 0, 0);
  frogState.prevPos.set(0, 0, 0);
  frogState.vel.set(0, 0, 0);
  frogState.isAirborne = false;
  frogState.inWater = false;
  window.__setArmFlail(0);
  frogState.yaw = 0;
  frogState.pitch = 0;
  frogState.squashY = 1.0;
  frogState.stretchZ = 1.0;
  anchorRing.visible = false;
  powerArrows.visible = false;
  frogController?.releaseTongue();
  if (frogRoot) {
    frogRoot.position.set(0, 0, 0);
    frogRoot.rotation.set(0, 0, 0);
    frogRoot.scale.set(1, 1, 1);
    frogController?.snapLimbsToRest();
  }
});

document.getElementById('floppiness').addEventListener('input', (e) => {
  if (!frogController) return;
  const f = parseFloat(e.target.value);
  frogController.params.windDrag = THREE.MathUtils.lerp(0.5, 2.8, f);
  frogController.params.airStiffness = THREE.MathUtils.lerp(14.0, 2.2, f);
});

window.addEventListener('keydown', (e) => {
  if (gamePaused) return;
  if (e.code === 'Space') { e.preventDefault(); dartAtFly(); }
  if (e.code === 'KeyF') startDemoSlingshot();
  if ((e.code === 'ShiftLeft' || e.code === 'ShiftRight') && !e.repeat) puffPlayer();
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// --- Main Loop ---
const FRAME_MS = 1000 / 60;
const _demoTarget = new THREE.Vector3();
const camShakeSlider = document.getElementById('camShake');
const DEBUG_INTERVAL = 0.2; // s between debug-panel text refreshes
let debugTimer = 0;
let nextFrameAt = 0;
let previousFrameAt;
let elapsedTime = 0;
let gamePaused = false;

document.addEventListener('visibilitychange', () => {
  previousFrameAt = undefined;
  nextFrameAt = 0;
});

// Shop buy preview: a second camera circles the player's frog in the real pond. It draws into a corner of the game
// canvas, which is copied to the popup's canvas and then painted over by the normal frame straight after.
const shopPreview = { canvas: null, ctx: null, t0: 0, bones: {}, cam: new THREE.PerspectiveCamera(30, 4 / 3, 0.05, 400) };
const SHOP_ORBIT_SECONDS = 12, _pvBox = new THREE.Box3(), _pvC = new THREE.Vector3(), _pvSize = new THREE.Vector2(), _pvTip = new THREE.Vector3();
function renderShopPreview() {
  const { canvas: out, ctx, cam } = shopPreview;
  if (!out || !frogRoot || !out.clientWidth) return;
  const dpr = renderer.getPixelRatio(), w = out.clientWidth, h = out.clientHeight;
  if (out.width !== Math.round(w * dpr)) { out.width = Math.round(w * dpr); out.height = Math.round(h * dpr); }
  _pvBox.setFromObject(frogRoot).getCenter(_pvC);
  const r = Math.max(0.15, _pvBox.max.distanceTo(_pvBox.min) / 2);
  const dist = r / Math.sin(THREE.MathUtils.degToRad(cam.fov / 2)) * 0.9;
  const a = (performance.now() - shopPreview.t0) / 1000 / SHOP_ORBIT_SECONDS * Math.PI * 2 + frogRoot.rotation.y;
  cam.aspect = w / h; cam.updateProjectionMatrix();
  cam.position.set(_pvC.x + Math.sin(a) * dist, _pvC.y + dist * 0.35, _pvC.z + Math.cos(a) * dist);
  cam.lookAt(_pvC);
  // The idle pose lets the fingertips dip below the pad; for the close-up, lift the frog until they rest on it.
  let lift = 0;
  const pad = frogState.padIndex;
  if (pad >= 0) {
    const surf = lilyPads.surfaceAt(pad, frogRoot.position.x, frogRoot.position.z);
    for (const n of ['Hand_End_L', 'Hand_End_R', 'Foot_End_L', 'Foot_End_R']) {
      const b = shopPreview.bones[n] ??= frogRoot.getObjectByName(n);
      if (b) lift = Math.max(lift, surf + r * 0.04 - b.getWorldPosition(_pvTip).y);
    }
  }
  if (lift > 0) { frogRoot.position.y += lift; frogRoot.updateMatrixWorld(true); }
  renderer.getDrawingBufferSize(_pvSize);
  renderer.setScissorTest(true);
  renderer.setViewport(0, 0, w, h); renderer.setScissor(0, 0, w, h);
  // Bugs perch on the frog's own pad; hide them so none sits in the close-up.
  const bugsShown = bugs?.group.visible;
  if (bugs) bugs.group.visible = false;
  renderer.render(scene, cam);
  if (bugs) bugs.group.visible = bugsShown;
  if (lift > 0) { frogRoot.position.y -= lift; frogRoot.updateMatrixWorld(true); }
  ctx.drawImage(renderer.domElement, 0, _pvSize.y - out.height, out.width, out.height, 0, 0, out.width, out.height);
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, _pvSize.x / dpr, _pvSize.y / dpr);
}
function animate(now) {
  requestAnimationFrame(animate);
  // Keep a fractional deadline so 120/144 Hz displays average 60 updates/s.
  // A small tolerance absorbs the rounding of browser frame timestamps.
  // A quarter-frame tolerance absorbs vsync jitter, so a 60 Hz display never skips a frame;
  // faster displays still skip the in-between ticks.
  if (gamePaused) { previousFrameAt = undefined; nextFrameAt = 0; return; }
  if (document.hidden || now + FRAME_MS * 0.25 < nextFrameAt) return;
  if (!nextFrameAt || now - nextFrameAt >= FRAME_MS) nextFrameAt = now;
  nextFrameAt += FRAME_MS;
  const seconds = previousFrameAt === undefined ? 0 : (now - previousFrameAt) / 1000;
  previousFrameAt = now;
  elapsedTime += seconds;
  const rawDt = Math.min(seconds, 0.05);
  const timeScale = roundFrozen ? 0 : frogState.timeScale * powerUps.mods.timeScale; // buzzer freezes play
  const dt = rawDt * timeScale;
  if (net.role === 'client') applyPuppet(rawDt);
  pond.update(elapsedTime);

  if (bugs) {
    powerUps.update(rawDt);
    // Flames animate every frame, not just when the drag handler runs (pointer still → frozen fire).
    for (const f of fireArrows) if (f.visible) f.children[0].material.uniforms.uTime.value = (performance.now() / 1000) % 300;
    if (frogController) frogController.maxAirTongueLen = tongueRadius() * 2;
    const magnetR = powerUps.mods.magnetRadius;
    if (net.role === 'client') sparkle?.puppet(dt, performance.now() / 1000, snapNext?.sk);
    else sparkle?.update(dt, scoreFrogs, performance.now() / 1000);
    if (sparkleArrow?.tri && sparkle.alive) sparkleArrow.tri.style.background = sparkle.cssColor();
    if (intro) blockIntroPads();
    if (net.role === 'client') puppetBugs(dt);
    else {
      if (twists.k.skittish) { // Skittish Bugs watch every frog that's out of the water
        skitThreats.length = 0;
        for (const f of combatFrogs) { const st = f.state; if (st && !st.eaten && !st.inWater && !st.carried && st.pos) skitThreats.push(st.pos); }
        bugs.threats = skitThreats;
      }
      if (twists.k.bugRain && bugs.rainOn && !intro && !roundOver && net.role !== 'client' && (rainT -= dt) <= 0) {
        rainT = 16 + Math.random() * 6; bugs.rain(Math.min(7, bugs.reserveCount()), frogState.padIndex);
      }
    }
    if (net.role !== 'client') bugs.update(dt, frogState.padIndex, magnetR > 0 && !frogState.inWater && !frogState.eaten ? { pos: frogState.pos, radius: magnetR } : null);
    // Auto-eat only once settled (on a pad or the shore); in the air it's Space's job.
    if (frogController && !intro && !frogState.isAirborne && !frogState.isPulling && !frogState.inWater && !frogState.eaten && !frogState.carried && !frogBusy()) {
      eatBugTarget(bugs.nearest(frogState.pos, tongueRadius()));
    }
  }

  if (frogRoot && frogController) {
    frogState.prevPos.copy(frogState.pos);

    // 1. Automated Demo Slingshot Pull-Back Sequence (if triggered via button / F)
    if (demoPull.active) {
      demoPull.t += dt;
      const f = Math.min(1.0, demoPull.t / demoPull.duration);
      const easeOut = 1.0 - Math.pow(1.0 - f, 2.2);
      const targetXZ = _demoTarget.copy(demoPull.anchor).addScaledVector(demoPull.pullDir, demoPull.maxDist * easeOut);
      updateSlingshotPull(targetXZ);
      if (demoPull.t >= demoPull.duration + 0.14) {
        demoPull.active = false;
        releaseSlingshotPull();
      }
    }

    // 2. Slingshot snap timer (tongue stays taut briefly on launch, then whips back in!)
    if (frogState.slingshotSnapTimer > 0) {
      frogState.slingshotSnapTimer -= dt;
      frogController.pinTongueTo(frogState.tongueAnchor);
      const a = frogState.tongueAnchor, d = frogState.slingshotDir;
      const passed = (frogState.pos.x - a.x) * d.x + (frogState.pos.z - a.z) * d.z >= 0;
      if (passed || !frogState.isAirborne) frogState.slingshotSnapTimer = 0;
      if (frogState.slingshotSnapTimer <= 0) {
        frogController.releaseTongue();
        anchorRing.visible = false;
      }
    }

    // 2b. Stomps: a frog dropping onto another frog (before anyone lands this frame).
    if (combat && net.role !== 'client') combat.check(combatFrogs);

    // 3. Airborne Flight & Bouncy Ground Landing Physics
    if (frogState.isAirborne) {
      frogState.vel.y -= gravity() * dt;
      frogState.pos.y += frogState.vel.y * dt;
      const travel = dragDistanceFactor(dt);
      frogState.pos.x += frogState.vel.x * travel + sky.windV.x * dt; // Wind sky: crosswind drift
      frogState.pos.z += frogState.vel.z * travel + sky.windV.z * dt;
      const drag = Math.exp(-FLING.drag * dt);
      frogState.vel.x *= drag;
      frogState.vel.z *= drag;

      const r = Math.hypot(frogState.pos.x, frogState.pos.z);
      const limit = pond.radiusToward(frogState.pos.x, frogState.pos.z) + SHORE_BAND;
      if (r > limit) {
        const nx = frogState.pos.x / r;
        const nz = frogState.pos.z / r;
        frogState.pos.x = nx * limit;
        frogState.pos.z = nz * limit;
        const dot = frogState.vel.x * nx + frogState.vel.z * nz;
        if (dot > 0) {
          frogState.vel.x -= (1 + SHORE_BOUNCE) * dot * nx;
          frogState.vel.z -= (1 + SHORE_BOUNCE) * dot * nz;
        }
      }

      const hSpeed = Math.hypot(frogState.vel.x, frogState.vel.z);
      const targetPitch = -Math.atan2(frogState.vel.y, Math.max(hSpeed, 2.5)) * 0.72;
      frogState.pitch = THREE.MathUtils.lerp(frogState.pitch, targetPitch, 1 - Math.exp(-10 * dt));

      updatePadCapture(dt);

      let landPad = lilyPads.padAt(frogState.pos.x, frogState.pos.z, LAND_MARGIN);
      if (frogState.capturePad >= 0) landPad = frogState.capturePad; // tongue holds: lands on its pad, never drowns
      if (frogState.puffedOff) landPad = -1; // bounced off a puffed frog: into the water
      const shoreY = landPad < 0 && !frogState.puffedOff ? pond.groundAt(frogState.pos.x, frogState.pos.z) : null;
      const groundY = shoreY ?? lilyPads.surfaceY(landPad);
      if (frogState.pos.y <= groundY) {
        frogState.pos.y = groundY;
        if (frogState.capturePad >= 0) {
          frogState.capturePad = -1;
          frogController.releaseTongue();
        }
        if (shoreY !== null) {
          landOnShore(frogState, frogController.mass);
        } else if (landPad < 0 && (padHop() || speedSkip())) {
          // Skipped off the water like a stone instead of going under: Pad Hopper always does,
          // otherwise only while still moving fast enough (each skip bleeds speed until it sinks).
        } else if (landPad < 0 && iceFor(frogState)) {
          // Ice (Frozen Pond, or a puffed Puff Party frog): stand on the water's surface, sliding a little.
          const vx = frogState.vel.x, vz = frogState.vel.z;
          frogState.pos.y = pond.waterLevel;
          landOnShore(frogState, frogController.mass);
          startSlide(frogState, vx, vz);
          pond.addRipple(frogState.pos.x, frogState.pos.z, 0.05);
        } else if (landPad < 0) {
          // Missed every pad: splash scales with momentum (mass · entry speed).
          enterWater(frogController.mass * frogState.vel.length() / 9);
        } else {
        // Sticky landing: the frog always grabs the pad it hits, no bounce-off.
        // Impact speed only drives the squash and the pad's dip.
        // Arcade landing: the tongue reeled the frog in mid-air, so it always sits dead center.
        const lp = lilyPads.pads[landPad];
        // Keep the frog on the pad it landed on (inside the rim), then slide to center.
        {
          const ox = frogState.pos.x - lp.x, oz = frogState.pos.z - lp.z;
          const od = Math.hypot(ox, oz), maxD = lp.r * 0.8;
          if (od > maxD) { frogState.pos.x = lp.x + ox / od * maxD; frogState.pos.z = lp.z + oz / od * maxD; }
        }
        frogState.landPad = landPad;
        Combat.landed(frogState);
        frogState.centerSlide = true;
        landingSplat();
        if (!(frogState.sinkSafeT > 0)) lilyPads.impact(landPad, frogController.mass, frogState.vel.y);
        lilyPads.push(landPad, frogController.mass, frogState.vel.x, frogState.vel.z);
        {
          // Landing ripple: a ring around the pad, stronger for harder/heavier landings.
          const amp = Math.min(0.35, 0.05 + frogController.mass * frogState.vel.length() * 0.004);
          padRipples.land(lp.x, lp.z, lp.r, amp / 0.15);
          pond.addRipple(lp.x, lp.z, amp * 0.5); // soft surface wobble underneath
          camShake = Math.max(camShake, parseFloat(camShakeSlider.value) * (0.08 + Math.min(1, Math.abs(frogState.vel.y) / 12) * 0.22)); // landing thump, × camera-tab slider
        }
        const impact = Math.min(Math.abs(frogState.vel.y) / 10, 1);
        const fallVy = frogState.vel.y, rebound = frogState.rebounding;
        frogState.vel.set(0, 0, 0);
        frogState.isAirborne = false;
        frogState.squashY = THREE.MathUtils.lerp(0.82, 0.66, impact);
        // Shared pad: hit everyone already here (a Bouncy Pads rebound lands on the same pad: no second stomp).
        if (net.role !== 'client' && !rebound) combat?.landOn(combatFrogs[0], combatFrogs);
        padBounce(frogState, fallVy);
        }
      }
    } else if (!frogState.isPulling) {
      frogState.pitch = THREE.MathUtils.lerp(frogState.pitch, 0, 1 - Math.exp(-14 * dt));
    }

    // 3a. In the water: drag kills horizontal speed, frog sinks at a mass-scaled
    // terminal speed, tips nose-down, then respawns by dropping onto the spawn pad.
    if (frogState.inWater) {
      frogState.waterT += dt;
      const drag = Math.exp(-3.0 * dt);
      frogState.vel.x *= drag;
      frogState.vel.z *= drag;
      const terminal = -(0.45 + 0.3 * frogController.size);
      frogState.vel.y += (terminal - frogState.vel.y) * (1 - Math.exp(-4.0 * dt));
      frogState.pos.addScaledVector(frogState.vel, dt);
      {
        // Rest on the local bed (shallow water) instead of sinking through it out of sight.
        const u = Math.hypot(frogState.pos.x, frogState.pos.z) / pond.radiusToward(frogState.pos.x, frogState.pos.z);
        const bedY = pond.floorAt(Math.min(1, u)) + 0.08 * frogController.size;
        frogState.pos.y = Math.max(frogState.pos.y, bedY, pond.waterLevel - 2.5);
        if (frogState.pos.y <= bedY + 1e-3) frogState.vel.y = Math.max(0, frogState.vel.y);
      }
      if (frogState.burning) burnFloat(frogState, dt);
      else {
        frogState.pitch = THREE.MathUtils.lerp(frogState.pitch, 0.55, 1 - Math.exp(-1.5 * dt));
        frogState.roll = Math.sin(frogState.waterT * 2.1) * 0.12;
      }
      if (!frogState.coughed && frogState.waterT > COUGH_TIME && !frogState.eaten) coughUpBugs();
      if (frogState.waterT > WATER_RESPAWN_TIME && !frogState.eaten) respawnFrog();
    }


    // 3b. Pads: load detection → float/sink physics → frog rides its pad's surface.
    rivals?.update(dt, frogState, scoreFrogs);
    playerBody.x = frogState.pos.x; playerBody.z = frogState.pos.z;
    playerBody.mass = frogState.sinkSafeT > 0 ? 0 : frogController.mass * (frogState.puffT > 0 ? PUFF_LOAD : 1) * (frogState.massMul ?? 1); // Lily Rally: the leader weighs more // puffed = buoyant; weightless just after respawn
    playerBody.grounded = !frogState.isAirborne && !frogState.inWater;
    loadBodies[0] = playerBody;
    if (rivals) rivals.fillBodies(loadBodies, 1);
    const hits = lilyPads.updateLoads(loadBodies);
    frogState.padIndex = hits[0];
    rivals?.setPads(hits, 1);
    // King of the Pad: crown, points and the golden pad's sinking (set before the pads step).
    if (king.active && net.role !== 'client' && !roundFrozen) king.update(dt, combatFrogs);
    if (potato.active && net.role !== 'client' && !roundFrozen) potato.update(dt); // lives, the flock, sudden death
    if (rally.active && !roundFrozen && !intro) { if (net.role !== 'client') rally.update(dt); else rally.rankLocal(); } // Lily Rally: hoop passes, the leader, catch-up and weight
    if (hunger.active && net.role !== 'client' && !roundFrozen && !intro) hunger.update(dt); // Hungry twist
    if (potato.active && net.role !== 'client' && rivals) { // bots get off the pad a bird is lining up on (a storm's warning wins if one is up)
      const h = hawks.find(h => h.on && (h.state === 'mark' || h.state === 'swoop') && h.target);
      if (h) rivals.dangerPad = h.target.pad; else if (!storm.on) rivals.dangerPad = -1;
    }
    const onPad = frogState.padIndex;
    const rideFrom = onPad >= 0 ? { x: lilyPads.pads[onPad].x, z: lilyPads.pads[onPad].z } : null;
    lilyPads.tethered.length = 0;
    if (frogState.isPulling && frogState.launchPad >= 0 && !frogState.inWater) lilyPads.tethered.push(frogState.launchPad);
    const sunkPads = lilyPads.step(dt);
    for (const i of lilyPads.crumbled) lavaFx.crumble(lilyPads.pads[i]);
    whirlpool.update(dt, lilyPads, !roundFrozen && !tutorialOn && (eruption.done || (theme.lavaMix < 0.05 && !(eruption.p > 0))), pond.waterLevel);
    if (net.role !== 'client') {
      whirlSwallowSwimmers();
      if (!whirlpool.pulling && whirlpool.phase !== 'holding') whirlpoolLetGo();
    }
    if (rideFrom && !frogState.isAirborne && !frogState.inWater) {
      // Ride the drifting pad.
      frogState.pos.x += lilyPads.pads[onPad].x - rideFrom.x;
      frogState.pos.z += lilyPads.pads[onPad].z - rideFrom.z;
    }
    rivals?.afterStep(dt, rawDt, sunkPads);
    frogState.shownSize = shownSize;
    combat?.separate(combatFrogs);
    combat?.update(dt, combatFrogs, camera.quaternion);
    if (plague.active && net.role !== 'client' && !roundFrozen) plague.update(dt, combatFrogs); // turn the stunned once the stun ends
    if (stash.active && net.role !== 'client' && !roundFrozen) stash.update(dt, combatFrogs); // unloading at the nests and raids
    if (rivals) rivals.roundLeft = roundLeft; // Stash Smash bots bank everything near the buzzer
    reedFrogs[0] = frogState;
    if (rivals) for (let i = 0; i < rivals.bots.length; i++) reedFrogs[i + 1] = rivals.bots[i];
    { const n = rivals ? rivals.bots.length + 1 : 1;
      if (snake) { reedFrogs[n] = snake.pushers[0]; reedFrogs[n + 1] = snake.pushers[1]; }
      reedFrogs.length = snake ? n + 2 : n; }
    reeds.update(dt, reedFrogs, lilyPads.bumps, sky.windV, sky.windLead);
    for (const b of lilyPads.bumps || []) if (b.speed > 0.3) pond.addRipple(b.x, b.z, Math.min(0.2, b.speed * 0.05));
    for (const i of frogBurn.lava ? [] : sunkPads) {
      const p = lilyPads.pads[i];
      splash.emit(p.x, p.z, p.r * 0.45);
      pond.addRipple(p.x, p.z, 0.08);
    }
    if (sunkPads.includes(onPad) && net.role !== 'client') { // friends: the host says when your pad sank ('you' dunk)
      frogState.padIndex = -1;
      enterWater(0.5, false);
    }
    if (frogState.centerSlide) {
      if (frogState.isAirborne || frogState.inWater) frogState.centerSlide = false;
      else {
        const lp = lilyPads.pads[frogState.landPad];
        const k = 1 - Math.exp(-14 * dt);
        frogState.pos.x += (lp.x - frogState.pos.x) * k;
        frogState.pos.z += (lp.z - frogState.pos.z) * k;
        if (Math.hypot(lp.x - frogState.pos.x, lp.z - frogState.pos.z) < 0.01) frogState.centerSlide = false;
      }
    }
    if (frogState.onShore && (frogState.isAirborne || frogState.inWater || frogState.padIndex >= 0)) frogState.onShore = false;
    if (frogState.onIce && iceStep(frogState, dt, (x, z) => pond.radiusToward(x, z) - 0.6, sky.windV)) {
      if (frogState.isPulling) abortSlingshotPull(); // the ice went from under a drawn sling
      enterWater(frogController.mass * 0.3);
    }
    if (!frogState.isAirborne && !frogState.inWater && !frogState.isPulling) {
      frogState.pos.y = frogState.onShore ? pond.groundAt(frogState.pos.x, frogState.pos.z) ?? pond.waterLevel
        : lilyPads.surfaceAt(frogState.padIndex, frogState.pos.x, frogState.pos.z);
    }

    // Bass: a frog that lingers on one pad becomes a target.
    if (frogState.padIndex >= 0 && frogState.padIndex === frogState.idlePad && !frogState.isAirborne) frogState.idleT += dt;
    else { frogState.idlePad = frogState.padIndex; frogState.idleT = 0; }
    if (frogState.idleT > 8 && frogState.idleT - dt <= 8 && !roundFrozen) voices.quip('q-idle');
    if (frogState.eaten) {
      // Game-time timer (so slow-mo slows it too).
      frogState.respawnT -= dt;
      if (frogState.respawnT <= 0) respawnFrog();
    }
    if (frogState.eaten) {
      // Inside the bass: keep the (hidden) frog parked so nothing else reacts to it.
      frogState.padIndex = -1;
      frogState.vel.set(0, 0, 0);
    }
    frogState.graceT = Math.max(0, (frogState.graceT || 0) - dt);
    frogState.sinkSafeT = Math.max(0, (frogState.sinkSafeT || 0) - dt);
    const safe = frogState.graceT > 0 || powerUps.active.has('camo');
    // Hazards hunt any frog: refresh each frog's prey view, pick a target while idle.
    frogState.pullT = frogState.isPulling ? (frogState.pullT ?? 0) + dt : 0;
    if (net.role === 'client') mirrorPrey();
    else {
      preyView(playerPrey, frogState, safe);
      for (const b of rivals?.bots ?? []) preyView(b.prey ??= { pos: b.pos, bot: b }, b, rivals.safe(b));
      for (const b of basses) if (b.on && (b.state === 'lurk' || !b.prey)) b.prey = pickBassPrey(b);
      for (const h of hawks) if (h.on && (h.state === 'soar' || !h.prey)) h.prey = pickHawkPrey(h);
      if (potato.active) { // Hawk-Potato: every bird goes after the marked frog, and nobody else
        const mk = potato.mark?.state, mp = !mk ? null : mk === frogState ? playerPrey : mk.prey;
        for (const h of hawks) if (h.on && h.state === 'soar') h.prey = mp ?? deadPrey;
      }
    }
    // Never bite a frog that's still dazed: call off a strike already lined up on it.
    for (const b of basses) {
      if (!b.on) continue;
      if (b.prey?.stunned && !b.prey.bassReady && (b.state === 'stalk' || b.state === 'warn')) { b.onWarnCancel?.(); b._go('lurk'); }
      b.setLava(theme.lavaMix > 0.5);
    }
    for (const h of hawks) if (h.on) h.setLava(theme.lavaMix > 0.5);
    if (snake && snake.on !== false) {
      snake.setLava(theme.lavaMix > 0.5);
      (snakeFrogs[0] ??= { st: frogState }).safe = safe;
      if (rivals) for (let i = 0; i < rivals.bots.length; i++) {
        const b = rivals.bots[i];
        (snakeFrogs[i + 1] ??= { st: b }).st = b; snakeFrogs[i + 1].safe = rivals.safe(b);
      }
      snakeFrogs.length = (rivals ? rivals.bots.length : 0) + 1;
      snake.update(dt, snakeFrogs);
    }
    for (const b of basses) if (b.on && b.prey) b.update(dt, b.prey, lilyPads);
    { // Lava: the first active fish churns the surface above it (stronger the shallower it swims).
      const f = basses.find(b => b.on);
      const under = f ? pond.waterLevel - f.pos.y : 99;
      pond.setFish(f?.pos.x ?? 0, f?.pos.z ?? 0, f && theme.lavaMix > 0 && under > -0.5 ? 0.75 + 0.25 * Math.max(0, 1 - under / 4) : 0, dt);
    }
    const bassBusy = basses.some(b => b.on && b.state !== 'lurk');
    for (const h of hawks) if (h.on && h.prey) h.update(dt, h.prey, lilyPads, bassBusy, timeScale);
    const carrier = frogState.carrier ?? hawk;
    if (frogState.carried && carrier) {
      carrier.talons(frogState.pos);
      frogState.pos.y -= 0.3;
      frogState.prevPos.copy(frogState.pos);
    }

    // 4. Squash & stretch recovery when not pulling
    if (!frogState.isPulling) {
      const springF = (1.0 - frogState.squashY) * 140.0;
      frogState.squashVel = (frogState.squashVel + springF * dt) * Math.exp(-11.0 * dt);
      frogState.squashY += frogState.squashVel * dt;
      frogState.stretchZ = THREE.MathUtils.lerp(frogState.stretchZ, 1.0, 1 - Math.exp(-12 * dt));
    }

    const invSq = 1.0 / Math.sqrt(Math.max(0.5, frogState.squashY * frogState.stretchZ));
    frogRoot.position.copy(frogState.pos);
    frogRoot.rotation.set(frogState.pitch, frogState.yaw, frogState.roll, 'YXZ');
    shownSize += (frogController.size - shownSize) * (1 - Math.exp(-4 * rawDt));
    gulpPulse = Math.max(0, gulpPulse - rawDt * 5);
    const grow = shownSize * (1 + 0.12 * Math.sin(gulpPulse * Math.PI)) * (frogState.burnScale ?? 1);
    // Puffer-fish puff: swell into a round ball.
    const puff = puffAmount(frogState.puffT), puffW = 1 + 0.7 * puff, puffH = 1 + 0.55 * puff;
    frogRoot.scale.set(invSq * grow * puffW, frogState.squashY * grow * puffH, frogState.stretchZ * grow * puffW);

    // Effective velocity for limbs: during pull-back, use actual drag velocity so limbs drag behind!
    const limbVel = frogState.isAirborne
      ? frogState.vel
      : _tmpVel.subVectors(frogState.pos, frogState.prevPos).divideScalar(Math.max(dt, 0.001));

    // During pull-back, blend a juicy 0.45 ragdoll drag so legs drag/brace backward!
    const ragdollOverride = frogState.isPulling ? 0.55 : frogState.inWater ? 0.6 : undefined;

    // Landing reach: descending over a pad and close to it → stretch front hands out.
    let landingReach = 0;
    if (frogState.isAirborne && frogState.vel.y < 0) {
      const pi = lilyPads.padAt(frogState.pos.x, frogState.pos.z, LAND_MARGIN);
      if (pi >= 0) {
        // Time-to-impact based so fast drops reach early enough to read.
        const h = Math.max(0, frogState.pos.y - lilyPads.surfaceY(pi));
        const tImpact = h / Math.max(-frogState.vel.y, 0.5);
        landingReach = 1 - THREE.MathUtils.smoothstep(tImpact, 0.15, 0.6);
      }
    }

    // Arm flail: fast panic when drowning or on an overloaded sinking pad; slower windmill in flight.
    let armFlail = 0;
    let armFlailSpeed = 1.0;
    if (frogState.inWater) {
      armFlail = 1.0;
      armFlailSpeed = 1.0;
    } else if (frogState.isAirborne) {
      armFlail = 1.0 * (1 - landingReach);
      armFlailSpeed = 0.9;
    } else if (frogState.padIndex >= 0) {
      const pad = lilyPads.pads[frogState.padIndex];
      if (pad && pad.sinking && pad.loadRatio > 1) {
        const sink01 = THREE.MathUtils.clamp(pad.sink / lilyPads.opts.sinkDepth, 0, 1);
        armFlail = THREE.MathUtils.lerp(0.6, 1.0, sink01);
        armFlailSpeed = 1.0;
      }
    }
    if (frogState.flailOverride > armFlail) {
      armFlail = frogState.flailOverride;
      armFlailSpeed = 1.0;
    }

    updateMouthCounter();
    frogController.update(dt, {
      velocity: limbVel,
      isAirborne: frogState.isAirborne,
      landingReach,
      armFlail,
      armFlailSpeed,
      ragdollOverride,
    });

    let mouth = null;
    if (frogState.inWater && !frogState.eaten) {
      // The resting tongue tip follows the animated jaw, even during a tongue dart.
      mouth = frogController.bones.Jaw.localToWorld(mouthPosition.copy(frogController.tongueTipRest));
    }
    bubbles.exhale(dt, mouth);

    // Camera frames midpoint between frog and tongue anchor while pulling back!
    if (frogState.respawnDrop && !frogState.isAirborne) frogState.respawnDrop = false;
    const spec = frogState.out && potato.active ? (potato.mark?.state ?? combatFrogs.find(v => !v.state.out)?.state) : null; // Hawk-Potato: out frogs watch the mark
    const lookTarget = spec && spec !== frogState
      ? new THREE.Vector3(spec.pos.x, spec.pos.y + 0.42, spec.pos.z)
      : frogState.camHold
      ? controls.target.clone()
      : frogState.respawnDrop // falling in from respawn height: aim at the pad, not the falling frog
      ? new THREE.Vector3(frogState.pos.x, lilyPads.surfaceAt(0, frogState.pos.x, frogState.pos.z) + 0.42, frogState.pos.z)
      : frogState.isPulling
      ? frogState.pos.clone().lerp(frogState.tongueAnchor, 0.35).add(new THREE.Vector3(0, 0.35, 0))
      : new THREE.Vector3(frogState.pos.x, frogState.pos.y + 0.42, frogState.pos.z);

    // Move camera along with the target so it follows the frog across the pond.
    const prevTarget = controls.target.clone();
    controls.target.lerp(lookTarget, 1 - Math.exp(-6 * rawDt));
    camera.position.add(controls.target.clone().sub(prevTarget));

    // Aim pull-back: scale by how much the shot points at the camera (frog faces its
    // launch direction) and by how far you've pulled.
    let pullbackGoal = 0;
    if (frogState.isPulling && camAimPullbackEl.checked) {
      const fx = Math.sin(frogState.yaw), fz = Math.cos(frogState.yaw);
      const cx = camera.position.x - frogState.pos.x, cz = camera.position.z - frogState.pos.z;
      const towardCam = Math.max(0, (fx * cx + fz * cz) / (Math.hypot(cx, cz) || 1));
      const pull01 = Math.min(1, Math.hypot(frogState.pos.x - frogState.tongueAnchor.x,
        frogState.pos.z - frogState.tongueAnchor.z) / MAX_PULL);
      pullbackGoal = towardCam * pull01;
    }
    const prevPullback = aimPullback;
    aimPullback += (pullbackGoal - aimPullback) * (1 - Math.exp(-3 * rawDt));
    if (Math.abs(aimPullback - prevPullback) > 1e-4) applyCameraSliders();

    // Follow-behind: softly swing the camera's yaw to sit behind the frog's facing.
    // Paused while pulling back (frog faces the anchor) and while the player orbits.
    if (camFollowEl.checked && !frogState.isPulling && !userOrbiting && !frogState.camHold && !spec) {
      _followOffset.copy(camera.position).sub(controls.target);
      const curAz = Math.atan2(_followOffset.x, _followOffset.z);
      const goalAz = frogState.yaw + Math.PI; // behind the frog; frog forward is (sin yaw, cos yaw), and it launches the way it faces
      const delta = Math.atan2(Math.sin(goalAz - curAz), Math.cos(goalAz - curAz));
      const k = parseFloat(camFollowSpeedEl.value);
      _followOffset.applyAxisAngle(_UP, delta * (1 - Math.exp(-k * rawDt)));
      camera.position.copy(controls.target).add(_followOffset);
    }

    fitShadowToView();
  }

  if (net.role === 'client') puppetPads(rawDt);
  heatT -= dt;
  if (heatT <= 0) { // Heatwave: the pads dry out and shrink to ~62% by the end of the round (checked twice a second)
    heatT = 0.5;
    const hk = twists.k.heat ? 1 - 0.38 * Math.min(1, Math.max(0, (ROUND_SECONDS - roundLeft) / ROUND_SECONDS)) : 1;
    if (Math.abs(hk - heatNow) > 0.004) { heatNow = hk; lilyPads.setSizeMul(twists.k.padSize * hk); }
  }
  tutorial.update(rawDt, elapsedTime);
  lilyPads.update(elapsedTime, camera.position);
  { const wasBoiling = eruption.boil > 0;
    eruption.update(dt, Math.max(0, ROUND_SECONDS - roundLeft - eruptDelay), camera.position, elapsedTime); // Hawk-Potato: the lava waits for the last third
    if (!wasBoiling && eruption.boil > 0 && roundNumber === 2) voices.call('q-boil'); } // only when the water really starts to boil
  driveEruptionTheme();
  // Hot Foot trophy: time alive in the round once the pond has turned to lava.
  if (theme.lavaMix >= 0.5 && !roundOver && !roundFrozen && !gamePaused && titleEl.hidden && !frogState.eaten && !frogState.inWater)
    achEv(t => t.tick(dt, true));
  sky.setLava(theme.lavaMix);
  sky.update(dt, ROUND_SECONDS - roundLeft, roundNumber, !roundFrozen && titleEl.hidden);
  king.draw(dt, elapsedTime);
  plague.draw(elapsedTime, camera);
  potato.draw(dt, elapsedTime);
  rally.draw(dt, elapsedTime, frogState);
  if (rally.active && (rallyMapT -= dt) <= 0) { rallyMapT = 0.1; rally.drawMap(rallyMapCtx, rallyMapEl.width, rallyMapEl.height, scoreFrogs.map(f => ({ state: f.self ?? frogState, color: f.color })), frogState); }
  stash.draw(dt, elapsedTime);
  iceSheet.update(dt, controls.target, sky.windV, twists.k.storm);
  iceSheet.updateWhirlpool(whirlpool);
  padSnow.update(lilyPads, twists.k.storm);
  mist.update(dt, frogState.pos, scene.fog.color, sky.windV);
  windStreaks.update(dt, controls.target, sky.windV, sky.windLead, twists.k.wind);
  payback.update(dt, elapsedTime);
  if (storm.on) {
    storm.update(dt, elapsedTime, controls.target, sky.windV, net.role !== 'client', !roundFrozen && !roundOver && titleEl.hidden && !gamePaused);
    const f = storm.flash * 0.6;
    if (Math.abs(f - flashShown) > 0.01) { flashShown = f; flashEl.style.opacity = f.toFixed(2); }
  } else if (flashShown) { flashShown = 0; flashEl.style.opacity = '0'; }
  rainLoop(storm.on && !twists.k.frozen && titleEl.hidden && !gamePaused);
  frogBurn.zone = eruption.ventOn ? eruption : null;
  if (theme.padBoil > 0 || theme.padHeat > 0) syncPadRing();
  drawPadCountdown(dt);
  splash.update(dt);
  lavaFx.update(dt, theme);
  frogBurn.update(dt, theme, elapsedTime);
  coughBubble?.update(dt, (p) => { if (frogBurn.lava) return; splash.emit(p.x, p.z, 1.2); pond.addRipple(p.x, p.z, 0.08); });
  bugs?.updatePiles(dt);
  updatePileArrow();
  updateRoundAndPowerHud(rawDt);
  updateScoreBoard(rawDt);
  updateEdgeArrows();
  updatePadBubbles();
  voices.update();
  if (rivalSpeakers.length) barks.update(rivalSpeakers, roundFrozen);
  padRipples.update(dt, lilyPads.pads);
  if (eruption.boil > 0 && !eruption.done) bubbles.simmer(dt, eruption.boil * (1 - eruption.p), camera.position, lilyPads.pads, eruptLavaAt);
  bubbles.update(dt);
  if (!updateIntro(rawDt)) controls.update();
  debugTimer -= rawDt;
  if (debugTimer <= 0) { debugTimer = DEBUG_INTERVAL; updateDebugReadout(); }
  // Camera kick: jitter for this frame only, so OrbitControls never sees the offset.
  let shook = null;
  if (camShake > 0.005) {
    shook = camera.position.clone();
    camera.position.x += (Math.random() - 0.5) * camShake;
    camera.position.y += (Math.random() - 0.5) * camShake;
    camera.position.z += (Math.random() - 0.5) * camShake;
    camShake *= Math.exp(-9 * rawDt);
  }
  // Whirlpool tug: riding the funnel, the camera leans toward the eye and sways with the spin.
  const padW = frogState.padIndex >= 0 ? lilyPads.pads[frogState.padIndex]?.wy ?? 0 : 0;
  whirlTug += (Math.min(1, -padW / 2) - whirlTug) * (1 - Math.exp(-3 * rawDt));
  if (whirlTug > 0.01) {
    shook ??= camera.position.clone();
    const dx = whirlpool.x - frogState.pos.x, dz = whirlpool.z - frogState.pos.z, d = Math.hypot(dx, dz) || 1;
    const sway = Math.sin(elapsedTime * 2.2) * 0.35 * whirlTug;
    camera.position.x += (dx / d * 1.4 - dz / d * sway) * whirlTug;
    camera.position.z += (dz / d * 1.4 + dx / d * sway) * whirlTug;
    camera.position.y -= 1.2 * whirlTug;
  }
  if (!menu?.active) { for (const h of hawks) if (h.on) h.renderShadow(renderer); }
  else if (shopPreview.canvas) menu.releaseTheme(); // the shop's close-up is of the game's pond, in its own light
  renderShopPreview();
  if (net.role === 'host') hostNetTick(rawDt);
  else if (net.role === 'client') { poseFromPuppet(); clientNetTick(rawDt); }
  if (menu?.active) { menu.update(rawDt, elapsedTime); menu.render(); }
  else renderer.render(scene, camera);
  if (shook) camera.position.copy(shook);
}

const _tmpVel = new THREE.Vector3();
const _captureTarget = new THREE.Vector3();

/** Point the reeling tongue sticks to: the pad's dead center. */
function captureTargetOn(i, out) {
  const p = lilyPads.pads[i];
  return out.set(p.x, lilyPads.surfaceY(i) + 0.24, p.z);
}

/** Airborne auto-grab (Fling-Frog style): snag a nearby pad, spring the frog onto its center. */
function updatePadCapture(dt) {
  const fs = frogState;
  if (fs.puffedOff) return;
  const pads = lilyPads.pads;
  // Lost the pad (it sank) → let go and fall.
  if (fs.capturePad >= 0 && pads[fs.capturePad].underTimer > 0) {
    fs.capturePad = -1;
    frogController.releaseTongue();
  }

  if (fs.capturePad < 0) {
    if (fs.vel.y >= CAPTURE.apexVy || Math.hypot(fs.vel.x, fs.vel.z) > CAPTURE.maxHSpeed) return;
    let best = -1, bestD = Infinity;
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (p.underTimer > 0 || p.ripT > 0 || i === fs.launchPad) continue; // a fling always leaves its pad
      const h = fs.pos.y - lilyPads.surfaceY(i);
      if (h < 0 || h > CAPTURE.maxHeight) continue;
      const d = Math.hypot(p.x - fs.pos.x, p.z - fs.pos.z);
      if (d <= p.r * CAPTURE.captureScale && d < bestD) { best = i; bestD = d; }
    }
    if (best < 0) return;
    fs.capturePad = best;
  }

  const p = pads[fs.capturePad];
  const dx = p.x - fs.pos.x, dz = p.z - fs.pos.z;
  if (Math.hypot(dx, dz) > p.r * CAPTURE.captureScale * CAPTURE.breakScale) {
    fs.capturePad = -1;
    frogController.releaseTongue();
    return;
  }
  // A lash still on its way out lands first (the grab's pin would cancel it); the pull below runs regardless.
  const lash = frogController.tongueAnim;
  if (!(lash.active && !lash.hitFired)) frogController.pinTongueTo(captureTargetOn(fs.capturePad, _captureTarget));
  // Spring toward the pad's center (horizontal); gravity + yank handle the drop.
  fs.vel.x += (CAPTURE.steer * dx - CAPTURE.damp * fs.vel.x) * dt;
  fs.vel.z += (CAPTURE.steer * dz - CAPTURE.damp * fs.vel.z) * dt;
  fs.vel.y -= CAPTURE.pull * dt;
  // Face the way the tongue is reeling (even backwards onto a pad behind), turning smoothly.
  if (Math.hypot(dx, dz) > 0.3) {
    const goal = Math.atan2(dx, dz);
    const d = Math.atan2(Math.sin(goal - fs.yaw), Math.cos(goal - fs.yaw));
    fs.yaw += d * (1 - Math.exp(-12 * dt));
  }
}

const SINK_IMMUNE_TIME = 4; // seconds after respawn the frog weighs nothing on pads (can't re-sink the respawn pad)
const RESPAWN_GRACE = 10; // seconds after respawn before the bass/hawk may target the frog
const WATER_RESPAWN_TIME = 2.5; // seconds underwater before the frog drops back onto the spawn pad
const COUGH_TIME = 0.5; // seconds underwater before the frog coughs up its bugs

/**
 * The frog burps up ceil(share) of its bugs in a bubble; they pop free as catchable bugs.
 * Drowning, and being eaten by the bass or hawk, all use 25% (same as a stomp).
 */
function coughUpBugs(share = 0.25) {
  frogState.coughed = true;
  frogState.deathX = frogState.pos.x; frogState.deathZ = frogState.pos.z; // respawn near here
  if (net.role === 'client') return; // the host coughs your bugs up (it sees you in the water)
  if (!frogController || !coughBubble) return;
  const n = takeLoss(frogState, frogController);
  if (n <= 0) return;
  coughBubble.cough(frogState.pos, eatenKinds.splice(Math.max(0, eatenKinds.length - n)), n, 'player');
  rivals?.noteCough(frogState.pos.x, frogState.pos.z);
  frogController.bugsEaten -= n;
  frogController.setMass(frogController.bugsEaten > 0 ? frogController.mass - n * frogController.bugMass : frogController.baseMass);
  updateBugCounter();
}

/** Pad Hopper: spend a stack to skim off the water surface. Returns true if the frog bounced. */
function padHop() {
  if (!powerUps.consume('padHopper')) return false;
  const p = frogState.pos;
  p.y = Math.max(p.y, pond.waterLevel + 0.05);
  frogState.vel.x *= 0.8;
  frogState.vel.z *= 0.8;
  frogState.vel.y = Math.max(7, Math.abs(frogState.vel.y) * 0.6);
  frogState.isAirborne = true;
  frogState.squashY = 0.75;
  splash.emit(p.x, p.z, 0.8);
  pond.addRipple(p.x, p.z, 0.06);
  waterSplash();
  return true;
}

// Speed skipping: a frog hitting the water fast enough skips like a stone. Each skip keeps
// only part of its horizontal speed and pops a lower hop, so a short-falling fling bridges a
// little further before it finally sinks.
const SKIP = {
  minSpeed: 7.5,   // horizontal m/s needed at touchdown to skip
  keep: 0.62,      // horizontal speed kept per skip
  lift: 0.32,      // hop vy = kept horizontal speed × lift
  maxLift: 4.5,    // cap on the hop's vy
};
function speedSkip(st = frogState) {
  const v = st.vel, p = st.pos;
  const h = Math.hypot(v.x, v.z);
  if (h < SKIP.minSpeed || frogBurn.lavaAt(p.x, p.z)) return false; // lava swallows, no skipping
  p.y = Math.max(p.y, pond.waterLevel + 0.05);
  v.x *= SKIP.keep;
  v.z *= SKIP.keep;
  v.y = Math.min(SKIP.maxLift, h * SKIP.keep * SKIP.lift);
  st.isAirborne = true;
  st.squashY = 0.8;
  const k = Math.min(1, h / FLING.maxSpeed);
  splash.emit(p.x, p.z, 0.35 + 0.4 * k);
  pond.addRipple(p.x, p.z, 0.03 + 0.04 * k);
  if (st === frogState) {
    waterSplash();
    if (!skippedThisRound && !roundFrozen) { skippedThisRound = true; voices.quip('q-skip', { force: true }); }
  }
  return true;
}

/**
 * A frog (player state or rival bot) comes down on the bank: it sticks and stands there
 * like on a pad: a landing thump, and the reeds around it get shoved aside.
 */
function landOnShore(st, mass) {
  const impact = Math.min(Math.abs(st.vel.y) / 10, 1);
  st.onShore = true;
  st.isAirborne = false;
  st.landPad = -1;
  st.centerSlide = false;
  Combat.landed(st);
  reeds?.shove(st.pos.x, st.pos.z, 0.6 + impact, Math.hypot(st.vel.x, st.vel.z));
  if (st === frogState) reedSwish();
  st.vel.set(0, 0, 0);
  st.squashY = THREE.MathUtils.lerp(0.82, 0.66, impact);
  if (st === frogState) {
    landingSplat();
    camShake = Math.max(camShake, parseFloat(camShakeSlider.value) * (0.08 + impact * 0.22));
  }
}

/** Lava: a burning frog bobs at the surface, thrashing, and slowly settles in as it chars. */
function burnFloat(st, dt) {
  st.vel.y = 0;
  const p = Math.min(1, st.burnT / 1.5);
  st.pos.y = pond.waterLevel - 0.05 - 0.25 * p * p;
  st.pitch = THREE.MathUtils.lerp(st.pitch, -0.25 + 0.3 * p, 1 - Math.exp(-6 * dt));
  st.roll = Math.sin(st.burnT * 17) * 0.18 * (1 - p * 0.6);
}

/** Frog hits open water (missed a pad, or its pad sank). */
function enterWater(strength, fx = true) {
  if (frogState.inWater) return;
  if (iceFor(frogState) && !frogBurn.lavaAt(frogState.pos.x, frogState.pos.z)) { // ice: stand on the surface instead of going in
    if (frogState.capturePad >= 0) { frogState.capturePad = -1; frogController?.releaseTongue(); }
    frogState.pos.y = pond.waterLevel; frogState.isAirborne = false; frogState.vel.set(0, 0, 0);
    frogState.padIndex = -1; frogState.landPad = -1; frogState.onShore = true; startSlide(frogState, 0, 0);
    pond.addRipple(frogState.pos.x, frogState.pos.z, 0.04);
    return;
  }
  if (frogState.capturePad >= 0) { frogState.capturePad = -1; frogController?.releaseTongue(); }
  frogState.inWater = true;
  if (!roundFrozen) playerDied(frogBurn.lavaAt(frogState.pos.x, frogState.pos.z) ? 'burn' : 'drown');
  if (frogBurn.lavaAt(frogState.pos.x, frogState.pos.z)) { frogBurn.start(frogState); frogState.isAirborne = false; frogState.waterT = 0; frogState.coughed = false; frogState.vel.set(frogState.vel.x * 0.2, 0, frogState.vel.z * 0.2); return; }
  waterSplash();
  frogState.isAirborne = false;
  frogState.waterT = 0;
  frogState.coughed = false;
  frogState.vel.x *= 0.3;
  frogState.vel.z *= 0.3;
  frogState.vel.y = Math.min(frogState.vel.y * 0.25, -0.6);
  frogState.squashY = 0.8;
  if (fx) { splash.emit(frogState.pos.x, frogState.pos.z, strength); reeds.splash(frogState.pos.x, frogState.pos.z, strength); }
  pond.addRipple(frogState.pos.x, frogState.pos.z, 0.05 + 0.04 * Math.min(strength, 3));
}

/** Placeholder until rules decide (respawn / swim / elimination): drop onto the spawn pad. */
// --- Rivals, hazard targeting, scoreboard ---
let rivals = null;
const playerBody = { x: 0, z: 0, mass: 1, grounded: false };
const loadBodies = [playerBody];
const playerPrey = { pos: frogState.pos, bot: null };
const deadPrey = { pos: new THREE.Vector3(), bot: null, available: false, grounded: false, padIndex: -1, count: 0 }; // Hawk-Potato with nobody marked: the flock idles
// Hazard priorities: holding a pull-back too long, or just stomped, makes you the target.
const PULL_HUNT = 1.0;      // s of pull-back before hazards prefer you
const BASS_AFTER_STUN = 0.5; // s after a stun before the bass commits (+0.5 s warn → bite ≥ 1 s after)
function preyView(v, f, safe) {
  const pulling = f.isPulling && (f.pullT ?? 0) > 0;
  v.inWater = (f.inWater || (f.onIce && twists.k.frozen)) && !f.eaten && !safe; // Frozen Pond: a frog on the ice is what the fish swim up to
  // Mid-pull the frog is tethered to its launch pad: hazards see it there.
  v.padIndex = f.eaten || safe ? -1 : pulling && f.padIndex < 0 ? f.launchPad : f.padIndex;
  v.pullHunt = !safe && f.isPulling && (f.pullT ?? 0) > PULL_HUNT;
  v.stunned = !safe && (f.stunT > 0 || f.postStun >= 0);
  v.bassReady = !(f.stunT > 0) && (f.postStun ?? -1) >= BASS_AFTER_STUN; // dazed and the stun is long enough over
  // The bass only stalks once idleT passes its limit: force it for these, hold it off while stunned.
  v.idleT = v.pullHunt || v.bassReady ? 1e3 : v.stunned ? 0 : f.idleT * (rally.active && rally.leader?.state === f ? RALLY.bassIdle : 1); // Lily Rally: the fish go for first place first
  v.grounded = !f.isAirborne && !f.inWater;
  v.available = !f.eaten && !f.inWater && !safe;
  v.count = scoreOf(f, f.fc ?? frogController);
}
/** Is prey p already another active hunter's in `list`? (Double Bass / Hawk Season split up.) */
const takenBy = (list, self, p) => list.some(o => o !== self && o.on && o.prey === p);
/** Bass: whoever is splashing in the water, else whoever has loitered longest (not another bass's). */
function pickBassPrey(self) {
  const score = p => takenBy(basses, self, p) ? -2 : p.inWater ? 1e6 : p.padIndex < 0 || (king.active && p.padIndex === king.pad) || (stash.active && stash.isNest(p.padIndex)) ? -1 : p.pullHunt ? 9e5 : p.stunned ? 8e5 : p.idleT;
  let best = playerPrey, bestS = score(playerPrey);
  for (const b of rivals?.bots ?? []) {
    const s = score(b.prey);
    if (s > bestS) { best = b.prey; bestS = s; }
  }
  return best;
}
/** Hawk: the leader (most bugs) among frogs it can actually grab (not another hawk's); ties keep the player. */
function pickHawkPrey(self) {
  const score = p => takenBy(hawks, self, p) ? -2 : !p.available ? -1 : p.pullHunt ? 1e6 : p.count;
  let best = playerPrey, bestS = score(playerPrey);
  for (const b of rivals?.bots ?? []) {
    const p = b.prey, s = score(p);
    if (s > bestS) { best = p; bestS = s; }
  }
  return best;
}

/** Stunned or puffed up: no flinging, no tongue. */
const frogBusy = () => frogState.stunT > 0 || (frogState.puffT > 0 && !twists.k.puffParty) || !!frogState.out; // (Hawk-Potato: out of lives = no more flings)
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
function puffPlayer() {
  if (net.role === 'client') { net.send({ t: 'puff' }); return; }
  if (!combat || !frogController) return;
  const pad = lilyPads.pads[frogState.padIndex];
  combat.puff(combatFrogs[0], !!pad && pad.sinking && !frogState.isAirborne);
  if (frogState.puffSaved && pad?.sinking) voices.quip('q-puff', { force: true });
}

// Stomp combat: one view per frog (player first), shared by Combat and the rivals' hook.
let combat = null;
const combatFrogs = [];
function initCombat() {
  combat = new Combat(scene, {
    padAt: (x, z) => lilyPads.padAt(x, z, LAND_MARGIN),
    isCrownPad: (i) => king.active && i >= 0 && i === king.pad, // King of the Pad: a stomped king is bounced off
    friendly: (a, b) => (plague.active && a.toad && b.toad) || (stash.active && a.team >= 0 && a.team === b.team), // Toad Plague: toads don't hurt each other; Stash Smash: nor do teammates
    clampToPad: (st) => {
      const p = lilyPads.pads[st.padIndex]; if (!p) return;
      const ox = st.pos.x - p.x, oz = st.pos.z - p.z, od = Math.hypot(ox, oz), m = p.r * 0.8;
      if (od > m) { st.pos.x = p.x + ox / od * m; st.pos.z = p.z + oz / od * m; }
    },
    releaseBugs: (pos, n) => { bugs?.release(pos, n); rivals.noteCough(pos.x, pos.z); },
    onPuff: (f, ok) => {
      if (!ok) return;
      const p = f.state.pos;
      pond.addRipple(p.x, p.z, 0.05);
      if (f.isPlayer) camShake = Math.max(camShake, 0.08);
    },
    onRepel: (a, b, n) => {
      if (a.state.remote) youForce(a.state, 'repel', { x: r2(a.state.pos.x), y: r2(a.state.pos.y), z: r2(a.state.pos.z),
        v: [r2(a.state.vel.x), r2(a.state.vel.y), r2(a.state.vel.z)], pad: a.state.launchPad });
      splash.emit(b.state.pos.x, b.state.pos.z, 0.8);
      if (a.isPlayer || b.isPlayer) { camShake = Math.max(camShake, 0.3); updateBugCounter(); }
      if (!b.isPlayer) barkFor(b.state, 'puff'); else voices.quip('q-puff', { force: true });
      rivals.noteHit(b.state, a.state, n, true); // bounced into the water by a puff: a small grudge
      window.__lastRepel = { stomper: a.name, puffer: b.name, coughed: n, at: performance.now() };
    },
    onZap: (f, n) => { // lightning (Thunderstorm): like being stomped, with no stomper
      const st = f.state;
      if (st.remote) youForce(st, 'stun', { x: r2(st.pos.x), y: r2(st.pos.y), z: r2(st.pos.z), pad: st.padIndex });
      if (f.isPlayer) { abortSlingshotPull(); updateBugCounter(); voices.quip('q-stunned', { force: true }); achEv(t => t.zapped()); }
      else barkFor(st, 'stunned');
    },
    onStomp: (a, b, n, dethroned) => {
      if (b.state.remote) {
        if (dethroned) youForce(b.state, 'repel', { x: r2(b.state.pos.x), y: r2(b.state.pos.y), z: r2(b.state.pos.z),
          v: [r2(b.state.vel.x), r2(b.state.vel.y), r2(b.state.vel.z)], pad: b.state.launchPad });
        else youForce(b.state, 'stun', { x: r2(b.state.pos.x), y: r2(b.state.pos.y), z: r2(b.state.pos.z), pad: b.state.padIndex });
      }
      if (dethroned) splash.emit(b.state.pos.x, b.state.pos.z, 0.8);
      else { plague.mark(b.state, a.state); potato.onStomp(a.state, b.state); rally.onStomp(a.state, b.state); } // (Lily Rally: stomping the leader pays a bounty) // a toad's stomp: the victim turns when the stun ends; the marked frog's stomp passes the mark
      splash.emit(b.state.pos.x, b.state.pos.z, 0.6);
      pond.addRipple(b.state.pos.x, b.state.pos.z, 0.08);
      if (a.isPlayer || b.isPlayer) { camShake = Math.max(camShake, 0.3); updateBugCounter(); }
      if (a.isPlayer) tutorial.stomped();
      if (a.isPlayer) playerStomped(); else if (b.isPlayer) voices.quip('q-stunned', { force: true });
      if (a.isPlayer) { achEv(t => t.stomp(performance.now() / 1000)); if (stash.active && b.state.padIndex === stash.nests[a.state.team]) achEv(t => t.stashGuard()); } else if (b.isPlayer) achEv(t => t.stomped()); // Stash Smash: a raider stomped off your own nest
      const bragged = !a.isPlayer && barkFor(a.state, 'stomp');
      if (!bragged && !b.isPlayer) barkFor(b.state, 'stunned');
      rivals.noteHit(a.state, b.state, n);
      payback.hit(a.state, b.state, a.isPlayer ? '#ff5a3c' : '#ffd34d'); // Payback twist
      window.__lastStomp = { stomper: a.name, victim: b.name, coughed: n, at: performance.now() };
    },
  });
  combatFrogs.length = 0;
  combatFrogs.push({ name: 'You', isPlayer: true, state: frogState, get fc() { return frogController; }, kinds: eatenKinds, massMul: 1 });
  for (const b of rivals.bots) combatFrogs.push(b.view = { name: b.name, isPlayer: false, state: b, fc: b.fc, kinds: b.eatenKinds, massMul: b.def.bugMassMul });
  rivals.onPuff = (bot, sinking) => combat.puff(bot.view, sinking);
  rivals.crown = king;
  rivals.plague = plague;
  rivals.potato = potato;
  rivals.rally = rally;
  rivals.stash = stash;
  rivals.onLandShared = (bot) => combat.landOn(bot.view, combatFrogs);
  rivals.canStomp = (a, b) => combat.canStomp(a, b);
  window.__combat = combat; window.__combatFrogs = combatFrogs;
}

// Per-frog bug counts (scoreboard comes later); `scoreFrogs` also feeds the bots' leader logic.
const scoreFrogs = [];
const scoreBoardEl = document.getElementById('scoreBoard');
let boardTimer = 0;
let leadHolder = null;      // scoreFrogs entry currently strictly ahead (for lead-change barks)
const LEAD_MIN_BUGS = 3;
function initScoreBoard() {
  scoreFrogs.length = 0;
  scoreFrogs.push({ name: 'You', color: '#7ee04a', pos: frogState.pos, self: null, state: frogState, count: 0, gone: false, shown: -1, row: null });
  for (const b of rivals.bots) scoreFrogs.push({ name: b.def.name, color: b.def.tint, pos: b.pos, self: b, count: 0, gone: false, shown: -1, row: null });
  scoreBoardEl.textContent = '';
  for (const f of scoreFrogs) {
    f.row = document.createElement('div');
    f.row.innerHTML = `<span><i style="background:${f.color}"></i>${f.name}<span class="pips">0</span></span><b>0</b>`;
    f.num = f.row.querySelector('b');
    f.pips = f.row.querySelector('.pips');
    f.points = 0;
    scoreBoardEl.appendChild(f.row);
  }
}
/** A frog's score: bugs eaten, plus banked crown points in King of the Pad. */
function scoreOf(st, fc) {
  const bugs = fc?.bugsEaten ?? 0;
  return matchMode === 'king' ? KingOfPad.points(st) + bugs : matchMode === 'rally' ? LilyRally.progress(st) : bugs; // Lily Rally: how far along the course (the leader, the hawk's pick, comeback mode)
}
function updateScoreBoard(realDt) {
  let lead = null;
  for (const f of scoreFrogs) {
    const fc = f.self ? f.self.fc : frogController;
    f.bugs = fc?.bugsEaten ?? 0;
    f.count = scoreOf(f.self ?? frogState, fc);
    const src = f.self ?? frogState;
    f.gone = src.eaten || src.inWater;
    if (!!src.toad !== f.toad) { f.toad = !!src.toad; f.row.classList.toggle('toad', f.toad); }
    if (!lead || f.count > lead.count) lead = f;
  }
  const meRow = scoreFrogs.find(f => !f.self);
  // Toad Plague: the HUD counter is greens vs toads; it ends when one green is left.
  const hud = matchMode === 'toad' ? `${plague.greens(combatFrogs)} : ${plague.toads(combatFrogs)}🤢`
    : matchMode === 'potato' ? hearts(HawkPotato.livesOf(frogState)) || '💀'
    : matchMode === 'rally' ? `${rallyOrd(rally.place(frogState))} · ${LilyRally.points(frogState)}`
    : matchMode === 'stash' ? (frogState.team === 1 ? `${STASH.emoji[1]} ${stash.stash[1]} : ${stash.stash[0]} ${STASH.emoji[0]}` : `${STASH.emoji[0]} ${stash.stash[0]} : ${stash.stash[1]} ${STASH.emoji[1]}`)
    : meRow && String(meRow.count);
  if (hud != null && bugCountEl && bugCountEl.textContent !== hud) bugCountEl.textContent = hud;
  if (matchMode === 'rally') { // Lily Rally: lap, hoop and finish countdown
    const nx = frogState.rlNext ?? 0, t = rally.left >= 0 ? ` · ${Math.ceil(rally.left)}s` : '';
    const line = frogState.rlDone ? `🏁 Finished${t}` : rally.missed(frogState) ? `↩ Missed ${rally.isGate(nx) ? 'the gold hoop' : 'a checkpoint'}! Go back${t}` : `Lap ${LilyRally.lapOf(frogState)}/${RALLY.laps} · Hoop ${nx + 1}/${rally.total}${rally.isGate(nx) ? ' ⭐' : ''}${t}`;
    if (line !== rallyLineShown) { rallyLineShown = line; rallyLineEl.textContent = line; }
  }
  if (matchMode === 'toad' && plague.active && plague.clock > 0.5 && plague.greens(combatFrogs) <= 1 && !roundOver && net.role !== 'client') roundLeft = 0;
  // Hawk-Potato: the round ends when one frog is left standing (or none: the last two went out together).
  if (matchMode === 'potato' && potato.active && potato.clock > 0.5 && potato.alive() <= 1 && !roundOver && net.role !== 'client') roundLeft = 0;
  // Lily Rally: everyone home, or the countdown after the first finisher ran out.
  if (matchMode === 'rally' && rally.active && rally.over && !roundOver && net.role !== 'client') roundLeft = 0;
  // King of the Pad: first to the target ends it (the host decides; friends follow its clock).
  if (matchMode === 'king' && lead && lead.count >= KING.target && !roundOver && net.role !== 'client') roundLeft = 0;
  if (meRow && leadHolder?.self) trailedBy = Math.max(trailedBy, leadHolder.count - meRow.count);
  // Lead changes hands (strictly ahead, a few bugs in): the new leader brags, or the dethroned rival sulks.
  if (matchMode !== 'potato' && matchMode !== 'rally' && lead !== leadHolder && lead.count >= LEAD_MIN_BUGS && lead.count > (leadHolder?.count ?? 0)) {
    const prev = leadHolder;
    leadHolder = lead;
    if (prev && !roundFrozen) {
      if (!lead.self) { voices.quip(trailedBy >= 5 ? 'q-comeback' : 'q-lead', { force: true }); trailedBy = 0; }
      else if (!prev.self) voices.quip('q-lostlead', { force: true });
      else voices.quip('call-newleader');
      const bragged = lead.self && barkFor(lead.self, 'lead');
      if (!bragged && prev.self) barkFor(prev.self, 'lostlead');
    }
  }
  if ((boardTimer -= realDt) > 0) return;
  boardTimer = 0.25;
  for (const f of scoreFrogs) {
    if (matchMode === 'stash') { // Stash Smash: each frog's banked bugs plus what it carries, in its team colour
      const st = f.self ?? frogState, shown = `${st.banked ?? 0}${f.count ? ` +${f.count}` : ''}`;
      if (f.shown !== shown) { f.shown = shown; f.num.textContent = shown; }
      if (st.team >= 0 && f.teamShown !== st.team) { f.teamShown = st.team; f.row.style.boxShadow = `inset 4px 0 0 ${STASH.colors[st.team]}`; }
      f.row.classList.toggle('lead', false);
      continue;
    }
    if (matchMode === 'rally') { // Lily Rally: rows in race order, each with its distance off the front, and its points
      const st = f.self ?? frogState, shown = `${LilyRally.points(st)}★`;
      if (f.shown !== shown) { f.shown = shown; f.num.textContent = shown; }
      const place = rally.place(st), back = rally.behind(st);
      f.row.style.order = place;
      f.pips.textContent = st.rlDone ? `${rallyOrd(place)} 🏁` : back > 0 ? `${rallyOrd(place)} · ${back} m back` : rallyOrd(place);
      f.row.classList.toggle('lead', rally.leader?.state === st);
      continue;
    }
    if (matchMode === 'potato') { // Hawk-Potato: the board shows lives (and who has the mark)
      const st = f.self ?? frogState, left = HawkPotato.livesOf(st), shown = (st.marked ? '🪶' : '') + (left ? '❤️'.repeat(left) : '💀');
      if (f.shown !== shown) { f.shown = shown; f.num.textContent = shown; }
      f.row.classList.toggle('lead', false); f.row.classList.toggle('out', !!st.out);
      continue;
    }
    if (f.count !== f.shown) { f.shown = f.count; f.num.textContent = f.count; }
    const isLead = f === lead && f.count > 0;
    if (f.row.classList.contains('lead') !== isLead) f.row.classList.toggle('lead', isLead);
  }
}

/** Nearest usable, unoccupied pad to (x, z) — where a dead frog drops back in. */
function nearestRespawnPad(x, z) {
  let best = null, bestD = Infinity;
  for (let i = 0; i < lilyPads.pads.length; i++) {
    const p = lilyPads.pads[i];
    if (p.underTimer > 0 || p.ripT > 0 || p.swallowed || p.sinking || p.capacity < frogController?.baseMass * 1.5) continue;
    if (rivals?.bots.some(b => b.padIndex === i || b.targetPad === i || b.netPad === i)) continue; // don't drop onto a rival
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < bestD) { bestD = d; best = p; }
  }
  return best;
}

function respawnFrog() {
  if (frogState.out) { frogState.respawnT = Infinity; return; } // Hawk-Potato: out of lives, stays out
  voiceRespawn();
  ownRs++; // online friend: tells the host your frog dropped back in
  // Back in near where you died, so you can go after the bugs you coughed up.
  const rl = rally.active ? rally.respawnAt(frogState) : null; // Lily Rally: back at your last checkpoint
  const spawn = (rl && nearestRespawnPad(rl.x, rl.z)) || (frogState.deathX != null && nearestRespawnPad(frogState.deathX, frogState.deathZ)) || lilyPads.pads[0];
  frogState.deathX = frogState.deathZ = null;
  frogState.inWater = false;
  frogBurn.reset(frogState);
  frogState.eaten = false;
  frogState.carried = false; frogState.carrier = null; frogState.eatenBy = null;
  frogState.rebounding = false;
  frogState.stunT = frogState.puffT = 0;
  frogState.puffSaved = frogState.puffedOff = false;
  frogState.camHold = false;
  frogState.respawnDrop = true;
  frogState.sinkSafeT = SINK_IMMUNE_TIME;
  frogState.graceT = potato.active ? 3 : RESPAWN_GRACE; // predators ignore the frog for a while after respawn (Hawk-Potato: briefly)
  if (frogRoot) frogRoot.visible = true;
  frogState.isAirborne = true;
  frogState.pos.set(spawn.x, 4, spawn.z);
  frogState.prevPos.copy(frogState.pos);
  frogState.vel.set(0, 0, 0);
  if (rl) { const h = rally.hoop(frogState.rlNext ?? 0); if (h) frogState.yaw = Math.atan2(h.x - spawn.x, h.z - spawn.z); } // facing down the track
  frogState.pitch = 0;
  frogState.roll = 0;
}

// --- Look tab: one control per theme parameter, grouped; edits apply live ---
function setupLookPanel() {
  const sel = document.getElementById('themeSelect');
  const box = document.getElementById('lookControls');
  for (const name of Object.keys(THEMES)) sel.add(new Option(name, name));
  sel.value = themeName;
  const inputs = {};
  let group = '';
  for (const p of SCHEMA) {
    if (p.group !== group) {
      group = p.group;
      const h = document.createElement('div');
      h.textContent = group;
      h.style.cssText = 'font-weight:700;margin:8px 0 2px;opacity:.8';
      box.append(h);
    }
    const row = document.createElement('div');
    row.className = 'slider-row';
    const id = 'look_' + p.key;
    const label = document.createElement('label');
    label.htmlFor = id;
    label.textContent = p.key;
    const el = document.createElement('input');
    el.id = id;
    if (p.type === 'color') {
      el.type = 'color';
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px';
    } else {
      el.type = 'range'; el.min = p.min; el.max = p.max; el.step = p.step;
      const val = document.createElement('span');
      val.id = id + 'Val'; // so the generic readout pass doesn't add a second, stale one
      label.append(' — ', val);
      el.addEventListener('input', () => { val.textContent = el.value; });
      inputs[p.key + 'Val'] = val;
    }
    el.addEventListener('input', () => {
      // Edits go into the selected theme; the screen shows the current blend of both.
      THEMES[themeName][p.key] = p.type === 'color' ? el.value : parseFloat(el.value);
      setThemeBlend(themeBlend);
    });
    inputs[p.key] = el;
    row.append(label, el);
    box.append(row);
  }
  const blendEl = document.getElementById('themeBlend');
  const blendVal = document.getElementById('themeBlendVal');
  const sync = () => {
    const src = THEMES[themeName];
    for (const p of SCHEMA) {
      inputs[p.key].value = src[p.key];
      if (inputs[p.key + 'Val']) inputs[p.key + 'Val'].textContent = src[p.key];
    }
    blendEl.value = themeBlend; blendVal.textContent = (+themeBlend).toFixed(2);
  };
  // Picking a theme edits it and snaps the preview to it (marsh = 0, lava = 1).
  const load = (name) => {
    themeName = name;
    setThemeBlend(name === 'lava' ? 1 : 0);
    sync();
  };
  blendEl.addEventListener('input', () => { setThemeBlend(parseFloat(blendEl.value)); blendVal.textContent = (+themeBlend).toFixed(2); });
  sel.addEventListener('change', () => load(sel.value));
  document.getElementById('btnResetTheme').addEventListener('click', () => {
    Object.assign(THEMES[themeName], JSON.parse(JSON.stringify(THEME_DEFAULTS[themeName])));
    load(themeName);
  });
  document.getElementById('btnCopyTheme').addEventListener('click', (e) => {
    const r = {};
    const src = THEMES[themeName];
    for (const p of SCHEMA) r[p.key] = p.type === 'num' ? +(+src[p.key]).toFixed(3) : src[p.key];
    navigator.clipboard?.writeText(`export const ${themeName} = ${JSON.stringify(r, null, 2)};`);
    e.target.textContent = 'Copied!';
    setTimeout(() => { e.target.textContent = 'Copy theme JSON'; }, 1200);
  });
  sync();
}

// --- Debug readout: live tuning numbers (camera framing + fling feel) ---
// --- Tuning panel minimize (button or ` key); remembered per browser ---
const hudEl = document.querySelector('.hud');
const hudMinBtn = document.getElementById('btnHudMin');
function setHudMin(min) {
  hudEl.classList.toggle('min', min);
  hudMinBtn.textContent = min ? '+' : '–';
  try { localStorage.setItem('hudMin', min ? '1' : '0'); } catch { /* storage blocked */ }
}
try { setHudMin(localStorage.getItem('hudMin') === '1'); } catch { /* storage blocked */ }
hudMinBtn.addEventListener('click', () => setHudMin(!hudEl.classList.contains('min')));
window.addEventListener('keydown', (e) => {
  if (e.key === '`' && !e.target.closest?.('input, textarea')) setHudMin(!hudEl.classList.contains('min'));
});

// --- Tuning panel tabs ---
document.querySelectorAll('.tabs .tab').forEach((tab) => tab.addEventListener('click', () => {
  document.querySelectorAll('.tabs .tab').forEach((t) => t.classList.toggle('active', t === tab));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.dataset.panel === tab.dataset.tab));
  if (tab.dataset.tab === 'round') renderTwistPickers(); // a match can start without anything having drawn them
}));

// Sliders that drive a value live, with a readout span `<id>Val`.
function bindSlider(id, digits, apply) {
  const el = document.getElementById(id);
  const sync = () => {
    const v = parseFloat(el.value);
    document.getElementById(id + 'Val').textContent = v.toFixed(digits);
    apply?.(v);
  };
  el.addEventListener('input', sync);
  sync();
}
bindSlider('arcLoft', 2);
bindSlider('grabReach', 1, (v) => { CAPTURE.captureScale = v; });
bindSlider('grabSpeed', 1, (v) => { CAPTURE.maxHSpeed = v; });
bindSlider('grabHeight', 1, (v) => { CAPTURE.maxHeight = v; });
bindSlider('grabSteer', 0, (v) => { CAPTURE.steer = v; });
bindSlider('camShake', 1);
bindSlider('grabPull', 0, (v) => { CAPTURE.pull = v; });

// Every slider shows its value: add a readout to any label that lacks a `<id>Val` span.
document.querySelectorAll('input[type="range"]').forEach((el) => {
  if (document.getElementById(el.id + 'Val')) return;
  const label = document.querySelector(`label[for="${el.id}"]`);
  if (!label) return;
  const span = document.createElement('span');
  span.id = el.id + 'Val';
  label.append(' — ', span);
  const digits = (el.step.split('.')[1] || '').length;
  const sync = () => { span.textContent = parseFloat(el.value).toFixed(digits); };
  el.addEventListener('input', sync);
  sync();
});

/** Every control on every tuning tab, grouped by tab: { fling: { flingPower: 2.2, ... }, ... }. */
function collectPanelValues() {
  const out = {};
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    const vals = {};
    panel.querySelectorAll('input[id], select[id]').forEach((el) => {
      vals[el.id] = el.type === 'checkbox' ? el.checked
        : el.type === 'range' || el.type === 'number' ? parseFloat(el.value) : el.value;
    });
    if (Object.keys(vals).length) out[panel.dataset.panel] = vals;
  });
  return out;
}

const debugEl = document.getElementById('debug');
const _camOffset = new THREE.Vector3();
let debugValues = {};
function updateDebugReadout() {
  _camOffset.copy(camera.position).sub(controls.target);
  const dist = _camOffset.length();
  const horiz = Math.hypot(_camOffset.x, _camOffset.z);
  const pitch = THREE.MathUtils.radToDeg(Math.atan2(_camOffset.y, horiz)); // degrees above horizon
  const yaw = THREE.MathUtils.radToDeg(Math.atan2(_camOffset.x, _camOffset.z)); // around the frog
  debugValues = {
    cameraDistance: +dist.toFixed(2),
    cameraPitchDeg: +pitch.toFixed(1),
    cameraYawDeg: +yaw.toFixed(1),
    cameraFovDeg: camera.fov,
    slingshotPower: parseFloat(document.getElementById('flingPower').value),
    limbFloppiness: parseFloat(document.getElementById('floppiness').value),
    arcLoft: parseFloat(document.getElementById('arcLoft').value),
    grab: { ...CAPTURE },
    padSeed,
    padDensity: lilyPads.opts.density,
    padCount: lilyPads.pads.length,
  };
  const fc = frogController;
  if (fc) {
    // Keep the slider in sync when mass changes elsewhere (bugs, console).
    if (document.activeElement !== massSlider) massSlider.value = fc.mass;
    document.getElementById('frogMassVal').textContent = fc.mass.toFixed(2);
  }
  const pad = lilyPads.pads[frogState.padIndex];
  const frogLine = fc
    ? `\nFrog mass      ${fc.mass.toFixed(2)}  (size ${fc.size.toFixed(2)}, bugs ${fc.bugsEaten})` +
      `\nOn pad         ${pad ? `#${frogState.padIndex}  load ${pad.load.toFixed(2)}/${pad.capacity.toFixed(2)} = ${(pad.loadRatio * 100).toFixed(0)}%  sink ${(pad.sink * 100).toFixed(1)}cm${pad.loadRatio > 1 ? '  OVERLOADED → under in ' + ((lilyPads.opts.sinkDepth - pad.sink) / Math.min(lilyPads.opts.sinkDepth / lilyPads.opts.minSinkTime, lilyPads.opts.baseSinkRate * Math.pow(pad.loadRatio - 1, lilyPads.opts.sinkExponent))).toFixed(1) + 's' : ''}` : (frogState.inWater ? `sinking (${frogState.waterT.toFixed(1)}s)` : frogState.isAirborne ? 'airborne' : 'water')}`
    : '';
  debugEl.textContent =
    `Cam distance   ${dist.toFixed(2)} m\n` +
    `Cam pitch      ${pitch.toFixed(1)}°  (above horizon)\n` +
    `Cam yaw        ${yaw.toFixed(1)}°\n` +
    `Cam FOV        ${camera.fov}°\n` +
    `Sling power    ${debugValues.slingshotPower.toFixed(2)}\n` +
    `Floppiness     ${debugValues.limbFloppiness.toFixed(2)}\n` +
    `Pads           ${debugValues.padCount}  (seed ${padSeed}, density ${debugValues.padDensity.toFixed(2)})` + frogLine +
    (rivals?.bots.length ? `\n\nBot moods\n${rivals.moodText()}` : '');
}
document.getElementById('btnCopyDebug').addEventListener('click', (e) => {
  navigator.clipboard?.writeText(JSON.stringify({ sliders: collectPanelValues(), live: debugValues }, null, 2));
  e.target.textContent = 'Copied!';
  setTimeout(() => (e.target.textContent = 'Copy values'), 1200);
});

requestAnimationFrame(animate);

// Perf log (Debug tab, or ?perf): logs slow frames with any shader builds / texture uploads in them.
const perfLog = installPerfLog(renderer, {
  logEl: document.getElementById('perfLog'),
  toggleBtn: document.getElementById('btnPerfLog'),
  copyBtn: document.getElementById('btnCopyPerf'),
  context: () => `${document.getElementById('roundLabel')?.textContent ?? ''} ${document.getElementById('roundClock')?.textContent ?? ''}`,
});
document.getElementById('btnResetPerf').addEventListener('click', () => perfLog.reset());
window.__perfLog = perfLog;

// --- Round timer + active power-up HUD (top right, under the bug counter) ---
const CLASSIC_SECONDS = 90;
let ROUND_SECONDS = CLASSIC_SECONDS; // Classic: 90 s rounds, 3 rounds, points for 1st/2nd/3rd (docs/DESIGN.md); King of the Pad: KING.seconds, 1 round
const POWER_UP_INFO = {
  longTongue: { icon: '👅', name: 'Long Tongue' },
  heavy:      { icon: '🪨', name: 'Heavy' },
  slowMo:     { icon: '🐌', name: 'Slow-Mo' },
  fire:       { icon: '🔥', name: 'Fire Fling' },
  padHopper:  { icon: '🪃', name: 'Pad Hopper' },
  bugMagnet:  { icon: '🧲', name: 'Bug Magnet' },
  camo:       { icon: '🦎', name: 'Camo' },
};
const roundTimerEl = document.getElementById('roundTimer');
const powerListEl = document.getElementById('powerUps');
const roundOverEl = document.getElementById('roundOver');
const powerRows = new Map(); // id -> { row, bar, max }
const roundClockEl = document.getElementById('roundClock');
const CLOCK_CALLS = { 120: '2min', 60: '1min', 30: '30s', 10: '10s', 5: '5', 4: '4', 3: '3', 2: '2', 1: '1' };
/** Player's place by bugs this round (0 = leading), and the gap to the frog just ahead/behind. */
function playerStanding() {
  const me = scoreFrogs.find(f => !f.self); if (!me) return null;
  const others = scoreFrogs.filter(f => f !== me && !f.gone).map(f => f.count);
  const best = others.length ? Math.max(...others) : 0, worst = others.length ? Math.min(...others) : 0;
  return { lead: me.count > best, margin: me.count - best, last: me.count < worst };
}
let roundLeft = ROUND_SECONDS, roundOver = false, roundFrozen = false, shownSecond = -1;

function updateRoundAndPowerHud(realDt) {
  if (!roundOver && frogController && (!tutorialOn || tutorial.timed)) {
    roundLeft = Math.max(0, roundLeft - realDt * roundDebugSpeed);
    firePhaseEvents(ROUND_SECONDS - roundLeft);
    sparkleClock(ROUND_SECONDS - roundLeft);
    const s = Math.ceil(roundLeft);
    if (s !== shownSecond) {
      shownSecond = s;
      roundClockEl.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      roundTimerEl.classList.toggle('low', s <= 10);
      const call = CLOCK_CALLS[s];
      if (call && roundLeft < ROUND_SECONDS - 1 && !tutorialOn) {
        const st = playerStanding();
        if (s === 30 && st?.last) voices.call('q-laststand', { cut: true });
        else if (s === 10 && st && Math.abs(st.margin) <= 1 && st.margin !== 0) voices.call('q-photo', { cut: true });
        else if (s === 10 && st?.lead) voices.call('q-last10', { cut: true });
        else voices.call(`call-${call}`, { cut: s <= 10 });
      }
    }
    if (roundLeft <= 0) { if (tutorialOn) endPractice(); else endRound(); }
  }
  for (const [id, p] of powerUps.active) {
    let r = powerRows.get(id);
    if (!r) {
      const info = POWER_UP_INFO[id] ?? { icon: '⭐', name: id };
      const row = document.createElement('div');
      row.className = 'power-up';
      row.innerHTML = `<span class="pu-icon">${info.icon}</span><span class="pu-name">${info.name}<b class="pu-stack"></b></span><span class="pu-bar"><i></i></span>`;
      powerListEl.appendChild(row);
      r = { row, bar: row.querySelector('i'), stack: row.querySelector('.pu-stack'), stacks: 0 };
      powerRows.set(id, r);
    }
    if (r.stacks !== p.stacks) {
      r.stacks = p.stacks;
      r.stack.textContent = p.stacks > 1 ? ` ×${p.stacks}` : '';
      r.row.classList.remove('stacked'); void r.row.offsetWidth; r.row.classList.add('stacked');
    }
    r.bar.style.width = `${(100 * p.remaining) / p.max}%`;
    r.row.classList.toggle('ending', p.remaining < 1.5);
  }
  for (const [id, r] of powerRows) {
    if (!powerUps.active.has(id)) { r.row.remove(); powerRows.delete(id); }
  }
  document.body.classList.toggle('slowmo', powerUps.active.has('slowMo'));
}

// --- Match: 3 rounds, points by placing ---
// Each round: 1st place 3 pts, 2nd 2 pts, 3rd 1 pt (by bugs eaten). Tied frogs share the
// place and both score it; the next place is skipped (two 1sts -> next frog is 3rd). A frog
// that ate no bugs scores nothing. All 3 rounds are always played; the most points after
// round 3 wins the match, and frogs tied on points share it.
const PLACE_POINTS = [3, 2, 1];
let MATCH_ROUNDS = 3;
// This match's mode (the slot's Mode reel): 'classic' or 'king' (King of the Pad).
let matchMode = 'classic';
const bugIconEl = document.querySelector('.bug-counter .bug-icon');
/** Set the match length, HUD and labels for `mode` (before the first round starts). */
function setMatchMode(mode) {
  matchMode = MODES.some(m => m.id === mode) ? mode : 'classic';
  const kingMode = matchMode === 'king';
  const toadMode = matchMode === 'toad', potatoMode = matchMode === 'potato', stashMode = matchMode === 'stash', rallyMode = matchMode === 'rally';
  ROUND_SECONDS = kingMode ? KING.seconds : toadMode ? TOAD.seconds : potatoMode ? POTATO.seconds : stashMode ? STASH.seconds : rallyMode ? RALLY.seconds : CLASSIC_SECONDS;
  setEruptionTiming(matchMode === 'classic');
  MATCH_ROUNDS = kingMode || toadMode || potatoMode || stashMode || rallyMode ? 1 : 3;
  setStunTime(rallyMode ? RALLY.stun : 3); // Lily Rally: stuns are short so the race stays close
  bugIconEl.textContent = kingMode ? '👑' : toadMode ? '🐸' : potatoMode ? '🪶' : stashMode ? '🏠' : rallyMode ? '🏁' : '🪰';
  bugIconEl.parentElement.title = kingMode ? `Points: 2 a second alone on the golden pad, 1 per bug. First to ${KING.target}`
    : toadMode ? 'Green frogs and toads left. The round ends when one green is left'
    : potatoMode ? `Your lives. Any death costs one; the flock hunts whoever is marked. Last frog standing wins`
    : stashMode ? 'Banked bugs: your team : theirs. Land on your nest to bank what you carry; sit on theirs to steal'
    : rallyMode ? 'Your place and race points. Fly through the hoops in order; gold ones score. Stomp the leader for a bounty' : 'Bugs eaten';
  document.body.classList.toggle('mode-king', kingMode);
  document.body.classList.toggle('mode-toad', toadMode);
  document.body.classList.toggle('mode-potato', potatoMode);
  document.body.classList.toggle('mode-stash', stashMode);
  document.body.classList.toggle('mode-rally', rallyMode);
  rallyHudEl.hidden = !rallyMode;
}
/** Round start for the mode: King of the Pad places its golden pad (and its eruption is the final round's). */
function startModeRound() {
  if (matchMode === 'rally') { // one round: it boils (an Eruption twist opts out); the loop of hoops goes up and the hawks wait less
    king.stop(); plague.stop(); potato.stop(); stash.stop(); syncHunters();
    resetEruption(2);
    rally.start(combatFrogs, rallySeed ?? undefined); // the seed the pads were laid out from
    roundLabelEl.textContent = '🏁';
    return;
  }
  rally.stop();
  if (matchMode === 'stash') { // one round: it boils, and erupts if the slot rolled Eruption; two teams, two nests
    king.stop(); plague.stop(); potato.stop(); syncHunters();
    resetEruption(twists.k.lava ? 3 : 2);
    stash.start(combatFrogs, net.role !== 'client'); // friends get the teams and nests from the host
    roundLabelEl.textContent = '🏠';
    return;
  }
  stash.stop();
  if (matchMode === 'toad') { // one round: it boils, and erupts if the slot rolled Eruption
    king.stop();
    resetEruption(twists.k.lava ? 3 : 2);
    plague.start(combatFrogs, net.role !== 'client'); // friends get patient zero from the host
    potato.stop(); syncHunters();
    roundLabelEl.textContent = '🤢';
    return;
  }
  plague.stop();
  if (matchMode === 'potato') { // one round: it boils, and erupts if the slot rolled Eruption; the hawks become the flock
    king.stop();
    resetEruption(twists.k.lava ? 3 : 2, twists.k.lava ? POTATO.lavaAt : 0);
    potato.start(combatFrogs, net.role !== 'client'); // friends get the mark from the host
    syncHunters();
    hawks.forEach((h, i) => { if (h.on) h.cool = POTATO.firstDelay + i * 1.1; }); // the first dive comes soon, one bird at a time
    roundLabelEl.textContent = '🪶';
    return;
  }
  potato.stop(); syncHunters();
  if (matchMode !== 'king') { king.stop(); return; }
  resetEruption(twists.k.lava ? 3 : 2); // one round: it boils, and erupts if the slot rolled Eruption
  king.start(combatFrogs.map(f => f.state));
  roundLabelEl.textContent = '👑';
}
const BUZZER_FREEZE = 1.6; // s of frozen play under the buzzer before the results panel
// Debug: ?roundSpeed=20 (or window.__round.speed = 20) runs the timer faster. Off by default.
let roundDebugSpeed = parseFloat(new URLSearchParams(location.search).get('roundSpeed')) || 1;
let roundNumber = 1, exhibition = false, matchDone = false, matchChamps = [], matchShown = false;
// This match's slot roll and the player's bug total (challenge links); the last finished match; a friend's challenge being played.
let matchRoll = null, matchBugs = 0, lastMatch = null, activeChallenge = null;
const roChalEl = document.getElementById('roChal');
const btnChallenge = document.getElementById('btnChallenge');
const roundLabelEl = document.getElementById('roundLabel');
const buzzerEl = document.getElementById('buzzer');
const roTable = document.getElementById('roTable');
const btnNextRound = document.getElementById('btnNextRound');
const btnPlayAgain = document.getElementById('btnPlayAgain');

// In-round escalation boundaries, as events only (boiling / lava are built later).
// Subscribe with window.__round.onPhase((phase, round) => ...); phase.id is 'calm' | 'boil' | 'lava'.
const ROUND_PHASES = [
  { id: 'calm', at: 0 },   // 0:00–1:00
  { id: 'boil', at: 60 },  // 1:00–2:00: pads shrink, steam vents
  { id: 'lava', at: 120 }, // 2:00–3:00: a lava pad cracks open every 15 s
];
const phaseListeners = [];
let phaseIndex = -1;
function firePhaseEvents(elapsed) {
  while (phaseIndex + 1 < ROUND_PHASES.length && elapsed >= ROUND_PHASES[phaseIndex + 1].at) {
    phaseIndex++;
    for (const fn of phaseListeners) fn(ROUND_PHASES[phaseIndex], roundNumber);
  }
}
const roundEndListeners = [];
/** Round-start callouts: "ROUND TWO!" / "FINAL ROUND!" / "EXHIBITION ROUND!", "FLING!", then the Documentarian. */
// --- Player bookkeeping for the narrator ---
let roundDeaths = 0, roundStomps = 0, lastStompAt = -99, skippedThisRound = false, lastDeathCause = null, trailedBy = 0;
const deathTimes = [];
/** Player died (drown / burn / bass / hawk): a quick aside, and the cause for the respawn line. */
function playerDied(cause, bugs = frogController?.bugsEaten ?? 0) {
  if (roundFrozen) return;
  const t = performance.now() / 1000;
  roundDeaths++; lastDeathCause = cause;
  achEv(tr => tr.died(cause, bugs));
  deathTimes.push(t); while (deathTimes.length && t - deathTimes[0] > 30) deathTimes.shift();
  if (deathTimes.length >= 3 && voices.quip('q-streak', { force: true })) { deathTimes.length = 0; return; }
  voices.quip(`q-${cause}`, { force: cause === 'bass' || cause === 'hawk' });
}
function playerStomped() {
  const t = performance.now() / 1000;
  roundStomps++;
  const dbl = t - lastStompAt < 5; lastStompAt = t;
  if (roundStomps === 3) voices.call('q-hattrick', { cut: true });
  else if (dbl) voices.call('q-doublestomp', { cut: true });
  else voices.quip('q-stomp', { force: true });
}
/** Back in after a death: his longer line, when the death aside didn't play or a while has passed. */
function voiceRespawn() {
  if (roundFrozen || !lastDeathCause) return;
  const cause = lastDeathCause; lastDeathCause = null;
  if (voices.talking() || Math.random() < 0.45) return;
  voices.quip(Math.random() < 0.5 ? `respawn-${cause}` : 'respawn-any');
}

// --- Round intro: play frozen, a low close-up orbit of your frog that rises and pulls out to the
// normal view while he counts 5-4-3-2-1, then "Fling!" and the clock starts. ---
const INTRO_SECONDS = 5.6; // round call, then "On your marks… get set… FLING!" (FLING! starts the clock)
const INTRO_CUES = [{ at: 2.0, key: 'call-marks', text: 'On your marks' }, { at: 3.7, key: 'call-set', text: 'Get set' }];
let intro = null; // { t, said }
const introCountEl = Object.assign(document.createElement('div'), { className: 'intro-count' });
introCountEl.hidden = true;
document.body.appendChild(introCountEl);
function beginIntro() {
  intro = { t: 0, said: 0, yaw0: null };
  roundOver = true; // clock waits for "go"
  roundFrozen = false; // play runs just until the frogs land, then freezes
  // No sky drop for the close-up: set the frog just above its pad so it's sitting there from frame one.
  if (frogState.respawnDrop && frogRoot) {
    const pad = lilyPads.pads[0];
    frogState.pos.set(pad.x, lilyPads.surfaceAt(0, pad.x, pad.z) + 0.05, pad.z);
    frogState.prevPos.copy(frogState.pos);
    frogState.isAirborne = false; frogState.respawnDrop = false;
  }
  frogState.pitch = frogState.roll = 0;
  frogController?.snapLimbsToRest(); // arms and legs at rest, not frozen mid-flail from the last round
  introCountEl.hidden = true;
  roundClockEl.textContent = `${Math.floor(ROUND_SECONDS / 60)}:${String(ROUND_SECONDS % 60).padStart(2, '0')}`;
  roundTimerEl.classList.remove('low');
}
function endIntro() {
  intro = null;
  bugs?.blockPads?.clear();
  roundOver = false; roundFrozen = false;
  voices.call('call-fling', { cut: true });
  introCountEl.textContent = 'FLING!'; introCountEl.hidden = false;
  introCountEl.style.animation = 'none'; void introCountEl.offsetWidth; introCountEl.style.animation = '';
  setTimeout(() => { if (!intro) introCountEl.hidden = true; }, 1000);
  applyCameraSliders();
}
const _introC = new THREE.Vector3();
// No bugs on any frog's pad during the intro (they'd sit under the frogs in the close-up and at "go").
function blockIntroPads() {
  if (!bugs) return;
  const block = bugs.blockPads ??= new Set(); block.clear();
  for (const fp of [frogState.pos, ...(rivals?.bots ?? []).map(b => b.pos)]) {
    lilyPads.pads.forEach((p, i) => { if (Math.hypot(p.x - fp.x, p.z - fp.z) < p.r + 0.5) block.add(i); });
  }
}
function updateIntro(rawDt) {
  if (!intro) return false;
  if (!frogRoot) return true; // frog still loading: hold
  intro.t += rawDt;
  if (!roundFrozen && ((!frogState.respawnDrop && !frogState.isAirborne && Math.abs(frogState.pitch) < 0.03) || intro.t > 1.5)) { roundFrozen = true; frogController?.snapLimbsToRest(); } // settled
  const t = intro.t;
  const cue = INTRO_CUES[intro.said];
  if (cue && t >= cue.at) {
    intro.said++;
    voices.call(cue.key, { cut: true });
    introCountEl.textContent = cue.text;
    introCountEl.hidden = false;
    introCountEl.style.animation = 'none'; void introCountEl.offsetWidth; introCountEl.style.animation = '';
  }
  if (t >= INTRO_SECONDS) { endIntro(); return false; }
  // Camera: ease from low + close to the slider framing, sweeping ~200° round to the current yaw.
  // Orbit runs the whole intro; the pull-out waits ~1.5 s so the close-up of your skin and hat holds.
  const ky = Math.min(1, t / (INTRO_SECONDS - 0.3)), ey = ky * ky * (3 - 2 * ky);
  const k = Math.min(1, Math.max(0, (t - 1.5) / (INTRO_SECONDS - 1.8)));
  const e = k * k * (3 - 2 * k);
  const off = camera.position.clone().sub(controls.target);
  if (intro.yaw0 === null) intro.yaw0 = Math.atan2(off.x, off.z); // the yaw play resumes at
  const dist = THREE.MathUtils.lerp(4.2, parseFloat(document.getElementById('camDistance').value), e);
  const pitch = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(10, parseFloat(document.getElementById('camPitch').value), e));
  const yaw = intro.yaw0 - THREE.MathUtils.degToRad(200) * (1 - ey);
  const fy = frogState.respawnDrop ? lilyPads.surfaceAt(0, frogState.pos.x, frogState.pos.z) : frogState.pos.y;
  _introC.set(frogState.pos.x, fy + 0.42, frogState.pos.z);
  controls.target.copy(_introC);
  camera.position.set(_introC.x + Math.sin(yaw) * Math.cos(pitch) * dist, _introC.y + Math.sin(pitch) * dist, _introC.z + Math.cos(yaw) * Math.cos(pitch) * dist);
  camera.lookAt(_introC);
  // Let OrbitControls accept this framing (its distance/polar clamps would snap it back).
  controls.minDistance = 0; controls.maxDistance = Infinity; controls.minPolarAngle = 0; controls.maxPolarAngle = Math.PI;
  return true;
}

function voiceRoundStart() {
  voices.clear();
  roundDeaths = 0; deathTimes.length = 0; trailedBy = 0; lastDeathCause = null; roundStomps = 0; lastStompAt = -99; skippedThisRound = false;
  voices.call(matchMode === 'rally' ? 'call-rally' : matchMode === 'king' ? 'call-king' : matchMode === 'toad' ? 'call-toad' : matchMode === 'potato' ? 'call-potato' : matchMode === 'stash' ? 'call-stash' : exhibition ? 'call-exhib' : roundNumber >= MATCH_ROUNDS ? 'call-final' : `call-round${roundNumber}`, { stale: 9 });
  startRoundMusic(exhibition ? MATCH_ROUNDS : roundNumber);
  beginIntro();
  if (matchMode === 'king' || matchMode === 'toad' || matchMode === 'potato' || matchMode === 'stash' || matchMode === 'rally') return; // one round: no between-rounds scene-setting
  // Between rounds he sets the scene (once play is going, a short intro line).
  const me = scoreFrogs.find(f => !f.self), best = Math.max(0, ...scoreFrogs.filter(f => f.self).map(f => f.points));
  const nFrogs = scoreFrogs.length;
  const intro = exhibition ? 'intro-exhib' : roundNumber === 1 ? (nFrogs === 6 ? 'intro-match6' : nFrogs === 5 ? 'intro-match5' : 'intro-match')
    : me && me.points > best && Math.random() < 0.5 ? 'intro-leading'
    : me && me.points < best && Math.random() < 0.5 ? 'intro-trailing'
    : roundNumber >= MATCH_ROUNDS ? 'intro-r3' : 'intro-r2';
  voices.later(INTRO_SECONDS + 3.2, () => voices.quip(intro, { force: true }));
}

function playBuzzer() { roundChime(); }

function setPips() {
  for (const f of scoreFrogs) { f.pips.textContent = f.points; f.pips.classList.toggle('on', f.points > 0); }
}

/** Lily Rally coins: a bonus per scoring gate won, finishing the course, and the finishing place. */
function rallyPayout(st, place) {
  const bugCoins = (st.rlGates ?? 0) * RALLY.gateCoins + (st.rlDone ? RALLY.finishCoins : 0);
  const placeCoins = roundPayout(1, place).placeCoins;
  return { bugCoins, placeCoins, total: bugCoins + placeCoins };
}
/** Stash Smash coins: 10 per bug you banked, plus the winning (or losing) team's bonus. */
function stashPayout(st, won) {
  const bugCoins = (st.banked ?? 0) * STASH.bugCoins, placeCoins = won ? STASH.winCoins : STASH.loseCoins;
  return { bugCoins, placeCoins, total: bugCoins + placeCoins };
}
function endRound() {
  roundOver = true;
  roundFrozen = true;
let winBanner = null;
window.__endRound = () => endRound(); // debug handle
  updateScoreBoard(1); // final counts
  let standings = [...scoreFrogs].sort((a, b) => b.count - a.count);
  const top = standings[0].count;
  let winners = top > 0 ? standings.filter(f => f.count === top) : [];
  const gained = new Map();
  if (matchMode === 'toad') { // Toad Plague: greens win (all of them share if time ran out); else the last infected
    ({ standings, winners } = plague.standings(scoreFrogs));
    standings.forEach(f => { f.place = winners.includes(f) ? 0 : standings.indexOf(f); const pts = winners.includes(f) ? PLACE_POINTS[0] : 0; gained.set(f, pts); f.points += pts; });
  } else if (matchMode === 'stash') { // Stash Smash: the team with the most banked bugs; its frogs win together
    ({ standings, winners } = stash.standings(scoreFrogs));
    standings.forEach(f => { f.place = winners.includes(f) ? 0 : 1; const pts = winners.includes(f) ? PLACE_POINTS[0] : 0; gained.set(f, pts); f.points += pts; });
  } else if (matchMode === 'rally') { // Lily Rally: most race points, then the further along the course
    ({ standings, winners } = rally.standings(scoreFrogs));
    standings.forEach(f => { f.place = winners.includes(f) ? 0 : standings.indexOf(f); const pts = winners.includes(f) ? PLACE_POINTS[0] : 0; gained.set(f, pts); f.points += pts; });
  } else if (matchMode === 'potato') { // Hawk-Potato: last frog standing (or most lives at the hard stop)
    ({ standings, winners } = potato.standings(scoreFrogs));
    standings.forEach(f => { f.place = winners.includes(f) ? 0 : standings.indexOf(f); const pts = winners.includes(f) ? PLACE_POINTS[0] : 0; gained.set(f, pts); f.points += pts; });
  } else if (!exhibition) standings.forEach(f => {
    const place = standings.findIndex(o => o.count === f.count); // ties share the higher place
    const pts = f.count > 0 ? (PLACE_POINTS[place] ?? 0) : 0;
    gained.set(f, pts); f.points += pts;
  });
  setPips();
  for (const fn of roundEndListeners) fn({ round: roundNumber, winners, standings, exhibition });
  barks.clear(); leadHolder = null;

  // The match is decided on points after the final round.
  const best = Math.max(...scoreFrogs.map(f => f.points));
  const leaders = scoreFrogs.filter(f => f.points === best);
  if (roundNumber >= MATCH_ROUNDS && !matchDone) { matchDone = true; matchChamps = leaders; }

  // Results panel: the winner's frog on the banner's lily pad.
  winBanner ??= new WinBanner({ renderer, loadGlb: (url) => makeLoader().loadAsync(url), canvas: document.getElementById('roBannerArt') });
  { const champ = (matchDone ? matchChamps : winners)[0];
    winBanner.show(champ ? (champ.self ? champ.self.root : frogRoot) : null, matchDone).catch(e => console.error('win banner', e)); }
  const kingMode = matchMode === 'king', toadMode = matchMode === 'toad', potatoMode = matchMode === 'potato', stashMode = matchMode === 'stash', rallyMode = matchMode === 'rally';
  document.getElementById('roKicker').textContent = rallyMode ? 'Lily Rally' : kingMode ? 'King of the Pad' : toadMode ? 'Toad Plague' : potatoMode ? 'Hawk-Potato' : stashMode ? 'Stash Smash' : exhibition
    ? `Round ${roundNumber} · exhibition` : `Round ${roundNumber} of ${MATCH_ROUNDS}`;
  const names = fs => fs.map(f => f.name === 'You' ? 'You' : f.name).join(' & ');
  const youIn = fs => fs.some(f => !f.self);
  const stOf = f => f.self ?? f.state;
  const roundLine = rallyMode ? `${names(winners)} ${winners.length > 1 ? 'share' : youIn(winners) ? 'take' : 'takes'} the race with ${LilyRally.points(stOf(winners[0]))} points`
    : winners.length === 0 ? (kingMode ? 'Nobody scored a point!' : 'Nobody ate a bug!')
    : toadMode ? (stOf(winners[0]).toad
      ? `The plague took the whole pond! ${names(winners)} held out longest`
      : `${names(winners)} ${winners.length > 1 ? 'stay' : youIn(winners) ? 'stay' : 'stays'} green to the end`)
    : stashMode ? (new Set(winners.map(f => stOf(f).team)).size > 1
      ? `Dead level at ${stash.stash[0]} each! Both teams share it`
      : `${STASH.names[stOf(winners[0]).team]} team wins, ${stash.stash[stOf(winners[0]).team]} bugs to ${stash.stash[1 - stOf(winners[0]).team]}`)
    : potatoMode ? (potato.alive() === 0
      ? `Everyone went down together! ${names(winners)} held out longest`
      : `${names(winners)} ${winners.length > 1 ? 'share' : youIn(winners) ? 'are' : 'is'} the last frog standing`)
    : kingMode ? `${names(winners)} ${winners.length > 1 ? 'share' : youIn(winners) ? 'take' : 'takes'} the crown with ${winners[0].count} points`
    : `${names(winners)} ${winners.length > 1 ? 'tie for' : youIn(winners) ? 'win' : 'wins'} the round${exhibition ? ' (just for fun)' : ''}`;
  if (matchDone && stashMode) {
    const teams = new Set(matchChamps.map(f => stOf(f).team));
    document.getElementById('roTitle').textContent = teams.size > 1 ? 'The teams share the match!'
      : youIn(matchChamps) ? `Team ${STASH.names[[...teams][0]]} wins! 🏆` : `Team ${STASH.names[[...teams][0]]} wins the match`;
    document.getElementById('roSub').textContent = roundLine;
  } else if (matchDone) {
    document.getElementById('roTitle').textContent = youIn(matchChamps)
      ? (matchChamps.length > 1 ? 'You share the match!' : 'You win the match! 🏆')
      : `${names(matchChamps)} ${matchChamps.length > 1 ? 'share' : 'wins'} the match`;
    document.getElementById('roSub').textContent = roundLine;
  } else {
    document.getElementById('roTitle').textContent = "Time's up!";
    document.getElementById('roSub').textContent = roundLine;
  }
  let html = rallyMode ? '<tr><td></td><td class="n">🏁 Gates</td><td class="n">🪰</td><td class="n">Points</td></tr>'
    : kingMode ? '<tr><td></td><td class="n">👑</td><td class="n">🪰</td><td class="n">Points</td></tr>'
    : toadMode ? '<tr><td></td><td class="n">🤢 Infected</td><td class="n">🪰</td><td class="n"></td></tr>'
    : potatoMode ? '<tr><td></td><td class="n">❤️ Lives</td><td class="n">🪰</td><td class="n"></td></tr>'
    : stashMode ? '<tr><td></td><td class="n">🏠 Banked</td><td class="n">🪰 Carried</td><td class="n">Stolen</td></tr>'
    : '<tr><td></td><td class="n">🪰</td><td class="n">+Pts</td><td class="n">Total</td></tr>';
  for (const f of standings) {
    const win = winners.includes(f) ? ' class="win"' : '';
    html += rallyMode
      ? `<tr${win}${f.self ? '' : ' data-you'}><td><i style="background:${f.color}"></i>${f.name}</td><td class="n">${stOf(f).rlGates ?? 0}${stOf(f).rlDone ? ' 🏁' : ''}</td><td class="n">${f.bugs}</td><td class="n">${LilyRally.points(stOf(f))}</td></tr>`
      : stashMode
      ? `<tr${win}${f.self ? '' : ' data-you'}><td><i style="background:${STASH.colors[stOf(f).team]}"></i>${f.name}</td><td class="n">${stOf(f).banked ?? 0}</td><td class="n">${f.bugs}</td><td class="n">${stOf(f).stolen ?? 0}</td></tr>`
      : potatoMode
      ? `<tr${win}${f.self ? '' : ' data-you'}><td><i style="background:${f.color}"></i>${f.name}</td><td class="n">${stOf(f).out ? '💀' : HawkPotato.livesOf(stOf(f))}</td><td class="n">${f.bugs}</td><td class="n">${stOf(f).out ? '' : '🐸'}</td></tr>`
      : toadMode
      ? `<tr${win}${f.self ? '' : ' data-you'}><td><i style="background:${f.color}"></i>${f.name}</td><td class="n">${stOf(f).infections ?? 0}</td><td class="n">${f.bugs}</td><td class="n">${stOf(f).toad ? '🤢' : '🐸'}</td></tr>`
      : kingMode
      ? `<tr${win}${f.self ? '' : ' data-you'}><td><i style="background:${f.color}"></i>${f.name}</td><td class="n">${f.count - f.bugs}</td><td class="n">${f.bugs}</td><td class="n">${f.count}</td></tr>`
      : `<tr${win}${f.self ? '' : ' data-you'}><td><i style="background:${f.color}"></i>${f.name}</td><td class="n">${f.count}</td><td class="n">${gained.get(f) ? '+' + gained.get(f) : '–'}</td><td class="n">${f.points}</td></tr>`;
  }
  roTable.innerHTML = html;
  // Coins: 10 per bug, plus a bonus for 1st / 2nd / 3rd (ties share the higher place).
  const meRow = standings.find(f => !f.self);
  const roCoins = document.getElementById('roCoins');
  if (meRow) {
    const place = toadMode || potatoMode || stashMode || rallyMode ? meRow.place : standings.findIndex(o => o.count === meRow.count);
    const pay = rallyMode ? rallyPayout(frogState, standings.indexOf(meRow)) : stashMode ? stashPayout(frogState, winners.includes(meRow)) : roundPayout(kingMode ? Math.round(meRow.count / 2) : meRow.count, place); // King of the Pad: a point pays half a bug's coins (one round, a lot more points)
    const infections = toadMode ? (frogState.infections ?? 0) : 0, infCoins = infections * TOAD.infectionCoins; // Toad Plague: a bonus per infection
    const livesLeft = potatoMode ? HawkPotato.livesOf(frogState) : 0, lifeCoins = livesLeft * POTATO.lifeCoins; // Hawk-Potato: a bonus per life left
    const total = Math.round((pay.total + infCoins + lifeCoins) * matchSlot.mul); // the slot's rarity multiplier
    shop.earn(total);
    showerCoins(total);
    const placeName = ['1st', '2nd', '3rd'][place];
    const unit = kingMode ? 'point' : 'bug';
    roCoins.innerHTML = `+${total} 🪙<small>` + (rallyMode ? `${frogState.rlGates ?? 0} gate${frogState.rlGates === 1 ? '' : 's'} × ${RALLY.gateCoins}${frogState.rlDone ? ` · finished +${RALLY.finishCoins}` : ''} = ${pay.bugCoins}` + (pay.placeCoins ? ` · ${['1st', '2nd', '3rd'][standings.indexOf(meRow)]} place +${pay.placeCoins}` : '')
      : stashMode ? `${frogState.banked ?? 0} banked × ${STASH.bugCoins} = ${pay.bugCoins} · ${winners.includes(meRow) ? 'winning' : 'losing'} team +${pay.placeCoins}`
        : `${meRow.count} ${unit}${meRow.count === 1 ? '' : 's'} × ${kingMode ? 5 : 10} = ${pay.bugCoins}` + (pay.placeCoins ? ` · ${placeName} place +${pay.placeCoins}` : ''))
      + (infCoins ? ` · ${infections} infection${infections === 1 ? '' : 's'} +${infCoins}` : '')
      + (lifeCoins ? ` · ${livesLeft} ${livesLeft === 1 ? 'life' : 'lives'} +${lifeCoins}` : '')
      + (matchSlot.mul !== 1 ? ` · ${matchSlot.label} ×${matchSlot.mul}` : '') + ` · ${shop.coins.toLocaleString()} total</small>`;
  } else roCoins.textContent = '';
  // Achievements and the challenge link (single player): this round, then the match once it's decided.
  const decidedNow = matchDone && !matchShown;
  if (meRow && !exhibition) {
    matchBugs += meRow.count;
    achEv(t => t.roundEnd({ won: winners.includes(meRow), bugs: meRow.bugs ?? meRow.count, mode: matchMode }));
  }
  roChalEl.hidden = true;
  if (decidedNow && meRow) {
    const beat = !!activeChallenge && matchBugs > activeChallenge.bugs;
    achEv(t => t.matchEnd({ won: youIn(matchChamps) && meRow.points > 0, beatChallenge: beat })); // a 0-0 "share" is no win
    if (activeChallenge) {
      const who = activeChallenge.name ?? 'Your friend';
      const md = activeChallenge.result.mode;
      roChalEl.textContent = beat ? `⚔️ You beat ${who}'s ${scoreWord(md, activeChallenge.bugs)} with ${matchBugs}!`
        : matchBugs === activeChallenge.bugs ? `⚔️ Tied with ${who} at ${scoreWord(md, matchBugs)}. So close!`
        : `⚔️ ${who}'s ${scoreWord(md, activeChallenge.bugs)} stand. You got ${matchBugs}.`;
      roChalEl.classList.toggle('lost', !beat);
      roChalEl.hidden = false;
    }
    lastMatch = { result: matchRoll, bugs: matchBugs, count: setup.count, levels: [...setup.levels] };
  }
  btnChallenge.hidden = !(matchDone && lastMatch && net.role === 'offline' && !toadMode && !potatoMode && !stashMode && !rallyMode); // a challenge's score is bugs or crown points; the plague has neither
  btnNextRound.hidden = matchDone;
  btnNextRound.textContent = `Round ${roundNumber + 1}`;
  btnPlayAgain.hidden = !matchDone;
  btnRoMenu.hidden = !matchDone;

  playBuzzer();
  voices.clear();
  const decided = matchDone && !matchShown;
  voices.call(decided ? 'call-matchover' : 'call-roundover', { stale: 9 });
  const me = scoreFrogs.find(f => !f.self);
  const champs = decided ? matchChamps : winners;
  const youWon = champs.some(f => !f.self);
  const solo = champs.length === 1 ? champs[0] : null;
  if (!decided && solo) voices.call(`call-roundwin-${solo.self ? solo.self.def.name.toLowerCase() : 'player'}`, { stale: 9 });
  const margin = (me?.count ?? 0) - Math.max(0, ...standings.filter(f => f !== me).map(f => f.count));
  let res;
  const ate = me?.count ?? 0;
  if (winners.length === 0) res = 'result-nobody';
  else if (kingMode || toadMode || potatoMode || stashMode || rallyMode) res = youWon ? (champs.length > 1 ? 'result-tie' : 'result-matchwin') : solo ? `result-matchlose-${(solo.self?.def.name ?? solo.name).toLowerCase()}` : 'result-roundlose';
  else if (ate >= 100) res = 'result-retire'; // these two always land, win or lose
  else if (ate >= 50) res = 'result-bugpocalypse';
  else if (decided) res = youWon ? 'result-matchwin' : solo ? `result-matchlose-${(solo.self?.def.name ?? solo.name).toLowerCase()}` : 'result-roundlose';
  else if (youWon && champs.length > 1) res = 'result-tie';
  else if (youWon && ate >= 10 && Math.random() < 0.5) res = `result-haul${Math.floor(ate / 10) * 10}`; // a different line per ten bugs
  else if (youWon && margin >= 10 && Math.random() < 0.5) res = 'result-blowout';
  else if (Math.abs(margin) === 1 && Math.random() < 0.6) res = 'result-squeaker';
  else if (roundDeaths === 0 && Math.random() < 0.4) res = 'result-nodeaths';
  else if (roundDeaths >= 5 && Math.random() < 0.4) res = 'result-deaths';
  else res = youWon ? 'result-roundwin' : 'result-roundlose';
  if (!voices.has(res)) res = youWon ? 'result-roundwin' : 'result-roundlose';
  voices.call(res, { stale: 12 });
  // A winning rival gloats once the buzzer settles (match win beats round win).
  const gloater = (matchDone && !matchShown ? matchChamps : winners).find(f => f.self);
  const gloat = matchDone && !matchShown && matchChamps.includes(gloater) ? 'match' : 'round';
  if (matchDone) matchShown = true;
  if (gloater) voices.later(decided ? 12 : 8, () => barkFor(gloater.self, gloat, true)); // after the narrator
  buzzerEl.hidden = false;
  setTimeout(() => { buzzerEl.hidden = true; roundOverEl.hidden = false; }, BUZZER_FREEZE * 1000);
  if (net.role === 'client') { // only the host moves the match on
    btnNextRound.hidden = btnPlayAgain.hidden = true;
    document.getElementById('roSub').textContent += ' · waiting for the host…';
  }
}

let rallySeed = null;
/** Fresh pads for the mode: Lily Rally's are a race track round the outer ring, laid out from the course's seed (friends get it from the host). */
function layPads() {
  rallySeed = matchMode === 'rally' ? (net.role === 'client' ? 0 : LilyRally.newSeed()) : null;
  lilyPads.regenerate({ seed: padSeed, track: rallySeed === null ? null : LilyRally.track(rallySeed) });
}
/** Lily Rally start: bots on the grid round the start pad, everyone (and the camera) facing down the track. */
function lineUpRally() {
  const pad = lilyPads.pads[0]; // you on the start pad
  frogState.pos.set(pad.x, lilyPads.surfaceAt(0, pad.x, pad.z) + 0.05, pad.z);
  frogState.prevPos.copy(frogState.pos);
  frogState.vel.set(0, 0, 0);
  frogState.padIndex = -1; frogState.isAirborne = false; frogState.respawnDrop = false;
  rivals?.spawnAll(frogState); // the course is up now, so they drop in round the start line
  const h = rally.hoop(0);
  for (const b of rivals?.bots ?? []) b.yaw = Math.atan2(h.x - b.pos.x, h.z - b.pos.z);
  frogState.yaw = Math.atan2(h.x - frogState.pos.x, h.z - frogState.pos.z);
  const off = camera.position.clone().sub(controls.target);
  off.applyAxisAngle(_UP, frogState.yaw + Math.PI - Math.atan2(off.x, off.z));
  controls.target.copy(frogState.pos);
  camera.position.copy(frogState.pos).add(off);
}
/** Reset bugs, positions and pads for a fresh round (bug counts reset; match points kept). */
function startRound() {
  roundLeft = ROUND_SECONDS; roundOver = false; roundFrozen = false; shownSecond = -1; phaseIndex = -1;
  roundOverEl.hidden = true; buzzerEl.hidden = true;
  barks.clear(); leadHolder = null;
  sparkle?.reset(); clearAnnouncer(); rollSparkle();
  storm.reset(); if (rivals) rivals.dangerPad = -1;
  voiceRoundStart();
  roundLabelEl.textContent = exhibition ? 'R3*' : `R${roundNumber}`;
  achEv(t => t.roundStart());
  resetEruption(roundNumber);
  eatenKinds.length = 0;
  for (const id of [...powerUps.active.keys()]) powerUps.active.get(id).remaining = 0;
  layPads(); // fresh pads (sunk / ripped / swallowed ones back)
  whirlpool.reset();
  frogState.whirled = false;
  for (const b of rivals?.bots ?? []) b.whirled = false;
  if (frogController) { frogController.resetBugs(); frogController.setMass(frogController.baseMass); }
  bugCountEl.textContent = 0;
  frogState.padIndex = -1;
  frogState.deathX = null; // round start: back on the spawn pad
  stash.stop(); // Stash Smash: digestion back on (startModeRound starts the mode again)
  potato.stop(); // Hawk-Potato: frogs that went out last round come back before they're respawned (startModeRound starts it again)
  hunger.stop(); // Hungry: everyone back in with 3 lives
  payback.reset();
  respawnFrog();
  rivals?.reset(frogState);
  startModeRound();
  if (matchMode === 'rally') lineUpRally();
  if (twists.k.hunger > 0 && matchMode === 'classic') hunger.start(combatFrogs);
  updateScoreBoard(1);
  // Online: friends start the same round (fresh = match points were just reset).
  if (net.role === 'host') net.send({ t: 'round', n: roundNumber, ex: exhibition, fresh: scoreFrogs.every(f => f.points === 0) });
}
function newMatch() {
  roundNumber = 1; exhibition = false; matchDone = false; matchChamps = []; matchShown = false; matchBugs = 0;
  for (const f of scoreFrogs) f.points = 0;
  setPips();
  startRound();
}
btnNextRound.addEventListener('click', () => { roundNumber++; startRound(); });
btnPlayAgain.addEventListener('click', () => {
  if (net.role === 'client') return;
  roundOverEl.hidden = true;
  activeChallenge = null; // a rematch is a normal match: fresh roll, respins allowed
  // A new match: Pond Slots rolls again, a picked mode just restarts.
  withRules(() => {
    if (net.role === 'host') net.send({ t: 'twists', ids: twists.ids, mul: matchSlot.mul, label: matchSlot.label, mode: matchMode });
    newMatch();
  });
});
const btnRoMenu = document.getElementById('btnRoMenu');
btnRoMenu.addEventListener('click', () => location.assign(location.pathname)); // back to the title (drops debug ?skipTitle etc.)
roundLabelEl.textContent = 'R1';
// Debug: jump straight to round 1, 2 or 3 (Round tab buttons, or ?round=N on load).
function startAtRound(n) {
  roundNumber = n; exhibition = false; matchDone = false; matchChamps = []; matchShown = false;
  for (const f of scoreFrogs) f.points = 0;
  setPips();
  startRound();
}
for (const n of [1, 2, 3]) document.getElementById('btnStartR' + n)?.addEventListener('click', () => { if (net.role !== 'client') startAtRound(n); });
{
  const q = parseInt(new URLSearchParams(location.search).get('round'), 10);
  if (q >= 2 && q <= MATCH_ROUNDS) { roundNumber = q; roundLabelEl.textContent = `R${q}`; resetEruption(q); }
}

window.__round = {
  get speed() { return roundDebugSpeed; }, set speed(v) { roundDebugSpeed = v; },
  get left() { return roundLeft; }, set left(v) { roundLeft = v; },
  get number() { return roundNumber; },
  phases: ROUND_PHASES,
  onPhase(fn) { phaseListeners.push(fn); },
  onRoundEnd(fn) { roundEndListeners.push(fn); },
  end() { roundLeft = 0; },
  start: startAtRound,
  eruption: null,
};
window.__round.eruption = eruption;
// SPARKLEBUG: once per round, at a random moment. Classic: 0:45-1:00 elapsed; the party modes'
// longer rounds: 1:30-2:00. Golden Hour (twists.k.sparkleMul = 2) adds an earlier one.
const SPARKLE_WINDOWS = {
  classic: { one: [[45, 60]], two: [[20, 35], [45, 60]] },
  party: { one: [[90, 120]], two: [[45, 75], [110, 140]] },
};
const sparkleTimes = [];
let sparkleNext = 0;
function rollSparkle() {
  const wins = SPARKLE_WINDOWS[matchMode === 'classic' ? 'classic' : 'party'][twists.k.sparkleMul >= 2 ? 'two' : 'one'];
  sparkleTimes.length = 0;
  for (const [a, b] of wins) sparkleTimes.push(a + Math.random() * (b - a));
  sparkleNext = 0;
}
rollSparkle();
function sparkleClock(elapsed) {
  if (net.role === 'client' || tutorialOn || !sparkle || sparkleNext >= sparkleTimes.length || elapsed < sparkleTimes[sparkleNext]) return; // friends hear the host's call
  if (sparkle.alive || sparkle.pending >= 0) return; // the last one is still about: wait for it
  sparkleNext++;
  sparkleCall();
  sparkle.schedule();
  if (net.role === 'host') net.send({ t: 'fx', k: 'spc' });
}
function sparkleCall() {
  announce('SPARKLEBUG!', 'Land on its pad while it perches!', { rainbow: true, hold: 2.6 });
  voices.call('call-sparkle', { cut: true });
  voices.later(2.2, () => rivalsShout('sparkle', true)); // after his line
}

// --- Off-screen edge arrows: rivals, the hawk, and anything registered later (sparkle bugs) ---
// Pooled DOM; each frame only writes transforms/opacity, text only when the distance changes.
const edgeLayer = document.getElementById('edgeArrows');
const edgeTargets = []; // { pos: Vector3, color, label, active?: () => bool, el, tri, lbl, shownD, shown }
const _edgeV = new THREE.Vector3();
const EDGE_MARGIN = 34;
function addEdgeTarget(t) {
  const el = document.createElement('div');
  el.className = t.big ? 'edge-arrow big' : 'edge-arrow';
  el.innerHTML = `<div class="tri" style="background:${t.color}"></div><div class="lbl"></div>`;
  el.style.display = 'none';
  edgeLayer.appendChild(el);
  Object.assign(t, { el, tri: el.firstChild, lbl: el.lastChild, shownD: -1, shown: false });
  edgeTargets.push(t);
  return t;
}
const rallyNext = new THREE.Vector3(); // Lily Rally: where the edge arrow points (your next hoop)
function initEdgeArrows() {
  addEdgeTarget({ pos: king.pos, color: '#ffc93a', label: '👑', big: true, crown: true, active: () => king.active && king.pad >= 0 });
  addEdgeTarget({ pos: rallyNext, color: '#ffffff', label: '🏁', big: true, active: () => rally.active && rally.nextPos(frogState, rallyNext) != null }); // Lily Rally: your next hoop
  for (const t of [0, 1]) addEdgeTarget({ pos: stash.pos[t], color: STASH.colors[t], label: t === 0 ? '🏠' : '🏴', big: true, active: () => stash.active && stash.nests[t] >= 0 }); // Stash Smash nests (you're the first team)
  for (const b of rivals.bots) addEdgeTarget({ bot: b, pos: b.pos, color: b.def.tint, label: b.def.name[0], active: () => b.root.visible && (!b.eaten || b.netPuppet) });
}
function updateEdgeArrows() { // (each hawk adds its own arrow in makeHawk)
  const W = innerWidth, H = innerHeight, cx = W / 2, cy = H / 2;
  // A frozen storm is a whiteout: it hides far-off arrows the way fog does.
  const fogView = twists.k.fogView || (twists.k.frozen && twists.k.storm ? 25 : 0);
  for (const t of edgeTargets) {
    let show = !roundFrozen && (!t.active || t.active());
    // Fog: only frogs close by get an arrow, and the hawk none (its shadow is the warning).
    if (show && fogView > 0 && (t.hawk || (t.bot && Math.hypot(t.pos.x - frogState.pos.x, t.pos.z - frogState.pos.z) > fogView))) show = false;
    let dx = 0, dy = 0;
    if (show) {
      _edgeV.copy(t.pos).project(camera);
      const behind = _edgeV.z > 1;
      dx = behind ? -_edgeV.x : _edgeV.x; dy = behind ? -_edgeV.y : _edgeV.y;
      if (!behind && Math.abs(dx) < 1 && Math.abs(dy) < 1) show = false; // on screen
    }
    if (show !== t.shown) { t.shown = show; t.el.style.display = show ? '' : 'none'; }
    if (!show) continue;
    // Pixel direction from screen centre, pushed out to the inset edge rectangle.
    const px = dx * cx, py = -dy * cy;
    const m = t.big ? EDGE_MARGIN + 30 : EDGE_MARGIN;
    const s = Math.min((cx - m) / Math.max(Math.abs(px), 1e-4), (cy - m) / Math.max(Math.abs(py), 1e-4));
    const x = cx + px * s, y = cy + py * s;
    const ang = Math.atan2(py, px);
    const d = Math.round(Math.hypot(t.pos.x - frogState.pos.x, t.pos.z - frogState.pos.z));
    const k = Math.max(0.85, Math.min(1.3, 1.45 - d / 60)); // closer = bigger
    t.el.style.transform = `translate(${x}px,${y}px) scale(${k.toFixed(2)})`;
    t.tri.style.transform = `rotate(${ang}rad)`;
    // Label sits just inside the arrow, toward the screen centre.
    const lo = t.big ? 58 : 24;
    t.lbl.style.transform = `translate(${(-Math.cos(ang) * lo).toFixed(1)}px,${(-Math.sin(ang) * lo + 4).toFixed(1)}px)`;
    if (d !== t.shownD) { t.shownD = d; t.lbl.textContent = `${t.label} ${d}m`; }
  }
}

// --- Off-screen pad bubbles: the nearest landable pads within fling range, on the same edge layer ---
// Quieter than rival/hawk arrows: a small teal badge with a lily dot and a pale-green pointer.
// Always shown (faint) so you can plan the next hop while airborne; full strength while aiming.
const PAD_BUBBLES = 4, PAD_BUBBLE_MARGIN = 26;
const padBubbles = [];          // pooled: { el, ptr, pad, fade, x, y, ang, prox, init }
const _pbPick = new Array(PAD_BUBBLES).fill(null), _pbD = new Float64Array(PAD_BUBBLES);
function initPadBubbles() {
  for (let i = 0; i < PAD_BUBBLES; i++) {
    const el = document.createElement('div');
    el.className = 'edge-arrow pad-bubble';
    el.innerHTML = '<div class="ptr"></div><div class="badge"></div>';
    el.style.display = 'none';
    edgeLayer.appendChild(el);
    padBubbles.push({ el, ptr: el.firstChild, pad: null, fade: 0, x: 0, y: 0, ang: 0, prox: 0, init: false, vis: false });
  }
}
// Full-pull hop length with current sliders and the fire bonus when it's active.
function maxFlingRange() {
  const slider = parseFloat(document.getElementById('flingPower').value) / 2.2;
  const loft = parseFloat(document.getElementById('arcLoft').value) / 0.7;
  return FLING.maxSpeed * FLING.airtimeMax * loft * slider * (frogState.flingMul ?? 1) * (powerUps.active.has('fire') ? 1.3 : 1);
}
const padUsable = (p) => !p.sinking && p.ripT <= 0 && p.underTimer <= 0 && !p.swallowed && p.shrink > 0.5;
// Off-screen test with hysteresis (NDC, pad radius included) so a bubble never flickers at the edge.
function padOffscreen(p, wasShown) {
  _edgeV.set(p.x, pond.waterLevel, p.z).project(camera);
  if (_edgeV.z > 1) return true;
  const pad = 1 + (wasShown ? 0 : 0.06);
  return Math.abs(_edgeV.x) > pad || Math.abs(_edgeV.y) > pad;
}
let _pbLast = performance.now();
function updatePadBubbles() {
  if (!padBubbles.length) initPadBubbles();
  const now = performance.now(), dt = Math.min(0.1, (now - _pbLast) / 1000); _pbLast = now;
  const fx = frogState.pos.x, fz = frogState.pos.z;
  const range = maxFlingRange(), reach = range; // only pads a full-power jump can land on
  const aiming = frogState.isPulling;
  // Pick the nearest usable off-screen pads in reach (fixed arrays, insertion sort, no allocation).
  let n = 0;
  if (!roundFrozen && !frogState.inWater) {
    const pads = lilyPads.pads, cur = frogState.isPulling ? frogState.launchPad : frogState.padIndex;
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (i === cur || !padUsable(p)) continue;
      const dx = p.x - fx, dz = p.z - fz, d = Math.sqrt(dx * dx + dz * dz) - p.r;
      if (d > reach || (n === PAD_BUBBLES && d >= _pbD[n - 1])) continue;
      let wasShown = false;
      for (const b of padBubbles) if (b.pad === p && b.fade > 0) { wasShown = true; break; }
      if (!padOffscreen(p, wasShown)) continue;
      let j = Math.min(n, PAD_BUBBLES - 1);
      while (j > 0 && _pbD[j - 1] > d) { _pbD[j] = _pbD[j - 1]; _pbPick[j] = _pbPick[j - 1]; j--; }
      _pbD[j] = d; _pbPick[j] = p; if (n < PAD_BUBBLES) n++;
    }
  }
  // Slots keep their pad while it stays picked; freed slots fade out before taking a new pad.
  for (const b of padBubbles) {
    let keep = false;
    if (b.pad) for (let k = 0; k < n; k++) if (_pbPick[k] === b.pad) { keep = true; _pbPick[k] = null; break; }
    if (!keep) { b.fade = Math.max(0, b.fade - dt / 0.3); if (b.fade === 0) { b.pad = null; b.init = false; } }
  }
  for (let k = 0; k < n; k++) {
    if (!_pbPick[k]) continue;
    for (const b of padBubbles) if (!b.pad) { b.pad = _pbPick[k]; b.fade = 0; break; }
    _pbPick[k] = null;
  }
  const W = innerWidth, H = innerHeight, cx = W / 2, cy = H / 2;
  const sm = 1 - Math.exp(-dt * 14);
  for (const b of padBubbles) {
    const p = b.pad;
    const show = !!p;
    if (p) {
      if (padUsable(p) && !roundFrozen) b.fade = Math.min(1, b.fade + dt / 0.3);
      _edgeV.set(p.x, pond.waterLevel, p.z).project(camera);
      const behind = _edgeV.z > 1;
      const px = (behind ? -_edgeV.x : _edgeV.x) * cx, py = -(behind ? -_edgeV.y : _edgeV.y) * cy;
      const s = Math.min((cx - PAD_BUBBLE_MARGIN) / Math.max(Math.abs(px), 1e-4), (cy - PAD_BUBBLE_MARGIN) / Math.max(Math.abs(py), 1e-4));
      const tx = cx + px * s, ty = cy + py * s, ta = Math.atan2(py, px);
      const d = Math.hypot(p.x - fx, p.z - fz) - p.r;
      const tp = Math.max(0, Math.min(1, 1.3 - d / range)); // 1 = an easy hop, 0 = out of reach
      if (!b.init) { b.x = tx; b.y = ty; b.ang = ta; b.prox = tp; b.init = true; }
      else {
        b.x += (tx - b.x) * sm; b.y += (ty - b.y) * sm; b.prox += (tp - b.prox) * sm;
        b.ang += Math.atan2(Math.sin(ta - b.ang), Math.cos(ta - b.ang)) * sm;
      }
    }
    const vis = show && b.fade > 0.01;
    if (vis !== b.vis) { b.vis = vis; b.el.style.display = vis ? '' : 'none'; }
    if (!vis) continue;
    const k = 0.6 + 0.4 * b.prox;
    b.el.style.transform = `translate(${b.x.toFixed(1)}px,${b.y.toFixed(1)}px) scale(${k.toFixed(2)})`;
    b.el.style.opacity = (b.fade * (0.25 + 0.6 * b.prox) * (aiming ? 1 : 0.6)).toFixed(2);
    b.ptr.style.transform = `rotate(${b.ang.toFixed(3)}rad)`;
  }
}
window.__addEdgeTarget = addEdgeTarget; // e.g. sparkle bug: { pos, color: '#7dff6a', label: '✨', active }


// --- Rival barks (voiced one-liners + speech bubble) ---
const barks = new Barks(camera);
const voices = new Voices();
window.__voices = voices; // debug: __voices.cur.key is the line playing
barks.voices = voices;
window.__voices = voices;
const rivalSpeakers = [];
function initBarks() {
  for (const b of rivals.bots) {
    b.speaker = { bot: b, name: b.def.name, pos: b.pos, tint: b.def.tint, visible: () => b.root.visible && !b.eaten && !b.inWater };
    rivalSpeakers.push(b.speaker);
  }
  rivals.onBark = (bot, event) => { if (!roundFrozen) barkFor(bot, event); };
}
function barkFor(bot, event, force = false) {
  if (event === 'drown' && frogBurn.lava) event = 'lava'; // falling in lava burns: no "water" lines
  return bot?.speaker ? barks.say(bot.speaker, event, force) : false;
}
/** Some rival on the pond reacts to a hazard/event (not while the round is frozen). */
function rivalsShout(event, force = false) { if (!roundFrozen && rivalSpeakers.length) barks.sayAny(rivalSpeakers, event, force); }
window.__barks = barks;

// --- Title screen: holds the round until Play ---
const titleEl = document.getElementById('title');
if (new URLSearchParams(location.search).has('skipTitle')) titleEl.hidden = true;
else { roundOver = true; roundFrozen = true; }
// The menu pond is drawn instead of the game until the first match starts (MenuScene.js).
const menu = titleEl.hidden ? null : new MenuScene({
  renderer, titleEl, loadGlb: (url) => makeLoader().loadAsync(url),
  restoreTheme: () => applyTheme(theme, themeTargets), onSplash: waterSplash,
});
window.__menu = menu;
// Title screen: the Documentarian muses every ~22 s while it's up (audio starts on the first click/key).
let titleVoiceT = null, titleShownAt = performance.now();
// It keeps running for the whole session and muses about whichever menu is up: settings,
// the online lobby, the match-over screen, or the title (nothing during play).
function menuVoiceKey() {
  if (!settingsEl.hidden) return 'settings';
  if (!onlineEl.hidden && !onlineLobbyEl.hidden) return 'lobby';
  if (roundOver && !btnPlayAgain.hidden) return 'finish';
  if (!titleEl.hidden) {
    const waited = (performance.now() - titleShownAt) / 1000;
    return waited > 60 && Math.random() < 0.5 ? 'titlewait' : 'title';
  }
  return null;
}
// The first line on landing is a welcome (sometimes a "welcome back" once you've been greeted before).
let welcomed = false;
function welcomeKey() {
  welcomed = true;
  let back = false;
  try { back = localStorage.getItem('welcomed') === '1'; localStorage.setItem('welcomed', '1'); } catch { /* storage blocked */ }
  return back && Math.random() < 0.5 ? 'welcomeback' : 'welcome'; // only 2 "back" takes: mix in the rest
}
function titleVoiceTick() {
  titleVoiceT = setTimeout(titleVoiceTick, 20000 + Math.random() * 8000);
  let key = menuVoiceKey();
  if (key === 'title' && !welcomed) key = welcomeKey();
  if (key && !voices.talking()) voices.quip(key, { force: true });
}
function startTitleVoice() {
  if (titleVoiceT || titleEl.hidden) return;
  unlockAudio();
  titleVoiceT = setTimeout(titleVoiceTick, 1500);
}
function stopTitleVoice() { clearTimeout(titleVoiceT); titleVoiceT = null; }
if (!titleEl.hidden) for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, startTitleVoice, { once: true });
// --- Shop (title screen) ---
let playerOutfit = null;
let hatKit = null, rivalSkinsReady = null; // online friends' looks go on rival bodies once these are in
const shopEl = document.getElementById('shop');
initShopCoin(document.getElementById('shopCoin')); bakeCoinSprite();
initShopUI({
  el: shopEl, grid: document.getElementById('shopGrid'),
  coinEls: document.querySelectorAll('.coin-count'), tabs: shopEl.querySelectorAll('[data-tab]'),
  onClose: () => { shopEl.hidden = true; titleEl.hidden = false; },
  preview: {
    open(canvas, outfit) { shopPreview.canvas = canvas; shopPreview.ctx ??= canvas.getContext('2d'); shopPreview.t0 = performance.now(); playerOutfit?.preview(outfit); },
    close() { shopPreview.canvas = null; playerOutfit?.preview(null); },
  },
});
document.getElementById('btnShop').addEventListener('click', () => { titleEl.hidden = true; shopEl.hidden = false; });
window.__shop = shop;
document.getElementById('btnCoins1000').addEventListener('click', () => { shop.earn(1000); showerCoins(1000); }); // debug
// --- Achievements and the trophy shelf (Achievements.js, TrophyShelf.js) ---
// Single player only: online, the host decides most events and a friend's game never sees them.
const achievements = new AchievementTracker();
window.__achievements = achievements;
/** Feed the tracker (skipped online). */
function achEv(fn) { if (net.role === 'offline' && !tutorialOn) fn(achievements); }
const trophiesEl = document.getElementById('trophies');
const trophyShelf = new TrophyShelf({ tracker: achievements, el: trophiesEl, loadGlb: (url) => makeLoader().loadAsync(url) });
const trophyNEl = document.getElementById('trophyN');
const showTrophyCount = () => { trophyNEl.textContent = `${achievements.count}/${ACHIEVEMENTS.length}`; };
showTrophyCount();
achievements.onUnlock = (a) => {
  const r = a.reward;
  if (r?.coins) shop.earn(r.coins);
  if (r?.hat || r?.skin) shop.grant(r.hat ?? r.skin);
  trophyShelf.toast(a);
  achievementChime();
  voices.call('ach-' + a.id); // plays once its take is recorded (text in Achievements.js `say`)
  showTrophyCount();
};
document.getElementById('btnTrophies').addEventListener('click', () => { titleEl.hidden = true; trophyShelf.open(); });
trophiesEl.querySelector('[data-close]').addEventListener('click', () => { trophyShelf.close(); titleEl.hidden = false; });
setTimeout(() => trophyShelf.warm(), 4000); // trophy pictures ready before the first toast
// Debug tab: try the toast, wipe progress.
document.getElementById('btnAchToast')?.addEventListener('click', () => {
  const sel = document.getElementById('debugAch');
  const a = achievementById(sel?.value) ?? ACHIEVEMENTS[0];
  if (!achievements.unlock(a.id)) trophyShelf.toast(a); // already earned: just show it
});
document.getElementById('btnAchReset')?.addEventListener('click', () => { achievements.reset(); showTrophyCount(); });
{ const sel = document.getElementById('debugAch'); if (sel) sel.innerHTML = ACHIEVEMENTS.map(a => `<option value="${a.id}">${a.name}</option>`).join(''); }

// --- Challenge link (Challenge.js): send one after a match, or play a friend's ---
const chalEl = document.getElementById('challenge');
const chalSendEl = document.getElementById('challengeSend');
const chalNameEl = document.getElementById('chalName');
const chalNoteEl = document.getElementById('chalSendNote');
const chalLinkEl = document.getElementById('chalLink');
const incomingChallenge = readChallenge();
const dropChallengeQuery = () => history.replaceState(null, '', location.pathname); // a reload starts clean
if (incomingChallenge && !titleEl.hidden) {
  const c = incomingChallenge;
  document.getElementById('chalHead').textContent = `Beat ${c.name ?? 'your friend'}'s ${scoreWord(c.result.mode, c.bugs)}`;
  document.getElementById('chalRules').textContent = `on ${comboName(c.result)} · vs ${rivalsLine(c)}`;
  titleEl.hidden = true;
  chalEl.hidden = false;
} else if (incomingChallenge) dropChallengeQuery();
document.getElementById('btnChalSkip').addEventListener('click', () => { chalEl.hidden = true; titleEl.hidden = false; dropChallengeQuery(); });
document.getElementById('btnChalAccept').addEventListener('click', () => {
  if (!rivals || !incomingChallenge) return; // frogs still loading
  const c = incomingChallenge;
  unlockAudio(); stopTitleVoice();
  dropChallengeQuery();
  chalEl.hidden = true;
  // The friend's line-up for this match only (Round Setup keeps the player's own saved choice).
  setup.count = c.count; setup.levels = [...c.levels];
  activeChallenge = c;
  startFirstMatch(c);
});
btnChallenge.addEventListener('click', () => {
  if (!lastMatch) return;
  document.getElementById('chalSendHead').textContent = `${scoreWord(lastMatch.result.mode, lastMatch.bugs)} on ${comboName(lastMatch.result)}`;
  chalNameEl.value = savedFrogName();
  chalNoteEl.textContent = 'Shares the link, or copies it.';
  chalLinkEl.hidden = true;
  chalSendEl.hidden = false;
});
document.getElementById('btnChalClose').addEventListener('click', () => { chalSendEl.hidden = true; });
document.getElementById('btnChalSend').addEventListener('click', async () => {
  if (!lastMatch) return;
  const url = challengeUrl({ ...lastMatch, name: chalNameEl.value });
  window.__lastChallengeUrl = url;
  const text = `🐸 Beat my ${scoreWord(lastMatch.result.mode, lastMatch.bugs)} on ${comboName(lastMatch.result)} in Fling Frog Frenzy!`;
  const how = await shareChallenge(url, text);
  chalNoteEl.textContent = how === 'copied' ? 'Link copied! Paste it to a friend.' : how === 'shared' ? 'Sent!'
    : how === 'cancelled' ? 'Shares the link, or copies it.' : 'Couldn\'t copy it for you. Copy the link above.';
  chalLinkEl.hidden = how !== 'failed';
  if (how === 'failed') { chalLinkEl.value = url; chalLinkEl.focus(); chalLinkEl.select(); }
});
chalNameEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') document.getElementById('btnChalSend').click(); e.stopPropagation(); });

const settingsEl = document.getElementById('settings');
const openSettings = (open, mode = 'settings') => {
  settingsEl.hidden = !open;
  if (open) {
    settingsEl.dataset.mode = mode;
    document.getElementById('btnTutReplay').hidden = titleEl.hidden; // only from the menu, not mid-match
    document.getElementById('settingsTitle').textContent = mode === 'help' ? 'Help' : 'Settings';
    const first = settingsEl.querySelector(`.stab[data-mode="${mode}"]`);
    if (first) first.click();
  }
  if (open && titleVoiceT && Math.random() < 0.6) voices.later(1.2, () => { if (!settingsEl.hidden) voices.quip('settings', { force: true }); });
};
for (const input of document.querySelectorAll('#volSliders input')) {
  const kind = input.dataset.vol, out = input.nextElementSibling;
  const show = () => { out.textContent = input.value + '%'; input.style.setProperty('--pct', input.value + '%'); };
  input.value = Math.round(getVolume(kind) * 100); show();
  input.addEventListener('input', () => { setVolume(kind, input.value / 100); show(); });
}
document.getElementById('btnSettings').addEventListener('click', () => openSettings(true));
document.getElementById('btnHelp').addEventListener('click', () => openSettings(true, 'help'));
document.getElementById('btnSettingsClose').addEventListener('click', () => openSettings(false));
document.getElementById('btnSettingsBack').addEventListener('click', () => openSettings(false));
settingsEl.addEventListener('click', (e) => { if (e.target === settingsEl) openSettings(false); });
// Menu screens closed by Esc or a ✕ in the card's top-right corner, both doing what Back does.
const MENU_BACKS = [['shop', '#shop [data-close]'], ['trophies', '#trophies [data-close]'], ['challenge', '#btnChalSkip'], ['challengeSend', '#btnChalClose'],
  ['tutorialAsk', '#btnTutNo'], ['setup', '#btnSetupBack'], ['online', '#btnOnlineBack']];
for (const [id, back] of MENU_BACKS) {
  const x = document.createElement('button');
  x.className = 'settings-close'; x.textContent = '✕'; x.title = 'Close (Esc)';
  x.addEventListener('click', () => document.querySelector(back).click());
  document.querySelector(`#${id} > div`).appendChild(x);
}
// --- Pause menu (Esc) ---
const pauseEl = document.getElementById('pause');
const setPaused = (p) => {
  gamePaused = p; pauseEl.hidden = !p;
  sendHostAway();
  if (p) { voices.clear(); voices.later(0.6, () => { if (gamePaused) voices.quip('pause', { force: true }); }); }
};
document.getElementById('btnResume').addEventListener('click', () => setPaused(false));
// Touch screens have no Esc: the ☰ by the round timer opens the same menu.
document.getElementById('touchMenu').addEventListener('click', () => { if (titleEl.hidden && !roundOver) setPaused(true); });
document.getElementById('btnPauseSettings').addEventListener('click', () => openSettings(true));
document.getElementById('btnPauseHelp').addEventListener('click', () => openSettings(true, 'help'));
document.getElementById('btnQuit').addEventListener('click', () => location.reload());
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!settingsEl.hidden) { openSettings(false); return; }
  // Menu screens: Esc does what their Back button does.
  for (const [id, back] of MENU_BACKS) {
    if (!document.getElementById(id).hidden) { document.querySelector(back).click(); return; }
  }
  if (titleEl.hidden && !roundOver) setPaused(!gamePaused);
});
document.querySelectorAll('.stab').forEach((t) => t.addEventListener('click', () => {
  document.querySelectorAll('.stab').forEach((x) => x.classList.toggle('active', x === t));
  document.querySelectorAll('.spanel').forEach((p) => p.classList.toggle('active', p.dataset.spanel === t.dataset.stab));
}));
// --- Round setup: how many rivals, and each one's skill level (Play → setup → Start) ---
// TODO(later): round length and number of rounds belong on this screen too.
const setupEl = document.getElementById('setup');
const SETUP_KEY = 'fff.roundSetup';
const setup = (() => {
  const d = { count: 3, levels: RIVAL_DEFS.map(() => 'normal'), mode: 'classic', v: 2 };
  try {
    const v = JSON.parse(localStorage.getItem(SETUP_KEY));
    // Saves from before Classic was the default hold 'random' whether or not it was ever picked.
    if (v) { if (v.v !== 2 && v.mode === 'random') delete v.mode; Object.assign(d, v, { v: 2 }); }
  } catch {}
  d.count = Math.min(Math.max(d.count | 0, 3), RIVAL_DEFS.length);
  if (!['random', ...MODES.map(m => m.id)].includes(d.mode)) d.mode = 'classic';
  delete d.twists; // older saves picked twists on Round Setup; the slot always rolls them now
  return d;
})();
const saveSetup = () => { try { localStorage.setItem(SETUP_KEY, JSON.stringify(setup)); } catch { /* storage blocked */ } };
/**
 * Round tab modifier chips (skies and twists): toggle the live set mid-match (testing only; a regular match always
 * rolls its rules on the slot). Online, only the host's set counts.
 */
const SKY_ICON = { night: '🌙', fog: '🌫️', wind: '💨', storm: '⛈️', electricStorm: '⚡', goldenHour: '🌅', bloodMoon: '🩸' };
function renderTwistChips(el, kind) {
  if (!el) return;
  const on = twists.ids;
  el.innerHTML = '';
  for (const t of MODIFIERS.filter(m => (m.kind === 'sky') === (kind === 'sky'))) {
    const b = document.createElement('button');
    const isOn = on.includes(t.id);
    b.textContent = (t.kind === 'sky' ? partsOf(t.id).map(p => SKY_ICON[p]).join('') + ' ' : '') + t.name;
    b.title = `${t.blurb} (${RARITY[t.rarity].label})`;
    b.className = t.rarity;
    b.classList.toggle('on', isOn);
    b.classList.toggle('blocked', !isOn && clashes(t.id, on));
    b.onclick = () => {
      if (net.role === 'client') return; // the host picks the twists
      twists.toggle(t.id);
      if (net.role === 'host') net.send({ t: 'twists', ids: twists.ids });
    };
    el.appendChild(b);
  }
}
function renderTwistPickers() {
  renderTwistChips(document.getElementById('debugSkies'), 'sky');
  renderTwistChips(document.getElementById('debugTwists'), 'twist');
}
/** Mode picker (Round Setup and the host's lobby): Pond Slots ('random'), or one mode played plain. */
function renderModePicker(id, redraw) {
  const modeEl = document.getElementById(id);
  modeEl.innerHTML = '';
  for (const [mode, label] of [['random', '🎰 Pond Slots'], ...MODES.map(m => [m.id, m.name])]) {
    const b = document.createElement('button');
    b.textContent = label; b.classList.toggle('on', setup.mode === mode);
    b.onclick = () => { setup.mode = mode; redraw(); };
    modeEl.appendChild(b);
  }
  document.getElementById(id + 'Note').textContent = setup.mode === 'random'
    ? 'The slot rolls a mode, sky and twist. Rarer rolls pay more coins.'
    : setup.mode === 'classic' ? '3 rounds, lava in round 3. No slot: coins ×1, no jackpot combos.'
    : 'Just the mode: no sky or twist, coins ×1, no jackpot combos.';
}
function renderSetup() {
  renderModePicker('setupMode', renderSetup);
  const countEl = document.getElementById('setupCount');
  countEl.innerHTML = '';
  for (let n = 3; n <= RIVAL_DEFS.length; n++) {
    const b = document.createElement('button');
    b.textContent = `${n} bots`; b.classList.toggle('on', n === setup.count);
    b.onclick = () => { setup.count = n; renderSetup(); };
    countEl.appendChild(b);
  }
  const botsEl = document.getElementById('setupBots');
  botsEl.innerHTML = '';
  RIVAL_DEFS.slice(0, setup.count).forEach((def, i) => {
    const row = document.createElement('div');
    row.className = 'setup-bot'; row.style.setProperty('--tint', def.tint);
    row.innerHTML = `<span class="setup-who"><img src="rivals/${def.name.toLowerCase()}.svg" alt=""><span><b>${def.name}</b><small>${def.title}</small></span></span><span class="seg"></span>`;
    const seg = row.querySelector('.seg');
    for (const [key, lv] of Object.entries(SKILL_LEVELS)) {
      const b = document.createElement('button');
      b.textContent = lv.label; b.classList.toggle('on', setup.levels[i] === key);
      b.onclick = () => { setup.levels[i] = key; renderSetup(); };
      seg.appendChild(b);
    }
    botsEl.appendChild(row);
  });
  renderTwistPickers();
}
/** Drop the unused rivals from every per-frog list (once per page: Quit reloads). */
function applyRoster() {
  const keep = rivals.bots.slice(0, setup.count);
  const gone = new Set(rivals.bots.slice(setup.count));
  rivals.setRoster(setup.count, setup.levels);
  const drop = (arr, isGone) => { for (let i = arr.length - 1; i >= 0; i--) if (isGone(arr[i])) arr.splice(i, 1); };
  drop(combatFrogs, f => gone.has(f.state));
  drop(scoreFrogs, f => { const g = gone.has(f.self); if (g) f.row?.remove(); return g; });
  drop(edgeTargets, t => { const g = t.bot && gone.has(t.bot); if (g) t.el.remove(); return g; });
  drop(rivalSpeakers, sp => gone.has(sp.bot));
  window.__roster = keep.map(b => `${b.name}:${b.level}`);
  sky.refreshGlow(); // new frogs and their eyes join the night glow
}
document.getElementById('btnPlay').addEventListener('click', () => {
  unlockAudio();
  const open = () => { titleEl.hidden = true; if (tutorialSeen()) openSetup(); else tutorialAskEl.hidden = false; };
  if (menu) menu.leapThen(open); else open();
});
document.getElementById('btnSetupBack').addEventListener('click', () => { setupEl.hidden = true; titleEl.hidden = false; });
const openSetup = () => { titleEl.hidden = true; renderSetup(); setupEl.hidden = false; };
// --- Tutorial (Tutorial.js): offered on the first Play, replayable from Help ---
const tutorialAskEl = document.getElementById('tutorialAsk');
const tutorial = new Tutorial({
  scene, lilyPads,
  frog: () => frogState, fc: () => frogController, bugs: () => bugs, rivals: () => rivals,
  addArrow: addEdgeTarget,
  startPractice() { // both bellies empty, then the clock runs
    frogController.resetBugs(); frogController.setMass(frogController.baseMass); updateBugCounter();
    for (const b of rivals.bots) { b.fc.resetBugs(); b.fc.setMass(b.fc.baseMass); }
    updateScoreBoard(1);
    ROUND_SECONDS = TUTORIAL.practiceSeconds; roundLeft = ROUND_SECONDS; shownSecond = -1;
    roundLabelEl.textContent = '🎓';
    document.body.classList.add('tutorial-timed');
  },
});
window.__tutorial = tutorial;
function endPractice() {
  roundOver = true; roundFrozen = true;
  tutorial.finish(frogController.bugsEaten, rivals.bots[0].fc.bugsEaten);
}
/** A match of its own (Quit and the end both reload): you and a sitting Brutus on a calm pond. */
function startTutorial() {
  if (!rivals || !bugs) return; // still loading
  unlockAudio(); stopTitleVoice();
  markTutorialSeen();
  tutorialAskEl.hidden = true; titleEl.hidden = true;
  tutorialOn = true;
  setup.count = 1; setup.levels = ['easy']; // this page only: never saved
  menu?.stop();
  setMatchMode('classic'); twists.set([]); setMatchSlot(null);
  applyRoster();
  layPads();
  rivals.bots[0].dummy = true;
  rivals.reset(frogState);
  startModeRound();
  syncHunters();
  roundLeft = ROUND_SECONDS; shownSecond = -1; roundOver = false; roundFrozen = false;
  tutorial.start();
}
/** Done or skipped: a clean page, straight on to Round Setup. */
function leaveTutorial() {
  try { sessionStorage.setItem('fff.openSetup', '1'); } catch { /* storage blocked */ }
  location.assign(location.pathname);
}
document.getElementById('btnTutYes').addEventListener('click', startTutorial);
document.getElementById('btnTutNo').addEventListener('click', () => { markTutorialSeen(); tutorialAskEl.hidden = true; openSetup(); });
document.getElementById('btnTutReplay').addEventListener('click', () => { openSettings(false); startTutorial(); });
document.getElementById('coachSkip').addEventListener('click', leaveTutorial);
document.getElementById('coachDone').addEventListener('click', leaveTutorial);
try {
  if (sessionStorage.getItem('fff.openSetup')) { sessionStorage.removeItem('fff.openSetup'); openSetup(); }
} catch { /* storage blocked */ }
/** The first match of the page: settle its rules, then drop the frogs in (Round Setup Start, or a challenge). */
function startFirstMatch(challenge) {
  withRules(() => {
    menu?.stop();
    applyRoster();
    layPads();
    rivals.reset(frogState);
    startModeRound();
    if (matchMode === 'rally') lineUpRally();
    roundLeft = ROUND_SECONDS; shownSecond = -1; roundOver = false; roundFrozen = false;
    rollSparkle();
    voiceRoundStart();
  }, challenge);
}
document.getElementById('btnSetupStart').addEventListener('click', () => {
  if (!rivals) return; // frogs still loading
  saveSetup();
  setupEl.hidden = true;
  startFirstMatch();
});

// --- Pond slot machine (Slot.js rules, SlotUI.js face) ---
// Rolled once per match, before round 1 (Play again rolls a new one). A mode picked on Round
// Setup skips the slot: no modifiers, ×1. Online, the host pulls the lever and friends watch the
// same reels ('slot'), then get the twists and multiplier with 'start'.
const slotState = new SlotState();
const slotUI = new SlotUI();
window.__slot = { state: slotState, ui: slotUI };
// A named combo landed (host or friend): save it for achievements, and the narrator reads it out
// once its take is recorded ('jp-<id>' in voiceLines.js; until then voices.call is a no-op).
slotUI.onJackpot = (jp) => {
  recordJackpot(jp.id); voices.call('jp-' + jp.id, { cut: true });
  achEv(t => t.jackpot(Object.keys(landedJackpots()).length));
};
// Debug: make the next slot pull land on a chosen jackpot.
{
  const sel = document.getElementById('debugJackpot'), btn = document.getElementById('btnRigJackpot');
  if (sel && btn) {
    sel.innerHTML = JACKPOTS.map(j => `<option value="${j.id}">${j.name}</option>`).join('');
    btn.addEventListener('click', () => {
      const j = jackpotById(sel.value);
      if (!j) return;
      slotState.rigNext({ sky: j.sky, twist: j.twist });
      btn.textContent = `Next pull: ${j.name} ✓`;
      setTimeout(() => { btn.textContent = 'Rig next pull'; }, 2500);
    });
  }
}
const matchSlot = { mul: 1, label: null };
function setMatchSlot(result) {
  const p = result ? payoutOf(result) : null;
  matchSlot.mul = p ? p.payout : 1;
  matchSlot.label = p ? p.label : null;
}
/** Turn a result (a slot roll, or a plain mode) into this match's rules. */
function applyRules(r) {
  twists.set(twistIdsOf(r)); setMatchSlot(r); setMatchMode(r.mode);
  matchRoll = { mode: r.mode, sky: r.sky, twist: r.twist }; matchBugs = 0; lastMatch = null;
  const lv = setup.levels.slice(0, setup.count);
  achEv(t => t.matchStart({ sky: r.sky, twist: r.twist, jackpot: payoutOf(r).jackpot?.id ?? null, allBrutal: lv.length >= 3 && lv.every(l => l === 'brutal') }));
}
/**
 * Settle this match's rules, then `go()`. A picked mode (or a plain challenge) starts at once;
 * Pond Slots, or a challenge made on a slot roll, goes through the machine first.
 */
function withRules(go, challenge = null) {
  const fixed = challenge ? challenge.result : setup.mode === 'random' ? null : plainResult(setup.mode);
  if (fixed && !fixed.twist) { applyRules(fixed); go(); return; }
  setModeLock(fixed?.mode ?? null);
  if (fixed) slotState.rigNext({ sky: fixed.sky, twist: fixed.twist });
  const noRespin = !!challenge;
  slotUI.open({
    state: slotState,
    noRespin,
    coins: () => shop.coins,
    charge: (n) => shop.spend(n),
    onResult: (r, hold) => { if (net.role === 'host') net.send({ t: 'slot', r, hold }); },
    onPlay: (r) => { applyRules(r); go(); },
  });
}

// --- Online play (Play with friends) ---
// The host runs the game. Each friend takes a rival's seat (seat 1 = first rival...) and moves
// that frog on their own screen, so flings never wait on the network: their game reports the
// frog's state ~30x a second ('me') and the host follows it (Rivals.remoteState). The host
// still decides everything shared: pads, bugs (friends send 'eat' claims), the sparklebug
// ('spk' claims), stomps and hazards. When a hazard takes a friend's frog the host holds it
// ('you' held) until it has respawned and landed ('you' free), then hands it back.
// The host sends snapshots 20x a second; friends draw everyone else from them.
const net = new Net();
window.__net = net;
const onlineEl = document.getElementById('online');
const onlinePickEl = document.getElementById('onlinePick');
const onlineLobbyEl = document.getElementById('onlineLobby');
const onlineMsgEl = document.getElementById('onlineMsg');
const onlineStartBtn = document.getElementById('btnOnlineStart');
const joinCodeEl = document.getElementById('joinCode');
const SNAP_INTERVAL = 1 / 20;
let snapTimer = 0, netMatchStarted = false;

const onlineMsg = (t) => { onlineMsgEl.textContent = t || ''; };
function showLobby() {
  onlinePickEl.hidden = true;
  onlineLobbyEl.hidden = false;
  document.getElementById('onlineCode').textContent = net.code;
  onlineStartBtn.hidden = net.role !== 'host';
  document.getElementById('onlineModePick').hidden = net.role !== 'host';
  renderLobbyMode();
  document.getElementById('onlineHint').textContent = net.role === 'host'
    ? 'Share the code. Empty seats are filled by rival bots.' : 'Waiting for the host to start…';
  renderLobbyPlayers();
}
function renderLobbyMode() {
  renderModePicker('onlineMode', () => { saveSetup(); renderLobbyMode(); });
}
// Names and looks: each player sends theirs ('prof': name, skin, hat) to the host, which keeps
// the list and sends it to everyone ('profs', with how many frogs the match will have).
let myName = savedFrogName();
const profiles = {}; // host seat -> { name, skin, hat }
let netCount = Math.min(Math.max(setup.count, 3), RIVAL_DEFS.length); // rivals (bots + friends) the host picked
const myProfile = () => ({ name: myName, skin: shop.skin, hat: shop.hat });
const cleanProf = (m) => ({ name: String(m?.name ?? '').slice(0, 16) || 'Frog',
  skin: typeof m?.skin === 'string' ? m.skin : 'classic', hat: typeof m?.hat === 'string' ? m.hat : null });
function sendProfile() {
  if (net.role === 'host') sendProfiles();
  else if (net.role === 'client') net.send({ t: 'prof', ...myProfile() });
}
function sendProfiles() {
  if (net.role !== 'host') return;
  const seats = new Set(net.players.map(p => p.seat));
  for (const k of Object.keys(profiles)) if (!seats.has(+k)) delete profiles[k]; // they left
  profiles[0] = myProfile();
  netCount = Math.min(RIVAL_DEFS.length, Math.max(netCount, net.players.length - 1));
  net.send({ t: 'profs', p: profiles, n: netCount });
  profilesChanged();
}
net.on('prof', (m, seat) => {
  if (net.role !== 'host' || !(seat > 0)) return;
  profiles[seat] = cleanProf(m);
  sendProfiles();
});
net.on('profs', (m) => {
  if (net.role !== 'client') return;
  for (const k of Object.keys(profiles)) delete profiles[k];
  for (const [k, v] of Object.entries(m.p ?? {})) profiles[k] = cleanProf(v);
  if (Number.isFinite(m.n)) netCount = m.n;
  profilesChanged();
});
function profilesChanged() {
  if (!onlineLobbyEl.hidden) renderLobbyPlayers();
  if (netMatchStarted) dressFriends();
}
shop.onChange(() => sendProfile());
const DICE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4.5" fill="none" stroke="currentColor" stroke-width="2"/>'
  + '<g fill="currentColor"><circle cx="8.2" cy="8.2" r="1.7"/><circle cx="15.8" cy="8.2" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="8.2" cy="15.8" r="1.7"/><circle cx="15.8" cy="15.8" r="1.7"/></g></svg>';
function renderLobbyPlayers() {
  const ul = document.getElementById('onlinePlayers');
  ul.innerHTML = '';
  const el = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; if (text) e.textContent = text; return e; };
  const players = [...net.players].sort((a, b) => a.seat - b.seat);
  // How many frogs: the host picks 4, 5 or 6 (never fewer than the people here).
  const countEl = document.getElementById('onlineCount');
  countEl.innerHTML = '';
  countEl.classList.toggle('view', net.role !== 'host');
  for (let n = 4; n <= RIVAL_DEFS.length + 1; n++) {
    const b = el('button', n === netCount + 1 ? 'on' : '', `${n} frogs`);
    b.disabled = net.role === 'host' ? n < players.length : n !== netCount + 1;
    if (net.role === 'host') b.onclick = () => { netCount = n - 1; sendProfiles(); };
    countEl.appendChild(b);
  }
  for (const p of players) {
    const me = p.seat === net.seat;
    const li = el('li', me ? 'me' : '');
    const name = (me ? myName : profiles[p.seat]?.name) ?? '…';
    li.append(el('span', 'dot'), el('b', '', name + (me ? ' (you)' : '')));
    if (me) {
      const dice = el('button', 'dice');
      dice.title = 'New name';
      dice.innerHTML = DICE_SVG;
      dice.onclick = () => {
        myName = rememberFrogName(randomFrogName(myName));
        sendProfile();
        renderLobbyPlayers();
        ul.querySelector('.dice')?.classList.add('roll');
      };
      li.append(dice);
    }
    if (p.seat === 0) li.append(el('span', 'tag', 'host'), el('span', 'crown', '👑'));
    ul.appendChild(li);
  }
  // The rest of the frogs are bots until a friend joins (each joiner takes the next bot's seat).
  const taken = new Set(players.map(p => p.seat));
  for (let seat = 1; seat <= netCount; seat++) {
    if (taken.has(seat)) continue;
    const li = el('li', 'bot');
    li.innerHTML = '<svg class="seat-ico" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="8" r="4.2"/><path d="M3.5 21c0-4.7 3.8-7.5 8.5-7.5s8.5 2.8 8.5 7.5z"/></svg>';
    li.append(document.createTextNode(`${RIVAL_DEFS[seat - 1].name} (bot) – open for a friend`));
    ul.appendChild(li);
  }
}
/** In a match: friends' frogs wear their names, skins and hats; open seats are the rival bots. */
function dressFriends() {
  if (!net.online || !rivals || !playerOutfit) return;
  rivals.bots.forEach((b, i) => {
    const prof = profiles[hostIndex(i + 1)] ?? null;
    b.wantLook = prof ? { skin: prof.skin, hat: prof.hat } : null;
    if (b.wantLook || b.outfit) (rivalSkinsReady ?? Promise.resolve()).then(() => {
      if (!b.outfit) {
        b.outfit = new FrogOutfit(b.root, b.fc.bones.Head, pond, { classic: playerOutfit, ownHat: () => b.ownHat });
        b.outfit.onChange = warmShaders;
        if (hatKit) b.outfit.setKit(hatKit);
      }
      b.outfit.preview(b.wantLook);
    });
    const name = prof?.name ?? b.def.name;
    const f = scoreFrogs.find(f => f.self === b);
    if (f && f.name !== name) {
      f.name = name;
      const txt = f.row?.firstChild?.childNodes[1];
      if (txt) txt.nodeValue = name;
    }
    const t = edgeTargets.find(t => t.bot === b);
    if (t && t.label !== name[0]) { t.label = name[0]; t.shownD = -1; }
  });
}
async function goOnline(code) {
  onlineMsg('Connecting…');
  try {
    await net.connect(code, 'Frog');
  } catch (err) {
    onlineMsg(err.message || "Can't connect");
    return;
  }
  onlineMsg('');
  showLobby();
  sendProfile();
}
function openOnline() {
  titleEl.hidden = true;
  onlineEl.hidden = false;
  onlinePickEl.hidden = false;
  onlineLobbyEl.hidden = true;
  onlineMsg('');
}
document.getElementById('btnOnline').addEventListener('click', () => {
  unlockAudio();
  if (menu) menu.leapThen(openOnline); else openOnline();
});
document.getElementById('btnOnlineBack').addEventListener('click', () => {
  net.leave();
  onlineEl.hidden = true;
  titleEl.hidden = false;
});
document.getElementById('btnHost').addEventListener('click', () => goOnline(makeRoomCode()));
document.getElementById('btnJoin').addEventListener('click', () => {
  const code = cleanRoomCode(joinCodeEl.value);
  if (code.length < 4) { onlineMsg('Type the 4-letter room code'); return; }
  goOnline(code);
});
joinCodeEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') document.getElementById('btnJoin').click(); });
// Join lights up once a full room code is typed.
joinCodeEl.addEventListener('input', () => {
  document.getElementById('btnJoin').classList.toggle('ready', cleanRoomCode(joinCodeEl.value).length >= 4);
});
// ?join=CODE opens straight into that room (for invite links).
{
  const j = cleanRoomCode(new URLSearchParams(location.search).get('join'));
  if (j) { openOnline(); joinCodeEl.value = j; goOnline(j); }
}

function startMatch(count, levels, twistIds = twists.ids) {
  menu?.stop();
  setup.count = count;
  if (levels) setup.levels = levels;
  onlineEl.hidden = true;
  setupEl.hidden = true;
  titleEl.hidden = true;
  twists.set(twistIds); // the host's twists (friends get them with 'start')
  applyRoster();
  layPads();
  rivals.reset(frogState);
  startModeRound();
  if (matchMode === 'rally') lineUpRally();
  roundLeft = ROUND_SECONDS; shownSecond = -1; roundOver = false; roundFrozen = false; rollSparkle();
  voiceRoundStart();
  netMatchStarted = true;
  dressFriends();
}

// Host: which bot each friend steers. Friends who leave hand their frog back to the AI.
function syncHumanSeats() {
  if (!rivals) return;
  const seats = new Set(net.players.map(p => p.seat));
  rivals.bots.forEach((b, i) => {
    const human = seats.has(i + 1);
    if (human && !b.remote) { // a friend takes this frog: held until it's standing somewhere
      b.remote = b.hostHeld = true;
      b.heldSent = null;
      b.net = null;
    } else if (!human && b.remote) { // they left: back to the AI
      b.remote = b.hostHeld = b.isPulling = false;
      b.net = null;
      b.fc.setPullStrength(0); b.fc.releaseTongue();
    }
    b.human = human;
  });
}
onlineStartBtn.addEventListener('click', () => {
  if (!rivals) { onlineMsg('Frogs still loading…'); return; }
  const maxSeat = Math.max(0, ...net.players.map(p => p.seat));
  const count = Math.min(RIVAL_DEFS.length, Math.max(netCount, maxSeat));
  onlineEl.hidden = true;
  withRules(() => {
    startMatch(count, null, twists.ids);
    syncHumanSeats();
    net.send({ t: 'start', count, levels: setup.levels, twists: twists.ids, mul: matchSlot.mul, label: matchSlot.label, mode: matchMode });
  });
});
net.on('roster', () => {
  renderLobbyPlayers();
  sendProfiles(); // new friends get everyone's names; leavers' go
  if (net.role === 'host' && netMatchStarted) {
    syncHumanSeats();
    net.send({ t: 'start', count: setup.count, levels: setup.levels, twists: twists.ids, mul: matchSlot.mul, label: matchSlot.label, mode: matchMode }); // late joiners hop in
  }
});
const fin = (...v) => v.every(Number.isFinite);
const remoteBot = (seat) => { const b = rivals?.bots[seat - 1]; return net.role === 'host' && b?.remote ? b : null; };
net.on('me', (m, seat) => {
  const b = remoteBot(seat);
  if (b && fin(m.x, m.y, m.z, m.vx, m.vy, m.vz, m.yaw, m.pitch, m.f, m.pad)) rivals.remoteState(b, m);
});
// A friend's tongue caught bug i on their screen: theirs, if nobody beat them to it and it's in reach.
net.on('eat', (m, seat) => {
  const b = remoteBot(seat);
  if (!b || b.hostHeld || b.eaten || !bugs) return;
  const bug = bugs.bugs[m.i];
  if (!bug?.alive || bug.targeted) return;
  const p = bug.mesh.position;
  if (Math.hypot(p.x - b.pos.x, p.z - b.pos.z) > bugs.opts.reach * 3 + 3) return; // generous: the views are a moment apart
  b.fc.eatBug(bug.def.mass ?? b.fc.bugMass);
  bugs.eat(bug, b.pos);
  b.eatenKinds.push(bug.kind);
  b.gulpPulse = 1;
});
// A friend landed on the sparklebug's pad on their screen (it may have just hopped off here).
net.on('spk', (m, seat) => {
  const b = remoteBot(seat);
  if (!b || b.hostHeld || b.eaten || !sparkle?.perchedOn(m.pad, 700)) return;
  const f = scoreFrogs.find(f => f.self === b);
  if (f) sparkle._caught(f);
});
/** Host overrides a friend's frog (dunk, repel): reports sent before they hear about it are ignored. */
function youForce(b, k, extra) {
  b.fs = (b.fs ?? 0) + 1;
  b.net = null;
  net.send({ t: 'you', s: rivals.bots.indexOf(b) + 1, k, fs: b.fs, ...extra });
}
/** Host, every frame: take a friend's frog while a hazard has it, hand it back once it's standing. */
function hostHoldTick() {
  rivals.bots.forEach((b) => {
    if (!b.remote) return;
    if (!b.hostHeld && (b.eaten || b.carried)) { b.hostHeld = true; b.isPulling = false; }
    else if (b.hostHeld && !b.eaten && !b.carried && !b.isAirborne && !b.inWater && (b.padIndex >= 0 || b.onShore)) b.hostHeld = false;
    if (b.heldSent === b.hostHeld) return;
    b.heldSent = b.hostHeld;
    youForce(b, b.hostHeld ? 'held' : 'free', b.hostHeld ? {} : {
      x: r2(b.pos.x), y: r2(b.pos.y), z: r2(b.pos.z), yaw: r2(b.yaw), pad: b.padIndex, shore: b.onShore ? 1 : 0,
    });
  });
}
net.on('puff', (m, seat) => {
  const b = remoteBot(seat);
  if (b && !b.hostHeld) rivals.humanPuff(b);
});

// Host: frogs in host order (host's frog, then each rival), ~15 snapshots a second.
const r2 = (v) => Math.round(v * 100) / 100;
function hostNetTick(dt) {
  if (!netMatchStarted || !rivals || !frogRoot) return;
  hostHoldTick();
  rivals.onRemoteDunk ??= (b) => youForce(b, 'dunk');
  rivals.bots.forEach((b, i) => showOtherArrows(i + 1, b.remote && b.isPulling ? b.pullAim : null, b.pos));
  if ((snapTimer -= dt) > 0) return;
  snapTimer = Math.max(0, snapTimer + SNAP_INTERVAL); // keep the remainder so it really runs at 20 Hz
  const frogs = [frogState, ...rivals.bots];
  const roots = [frogRoot, ...rivals.bots.map(b => b.root)];
  const fcs = [frogController, ...rivals.bots.map(b => b.fc)];
  const preys = [playerPrey, ...rivals.bots.map(b => b.prey)];
  const pads = lilyPads.pads, full = (padKeyT -= SNAP_INTERVAL) <= 0;
  if (full) padKeyT = 2;
  const p = [];
  for (let i = 0; i < pads.length; i++) {
    const e = padEntry(pads[i]), last = padSent[i];
    if (!full && last && e.every((v, k) => v === last[k])) continue;
    padSent[i] = e;
    p.push([i, ...e]);
  }
  net.send({
    t: 'snap', ts: Math.round(performance.now()), clock: r2(roundLeft), rn: roundNumber, rx: exhibition, pn: pads.length, p,
    b: bugs ? bugs.bugs.map(g => g.alive && g.mesh.visible
      ? [r2(g.mesh.position.x), r2(g.mesh.position.y), r2(g.mesh.position.z), r2(g.mesh.rotation.y), g.flying ? 1 : 0] : 0) : [],
    f: frogs.map((st, i) => [r2(st.pos.x), r2(st.pos.y), r2(st.pos.z), r2(st.yaw),
      (roots[i].visible ? 1 : 0) | (st.isAirborne ? 2 : 0) | (st.inWater ? 4 : 0) | (st.puffT > 0 ? 8 : 0)
        | (preys[i]?.available ? 16 : 0) | (st.onShore ? 32 : 0) | (st.eaten ? 64 : 0) | (st.burning ? 128 : 0)
        | (st.stunT > 0 ? 256 : 0),
      fcs[i]?.bugsEaten ?? 0, preys[i]?.padIndex ?? st.padIndex, Math.round((st.idleT ?? 0) * 10) / 10,
      ...tongueEntry(fcs[i]), Math.round((fcs[i]?.mass ?? 1) * 1000) / 1000, pullEntry(st)]),
    hz: hazardSnapshot(frogs, preys),
    sk: sparkle?.alive ? [r2(sparkle.pos.x), r2(sparkle.pos.y), r2(sparkle.pos.z), sparkle.flying ? 1 : 0, sparkle.padIndex, r2(sparkle.mesh.rotation.y)] : 0,
    // King of the Pad: golden pad, next pad, s to the move, the king's index, then every frog's crown points.
    ss: stash.active ? stash.snapshot(frogs) : 0, // Stash Smash: stashes, nests, then every frog's team
    tp: plague.active ? frogs.map(st => ToadPlague.flags(st)) : 0, // Toad Plague: each frog's toad flag and infections
    hp: potato.active ? [potato.flock, potato.sudden ? 1 : 0, ...frogs.map(st => HawkPotato.flags(st))] : 0, // Hawk-Potato: flock size, sudden death, then each frog's mark / out / lives
    rl: rally.active ? [rally.seed, r2(rally.clock), r2(rally.left), ...frogs.map(st => LilyRally.flags(st))] : 0, // Lily Rally: the course seed, the clock, the finish countdown, then each frog's progress and points
    kp: king.active ? [king.pad, king.next, r2(king.moveT), frogs.indexOf(king.king), ...frogs.map(st => KingOfPad.points(st))] : 0,
  });
}

// Power arrows of a human's pull: [anchor x, surface y, anchor z, power], or 0 (bots don't show theirs).
function pullEntry(st) {
  if (st === frogState) {
    if (!st.isPulling) return 0;
    const y = st.launchPad >= 0 ? lilyPads.surfaceY(st.launchPad) : dragAnchorWorld.y - 0.035;
    const pw = Math.min(1, Math.hypot(st.pos.x - dragAnchorWorld.x, st.pos.z - dragAnchorWorld.z) / MAX_PULL);
    return [r2(dragAnchorWorld.x), r2(y), r2(dragAnchorWorld.z), r2(pw)];
  }
  return st.remote && st.isPulling && st.pullAim ? st.pullAim.map(r2) : 0;
}
// Tongue: 0 in, 1 stuck (slingshot / pad catch), 2 darting at a bug; plus where it's stuck.
function tongueEntry(fc) {
  if (!fc) return [0, 0, 0, 0];
  const pin = fc.tonguePin.active, dart = !pin && fc.tongueAnim.active;
  const v = pin ? fc.tonguePin.worldAnchor : dart ? fc.tongueAnim.worldTarget : null;
  return v ? [pin ? 1 : 2, r2(v.x), r2(v.y), r2(v.z)] : [0, 0, 0, 0];
}

// Pads: x, z, sink, shrink, fold, heat, stone. Only changed pads go out (a full set every 2 s).
let padKeyT = 0;
const padSent = [];
const padEntry = (pad) => [r2(pad.x), r2(pad.z), r2(pad.sink), r2(pad.shrink), r2(pad.fold), r2(pad.heat), r2(pad.stone)];

// Friend: a short queue of snapshots stamped with the host's clock. Everything is drawn a fixed
// INTERP_DELAY behind the host, blending between the two snapshots either side of that moment,
// so uneven arrival times never show as stutter.
const INTERP_DELAY = 110; // ms: a bit over two snapshot gaps, so one late packet never runs dry
const MAX_EXTRAPOLATE = 80; // ms past the newest snapshot before frogs just hold still
const snapBuf = [];
let snapNext = null; // newest snapshot (clock, round, latest pad/bug targets)
let clockOff = null; // local ms - host ms, from the fastest-arriving snapshots
let lastSnapAt = 0, hostAway = false;
net.on('start', (m) => {
  if (net.role !== 'client' || netMatchStarted || !rivals) return;
  slotUI.close();
  matchSlot.mul = Number.isFinite(m.mul) ? m.mul : 1; matchSlot.label = m.label ?? null;
  setMatchMode(m.mode);
  startMatch(m.count, m.levels, Array.isArray(m.twists) ? m.twists : []);
  for (const b of rivals.bots) b.human = true; // no local AI: every frog follows the host
  frogBurn.start = () => {}; // fire follows the host's burning flag (see applyPuppet)
});
// The host flipped a twist mid-match (Round tab): play by the same rules.
net.on('twists', (m) => {
  if (net.role !== 'client' || !Array.isArray(m.ids)) return;
  twists.set(m.ids);
  if (Number.isFinite(m.mul)) { slotUI.close(); matchSlot.mul = m.mul; matchSlot.label = m.label ?? null; setMatchMode(m.mode); } // a new match's roll
});
// The host is pulling the slot: watch the same reels.
net.on('slot', (m) => {
  if (net.role === 'client' && m.r && typeof m.r.twist === 'string') { roundOverEl.hidden = true; slotUI.showRemote(m.r, m.hold ?? null); }
});
const padTarget = [];
let bugTarget = [];
net.on('snap', (m) => {
  if (net.role !== 'client') return;
  const now = performance.now();
  m.at = now;
  lastSnapAt = now;
  hostAway = false;
  if (m.pn === lilyPads.pads.length) for (const e of m.p) padTarget[e[0]] = e;
  if (m.b) bugTarget = m.b;
  if (netMatchStarted && m.rn && (m.rn !== roundNumber || !!m.rx !== exhibition)) followRound(m.rn, m.rx, false); // missed a round message
  snapNext = m;
  if (!Number.isFinite(m.ts)) return;
  const last = snapBuf[snapBuf.length - 1];
  // The host paused or hid its tab (or restarted): start the timeline fresh.
  if (last && (m.ts <= last.ts || m.ts - last.ts > 400)) { snapBuf.length = 0; clockOff = null; }
  const off = now - m.ts;
  // Track the quickest trip (least delay); creep upward slowly in case the route got slower.
  clockOff = clockOff === null || off < clockOff ? off : clockOff + (off - clockOff) * 0.01;
  snapBuf.push(m);
  if (snapBuf.length > 40) snapBuf.shift();
});
// This frame's view of the host: snapshots a and b around the render time, blend k, and d, the
// latest snapshot that has "happened" by then (for on/off things like flags and tongues).
// While the host holds your frog it is drawn closer to live (SELF_DELAY).
const SELF_DELAY = 50;
const view = { a: null, b: null, k: 1, d: null }, selfView = { a: null, b: null, k: 1, d: null };
function updateViews() { fillView(view, INTERP_DELAY); fillView(selfView, SELF_DELAY); }
function fillView(view, delay) {
  const n = snapBuf.length;
  if (!n) { view.a = view.b = view.d = snapNext; view.k = 1; return; }
  const t = performance.now() - clockOff - delay;
  let i = n - 1;
  while (i > 0 && snapBuf[i].ts > t) i--;
  const a = snapBuf[i], b = snapBuf[Math.min(i + 1, n - 1)];
  view.a = a; view.b = b; view.d = a;
  if (a === b) {
    if (n >= 2 && t > a.ts) { // past the newest: carry on briefly along the last step
      const p = snapBuf[n - 2];
      view.a = p; view.b = a;
      view.k = 1 + Math.min(t - a.ts, MAX_EXTRAPOLATE) / Math.max(1, a.ts - p.ts);
    } else view.k = 1;
    return;
  }
  view.k = THREE.MathUtils.clamp((t - a.ts) / Math.max(1, b.ts - a.ts), 0, 1);
}
net.on('fx', (m) => {
  if (net.role !== 'client' || !netMatchStarted) return;
  if (m.k === 'bw') { bubbles.boil(m.x, m.z, m.r, m.s); heartbeat(m.s); }
  else if (m.k === 'bc') { bubbles.stop(); stopHeartbeat(); }
  else if (m.k === 'ic') iceSheet.crack(m.x, m.z);
  else if (m.k === 'spc') sparkleCall();
  else if (m.k === 'lw') { storm.warn(m.pad); zapCrackle(STORM.warn); }
  else if (m.k === 'ls') { storm.strike(m.pad); strikeFx(m.pad); }
  else if (m.k === 'spk' && sparkle) { const li = hostIndex(m.f); sparkleCatchFx(li === 0 ? null : scoreFrogs[li]?.name ?? '?'); }
});
// The host's game only runs while its tab is in front (and not paused): friends wait meanwhile.
function hostAwayNow() { return document.hidden || gamePaused; }
let hostAwaySent = false;
function sendHostAway() {
  if (net.role !== 'host' || !netMatchStarted) return;
  const away = hostAwayNow();
  if (away !== hostAwaySent) { hostAwaySent = away; net.send({ t: 'away', on: away }); }
}
document.addEventListener('visibilitychange', sendHostAway);
net.on('away', (m) => { if (net.role === 'client') hostAway = !!m.on; });
// Friend: no word from the host for a moment (tab hidden, paused, or a bad connection).
const netWaitEl = document.getElementById('netWait');
document.getElementById('btnNetWaitQuit').addEventListener('click', () => { net.leave(); location.assign(location.pathname); });
setInterval(() => {
  const show = net.role === 'client' && netMatchStarted && (hostAway || performance.now() - lastSnapAt > 1500);
  if (netWaitEl.hidden === show) netWaitEl.hidden = !show;
}, 200);
net.on('hostLeft', () => { alert('The host left the game.'); location.assign(location.pathname); });
net.on('disconnect', () => { if (netMatchStarted) { alert('Lost connection to the room.'); location.assign(location.pathname); } });

// Friend view slot li shows host frog hostIndex(li): you see yourself as "the player".
const hostIndex = (li) => li === 0 ? net.seat : li === net.seat ? 0 : li;
const _pv = new THREE.Vector3();
function puppetFrog(li, out) {
  const v = li === 0 ? selfView : view, hi = hostIndex(li);
  const b = v.b?.f[hi];
  if (!b) return null;
  const A = v.a?.f[hi] ?? b, k = v.k;
  out.set(A[0] + (b[0] - A[0]) * k, A[1] + (b[1] - A[1]) * k, A[2] + (b[2] - A[2]) * k);
  let dy = b[3] - A[3]; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
  const yaw = A[3] + dy * Math.min(k, 1);
  const d = v.d?.f[hi] ?? b; // on/off state as of the moment being drawn
  return { yaw, flags: d[4], bugs: d[5], e: d };
}
// Hazards, eased into line (see NetSync stepEase); applied as of the moment being drawn.
const hazardEase = new Map();
let hzShown = null;
function applyPuppet(dt = 0) {
  if (!netMatchStarted || !rivals || !frogRoot || !snapNext) return;
  roundLeft = snapNext.clock;
  updateViews();
  if (view.d && view.d !== hzShown && view.d.hz) { hzShown = view.d; applyHazards(view.d.hz); }
  stepEase(hazardEase, dt);
  const frogs = [frogState, ...rivals.bots];
  frogs.forEach((st, li) => {
    const live = li === 0 && !ownHeld; // your own frog runs here, not from snapshots
    const p = puppetFrog(li, _pv);
    if (!p) return;
    if (!live) {
      // Parked as "eaten" so local physics, hazards and bugs leave it alone.
      st.eaten = true; st.respawnT = Infinity; st.isAirborne = false; st.inWater = false;
      st.prevPos.copy(st.pos);
      st.pos.copy(_pv);
      st.yaw = p.yaw;
      st.puffT = p.flags & 8 ? 0.5 : 0;
      st.netPad = p.e[6];
      st.netPuppet = true; // keeps its stun stars although parked as eaten (Combat.update)
      if (!(p.flags & 256)) st.stunT = 0;
      else if (st.stunT > 0) st.stunT = Math.max(st.stunT, 0.35); // held until the host says it's over
      else { st.stunT = STUN_TIME; combat?._wear(st); }
      showOtherArrows(li, p.e[13] || null, _pv);
    } else {
      st.netPuppet = false;
      showOtherArrows(li, null);
      // Puffs go through the host (pad loads, stomps): show yours when it says so.
      const puffing = !!(p.flags & 8);
      if (puffing && !ownPuffWas && !(st.puffT > 0)) st.puffT = PUFF_TIME;
      ownPuffWas = puffing;
    }
    if (p.flags & 128) { if (!st.burning && (!live || st.inWater)) FrogBurn.prototype.start.call(frogBurn, st); }
    else if (st.burning) frogBurn.reset(st);
    const fc = li === 0 ? frogController : st.fc;
    if (!fc) return;
    // Bug counts are the host's; your own catches show at once and the host's word follows.
    if (!live || performance.now() > ownCountHold || p.bugs > fc.bugsEaten) {
      if (live && p.bugs !== fc.bugsEaten) bugCountEl.textContent = p.bugs;
      fc.bugsEaten = p.bugs;
      const mass = p.e[12];
      if (Number.isFinite(mass) && Math.abs(fc.mass - mass) > 0.005) fc.setMass(mass);
    }
    if (fc.mouth.length > fc.bugsEaten) fc.mouth.splice(0, fc.mouth.length - fc.bugsEaten);
    if (!live) puppetTongue(fc, li, p.e);
  });
  // King of the Pad: the host's golden pad, crown and points.
  const kp = snapNext.kp;
  if (kp && matchMode === 'king') {
    let kingSt = null;
    frogs.forEach((st, li) => {
      const hi = hostIndex(li);
      st.crownPts = kp[4 + hi] ?? 0;
      if (hi === kp[3]) kingSt = st;
    });
    king.applyNet(kp[0], kp[1], kp[2], kingSt);
  }
  // Lily Rally: the host's course, progress and points.
  const rl = snapNext.rl;
  if (rl && matchMode === 'rally' && rally.active) {
    if (rl[0] !== rally.seed) { // the host's course: lay the same track out, then drop onto its start line
      lilyPads.regenerate({ seed: padSeed, track: LilyRally.track(rl[0]) });
      rally.setSeed(rl[0]);
      lineUpRally();
    }
    rally.applyClock(rl[1], rl[2]);
    frogs.forEach((st, li) => { const v = combatFrogs[li]; if (v) rally.applyNet(v, rl[3 + hostIndex(li)] ?? [0, 0, 0, 0]); });
  }
  // Hawk-Potato: the host's mark, lives and flock.
  const hp = snapNext.hp;
  if (hp && matchMode === 'potato' && potato.active) {
    frogs.forEach((st, li) => { const v = combatFrogs[li]; if (v) potato.applyNet(v, hp[2 + hostIndex(li)] ?? 0); });
    if (hp[0] !== potato.flock) { potato.flock = hp[0]; syncHunters(); }
    potato.sudden = hp[1] === 1;
  }
  // Stash Smash: the host's stashes, nests and teams.
  const ss = snapNext.ss;
  if (ss && matchMode === 'stash') stash.applyNet(combatFrogs, ss, hostIndex);
  // Toad Plague: the host's toad flags (the host decides every infection).
  const tp = snapNext.tp;
  if (tp && matchMode === 'toad' && plague.active) frogs.forEach((st, li) => { const v = combatFrogs[li]; if (v) plague.applyNet(v, tp[hostIndex(li)] ?? 0); });
}
// Tongues follow the host: stuck to a pad / slingshot anchor, or a dart at a bug.
const tongueWas = [];
const _tng = new THREE.Vector3();
function puppetTongue(fc, li, e) {
  const mode = e?.[8] ?? 0, was = tongueWas[li] ?? 0;
  tongueWas[li] = mode;
  if (mode === 1) fc.pinTongueTo(_tng.set(e[9], e[10], e[11]));
  else if (mode === 2 && was !== 2) fc.dartTongue(_tng.set(e[9], e[10], e[11]));
  else if (mode !== 1 && fc.tonguePin.active) fc.releaseTongue();
}

// --- Friend: your own frog ---
// It flings, flies, lands and drowns right here (the same code as single player) and reports
// to the host ~30x a second, at once when it launches, lands or splashes.
let ownHeld = true;      // the host has your frog (start of a round, eaten, carried off)
let ownFs = 0;           // the host's override count, echoed so it can skip stale reports
let ownRs = 0;           // respawn count (the host sees you drop back in)
let ownCountHold = 0;    // until then your predicted bug count wins over the host's
let ownPuffWas = false;
let meT = 0, meFlags = -1, spkClaimAt = 0;
const lastAirVel = new THREE.Vector3();
const r3 = (v) => Math.round(v * 1000) / 1000;
function clientNetTick(dt) {
  if (!netMatchStarted || ownHeld || !frogController) return;
  const st = frogState;
  // Landed on the sparklebug's pad while it sits there (as drawn here): claim it.
  if (sparkle?.alive && !sparkle.flying && !st.isAirborne && !st.inWater && st.padIndex >= 0
    && st.padIndex === sparkle.padIndex && performance.now() > spkClaimAt) {
    net.send({ t: 'spk', pad: st.padIndex });
    spkClaimAt = performance.now() + 400;
  }
  const f = (st.isAirborne ? 1 : 0) | (st.inWater ? 2 : 0) | (st.onShore ? 4 : 0) | (st.isPulling ? 8 : 0);
  const was = meFlags;
  if ((meT -= dt) > 0 && f === was) { if (st.isAirborne) lastAirVel.copy(st.vel); return; }
  meT = 1 / 30;
  meFlags = f;
  const m = {
    t: 'me', fs: ownFs, rs: ownRs, f, pad: st.padIndex,
    x: r3(st.pos.x), y: r3(st.pos.y), z: r3(st.pos.z), yaw: r2(st.yaw), pitch: r2(st.pitch),
    vx: r2(st.vel.x), vy: r2(st.vel.y), vz: r2(st.vel.z),
  };
  if ((was & 1) && !(f & 1)) m.lv = [r2(lastAirVel.x), r2(lastAirVel.y), r2(lastAirVel.z)]; // touchdown speed
  if (st.isPulling) {
    m.ax = r2(dragAnchorWorld.x); m.az = r2(dragAnchorWorld.z);
    m.pw = r2(Math.min(1, Math.hypot(st.pos.x - dragAnchorWorld.x, st.pos.z - dragAnchorWorld.z) / MAX_PULL));
  }
  net.send(m);
  if (st.isAirborne) lastAirVel.copy(st.vel);
}
/** Your tongue caught bug `bug` here: hide it and tell the host (it confirms and counts it). */
function claimBug(bug) {
  net.send({ t: 'eat', i: bugs.bugs.indexOf(bug) });
  bug.claimUntil = performance.now() + 900;
  bug.alive = bug.mesh.visible = bug.targeted = false;
  ownCountHold = performance.now() + 1200;
}
function dropOwnDrag() {
  abortSlingshotPull();
  dragPointerId = -1;
  if (frogController && frogState.slingshotSnapTimer > 0) { frogState.slingshotSnapTimer = 0; frogController.releaseTongue(); anchorRing.visible = false; }
}
// The host overrides your frog: { s: seat, k, fs, ... }.
net.on('you', (m) => {
  if (net.role !== 'client' || m.s !== net.seat || !netMatchStarted || !frogController) return;
  if (Number.isFinite(m.fs)) ownFs = m.fs;
  const st = frogState;
  switch (m.k) {
    case 'held': ownHeld = true; dropOwnDrag(); break;
    case 'free': // standing again on the host's screen: yours from here
      ownHeld = false;
      Object.assign(st, { eaten: false, carried: false, whirled: false, isAirborne: false, inWater: false, isPulling: false,
        centerSlide: false, capturePad: -1, respawnDrop: false, camHold: false, puffedOff: false, coughed: false,
        stunT: 0, respawnT: 0, onShore: !!m.shore, padIndex: m.pad, landPad: m.pad, yaw: m.yaw,
        sinkSafeT: SINK_IMMUNE_TIME, graceT: RESPAWN_GRACE });
      st.pos.set(m.x, m.y, m.z); st.prevPos.copy(st.pos); st.vel.set(0, 0, 0);
      frogBurn.reset(st);
      frogController.releaseTongue();
      frogRoot.visible = true;
      meFlags = -1; // report straight away
      break;
    case 'stun': // stomped on the host's screen: back on that pad, dazed (undoes a hop made meanwhile)
      if (ownHeld) break;
      dropOwnDrag();
      if (Number.isFinite(m.x) && !st.inWater && m.pad >= 0) {
        st.pos.set(m.x, m.y, m.z); st.prevPos.copy(st.pos); st.vel.set(0, 0, 0);
        st.isAirborne = false; st.centerSlide = false; st.onShore = false;
        st.padIndex = st.landPad = m.pad;
        if (st.capturePad >= 0) { st.capturePad = -1; frogController.releaseTongue(); }
      }
      meFlags = -1;
      st.stunT = STUN_TIME; st.windupT = 0; st.squashY = 0.55;
      combat?._wear(st);
      camShake = Math.max(camShake, 0.3);
      voices.quip('q-stunned', { force: true });
      break;
    case 'repel': // landed on a puffed frog: bounced off into the water
      if (ownHeld) break;
      dropOwnDrag();
      st.pos.set(m.x, m.y, m.z); st.vel.set(m.v[0], m.v[1], m.v[2]);
      st.isAirborne = true; st.centerSlide = false; st.puffedOff = true; st.squashY = 0.6;
      st.launchPad = m.pad; st.padIndex = -1;
      if (st.capturePad >= 0) { st.capturePad = -1; frogController.releaseTongue(); }
      camShake = Math.max(camShake, 0.3);
      meFlags = -1;
      break;
    case 'dunk': // your pad sank on the host's screen
      if (ownHeld) break;
      dropOwnDrag();
      st.padIndex = -1; st.isAirborne = false;
      enterWater(0.5, false);
      meFlags = -1;
      break;
  }
});
function poseFromPuppet() {
  if (!netMatchStarted || !rivals || !frogRoot || !snapNext) return;
  const frogs = [frogState, ...rivals.bots];
  const roots = [frogRoot, ...rivals.bots.map(b => b.root)];
  frogs.forEach((st, li) => {
    if (li === 0 && !ownHeld) return; // your frog posed itself
    const p = puppetFrog(li, _pv);
    if (!p) return;
    roots[li].visible = !!(p.flags & 1);
    roots[li].position.copy(_pv);
    roots[li].rotation.set(0, p.yaw, 0, 'YXZ');
  });
}

// Friend: pads and bugs ease toward the host's latest values (no local pad or bug simulation).
function puppetPads(dt) {
  if (!netMatchStarted) return;
  const k = 1 - Math.exp(-15 * dt), pads = lilyPads.pads;
  const st = frogState, ride = !ownHeld && !st.isAirborne && !st.inWater && !st.isPulling ? st.padIndex : -1;
  for (let i = 0; i < pads.length; i++) {
    const e = padTarget[i], pad = pads[i];
    if (!e) continue;
    const ox = pad.x, oz = pad.z;
    if (Math.hypot(e[1] - pad.x, e[2] - pad.z) > 3) { pad.x = e[1]; pad.z = e[2]; } // big jump: snap
    pad.x += (e[1] - pad.x) * k; pad.z += (e[2] - pad.z) * k;
    if (i === ride) { // your frog stays put on its pad while the pad is pulled into line
      st.pos.x += pad.x - ox; st.pos.z += pad.z - oz;
      frogRoot.position.x += pad.x - ox; frogRoot.position.z += pad.z - oz;
    }
    pad.sink += (e[3] - pad.sink) * k;
    pad.shrink += (e[4] - pad.shrink) * k;
    pad.fold += (e[5] - pad.fold) * k;
    pad.heat = e[6]; pad.stone = e[7];
    if (pad.stone > 0) lilyPads.anyStone = true;
  }
}
function puppetBugs(dt) {
  if (!netMatchStarted) return;
  const k = 1 - Math.exp(-18 * dt);
  const now = performance.now();
  bugs.bugs.forEach((g, i) => {
    const e = bugTarget[i];
    // Gone, or just eaten by you (hidden until the host's snapshots catch up).
    if (!e || g.claimUntil > now) { g.mesh.visible = g.alive = false; g.trail?.update(dt, g); return; }
    const pos = g.mesh.position;
    if (!g.mesh.visible || pos.distanceTo(_pv.set(e[0], e[1], e[2])) > 6) pos.set(e[0], e[1], e[2]);
    g.vel.set(e[0] - pos.x, e[1] - pos.y, e[2] - pos.z).multiplyScalar(k / Math.max(dt, 1e-3));
    pos.x += (e[0] - pos.x) * k; pos.y += (e[1] - pos.y) * k; pos.z += (e[2] - pos.z) * k;
    let dy = e[3] - g.mesh.rotation.y; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    g.mesh.rotation.y += dy * k;
    g.mesh.visible = g.alive = true;
    g.flying = !!e[4];
    g.mixer?.update(dt * (g.flying ? 1 : 0.5));
    g.trail?.update(dt, g);
  });
}

// --- Hazards: hawk, bass, snake, whirlpool and eruption follow the host ---
// The host sends each hazard's plain state fields plus which frog it's after; the friend copies
// them in and keeps running the hazard, chasing stand-in "prey" that mirror the host's frogs.
const preyIndex = (prey, preys) => { const i = preys.indexOf(prey); return i; };
function hazardSnapshot(frogs, preys) {
  const hz = {};
  // One entry per hunter that's on (Double Bass / Hawk Season send two).
  hz.hk = []; hz.hp = []; hz.bs = []; hz.bp = [];
  for (const h of hawks) if (h.on) { hz.hk.push(encodeFields(h)); hz.hp.push(preyIndex(h.prey, preys)); }
  for (const b of basses) if (b.on) { hz.bs.push(encodeFields(b)); hz.bp.push(preyIndex(b.prey, preys)); }
  if (snake) { hz.sn = encodeFields(snake); hz.sv = snake.root.visible; hz.sp = snake.prey ? frogs.indexOf(snake.prey) : -1; }
  hz.wp = encodeFields(whirlpool);
  hz.er = encodeFields(eruption);
  hz.ev = eruption.vents.map(v => [r2(v.x), r2(v.z), r2(v.r), r2(v.at), v.open ? 1 : 0, r2(v.spout)]);
  hz.eb = eruption.burning.map(b => [b.i, r2(b.t)]);
  return hz;
}

// Friend: stand-in prey, one per local frog, refreshed from the host's frog entries.
const proxyPrey = [];
function proxyFor(li) {
  const frogs = [frogState, ...(rivals?.bots ?? [])];
  const st = frogs[li];
  if (!st) return null;
  const p = proxyPrey[li] ??= { pos: st.pos, bot: li === 0 ? null : st };
  p.pos = st.pos;
  const e = (view.d ?? snapNext)?.f[hostIndex(li)];
  if (e) {
    const fl = e[4];
    p.inWater = !!(fl & 4); p.available = !!(fl & 16); p.onShore = !!(fl & 32); p.eaten = !!(fl & 64);
    p.grounded = !(fl & 2) && !(fl & 4);
    p.padIndex = e[6] ?? -1; p.idleT = e[7] ?? 0; p.count = e[5] ?? 0;
    p.stunned = false; p.bassReady = false; p.pullHunt = false;
  }
  return p;
}
let lastHz = null;
function mirrorPrey() {
  const on = list => list.filter(h => h.on);
  on(basses).forEach((b, i) => { const k = lastHz?.bp?.[i] ?? -1; b.prey = k >= 0 ? proxyFor(hostIndex(k)) : null; });
  on(hawks).forEach((h, i) => { const k = lastHz?.hp?.[i] ?? -1; h.prey = k >= 0 ? proxyFor(hostIndex(k)) : null; });
  if (!lastHz) return;
  if (snake && lastHz.sp >= 0) snake.prey = proxyFor(hostIndex(lastHz.sp));
}
function applyHazards(hz) {
  lastHz = hz;
  if (!netMatchStarted) return;
  hawks.filter(h => h.on).forEach((hawk, i) => {
    const d = hz.hk?.[i];
    if (!d) return;
    const was = hawk.state;
    applyFields(hawk, d, hazardEase);
    // The dive telegraph (pad shadow + path) is drawn when the hawk enters 'mark'; copied state skips that.
    if (hawk.state === 'mark' && was !== 'mark' && hawk.target) {
      hawk.shadow.visible = true;
      const t = hawk.target;
      if (hawk.entryDir && hawk.pathW) hawk.path.place(t.x, t.z, hawk.entryDir.x, hawk.entryDir.z, hawk.pathW, pond.waterLevel + 0.2);
      else hawk.entry = null; // its own update places the path next frame
    }
    else if (hawk.state === 'soar' && was !== 'soar') { hawk.shadow.visible = false; hawk.path.hide(); }
  });
  basses.filter(b => b.on).forEach((b, i) => { if (hz.bs?.[i]) applyFields(b, hz.bs[i], hazardEase); });
  if (snake && hz.sn) {
    applyFields(snake, hz.sn, hazardEase);
    snake.root.visible = !!hz.sv;
    snake.prey = hz.sp >= 0 ? proxyFor(hostIndex(hz.sp)) : null;
  }
  if (hz.wp) applyFields(whirlpool, hz.wp);
  if (hz.er) applyFields(eruption, hz.er);
  hz.ev?.forEach((e, i) => {
    const v = eruption.vents[i];
    if (v) { v.x = e[0]; v.z = e[1]; v.r = e[2]; v.at = e[3]; v.open = !!e[4]; v.spout = e[5]; }
  });
  hz.eb?.forEach((e, i) => { const b = eruption.burning[i]; if (b) { b.i = e[0]; b.t = e[1]; } });
}

// Friend: the host decides when rounds start (Next round, Play again, debug jumps).
function followRound(n, ex, fresh) {
  if (net.role !== 'client' || !netMatchStarted) return;
  ownHeld = true; dropOwnDrag(); // the host drops your frog in ('you' free once it lands)
  roundNumber = n; exhibition = !!ex;
  if (fresh) { matchDone = false; matchChamps = []; matchShown = false; for (const f of scoreFrogs) f.points = 0; setPips(); }
  startRound();
}
net.on('round', (m) => followRound(m.n, m.ex, m.fresh));
