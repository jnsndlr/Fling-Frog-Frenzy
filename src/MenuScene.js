import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Pond } from './Pond.js';
import { LilyPads } from './LilyPads.js';
import { SkyDome, Reeds } from './Atmosphere.js';
import { Splash } from './Splash.js';
import { PadRipples } from './PadRipples.js';
import { FrogController } from './FrogController.js';
import { FrogOutfit } from './Shop.js';
import { THEMES, applyTheme, skyLook } from './themes.js';

// ==============================================================================
// THE MAIN MENU POND — its own little pond at early twilight, built from the game's
// water, lily pads, reeds and frog, with the menu kits floating on it. The HTML
// buttons in #title stay in charge of clicks: they are laid over the models.
// ==============================================================================

const TWILIGHT = {
  ...THEMES.marsh,
  skyTop: '#153a5c', skyHorizon: '#4c8c9c', skyGlow: '#ffd7a8',
  fogNear: 30, fogFar: 85, exposure: 1.1,
  sunColor: '#ffdcae', sunIntensity: 2.6, sunAzimuth: 128, sunElevation: 32,
  hemiSky: '#a6cdee', hemiGround: '#2a4636', hemiIntensity: 1.05,
  rimColor: '#a995e6', rimIntensity: 1.1,
  underColor: '#35a8b0', underIntensity: 0.42,
  waterShallow: '#2cc0b8', waterDeep: '#127f8c', waterReflect: '#39a0ac', waterFoam: '#e2f4ff',
  absorb: 0.28, bedTint: '#2a96a0', // the pale stony bed greys the water unless it's tinted and veiled
  fresnel: 0.42, glintGain: 0.65, causticGain: 0.33, capGain: 0.1, waveSpeed: 0.6,
  padDark: '#276c48', padMid: '#499442', padLight: '#7eb83e', padHi: '#b8d452', padCore: '#2c7248', padRim: '#2c704e',
  reedColor: '#b4c8a0', reedTip: '#e6dc9c', windBreeze: 0.14, windGust: 0.4,
  moteGlow: 0,
};

// Where everything sits (metres on the water; the camera looks toward -z), per screen shape.
// [x, z, kit scale, pad radius]; for the steeper camera `tilt` leans the shop and trophies back,
// `signTilt` the title (which also steps `signStep` forward on its leaf), `roll` turns the log's lettering up,
// `playTilt` props the far edge of the flat Play lettering up off its leaf
const LAYOUTS = {
  wide: {
    pitch: 29, tilt: 0, signTilt: 0, signStep: 0, roll: 0.62, playTilt: 0.45,
    sign: [0, -3.7, 2.55, 2.6], play: [0, 1.1, 2.3, 2.3],
    shop: [-4.7, 0.5, 1.6, 2.0], trophies: [4.7, 0.5, 1.6, 2.0],
    friends: [0, 5.0, 1.75, 0],
  },
  tall: {
    pitch: 45, tilt: 0.62, signTilt: 0.5, signStep: 0.8, roll: 0.95, playTilt: 0,
    sign: [0, -7.0, 2.5, 2.7], play: [0, -0.6, 2.4, 2.45],
    shop: [-1.9, 8.0, 1.35, 1.8], trophies: [1.9, 8.0, 1.35, 1.8],
    friends: [0, 4.3, 1.6, 0],
  },
};
const PADDED = ['sign', 'play', 'shop', 'trophies'];
const ORIGIN_Z = -8;           // the whole set sits back in a bigger pond, so only the far shore frames it
const FOV = 32;
const SIGN_TOP = 1.2;          // top of the sign's planks in kit units: where the frog sits
const LEAP_SECONDS = 0.7, CROUCH_SECONDS = 0.16;
const LOG_AXIS = 0.24;         // height of the log's long axis in kit units: it rolls about this
const SHARP = 1;               // render layer redrawn over the tilt-shift blur
const TEXT_FOOT = [0, 0.31, 0.43]; // just under the Shop / Trophies lettering, in kit units: the counts hang here

const _v = new THREE.Vector3(), _box = new THREE.Box3(), _zero = new THREE.Vector3();
const lerp = THREE.MathUtils.lerp;
const ease = t => t * t * (3 - 2 * t);

export class MenuScene {
  /** `ctx`: { renderer, loadGlb, titleEl, restoreTheme(), onSplash() } */
  constructor(ctx) {
    this.ctx = ctx;
    this.active = true;
    this.ready = false;
    this.themed = false;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color();
    this.scene.fog = new THREE.Fog('#000', 30, 85);
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 600);
    this.items = {};
    this.leap = null;
    this.t = 0;

