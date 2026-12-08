import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

// COUGH BUBBLE — when the frog drowns it coughs up the bugs it ate: a big air
// bubble holding them rises to the surface and pops; the bugs inside are only for
// show, and `onRelease(pos, count)` swaps them for real, catchable bugs at the pop.

const RISE_SPEED = 2.2;   // m/s
const POP_TIME = 0.18;    // s of pop flash
const FLY_TIME = 1.8;     // s the freed bugs fly before vanishing
const MAX_BUGS = 12;      // shown in one bubble (the rest are implied)

export class CoughBubble {
  /** `templates`: Map kind -> { mesh, clip } to clone freed bugs from. */
  constructor(waterLevel, templates) {
    this.waterLevel = waterLevel;
    this.templates = templates;
    this.group = new THREE.Group();
    this.group.name = 'CoughBubble';
    this.bubbleGeo = new THREE.SphereGeometry(1, 24, 16);
    // Plain see-through shell on every preset: glass (transmission) compiled ~30 shaders and
    // froze the game the first time a bubble appeared, then re-rendered the scene every frame.
    this.bubbleMat = new THREE.MeshStandardMaterial({
      color: '#d8fff4', roughness: 0.1, transparent: true, opacity: 0.3,
      depthWrite: false, emissive: '#5fd1b8', emissiveIntensity: 0.25,
    });
    this.active = [];
    // Pools, so a cough never clones skinned meshes (new skeletons + bone textures) mid-match.
    this.bubblePool = [];
    this.bugPool = new Map(); // kind -> [{ mesh, mixer, baseScale }]
  }

  /** Pre-build a few bubbles and bug clones per kind (call at load, before the shader warm-up). */
  prewarm(bubbles = 4, perKind = 4) {
    const made = [];
    for (let i = 0; i < bubbles; i++) made.push(this._takeBubble());
    for (const b of made) this._releaseBubble(b);
    for (const kind of this.templates.keys()) {
      const made = [];
      for (let i = 0; i < perKind; i++) made.push(this._takeBug(kind));
      for (const b of made) if (b) this._releaseBug(b);
    }
  }

  _takeBubble() {
    const b = this.bubblePool.pop() ?? new THREE.Mesh(this.bubbleGeo, this.bubbleMat.clone());
    b.visible = true;
    b.renderOrder = 5;
    this.group.add(b);
    return b;
  }
  _releaseBubble(b) { b.visible = false; this.bubblePool.push(b); }

  _takeBug(kind) {
    const pool = this.bugPool.get(kind);
    let b = pool?.pop();
    if (!b) {
      const t = this.templates.get(kind);
      if (!t) return null;
      const mesh = cloneSkinned(t.mesh);
      mesh.visible = true; // the template may be a hidden (uneaten) bug
      mesh.scale.multiplyScalar(0.6);
      const mixer = t.clip ? new THREE.AnimationMixer(mesh) : null;
      mixer?.clipAction(t.clip).play();
      b = { kind, mesh, mixer, baseScale: mesh.scale.x, offset: new THREE.Vector3(), vel: new THREE.Vector3(), spin: 0 };
    }
    this.group.add(b.mesh);
    b.mesh.scale.setScalar(b.baseScale);
    b.mesh.rotation.set(0, 0, 0);
    return b;
  }
  // Idle clones leave the scene (no per-frame bone updates); they share the live bugs' materials,
  // so the shader warm-up already covers them.
  _releaseBug(b) {
    b.mesh.removeFromParent();
    if (!this.bugPool.has(b.kind)) this.bugPool.set(b.kind, []);
    this.bugPool.get(b.kind).push(b);
  }

  /** Spawn a bubble at `pos` containing `kinds` (array of bug kind keys, most recent last). */
  cough(pos, kinds, count = kinds.length, owner = null) {
    if (!kinds.length && !count) return;
    const list = kinds.slice(-MAX_BUGS);
    const radius = 0.55 + 0.12 * Math.sqrt(list.length);
    const bubble = this._takeBubble();
    bubble.material.opacity = 0.3;
    bubble.scale.setScalar(radius);
    bubble.position.copy(pos);

    const bugs = [];
    list.forEach((kind, i) => {
      const bug = this._takeBug(kind);
      if (!bug) return;
      // Pack them loosely inside the bubble.
      const a = (i / list.length) * Math.PI * 2, r = radius * 0.45;
      bug.offset.set(Math.cos(a) * r, ((i % 3) - 1) * radius * 0.25, Math.sin(a) * r);
      bug.vel.set(0, 0, 0);
      bug.spin = (Math.random() - 0.5) * 6;
      bug.mesh.position.copy(pos).add(bug.offset);
      bugs.push(bug);
    });
    this.active.push({ bubble, bugs, radius, count, owner, phase: 'rise', t: 0 });
  }

  update(dt, onPop) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const c = this.active[i];
      c.t += dt;
      if (c.phase === 'rise') {
        const b = c.bubble;
        b.position.y += RISE_SPEED * dt;
        b.position.x += Math.sin(c.t * 5) * 0.4 * dt; // wobble
        const wob = 1 + Math.sin(c.t * 9) * 0.06;
        b.scale.set(c.radius * wob, c.radius / wob, c.radius * wob);
        for (const bug of c.bugs) {
          bug.mesh.position.copy(b.position).add(bug.offset);
          bug.mesh.rotation.y += bug.spin * dt * 0.3;
          bug.mixer?.update(dt * 0.4);
        }
        if (b.position.y >= this.waterLevel + c.radius * 0.6) {
          c.phase = 'pop'; c.t = 0;
          onPop?.(b.position);
          if (this.onRelease) {
            this.onRelease(b.position, c.count, c.owner);
            for (const bug of c.bugs) this._releaseBug(bug);
            c.bugs.length = 0;
          }
          for (const bug of c.bugs) {
            const h = Math.hypot(bug.offset.x, bug.offset.z) || 1;
            const dx = bug.offset.x / h, dz = bug.offset.z / h;
            bug.vel.set(dx * 5, 6 + Math.random() * 3, dz * 5);
            bug.mesh.rotation.y = Math.atan2(dx, dz);
          }
        }
      } else {
        // Pop: bubble flashes outward and fades; bugs scatter up and shrink away.
        const k = Math.min(1, c.t / POP_TIME);
        c.bubble.scale.setScalar(c.radius * (1 + 0.6 * k));
        c.bubble.material.opacity = 0.3 * (1 - k);
        c.bubble.visible = k < 1;
        const f = Math.min(1, c.t / FLY_TIME);
        for (const bug of c.bugs) {
          bug.vel.y -= 2 * dt;
          bug.mesh.position.addScaledVector(bug.vel, dt);
          bug.mesh.position.x += Math.sin(c.t * 18 + bug.spin) * 0.05;
          bug.mesh.scale.setScalar(bug.baseScale * (1 - f * f));
          bug.mixer?.update(dt);
        }
        if (f >= 1) {
          this._releaseBubble(c.bubble);
          for (const bug of c.bugs) this._releaseBug(bug);
          this.active.splice(i, 1);
        }
      }
    }
  }
}
