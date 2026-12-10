// ==============================================================================
// SLOT 3D — draws the modelled pond slot machine (art/build-slot-machine.py) for SlotUI.js.
//
// Reel art: scripts/generate-reel-strips.mjs draws one tall strip per reel and lists its face
// order in art/reel-strips.json. A drum shows 9 faces around, but the Sky and Twist strips are
// longer than that, so the drums never turn: each one scrolls its texture under the payline.
// `pos` counts faces (integer = that face dead center) and falls while spinning, so faces
// travel downward. The marquee bulbs (Bulb_00..21 round the window, 22..28 over the arch)
// light up on open, blink while idle, chase during a spin and flash on the result. After a registry change: regenerate the strips, rebuild the model, then
// `npm run compress -- slot-machine`.
// ==============================================================================
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import strips from '../art/reel-strips.json';

const NODES = { mode: 'Wheel_Left', sky: 'Wheel_Center', twist: 'Wheel_Right' };
const PER_REV = strips.slotsPerRevolution;
const LOCKED_TINT = 0.55;
const IDLE_MS = 3000; // a pullable lever left alone this long starts asking for it
const WIGGLE_MS = 700, WIGGLE_EVERY_MS = 1600, WIGGLE_RAD = 0.09;
const GLOW_SIZE = 0.56; // across, in model units (the knob is 0.24)
const PANEL = { y: 0.245, z: 0.43 }; // the cabinet's lower front panel (Base_FrontInset), where SlotUI puts Hold
const RING_BULBS = 22, ARCH_BULBS = 7, BULB_HALO = 0.19;
const POWER_MS = 1100, PARTY_MS = 1300, JACKPOT_MS = 3000;
// glTF can't carry Blender's procedural shaders, so these arrive white: colour them here
// (the same hexes as create_materials in art/build-slot-machine.py). Wood: [base, grain].
const WOOD = { Mat_Wood_Main: [0x8e481d, 0x602c0e], Mat_Wood_Light: [0xb3632b, 0x834219], Mat_Wood_Dark: [0x4a210d, 0x2e1206] };
const FLAT = { Mat_Text_Green: 0x9fe020, Mat_Text_Cream: 0xffeba4 };

/** Wavy horizontal grain from world position (the model has no UVs; the cabinet never moves). */
function woodGrain(mat, [base, grain]) {
  mat.color.set(base);
  const dark = new THREE.Color(grain);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.grainColor = { value: dark };
    shader.vertexShader = 'varying vec3 vGrain;\n' + shader.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\nvGrain = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = 'uniform vec3 grainColor;\nvarying vec3 vGrain;\n' + shader.fragmentShader.replace('#include <color_fragment>',
      `#include <color_fragment>
      float warp = sin(vGrain.x * 7.0 + sin(vGrain.z * 9.0)) * 1.6 + sin(vGrain.x * 19.0 + vGrain.y * 5.0) * 0.5;
      float band = 0.5 + 0.5 * sin(vGrain.y * 95.0 + vGrain.z * 40.0 + warp);
      diffuseColor.rgb = mix(diffuseColor.rgb, grainColor, 0.7 * smoothstep(0.35, 1.0, band));`);
  };
  mat.customProgramCacheKey = () => 'wood';
  mat.needsUpdate = true;
}

const mod = (a, n) => ((a % n) + n) % n;
const easeOut = (u) => 1 - Math.pow(1 - u, 3);
const easeInOut = (u) => u * u * (3 - 2 * u);

/** How lit bulb `i` should be (0..1), `t` ms into the light show `mode`. */
function bulbLevel(mode, i, t) {
  const ring = i < RING_BULBS, k = ring ? i : i - RING_BULBS;
  const fromEnd = Math.min(k, ARCH_BULBS - 1 - k); // arch: 0 at both ends, 3 at the crown
  if (mode === 'power') { // fill round the window and up both sides of the arch, then flash
    if (t > POWER_MS - 250) return 1;
    return t > (ring ? k * 28 : 200 + fromEnd * 130) ? 1 : 0;
  }
  if (mode === 'spin') { // two comets chasing round the window; rings running up the arch
    if (ring) return Math.max(0, 1 - mod(t / 32 - k, RING_BULBS / 2) / 5);
    return Math.max(0, 1 - mod(t / 90 - fromEnd, 4) / 2);
  }
  if (mode === 'party') return Math.floor(t / 130) % 2 ? 0.1 : 1;
  if (mode === 'jackpot') return mod(k + Math.floor(t / 80), 3) === 0 || Math.floor(t / 400) % 3 === 2 ? 1 : 0.1;
  return (k + Math.floor(t / 550)) % 2 ? 0.3 : 0.85; // idle: every other bulb, swapping
}