    const hemi = new THREE.HemisphereLight();
    const key = new THREE.DirectionalLight();
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.04; // or the double-sided kits shadow-speckle themselves
    const s = key.shadow.camera;
    s.left = s.bottom = -14; s.right = s.top = 14; s.near = 1; s.far = 300;
    const rim = new THREE.DirectionalLight();
    rim.position.set(-3, 4, -8);
    key.target.position.set(0, 0, ORIGIN_Z);
    this.scene.add(hemi, key, key.target, rim);

    this.pond = new Pond({ radius: 28, depth: 8, bankWidth: 24, seed: 3 });
    this.scene.add(this.pond.group);
    const layout = [...PADDED.map(() => ({ x: 0, z: 0, r: 1.5 })), ...decoPads()];
    this.pads = new LilyPads(this.pond, { layout });
    this.scene.add(this.pads.group);
    this.sky = new SkyDome();
    this.reeds = new Reeds(this.pond, THEMES.marsh.reedBed);
    this.splash = new Splash(this.pond.waterLevel);
    this.splash.dropsOnly = true; // droplets only: the wide pad rings do the rippling here
    this.ripples = new PadRipples(this.pond);
    this.flies = fireflies();
    this.scene.add(this.sky.mesh, this.reeds.group, this.splash.group, this.ripples.group, this.flies);

    const keyOffset = new THREE.Vector3();
    this.themeTargets = {
      renderer: ctx.renderer, scene: this.scene, hemi, key, keyOffset, rim, under: this.pond.causticLight,
      basinMat: this.pond.basinMat, bankMat: this.pond.bankMat,
      padUniforms: this.pads.material.userData.paintUniforms, padMat: this.pads.material,
    };
    this.keyLight = key;
    this.applyTheme();
    this.envMap = new THREE.PMREMGenerator(ctx.renderer).fromScene(new RoomEnvironment(), 0.04).texture;

