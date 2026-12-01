import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { FrogController } from './FrogController.js?v=flail2';
import { Pond } from './Pond.js?v=16';
import { LilyPads } from './LilyPads.js?v=14';
import { Splash } from './Splash.js?v=1';
import { PadRipples } from './PadRipples.js?v=3';
import { Bass } from './Bass.js?v=17';
import { Hawk } from './PondHawk.js?v=13';
import { Bugs } from './Bugs.js?v=3';
import { BUG_TYPES, PowerUps } from './BugTypes.js?v=2';
import { Bubbles } from './Bubbles.js?v=5';
import { heartbeat, stopHeartbeat, strikeBoom, landingSplat, unlockAudio } from './Heartbeat.js?v=4';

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
window.__camera = camera; window.__controls = controls; window.__frogState = () => frogState; // debug handles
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
const _lightView = new THREE.Matrix4(), _pts = [];
function fitShadowToView() {
  camera.updateMatrixWorld();
  _pts.length = 0;
  _ctr.set(0, 0, 0);
  for (const [x, y] of _ndc) {
    _ray.set(x, y, 0.5).unproject(camera).sub(camera.position).normalize();
    let t = _ray.y < -1e-4 ? -camera.position.y / _ray.y : SHADOW_MAX_RANGE;
    t = Math.min(t, SHADOW_MAX_RANGE);
    const p = camera.position.clone().addScaledVector(_ray, t);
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

const lilyPads = new LilyPads(pond, { seed: 1 });
scene.add(lilyPads.group);
const splash = new Splash(pond.waterLevel);
const padRipples = new PadRipples(pond);
scene.add(padRipples.group);
scene.add(splash.group);
const bubbles = new Bubbles(pond);
const mouthPosition = new THREE.Vector3();
scene.add(bubbles.group);
// Browsers only allow audio after a gesture; any click/drag on the page unlocks it.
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

// Cute glowing sticky pad / peg where the frog's tongue sticks during slingshot pull-back!
const anchorMarker = new THREE.Group();
const anchorPeg = new THREE.Mesh(
  new THREE.CylinderGeometry(0.06, 0.085, 0.24, 20),
  new THREE.MeshStandardMaterial({ color: '#694e32', roughness: 0.8 })
);
anchorPeg.position.y = 0.12;
anchorPeg.castShadow = true;
anchorMarker.add(anchorPeg);

const anchorRing = new THREE.Mesh(
  new THREE.RingGeometry(0.11, 0.16, 28),
  new THREE.MeshBasicMaterial({ color: '#ff8da1', side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
);
anchorRing.rotation.x = -Math.PI / 2;
anchorRing.position.y = 0.01;
anchorMarker.add(anchorRing);
anchorMarker.visible = false;
scene.add(anchorMarker);

// Slingshot launch trajectory preview arc
const aimLineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
const aimLineMat = new THREE.LineBasicMaterial({ color: '#a8f754', transparent: true, opacity: 0.85 });
const aimLine = new THREE.Line(aimLineGeo, aimLineMat);
aimLine.visible = false;
scene.add(aimLine);

// Landing marker: ring where the predicted arc touches down (green = pad, red = water).
const landMarkerMat = new THREE.MeshBasicMaterial({ color: '#a8f754', side: THREE.DoubleSide, transparent: true, opacity: 0.9, depthWrite: false });
const landMarker = new THREE.Mesh(new THREE.RingGeometry(0.22, 0.3, 32), landMarkerMat);
landMarker.rotation.x = -Math.PI / 2;
landMarker.renderOrder = 2;
landMarker.visible = false;
scene.add(landMarker);

// Power arrows (Fling Frog style): a row of folded lily-leaf arrows fans out from the
// anchor in the launch direction, one lighting up per 1/7 of max pull — 1–3 green,
// 4–5 yellow, 6–7 red. Reads power at a glance instead of an aiming arc.
const POWER_ARROW_COLORS = ['#7ee04a', '#7ee04a', '#7ee04a', '#ffd23a', '#ffd23a', '#ff4a3a', '#ff4a3a'];
const POWER_ARROW_START = 1.2, POWER_ARROW_SPACING = 0.75, POWER_ARROW_SIZE = 0.8;
const powerArrows = new THREE.Group();
powerArrows.visible = false;
scene.add(powerArrows);
new GLTFLoader().loadAsync('./lily-leaf-arrow.glb?v=1').then(gltf => {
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
  POWER_ARROW_COLORS.forEach(col => {
    const pivot = new THREE.Group();
    const m = src.clone(true);
    m.traverse(o => {
      if (!o.isMesh) return;
      o.material = o.material.clone();
      o.material.color.set(col);
      o.material.emissive = new THREE.Color(col);
      o.material.emissiveIntensity = 0.35;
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
}).catch(err => console.warn('lily-leaf-arrow.glb failed to load', err));

function updatePowerArrows(origin, dir, power01, baseY) {
  const n = Math.max(1, Math.ceil(power01 * 7));
  const yaw = Math.atan2(dir.x, dir.z);
  const t = performance.now() / 1000;
  powerArrows.children.forEach((a, i) => {
    a.visible = i < n;
    if (!a.visible) return;
    const d = POWER_ARROW_START + i * POWER_ARROW_SPACING;
    a.position.set(origin.x + dir.x * d, baseY + 0.03, origin.z + dir.z * d);
    a.rotation.y = yaw;
    // The newest arrow pops in; the rest breathe slightly for an arcade pulse.
    const s = (i === n - 1 ? 1.15 : 1) * (1 + 0.05 * Math.sin(t * 9 - i * 0.7));
    a.scale.setScalar(s);
  });
  powerArrows.visible = true;
}

/**
 * Step the same flight physics as animate() (gravity, pond-edge bounce, pad/water touchdown)
 * so the preview arc ends exactly where the frog will land.
 */
function predictLanding(start, vel0) {
  const p = start.clone(), v = vel0.clone(), pts = [p.clone()];
  const h = 1 / 120;
  let padIndex = -1;
  for (let i = 0; i < 600; i++) {
    v.y -= GRAVITY * h;
    p.addScaledVector(v, h);
    const r = Math.hypot(p.x, p.z);
    const limit = pond.radiusToward(p.x, p.z) - 0.55;
    if (r > limit) {
      const nx = p.x / r, nz = p.z / r;
      p.x = nx * limit; p.z = nz * limit;
      const dot = v.x * nx + v.z * nz;
      if (dot > 0) { v.x -= 1.65 * dot * nx; v.z -= 1.65 * dot * nz; }
    }
    if (i % 4 === 0) pts.push(p.clone());
    padIndex = lilyPads.padAt(p.x, p.z, LAND_MARGIN);
    const groundY = lilyPads.surfaceY(padIndex);
    if (v.y < 0 && p.y <= groundY) { p.y = groundY; break; }
  }
  pts.push(p.clone());
  return { pts, landing: p, padIndex };
}

// --- Frog Slingshot & Flight Physics State ---
const MAX_PULL = 4.8; // 2x drag travel for finer power control (launch scales by PULL_POWER_SCALE)
const PULL_POWER_SCALE = 0.5;
// Launch tempo: velocity × LAUNCH_TEMPO and gravity × LAUNCH_TEMPO² keeps the same arc
// shape and distance (range = v²/g) but flies it faster.
const LAUNCH_TEMPO = 1.2;
const GRAVITY = 16.0 * LAUNCH_TEMPO * LAUNCH_TEMPO;
// Landing forgiveness: touching down this far outside a pad's rim still counts, and the
// frog is pulled onto the pad so it doesn't clip off the edge.
const LAND_MARGIN = 0.4;
// Auto-grab ("pad gravity"): while falling toward water, a slow-enough frog shoots its
// tongue at a nearby pad and reels itself onto it. Forgiving, fast arcade hopping.
const CAPTURE = {
  reach: 5.0,       // max horizontal gap from the frog to a pad's rim (m)
  maxHSpeed: 12.0,  // frog must be slower than this horizontally (m/s)
  maxHeight: 7.0,   // and no higher than this above the pad surface (m)
  apexVy: 3.0,      // can grab from just before the top of the arc (vertical speed below this, m/s)
  steer: 18.0,      // how hard the tongue reels the frog toward its landing point (1/s)
  pull: 30.0,       // extra yank along the tongue toward the pad (m/s²): snappier, shorter fall
  maxReelSpeed: 24, // cap on reeled horizontal speed (m/s)
  flyoverRadii: 1.0, // within this many pad radii of a pad's rim (any side, while descending) grabs it at ANY speed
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

const loader = new GLTFLoader();
Promise.all(['./pond-stones.glb', './eelgrass-kit.glb'].map(u => loader.loadAsync(u).catch(err => {
  console.error('Failed to load ' + u, err); return null;
}))).then(([rocks, grass]) => pond.populateBed({ rocks, grass }));
let bass = null;
loader.loadAsync('./bass.glb?v=1').then(gltf => {
  bass = new Bass(gltf, pond);
  scene.add(bass.root);
  bass.viewer = camera;
  bass.onWarn = (pad, x, z, secs) => {
    bubbles.boil(x, z, lilyPads.pads[pad]?.r ?? 2, secs);
    heartbeat(secs);
  };
  bass.onWarnCancel = () => { bubbles.stop(); stopHeartbeat(); };
  bass.onBreach = (x, z) => {
    // Violent strike: big burst, heavy ripple, boom, camera kick.
    bubbles.stop();
    strikeBoom();
    splash.emit(x, z, 5);
    pond.addRipple(x, z, 0.45);
    camShake = 0.45;
  };
  bass.onClose = (pad, x, z) => {
    // Jaw shut on the dumpling: the pad's gone; the frog goes with it if it was still aboard.
    const onIt = pad >= 0 && frogState.padIndex === pad && !frogState.isAirborne && !frogState.inWater;
    const inMouth = frogState.inWater && Math.hypot(frogState.pos.x - x, frogState.pos.z - z) < 3;
    if (pad >= 0) lilyPads.hide(pad);
    if (!onIt && !inMouth) return; // escaped at the last second
    frogState.eaten = true;
    frogState.respawnT = Infinity; // set once the bass is back under
    frogState.vel.set(0, 0, 0);
    frogRoot.visible = false;
  };
  bass.onDone = (pad) => {
    // Bass is back under: regrow the pad, then drop the frog back in once it's there.
    if (pad >= 0) lilyPads.release(pad, 0.6);
    if (frogState.eaten) frogState.respawnT = 1.4;
  };
  window.__bass = bass; window.__pads = lilyPads; // debug handles
}).catch(err => console.error('Failed to load bass.glb', err));
let hawk = null;
loader.loadAsync('./hawk.glb?v=1').then(gltf => {
  hawk = new Hawk(gltf, pond);
  hawk.light = keyLight;
  scene.add(hawk.root, hawk.shadow, hawk.path.mesh, hawk.skyShadow, ...hawk.ghosts);
  hawk.onStrike = (x, z) => {
    splash.emit(x, z, 2.5);
    pond.addRipple(x, z, 0.2);
    camShake = 0.25;
  };
  hawk.onGrab = () => {
    // Snatched: the frog rides in the talons until the hawk is off-screen.
    frogState.eaten = true;
    frogState.carried = true;
    frogState.camHold = true; // camera freezes in place and watches the hawk leave, until respawn
    frogState.respawnT = Infinity;
    frogState.vel.set(0, 0, 0);
  };
  hawk.onDone = (caught) => {
    if (caught && frogState.carried) { frogState.carried = false; frogRoot.visible = false; frogState.respawnT = 0.8; }
  };
  window.__hawk = hawk;
}).catch(err => console.error('Failed to load hawk.glb', err));
loader.load(
  './frog.glb?v=9',
  (gltf) => {
    frogRoot = gltf.scene;
    scene.add(frogRoot);
    pond.addSubmersible(frogRoot);
    frogController = new FrogController(frogRoot);
    document.getElementById('status').textContent = 'Drag frog BACK — tongue sticks like a slingshot! Release to fling!';
    window.__frogReady = true;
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

  // Anchor the sticky tongue tip right at the starting spot (height 0.24m on the peg!)
  dragAnchorWorld.set(anchorXZ.x, 0.24, anchorXZ.z);
  pullSlack.set(0, 0, 0);
  frogState.tongueAnchor.copy(dragAnchorWorld);

  anchorMarker.position.set(anchorXZ.x, 0, anchorXZ.z);
  anchorMarker.visible = true;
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
  frogState.pos.set(
    dragAnchorWorld.x + offset.x,
    0.04 + (clampedDist / MAX_PULL) * 0.14, // subtle tension lift off the ground as you pull taut!
    dragAnchorWorld.z + offset.z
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
    const baseY = frogState.launchPad >= 0 ? lilyPads.surfaceY(frogState.launchPad) : 0;
    updatePowerArrows(dragAnchorWorld, pullVec.clone().normalize(), Math.min(1, pullVec.length() / MAX_PULL), baseY);
  } else {
    powerArrows.visible = false;
  }
}

function releaseSlingshotPull() {
  frogState.isPulling = false;
  powerArrows.visible = false;

  const pullVec = new THREE.Vector3(
    dragAnchorWorld.x - frogState.pos.x,
    0,
    dragAnchorWorld.z - frogState.pos.z
  );

  if (pullVec.length() > 0.18) {
    launchFrog(computeLaunchVelocity(pullVec));
    // Keep tongue taut for a split-second snap as the frog rockets toward the anchor, then retract!
    frogState.slingshotSnapTimer = 0.075;
  } else {
    frogController?.releaseTongue();
    anchorMarker.visible = false;
    frogState.pos.y = 0;
    frogState.squashY = 1.0;
    frogState.stretchZ = 1.0;
  }
}

canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !frogRoot || !frogController || frogState.inWater) return;
  const hit = screenToGround(e.clientX, e.clientY, new THREE.Vector3());
  if (!hit) return;

  if (hit.distanceTo(new THREE.Vector3(frogState.pos.x, 0, frogState.pos.z)) < 1.15) {
    isDragging = true;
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
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (!isDragging) return;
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

window.addEventListener('pointerup', () => {
  if (!isDragging) return;
  isDragging = false;
  useAimCamera = false;
  controls.enabled = true;
  releaseSlingshotPull();
});

function computeLaunchVelocity(pullVec) {
  const powerSlider = parseFloat(document.getElementById('flingPower').value) * powerUps.mods.flingMul;
  const mag = Math.min(pullVec.length(), MAX_PULL) * PULL_POWER_SCALE;
  const dir = pullVec.clone().normalize();
  // Arc loft: scale vertical by `loft` and horizontal by 1/loft — range (2·vx·vy/g) is
  // unchanged, so a lower loft is a flatter, faster hop to the same spot.
  const loft = parseFloat(document.getElementById('arcLoft').value);
  return new THREE.Vector3(
    dir.x * mag * powerSlider * 2.55 / loft,
    Math.max(3.8, mag * powerSlider * 2.5 + 2.2) * loft,
    dir.z * mag * powerSlider * 2.55 / loft
  ).multiplyScalar(LAUNCH_TEMPO);
}

function launchFrog(vel) {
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
  if (!frogController || frogState.isPulling || frogState.inWater) return;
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

// --- Bugs: ~10 flies wander over the pads; the tongue snaps any in reach (even mid-fling). ---
let bugs = null;
const powerUps = new PowerUps();
window.__powerUps = powerUps;
const bugModelCache = {}; // kits are shared by several types: load each file once
Promise.all(Object.entries(BUG_TYPES).map(([key, def]) =>
  (bugModelCache[def.model] ??= loader.loadAsync(def.model)).then(gltf => ({ key, def, gltf }))
)).then(kinds => {
  bugs = new Bugs(kinds, lilyPads);
  scene.add(bugs.group);
  window.__bugs = bugs;
});

function tongueBusy() {
  return frogController.tongueAnim.active || frogController.tonguePin.active || frogController.tonguePin.retracting;
}

function eatBugTarget(bug) {
  if (!frogController || !bug || tongueBusy()) return false;
  bug.targeted = true;
  if (!frogState.isAirborne) {
    frogState.yaw = Math.atan2(bug.mesh.position.x - frogState.pos.x, bug.mesh.position.z - frogState.pos.z);
  }
  frogController.dartTongue(bug.mesh.position, () => {
    frogController.eatBug((bug.def.mass ?? frogController.bugMass) * powerUps.mods.massMul);
    if (bug.def.powerUp) powerUps.grant(bug.def.powerUp, { frogController, frogState, bug });
    bugs.eat(bug, frogState.pos);
  }, () => { bug.targeted = false; }); // interrupted dart: let the bug fly on

  return true;
}

/** Spacebar: lash at the nearest bug within a slightly longer manual reach. */
function dartAtFly() {
  if (!bugs || !frogController || frogState.isPulling || frogState.inWater) return;
  eatBugTarget(bugs.nearest(frogState.pos, bugs.opts.reach * 1.5 * powerUps.mods.reachMul));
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
  anchorMarker.visible = false;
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
  if (e.code === 'Space') { e.preventDefault(); dartAtFly(); }
  if (e.code === 'KeyF') startDemoSlingshot();
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// --- Main Loop ---
const FRAME_MS = 1000 / 60;
let nextFrameAt = 0;
let previousFrameAt;
let elapsedTime = 0;

document.addEventListener('visibilitychange', () => {
  previousFrameAt = undefined;
  nextFrameAt = 0;
});

function animate(now) {
  requestAnimationFrame(animate);
  // Keep a fractional deadline so 120/144 Hz displays average 60 updates/s.
  // A small tolerance absorbs the rounding of browser frame timestamps.
  if (document.hidden || now + 0.5 < nextFrameAt) return;
  if (!nextFrameAt || now - nextFrameAt >= FRAME_MS) nextFrameAt = now;
  nextFrameAt += FRAME_MS;
  const seconds = previousFrameAt === undefined ? 0 : (now - previousFrameAt) / 1000;
  previousFrameAt = now;
  elapsedTime += seconds;
  const rawDt = Math.min(seconds, 0.05);
  const dt = rawDt * frogState.timeScale * powerUps.mods.timeScale;
  pond.update(elapsedTime);

  if (bugs) {
    powerUps.update(rawDt);
    bugs.update(dt, elapsedTime, frogState.pos);
    if (frogController && !frogState.isPulling && !frogState.inWater && !frogState.eaten && !frogState.carried) {
      eatBugTarget(bugs.nearest(frogState.pos, bugs.opts.reach * powerUps.mods.reachMul));
    }
  }

  if (frogRoot && frogController) {
    frogState.prevPos.copy(frogState.pos);

    // 1. Automated Demo Slingshot Pull-Back Sequence (if triggered via button / F)
    if (demoPull.active) {
      demoPull.t += dt;
      const f = Math.min(1.0, demoPull.t / demoPull.duration);
      const easeOut = 1.0 - Math.pow(1.0 - f, 2.2);
      const targetXZ = demoPull.anchor.clone().addScaledVector(demoPull.pullDir, demoPull.maxDist * easeOut);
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
      if (frogState.slingshotSnapTimer <= 0) {
        frogController.releaseTongue();
        anchorMarker.visible = false;
      }
    }

    // 3. Airborne Flight & Bouncy Ground Landing Physics
    if (frogState.isAirborne) {
      frogState.vel.y -= GRAVITY * dt;
      frogState.pos.addScaledVector(frogState.vel, dt);

      const r = Math.hypot(frogState.pos.x, frogState.pos.z);
      const limit = pond.radiusToward(frogState.pos.x, frogState.pos.z) - 0.55;
      if (r > limit) {
        const nx = frogState.pos.x / r;
        const nz = frogState.pos.z / r;
        frogState.pos.x = nx * limit;
        frogState.pos.z = nz * limit;
        const dot = frogState.vel.x * nx + frogState.vel.z * nz;
        if (dot > 0) {
          frogState.vel.x -= 1.65 * dot * nx;
          frogState.vel.z -= 1.65 * dot * nz;
        }
      }

      const hSpeed = Math.hypot(frogState.vel.x, frogState.vel.z);
      const targetPitch = -Math.atan2(frogState.vel.y, Math.max(hSpeed, 2.5)) * 0.72;
      frogState.pitch = THREE.MathUtils.lerp(frogState.pitch, targetPitch, 1 - Math.exp(-10 * dt));

      updatePadCapture(dt);

      let landPad = lilyPads.padAt(frogState.pos.x, frogState.pos.z, LAND_MARGIN);
      if (frogState.capturePad >= 0) landPad = frogState.capturePad; // tongue holds: lands on its pad, never drowns
      const groundY = lilyPads.surfaceY(landPad);
      if (frogState.pos.y <= groundY) {
        frogState.pos.y = groundY;
        if (frogState.capturePad >= 0) {
          frogState.capturePad = -1;
          frogController.releaseTongue();
        }
        if (landPad < 0) {
          // Missed every pad: splash scales with momentum (mass · entry speed).
          enterWater(frogController.mass * frogState.vel.length() / 9);
        } else {
        // Sticky landing: the frog always grabs the pad it hits, no bounce-off.
        // Impact speed only drives the squash and the pad's dip.
        // Arcade landing: the tongue reeled the frog in mid-air, so it always sits dead center.
        const lp = lilyPads.pads[landPad];
        frogState.pos.x = lp.x;
        frogState.pos.z = lp.z;
        landingSplat();
        lilyPads.impact(landPad, frogController.mass, frogState.vel.y);
        lilyPads.push(landPad, frogController.mass, frogState.vel.x, frogState.vel.z);
        {
          // Landing ripple: a ring around the pad, stronger for harder/heavier landings.
          const amp = Math.min(0.35, 0.05 + frogController.mass * frogState.vel.length() * 0.004);
          padRipples.land(lp.x, lp.z, lp.r, amp / 0.15);
          pond.addRipple(lp.x, lp.z, amp * 0.5); // soft surface wobble underneath
        }
        const impact = Math.min(Math.abs(frogState.vel.y) / 10, 1);
        frogState.vel.set(0, 0, 0);
        frogState.isAirborne = false;
        frogState.squashY = THREE.MathUtils.lerp(0.82, 0.66, impact);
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
      frogState.pitch = THREE.MathUtils.lerp(frogState.pitch, 0.55, 1 - Math.exp(-1.5 * dt));
      frogState.roll = Math.sin(frogState.waterT * 2.1) * 0.12;
      if (frogState.waterT > WATER_RESPAWN_TIME && !frogState.eaten) respawnFrog();
    }


    // 3b. Pads: load detection → float/sink physics → frog rides its pad's surface.
    frogState.padIndex = lilyPads.updateLoads([{
      x: frogState.pos.x, z: frogState.pos.z,
      mass: frogController.mass,
      grounded: !frogState.isAirborne && !frogState.inWater,
    }])[0];
    const onPad = frogState.padIndex;
    const rideFrom = onPad >= 0 ? { x: lilyPads.pads[onPad].x, z: lilyPads.pads[onPad].z } : null;
    const sunkPads = lilyPads.step(dt);
    if (rideFrom && !frogState.isAirborne && !frogState.inWater) {
      // Ride the drifting pad.
      frogState.pos.x += lilyPads.pads[onPad].x - rideFrom.x;
      frogState.pos.z += lilyPads.pads[onPad].z - rideFrom.z;
    }
    for (const b of lilyPads.bumps || []) if (b.speed > 0.3) pond.addRipple(b.x, b.z, Math.min(0.2, b.speed * 0.05));
    for (const i of sunkPads) {
      const p = lilyPads.pads[i];
      splash.emit(p.x, p.z, p.r * 0.45);
      pond.addRipple(p.x, p.z, 0.08);
    }
    if (sunkPads.includes(onPad)) {
      frogState.padIndex = -1;
      enterWater(0.5, false);
    }
    if (!frogState.isAirborne && !frogState.inWater) frogState.pos.y = lilyPads.surfaceAt(frogState.padIndex, frogState.pos.x, frogState.pos.z);

    // Bass: a frog that lingers on one pad becomes a target.
    if (frogState.padIndex >= 0 && frogState.padIndex === frogState.idlePad && !frogState.isAirborne) frogState.idleT += dt;
    else { frogState.idlePad = frogState.padIndex; frogState.idleT = 0; }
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
    bass?.update(dt, {
      pos: frogState.pos,
      inWater: frogState.inWater && !frogState.eaten,
      padIndex: frogState.eaten ? -1 : frogState.padIndex,
      idleT: frogState.idleT,
    }, lilyPads);
    hawk?.update(dt, {
      pos: frogState.pos,
      padIndex: frogState.padIndex,
      grounded: !frogState.isAirborne && !frogState.inWater,
      available: !frogState.eaten && !frogState.inWater,
    }, lilyPads, bass ? bass.state !== 'lurk' : false);
    if (frogState.carried && hawk) {
      hawk.talons(frogState.pos);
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
    frogRoot.scale.set(invSq, frogState.squashY, frogState.stretchZ);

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
    const lookTarget = frogState.camHold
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
    if (camFollowEl.checked && !frogState.isPulling && !userOrbiting && !frogState.camHold) {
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

  lilyPads.update(elapsedTime, camera.position);
  splash.update(dt);
  padRipples.update(dt, lilyPads.pads);
  bubbles.update(dt);
  controls.update();
  updateDebugReadout();
  // Camera kick: jitter for this frame only, so OrbitControls never sees the offset.
  let shook = null;
  if (camShake > 0.005) {
    shook = camera.position.clone();
    camera.position.x += (Math.random() - 0.5) * camShake;
    camera.position.y += (Math.random() - 0.5) * camShake;
    camera.position.z += (Math.random() - 0.5) * camShake;
    camShake *= Math.exp(-9 * rawDt);
  }
  hawk?.renderShadow(renderer);
  renderer.render(scene, camera);
  if (shook) camera.position.copy(shook);
}

const _tmpVel = new THREE.Vector3();
const _captureTarget = new THREE.Vector3();

/** Point the reeling tongue sticks to: the pad's dead center. */
function captureTargetOn(i, out) {
  const p = lilyPads.pads[i];
  return out.set(p.x, lilyPads.surfaceY(i) + 0.24, p.z);
}

/** Airborne auto-grab: find a pad to tongue, then steer the fall onto it. */
function updatePadCapture(dt) {
  const fs = frogState;
  // Lost the pad (it sank) → let go and fall.
  if (fs.capturePad >= 0 && lilyPads.pads[fs.capturePad].underTimer > 0) {
    fs.capturePad = -1;
    frogController.releaseTongue();
  }

  if (fs.capturePad < 0) {
    if (fs.vel.y >= CAPTURE.apexVy) return;
    // Lock on: an arc already headed for a pad always tongues that pad's center.
    let best = predictLanding(fs.pos, fs.vel).padIndex;
    // A real fling must never be reeled back to the pad it left (big pads catch short arcs).
    if (best === fs.launchPad) best = -1;
    // Rescue grab: arc misses, but a slow frog can still tongue a nearby pad.
    // Flyover grab: skimming close over a pad grabs it even when flying fast.
    if (best < 0) {
      const slow = Math.hypot(fs.vel.x, fs.vel.z) <= CAPTURE.maxHSpeed;
      let best01 = Infinity;
      for (let i = 0; i < lilyPads.pads.length; i++) {
        const p = lilyPads.pads[i];
        if (p.underTimer > 0) continue;
        // Never snap back to the launch pad: any fling should leave it.
        if (i === fs.launchPad) continue;
        const h = fs.pos.y - lilyPads.surfaceY(i);
        if (h < 0 || h > CAPTURE.maxHeight) continue;
        const gap = Math.hypot(fs.pos.x - p.x, fs.pos.z - p.z) - p.r;
        // Tongue reach scales with the pad: within 1 radius of its rim, front/back/side.
        const reach = slow ? Math.max(CAPTURE.reach, p.r * CAPTURE.flyoverRadii) : p.r * CAPTURE.flyoverRadii;
        const gap01 = gap / reach; // pick the pad that's closest relative to its reach
        if (gap01 <= 1 && gap01 < best01) { best = i; best01 = gap01; }
      }
    }
    if (best < 0) return;
    fs.capturePad = best;
  }

  // Reel: pick the horizontal velocity that touches down on the target exactly when
  // gravity brings the frog to pad height, and blend toward it.
  const target = captureTargetOn(fs.capturePad, _captureTarget);
  frogController.pinTongueTo(target);
  const dy = Math.max(fs.pos.y - lilyPads.surfaceY(fs.capturePad), 0);
  const tHit = Math.max((fs.vel.y + Math.sqrt(fs.vel.y * fs.vel.y + 2 * GRAVITY * dy)) / GRAVITY, 0.08);
  let vx = (target.x - fs.pos.x) / tHit, vz = (target.z - fs.pos.z) / tHit;
  const vm = Math.hypot(vx, vz);
  if (vm > CAPTURE.maxReelSpeed) { vx *= CAPTURE.maxReelSpeed / vm; vz *= CAPTURE.maxReelSpeed / vm; }
  // Final moments: take the exact velocity so touchdown lands dead center.
  const k = tHit < 0.2 ? 1 : 1 - Math.exp(-CAPTURE.steer * dt);
  fs.vel.x += (vx - fs.vel.x) * k;
  fs.vel.z += (vz - fs.vel.z) * k;
  // Tongue yank: pull straight along the tongue, so the frog gets hauled down onto the pad.
  const tx = target.x - fs.pos.x, ty = target.y - fs.pos.y, tz = target.z - fs.pos.z;
  const tl = Math.hypot(tx, ty, tz);
  if (tl > 0.05 && ty < 0) fs.vel.y += (ty / tl) * CAPTURE.pull * dt;
}

const WATER_RESPAWN_TIME = 2.5; // seconds underwater before the frog drops back onto the spawn pad

/** Frog hits open water (missed a pad, or its pad sank). */
function enterWater(strength, fx = true) {
  if (frogState.inWater) return;
  if (frogState.capturePad >= 0) { frogState.capturePad = -1; frogController?.releaseTongue(); }
  frogState.inWater = true;
  frogState.isAirborne = false;
  frogState.waterT = 0;
  frogState.vel.x *= 0.3;
  frogState.vel.z *= 0.3;
  frogState.vel.y = Math.min(frogState.vel.y * 0.25, -0.6);
  frogState.squashY = 0.8;
  if (fx) splash.emit(frogState.pos.x, frogState.pos.z, strength);
  pond.addRipple(frogState.pos.x, frogState.pos.z, 0.05 + 0.04 * Math.min(strength, 3));
}

/** Placeholder until rules decide (respawn / swim / elimination): drop onto the spawn pad. */
function respawnFrog() {
  const spawn = lilyPads.pads[0];
  frogState.inWater = false;
  frogState.eaten = false;
  frogState.carried = false;
  frogState.camHold = false;
  frogState.respawnDrop = true;
  if (frogRoot) frogRoot.visible = true;
  frogState.isAirborne = true;
  frogState.pos.set(spawn.x, 4, spawn.z);
  frogState.prevPos.copy(frogState.pos);
  frogState.vel.set(0, 0, 0);
  frogState.pitch = 0;
  frogState.roll = 0;
}

// --- Debug readout: live tuning numbers (camera framing + fling feel) ---
// --- Tuning panel tabs ---
document.querySelectorAll('.tabs .tab').forEach((tab) => tab.addEventListener('click', () => {
  document.querySelectorAll('.tabs .tab').forEach((t) => t.classList.toggle('active', t === tab));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.dataset.panel === tab.dataset.tab));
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
bindSlider('grabReach', 1, (v) => { CAPTURE.reach = v; });
bindSlider('grabSpeed', 1, (v) => { CAPTURE.maxHSpeed = v; });
bindSlider('grabHeight', 1, (v) => { CAPTURE.maxHeight = v; });
bindSlider('grabSteer', 0, (v) => { CAPTURE.steer = v; });
bindSlider('grabPull', 0, (v) => { CAPTURE.pull = v; });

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
    `Pads           ${debugValues.padCount}  (seed ${padSeed}, density ${debugValues.padDensity.toFixed(2)})` + frogLine;
}
document.getElementById('btnCopyDebug').addEventListener('click', (e) => {
  navigator.clipboard?.writeText(JSON.stringify(debugValues, null, 2));
  e.target.textContent = 'Copied!';
  setTimeout(() => (e.target.textContent = 'Copy values'), 1200);
});

requestAnimationFrame(animate);
