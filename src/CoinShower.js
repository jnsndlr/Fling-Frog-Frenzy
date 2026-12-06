// COIN SHOWER — round-over celebration: frog coins tumble down over the screen, spinning and
// glinting. Runs in its own transparent overlay canvas so it sits above the round-over card.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

let coinProto = null;
const ready = new GLTFLoader().loadAsync('./frog-coin.glb').then(g => { coinProto = g.scene; })
  .catch(err => console.warn('frog-coin.glb failed to load', err));

let renderer, scene, camera, glint, coins = [], last = 0, running = false;

function setup() {
  renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  Object.assign(renderer.domElement.style, { position: 'fixed', inset: '0', pointerEvents: 'none', zIndex: '9999' });
  document.body.appendChild(renderer.domElement);
  scene = new THREE.Scene();
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 1.2;
  camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  camera.position.z = 20;
  scene.add(new THREE.HemisphereLight(0xfff6d8, 0x553311, 1.0));
  glint = new THREE.PointLight(0xffffff, 0, 30, 1.2); // sweeps across now and then for a sparkle
  scene.add(glint);
  addEventListener('resize', resize);
  resize();
}

function resize() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}

/** Visible half-height/half-width of the view at z = 0. */
const halfView = () => { const h = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.position.z; return [h * camera.aspect, h]; };

/** Shower coins for a round payout: more coins the more you earned. */
export async function showerCoins(earned) {
  if (!(earned > 0)) return;
  await ready;
  if (!coinProto) return;
  if (!renderer) setup();
  const n = Math.min(90, Math.round(4 + earned / 6));
  const [hw, hh] = halfView();
  for (let i = 0; i < n; i++) {
    const m = coinProto.clone();
    const s = 0.55 + Math.random() * 0.25;
    m.scale.setScalar(s);
    m.position.set((Math.random() * 2 - 1) * hw * 0.95, hh + 1.5 + Math.random() * 1.5, (Math.random() * 2 - 1) * 3);
    m.rotation.set(Math.random() * 6.3, Math.random() * 6.3, Math.random() * 6.3);
    scene.add(m);
    coins.push({ m, delay: (i / n) * Math.min(2.2, 0.6 + n * 0.03) + Math.random() * 0.15,
      vy: -(2 + Math.random() * 2), vx: (Math.random() * 2 - 1) * 0.8,
      spin: new THREE.Vector3((Math.random() * 2 - 1) * 3, 4 + Math.random() * 5, (Math.random() * 2 - 1) * 2) });
  }
  if (!running) { running = true; last = performance.now(); requestAnimationFrame(tick); }
}

function tick(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  const [hw, hh] = halfView();
  const t = now / 1000;
  // A soft highlight drifting side to side catches the coins' faces as they turn.
  glint.position.set(Math.sin(t * 1.3) * hw, Math.cos(t * 0.9) * hh * 0.6, 6);
  glint.intensity = 40 + 30 * Math.sin(t * 2.7);
  for (let i = coins.length - 1; i >= 0; i--) {
    const c = coins[i];
    if (c.delay > 0) { c.delay -= dt; continue; }
    c.vy -= 9 * dt;
    c.m.position.x += c.vx * dt;
    c.m.position.y += c.vy * dt;
    c.m.rotation.x += c.spin.x * dt; c.m.rotation.y += c.spin.y * dt; c.m.rotation.z += c.spin.z * dt;
    if (c.m.position.y < -hh - 2) { scene.remove(c.m); coins.splice(i, 1); }
  }
  renderer.render(scene, camera);
  if (coins.length) requestAnimationFrame(tick);
  else { running = false; renderer.clear(); }
}