    this._initDom();
    this._load().catch(err => {
      // Without the models the plain button list still works.
      console.error('Menu pond failed to load', err);
      this.ctx.titleEl.classList.remove('loading');
      this.active = false;
      document.body.classList.remove('in-menu');
      this.releaseTheme();
    });
    addEventListener('resize', () => { if (this.active && this.ready) this.layout(); });
  }

  applyTheme() {
    const { keys, mul } = skyLook;
    skyLook.keys = skyLook.mul = null;
    applyTheme(TWILIGHT, this.themeTargets);
    skyLook.keys = keys; skyLook.mul = mul;
    this.keyLight.position.copy(this.keyLight.target.position).add(this.themeTargets.keyOffset);
    this.themed = true;
  }

  /** The theme's water and sky values are shared with the game's pond: hand them back. */
  releaseTheme() {
    if (!this.themed) return;
    this.themed = false;
    this.ctx.restoreTheme();
  }

  /** A match is starting: stop drawing the menu. */
  stop() {
    if (!this.active) return;
    this.active = false;
    document.body.classList.remove('in-menu');
    this.releaseTheme();
  }

  // ---------------------------------------------------------------- loading

  async _load() {
    const [title, shop, trophy, friends, play, bug] = await Promise.all(
      ['title-sign', 'shop-kit', 'trophy-kit', 'friends-log', 'play-label', 'flying-bug'].map(n => this.ctx.loadGlb(`./${n}.glb`)));
    const kit = (id, gltf) => {
      const model = gltf?.scene ?? new THREE.Group();
      model.traverse(o => {
        if (!o.isMesh) return;
        o.castShadow = o.receiveShadow = true;
        for (const m of [].concat(o.material)) {
          m.envMap = this.envMap; m.envMapIntensity = 0.4;
          // The kit exports put grey height maps in the normal-map slot, which scrambles the shading.
          if (m.normalMap) m.normalMap = null;
          if (m.sheen) m.sheen = 0; // full white sheen frosts the cattail heads
        }
      });
      const root = new THREE.Group(); // placement and scale; `model` does the little animations
      root.add(model);
      this.scene.add(root);
      const mixer = gltf?.animations.length ? new THREE.AnimationMixer(model) : null;
      const clips = Object.fromEntries((gltf?.animations ?? []).map(c => [c.name, mixer.clipAction(c)]));
      return (this.items[id] = { id, root, model, mixer, clips, hover: false, lift: 0, bounce: 0, bounceV: 0, cool: 0 });
    };
    kit('sign', title); kit('shop', shop); kit('trophies', trophy); kit('friends', friends); kit('play', play);
    this.pond.addSubmersible(this.items.friends.root);
    this.items.play.nearEdge = new THREE.Box3().setFromObject(this.items.play.model).max.z; // measured flat, for playTilt
    this._dressPlayLabel(this.items.play.model);

    // The shop lantern: lit, with a warm pool of light, swinging on its hook.
    const lantern = this.items.shop.model.getObjectByName('Shop_Lantern');
    if (lantern) {
      lantern.traverse(o => {
        for (const m of o.material ? [].concat(o.material) : []) if (m.emissive && m.emissive.getHex()) m.emissiveIntensity = 2.4;
      });
      const light = new THREE.PointLight('#ffb25a', 5, 6, 1.6);
      light.position.set(0, -0.22, 0.12);
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffa840', transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
      halo.position.set(0, -0.2, 0.05);
      halo.scale.setScalar(0.8);
      lantern.add(light, halo);
      this.halo = halo;
    }
    const swing = this.items.shop.clips.Lantern_Swing;
    if (swing) { swing.timeScale = 0.7; swing.play(); }

    const bugRoot = new THREE.Group();
    bugRoot.add(bug.scene);
    bugRoot.visible = false;
    this.scene.add(bugRoot);
    this.bug = { obj: bugRoot, mixer: new THREE.AnimationMixer(bug.scene), state: 'wait', t: 3, from: new THREE.Vector3(), to: new THREE.Vector3(), side: 1 };
    if (bug.animations[0]) this.bug.mixer.clipAction(bug.animations[0]).play();

    this.ready = true;
    this.layout();
    this.ctx.titleEl.classList.add('pond');
    this.ctx.renderer.compile(this.scene, this.camera); // no buttons over a blank screen
    this.ctx.titleEl.classList.remove('loading');
  }

  /** The frog on the sign: its own copy of the player's frog, in whatever the player is wearing. */
  setFrog(source) {
    const root = cloneSkinned(source);
    const cache = new Map();
    root.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = true;
      const one = m => cache.get(m) ?? cache.set(m, m.clone()).get(m);
      o.material = Array.isArray(o.material) ? o.material.map(one) : one(o.material);
      o.frustumCulled = false;
    });
    this.scene.add(root);
    const fc = new FrogController(root);
    this.frog = { root, fc, outfit: new FrogOutfit(root, fc.bones.Head, null), home: new THREE.Vector3(), scale: 1 };
    if (this.hatKit) this.frog.outfit.setKit(this.hatKit);
    if (this.ready) this._seatFrog();
  }

  setHatKit(kit) { this.hatKit = kit; this.frog?.outfit.setKit(kit); }

  // ---------------------------------------------------------------- layout

  layout() {
    const w = window.innerWidth, h = window.innerHeight;
    const L = LAYOUTS[w / h < 0.9 ? 'tall' : 'wide'];
    this.shape = L;
    PADDED.forEach((id, i) => {
      const [x, z, , r] = L[id], pad = this.pads.pads[i];
      pad.x = x; pad.z = z + ORIGIN_Z; pad.r = pad.baseR = r;
      pad.rot = id === 'sign' ? 1.2 : id === 'play' ? 2.5 : id === 'shop' ? 3.6 : 0.6;
      pad.baseRot = pad.rot;
      this.items[id].pad = i;
    });
    for (const id of Object.keys(this.items)) {
      const it = this.items[id], [x, z, scale] = L[id];
      it.x = x; it.z = z + ORIGIN_Z; it.scale = scale;
      it.root.position.set(x, 0.09, it.z);
      it.root.scale.setScalar(scale);
    }
    for (const id of ['shop', 'trophies']) {
      const { model } = this.items[id];
      model.rotation.x = -L.tilt;
      model.position.y = 0.2 * Math.sin(L.tilt); // the back corners may dip into the leaf, not the whole base
    }
    const { sign, friends } = this.items;
    sign.model.rotation.x = -L.signTilt;
    sign.model.position.y = 0.15 * Math.sin(L.signTilt);
    sign.z += L.signStep;
    sign.root.position.z = sign.z;
    friends.model.position.y = -LOG_AXIS;
    friends.root.rotation.x = -L.roll;
    const { play } = this.items;
    play.root.scale.z *= 1.3; // read at a slant: stretch the label toward the viewer
    play.root.rotation.x = L.playTilt;
    // Lift it by what the tilt drops the near edge (the y's tail), counting the stretch, or the leaf cuts it off.
    play.model.position.y = play.nearEdge * (play.root.scale.z / play.root.scale.y) * Math.tan(L.playTilt) + (L.playTilt ? 0.04 : 0);
    this._tintPad(this.items.play.pad, 2.4, 2.25, 0.85); // the Play leaf is the brightest thing on the water
    friends.root.position.y = LOG_AXIS * friends.scale;
    this._seatFrog();
    this.camera.aspect = w / h;
    this._fitCamera(THREE.MathUtils.degToRad(L.pitch));
    this._placeDom(w, h);
  }

  /** Soft cream faces over dark green sides: plain white glared and melted into the pale leaf. */
  _dressPlayLabel(model) {
    const face = new THREE.Color('#e6e8d2'), side = new THREE.Color('#2c5413'), c = new THREE.Color(), size = new THREE.Vector3();
    model.traverse(o => {
      if (!o.isMesh) return;
      // Painted per vertex by which way it faces: the letters are thinnest along their face's axis.
      const g = o.geometry;
      g.computeBoundingBox(); g.boundingBox.getSize(size);
      const axis = size.y <= size.x && size.y <= size.z ? 'Y' : size.z <= size.x ? 'Z' : 'X';
      const n = g.getAttribute('normal'), colors = new Float32Array(n.count * 3);
      for (let i = 0; i < n.count; i++) c.copy(side).lerp(face, THREE.MathUtils.smoothstep(n[`get${axis}`](i), 0.35, 0.85)).toArray(colors, i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      o.material.vertexColors = true; o.material.color.set('#ffffff'); o.material.roughness = 0.65;
    });
  }

  _tintPad(i, r, g, b) {
    for (const batch of this.pads.batches) {
      const k = batch.pads.indexOf(this.pads.pads[i]);
      if (k < 0) continue;
      batch.mesh.setColorAt(k, new THREE.Color().setRGB(r, g, b));
      batch.mesh.instanceColor.needsUpdate = true;
    }
  }

  _seatFrog() {
    const f = this.frog, sign = this.items.sign;
    if (!f) return;
    f.scale = sign.scale * 0.95;
    this._frogHome(f.home);
    if (this.leap) return;
    f.root.position.copy(f.home);
    f.root.rotation.set(0, 0, 0);
    f.root.scale.setScalar(f.scale);
    f.root.updateMatrixWorld(true);
    f.fc.snapLimbsToRest(); // a jump across the screen mustn't fling its legs about
  }

  _frogHome(out) {
    const { root, model } = this.items.sign;
    root.updateWorldMatrix(true, true);
    return model.localToWorld(out.set(0, SIGN_TOP, 0));
  }

  /** Corners of everything that must stay on screen, in world space. */
  _framePoints() {
    const pts = [];
    const add = box => {
      for (let i = 0; i < 8; i++) pts.push(new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z));
    };
    for (const it of Object.values(this.items)) add(this._pressBox(it));
    const s = this.items.sign;
    add(_box.set(new THREE.Vector3(s.x - 1, 0, s.z - 0.5), new THREE.Vector3(s.x + 1, 0.09 + (SIGN_TOP + 0.65) * s.scale, s.z + 0.5)));
    return pts;
  }

  _itemBox(it) {
    if (it.id === 'play') {
      const r = this.shape.play[3] * 0.97;
      return new THREE.Box3(new THREE.Vector3(it.x - r, 0, it.z - r), new THREE.Vector3(it.x + r, 0.25, it.z + r));
    }
    it.root.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(it.root);
    box.min.y = Math.max(0, box.min.y);
    return box;
  }

  /** The item's box without the reeds either side of the shop and trophy signs. */
  _pressBox(it) {
    const box = this._itemBox(it);
    if (it.id === 'shop' || it.id === 'trophies') {
      box.min.x = it.x - 0.85 * it.scale; box.max.x = it.x + 0.85 * it.scale;
    }
    return box;
  }

  _fitCamera(pitch) {
    const cam = this.camera, pts = this._framePoints();
    const bounds = new THREE.Box3().setFromPoints(pts);
    const target = bounds.getCenter(new THREE.Vector3());
    const dir = new THREE.Vector3(0, Math.sin(pitch), Math.cos(pitch));
    const up = new THREE.Vector3(0, Math.cos(pitch), -Math.sin(pitch));
    const tan = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    let dist = 24;
    for (let i = 0; i < 24; i++) {
      cam.position.copy(target).addScaledVector(dir, dist);
      cam.lookAt(target);
      cam.updateMatrixWorld();
      cam.updateProjectionMatrix();
      let x = 0, y0 = Infinity, y1 = -Infinity;
      for (const p of pts) {
        _v.copy(p).project(cam);
        x = Math.max(x, Math.abs(_v.x)); y0 = Math.min(y0, _v.y); y1 = Math.max(y1, _v.y);
      }
      target.addScaledVector(up, (y0 + y1) / 2 * dist * tan);
      dist *= lerp(1, Math.max(x / 0.95, (y1 - y0) / 1.9), 0.8);
    }
    cam.position.copy(target).addScaledVector(dir, dist);
    cam.lookAt(target);
    cam.updateMatrixWorld();
  }

  // ---------------------------------------------------------------- the HTML on top

  _initDom() {
    const el = this.ctx.titleEl;
    el.classList.add('loading');
    document.body.classList.add('in-menu');
    this.buttons = {
      play: el.querySelector('#btnPlay'), friends: el.querySelector('#btnOnline'),
      shop: el.querySelector('#btnShop'), trophies: el.querySelector('#btnTrophies'),
    };
    for (const [id, b] of Object.entries(this.buttons)) {
      const on = () => this.hover(id, true), off = () => this.hover(id, false);
      b.addEventListener('pointerenter', on);
      b.addEventListener('focus', () => { if (b.matches(':focus-visible')) on(); });
      b.addEventListener('pointerleave', off);
      b.addEventListener('blur', off);
      b.addEventListener('click', () => this.press(id));
    }
    this.pointerX = null; // the frog turns to watch it between bugs
    const watch = e => { this.pointerX = e.clientX; };
    addEventListener('pointermove', watch);
    addEventListener('pointerdown', watch);
    document.documentElement.addEventListener('pointerleave', () => { this.pointerX = null; });
    this.wipe = document.createElement('div');
    this.wipe.id = 'menuWipe';
    document.body.appendChild(this.wipe);
  }

  _screen(v, w, h) {
    _v.copy(v).project(this.camera);
    return [(_v.x + 1) / 2 * w, (1 - _v.y) / 2 * h];
  }

  _placeDom(w, h) {
    const p = new THREE.Vector3();
    for (const [id, b] of Object.entries(this.buttons)) {
      const it = this.items[id], box = this._pressBox(it);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < 8; i++) {
        p.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
        const [x, y] = this._screen(p, w, h);
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
      }
      Object.assign(b.style, { left: `${x0}px`, top: `${y0}px`, width: `${x1 - x0}px`, height: `${y1 - y0}px` });
      b._corner = [x0, y0];
    }
    this._placePills(w, h);
  }

  /** The coin and trophy counts hang under their lettering and ride the pads with it. */
  _placePills(w, h) {
    const p = new THREE.Vector3(), q = new THREE.Vector3();
    for (const id of ['shop', 'trophies']) {
      const it = this.items[id], b = this.buttons[id], pill = b.querySelector('.menu-pill');
      if (!pill || !b._corner) continue;
      it.root.updateWorldMatrix(true, true);
      const [x, y] = this._screen(it.model.localToWorld(p.set(...TEXT_FOOT)), w, h);
      const [x1] = this._screen(it.model.localToWorld(q.set(TEXT_FOOT[0] + 1, TEXT_FOOT[1], TEXT_FOOT[2])), w, h);
      Object.assign(pill.style, { left: `${x - b._corner[0]}px`, top: `${y - b._corner[1]}px`, fontSize: `${Math.max(11, Math.abs(x1 - x) * 0.2)}px` });
    }
  }

  // ---------------------------------------------------------------- interaction

  hover(id, on) {
    const it = this.items[id];
    if (!it || this.leap) return;
    it.hover = on;
    if (!on || it.cool > 0) return;
    it.cool = 0.7;
    if (id === 'friends') { it.bounceV -= 0.7; this.ripples.land(it.x, it.z, it.scale, 0.7); return; }
    const pad = this.pads.pads[it.pad];
    this._kick(it.pad, id === 'play' ? 0.8 : 0.45);
    it.wobble = 1;
    if (id !== 'play') this.ripples.land(pad.x, pad.z, pad.r, 0.7);
    const wiggle = it.clips.Trophy_Wiggle;
    if (wiggle) wiggle.reset().setLoop(THREE.LoopOnce, 1).play();
  }

  /** A click: Play lands like a heavy frog hit the pad, the log gets dunked. */
  press(id) {
    const it = this.items[id];
    if (!it || this.leap) return;
    it.wobble = 1.4;
    if (id === 'friends') {
      it.bounceV -= 2.6;
      this._splashAt(it.x, it.z, 1.3 * it.scale, 0.45 * it.scale, 0.9);
      this.ripples.land(it.x, it.z, 1.1 * it.scale, 1.2);
    } else {
      const pad = this.pads.pads[it.pad], heavy = id === 'play';
      this._kick(it.pad, heavy ? 3.2 : 1.1);
      this._splashAt(pad.x, pad.z, pad.r, pad.r, heavy ? 1.1 : 0.4);
    }
    const spin = it.clips.Trophy_Spin;
    if (spin) spin.reset().setLoop(THREE.LoopOnce, 1).play();
    this.ctx.onSplash();
  }

  _kick(i, v) {
    const pad = this.pads.pads[i];
    pad.sinkVel += v;
    pad.dentVel += v * 0.5;
    pad.bendPts = [{ x: 0, z: 0, mass: 1 }];
    this.ripples.land(pad.x, pad.z, pad.r, 0.5 + v * 0.4);
    this.pond.addRipple(pad.x, pad.z, 0.04 + v * 0.03, pad.r);
  }

  /** Droplets all round an oval's edge. */
  _splashAt(x, z, rx, rz, strength) {
    for (let k = 0; k < 7; k++) {
      const a = (k + Math.random() * 0.6) / 7 * Math.PI * 2;
      this.splash.emit(x + Math.cos(a) * rx, z + Math.sin(a) * rz, strength * 0.5);
    }
    this.pond.addRipple(x, z, 0.05 + 0.05 * strength, rx);
  }

  /**
   * The frog leaps at the camera, fills the screen, and `onCovered` swaps the panel
   * behind it. Returns false while a leap is already under way.
   */
  leapThen(onCovered) {
    if (this.leap) return false;
    if (!this.active || !this.ready || !this.frog) { onCovered(); return true; }
    const cam = this.camera, f = this.frog;
    const forward = cam.getWorldDirection(new THREE.Vector3());
    const end = forward.clone().multiplyScalar(0.55 * f.scale).add(cam.position);
    end.y -= 0.3 * f.scale;
    const from = f.home.clone().sub(cam.position), to = end.sub(cam.position);
    this.leap = {
      t: 0, onCovered, pitch: Math.asin(forward.y),
      d0: from.length(), d1: to.length(), dir0: from.normalize(), dir1: to.normalize(),
    };
    if (this.bug) { this.bug.obj.visible = false; this.bug.state = 'wait'; this.bug.t = 4; }
    f.fc.cancelTongue();
    return true;
  }

  _updateLeap(dt) {
    const L = this.leap, f = this.frog;
    L.t += dt;
    const crouch = Math.min(1, L.t / CROUCH_SECONDS);
    const u = THREE.MathUtils.clamp((L.t - CROUCH_SECONDS) / LEAP_SECONDS, 0, 1);
    // Distance to the camera shrinks by a steady ratio, so it grows on screen the whole way in.
    const dist = L.d0 * Math.pow(L.d1 / L.d0, Math.pow(u, 1.15));
    _v.copy(f.root.position);
    f.root.position.copy(L.dir0).lerp(L.dir1, ease(u)).normalize().multiplyScalar(dist).add(this.camera.position);
    f.root.position.y += Math.sin(u * Math.PI) * dist * 0.04;
    f.root.rotation.x = L.pitch * ease(u);
    const squash = u > 0 ? 1 + 0.18 * Math.sin(u * Math.PI) : 1 - 0.28 * Math.sin(crouch * Math.PI / 2);
    f.root.scale.set(f.scale * (2 - squash), f.scale * squash, f.scale);
    f.fc.jawTarget = ease(THREE.MathUtils.clamp((u - 0.35) / 0.5, 0, 1));
    const velocity = u > 0 && dt > 0 ? _v.sub(f.root.position).multiplyScalar(-1 / dt).clampLength(0, 14) : _zero;
    f.fc.update(dt, { velocity, isAirborne: u > 0 });
    const cover = THREE.MathUtils.clamp((u - 0.9) / 0.1, 0, 1);
    if (cover > 0) { // closes any gaps round the frog's outline
      this.wipe.style.display = 'block';
      this.wipe.style.opacity = String(cover);
    }
    if (u < 1) return;
    // Screen is full of frog: swap the panel behind, put the frog back, and clear.
    this.leap = null;
    f.fc.jawTarget = 0;
    f.fc.snapLimbsToRest();
    this._seatFrog();
    for (const it of Object.values(this.items)) it.hover = false;
    L.onCovered();
    requestAnimationFrame(() => {
      this.wipe.style.opacity = '0';
      setTimeout(() => { if (!this.leap) this.wipe.style.display = 'none'; }, 380);
    });
  }

  // ---------------------------------------------------------------- per frame

  update(dt, time) {
    this.t = time;
    if (!this.themed) this.applyTheme();
    this.pond.update(time);
    this.pads.step(dt);
    this.pads.update(time, this.camera.position);
    this.splash.update(dt);
    this.ripples.update(dt, this.pads.pads);
    this.reeds.update(dt, [], [], null, null);
    this.flies.material.uniforms.uTime.value = time;
    this.flies.material.uniforms.uPx.value = this.ctx.renderer.getPixelRatio() * window.innerHeight / 800;
    if (!this.ready) return;
    for (const it of Object.values(this.items)) this._updateItem(it, dt, time);
    if (this.halo) this.halo.material.opacity = 0.5 + Math.sin(time * 7) * 0.04 + Math.sin(time * 2.3) * 0.06;
    if (this.leap) this._updateLeap(dt);
    else this._updateFrog(dt, time);
    this._placePills(window.innerWidth, window.innerHeight);
  }

  _updateItem(it, dt, time) {
    it.cool -= dt;
    it.mixer?.update(dt);
    it.lift += ((it.hover ? 1 : 0) - it.lift) * (1 - Math.exp(-10 * dt));
    it.wobble = (it.wobble ?? 0) * Math.exp(-3.2 * dt);
    if (it.id === 'friends') { // floating free: bob, roll, and spring back after a dunk
      it.bounceV += (-45 * it.bounce - 6 * it.bounceV) * dt;
      it.bounce += it.bounceV * dt;
      it.root.position.y = LOG_AXIS * it.scale + this.pond.swellAt(it.x, it.z) + Math.sin(time * 1.3) * 0.025 + it.bounce + it.lift * 0.07;
      it.root.rotation.set(-this.shape.roll + Math.sin(time * 0.9) * 0.025 + it.bounce * 0.5, 0, Math.sin(time * 0.7 + 1) * 0.015 + Math.sin(time * 17) * it.wobble * 0.04);
      it.model.scale.setScalar(1 + it.lift * 0.05);
      if ((it.ringT = (it.ringT ?? 0) - dt) <= 0) { it.ringT = 2.6; this.pond.addRipple(it.x, it.z, 0.03, 1.1 * it.scale); }
      return;
    }
    const pad = this.pads.pads[it.pad];
    const twist = Math.sin(time * 19) * it.wobble * 0.07;
    pad.rot = pad.baseRot + twist;
    it.root.position.y = this.pads.surfaceAt(it.pad, it.x, it.z);
    it.root.rotation.y = it.id === 'play' ? twist : twist * 0.5;
    it.model.scale.setScalar(1 + it.lift * (it.id === 'sign' ? 0 : 0.06));
  }

  _updateFrog(dt, time) {
    const f = this.frog;
    if (!f) return;
    this._frogHome(f.home);
    f.root.position.copy(f.home);
    const bug = this.bug;
    let yaw = Math.sin(time * 0.31) * 0.1;
    if (this.pointerX != null) {
      const w = window.innerWidth, [x] = this._screen(f.home, w, window.innerHeight);
      yaw = THREE.MathUtils.clamp((this.pointerX - x) / (w / 2), -1, 1) * 0.65; // a bug, below, wins over the mouse
    }
    if (bug) {
      bug.t -= dt;
      bug.mixer.update(dt);
      const s = f.scale;
      if (bug.state === 'wait' && bug.t <= 0) { // a bug wanders in from one side
        bug.state = 'in'; bug.t = 1.4;
        bug.side = Math.random() < 0.5 ? -1 : 1;
        bug.from.set(f.home.x + bug.side * 4.5 * s, f.home.y + (0.3 + Math.random()) * s, f.home.z + 0.4);
        bug.to.set(f.home.x + bug.side * (1 + Math.random() * 0.4) * s, f.home.y + (0.55 + Math.random() * 0.3) * s, f.home.z + 0.55 * s);
        bug.obj.scale.setScalar(1.1 * s);
        bug.obj.visible = true;
        this.scene.add(bug.obj); // the tongue takes it out of the scene when it swallows
      } else if (bug.state === 'in' || bug.state === 'hover') {
        const k = bug.state === 'in' ? ease(1 - Math.max(0, bug.t) / 1.4) : 1;
        bug.obj.position.lerpVectors(bug.from, bug.to, k);
        bug.obj.position.x += Math.sin(time * 9) * 0.09 * s;
        bug.obj.position.y += Math.sin(time * 13) * 0.07 * s;
        bug.obj.rotation.y = -bug.side * Math.PI / 2 + Math.sin(time * 5) * 0.3;
        yaw = lerp(yaw, bug.side * 0.4, k);
        if (bug.t <= 0 && bug.state === 'in') { bug.state = 'hover'; bug.t = 1.1; }
        else if (bug.t <= 0) {
          bug.state = 'zap'; bug.t = 1.2;
          f.fc.dartTongue(bug.obj.position, () => f.fc.carryOnTongue(bug.obj));
        }
      } else if (bug.state === 'zap') {
        yaw = bug.side * 0.4;
        if (bug.t <= 0) { bug.state = 'wait'; bug.t = 5 + Math.random() * 6; }
      }
    }
    f.yaw = lerp(f.yaw ?? 0, yaw, 1 - Math.exp(-6 * dt));
    f.root.rotation.set(0, f.yaw, 0);
    f.fc.update(dt, { velocity: _zero, isAirborne: false });
  }

  render() {
    const r = this.ctx.renderer;
    r.render(this.scene, this.camera);
    if (this.ready) this._tiltShift(r);
  }

  /**
   * Soft focus on the far shore: blur a copy of the finished frame from just behind the sign
   * upward, then draw the sign, frog and bug again so they stay crisp where they overlap it.
   */
  _tiltShift(r) {
    const blur = this.blur ??= tiltShiftPass();
    const size = r.getDrawingBufferSize(blur.size);
    if (blur.frame?.image.width !== size.x || blur.frame.image.height !== size.y) {
      blur.frame?.dispose();
      blur.frame = new THREE.FramebufferTexture(size.x, size.y);
      blur.frame.minFilter = blur.frame.magFilter = THREE.LinearFilter;
      blur.uniforms.uFrame.value = blur.frame;
      blur.uniforms.uTexel.value.set(1 / size.x, 1 / size.y);
    }
    const height = z => (_v.set(0, 0, z).project(this.camera).y + 1) / 2; // 0 bottom … 1 top
    const from = height(this.items.sign.z - 3.5);
    blur.uniforms.uFrom.value = from;
    blur.uniforms.uTo.value = Math.max(from + 0.04, Math.min(0.99, height(this.items.sign.z - 13)));
    blur.uniforms.uRadius.value = size.y * 0.011;
    if (from >= 1) return; // the far shore is off screen
    r.copyFramebufferToTexture(blur.frame);

    const { background } = this.scene, autoClear = r.autoClear, shadows = r.shadowMap.autoUpdate;
    r.autoClear = false;
    r.render(blur.scene, blur.camera);
    this.scene.background = null;
    r.shadowMap.autoUpdate = false;
    for (const o of [this.items.sign.root, this.frog?.root, this.bug?.obj]) o?.traverse(c => c.layers.enable(SHARP));
    this.scene.traverse(o => { if (o.isLight) o.layers.enable(SHARP); });
    r.clearDepth();
    this.camera.layers.set(SHARP);
    r.render(this.scene, this.camera);
    this.camera.layers.set(0);
    this.scene.background = background;
    r.autoClear = autoClear;
    r.shadowMap.autoUpdate = shadows;
  }
}

