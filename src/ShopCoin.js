// SHOP COIN: the frog coin model in the Shop's wallet pill. Every 5 s it flips and lands heads or tails at random.
// Renders only while its canvas is on screen.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const FLIP_EVERY = 5, FLIP_TIME = 0.9;

export function initShopCoin(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 1.2;
  scene.add(new THREE.HemisphereLight(0xfff6d8, 0x553311, 1.0));
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
  camera.position.z = 4.6; // coin is radius 1, facing +Z; leaves room for the edge to swing toward the camera
  const pivot = new THREE.Group();
  scene.add(pivot);
  new GLTFLoader().loadAsync('./frog-coin.glb').then(g => pivot.add(g.scene))
    .catch(err => console.warn('frog-coin.glb failed to load', err));

  let spin = 0, face = 0, from = 0, to = 0, flipT = -1, wait = FLIP_EVERY, last = performance.now();
  const ease = t => 1 - Math.pow(1 - t, 3) * (1 - t * 0.4); // fast toss, soft landing
  const tick = (now) => {
    requestAnimationFrame(tick);
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (!canvas.offsetParent) return; // shop hidden
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * renderer.getPixelRatio())) renderer.setSize(w, h, false);
    if (flipT < 0 && (wait -= dt) <= 0) {
      face = Math.random() < 0.5 ? 0 : 1; // 0 = heads, 1 = tails
      from = spin % (Math.PI * 2);
      to = (2 + Math.floor(Math.random() * 2)) * Math.PI * 2 + face * Math.PI;
      flipT = 0;
    }
    if (flipT >= 0) {
      flipT = Math.min(1, flipT + dt / FLIP_TIME);
      spin = from + (to - from) * ease(flipT);
      pivot.position.y = Math.sin(flipT * Math.PI) * 0.25;
      if (flipT === 1) { flipT = -1; wait = FLIP_EVERY; spin = face * Math.PI; }
    }
    // Flip about the vertical axis so tails lands upright; a slow wobble on top catches the light.
    const t = now / 1000;
    pivot.rotation.set(Math.sin(t * 0.8) * 0.22, spin + Math.sin(t * 0.55) * 0.35, Math.sin(t * 0.4) * 0.05);
    renderer.render(scene, camera);
  };
  requestAnimationFrame(tick);
}

// Price-tag coins: bake one full spin of the frog coin into a sprite strip once, so every Shop tile can show the
// real coin without its own WebGL context. CSS steps through the strip on hover (see .shop-item .coin).
const SPRITE_FRAMES = 24, SPRITE_PX = 96;
export function bakeCoinSprite() {
  new GLTFLoader().loadAsync('./frog-coin.glb').then(g => {
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(SPRITE_PX * SPRITE_FRAMES, SPRITE_PX, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.setScissorTest(true);
    const scene = new THREE.Scene();
    scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 1.2;
    scene.add(new THREE.HemisphereLight(0xfff6d8, 0x553311, 1.0));
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
    camera.position.z = 4.2;
    scene.add(g.scene);
    for (let i = 0; i < SPRITE_FRAMES; i++) {
      renderer.setViewport(i * SPRITE_PX, 0, SPRITE_PX, SPRITE_PX);
      renderer.setScissor(i * SPRITE_PX, 0, SPRITE_PX, SPRITE_PX);
      g.scene.rotation.set(0.12, (i / SPRITE_FRAMES) * Math.PI * 2, 0);
      renderer.render(scene, camera);
    }
    document.documentElement.style.setProperty('--coin-sprite', `url(${renderer.domElement.toDataURL('image/png')})`);
    renderer.dispose(); renderer.forceContextLoss();
  }).catch(err => console.warn('coin sprite bake failed', err));
}
