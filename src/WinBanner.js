import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { FrogController } from './FrogController.js';

/**
 * The round-over victory banner (public/win-banner.glb) with the winner's frog on its lily pad.
 * A small private scene is drawn once with the game's renderer into a render target, then copied
 * onto a 2D canvas in the results card. Clones share the frog's materials, so skins and hats carry over.
 */
const W = 1224, H = 576; // canvas pixels (2x the card's ~612 x 288)

export class WinBanner {
  constructor({ renderer, loadGlb, canvas }) {
    this.renderer = renderer; this.canvas = canvas;
    canvas.width = W; canvas.height = H;
    this.ctx2d = canvas.getContext('2d');
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight('#f4ffe8', '#3a5a40', 1.6));
    const key = new THREE.DirectionalLight('#fff4dc', 2.6); key.position.set(-1.5, 3, 4);
    this.scene.add(key, new THREE.DirectionalLight('#9fd0ff', 0.7).translateX(3).translateZ(-2));
    this.scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.6;
    this.rt = new THREE.WebGLRenderTarget(W, H, { samples: 4 });
    this.rt.texture.colorSpace = THREE.SRGBColorSpace;
    this.camera = new THREE.PerspectiveCamera(24, W / H, 0.1, 100);
    this.pix = new Uint8Array(W * H * 4);
    this.frog = null; this.fc = null; this.yaw = 0; this.clock = 0; this.nextDart = 4; this.frame = 0; this.running = false;
    this.pointer = null;
    addEventListener('pointermove', e => { this.pointer = [e.clientX, e.clientY]; });
    addEventListener('pointerdown', e => { this.pointer = [e.clientX, e.clientY]; if (!e.target.closest?.('button')) this._dart(); });
    this.ready = loadGlb('./win-banner.glb').then(g => {
      this.model = g.scene;
      this.scene.add(this.model);
      this.model.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(this.model), c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3());
      // Frame the whole banner (laurels included) with a little room above for the frog's head.
      const dist = Math.max(s.x / (2 * Math.tan(THREE.MathUtils.degToRad(24) / 2) * (W / H)), s.y * 1.25 / (2 * Math.tan(THREE.MathUtils.degToRad(24) / 2)));
      this.camera.position.set(c.x, c.y + s.y * 0.12, c.z + dist + s.z / 2);
      this.camera.lookAt(c.x, c.y + s.y * 0.12, c.z);
      let pad = null;
      this.model.traverse(o => { if (!pad && /lily.?pad/i.test(o.name)) pad = o; });
      const pb = new THREE.Box3().setFromObject(pad ?? this.model);
      this.seat = new THREE.Vector3((pb.min.x + pb.max.x) / 2, pb.min.y + (pb.max.y - pb.min.y) * 0.5, (pb.min.z + pb.max.z) / 2);
      this.padW = pb.max.x - pb.min.x;
      this.padQ = pad ? pad.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion(); // the display tilt
    }).catch(err => console.error('win-banner.glb failed to load', err));
  }

  /** Draw the banner with a clone of `frogRoot` on the pad (null: banner alone). */
  async show(frogRoot, trophy = false) {
    await this.ready;
    if (!this.model) return;
    const tp = this.model.getObjectByName('Banner_Trophy_Pivot');
    if (tp) tp.visible = trophy;
    if (this.frog) { this.scene.remove(this.frog); this.frog = null; this.fc = null; }
    if (frogRoot) {
      const f = cloneSkinned(frogRoot), cache = new Map();
      f.position.set(0, 0, 0); f.quaternion.identity(); f.scale.set(1, 1, 1); f.visible = true;
      f.traverse(o => { // own materials per copy, as on the menu's frog; frogs here are never culled
        o.frustumCulled = false;
        if (!o.isMesh) return;
        const one = m => cache.get(m) ?? cache.set(m, m.clone()).get(m);
        o.material = Array.isArray(o.material) ? o.material.map(one) : one(o.material);
      });
      f.traverse(o => { if (o.isSkinnedMesh) o.skeleton.pose(); }); // the copy may have been caught mid-jump, tongue lashed out
      this.fc = new FrogController(f);
      this.fc.update(0.016, { velocity: new THREE.Vector3(), isAirborne: false });
      f.updateMatrixWorld(true);
      const b = new THREE.Box3().setFromObject(f, true), sz = b.getSize(new THREE.Vector3());
      this.k = (this.padW * 0.7) / Math.max(sz.x, sz.z, 1e-3);
      this.off = new THREE.Vector3(-(b.min.x + b.max.x) / 2, -b.min.y + sz.y * 0.05, -(b.min.z + b.max.z) / 2); // feet centred, lifted a touch
      f.scale.setScalar(this.k);
      this.frog = f; this.frogH = sz.y * this.k;
      this.scene.add(f);
      this._place(0.2);
      f.updateMatrixWorld(true);
      this.fc.snapLimbsToRest(); // start the legs at rest
    }
    this.yaw = 0.2;
    this._draw();
    if (this.frog && !this.running) { this.running = true; this.last = performance.now(); requestAnimationFrame(t => this._tick(t)); }
  }

  /** Same way the menu seats its frog: the root itself is moved, turned and scaled (limbs simulate in world space). */
  _place(yaw) {
    const q = this.frog.quaternion.copy(this.padQ).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw));
    this.frog.position.copy(this.seat).add(this.off.clone().multiplyScalar(this.k).applyQuaternion(q));
  }

  _tick(t) {
    const host = this.canvas.closest('.round-over');
    if (!this.frog) { this.running = false; return; }
    const dt = Math.min((t - this.last) / 1000, 0.05); this.last = t;
    if (host && host.hidden) { requestAnimationFrame(t2 => this._tick(t2)); return; } // waits for the results card to appear
    this.clock += dt;
    // Watches the mouse; the tongue flicks out now and then.
    let yaw = 0.2 + Math.sin(this.clock * 0.7) * 0.1;
    if (this.pointer) {
      const r = this.canvas.getBoundingClientRect();
      yaw = THREE.MathUtils.clamp((this.pointer[0] - (r.left + r.width / 2)) / (innerWidth / 2), -1, 1) * 0.7;
    }
    this.yaw += (yaw - this.yaw) * (1 - Math.exp(-6 * dt));
    this._place(this.yaw);
    if ((this.nextDart -= dt) <= 0) { this.nextDart = 5 + Math.random() * 4; this._dart(); }
    this.fc.update(dt, { velocity: new THREE.Vector3(), isAirborne: false });
    if ((this.frame++ & 1) === 0) this._draw();
    requestAnimationFrame(t2 => this._tick(t2));
  }

  /** Tongue out toward the mouse (or straight ahead and up if it hasn't moved). */
  _dart() {
    if (!this.fc || !this.frog) return;
    const head = this.fc.bones.Head.getWorldPosition(new THREE.Vector3());
    const r = this.canvas.getBoundingClientRect();
    let dx = 0.3, dy = 0.6;
    if (this.pointer) { dx = this.pointer[0] - (r.left + r.width / 2); dy = (r.top + r.height * 0.4) - this.pointer[1]; }
    const n = Math.hypot(dx, dy) || 1;
    const reach = this.frogH * 0.9;
    const target = head.clone()
      .addScaledVector(new THREE.Vector3(1, 0, 0), dx / n * reach)
      .addScaledVector(new THREE.Vector3(0, 1, 0), Math.max(dy / n, -0.2) * reach)
      .addScaledVector(new THREE.Vector3(0, 0, 1), reach * 0.5);
    this.fc.dartTongue(target);
  }

  _draw() {
    const r = this.renderer, prev = r.getRenderTarget(), pc = new THREE.Color(), pa = r.getClearAlpha();
    r.getClearColor(pc);
    r.setRenderTarget(this.rt); r.setClearColor(0x000000, 0); r.clear();
    r.render(this.scene, this.camera);
    r.readRenderTargetPixels(this.rt, 0, 0, W, H, this.pix);
    r.setRenderTarget(prev); r.setClearColor(pc, pa);
    const img = this.ctx2d.createImageData(W, H);
    for (let y = 0; y < H; y++) img.data.set(this.pix.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4); // flip
    this.ctx2d.putImageData(img, 0, 0);
  }
}