function tiltShiftPass() {
  const uniforms = {
    uFrame: { value: null }, uTexel: { value: new THREE.Vector2() },
    uFrom: { value: 1 }, uTo: { value: 1 }, uRadius: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthTest: false, depthWrite: false,
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */ `
uniform sampler2D uFrame;
uniform vec2 uTexel;
uniform float uFrom, uTo, uRadius;
varying vec2 vUv;
void main(){
  float k = smoothstep(uFrom, uTo, vUv.y);
  if (k <= 0.0) discard;
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 40; i++) { // a spiral disc of taps
    float f = float(i) + 0.5, a = f * 2.39996;
    sum += texture2D(uFrame, vUv + vec2(cos(a), sin(a)) * sqrt(f / 40.0) * uRadius * k * uTexel).rgb;
  }
  gl_FragColor = vec4(sum / 40.0, 1.0);
}`,
  });
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material));
  return { scene, camera: new THREE.Camera(), uniforms, size: new THREE.Vector2(), frame: null };
}

// ------------------------------------------------------------------ scenery

/** Background leaves round the edges of the set (clear of both layouts' middles). */
function decoPads() {
  // [x, z, r] relative to ORIGIN_Z
  return [
    [-8.6, -5.5, 1.5], [-10.4, -0.8, 2.0], [-7.8, 3.8, 1.4], [8.9, -5.0, 1.7], [10.6, 0.6, 1.5], [8.0, 4.4, 2.1],
    [-5.4, -9.4, 1.2], [5.8, -10.2, 1.5], [-12.5, -9.5, 1.8], [12.8, -8.4, 1.3], [-5.9, 7.6, 1.6], [6.2, 8.6, 1.3],
    [-1.8, -12.4, 1.1], [2.6, 10.8, 1.7], [-14, 4.5, 1.7], [14.2, 6.2, 1.8],
  ].map(([x, z, r], i) => ({ x, z: z + ORIGIN_Z, r, rot: i * 2.4, phase: i * 1.7, tint: (i % 3) - 1 }));
}