/** A soft gold halo that always faces the camera; the knob in front of it hides its middle. */
function glowSprite(size = GLOW_SIZE) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d'), fill = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  fill.addColorStop(0, 'rgba(255,224,110,1)');
  fill.addColorStop(0.45, 'rgba(255,214,70,0.95)');
  fill.addColorStop(1, 'rgba(255,190,40,0)');
  g.fillStyle = fill;
  g.fillRect(0, 0, 128, 128);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, toneMapped: false }));
  sprite.scale.setScalar(size);
  sprite.visible = false;
  return sprite;
}

export class Slot3D {
  /** onLever(): the lever was clicked. onLayout({ at, unit }): panel spot under each reel (0..1 of the canvas), px per model unit. */
  constructor({ onLever, onLayout } = {}) {
    this.onLayout = onLayout;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'slot-3d';
    this.reels = {};
    for (const id in NODES) {
      const faces = strips.reels[id].faces.map(f => f.id);
      this.reels[id] = { faces, pos: 0, anim: null, map: null, mat: null, locked: false };
    }
    this.renderer = null;
    this.visible = false;
    this.dirty = true;
    this.lastNow = 0;
    this.pullAction = null;
    this.bulbs = [];
    this.powerAt = 0;
    this.party = null; // { mode, at, until } after a result

    this.ready = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync('./slot-machine.glb')
      .then(gltf => this._build(gltf))
      .catch(err => console.warn('Failed to load slot-machine.glb', err));

    const ray = new THREE.Raycaster(), p = new THREE.Vector2();
    const onLeverHit = (e) => {
      if (!this.lever) return false;
      const b = this.canvas.getBoundingClientRect();
      p.set((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2);
      ray.setFromCamera(p, this.camera);
      return ray.intersectObjects(this.leverParts, true).length > 0;
    };
    this.canvas.addEventListener('click', (e) => { if (onLeverHit(e)) onLever?.(); });
    this.canvas.addEventListener('pointermove', (e) => {
      this.canvas.style.cursor = this.leverLive && onLeverHit(e) ? 'pointer' : '';
    });
    this.leverLive = false; // set by SlotUI: whether a click would do anything
    this.idleSince = 0;
    new ResizeObserver(() => this._resize()).observe(this.canvas);
  }

  /** Start or stop drawing (the overlay opened or closed). */
  show(on) {
    if (on === this.visible) return;
    this.visible = on;
    if (!on) { for (const id in this.reels) this._finish(this.reels[id]); this.mixer?.stopAllAction(); this._calm(); return; }
    this._initRenderer();
    this.dirty = true;
    this.lastNow = this.idleSince = this.powerAt = performance.now();
    this.party = null;
    const frame = (now) => {
      if (!this.visible) return;
      requestAnimationFrame(frame);
      this._update(now);
    };
    requestAnimationFrame(frame);
  }

  /** Park a reel on a face, no animation. */
  setFace(id, faceId) {
    const r = this.reels[id];
    this._finish(r);
    r.pos = this._index(r, faceId);
    this._scroll(r);
  }

  setLocked(id, locked) {
    const r = this.reels[id];
    r.locked = locked;
    r.mat?.color.setScalar(locked ? LOCKED_TINT : 1);
    this.dirty = true;
  }

  pull() {
    this._calm(); // the clip must start from rest, not mid-wiggle
    this.pullAction?.reset().play();
  }

  /** The reels landed: flash the bulbs (longer and busier for a jackpot). */
  celebrate(jackpot) {
    const at = performance.now();
    this.party = { mode: jackpot ? 'jackpot' : 'party', at, until: at + (jackpot ? JACKPOT_MS : PARTY_MS) };
  }

  _lights(now, dt) {
    let mode = 'idle', since = this.powerAt;
    if (Object.values(this.reels).some(r => r.anim)) { mode = 'spin'; this.party = null; since = 0; }
    else if (this.party && now < this.party.until) { mode = this.party.mode; since = this.party.at; }
    else if (now - this.powerAt < POWER_MS) mode = 'power';
    const ease = 1 - Math.exp(-dt * 28); // a filament's short warm-up and fade
    this.bulbs.forEach((b, i) => {
      const want = bulbLevel(mode, i, now - since);
      if (Math.abs(want - b.level) < 0.005) return;
      b.level += (want - b.level) * ease;
      this._lightBulb(b);
    });
  }

  _lightBulb(b) {
    b.mat.color.copy(b.base).multiplyScalar(0.3 + 0.7 * b.level);
    b.mat.emissiveIntensity = 1.5 * b.level;
    b.halo.material.opacity = 0.8 * b.level;
    this.dirty = true;
  }

  /** The player did something: put off the lever's idle hint. */
  touch() {
    this.idleSince = performance.now();
    this._calm();
  }

  _calm() {
    if (!this.glow?.visible) return;
    this.glow.visible = false;
    this.lever.quaternion.copy(this.leverRest);
    this.knob.emissiveIntensity = 0;
    this.dirty = true;
  }

  /** Untouched and pullable: pulse a halo round the knob and shake the lever now and then. */
  _hint(now) {
    if (!this.glow) return;
    if (!this.leverLive || this.pullAction?.isRunning()) { this.idleSince = now; this._calm(); return; }
    const t = now - this.idleSince - IDLE_MS;
    if (t < 0) return;
    const pulse = 0.5 + 0.5 * Math.sin(t / 220);
    this.glow.visible = true;
    this.glow.material.opacity = 0.55 + 0.45 * pulse;
    this.glow.scale.setScalar(GLOW_SIZE * (0.92 + 0.16 * pulse));
    this.knob.emissiveIntensity = 0.35 * pulse;
    const u = (t % WIGGLE_EVERY_MS) / WIGGLE_MS;
    const swing = u < 1 ? Math.sin(u * Math.PI * 6) * (1 - u) * WIGGLE_RAD : 0;
    this.lever.quaternion.setFromAxisAngle(this.zAxis, swing).multiply(this.leverRest);
    this.dirty = true;
  }

  /**
   * Spin a reel for `ms` and land on `faceId`. With `tease`, a neighbouring face the caller
   * calls rare (isRare(faceId)) gets a near miss. Resolves once the reel has stopped.
   */
  spin(id, faceId, { ms, delay = 0, tease = false, isRare } = {}) {
    const r = this.reels[id];
    this._finish(r);
    const n = r.faces.length, target = this._index(r, faceId);
    let dist = mod(r.pos - target, n);
    while (dist < ms / 80) dist += n;
    const from = r.pos, end = from - dist;
    // Near miss: stop short on the face that comes before the target and creep one more, or
    // roll most of the way to the face after it and fall back.
    let hold = 0;
    if (tease && isRare && !isRare(faceId)) {
      if (isRare(r.faces[mod(target + 1, n)])) hold = 1;
      else if (isRare(r.faces[mod(target - 1, n)])) hold = -0.45;
    }
    return new Promise(resolve => {
      const a = { start: performance.now() + delay, ms, from, mid: end + hold, end, wait: hold ? 320 : 0, creep: hold ? 400 : 0, resolve };
      // A timer ends the spin, so a hidden tab (no animation frames) still gets its result.
      a.timer = setTimeout(() => this._finish(r), delay + ms + a.wait + a.creep);
      r.anim = a;
    });
  }

  _index(r, faceId) {
    const i = r.faces.indexOf(faceId);
    if (i < 0) console.warn(`No reel art for "${faceId}": regenerate the reel strips`);
    return Math.max(0, i);
  }

  _finish(r) {
    const a = r.anim;
    if (!a) return;
    r.anim = null;
    clearTimeout(a.timer);
    r.pos = mod(a.end, r.faces.length);
    this._scroll(r);
    a.resolve();
  }

  _scroll(r) {
    if (!r.map) return;
    const n = r.faces.length;
    r.map.offset.y = mod((r.pos + 0.5 - PER_REV / 2) / n, 1);
    this.dirty = true;
  }

  _update(now) {
    const dt = Math.max(0, now - this.lastNow) / 1000; // uncapped: the lever keeps wall time, like the reels
    this.lastNow = now;
    for (const id in this.reels) {
      const r = this.reels[id], a = r.anim;
      if (!a) continue;
      const t = now - a.start;
      if (t < 0) continue;
      if (t < a.ms) r.pos = a.from + (a.mid - a.from) * easeOut(t / a.ms);
      else if (t < a.ms + a.wait) r.pos = a.mid;
      else r.pos = a.mid + (a.end - a.mid) * easeInOut(Math.min(1, (t - a.ms - a.wait) / (a.creep || 1)));
      this._scroll(r);
    }
    if (this.pullAction?.isRunning()) { this.mixer.update(dt); this.dirty = true; }
    this._hint(now);
    this._lights(now, dt);
    if (this.dirty && this.scene && this.renderer) { this.renderer.render(this.scene, this.camera); this.dirty = false; }
  }

  _build(gltf) {
    this.model = gltf.scene;
    this.scene = new THREE.Scene();
    this.scene.add(this.model);
    const sun = new THREE.DirectionalLight(0xfff0d8, 1.4);
    sun.position.set(-2, 3, 4);
    this.scene.add(sun);
    this.camera = new THREE.PerspectiveCamera(24, 1.4, 0.1, 50);

    const done = new Set();
    this.model.traverse(o => {
      const m = o.material;
      if (!m || done.has(m)) return;
      done.add(m);
      if (WOOD[m.name]) woodGrain(m, WOOD[m.name]);
      else if (m.name in FLAT) m.color.set(FLAT[m.name]);
    });

    for (const id in NODES) {
      const r = this.reels[id], node = this.model.getObjectByName(NODES[id]);
      node?.traverse(o => { if (o.isMesh && o.material.map) r.mat = o.material; });
      if (!r.mat) continue;
      r.map = r.mat.map;
      r.map.wrapT = THREE.RepeatWrapping;
      r.map.repeat.set(1, PER_REV / r.faces.length);
      r.map.offset.x = 0;
      r.x = node.getWorldPosition(new THREE.Vector3());
      this.setLocked(id, r.locked);
      this._scroll(r);
    }

    this.lever = this.model.getObjectByName('Lever');
    this.leverParts = [this.lever, this.model.getObjectByName('Lever_Housing')].filter(Boolean);
    const clip = THREE.AnimationClip.findByName(gltf.animations, 'Lever_Pull');
    if (clip && this.lever) {
      this.mixer = new THREE.AnimationMixer(this.model);
      this.pullAction = this.mixer.clipAction(clip).setLoop(THREE.LoopOnce, 1);
    }
    this.box = new THREE.Box3().setFromObject(this.model);
    // After the box, so the halos don't change the framing. Each bulb gets its own material.
    for (let i = 0; i < RING_BULBS + ARCH_BULBS; i++) {
      const mesh = this.model.getObjectByName(`Bulb_${String(i).padStart(2, '0')}`);
      if (!mesh?.isMesh) continue;
      const mat = mesh.material = mesh.material.clone();
      mat.emissive.set(0xffb838);
      const halo = glowSprite(BULB_HALO);
      halo.material.blending = THREE.AdditiveBlending;
      halo.visible = true;
      mesh.getWorldPosition(halo.position).z += 0.06;
      this.scene.add(halo);
      const b = { mat, halo, base: mat.color.clone(), level: 0 };
      this.bulbs[i] = b;
      this._lightBulb(b);
    }
    this.powerAt = performance.now();
    let knobMesh = null;
    this.lever?.traverse(o => { if (o.material?.name === 'Mat_Lever_Knob') knobMesh = o; });
    if (knobMesh) {
      this.knob = knobMesh.material;
      this.knob.emissive.set(0xff6a30);
      this.knob.emissiveIntensity = 0;
      this.leverRest = this.lever.quaternion.clone();
      this.zAxis = new THREE.Vector3(0, 0, 1);
      const at = new THREE.Box3().setFromObject(knobMesh).getCenter(new THREE.Vector3());
      this.glow = glowSprite();
      this.glow.position.copy(this.lever.worldToLocal(at.clone()));
      this.lever.add(this.glow);
      this.box.expandByPoint(at.clone().setX(at.x + GLOW_SIZE / 2)); // room so the halo isn't clipped
    }
    this._initRenderer();
    this._resize();
  }

  _initRenderer() {
    if (!this.renderer) {
      if (!this.visible) return; // no GL context until the machine is first on screen
      try {
        this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, alpha: true, antialias: true });
      } catch (err) { console.warn('No WebGL for the slot machine', err); return; }
      this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      this.renderer.toneMapping = THREE.NeutralToneMapping;
      this._resize();
    }
    if (this.scene && !this.scene.environment) {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      this.scene.environmentIntensity = 0.75;
      pmrem.dispose();
      for (const id in this.reels) if (this.reels[id].map) this.reels[id].map.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      this.dirty = true;
    }
  }

  /** Fit the whole machine in the canvas, seen from just above. */
  _resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h || !this.box) return;
    this.renderer?.setSize(w, h, false);
    const cam = this.camera;
    cam.aspect = w / h;
    const size = this.box.getSize(new THREE.Vector3()), c = this.box.getCenter(new THREE.Vector3());
    const tan = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const dist = Math.max(size.y / 2 / tan, size.x / 2 / (tan * cam.aspect)) * 1.04 + size.z / 2;
    cam.position.set(c.x, c.y + dist * 0.1, c.z + dist);
    cam.lookAt(c);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this.dirty = true;
    const at = {}, px = (x, y) => new THREE.Vector3(x, y, PANEL.z).project(cam);
    for (const id in this.reels) {
      if (!this.reels[id].x) continue;
      const p = px(this.reels[id].x.x, PANEL.y);
      at[id] = { x: (p.x + 1) / 2, y: (1 - p.y) / 2 };
    }
    this.onLayout?.({ at, unit: (px(1, PANEL.y).x - px(0, PANEL.y).x) / 2 * w });
  }
}