function fireflies(count = 70) {
  const pos = new Float32Array(count * 3), seed = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos.set([(Math.random() - 0.5) * 22, 0.35 + Math.random() ** 1.6 * 4, ORIGIN_Z - 9 + Math.random() * 17], i * 3);
    seed[i] = Math.random();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uPx: { value: 1 } },
    vertexShader: /* glsl */ `
attribute float aSeed;
uniform float uTime, uPx;
varying float vA;
void main(){
  float t = uTime * (0.25 + aSeed * 0.35);
  vec3 p = position + vec3(sin(t * 1.3 + aSeed * 40.0) + sin(t * 2.9 + aSeed * 9.0) * 0.35,
                           sin(t * 1.9 + aSeed * 17.0) * 0.45,
                           cos(t * 1.1 + aSeed * 23.0));
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  vA = 0.15 + 0.85 * smoothstep(-0.2, 0.9, sin(uTime * (0.9 + aSeed) + aSeed * 60.0));
  gl_PointSize = (0.24 + aSeed * 0.16) * uPx * 900.0 / -mv.z;
}`,
    fragmentShader: /* glsl */ `
varying float vA;
void main(){
  float d = length(gl_PointCoord - 0.5);
  float core = 1.0 - smoothstep(0.05, 0.14, d), halo = pow(max(0.0, 1.0 - d * 2.0), 2.0);
  gl_FragColor = vec4((vec3(1.0, 0.98, 0.6) * core * 1.6 + vec3(0.9, 0.75, 0.2) * halo) * vA, 1.0);
}`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 5;
  return points;
}

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
